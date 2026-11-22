import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { readPayload } from './hook-io.mjs'
import {
  claimPresentationTurn, confirmReason, isSubagentPayload, readMark, recordConfirmAsk, remoteStatus, syncTurnDeviceMode,
} from './session-mark.mjs'
import { weigh } from './cjk.mjs'
import { decisionReason } from './prompt-policy.mjs'

// The second of three triggers, and the most precise one: the model has
// already decided it needs the person, and is about to put the question in
// the chat. That is the moment to say "this one is too big to answer there".
//
// Precise, but not sufficient on its own. Claude Code reaches here for
// anything it wants to ask; Codex's own instructions tell it to write a
// question it must have answered as plain prose rather than call this tool at
// all, so on that host most of what we want to catch never arrives. The Stop
// hook is what covers that, at the cost of the prose having been written.
//
// The test is the shape of the question, never its subject. A hook cannot
// tell whether a decision is important, and a hook that guessed would be
// wrong in both directions; how much there is to read, and how many ways
// there are to answer, it can measure.

// Three or more options are a comparison, and a comparison whose options each
// need a sentence of explanation is one the chat renders as a wall of text.
const MANY_OPTIONS = 3
const EXPLAINED_OPTIONS = 150
// Two questions at once are almost always related — answering one changes what
// the other means — and a chat has no way to show that.
const MANY_QUESTIONS = 2
const SUBSTANTIAL = 250
// One question that simply takes this much reading.
const LONG = 400
// At the desk the host's own picker is right there and reads fine, so only a
// question several times past the phone's bar is worth a page: options that
// each carry a paragraph, or a question that is really a short essay.
const LOCAL_EXPLAINED_OPTIONS = 450
const LOCAL_LONG = 900


const REASON = decisionReason()
const LOCAL_REASON = decisionReason(true)

const CONFIRM_LEAD = 'This decision needs an HTML interaction page.'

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

// Both hosts nest the questions under `questions`; what sits inside one
// differs (Claude Code: question/header/options[{label,description}], Codex:
// a title and its answers, which may be bare strings), so nothing below reads
// a field by name.
export function shapeOf(input) {
  const questions = Array.isArray(input?.questions) ? input.questions : []
  const options = questions.map((q) => (Array.isArray(q?.options) ? q.options : []))

  return {
    count: questions.length,
    load: size(questions),
    maxOptions: Math.max(0, ...options.map((o) => o.length)),
    // Per question, not across all of them: three explained options in one
    // question is the wall, three questions with one option each is not.
    heaviestOptions: Math.max(0, ...options.map((o) => size(o))),
  }
}

export function decide({ tool_name: tool, tool_input: input, session_id: sessionId } = {}, {
  remote = false, confirmed = true, local = false,
} = {}) {
  if (!/^(AskUserQuestion|request_user_input(_async)?)$/.test(String(tool ?? ''))) return null

  const s = shapeOf(input)
  if (!s.count) return null

  const tooMuchToCompare = s.maxOptions >= MANY_OPTIONS && s.heaviestOptions > EXPLAINED_OPTIONS
  const tooManyAtOnce = s.count >= MANY_QUESTIONS && s.load > SUBSTANTIAL
  const tooMuchToRead = s.load > LONG
  if (!tooMuchToCompare && !tooManyAtOnce && !tooMuchToRead) return null

  if (remote) return { deny: REASON, shape: s }
  const heavy = (s.maxOptions >= MANY_OPTIONS && s.heaviestOptions > LOCAL_EXPLAINED_OPTIONS) || s.load > LOCAL_LONG
  // Unknown device origin must not turn ordinary preference questions into
  // device setup. Ask only once this needs a page even at the desk.
  if (!confirmed && heavy) return { deny: confirmReason(sessionId, CONFIRM_LEAD), shape: s, kind: 'confirm' }
  if (!local) return null
  return heavy ? { deny: LOCAL_REASON, shape: s, kind: 'local' } : null
}

async function main() {
  const payload = await readPayload()
  if (!payload || isSubagentPayload(payload)) return

  const initialMark = readMark(payload?.session_id)
  const mark = syncTurnDeviceMode(payload?.session_id, initialMark, { checkDesktop: true })
  const verdict = decide(payload, remoteStatus(mark))
  if (!verdict) return
  // At most one correction per user turn. No session cap here: the model is
  // about to put a wall of text in front of the user, and the per-turn claim
  // already keeps this from nagging. Stop keeps its own after-the-fact cap.
  if (!claimPresentationTurn(payload)) return

  if (verdict.kind === 'confirm') recordConfirmAsk(payload.session_id, mark)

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
