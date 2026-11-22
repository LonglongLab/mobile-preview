// A skill only fires when the model thinks of it, and the model thinks of it
// from the words the user typed. Someone holding a phone does not type "use the
// mobile-preview plugin" — they type "show me how it looks now", and get back a
// http://localhost:5173 that on their device points at the phone itself.
//
// This hook does not try to guess what the user wants. It answers the one
// question that can be answered without guessing: is the person on the other end
// still sitting at this machine? A Happy session is a phone session by
// construction, so in one of those, a local address is never a deliverable.
//
// Detection deliberately does not scan the environment for the substring
// "happy": a machine that uses Happy at all has it in NO_PROXY and in PATH, so
// that test reports every local terminal session as remote too.
//
// The same file serves Claude Code and Codex: both discover
// <plugin>/hooks/hooks.json, both substitute ${CLAUDE_PLUGIN_ROOT}, and both
// read back the same {hookSpecificOutput: {hookEventName, additionalContext}}.
// Only the detection differs, and that is handled below.

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { readPayload } from './hook-io.mjs'
import {
  claudeLocalUnbridged, envSaysHardRemote, htmlRepliesOn, isSubagentPayload,
  pruneMarks, readDeviceMode, readMark, writeMark,
} from './session-mark.mjs'
import { PAGE_STYLE, SCOPE } from './prompt-policy.mjs'

// Happy runs Claude Code out of its own npm package, so the SDK binary path is
// the marker that survives every launch mode we have seen. HAPPY_* variables
// only appear in some of them (a dev checkout exports HAPPY_PROJECT_ROOT, a
// plain `happy` install exports nothing), and CLAUDE_CODE_ENTRYPOINT is only
// forced to remote_mobile when the ambient environment had not already set it —
// this very session inherited `claude-desktop` and would have been missed.
const HAPPY_PACKAGE = /[\\/]node_modules[\\/](@[^\\/]+[\\/])?happy(-[a-z]+)?[\\/]/i
const HAPPY_LAUNCHER = /(^|[\\/"])happy(-cli)?(\.cmd|\.exe|\.ps1)?(\s|"|$)/i
const ANCESTOR_DEPTH = 12

// Codex leaves no such trace. Happy drives it as `codex app-server`, spawned
// with a plain inherited environment — nothing in it says "happy", and the one
// place the name does land, the rollout file's `originator: happy-codex`, is
// written 8–25 seconds into the session, long after this hook has to answer.
// What is always true is the process tree: the session's ancestors include the
// happy CLI. Reading it costs about a second on Windows, so it only runs for
// hosts whose environment could not answer on its own.
//
// The walk stops at the first ancestor that is already gone — Windows keeps no
// record of a dead parent. Normal spawn chains (happy → codex → hook) stay
// intact; a shell that emulates exec by respawning itself, as Git Bash's
// env.exe does, can sever the chain and the session is then read as local.
function windowsAncestorQuery(pid) {
  return [
    '$t=@{}; Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,CommandLine |',
    'ForEach-Object { $t[[int]$_.ProcessId] = $_ };',
    `$id=${pid}; for($i=0; $i -lt ${ANCESTOR_DEPTH}; $i++){`,
    '$p=$t[$id]; if(-not $p){break}; Write-Output $p.CommandLine; $id=[int]$p.ParentProcessId }',
  ].join(' ')
}

function defaultRun(file, args) {
  try {
    return execFileSync(file, args, {
      encoding: 'utf8',
      timeout: 8_000,
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    })
  } catch {
    // A session that cannot be classified is treated as local: saying nothing
    // is the failure this hook is allowed to have.
    return ''
  }
}

// One query, and the walk itself happens inside PowerShell: asking CIM once per
// level costs ~2.7s for a chain this deep against ~0.8s for the whole table,
// and this way only our own ancestors' command lines ever leave that process.
export function ancestorCommandLines({ pid = process.pid, platform = process.platform, run = defaultRun } = {}) {
  if (platform === 'win32') {
    const args = ['-NoProfile', '-NonInteractive', '-Command', windowsAncestorQuery(pid)]
    return run('powershell.exe', args).split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  }

  const table = new Map()
  for (const line of run('ps', ['-eo', 'pid=,ppid=,args=']).split('\n')) {
    const row = /^\s*(\d+)\s+(\d+)\s+(.*\S)\s*$/.exec(line)
    if (row) table.set(Number(row[1]), { ppid: Number(row[2]), command: row[3] })
  }

  const chain = []
  let id = pid
  for (let depth = 0; depth < ANCESTOR_DEPTH; depth++) {
    const entry = table.get(id)
    if (!entry) break
    chain.push(entry.command)
    id = entry.ppid
  }
  return chain
}

export function hasHappyAncestor(commandLines) {
  return commandLines.some((line) => HAPPY_PACKAGE.test(line) || HAPPY_LAUNCHER.test(line))
}

export function detectRemoteSession(env = process.env, options = {}) {
  if (envSaysHardRemote(env)) return { remote: true, via: 'env' }

  // Claude Code always exports its own executable path, so for that host the
  // check above is conclusive and no local session should pay for a scan.
  if (env.CLAUDECODE) return { remote: false, via: null }

  if (hasHappyAncestor(ancestorCommandLines(options))) return { remote: true, via: 'process-tree' }
  return { remote: false, via: null }
}

export const REMOTE_CONTEXT = `<mobile-preview>
Confirmed remote session: localhost links cannot reach this computer.
${SCOPE}
Only for requested previews, credentials or substantial user decisions, load the mobile-preview skill when needed.
- Preview: \`mp start --port <port>\` (\`--dev\` for dev servers); share its URL as a bare line, not a code block. Inspect with \`mp capture\`.
- Credentials: \`mp secret ask\`, \`mp secret wait\`, \`mp secret run\`; never request or print secrets in chat.
- Decisions: three or more options, multiple values, ordering or long reviews use \`mp interaction ask\`, then \`mp interaction wait --id <id>\`; "waiting": run wait again; "expired_link": reopen with \`--id <id>\`. A single yes/no stays in chat.
Load the skill before your first page. ${PAGE_STYLE}
PowerShell: use \`mp.cmd\`.
</mobile-preview>`

// Only when the user ran `mp html on`, and in any session, local or not. Said
// up front so the page is the first draft; the Stop hook catching it after
// the fact means the same reply gets written twice.
export const HTML_CONTEXT = `<mobile-preview-html>
HTML replies are on (\`mp html on\`). ${SCOPE}
Use a temp page when comparing or following changes takes effort. Keep simple answers in chat. ${PAGE_STYLE}
Use the host HTML viewer or an absolute file link; only confirmed remote delivery needs \`mp start --serve <file>\`.
Never ask device mode at startup or for ordinary questions. Only for needed HTML, prepare it first; if mode is still unknown, ask "远端还是本机？" before delivery.
Reply with one line of conclusion and the link. Short answers, code and logs stay in chat.
Substantial user decisions use \`mp interaction ask\` (\`--local\` at this computer); load the skill only when needed.
</mobile-preview-html>`

export const HTML_LOCAL_CONTEXT = `<mobile-preview-html>
HTML replies are on (\`mp html on\`). ${SCOPE}
Confirmed local mode: deliver local HTML directly without asking local/remote; only switch via \`mp remote on\` if the user explicitly asks for remote/phone delivery.
Use a temp page when comparing or following changes takes effort. Keep simple answers in chat. ${PAGE_STYLE}
Use the host HTML viewer or an absolute file link. Reply with one line of conclusion and the link. Short answers, code and logs stay in chat.
Substantial user decisions use \`mp interaction ask --local\`; load the skill only when needed.
</mobile-preview-html>`

// Resume normally retains the injected context. Compaction/clear/fork may
// discard it, so restore the short rules then. Hash only our static text and
// cwd, never user messages. A missing/unwritable mark merely loses deduplication.
//
// Only session-wide/global signals count here: Happy/cloud/bridge detection,
// explicit overrides, global device mode, or unbridged local CLI. Never write
// global device mode here (an idle daemon or background session must not flip it),
// and never read steeredByRemoteClient here (lags by seconds per message).
export function sessionContext(payload, detected, env = process.env) {
  const previous = readMark(payload?.session_id, env)
  const globalMode = readDeviceMode(env)
  const sessionAt = Number(previous?.manualRemoteAt ?? previous?.at ?? 0)
  const globalAt = Number(globalMode?.at ?? 0)
  const sessionManual = typeof previous?.manualRemote === 'boolean' && (!globalMode || sessionAt >= globalAt)
    ? previous.manualRemote
    : null
  const isRemote = Boolean(detected.remote)
    || (sessionManual !== null ? sessionManual : globalMode?.mode === 'remote')
  const isLocal = !isRemote
    && (sessionManual === false || globalMode?.mode === 'local' || (!globalMode && claudeLocalUnbridged(env)))
  const html = htmlRepliesOn(env)
  const htmlBlock = html ? (isLocal ? HTML_LOCAL_CONTEXT : HTML_CONTEXT) : null
  let context = [isRemote && REMOTE_CONTEXT, htmlBlock].filter(Boolean).join('\n\n')
  const modeLabel = isRemote ? 'remote' : isLocal ? 'local' : 'unknown'
  const contextDigest = createHash('sha256')
    .update(JSON.stringify([payload?.cwd ?? '', modeLabel, context]))
    .digest('hex')
  const restore = ['compact', 'clear', 'fork'].includes(payload?.source)
  const changes = [
    previous?.contextRemote === true && !isRemote && 'Remote mode is no longer confirmed; prefer host-native/local delivery.',
    previous?.contextHtml === true && !html && 'HTML replies are off; follow the current requested format.',
  ].filter(Boolean)
  if (changes.length) context = [context, ...changes].filter(Boolean).join('\n')
  writeMark(payload?.session_id, {
    remote: detected.remote, via: detected.via, contextDigest, contextRemote: isRemote, contextHtml: html,
    // Resuming must not replenish the session's correction budget.
    ...(payload?.source === 'clear' ? {
      blocks: 0, confirmAsks: 0, awaitingManualRemote: false, presentationTurn: null, lastPresentationTurn: null,
    } : {}),
  }, env)
  return !restore && previous?.contextDigest === contextDigest ? '' : context
}

// Both hosts read hookSpecificOutput.additionalContext; a hook that stays quiet
// costs the session nothing, which is what a local session should get.
//
// The detection is also written down before it is used. The two hooks that
// fire later in the session — on a question the model is about to ask, and at
// the end of a turn — need the same answer, and neither can afford to work it
// out again: one of them runs on every single turn.
async function main() {
  const payload = await readPayload()
  if (isSubagentPayload(payload)) return
  const detected = detectRemoteSession()
  if (payload?.session_id) pruneMarks()
  const context = sessionContext(payload, detected)
  if (!context) return
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'SessionStart',
      additionalContext: context,
    },
  }) + '\n')
}

// `file://${argv[1]}` is not the same string as import.meta.url on Windows
// (C:\… vs file:///C:/…), and getting that wrong makes the hook print nothing
// on the one platform this tool is used on most.
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  await main()
}
