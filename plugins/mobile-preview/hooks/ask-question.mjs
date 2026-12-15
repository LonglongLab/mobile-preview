import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { readPayload } from './hook-io.mjs'
import {
  claimPresentationTurn, isNonInteractiveEnv, isNonInteractiveMark, isSubagentPayload,
  readMark, remoteStatus, syncTurnDeviceMode,
} from './session-mark.mjs'
import { weigh } from './cjk.mjs'
import { decisionReason } from './prompt-policy.mjs'

// Intercept native question tools only in confirmed remote sessions when the
// question would render as an awkward phone wall of text. Local/unknown
// sessions keep the host's native interactive picker untouched.

const MANY_OPTIONS = 3
const EXPLAINED_OPTIONS = 240
const MANY_QUESTIONS = 2
const SUBSTANTIAL = 450
const LONG = 750

const REASON = decisionReason()

function strings(value, depth = 0) {
  if (depth > 4) return []
  if (typeof value === 'string') return [value]
  if (Array.isArray(value)) return value.flatMap((v) => strings(v, depth + 1))
  if (value && typeof value === 'object') return Object.values(value).flatMap((v) => strings(v, depth + 1))
  return []
}

function size(value) {
  return strings(value).reduce((n, s) => n + weigh(s), 0)
}

export function shapeOf(input) {
  const questions = Array.isArray(input?.questions) ? input.questions : []
  const options = questions.map((q) => (Array.isArray(q?.options) ? q.options : []))

  return {
    count: questions.length,
    load: size(questions),
    maxOptions: Math.max(0, ...options.map((o) => o.length)),
    heaviestOptions: Math.max(0, ...options.map((o) => size(o))),
  }
}

export function decide({ tool_name: tool, tool_input: input } = {}, {
  remote = false,
} = {}) {
  if (!remote) return null
  if (!/^(AskUserQuestion|request_user_input(_async)?)$/.test(String(tool ?? ''))) return null

  const s = shapeOf(input)
  if (!s.count) return null

  const tooMuchToCompare = s.maxOptions >= MANY_OPTIONS && s.heaviestOptions > EXPLAINED_OPTIONS
  const tooManyAtOnce = s.count >= MANY_QUESTIONS && s.load > SUBSTANTIAL
  const tooMuchToRead = s.load > LONG
  if (!tooMuchToCompare && !tooManyAtOnce && !tooMuchToRead) return null

  return { deny: REASON, shape: s }
}

async function main() {
  const payload = await readPayload()
  if (!payload || isSubagentPayload(payload) || isNonInteractiveEnv(process.env)) return

  const initialMark = readMark(payload?.session_id)
  if (isNonInteractiveMark(initialMark, process.env)) return
  const mark = syncTurnDeviceMode(payload?.session_id, initialMark, { checkDesktop: true })
  const verdict = decide(payload, remoteStatus(mark))
  if (!verdict) return
  if (!claimPresentationTurn(payload)) return

  process.stdout.write(`${JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: verdict.deny,
    },
  })}\n`)
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  await main()
}
