import { pathToFileURL } from 'node:url'
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs'
import { EventEmitter } from 'node:events'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
const HERE = dirname(fileURLToPath(import.meta.url))
const SRC = readFileSync(join(HERE, '..', 'index.js'), 'utf8')

globalThis.__cards = []
globalThis.__exitCode = 0
globalThis.__stderr = ''
globalThis.__spawnCalls = []
const stubPrelude = `import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
const spawn = (...args) => {
  globalThis.__spawnCalls.push(args[1])
  const argv = args[1]
  const file = argv[argv.length - 1]
  try { globalThis.__cards.push(JSON.parse(readFileSync(file, 'utf8'))) } catch (error) { globalThis.__cards.push({ error: String(error) }) }
  const child = new EventEmitter(); child.kill = () => true; child.stderr = new EventEmitter()
  setImmediate(() => { if (globalThis.__stderr) child.stderr.emit('data', Buffer.from(globalThis.__stderr)); child.emit('exit', globalThis.__exitCode, null) })
  return child
}
const z = { object: (shape) => ({ shape }), boolean: () => ({ default: () => true }), natural: () => ({ min: () => ({ default: () => 1 }) }), string: () => ({ default: () => '' }) }
`
const stripped = SRC
  .replace(/^import \{ spawn \} from 'node:child_process'\s*$/m, '')
  .replace(/^import z from '@deepseek-ai\/schemastery'\s*$/m, '')
const generated = join(HERE, '.index.generated.mjs')
writeFileSync(generated, stubPrelude + '\n' + stripped, 'utf8')
const mod = await import(pathToFileURL(generated).href)
unlinkSync(generated)

const results = []
const expect = (name, cond, detail = '') => results.push(`${cond ? 'PASS' : 'FAIL'} ${name}${detail ? ' => ' + detail : ''}`)
const liveNotifiers = []
function makeCtx(cfg = {}, get) {
  const handlers = {}; const warns = []
  const ctx = {
    on: (t, h) => { handlers[t] = h },
    get: get || (() => undefined),
    webServer: { getOrigin: () => 'http://127.0.0.1:1/' },
    connection: { authenticatedUrl: (base) => base + '#token' },
    logger: { warn: (m) => warns.push(m) },
    effect: (fn) => { liveNotifiers.push(fn) },
  }
  mod.apply(ctx, cfg)
  return { handlers, warns, ctx }
}
// effect(fn) 登记的是清理工厂：先调用它拿到释放函数，再调用释放函数，否则旧场景的队列和定时器会一直活着。
const disposeAll = () => { while (liveNotifiers.length) { try { const dispose = liveNotifiers.pop()(); if (typeof dispose === 'function') dispose() } catch {} } }
const settle = (ms = 140) => new Promise((r) => setTimeout(r, ms))
const S = (n) => ({ id: 'sess-' + n, header: { cwd: 'C:\\x\\demo' } })
const ev = (h, s, e) => h['session/event'](s, e)
const cards = () => { const out = globalThis.__cards.slice(); globalThis.__cards.length = 0; return out }

// ============ 原 11 场景 ============
{ const { handlers, warns } = makeCtx({}); const kinds = []
  const run = async (name, fn, want) => { globalThis.__cards.length = 0; await fn(); await settle(); const got = globalThis.__cards.map((c) => `${c.kind}:${c.title}`); expect(name, got.join(' | ') === want, `[${got.join(' | ')}]`) }
  const splice = (s, source) => ev(handlers, s, { type: 'agent/inbox/spliced', data: { target: 'next-turn', inserted: [{ role: 'user', content: [], source }] } })
  await run('plain turn', async () => { const s = S(1); ev(handlers,s,{type:'turn/start'}); ev(handlers,s,{type:'tool/ptc-dispatch-start',data:{name:'pwsh',arguments:{}}}); ev(handlers,s,{type:'turn/end',data:{reason:{kind:'completed'}}}) }, 'completed:任务完成')
  await run('turn stopped on an answering view', async () => { const s = S(2); ev(handlers,s,{type:'turn/start'}); ev(handlers,s,{type:'tool/ptc-dispatch-start',data:{name:'show_view',arguments:{view:{type:'confirm'},await_reply:true}}}); ev(handlers,s,{type:'turn/end',data:{reason:{kind:'completed'}}}) }, 'question:需要你回答')
  await run('view without await_reply', async () => { const s = S(3); ev(handlers,s,{type:'turn/start'}); ev(handlers,s,{type:'tool/ptc-dispatch',data:{name:'show_view',arguments:{view:{type:'table'},await_reply:false}}}); ev(handlers,s,{type:'turn/end',data:{reason:{kind:'completed'}}}) }, 'completed:任务完成')
  await run('ask_user turn: one question card, no completed card', async () => { const s = S(4); ev(handlers,s,{type:'turn/start'}); const back = await handlers['user-questions/request']({ agent:{session:s}, questions:[{question:'A?'}] }, async()=>'ok'); if(back!=='ok') results.push('FAIL waterfall did not pass through'); ev(handlers,s,{type:'turn/end',data:{reason:{kind:'completed'}}}) }, 'question:需要你回答')
  await run('blocked turn', async () => { const s = S(5); ev(handlers,s,{type:'turn/start'}); ev(handlers,s,{type:'turn/end',data:{reason:{kind:'blocked'}}}) }, 'blocked:任务阻塞')
  await run('subagent turn stays silent', async () => { const s = { id:'sess-6', header:{cwd:'C:\\x\\demo',origin:'subagent'} }; ev(handlers,s,{type:'turn/start'}); ev(handlers,s,{type:'turn/end',data:{reason:{kind:'completed'}}}) }, '')
  await run('delegated work report back to the Bot stays silent', async () => { const s = S(7); splice(s,{kind:'bot',form:'relay',role:'report'}); ev(handlers,s,{type:'turn/start'}); ev(handlers,s,{type:'turn/end',data:{reason:{kind:'completed'}}}) }, '')
  await run('scheduled task turn stays silent', async () => { const s = S(8); splice(s,{kind:'schedule'}); ev(handlers,s,{type:'turn/start'}); ev(handlers,s,{type:'turn/end',data:{reason:{kind:'completed'}}}) }, '')
  await run('group chat post by another Bot stays silent', async () => { const s = S(9); splice(s,{kind:'bot',form:'relay',role:'post'}); ev(handlers,s,{type:'turn/start'}); ev(handlers,s,{type:'turn/end',data:{reason:{kind:'blocked'}}}) }, '')
  await run('handoff continuation of the user chat still notifies', async () => { const s = S(10); splice(s,{kind:'bot',form:'relay',role:'handoff',handoff:true}); ev(handlers,s,{type:'turn/start'}); ev(handlers,s,{type:'turn/end',data:{reason:{kind:'completed'}}}) }, 'completed:任务完成')
  await run('question raised in a Bot-triggered turn still notifies, no completed card', async () => { const s = S(11); splice(s,{kind:'bot',form:'relay',role:'report'}); ev(handlers,s,{type:'turn/start'}); await handlers['user-questions/request']({agent:{session:s},questions:[{question:'B?'}]},async()=>'ok'); ev(handlers,s,{type:'turn/end',data:{reason:{kind:'completed'}}}) }, 'question:需要你回答')
}

// ============ 新增 8+ 场景 ============
// 12) session/title 命中与回落
{ disposeAll(); const { handlers } = makeCtx({}); const s = S(20)
  ev(handlers, s, { type:'session/title', data:{ title:'Chief' } })
  ev(handlers, s, { type:'turn/end', data:{ reason:{kind:'completed'} } })
  await settle(); const c = globalThis.__cards.pop()
  expect('session/title hit uses title', c?.body?.includes('Chief') && !c?.body?.includes('sess-20'), c?.body)
  const s2 = S(21); ev(handlers, s2, { type:'turn/end', data:{ reason:{kind:'completed'} } }); await settle()
  const c2 = globalThis.__cards.pop()
  expect('session/title fallback to cwd basename', c2?.body?.includes('demo') && !c2?.body?.includes('sess-21'), c2?.body)
}
// 13) language=en 全英文
{ disposeAll(); const { handlers } = makeCtx({ language:'en' }); const s = S(22)
  ev(handlers, s, { type:'turn/end', data:{ reason:{kind:'completed'} } }); await settle()
  const c = globalThis.__cards.pop()
  expect('language=en all English', c?.title === 'Task complete' && /turn finished/.test(c?.body ?? ''), `${c?.title}|${c?.body}`)
}
// 14) payload 字段：appName / activateTitle / respectFullscreen
{ disposeAll(); globalThis.__cards.length = 0; const { handlers } = makeCtx({ appName: 'MyApp' })
  ev(handlers, S(23), { type: 'turn/end', data: { reason: { kind: 'completed' } } }); await settle()
  const c = globalThis.__cards[0]
  expect('detectAppName exported', typeof mod.detectAppName === 'function', typeof mod.detectAppName)
  expect('payload carries appName and respectFullscreen', c?.appName === 'MyApp' && c?.activateTitle === 'MyApp' && c?.respectFullscreen === 1, `${c?.appName}|${c?.activateTitle}|${c?.respectFullscreen}`)
  globalThis.__cards.length = 0; const r = makeCtx({ respectFullscreen: false })
  ev(r.handlers, S(24), { type: 'turn/end', data: { reason: { kind: 'completed' } } }); await settle()
  expect('respectFullscreen=false reaches payload as 0', globalThis.__cards[0]?.respectFullscreen === 0, String(globalThis.__cards[0]?.respectFullscreen))
}
// 15) 退出码 1 告警且 5 分钟限速（连败计数）
{ disposeAll(); globalThis.__exitCode = 1; globalThis.__stderr = 'boom at line'; const { handlers, warns } = makeCtx({})
  const s = S(30); ev(handlers, s, { type: 'turn/end', data: { reason: { kind: 'completed' } } }); await settle()
  const s2 = S(31); ev(handlers, s2, { type: 'turn/end', data: { reason: { kind: 'completed' } } }); await settle()
  expect('exit1 warn rate-limited to one in 5min', warns.filter((w) => /notify failed/.test(w)).length === 1, warns.join(' / '))
  expect('exit1 stderr captured in warn', /boom at line/.test(warns[0] ?? ''), warns[0])
  globalThis.__exitCode = 0; globalThis.__stderr = ''
}
// 16) 退出码 3 暂缓：到期由定时器重播（期间没有别的卡片流过队列）
{ disposeAll(); globalThis.__cards.length = 0; globalThis.__exitCode = 3; const { handlers, warns } = makeCtx({ deferRetryMs: 500, deferMaxMs: 60000 })
  await handlers['approval/request']({ agent: { session: S(40) }, toolName: 'write' }, async () => 'ok')
  await settle(420)
  const early = globalThis.__cards.length
  globalThis.__exitCode = 0
  await settle(450)
  const late = globalThis.__cards.length
  expect('defer exit3: one attempt, no hot loop before the retry interval', early === 1, `attempts in first 420ms=${early}`)
  expect('defer exit3: replayed by timer without other cards', late === 2 && globalThis.__cards[1]?.kind === 'approval' && !warns.some((w) => /defer expired/.test(w)), `attempts=${late} warns=${warns.join('|')}`)
}
// 17) 持续暂缓：按 deferRetryMs 的间隔重试，不是热循环
{ disposeAll(); globalThis.__cards.length = 0; globalThis.__exitCode = 3; const { handlers } = makeCtx({ deferRetryMs: 500, deferMaxMs: 60000 })
  await handlers['approval/request']({ agent: { session: S(41) }, toolName: 'write' }, async () => 'ok')
  await settle(1750)
  const n = globalThis.__cards.length
  expect('defer exit3: retries spaced by deferRetryMs', n >= 3 && n <= 5, `attempts in 1750ms with 500ms retry=${n}`)
  globalThis.__exitCode = 0
}
// 18) 超过 deferMaxMs 丢弃并告警一次，之后不再重试
{ disposeAll(); globalThis.__cards.length = 0; globalThis.__exitCode = 3; const { handlers, warns } = makeCtx({ deferRetryMs: 200, deferMaxMs: 700 })
  await handlers['approval/request']({ agent: { session: S(42) }, toolName: 'write' }, async () => 'ok')
  await settle(1500)
  const n = globalThis.__cards.length
  await settle(900)
  expect('deferMaxMs: dropped after expiry with one warn, then no more attempts',
    warns.filter((w) => /defer expired/.test(w)).length === 1 && globalThis.__cards.length === n && n >= 3 && n <= 5,
    `attempts=${n} warns=${warns.join('|')}`)
  globalThis.__exitCode = 0
}
// 19) 队列未满时高优先级也插队；等待中的 completed 合并并带最新会话标题
{ disposeAll(); globalThis.__cards.length = 0; globalThis.__exitCode = 0; const { handlers } = makeCtx({})
  for (const [n, title] of [[81, 'Alpha'], [82, 'Beta'], [83, 'Gamma']]) ev(handlers, S(n), { type: 'session/title', data: { title } })
  ev(handlers, S(81), { type: 'turn/end', data: { reason: { kind: 'completed' } } })   // 立即开始播放
  ev(handlers, S(82), { type: 'turn/end', data: { reason: { kind: 'completed' } } })   // 等待中
  await handlers['approval/request']({ agent: { session: S(84) }, toolName: 'x' }, async () => 'ok')   // 应插到 Beta 前
  ev(handlers, S(85), { type: 'turn/end', data: { reason: { kind: 'blocked' } } })     // 排在 approval 后、Beta 前
  ev(handlers, S(83), { type: 'turn/end', data: { reason: { kind: 'completed' } } })   // 合并进等待中的 Beta
  await settle(500)
  const kinds = globalThis.__cards.map((c) => c.kind).join(',')
  expect('priority jumps ahead of waiting completed cards', kinds === 'completed,approval,blocked,completed', kinds)
  expect('merged completed names the latest session', globalThis.__cards[3]?.body === 'Gamma 等 2 个会话已完成', globalThis.__cards[3]?.body)
}
// 19b) 排队上限不丢高优先级卡片（maxQueue=1）
{ disposeAll(); globalThis.__cards.length = 0; const { handlers } = makeCtx({ maxQueue: 1 })
  const req = (n) => handlers['approval/request']({ agent: { session: S(n) }, toolName: 't' + n }, async () => 'ok')
  await req(90)                                                                          // 立即开始播放
  await req(91)                                                                          // 等待中，已达上限
  ev(handlers, S(92), { type: 'turn/end', data: { reason: { kind: 'completed' } } })     // 上限只约束低优先级
  await req(93)                                                                          // 高优先级：插到 completed 前，不丢
  await settle(500)
  const kinds = globalThis.__cards.map((c) => c.kind).join(',')
  expect('maxQueue never drops high-priority cards', kinds === 'approval,approval,approval,completed', kinds)
}
// 20) appName 自动探测：DSH_NODE_EXECUTABLE(.exe) 优先，否则 process.execPath
{ disposeAll()
  const old = process.env.DSH_NODE_EXECUTABLE
  try {
    process.env.DSH_NODE_EXECUTABLE = 'C:\\Program Files\\DeepSeek Harness\\DeepSeek Harness.exe'
    expect('detectAppName from DSH_NODE_EXECUTABLE', mod.detectAppName() === 'DeepSeek Harness', mod.detectAppName())
    delete process.env.DSH_NODE_EXECUTABLE
    expect('detectAppName fallback to execPath', mod.detectAppName() === 'node', mod.detectAppName())
  } finally { if (old !== undefined) process.env.DSH_NODE_EXECUTABLE = old }
}

// 21) 宿主标题服务：重载插件之前创建的会话也能拿到标题
{ disposeAll(); globalThis.__cards.length = 0
  const { handlers } = makeCtx({}, (name) => (name === 'sessionTitle' ? { get: (s) => (s?.id === 'sess-100' ? { title: '巡检员', source: { kind: 'user' } } : undefined) } : undefined))
  ev(handlers, S(100), { type: 'turn/end', data: { reason: { kind: 'completed' } } }); await settle()
  const c = globalThis.__cards[0]
  expect('title service supplies titles for pre-existing sessions', c?.body === '巡检员 · 本轮已结束', c?.body)
}

disposeAll()
console.log(results.join('\n'))
console.log(`${results.filter((r) => r.startsWith('PASS')).length}/${results.length} pass`)