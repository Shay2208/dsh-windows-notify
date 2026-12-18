/**
 * Windows 右下角提醒插件（Host 侧）。
 *
 * 在任务回合结束（完成 / 阻塞）以及需要人确认（工具批准、ask_user_question）
 * 时，弹一张本机右下角卡片，点击回到 DSH GUI。
 *
 * 事件来源（源码级依据，见 dsh-session/src/types.ts 与 user-approval /
 * user-questions 的类型声明）：
 * - `session/event` + `turn/end`：`reason.kind` 为 `completed` / `blocked`。
 * - `approval/request` waterfall：在 agent 作用域 emit，用 `req.agent` 拿会话。
 * - `user-questions/request` waterfall：同上，`request.agent`。
 * 三个监听都只是旁听：waterfall 里先排卡片再 `return next()`，从不抢决策。
 */

import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { appendFileSync, existsSync } from 'node:fs'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import z from '@deepseek-ai/schemastery'

const PLUGIN_DIR = dirname(fileURLToPath(import.meta.url))
const SCRIPT_PATH = join(PLUGIN_DIR, 'notify.ps1')
const PAYLOAD_ROOT = join(tmpdir(), 'dsh-windows-notify')
const POWERSHELL = 'powershell.exe'
const DEDUPE_WINDOW_MS = 10_000
const DEBUG_FLAG = join(tmpdir(), 'dsh-notify-debug.on')
const DEBUG_LOG = join(tmpdir(), 'dsh-notify-debug.txt')
/** 高优先级：永不因排队上限丢弃；退出码 3 暂缓后按高优先级重播。 */
const HIGH_PRIORITY = new Set(['approval', 'question', 'blocked'])
/** 弹卡失败告警限速窗口。 */
const WARN_THROTTLE_MS = 5 * 60_000

/** 调试：存在 %TEMP%\dsh-notify-debug.on 时，把每个回合的提醒决策追加到 dsh-notify-debug.txt。 */
function debugLine(text) {
  try {
    if (!existsSync(DEBUG_FLAG)) return
    appendFileSync(DEBUG_LOG, `${new Date().toLocaleTimeString('zh-CN', { hour12: false })} index ${text}\n`)
  } catch { /* 调试失败不影响提醒 */ }
}

export const name = 'windows-notify'
export const inject = ['webServer', 'connection']

export const Config = z.object({
  enabled: z.boolean().default(true),
  timeoutMs: z.natural().min(1200).default(30000),
  sound: z.boolean().default(false),
  includeSubagents: z.boolean().default(false),
  onlyUserTurns: z.boolean().default(true),
  skipWhenFocused: z.boolean().default(true),
  completed: z.boolean().default(true),
  blocked: z.boolean().default(true),
  approval: z.boolean().default(true),
  question: z.boolean().default(true),
  maxQueue: z.natural().min(1).default(3),
  /** 文案语言：auto 跟随系统 locale（zh* 用中文，其余英文）。 */
  language: z.string().default('auto'),
  /** 卡片抬头/焦点进程名；默认空 = 自动探测（见 detectAppName）。 */
  appName: z.string().default(''),
  /** 全屏/演示/锁屏不打断；退出码 3 暂缓。 */
  respectFullscreen: z.boolean().default(true),
  /** 暂缓后重播间隔。 */
  deferRetryMs: z.natural().min(500).default(30000),
  /** 从首次入队起超过此时长仍未显示则丢弃。 */
  deferMaxMs: z.natural().min(5000).default(1800000),
})

const DEFAULTS = {
  enabled: true, timeoutMs: 30000, sound: false, includeSubagents: false,
  onlyUserTurns: true, skipWhenFocused: true, completed: true, blocked: true,
  approval: true, question: true, maxQueue: 3,
  language: 'auto', appName: '', respectFullscreen: true,
  deferRetryMs: 30000, deferMaxMs: 1800000,
}

const ACCENT = {
  completed: '#3FB950', blocked: '#D29922', approval: '#D29922', question: '#2F81F7',
}

// ---- 文案：zh / en 两套，标题与正文全部走它 ----
const STRINGS = {
  zh: {
    taskDone: '任务完成', taskDoneBody: (label) => `${label} · 本轮已结束`,
    taskBlocked: '任务阻塞', taskBlockedBody: (label) => `${label} · 目标被阻塞，需要你处理`,
    needConfirm: '需要你确认',
    confirmBody: (label, tool, reason) => `${label} · 工具 ${tool} 请求批准${reason}`,
    needAnswer: '需要你回答',
    answerViewBody: (label) => `${label} · 对话里有卡片等你回答`,
    answerBody: (label, q, extra) => `${label} · ${q}${extra}`,
    oneQuestion: '有一个问题在等你回答',
    questionsExtra: (n) => ` 等 ${n} 个问题`,
    mergedDone: (title, n) => `${title} 等 ${n} 个会话已完成`,
    reasonSep: '：',
    dsh: 'DSH',
  },
  en: {
    taskDone: 'Task complete', taskDoneBody: (label) => `${label} · turn finished`,
    taskBlocked: 'Task blocked', taskBlockedBody: (label) => `${label} · goal blocked, needs your action`,
    needConfirm: 'Approval needed',
    confirmBody: (label, tool, reason) => `${label} · tool ${tool} requests approval${reason}`,
    needAnswer: 'Your answer needed',
    answerViewBody: (label) => `${label} · a card is waiting for your answer`,
    answerBody: (label, q, extra) => `${label} · ${q}${extra}`,
    oneQuestion: 'A question is waiting for you',
    questionsExtra: (n) => ` (${n} questions)`,
    mergedDone: (title, n) => `${title} and ${n} other sessions completed`,
    reasonSep: ': ',
    dsh: 'DSH',
  },
}

function resolveLanguage(cfg) {
  if (cfg.language === 'zh' || cfg.language === 'en') return cfg.language
  let locale = ''
  try { locale = new Intl.DateTimeFormat().resolvedOptions().locale ?? '' } catch { /* 空 */ }
  return String(locale).toLowerCase().startsWith('zh') ? 'zh' : 'en'
}

/** 独立函数：探测桌面窗口的进程名（去扩展名）。 */
export function detectAppName() {
  const exe = process.env.DSH_NODE_EXECUTABLE
  const src = (exe && String(exe).toLowerCase().endsWith('.exe')) ? exe : process.execPath
  return basename(String(src)).replace(/\.[^.]+$/, '')
}

function clip(text, limit) {
  const flat = String(text ?? '').replace(/\s+/g, ' ').trim()
  return flat.length > limit ? `${flat.slice(0, limit - 1)}…` : flat
}

/**
 * 会话可读标签：优先 session/title 缓存（或 session 自带标题字段），
 * 再回落「工作目录名」（无 id 前缀）。
 */
function sessionLabel(session, titles, S, titleService) {
  // 宿主标题服务：重载插件之前创建的会话也能读到最新标题（session/title 事件只在建会话时发一次）。
  let current
  try { current = titleService?.get?.(session) } catch { /* 读不到就走后面的回落 */ }
  // 服务返回的是标题快照对象（{ title, source, … }）；兼容直接返回字符串的实现。
  const currentTitle = typeof current === 'string' ? current : current?.title
  if (typeof currentTitle === 'string' && currentTitle.trim()) return currentTitle.trim()
  const sid = String(session?.id ?? '')
  // 会话对象自带标题字段：调试时打印键，有则优先用。
  const header = session?.header
  const embedded = header?.title ?? header?.name ?? session?.title ?? session?.name
  if (typeof embedded === 'string' && embedded.trim()) return embedded.trim()
  const title = titles?.get(sid)
  if (title) return title
  const cwd = header?.cwd
  const project = typeof cwd === 'string' && cwd ? basename(cwd) : (S?.dsh ?? 'DSH')
  return project
}

function guiUrl(ctx, warn) {
  try {
    const advertised = ctx.get('webApp')?.getAdvertisedUrl?.()
    const base = typeof advertised === 'string' && advertised ? advertised : ctx.webServer.getOrigin()
    return ctx.connection.authenticatedUrl(base)
  } catch (error) {
    warn(`GUI URL error: ${message(error)}`)
    return ''
  }
}

function message(error) {
  return error instanceof Error ? error.message : String(error)
}

/** 串行播放：高优先级插队、completed 合并；退出码 3 暂缓重播。 */
function createNotifier(ctx, cfg, warn, S, debugDumpSession) {
  const pending = []
  const recent = new Map()
  const deferred = new Map() // key -> { card, first, next }
  let running = false
  let disposed = false
  let failStreak = 0
  let lastWarnAt = 0
  let retryTimer = null
  const appName = cfg.appName || detectAppName()

  /** 运行 PowerShell，拿到退出码与 stderr 末尾（最多 2KB）。 */
  async function runScript(file) {
    return await new Promise((resolve) => {
      let child
      try {
        child = spawn(
          POWERSHELL,
          ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', SCRIPT_PATH, '-Config', file],
          { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'], detached: false },
        )
      } catch (error) {
        warn(`cannot start PowerShell: ${message(error)}`)
        resolve({ code: -1, stderr: message(error) })
        return
      }
      let err = ''
      try { child.stderr?.on?.('data', (b) => { err = (err + String(b)).slice(-2048) }) } catch { /* 桩无 stderr */ }
      const guard = setTimeout(() => {
        try { child.kill() } catch { /* 已退出 */ }
        resolve({ code: -1, stderr: err.slice(-2048) })
      }, cfg.timeoutMs + 15_000)
      const finish = (code, sig) => {
        clearTimeout(guard)
        resolve({ code: typeof code === 'number' ? code : -1, stderr: err.slice(-2048) })
      }
      child.once('error', (e) => finish(-1, null))
      child.once('exit', finish)
    })
  }

  async function show(card) {
    const payload = {
      title: card.title, body: card.body, accent: card.accent, kind: card.kind,
      millis: cfg.timeoutMs, sound: cfg.sound, skipWhenFocused: cfg.skipWhenFocused,
      url: guiUrl(ctx, warn), appName, activateTitle: appName,
      respectFullscreen: cfg.respectFullscreen ? 1 : 0,
    }
    const file = join(PAYLOAD_ROOT, `${randomUUID()}.json`)
    try {
      await mkdir(PAYLOAD_ROOT, { recursive: true })
      await writeFile(file, JSON.stringify(payload), 'utf8')
      const res = await runScript(file)
      if (res.code === 0) { failStreak = 0; return 'shown' }
      if (res.code === 3) return 'deferred'
      // 失败：限速告警 + 连续失败计数。
      failStreak++
      const now = Date.now()
      if (now - lastWarnAt >= WARN_THROTTLE_MS) {
        lastWarnAt = now
        warn(`notify failed exit=${res.code} streak=${failStreak} stderr=${(res.stderr || '').slice(-200)}`)
      }
      return 'failed'
    } catch (error) {
      failStreak++
      const now = Date.now()
      if (now - lastWarnAt >= WARN_THROTTLE_MS) { lastWarnAt = now; warn(`notify failed: ${message(error)}`) }
      return 'failed'
    } finally {
      await rm(file, { force: true }).catch(() => {})
    }
  }

  /** 暂缓处置：completed 丢弃；高优先级记首次入队时间，到期重播，超过 deferMaxMs 丢弃。 */
  function deferCard(card, key) {
    if (!HIGH_PRIORITY.has(card.kind)) return // completed 直接丢弃
    const now = Date.now()
    let rec = deferred.get(key)
    if (!rec) { rec = { card, first: card.enqueuedAt ?? now, next: 0 }; deferred.set(key, rec) }
    if (now - rec.first >= cfg.deferMaxMs) {
      deferred.delete(key)
      warn(`defer expired for ${card.kind} after ${cfg.deferMaxMs}ms, dropped`)
      return
    }
    rec.card = card
    rec.next = now + cfg.deferRetryMs
    scheduleRetry()
  }

  function flushDeferred() {
    const now = Date.now()
    for (const [key, rec] of deferred) {
      if (now < rec.next) continue
      deferred.delete(key)
      if (now - rec.first >= cfg.deferMaxMs) {
        warn(`defer expired for ${rec.card.kind} after ${cfg.deferMaxMs}ms, dropped`)
        continue
      }
      enqueue(rec.card, key, true) // 高优先级重新入队
    }
    scheduleRetry()
  }

  /** 只保留一个定时器，按最近的到期时间排；没有别的卡片流过队列时，暂缓卡片也靠它重播。 */
  function scheduleRetry() {
    if (retryTimer || disposed || deferred.size === 0) return
    const now = Date.now()
    let wait = Infinity
    for (const rec of deferred.values()) wait = Math.min(wait, Math.max(0, rec.next - now))
    retryTimer = setTimeout(() => { retryTimer = null; flushDeferred() }, wait)
    retryTimer.unref?.()
  }

  function enqueue(card, key, force = false) {
    // completed 合并：等待中已有 completed → 计数 +1、正文合并，不新增。
    if (card.kind === 'completed' && !force) {
      const existing = pending.find((c) => c.kind === 'completed')
      if (existing) {
        existing.count = (existing.count ?? 1) + 1
        existing.body = S.mergedDone(card.label ?? existing.label ?? S.dsh, existing.count)
        return
      }
    }
    const high = HIGH_PRIORITY.has(card.kind)
    // 排队上限只约束低优先级：满了就让最旧的低优先级卡片让位；高优先级永不因上限丢弃。
    if (!high && pending.length >= cfg.maxQueue) {
      const oldestLow = pending.findIndex((c) => !HIGH_PRIORITY.has(c.kind))
      if (oldestLow >= 0) pending.splice(oldestLow, 1)
    }
    // 高优先级插在所有低优先级卡片之前；同级保持先来后到。
    const firstLow = high ? pending.findIndex((c) => !HIGH_PRIORITY.has(c.kind)) : -1
    if (firstLow >= 0) pending.splice(firstLow, 0, card)
    else pending.push(card)
    void pump()
  }

  async function pump() {
    if (running || disposed) return
    running = true
    try {
      while (!disposed && pending.length > 0) {
        // 入队时已保证：高优先级排在低优先级前，同级先来先播。
        const card = pending.shift()
        const res = await show(card)
        if (res === 'deferred' && !disposed) deferCard(card, card.dedupeKey ?? card.kind)
      }
    } finally {
      running = false
    }
  }

  return {
    push(kind, title, body, key, label) {
      if (disposed || !cfg.enabled) return
      const dedupeKey = `${kind}:${key ?? ''}`
      const now = Date.now()
      const last = recent.get(dedupeKey)
      if (last !== undefined && now - last < DEDUPE_WINDOW_MS) return
      recent.set(dedupeKey, now)
      enqueue({ kind, title, body, label, accent: ACCENT[kind] ?? ACCENT.question, dedupeKey, enqueuedAt: now }, key)
    },
    /** 供测试注入结果/观察内部：暴露 deferred 与 failStreak。 */
    _debug: () => ({ pending: pending.slice(), deferred: [...deferred.entries()], failStreak, appName }),
    dispose() { disposed = true; clearTimeout(retryTimer); retryTimer = null; pending.length = 0; recent.clear(); deferred.clear() },
  }
}

export function apply(ctx, config) {
  if (process.platform !== 'win32') return
  const cfg = { ...DEFAULTS, ...(config ?? {}) }
  const S = STRINGS[resolveLanguage(cfg)]
  const warn = (text) => { ctx.logger?.warn?.(`[windows-notify] ${text}`) }
  const titles = new Map()
  let titleService = null
  try { titleService = ctx.get?.('sessionTitle') ?? null } catch { /* 组合里没有标题服务 */ }
  let debugDumped = false
  const debugDumpSession = (session) => {
    if (debugDumped || !existsSync(DEBUG_FLAG)) return
    debugDumped = true
    debugLine(`session keys=${Object.keys(session ?? {}).join(',')}`)
    debugLine(`session.header keys=${Object.keys(session?.header ?? {}).join(',')}`)
  }
  const notifier = createNotifier(ctx, cfg, warn, S, debugDumpSession)

  ctx.effect(() => () => notifier.dispose(), 'windows-notify: card queue')
  const notify = (kind, title, body, key, label) => notifier.push(kind, title, body, key, label)

  const asked = new Set()
  const askedByView = new Set()
  const userTurn = new Map()
  const triggerOf = (source) => (source?.kind === 'bot' ? `bot:${source.role ?? ''}` : String(source?.kind ?? ''))
  const isUserTrigger = (source) =>
    source?.kind === 'user' || source?.kind === 'user-question-reply' ||
    (source?.kind === 'bot' && (source.role === 'handoff' || source.role === 'secret'))

  ctx.on('session/event', (session, event) => {
    const type = event?.type
    const sid = String(session?.id ?? '')
    if (type === 'session/title') {
      const title = event.data?.title
      if (sid && typeof title === 'string' && title.trim()) titles.set(sid, title.trim())
      return
    }
    if (type === 'turn/start') { asked.delete(sid); askedByView.delete(sid); return }
    if (type === 'agent/inbox/spliced' && event.data?.target === 'next-turn') {
      const inserted = Array.isArray(event.data.inserted) ? event.data.inserted : []
      if (inserted.length === 0) return
      const fromUser = inserted.some((m) => isUserTrigger(m?.source))
      if (fromUser || !userTurn.has(sid)) userTurn.set(sid, { fromUser, trigger: triggerOf(inserted[inserted.length - 1]?.source) })
      return
    }
    if (type === 'tool/ptc-dispatch-start' || type === 'tool/ptc-dispatch' || type === 'tool/call') {
      const data = event.data ?? {}
      let args = data.arguments
      if (typeof args === 'string') { try { args = JSON.parse(args) } catch { args = null } }
      if (data.name === 'show_view' && args?.await_reply === true) askedByView.add(sid)
      return
    }
    if (type !== 'turn/end') return
    const header = session?.header
    debugDumpSession(session)
    const reason = event.data?.reason
    const kind = reason?.kind
    const viaView = askedByView.delete(sid)
    const viaAsk = asked.delete(sid)
    const started = userTurn.get(sid)
    userTurn.delete(sid)
    const own = started?.fromUser ?? true
    const subagent = header?.origin === 'subagent'
    const silent = (!own && cfg.onlyUserTurns) || (subagent && !cfg.includeSubagents)
    debugLine(`turn/end session=${sessionLabel(session, titles, S, titleService)} kind=${kind} trigger=${started ? started.trigger : 'n/a'} own=${own} subagent=${subagent} silent=${silent} viaView=${viaView} viaAsk=${viaAsk} titleService=${titleService ? 'y' : 'n'}`)
    if (silent) return
    const label = sessionLabel(session, titles, S, titleService)
    if (kind === 'completed' && cfg.completed) {
      if (viaView) {
        if (cfg.question) notify('question', S.needAnswer, S.answerViewBody(label), `${sid}:view`)
      } else if (!viaAsk) {
        notify('completed', S.taskDone, S.taskDoneBody(label), session?.id, label)
      }
    } else if (kind === 'blocked' && cfg.blocked) {
      notify('blocked', S.taskBlocked, S.taskBlockedBody(label), session?.id)
    }
  }, { global: true })

  ctx.on('approval/request', async (request, next) => {
    if (cfg.approval) {
      const agent = request?.agent
      const reason = typeof request?.reason === 'string' && request.reason ? `${S.reasonSep}${clip(request.reason, 70)}` : ''
      notify('approval', S.needConfirm,
        S.confirmBody(sessionLabel(agent?.session, titles, S, titleService), request?.toolName ?? 'unknown', reason),
        agent?.session?.id)
    }
    return await next()
  }, { global: true })

  ctx.on('user-questions/request', async (request, next) => {
    if (cfg.question) {
      const agent = request?.agent
      const first = request?.questions?.[0]
      const extra = request?.questions?.length > 1 ? S.questionsExtra(request.questions.length) : ''
      asked.add(String(agent?.session?.id ?? ''))
      notify('question', S.needAnswer,
        S.answerBody(sessionLabel(agent?.session, titles, S, titleService), clip(first?.question ?? S.oneQuestion, 80), extra),
        agent?.session?.id)
    }
    return await next()
  }, { global: true })
}
