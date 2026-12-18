import { apply } from './index.js'

const handlers = {}
const ctx = {
  logger: { warn: (text) => console.log('[warn]', text) },
  get: () => undefined,
  webServer: { getOrigin: () => 'http://127.0.0.1:62206' },
  connection: { authenticatedUrl: (base) => `${base}?token=selftest-${Date.now()}` },
  effect: (fn) => { fn() },
  on: (name, fn) => { handlers[name] = fn },
}

apply(ctx, { timeoutMs: 3500, sound: false })

const session = {
  id: 'sess-abcdef',
  header: { cwd: 'C:/Users/NULL/Documents/deepseek-harness/default-workspace' },
}

console.log('handlers:', Object.keys(handlers).join(','))

handlers['session/event'](session, { type: 'turn/end', data: { reason: { kind: 'completed' } } })
console.log('fired turn/end completed')

await new Promise((resolve) => setTimeout(resolve, 1200))

const outcome = await handlers['approval/request'](
  { agent: { session }, toolName: 'pwsh', reason: '执行一次写操作，需要批准' },
  () => Promise.resolve('unavailable'),
)
console.log('approval waterfall passthrough ->', outcome)

const answer = await handlers['user-questions/request'](
  { agent: { session }, questions: [{ id: 'q1', question: '要现在发布吗？', options: [{ label: '是' }] }] },
  () => Promise.resolve({ answers: [] }),
)
console.log('question waterfall passthrough ->', JSON.stringify(answer))

await new Promise((resolve) => setTimeout(resolve, 8000))
console.log('done')
