import process from 'node:process'
import { randomUUID } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { readPayload } from './hook-io.mjs'
import { readMark, writeMark } from './session-mark.mjs'

// Only an answer to our pending question counts. Ordinary messages about a
// phone or a computer must never silently change the user's session choice.
export function confirmedRemoteAnswer(prompt) {
  const answer = String(prompt ?? '').trim()
  if (/^(?:远端|手机|remote)$/i.test(answer)) return true
  if (/^(?:本机|电脑|local)$/i.test(answer)) return false
  return null
}

export function rememberConfirmation(payload, env = process.env) {
  const sessionId = payload?.session_id
  const mark = readMark(sessionId, env)
  if (typeof mark?.manualRemote === 'boolean') {
    // Keep an active task's explicit choice alive without retaining abandoned
    // session files forever. This runs only on user messages, not tool calls.
    writeMark(sessionId, {}, env)
    return null
  }
  if (!mark?.awaitingManualRemote) return null
  const manualRemote = confirmedRemoteAnswer(payload?.prompt)
  // The question ends the turn, so the very next message is the answer or it
  // is not coming. Left pending, a bare "local" typed hours later for some
  // other reason would be recorded as this session's device for a month.
  if (manualRemote === null) {
    writeMark(sessionId, { awaitingManualRemote: false }, env)
    return null
  }
  return writeMark(sessionId, { manualRemote, awaitingManualRemote: false }, env)
}

async function main() {
  const payload = await readPayload()
  // A host-independent turn marker; no prompt content is persisted. Reusing
  // the host's turn id keeps later events that do and do not carry `turn_id`
  // on the same key, so one turn cannot be corrected twice.
  if (payload?.session_id) {
    const turn = typeof payload.turn_id === 'string' && payload.turn_id ? payload.turn_id : randomUUID()
    writeMark(payload.session_id, { presentationTurn: turn })
  }
  const saved = payload && rememberConfirmation(payload)
  if (!saved) return
  const mode = saved.manualRemote ? 'remote' : 'local'
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'UserPromptSubmit',
      additionalContext: `User confirmed ${mode} mode. Continue the current task; use mp interaction for a substantial remote decision, normal chat when local.`,
    },
  }) + '\n')
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  await main()
}
