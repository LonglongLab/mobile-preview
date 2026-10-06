import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createConnection } from 'node:net'

export function callHappyWake(pipe, request) {
  return new Promise((resolve, reject) => {
    const socket = createConnection(pipe)
    let buffer = ''
    const timer = setTimeout(() => { socket.destroy(); reject(new Error('webpage receipt channel timed out')) }, 12_000)
    const finish = (error, value) => { clearTimeout(timer); socket.destroy(); error ? reject(error) : resolve(value) }
    socket.setEncoding('utf8')
    socket.on('connect', () => socket.write(JSON.stringify(request) + '\n'))
    socket.on('data', chunk => {
      buffer += chunk
      if (buffer.length > 4096) return finish(new Error('invalid receipt acknowledgement'))
      if (!buffer.includes('\n')) return
      try { finish(null, JSON.parse(buffer.slice(0, buffer.indexOf('\n')))) }
      catch { finish(new Error('invalid receipt acknowledgement')) }
    })
    socket.on('error', error => finish(error))
    socket.on('close', () => finish(new Error('receipt channel closed')))
  })
}

const THREAD = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/
const root = () => process.env.MP_STATE_DIR || join(process.env.LOCALAPPDATA || process.env.HOME || process.cwd(), 'mobile-preview')

export function readHappyWakeBinding(threadId, stateRoot = root()) {
  if (!THREAD.test(threadId || '') || threadId.includes('..')) return null
  try {
    const binding = JSON.parse(readFileSync(join(stateRoot, 'happy-wake', `${threadId}.json`), 'utf8'))
    if (binding.threadId !== threadId || binding.kind !== 'happy-codex' || !binding.pipe || !binding.token) return null
    process.kill(binding.pid, 0)
    return binding
  } catch { return null }
}

export function captureInteractionOwner(env = process.env, stateRoot = root()) {
  const threadId = env.CODEX_THREAD_ID || env.CODEX_SESSION_ID
  const binding = readHappyWakeBinding(threadId, stateRoot)
  return binding ? { kind: 'happy-codex', threadId, sessionId: binding.sessionId } : null
}

// Notify only the session which created the form. Answers remain in the local
// interaction record and are retrieved by its usual `wait` command.
export async function notifyInteractionOwner(record, { stateRoot = root(), call = callHappyWake } = {}) {
  if (record.stage !== 'submitted' || !record.response || !record.owner || record.deliveredAt || record.wakeAcceptedAt) return { status: 'unneeded' }
  if (record.owner.kind !== 'happy-codex') return { status: 'unneeded' }
  const binding = readHappyWakeBinding(record.owner.threadId, stateRoot)
  if (!binding || binding.sessionId !== record.owner.sessionId) return { status: 'unavailable' }
  const result = await call(binding.pipe, {
    op: 'interaction-submitted', token: binding.token, id: record.id,
    revision: record.response.revision, receiptId: record.response.receiptId,
  }, { connectTimeoutMs: 3000, timeoutMs: 10_000 })
  return result
}
