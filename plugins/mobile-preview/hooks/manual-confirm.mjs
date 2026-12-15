import process from 'node:process'
import { randomUUID } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { readPayload } from './hook-io.mjs'
import {
  isNonInteractiveEnv, isNonInteractiveMark, isSubagentPayload, readMark,
  syncTurnDeviceMode, writeDeviceMode, writeMark,
} from './session-mark.mjs'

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
  if (mark?.awaitingManualRemote) {
    const manualRemote = confirmedRemoteAnswer(payload?.prompt)
    // The question ends the turn, so the very next message is the answer or it
    // is not coming. Left pending, a bare "local" typed hours later for some
    // other reason would be recorded globally for future sessions.
    if (manualRemote === null) {
      writeMark(sessionId, { awaitingManualRemote: false }, env)
      return null
    }
    const host = payload?.hookEventName ? 'antigravity' : 'hook'
    writeDeviceMode(manualRemote ? 'remote' : 'local', { source: 'manual', host }, env)
    writeMark(sessionId, {
      awaitingManualRemote: false,
      manualRemote: undefined,
      manualRemoteAt: undefined,
    }, env)
    return { manualRemote, global: true }
  }
  if (typeof mark?.manualRemote === 'boolean') {
    // Keep an active explicit --session override alive without retaining
    // abandoned session files forever. Runs only on user messages, not tools.
    writeMark(sessionId, {}, env)
  }
  return null
}

async function main() {
  const payload = await readPayload()
  if (isSubagentPayload(payload) || isNonInteractiveEnv(process.env)) return
  const existingMark = payload?.session_id ? readMark(payload.session_id) : null
  if (isNonInteractiveMark(existingMark, process.env)) return
  // A host-independent turn marker; no prompt content is persisted. Reusing
  // the host's turn id keeps later events that do and do not carry `turn_id`
  // on the same key, so one turn cannot be corrected twice.
  if (payload?.session_id) {
    const turn = typeof payload.turn_id === 'string' && payload.turn_id ? payload.turn_id : randomUUID()
    writeMark(payload.session_id, { presentationTurn: turn })
  }
  const saved = payload && rememberConfirmation(payload)
  if (!saved) {
    const mark = payload?.session_id ? readMark(payload.session_id) : null
    syncTurnDeviceMode(payload?.session_id, mark, { checkDesktop: false })
    return
  }
  const mode = saved.manualRemote ? 'remote' : 'local'
  const guidance = saved.manualRemote
    ? 'use `mp start --serve <built.html>` for HTML reports and `mp interaction ask` for substantial decisions.'
    : 'use the host HTML viewer / `file:///` link for HTML reports, `mp interaction ask --local` for substantial decisions, and normal chat for simple questions.'
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'UserPromptSubmit',
      additionalContext: `User confirmed ${mode} mode globally (remembered for future sessions). Continue the current task; ${guidance}`,
    },
  }) + '\n')
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  await main()
}
