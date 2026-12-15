import process from 'node:process'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { readPayload } from './hook-io.mjs'
import {
  claimPresentationTurn, confirmReason, hasOpenInteraction, htmlRepliesOn, isNonInteractiveEnv,
  isNonInteractiveMark, isSubagentPayload, readMark, recordConfirmAsk, remoteStatus, stateDir,
  syncTurnDeviceMode, writeMark,
} from './session-mark.mjs'
import { weigh } from './cjk.mjs'
import { decisionReason, PREVIEW_REASON, reportReason } from './prompt-policy.mjs'

// The last of three triggers, and the only one that fires after the fact.
//
// It exists for the shape this whole feature was built for: the model writes
// two thousand words laying out five decisions, ends with "which do you
// prefer", and stops — leaving the person to read all of it on a phone and
// type an answer back. The other two triggers try to prevent that; this one
// notices it happened and asks for the page before the user has to.
//
// The tokens for that message are already spent, so this is a fallback, not a
// plan. On Codex it is the main line of defence anyway: that host's own
// instructions steer a must-answer question into exactly this shape.
//
// Everything here is about not becoming a nuisance. It reads the shape of the
// message, never its subject; it stays out of the way when a page is already
// open; and it gives up after two attempts in a session rather than arguing
// with a model that has a reason to write this way.

// Weighted, not counted: the same message runs about a third as many
// characters in Chinese, so a raw 1500 would have meant this hook needed a
// message three times longer before it fired — and on Codex it is the only
// trigger there is.
const LONG_MESSAGE = 2_400
// The tail stays a raw slice. All it looks for is whether the message ends by
// asking, and a window that is generous in CJK errs toward firing, which is
// the safe direction for a hook that only ever asks for a better page.
const TAIL = 300
const MAX_BLOCKS = 2
const MAX_REPORT_BLOCKS = 2

// An enumerated list at the end of a long message: "1." / "1)" / "- " / "(a)"
// at the start of a line, which is how options get written out in prose.
const ENUMERATED = /^[ \t]*(?:[-*•]|\(?[0-9a-dA-D][.)、）])\s+\S/m
const ASKS = /[?？]/
const ENUMERATED_ALL = new RegExp(ENUMERATED.source, 'gm')
// A question that asks the user to pick among things. Without one of these, a
// lone question at the end is a go-ahead — "要开始吗？", "shall I proceed?",
// "先写方案还是直接改？" — and a page with one button is slower than typing "好".
const CHOOSES = /哪|选|排序|排个|优先|倾向|偏好|\bwhich\b|\bprefer|\brank|\bchoose|\bpick\b/i

const REASON = decisionReason()

// Only a confirmed remote session requires a remote preview link. Unknown
// device origin must not force a local user to expose a service.
//
// The path part is plain ASCII URL characters only. Markdown (`code`, **bold**)
// and Chinese prose, which puts no space after a link, would otherwise run
// straight into the URL and make a correct pair of links fail to match.
const LOCAL_ADDRESS = /\bhttps?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?::\d+)?(?![\w-]|\.\w)(?:[/?#][\w\-.~:/?#@!$&+,;=%]*)?/gi
const REMOTE_ADDRESS = /\bhttps:\/\/[a-z0-9-]+\.trycloudflare\.com(?:[/?#][\w\-.~:/?#@!$&+,;=%]*)?/gi

// Sentence punctuation that ends up glued to a URL's tail.
function cleanUrl(raw) {
  return new URL(raw.replace(/[.,;:!?]+$/, ''))
}

const LOCAL_REASON = PREVIEW_REASON

// The same page at the desk. A wall of options is no easier to weigh on a
// monitor than on a phone — the page is what draws the comparison and turns
// the answer into JSON — so a known-local session gets it too, just without
// the tunnel, which there is only a slower way to reach a port they can open.
//
// But at the desk it is only a hint to the user, never a block. A block
// re-runs the model and prints a "Hook re-prompted" panel; when the shape was
// misread — a plan ending in "要开始吗？" — that is a wasted turn and a wall of
// hook text, for a reader who could have scrolled up anyway. So the user sees
// one line and decides; asking for the page is one word.
const LOCAL_DECISION_HINT = 'mobile-preview：上面这条像是要你在几个选项里挑。想在页面上选，回复「做成页面」即可。'
  + ' / This looks like a choice for you — reply "make it a page" to get one.'

const CONFIRM_LEAD = 'This reply needs an HTML page.'

// ---- the switch: `mp html on` ----
//
// Not a decision, just a lot to read: a comparison in tables, an
// investigation in sections. Off by default and only ever the user's choice —
// the hook cannot tell a reply that reads better as a page from one that is
// long because the work was, and guessing would put a toll on every long
// answer. Once they have said they want it, the shape is enough.
const REPORT_LONG = 4_500
const REPORT_VERY_LONG = 12_000
const TABLE = /^[ \t]*\|.*\|[ \t]*\r?\n[ \t]*\|?[ \t]*:?-{3,}/m
const HEADING = /^#{1,6}[ \t]+\S/gm

export function looksLikeAComplexReply(message) {
  const text = String(message ?? '')
  const size = weigh(text)
  if (size > REPORT_VERY_LONG) return true
  if (size <= REPORT_LONG) return false
  return TABLE.test(text) || (text.match(HEADING) || []).length >= 4
}

const REPORT_LOCAL = reportReason()
const REPORT_REMOTE = reportReason(true)

function matchingRemoteLink(text, local, env) {
  const port = Number(local.port || (local.protocol === 'https:' ? 443 : 80))
  const root = stateDir(env)
  const candidates = [join(root, 'previews', `${port}.json`)]
  try {
    for (const name of readdirSync(join(root, 'interactions'))) {
      if (/^i-[a-z0-9]+\.json$/.test(name)) candidates.push(join(root, 'interactions', name))
    }
  } catch {
    // No interaction directory is common for a plain app preview.
  }
  for (const file of candidates) {
    try {
      const state = JSON.parse(readFileSync(file, 'utf8'))
      if (Number(state.targetPort ?? state.formPort) !== port || !state.tunnelUrl || !state.sessionToken) continue
      if (state.expiresAt && Date.now() > state.expiresAt) continue
      for (const raw of text.match(REMOTE_ADDRESS) || []) {
        const link = cleanUrl(raw)
        if (link.origin !== new URL(state.tunnelUrl).origin) continue
        if (link.pathname !== local.pathname || link.hash !== local.hash) continue
        if ([...local.searchParams].some(([key, value]) => !link.searchParams.getAll(key).includes(value))) continue
        if (link.searchParams.get('__mp_token') === state.sessionToken
          || link.searchParams.get('t') === state.sessionToken) return true
      }
    } catch {
      // Missing or unreadable state cannot prove that a link is usable.
    }
  }
  return false
}

export function handsOverLocalAddress(message, env = process.env) {
  const text = String(message ?? '')
  const urls = text.match(LOCAL_ADDRESS) || []
  return urls.some((url) => {
    try {
      return !matchingRemoteLink(text, cleanUrl(url), env)
    } catch {
      return true
    }
  })
}

export function looksLikeAnUnansweredDecision(message) {
  const text = String(message ?? '')
  if (weigh(text) <= LONG_MESSAGE) return false
  const tail = text.slice(-TAIL)
  // A list with no question: the options are the ending.
  // Options are counted, not spotted: one bullet is a note, two are a choice.
  const options = (part) => (part.match(ENUMERATED_ALL) || []).length
  if (!ASKS.test(tail)) return CHOOSES.test(tail) && options(tail) >= 2
  const last = Math.max(tail.lastIndexOf('?'), tail.lastIndexOf('？'))
  // Options written out after the question.
  if (options(tail.slice(last + 1)) >= 2) return true
  // A numbered list of questions: several decisions, not one.
  const asked = tail.split(/\r?\n/).filter((line) => ENUMERATED.test(line) && ASKS.test(line)).length
  if (asked >= 2) return true
  // One question at the end: only a choice is worth a page, not a go-ahead.
  const sentence = tail.slice(0, last).split(/[。！!？?\n]|\.\s/).pop()
  return CHOOSES.test(sentence)
}

export function decide(payload, {
  remote = false, confirmed = true, local = false, blocks = 0, reportBlocks = 0, pageOpen = false, html = false, env = process.env,
} = {}) {
  // Already blocked once and re-entered: whatever the model does next, this
  // hook must not be what decides it cannot finish.
  if (payload?.stop_hook_active) return null
  // Unknown is not remote. Keep the preview guard for confirmed remote users.
  if (remote && !local && handsOverLocalAddress(payload?.last_assistant_message, env)) {
    return { block: LOCAL_REASON, kind: 'preview' }
  }
  // The model did open a page — the message is describing it, not replacing
  // it. These two read almost identically in the text and are opposites.
  if (pageOpen) return null
  const message = payload?.last_assistant_message
  if (looksLikeAnUnansweredDecision(message)) {
    if (blocks >= MAX_BLOCKS) return null
    if (remote) return { block: REASON, kind: 'decision' }
    if (local) return { hint: LOCAL_DECISION_HINT, kind: 'hint' }
  }
  if (html && looksLikeAComplexReply(message)) {
    if (reportBlocks >= MAX_REPORT_BLOCKS) return null
    if (!confirmed) return { block: confirmReason(payload?.session_id, CONFIRM_LEAD), kind: 'confirm' }
    return { block: remote ? REPORT_REMOTE : REPORT_LOCAL, kind: 'report' }
  }
  return null
}

async function main() {
  const payload = await readPayload()
  if (!payload || isSubagentPayload(payload) || isNonInteractiveEnv(process.env)) return

  const initialMark = readMark(payload?.session_id)
  if (isNonInteractiveMark(initialMark, process.env)) return
  const mark = syncTurnDeviceMode(payload?.session_id, initialMark, { checkDesktop: true })
  const verdict = decide(payload, {
    ...remoteStatus(mark),
    blocks: Number(mark?.blocks ?? 0),
    reportBlocks: Number(mark?.reportBlocks ?? 0),
    pageOpen: hasOpenInteraction(),
    html: htmlRepliesOn(),
  })
  if (!verdict) return
  // A localhost link sent to a confirmed remote user does not open at all, so
  // the preview guard is not a presentation preference and never shares the
  // per-turn budget; stop_hook_active alone keeps it from looping.
  if (verdict.kind !== 'preview' && !claimPresentationTurn(payload)) return

  // A hint shares the budget: ignored twice, it has said what it had to say.
  if (verdict.kind === 'decision' || verdict.kind === 'hint') {
    writeMark(payload.session_id, { blocks: Number(mark?.blocks ?? 0) + 1 })
  }
  if (verdict.kind === 'report') {
    writeMark(payload.session_id, { reportBlocks: Number(mark?.reportBlocks ?? 0) + 1 })
  }
  if (verdict.kind === 'confirm') recordConfirmAsk(payload.session_id, mark)
  const output = verdict.hint ? { systemMessage: verdict.hint } : { decision: 'block', reason: verdict.block }
  process.stdout.write(`${JSON.stringify(output)}\n`)
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  await main()
}
