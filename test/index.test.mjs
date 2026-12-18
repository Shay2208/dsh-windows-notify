import { pathToFileURL } from 'node:url'
globalThis.__cards = []
const mod = await import(pathToFileURL('C:/Users/NULL/.dsh/bot/workspace/notify-preview/index-test/index.stub.mjs').href)
const handlers = {}
const warns = []
const ctx = {
  on: (type, handler) => { handlers[type] = handler },
  get: () => undefined,
  webServer: { getOrigin: () => 'http://127.0.0.1:1/' },
  connection: { authenticatedUrl: (base) => base + '#token' },
  logger: { warn: (m) => warns.push(m) },
  effect: () => {},
}
mod.apply(ctx, {})
const settle = () => new Promise((r) => setTimeout(r, 120))
const S = (n) => ({ id: 'sess-' + n, header: { cwd: 'C:\\x\\demo' } })
const results = []
const expectCards = async (name, run, want) => {
  globalThis.__cards.length = 0
  await run()
  await settle()
  const got = globalThis.__cards.map((c) => `${c.kind}:${c.title}`)
  results.push(`${got.join(' | ') === want ? 'PASS' : 'FAIL'} ${name} => [${got.join(' | ')}]`)
}
const ev = (s, e) => handlers['session/event'](s, e)
await expectCards('plain turn', async () => {
  const s = S(1)
  ev(s, { type: 'turn/start' })
  ev(s, { type: 'tool/ptc-dispatch-start', data: { name: 'pwsh', arguments: {} } })
  ev(s, { type: 'turn/end', data: { reason: { kind: 'completed' } } })
}, 'completed:任务完成')
await expectCards('turn stopped on an answering view', async () => {
  const s = S(2)
  ev(s, { type: 'turn/start' })
  ev(s, { type: 'tool/ptc-dispatch-start', data: { name: 'show_view', arguments: { view: { type: 'confirm' }, await_reply: true } } })
  ev(s, { type: 'turn/end', data: { reason: { kind: 'completed' } } })
}, 'question:需要你回答')
await expectCards('view without await_reply', async () => {
  const s = S(3)
  ev(s, { type: 'turn/start' })
  ev(s, { type: 'tool/ptc-dispatch', data: { name: 'show_view', arguments: { view: { type: 'table' }, await_reply: false } } })
  ev(s, { type: 'turn/end', data: { reason: { kind: 'completed' } } })
}, 'completed:任务完成')
await expectCards('ask_user turn: one question card, no completed card', async () => {
  const s = S(4)
  ev(s, { type: 'turn/start' })
  const next = async () => 'ok'
  const back = await handlers['user-questions/request']({ agent: { session: s }, questions: [{ question: 'A?' }] }, next)
  if (back !== 'ok') results.push('FAIL waterfall did not pass through')
  ev(s, { type: 'turn/end', data: { reason: { kind: 'completed' } } })
}, 'question:需要你回答')
await expectCards('blocked turn', async () => {
  const s = S(5)
  ev(s, { type: 'turn/start' })
  ev(s, { type: 'turn/end', data: { reason: { kind: 'blocked' } } })
}, 'blocked:任务阻塞')
await expectCards('subagent turn stays silent', async () => {
  const s = { id: 'sess-6', header: { cwd: 'C:\\x\\demo', origin: 'subagent' } }
  ev(s, { type: 'turn/start' })
  ev(s, { type: 'turn/end', data: { reason: { kind: 'completed' } } })
}, '')
const splice = (s, source) => ev(s, { type: 'agent/inbox/spliced', data: { target: 'next-turn', inserted: [{ role: 'user', content: [], source }] } })
await expectCards('delegated work report back to the Bot stays silent', async () => {
  const s = S(7); splice(s, { kind: 'bot', form: 'relay', role: 'report' }); ev(s, { type: 'turn/start' })
  ev(s, { type: 'turn/end', data: { reason: { kind: 'completed' } } })
}, '')
await expectCards('scheduled task turn stays silent', async () => {
  const s = S(8); splice(s, { kind: 'schedule' }); ev(s, { type: 'turn/start' })
  ev(s, { type: 'turn/end', data: { reason: { kind: 'completed' } } })
}, '')
await expectCards('group chat post by another Bot stays silent', async () => {
  const s = S(9); splice(s, { kind: 'bot', form: 'relay', role: 'post' }); ev(s, { type: 'turn/start' })
  ev(s, { type: 'turn/end', data: { reason: { kind: 'blocked' } } })
}, '')
await expectCards('handoff continuation of the user chat still notifies', async () => {
  const s = S(10); splice(s, { kind: 'bot', form: 'relay', role: 'handoff', handoff: true }); ev(s, { type: 'turn/start' })
  ev(s, { type: 'turn/end', data: { reason: { kind: 'completed' } } })
}, 'completed:任务完成')
await expectCards('question raised in a Bot-triggered turn still notifies, no completed card', async () => {
  const s = S(11); splice(s, { kind: 'bot', form: 'relay', role: 'report' }); ev(s, { type: 'turn/start' })
  await handlers['user-questions/request']({ agent: { session: s }, questions: [{ question: 'B?' }] }, async () => 'ok')
  ev(s, { type: 'turn/end', data: { reason: { kind: 'completed' } } })
}, 'question:需要你回答')
console.log(results.join('\n'))
console.log('warns=' + warns.length)
