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

import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
const spawn = (...args) => {
  const argv = args[1]
  const file = argv[argv.length - 1]
  try { globalThis.__cards.push(JSON.parse(readFileSync(file, 'utf8'))) } catch (error) { globalThis.__cards.push({ error: String(error) }) }
  const child = new EventEmitter(); child.kill = () => true
  setImmediate(() => child.emit('exit', 0, null))
  return child
}
import { randomUUID } from 'node:crypto'
import { appendFileSync, existsSync } from 'node:fs'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
const z = { object: (shape) => ({ shape }), boolean: () => ({ default: () => true }), natural: () => ({ min: () => ({ default: () => 1 }) }) }

const PLUGIN_DIR = dirname(fileURLToPath(import.meta.url))
const SCRIPT_PATH = join(PLUGIN_DIR, 'notify.ps1')
const PAYLOAD_ROOT = join(tmpdir(), 'dsh-windows-notify')
const POWERSHELL = 'powershell.exe'
/** 桌面窗口对这些事件的进程名；用于点击卡片时把窗口提到前台。 */
const WINDOW_TITLE = 'DeepSeek Harness'
const DEDUPE_WINDOW_MS = 10_000
const DEBUG_FLAG = join(tmpdir(), 'dsh-notify-debug.on')
const DEBUG_LOG = join(tmpdir(), 'dsh-notify-debug.txt')

/** 调试：存在 %TEMP%\dsh-notify-debug.on 时，把每个回合的提醒决策追加到 dsh-notify-debug.txt（与 notify.ps1 共用）。 */
function debugLine(text) {
  try {
    if (!existsSync(DEBUG_FLAG)) return
    appendFileSync(DEBUG_LOG, `${new Date().toLocaleTimeString('zh-CN', { hour12: false })} index ${text}\n`)
  } catch { /* 调试失败不影响提醒 */ }
}

export const name = 'windows-notify'
export const inject = ['webServer', 'connection']

export const Config = z.object({
  /** 总开关。 */
  enabled: z.boolean().default(true),
  /** 卡片停留时长（毫秒）；悬停会自动暂停倒计时。 */
  timeoutMs: z.natural().min(1200).default(30000),
  /** 弹卡片时是否播放系统提示音。 */
  sound: z.boolean().default(false),
  /** 是否也为子代理会话提醒；默认关闭，避免子代理刷屏。 */
  includeSubagents: z.boolean().default(false),
  /** 只为「用户发起的回合」提醒：Bot 之间的委派回报/群聊发言、定时任务、后台作业回叫一律静默。 */
  onlyUserTurns: z.boolean().default(true),
  /** DSH 窗口本身在前台时不弹卡片（用户正在看）。 */
  skipWhenFocused: z.boolean().default(true),
  /** 回合正常结束时的提醒。 */
  completed: z.boolean().default(true),
  /** 回合因目标阻塞而结束时的提醒。 */
  blocked: z.boolean().default(true),
  /** 工具请求批准（approval/request）时的提醒。 */
  approval: z.boolean().default(true),
  /** ask_user_question 等待回答时的提醒。 */
  question: z.boolean().default(true),
  /** 同屏排队上限；超出时丢弃最旧的一条。 */
  maxQueue: z.natural().min(1).default(3),
})

const DEFAULTS = {
  enabled: true,
  timeoutMs: 30000,
  sound: false,
  includeSubagents: false,
  onlyUserTurns: true,
  skipWhenFocused: true,
  completed: true,
  blocked: true,
  approval: true,
  question: true,
  maxQueue: 3,
}

const ACCENT = {
  completed: '#3FB950',
  blocked: '#D29922',
  approval: '#D29922',
  question: '#2F81F7',
}

/** 单行、限长，防止一段超长文本把卡片撑破。 */
function clip(text, limit) {
  const flat = String(text ?? '').replace(/\s+/g, ' ').trim()
  return flat.length > limit ? `${flat.slice(0, limit - 1)}…` : flat
}

// 卡片配色随系统主题；Win11 规格见 notify.ps1。

/** 会话的可读短标识：工作目录名 + 会话 id 前缀。 */
function sessionLabel(session) {
  const cwd = session?.header?.cwd
  const project = typeof cwd === 'string' && cwd ? basename(cwd) : 'DSH'
  const rawId = String(session?.id ?? '')
  const short = rawId.replace(/[^0-9a-zA-Z]/g, '').slice(0, 6)
  return short ? `${project} · ${short}` : project
}

/**
 * 当前进程的 GUI 入口。
 *
 * `webApp.getAdvertisedUrl()` 是配置过的公开根，缺省回落到监听地址；
 * `connection.authenticatedUrl()` 补上本次进程的 launch token —— 少了这个
 * 参数浏览器只会拿到 401。
 */
function guiUrl(ctx, warn) {
  try {
    const advertised = ctx.get('webApp')?.getAdvertisedUrl?.()
    const base = typeof advertised === 'string' && advertised ? advertised : ctx.webServer.getOrigin()
    return ctx.connection.authenticatedUrl(base)
  } catch (error) {
    warn(`无法生成 GUI 地址：${message(error)}`)
    return ''
  }
}

function message(error) {
  return error instanceof Error ? error.message : String(error)
}

/** 串行播放：同一时刻只留一张卡片，避免右下角叠成一片。 */
function createNotifier(ctx, cfg, warn) {
  const pending = []
  const recent = new Map()
  let running = false
  let disposed = false

  async function runScript(file) {
    return await new Promise((resolve) => {
      let child
      try {
        child = spawn(
          POWERSHELL,
          ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', SCRIPT_PATH, '-Config', file],
          { windowsHide: true, stdio: 'ignore', detached: false },
        )
      } catch (error) {
        warn(`无法启动 PowerShell：${message(error)}`)
        resolve()
        return
      }
      // 悬停会暂停倒计时，所以保护性超时给足余量，只兜住真正的卡死。
      const guard = setTimeout(() => {
        try { child.kill() } catch { /* 已经退出 */ }
        resolve()
      }, cfg.timeoutMs + 15_000)
      const finish = () => { clearTimeout(guard); resolve() }
      child.once('error', finish)
      child.once('exit', finish)
    })
  }

  async function show(card) {
    const payload = {
      title: card.title,
      body: card.body,
      accent: card.accent,
      kind: card.kind,
      millis: cfg.timeoutMs,
      sound: cfg.sound,
      skipWhenFocused: cfg.skipWhenFocused,
      url: guiUrl(ctx, warn),
      activateTitle: WINDOW_TITLE,
    }
    const file = join(PAYLOAD_ROOT, `${randomUUID()}.json`)
    try {
      await mkdir(PAYLOAD_ROOT, { recursive: true })
      await writeFile(file, JSON.stringify(payload), 'utf8')
      await runScript(file)
    } catch (error) {
      warn(`弹出提醒失败：${message(error)}`)
    } finally {
      await rm(file, { force: true }).catch(() => {})
    }
  }

  async function pump() {
    if (running || disposed) return
    running = true
    try {
      while (!disposed && pending.length > 0) {
        const card = pending.shift()
        await show(card)
      }
    } finally {
      running = false
    }
  }

  return {
    /**
     * 排队一张卡片。`key` 相同且间隔很近的重复事件会被丢弃 —— 一次回合里
     * 相同会话的同一类提醒没必要弹两遍。
     */
    push(kind, title, body, key) {
      if (disposed || !cfg.enabled) return
      const dedupeKey = `${kind}:${key ?? ''}`
      const now = Date.now()
      const last = recent.get(dedupeKey)
      if (last !== undefined && now - last < DEDUPE_WINDOW_MS) return
      recent.set(dedupeKey, now)
      if (pending.length >= cfg.maxQueue) pending.shift()
      pending.push({ kind, title, body, accent: ACCENT[kind] ?? ACCENT.question })
      void pump()
    },
    dispose() {
      disposed = true
      pending.length = 0
      recent.clear()
    },
  }
}

/**
 * @param ctx - Host 插件上下文。
 * @param config - 已校验的配置；手写 tree 调用时可能缺省。
 */
export function apply(ctx, config) {
  // 非 Windows 平台没有这些桌面 API，挂载即静默退出而不是报错。
  if (process.platform !== 'win32') return

  const cfg = { ...DEFAULTS, ...(config ?? {}) }
  const warn = (text) => { ctx.logger?.warn?.(`[windows-notify] ${text}`) }
  const notifier = createNotifier(ctx, cfg, warn)

  ctx.effect(() => () => notifier.dispose(), 'windows-notify: card queue')

  const notify = (kind, title, body, key) => notifier.push(kind, title, body, key)

  // 回合结束原因恒为 completed，即使它停在一张等用户回答的卡片上。按会话记下
  // 「本回合提过问 / 发过等回答的 show_view」，回合结束时据此改弹「需要你回答」，
  // 并避免 ask_user 已弹过提问卡之后紧接着再弹一张「任务完成」。
  const asked = new Set()
  const askedByView = new Set()

  // 只提醒用户真正需要留意的回合：回合「由谁触发」取自下一条消息入队事件
  // （agent/inbox/spliced → target=next-turn）。用户发消息 / 回答卡片 / 会话接力 /
  // 刚填完安全卡片算用户发起；Bot 之间的发言与回报、定时任务、后台作业回叫不提醒。
  const userTurn = new Map()
  const triggerOf = (source) => (source?.kind === 'bot' ? `bot:${source.role ?? ''}` : String(source?.kind ?? ''))
  const isUserTrigger = (source) =>
    source?.kind === 'user' || source?.kind === 'user-question-reply' ||
    (source?.kind === 'bot' && (source.role === 'handoff' || source.role === 'secret'))

  ctx.on('session/event', (session, event) => {
    const type = event?.type
    const sid = String(session?.id ?? '')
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
    const reason = event.data?.reason
    const kind = reason?.kind
    const viaView = askedByView.delete(sid)
    const viaAsk = asked.delete(sid)
    const started = userTurn.get(sid)
    userTurn.delete(sid)
    // 没看到入队事件（如会话首条消息）按用户发起处理。
    const own = started?.fromUser ?? true
    const subagent = header?.origin === 'subagent'
    const silent = (!own && cfg.onlyUserTurns) || (subagent && !cfg.includeSubagents)
    debugLine(`turn/end session=${sessionLabel(session)} kind=${kind} trigger=${started ? started.trigger : 'n/a'} own=${own} subagent=${subagent} silent=${silent} viaView=${viaView} viaAsk=${viaAsk}`)
    if (silent) return
    if (kind === 'completed' && cfg.completed) {
      if (viaView) {
        if (cfg.question) notify('question', '需要你回答', `${sessionLabel(session)} · 对话里有卡片等你回答`, `${sid}:view`)
      } else if (!viaAsk) {
        notify('completed', '任务完成', `${sessionLabel(session)} · 本轮已结束`, session?.id)
      }
    } else if (kind === 'blocked' && cfg.blocked) {
      notify('blocked', '任务阻塞', `${sessionLabel(session)} · 目标被阻塞，需要你处理`, session?.id)
    }
  }, { global: true })

  ctx.on('approval/request', async (request, next) => {
    if (cfg.approval) {
      const agent = request?.agent
      const reason = typeof request?.reason === 'string' && request.reason ? `：${clip(request.reason, 70)}` : ''
      notify(
        'approval',
        '需要你确认',
        `${sessionLabel(agent?.session)} · 工具 ${request?.toolName ?? 'unknown'} 请求批准${reason}`,
        agent?.session?.id,
      )
    }
    return await next()
  }, { global: true })

  ctx.on('user-questions/request', async (request, next) => {
    if (cfg.question) {
      const agent = request?.agent
      const first = request?.questions?.[0]
      const extra = request?.questions?.length > 1 ? ` 等 ${request.questions.length} 个问题` : ''
      asked.add(String(agent?.session?.id ?? ''))
      notify(
        'question',
        '需要你回答',
        `${sessionLabel(agent?.session)} · ${clip(first?.question ?? '有一个问题在等你回答', 80)}${extra}`,
        agent?.session?.id,
      )
    }
    return await next()
  }, { global: true })
}
