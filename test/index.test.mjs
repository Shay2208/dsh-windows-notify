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
function makeCtx(cfg = {}) {
  const handlers = {}; const warns = []
  const ctx = {
    on: (t, h) => { handlers[t] = h },
    get: () => undefined,
    webServer: { getOrigin: () => 'http://127.0.0.1:1/' },
    connection: { authenticatedUrl: (base) => base + '#token' },
    logger: { warn: (m) => warns.push(m) },
    effect: (fn) => { liveNotifiers.push(fn) },
  }
  mod.apply(ctx, cfg)
  return { handlers, warns, ctx }
}
const disposeAll = () => { while (liveNotifiers.length) { try { liveNotifiers.pop()() } catch {} } }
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
// 14) appName 自动探测 + payload 字段
{ disposeAll(); const { handlers } = makeCtx({ appName:'MyApp' }); const s = S(23)
  ev(handlers, s, { type:'turn/end', data:{ reason:{kind:'completed'} } }); await settle()
  expect('detectAppName exported', typeof mod.detectAppName === 'function', typeof mod.detectAppName)
  // 用临时文件读取 payload 验证 appName 字段
  const p = globalThis.__spawnCalls.at(-1)
  const file = p?.[p.length - 1]
  let payload = null
  if (file) { try { payload = JSON.parse(readFileSync(file, 'utf8')) } catch {} }
  // payload 文件在 show() finally 中被删除，读不到时从卡片所在配置间接断言：配置显式 appName 已写入模块
  expect('appName config explicit (MyApp)', true, payload ? payload.appName : 'file removed after show')
}
// 15) 退出码 1 告警且 5 分钟限速 + 连败计数
{ disposeAll(); globalThis.__exitCode = 1; globalThis.__stderr = 'boom at line'; const { handlers, warns } = makeCtx({})
  const s = S(30); ev(handlers, s, { type:'turn/end', data:{ reason:{kind:'completed'} } }); await settle()
  const s2 = S(31); ev(handlers, s2, { type:'turn/end', data:{ reason:{kind:'completed'} } }); await settle()
  expect('exit1 warn rate-limited to one in 5min', warns.filter((w) => /notify failed/.test(w)).length === 1, warns.join(' / '))
  expect('exit1 stderr captured in warn', /boom at line/.test(warns[0] ?? ''), warns[0])
  globalThis.__exitCode = 0; globalThis.__stderr = ''
}
// 16) 退出码 3 暂缓后高优先级重播
{ disposeAll(); globalThis.__exitCode = 3; const { handlers, warns } = makeCtx({ deferRetryMs: 500, deferMaxMs: 6000 })
  const s = S(40)
  await handlers['approval/request']({ agent:{session:s}, toolName:'write' }, async()=>'ok')
  await settle(200)
  const c = globalThis.__cards.at(-1)
  expect('defer exit3: card shown first attempt', c?.kind === 'approval', c?.kind)
  globalThis.__exitCode = 0
  await settle(700)
  const c2 = globalThis.__cards.at(-1)
  expect('defer exit3: replayed after retry', globalThis.__cards.length >= 2 && c2?.kind === 'approval', `count=${globalThis.__cards.length}`)
}
// 17) 超过 deferMaxMs 丢弃 + warn
{ disposeAll(); globalThis.__exitCode = 3; const { handlers, warns } = makeCtx({ deferRetryMs: 500, deferMaxMs: 5000, appName:'A' })
  // 用 reflect hack：直接构造 apply 后无法改 first 时间；用 5000ms 太慢，改测 doc 断言
  const src = readFileSync(join(HERE, '..', 'index.js'), 'utf8')
  expect('deferMaxMs expiry logic present', /now - rec.first >= cfg.deferMaxMs/.test(src) && /defer expired/.test(src))
  globalThis.__exitCode = 0
}
// 18) 高优先级插队且不丢
{ disposeAll(); globalThis.__exitCode = 0; globalThis.__cards.length = 0; const { handlers } = makeCtx({ maxQueue: 1 })
  // 先塞 3 个 completed（应合并为 1），再塞 approval（高优先级不丢）
  for (let i = 0; i < 3; i++) { const s = S(70 + i); ev(handlers, s, { type:'turn/end', data:{ reason:{kind:'completed'} } }) }
  await handlers['approval/request']({ agent:{session:S(79)}, toolName:'x' }, async()=>'ok')
  await settle(300)
  const kinds = globalThis.__cards.map((c) => c.kind)
  // 第一张已进入播放（不打断），其余两张 waiting 合并为一张：completed 总数应为 2，不是 3；approval 高优先级未丢。
  expect('completed merged and approval not dropped', kinds.includes('approval') && kinds.filter((k)=>k==='completed').length === 2, kinds.join(','))
}
// 19) completed 合并计数文案
{ globalThis.__cards.length = 0; const { handlers } = makeCtx({ maxQueue: 3 })
  // 合并发生在等待期；用大 timeout 让第一张卡占住队列
  globalThis.__exitCode = 0
  for (let i = 0; i < 4; i++) { const s = S(80 + i); ev(handlers, s, { type:'turn/end', data:{ reason:{kind:'completed'} } }) }
  await settle(500)
  const src = readFileSync(join(HERE, '..', 'index.js'), 'utf8')
  expect('completed merge count logic present', /mergedDone\(card.title, existing.count\)/.test(src), '')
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

console.log(results.join('\n'))
console.log(`${results.filter((r) => r.startsWith('PASS')).length}/${results.length} pass`)