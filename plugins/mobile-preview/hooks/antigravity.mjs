// Antigravity hook adapter for mobile-preview.
//
// Translates Antigravity's camelCase lifecycle hook payloads and outputs
// (SessionStart, PreInvocation, PreToolUse, Stop) onto the shared decision
// modules, using lazy imports per event to minimize cold-start overhead.

import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { readPayload } from './hook-io.mjs'

const toPosix = (p) => String(p ?? '').replaceAll('\\', '/')

function mpCmd(platform = process.platform) {
  return platform === 'win32' ? 'mp.cmd' : 'mp'
}

function artifactBase(artifactDirectoryPath) {
  return artifactDirectoryPath
    ? toPosix(artifactDirectoryPath).replace(/\/+$/, '')
    : '<artifactDirectoryPath>'
}

function scratchDir(artifactDirectoryPath) {
  return `${artifactBase(artifactDirectoryPath)}/scratch`
}

export function antigravityDeliveryNote(artifactDirectoryPath, {
  remote = false, platform = process.platform,
} = {}) {
  const base = artifactBase(artifactDirectoryPath)
  const scratch = `${base}/scratch`
  const mp = mpCmd(platform)
  const delivery = remote
    ? `serve built files via \`${mp} start --serve <built.html> --foreground\` in \`run_command\` with \`IsDaemon: true\` (\`WaitMsBeforeAsync: 10000\`, do not capture stdout into a shell variable) and share the URL as a bare line. Also run \`${mp} start --port\`, \`${mp} interaction ask\`, and \`${mp} secret ask\` with \`--foreground\` + \`IsDaemon: true\` so Antigravity does not kill the daemon on command exit.`
    : `write local HTML reports to \`${base}/<name>.html\` via \`write_file\` (\`ArtifactMetadata\` \`UserFacing: true\`, \`RequestFeedback: false\`) and share a \`file:///\` link. For long-lived \`${mp} start\`, \`${mp} interaction ask\` (including \`--local\`), or \`${mp} secret ask\`, pass \`--foreground\` and run via \`run_command\` with \`IsDaemon: true\` (\`WaitMsBeforeAsync: 10000\`).`
  return `Antigravity files: keep temporary \`.src.html\`/build files in \`${scratch}/\` (never in workspace); ${delivery}`
}

export function extractUserText(raw) {
  const text = String(raw ?? '')
  const match = /<USER_REQUEST>\r?\n?([\s\S]*?)\r?\n?<\/USER_REQUEST>/i.exec(text)
  return (match ? match[1] : text).trim()
}

function fallbackTurnId(payload) {
  const userText = extractUserText(payload?.lastUserInput)
  if (!userText) return null
  return `user-hash-${createHash('sha256').update(userText).digest('hex').slice(0, 16)}`
}

// Read the current turn boundary (latest USER_INPUT step) and, when asked,
// the latest non-empty PLANNER_RESPONSE after it. Antigravity truncates long
// content in transcript.jsonl and puts the full text in transcript_full.jsonl.
export function readTurnInfo(payload, { needMessage = false } = {}) {
  const transcriptPath = payload?.transcriptPath
  if (typeof transcriptPath !== 'string' || !transcriptPath) {
    return {
      turnId: null,
      lastAssistantMessage: typeof payload?.lastAssistantMessage === 'string' ? payload.lastAssistantMessage : '',
      hasEntries: false,
      hasUserInput: false,
    }
  }

  let raw = ''
  try {
    raw = readFileSync(transcriptPath, 'utf8')
  } catch {
    return {
      turnId: null,
      lastAssistantMessage: typeof payload?.lastAssistantMessage === 'string' ? payload.lastAssistantMessage : '',
      hasEntries: false,
      hasUserInput: false,
    }
  }

  const lines = raw.split(/\r?\n/)
  let userStep = null
  let sawUser = false
  let hasEntries = false
  let messageEntry = null

  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i].trim()
    if (!line) continue
    let entry
    try {
      entry = JSON.parse(line)
    } catch {
      continue
    }
    hasEntries = true
    if (entry?.type === 'USER_INPUT') {
      userStep = entry.step_index != null ? entry.step_index : i
      sawUser = true
      break
    }
    if (needMessage && !messageEntry && entry?.type === 'PLANNER_RESPONSE') {
      const hasContent = typeof entry.content === 'string' && entry.content.trim().length > 0
      const truncated = Array.isArray(entry.truncated_fields) && entry.truncated_fields.includes('content')
      if (hasContent || truncated) messageEntry = entry
    }
  }

  const turnId = sawUser && userStep != null ? `user-step-${userStep}` : null
  if (!needMessage || !messageEntry) {
    return { turnId, lastAssistantMessage: '', hasEntries, hasUserInput: sawUser }
  }

  let content = typeof messageEntry.content === 'string' ? messageEntry.content : ''
  if (Array.isArray(messageEntry.truncated_fields) && messageEntry.truncated_fields.includes('content')) {
    const fullPath = join(dirname(transcriptPath), 'transcript_full.jsonl')
    try {
      if (existsSync(fullPath)) {
        const fullLines = readFileSync(fullPath, 'utf8').split(/\r?\n/)
        for (let i = fullLines.length - 1; i >= 0; i -= 1) {
          const line = fullLines[i].trim()
          if (!line) continue
          let fullEntry
          try {
            fullEntry = JSON.parse(line)
          } catch {
            continue
          }
          if (fullEntry?.type !== 'PLANNER_RESPONSE') continue
          if (messageEntry.step_index != null) {
            if (fullEntry.step_index !== messageEntry.step_index) continue
          } else if (typeof fullEntry.content !== 'string' || !fullEntry.content.trim()) {
            continue
          }
          if (typeof fullEntry.content === 'string') {
            content = fullEntry.content
            break
          }
        }
      }
    } catch {
      // Fall back to transcript.jsonl content if transcript_full.jsonl is unreadable.
    }
  }

  return { turnId, lastAssistantMessage: content, hasEntries, hasUserInput: sawUser }
}

function filePathArg(args) {
  return args?.Path ?? args?.AbsolutePath ?? args?.TargetFile ?? args?.path ?? args?.file_path
}

export function translateToolCall(toolCall, cwd, sessionId) {
  const name = String(toolCall?.name ?? '')
  const args = toolCall?.args && typeof toolCall.args === 'object' ? toolCall.args : {}
  switch (name) {
    case 'run_command':
      return {
        kind: 'secret',
        payload: {
          tool_name: 'PowerShell',
          tool_input: { command: args.CommandLine ?? args.command ?? '' },
          cwd,
        },
      }
    case 'read_file':
    case 'view_file':
      return {
        kind: 'secret',
        payload: { tool_name: 'Read', tool_input: { file_path: filePathArg(args) }, cwd },
      }
    case 'edit_file':
    case 'replace_file_content':
    case 'multi_replace_file_content':
      return {
        kind: 'secret',
        payload: { tool_name: 'Edit', tool_input: { file_path: filePathArg(args) }, cwd },
      }
    case 'write_file':
    case 'write_to_file':
      return {
        kind: 'secret',
        payload: { tool_name: 'Write', tool_input: { file_path: filePathArg(args) }, cwd },
      }
    case 'grep_search': {
      const glob = Array.isArray(args.Includes) && args.Includes.length === 1
        ? args.Includes[0]
        : args.glob
      return {
        kind: 'secret',
        payload: {
          tool_name: 'Grep',
          tool_input: { path: args.SearchPath ?? args.path, glob },
          cwd,
        },
      }
    }
    case 'ask_question':
      return {
        kind: 'ask',
        payload: {
          tool_name: 'AskUserQuestion',
          tool_input: args,
          session_id: sessionId,
          cwd,
        },
      }
    default:
      return null
  }
}

function isAntigravityCli(payload) {
  return payload?.trajectorySource === 'CORTEX_TRAJECTORY_SOURCE_CLI'
    || /[\\/]antigravity-cli[\\/]/i.test(String(payload?.transcriptPath ?? ''))
    || /[\\/]antigravity-cli[\\/]/i.test(String(payload?.artifactDirectoryPath ?? ''))
}

export async function handleSessionStart(payload, env = process.env, detectOptions = {}) {
  const {
    isNonInteractiveEnv, isSubagentPayload, pruneMarks, readMark, remoteStatus, writeMark,
  } = await import('./session-mark.mjs')
  if (isSubagentPayload(payload) || isNonInteractiveEnv(env)) return {}
  const { detectSessionMode, sessionContext } = await import('./session-start.mjs')
  const conversationId = payload?.conversationId
  // Desktop Antigravity sessions never run inside Happy, so skip the Windows
  // process-tree scan there. CLI runs (`agy --print`) can be driven by Happy
  // (interactive phone session) or headless automation (`agy -p`).
  const isCli = isAntigravityCli(payload)
  const detected = detectSessionMode(isCli ? env : { ...env, CLAUDECODE: '1' }, detectOptions)
  if (conversationId) pruneMarks(env)
  if (detected.nonInteractive) {
    if (conversationId) writeMark(conversationId, { remote: false, via: detected.via, nonInteractive: true }, env)
    return {}
  }
  const context = sessionContext(
    { session_id: conversationId, cwd: payload?.cwd, source: 'startup' },
    detected,
    env,
  )
  if (!context) return {}

  const mark = conversationId ? readMark(conversationId, env) : null
  const isRemote = remoteStatus(mark, env).remote
  const fullContext = `${context}\n\n${antigravityDeliveryNote(payload?.artifactDirectoryPath, { remote: isRemote })}`
  return { injectSteps: [{ systemMessage: { systemMessage: fullContext } }] }
}

export async function handlePreInvocation(payload, env = process.env) {
  const {
    envSaysHardRemote, hasHappyWake, isNonInteractiveEnv, isNonInteractiveMark, isSubagentPayload,
    readMark, syncTurnDeviceMode, writeMark,
  } = await import('./session-mark.mjs')
  if (isSubagentPayload(payload) || isNonInteractiveEnv(env)) return {}
  const conversationId = payload?.conversationId
  const mark = conversationId ? readMark(conversationId, env) : null
  if (isNonInteractiveMark(mark, env)) return {}

  // Fast path for normal turns: skip transcript parsing and disk writes unless
  // awaiting manual device confirmation, running under Happy/hard-remote, or
  // refreshing an explicit --session override.
  const needsSync = Boolean(
    mark?.awaitingManualRemote
    || mark?.remote
    || envSaysHardRemote(env)
    || (conversationId && hasHappyWake(conversationId, env))
    || typeof mark?.manualRemote === 'boolean',
  )
  if (!needsSync) return {}

  const userText = extractUserText(payload?.lastUserInput)
  const { turnId: transcriptTurnId } = readTurnInfo(payload, { needMessage: false })
  const turnId = transcriptTurnId || fallbackTurnId(payload)
  if (!turnId || mark?.presentationTurn === turnId) return {}

  const { rememberConfirmation } = await import('./manual-confirm.mjs')
  const saved = conversationId
    ? rememberConfirmation({
      session_id: conversationId,
      prompt: userText,
      hookEventName: payload?.hookEventName,
    }, env)
    : null
  if (conversationId) {
    writeMark(conversationId, { presentationTurn: turnId }, env)
  }
  if (!saved) {
    const updated = conversationId ? readMark(conversationId, env) : mark
    syncTurnDeviceMode(conversationId, updated, { checkDesktop: false, host: 'antigravity', env })
    return {}
  }

  const mode = saved.manualRemote ? 'remote' : 'local'
  const base = artifactBase(payload?.artifactDirectoryPath)
  const mp = mpCmd()
  const guidance = saved.manualRemote
    ? `use \`${mp} start --serve <built.html> --foreground\` (in \`run_command\` with \`IsDaemon: true\`, \`WaitMsBeforeAsync: 10000\`) for HTML reports and \`${mp} interaction ask --foreground\` (\`IsDaemon: true\`) for substantial decisions.`
    : `keep temp \`.src.html\` in \`${base}/scratch/\`, write local HTML reports to \`${base}/<name>.html\` via \`write_file\` (\`ArtifactMetadata\` \`UserFacing: true\`), use \`${mp} interaction ask --local --foreground\` (\`IsDaemon: true\`, \`WaitMsBeforeAsync: 10000\`) for substantial decisions, and keep simple questions in chat.`
  return {
    injectSteps: [{
      systemMessage: {
        systemMessage: `User confirmed ${mode} mode globally (remembered for future sessions). Continue the current task; ${guidance}`,
      },
    }],
  }
}

// Antigravity PreToolUse requires `decision` and fails closed to `deny` on `{}`;
// `"ask"` defers to the host's permission policy and Always Allow cache
// without bypassing confirmation prompts the way `"allow"` would.
const PRE_TOOL_PASS = { decision: 'ask' }

// `ask_question` is a user-interaction UI tool rather than a privileged action.
// Returning `"ask"` makes Antigravity v2.40+ wait for a `permission` interaction
// on the step while the UI submits an `AskQuestion` response, failing with
// `unexpected user interaction type: not permission`. Returning `"allow"` when
// not redirecting lets the native card collect answers normally.
const ASK_TOOL_PASS = { decision: 'allow' }

export async function handlePreToolUse(payload, env = process.env) {
  const conversationId = payload?.conversationId
  const translated = translateToolCall(payload?.toolCall, payload?.cwd, conversationId)
  if (!translated) return PRE_TOOL_PASS

  if (translated.kind === 'secret') {
    const { decide: secretDecide } = await import('./pre-tool-use.mjs')
    const verdict = secretDecide(translated.payload, { env })
    return verdict?.deny ? { decision: 'deny', reason: verdict.deny } : PRE_TOOL_PASS
  }

  if (translated.kind !== 'ask') return PRE_TOOL_PASS

  const {
    claimPresentationTurn, isNonInteractiveEnv, isNonInteractiveMark, isSubagentPayload,
    readMark, remoteStatus, syncTurnDeviceMode,
  } = await import('./session-mark.mjs')
  if (isSubagentPayload(payload) || isNonInteractiveEnv(env)) return ASK_TOOL_PASS

  const initialMark = conversationId ? readMark(conversationId, env) : null
  if (isNonInteractiveMark(initialMark, env)) return ASK_TOOL_PASS
  const mark = syncTurnDeviceMode(conversationId, initialMark, { checkDesktop: false, host: 'antigravity', env })
  const status = remoteStatus(mark, env)
  if (!status.remote) return ASK_TOOL_PASS

  const { decide: askDecide } = await import('./ask-question.mjs')
  const verdict = askDecide(translated.payload, status)
  if (!verdict) return ASK_TOOL_PASS

  const { turnId: transcriptTurnId } = readTurnInfo(payload, { needMessage: false })
  const turnId = transcriptTurnId || fallbackTurnId(payload)
  if (!claimPresentationTurn({ session_id: conversationId, turn_id: turnId, cwd: payload?.cwd }, env)) {
    return ASK_TOOL_PASS
  }

  const scratch = scratchDir(payload?.artifactDirectoryPath)
  const reason = `${verdict.deny} Keep temporary \`.src.html\` and built files in \`${scratch}/\`, not the workspace. Run \`${mpCmd()} interaction ask --foreground\` via \`run_command\` with \`IsDaemon: true\` (\`WaitMsBeforeAsync: 10000\`) so the daemon stays alive.`
  return { decision: 'deny', reason }
}

export async function handleStop(payload, env = process.env, detectOptions = {}) {
  const {
    claimPresentationTurn, envForcesInteractive, envSaysHardRemote, hasOpenInteraction,
    htmlRepliesOn, isNonInteractiveEnv, isNonInteractiveMark, isSubagentPayload, readMark,
    recordConfirmAsk, remoteStatus, syncTurnDeviceMode, writeMark,
  } = await import('./session-mark.mjs')
  if (isSubagentPayload(payload) || isNonInteractiveEnv(env)) return { decision: '' }
  if (payload?.continuationActive === true) return { decision: '' }
  if (payload?.fullyIdle === false) return { decision: '' }
  if (payload?.terminationReason && payload.terminationReason !== 'NO_TOOL_CALL') {
    return { decision: '' }
  }

  const conversationId = payload?.conversationId
  const initialMark = conversationId ? readMark(conversationId, env) : null
  if (isNonInteractiveMark(initialMark, env)) return { decision: '' }

  const {
    turnId: transcriptTurnId,
    lastAssistantMessage,
    hasEntries,
    hasUserInput,
  } = readTurnInfo(payload, { needMessage: true })
  if (hasEntries && !hasUserInput) return { decision: '' }
  if (!lastAssistantMessage) return { decision: '' }

  const mark = syncTurnDeviceMode(conversationId, initialMark, { checkDesktop: false, host: 'antigravity', env })
  const status = remoteStatus(mark, env)
  const { decide: stopDecide } = await import('./stop.mjs')
  const verdict = stopDecide({
    session_id: conversationId,
    stop_hook_active: Boolean(payload?.continuationActive),
    last_assistant_message: lastAssistantMessage,
  }, {
    ...status,
    blocks: Number(mark?.blocks ?? 0),
    reportBlocks: Number(mark?.reportBlocks ?? 0),
    pageOpen: hasOpenInteraction(env),
    html: htmlRepliesOn(env),
    env,
  })

  // Antigravity Stop only supports continuing the loop or stopping; local
  // decision hints must not force-continue a completed desk response.
  if (!verdict || !verdict.block) return { decision: '' }

  // Safety net for resumed or hot-enabled headless CLI runs (`agy -p --resume`)
  // where SessionStart did not mark this invocation as non-interactive.
  if (!envForcesInteractive(env) && !mark?.remote && !envSaysHardRemote(env) && isAntigravityCli(payload)) {
    const { detectSessionMode } = await import('./session-start.mjs')
    const detected = detectSessionMode(env, detectOptions)
    if (detected.nonInteractive) {
      if (conversationId) {
        writeMark(conversationId, { remote: false, via: detected.via, nonInteractive: true }, env)
      }
      return { decision: '' }
    }
  }

  const turnId = transcriptTurnId || fallbackTurnId(payload)
  if (verdict.kind !== 'preview'
    && !claimPresentationTurn({ session_id: conversationId, turn_id: turnId, cwd: payload?.cwd }, env)) {
    return { decision: '' }
  }

  if (conversationId && verdict.kind === 'decision') {
    writeMark(conversationId, { blocks: Number(mark?.blocks ?? 0) + 1 }, env)
  }
  if (conversationId && verdict.kind === 'report') {
    writeMark(conversationId, { reportBlocks: Number(mark?.reportBlocks ?? 0) + 1 }, env)
  }
  if (conversationId && verdict.kind === 'confirm') {
    recordConfirmAsk(conversationId, mark, env)
    if (turnId) writeMark(conversationId, { presentationTurn: turnId }, env)
  }

  let reason = verdict.block
  if (verdict.kind === 'report') {
    const base = artifactBase(payload?.artifactDirectoryPath)
    const scratch = `${base}/scratch`
    const mp = mpCmd()
    reason += status.remote
      ? ` Keep temporary \`.src.html\` and built files in \`${scratch}/\`, then serve via \`${mp} start --serve <built.html> --foreground\` in \`run_command\` with \`IsDaemon: true\` (\`WaitMsBeforeAsync: 10000\`).`
      : ` Keep temporary \`.src.html\` in \`${scratch}/\`, build with \`${mp} html build\`, then write the built \`.html\` to \`${base}/<name>.html\` via \`write_file\` with \`ArtifactMetadata\` (\`UserFacing: true\`, \`RequestFeedback: false\`) and share a \`file:///\` link.`
  } else if (verdict.kind === 'decision') {
    const scratch = scratchDir(payload?.artifactDirectoryPath)
    reason += ` Keep temporary \`.src.html\` and built files in \`${scratch}/\` (never in the project workspace), and run \`${mpCmd()} interaction ask --foreground\` via \`run_command\` with \`IsDaemon: true\` (\`WaitMsBeforeAsync: 10000\`).`
  } else if (verdict.kind === 'preview') {
    reason += ` Run \`${mpCmd()} start --port <port> --foreground\` via \`run_command\` with \`IsDaemon: true\` (\`WaitMsBeforeAsync: 10000\`) so the tunnel daemon stays alive.`
  }

  return { decision: 'continue', reason }
}

export async function handleAntigravityHook(payload, env = process.env) {
  if (!payload || typeof payload !== 'object') return {}
  switch (payload.hookEventName) {
    case 'SessionStart':
      return handleSessionStart(payload, env)
    case 'PreInvocation':
      return handlePreInvocation(payload, env)
    case 'PreToolUse':
      return handlePreToolUse(payload, env)
    case 'Stop':
      return handleStop(payload, env)
    default:
      return {}
  }
}

async function main() {
  const payload = await readPayload()
  const output = await handleAntigravityHook(payload, process.env)
  process.stdout.write(`${JSON.stringify(output ?? {})}\n`)
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  await main()
}
