import {
  existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmdirSync, rmSync, statSync, writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { SCOPE } from './prompt-policy.mjs'

// What the triggers share: one note per session, initialized by SessionStart
// and updated when the user confirms whether this session is remote.
//
// The note exists because detection is not free. Working out whether the
// person is on a phone costs a process-tree walk on the host that cannot
// answer from its environment, and about a second of PowerShell on Windows.
// SessionStart pays that once; a hook that fires on every turn must not pay
// it at all. No note means we have not established a remote mode yet.
//
// Deliberately duplicated rather than imported from src/state.js: when this
// plugin is installed on its own, that file is not there.

const MAX_AGE_MS = 24 * 60 * 60_000
// A confirmed choice is refreshed on user prompts, so a task used over many
// days keeps it. Abandoned tasks expire after a month rather than forever.
const MANUAL_MAX_AGE_MS = 30 * MAX_AGE_MS

function isFresh(mark) {
  const maxAge = typeof mark?.manualRemote === 'boolean' ? MANUAL_MAX_AGE_MS : MAX_AGE_MS
  return Boolean(mark?.at) && Date.now() - mark.at <= maxAge
}

export function stateDir(env = process.env) {
  return env.MP_STATE_DIR
    || join(env.LOCALAPPDATA || env.HOME || process.cwd(), 'mobile-preview')
}

export function sessionsDir(env = process.env) {
  return join(stateDir(env), 'sessions')
}

// Session ids come from the host and land in a filename, so anything that is
// not plainly an id is refused rather than sanitised — a hook is the wrong
// place to be creative about paths.
function markPath(sessionId, env) {
  const id = String(sessionId ?? '')
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(id) || id.includes('..')) return null
  return join(sessionsDir(env), `${id}.json`)
}

export function readMark(sessionId, env = process.env) {
  const f = markPath(sessionId, env)
  if (!f || !existsSync(f)) return null
  try {
    const mark = JSON.parse(readFileSync(f, 'utf8'))
    if (!isFresh(mark)) return null
    return mark
  } catch {
    return null
  }
}

export function writeMark(sessionId, patch, env = process.env) {
  const f = markPath(sessionId, env)
  if (!f) return null
  const next = { ...(readMark(sessionId, env) ?? {}), ...patch, at: Date.now() }
  try {
    mkdirSync(sessionsDir(env), { recursive: true })
    writeFileSync(f, JSON.stringify(next), 'utf8')
  } catch {
    // A session that cannot be marked behaves like one that was never
    // marked: the later hooks stay silent. That is the failure this is
    // allowed to have.
    return null
  }
  return next
}

// Share one presentation correction across question/Stop hooks per user turn.
// Keep only one digest, never prompt text or growing history. This budget is
// deliberately not used by secret protection or by the remote preview guard
// (an unreachable link is wrong, not merely badly presented).
// The host turn id wins; otherwise the UserPromptSubmit marker, which stores
// that same id when the host provides one, so mixed events agree.
export function claimPresentationTurn(payload, env = process.env) {
  const file = markPath(payload?.session_id, env)
  if (!file) return true
  const initial = readMark(payload.session_id, env)
  const turn = payload?.turn_id ?? initial?.presentationTurn
  if (!turn) return true
  // Concurrent question calls must not both claim the turn. A crashed hook's
  // empty lock can be reclaimed after 30s (well beyond the 10s hook timeout).
  const lock = `${file}.presentation-lock`
  try {
    mkdirSync(sessionsDir(env), { recursive: true })
    if (existsSync(lock) && Date.now() - statSync(lock).mtimeMs > 30_000) rmdirSync(lock)
    mkdirSync(lock)
  } catch {
    return false
  }
  try {
    const mark = readMark(payload.session_id, env)
    const key = createHash('sha256').update(JSON.stringify([turn, payload?.cwd ?? ''])).digest('hex')
    if (mark?.lastPresentationTurn === key) return false
    return Boolean(writeMark(payload.session_id, { lastPresentationTurn: key }, env))
  } finally {
    try { rmdirSync(lock) } catch { /* Presentation can safely stay silent. */ }
  }
}

// Sessions end without telling anyone, so nothing would ever delete these.
// Pruning on write keeps the directory from growing for the life of the
// machine, and costs one readdir on a directory with a handful of entries.
export function pruneMarks(env = process.env) {
  const dir = sessionsDir(env)
  if (!existsSync(dir)) return 0
  let gone = 0
  try {
    for (const name of readdirSync(dir)) {
      if (!name.endsWith('.json')) continue
      const f = join(dir, name)
      try {
        const mark = JSON.parse(readFileSync(f, 'utf8'))
        if (isFresh(mark)) continue
      } catch {
        // Unreadable is as good as expired.
      }
      rmSync(f, { force: true })
      gone += 1
    }
  } catch {
    return gone
  }
  return gone
}

// Whether a question is already in front of the user. The Stop hook uses this
// to tell "the model wrote out a decision instead of opening a page" from
// "the model opened a page and is describing it", which look alike in the
// message text and are opposites.
// A record that has been answered is not a question in front of anyone — and
// it outlives the answer by its whole TTL, two hours by default. Counting
// those would mean one finished question silences this hook for the rest of
// the afternoon, and on Codex this is the only trigger there is.
export function hasOpenInteraction(env = process.env) {
  const dir = join(stateDir(env), 'interactions')
  if (!existsSync(dir)) return false
  try {
    return readdirSync(dir).filter((name) => /^i-[a-z0-9]+\.json$/.test(name)).some((name) => {
      try {
        const s = JSON.parse(readFileSync(join(dir, name), 'utf8'))
        if (s?.response) return false
        if (s?.expiresAt && Date.now() > s.expiresAt) return false
        return s?.stage === 'starting' || s?.stage === 'collecting'
      } catch {
        // Unreadable says nothing either way, and silence is this hook's safe
        // direction.
        return false
      }
    })
  } catch {
    return false
  }
}

// ---- the other way a person ends up on a phone ----
//
// Happy is decided once, at SessionStart, because a Happy session is a phone
// session from its first line to its last. The Claude desktop app's own
// remote is not: the same session is typed into at the desk, then from the
// phone on the way out, then at the desk again. So this is asked per turn.
//
// Nothing the session itself can see tells the two apart. The environment is
// the same, the transcript records a phone message exactly like a desk one,
// and the hook payload carries no origin (checked 2026-09-24, desktop app
// 2.7032). The one thing that flips per message is `steeredByRemoteClient` in
// the app's own metadata for the session — true after a message from the
// phone, false after one from the desk.
//
// That file is written in batches, 6–25 s after the message. So this is read
// late in a turn — at Stop, and when a question is about to be asked — and
// never at UserPromptSubmit, where it still describes the previous message.
// A short turn can still see the previous value. Both ways that goes wrong are
// cheap: a desk user gets a tunnel link that also works locally, or a phone
// user's short turn goes unchecked — and a short turn is not a wall of text.

function desktopAppDir(env) {
  if (env.MP_CLAUDE_DESKTOP_DIR) return env.MP_CLAUDE_DESKTOP_DIR
  if (env.APPDATA) return join(env.APPDATA, 'Claude')
  if (env.HOME) return join(env.HOME, 'Library', 'Application Support', 'Claude')
  return null
}

// <app>/claude-code-sessions/<account>/<org>/<host session id>.json. The id
// comes from the environment, so it is checked before it becomes a filename.
export function desktopSessionFile(env = process.env) {
  const id = String(env.CLAUDE_CODE_HOST_SESSION_ID ?? '')
  if (!/^local_[A-Za-z0-9_-]{1,120}$/.test(id)) return null
  const app = desktopAppDir(env)
  if (!app) return null
  const root = join(app, 'claude-code-sessions')
  try {
    for (const account of readdirSync(root)) {
      for (const org of readdirSync(join(root, account))) {
        const f = join(root, account, org, `${id}.json`)
        if (existsSync(f)) return f
      }
    }
  } catch {
    // Not the desktop app, or a layout this does not know: not remote.
  }
  return null
}

export function desktopSteeringStatus(env = process.env) {
  const f = desktopSessionFile(env)
  if (!f) return null
  try {
    const value = JSON.parse(readFileSync(f, 'utf8'))?.steeredByRemoteClient
    return typeof value === 'boolean' ? value : null
  } catch {
    return null
  }
}

export function steeredFromPhone(env = process.env) {
  return desktopSteeringStatus(env) === true
}

function writeJsonAtomic(filePath, data) {
  const dir = dirname(filePath)
  const tmp = `${filePath}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`
  try {
    mkdirSync(dir, { recursive: true })
    writeFileSync(tmp, JSON.stringify(data), 'utf8')
    renameSync(tmp, filePath)
    return true
  } catch {
    try { rmSync(tmp, { force: true }) } catch { /* Best-effort temp cleanup. */ }
    return false
  }
}

const TRUTHY_ENV = /^(?:1|true|yes|on)$/i
const FALSY_ENV = /^(?:0|false|no|off)$/i

export function parseEnvFlag(value) {
  const text = String(value ?? '').trim()
  if (!text) return null
  if (TRUTHY_ENV.test(text)) return true
  if (FALSY_ENV.test(text)) return false
  return null
}

// Explicit non-interactive / automated session detection.
// Precedence:
// 1. Explicit MP_NONINTERACTIVE=1|0 overrides everything (even Happy or CI).
// 2. MP_SECRET_REVIEW=1 (mp's own headless reviewer) is always non-interactive.
// 3. Live hard-remote signals (Happy, Claude Web/Bridge) are interactive phone
//    sessions and are not silenced by ambient CI variables.
// 4. Ambient NONINTERACTIVE=1 / CI=true indicate unattended automation.
export function envNonInteractiveState(env = process.env) {
  const explicit = parseEnvFlag(env.MP_NONINTERACTIVE)
  if (explicit === true) return 'on'
  if (explicit === false) return 'off'
  if (parseEnvFlag(env.MP_SECRET_REVIEW) === true) return 'on'
  if (envSaysHardRemote(env)) return null
  if (parseEnvFlag(env.NONINTERACTIVE) === true || parseEnvFlag(env.CI) === true) return 'on'
  return null
}

export function isNonInteractiveEnv(env = process.env) {
  return envNonInteractiveState(env) === 'on'
}

export function envForcesInteractive(env = process.env) {
  return envNonInteractiveState(env) === 'off'
}

export function isNonInteractiveMark(mark, env = process.env) {
  const state = envNonInteractiveState(env)
  if (state === 'on') return true
  if (state === 'off') return false
  return mark?.nonInteractive === true
}

export function isSubagentPayload(payload) {
  return Boolean(payload?.agent_id)
    || Boolean(payload?.parentConversationId)
    || payload?.source === 'subagent'
    || payload?.trajectorySource === 'CORTEX_TRAJECTORY_SOURCE_SUBAGENT'
}

const HAPPY_PACKAGE = /[\\/]node_modules[\\/](@[^\\/]+[\\/])?happy(-[a-z]+)?[\\/]/i
const REMOTE_ENTRYPOINT = /^(?:remote(?:_|$)|ssh-remote$)/i

export function envSaysHardRemote(env = process.env) {
  if (env.CLAUDE_CODE_REMOTE === 'true') return true
  if (env.CLAUDE_CODE_ENVIRONMENT_KIND === 'bridge') return true
  if (REMOTE_ENTRYPOINT.test(String(env.CLAUDE_CODE_ENTRYPOINT ?? ''))) return true
  if (HAPPY_PACKAGE.test(String(env.CLAUDE_CODE_EXECPATH ?? ''))) return true
  return Object.keys(env).some((name) => name.startsWith('HAPPY_'))
}

export function hasHappyWake(sessionId, env = process.env) {
  const id = String(sessionId ?? '')
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(id) || id.includes('..')) return false
  return existsSync(join(stateDir(env), 'happy-wake', `${id}.json`))
}

export function claudeLocalUnbridged(env = process.env) {
  if (!env.CLAUDECODE) return false
  const pid = String(env.CLAUDE_PID ?? '')
  if (!/^\d+$/.test(pid)) return false
  if (env.CLAUDE_CODE_HOST_SESSION_ID || env.CLAUDE_CODE_BRIDGE_SESSION_ID) return false
  if (env.SSH_CONNECTION || env.SSH_TTY || env.SSH_CLIENT) return false
  if (envSaysHardRemote(env)) return false
  const claudeDir = env.MP_CLAUDE_DIR || join(env.USERPROFILE || env.HOME || homedir(), '.claude')
  const sessionFile = join(claudeDir, 'sessions', `${pid}.json`)
  try {
    if (!existsSync(sessionFile)) return false
    const data = JSON.parse(readFileSync(sessionFile, 'utf8'))
    return Boolean(data && typeof data === 'object' && !data.bridgeSessionId)
  } catch {
    return false
  }
}

function deviceModePath(env) {
  return join(stateDir(env), 'device-mode.json')
}

export function readDeviceMode(env = process.env) {
  try {
    const value = JSON.parse(readFileSync(deviceModePath(env), 'utf8'))
    if (!value || (value.mode !== 'local' && value.mode !== 'remote')) return null
    return {
      mode: value.mode,
      at: Number(value.at ?? 0),
      ...(typeof value.source === 'string' ? { source: value.source } : {}),
      ...(typeof value.host === 'string' ? { host: value.host } : {}),
    }
  } catch {
    return null
  }
}

export function writeDeviceMode(mode, { source = 'manual', host = null, at = Date.now() } = {}, env = process.env) {
  if (mode !== 'local' && mode !== 'remote') return null
  const next = {
    mode,
    at,
    source,
    ...(host ? { host } : {}),
  }
  return writeJsonAtomic(deviceModePath(env), next) ? next : null
}

export function clearDeviceMode(env = process.env) {
  try {
    rmSync(deviceModePath(env), { force: true })
    return true
  } catch {
    return false
  }
}

export function syncGlobalDeviceMode(mode, meta = {}, env = process.env) {
  const current = readDeviceMode(env)
  if (current?.mode === mode) return current
  return writeDeviceMode(mode, meta, env)
}

export function syncTurnDeviceMode(sessionId, mark, { checkDesktop = false, host = null, env = process.env } = {}) {
  if (checkDesktop) {
    const desktop = desktopSteeringStatus(env)
    if (desktop !== null) {
      syncGlobalDeviceMode(desktop ? 'remote' : 'local', { source: 'auto:claude-desktop', host: 'claude-desktop' }, env)
      return mark
    }
  }
  const detectedHost = host
    || (env.CLAUDECODE ? 'claude-code' : (env.ANTIGRAVITY_CONVERSATION_ID ? 'antigravity' : 'codex'))
  if (sessionId && hasHappyWake(sessionId, env)) {
    if (!mark?.remote) mark = writeMark(sessionId, { remote: true, via: 'happy-wake' }, env) ?? mark
    syncGlobalDeviceMode('remote', { source: 'auto:happy', host: detectedHost }, env)
    return mark
  }
  if (mark?.remote || envSaysHardRemote(env)) {
    const source = mark?.via === 'process-tree'
      ? 'auto:happy'
      : (envSaysHardRemote(env) && !mark?.via ? 'auto:env' : 'auto:remote')
    syncGlobalDeviceMode('remote', { source, host: detectedHost }, env)
  }
  return mark
}

// How many times the hooks may ask "远端 or 本机?" in one session before they
// stop asking. A user who does not answer the exact word twice is not going
// to on the third try, and asking every turn is the nuisance these hooks exist
// to avoid.
export const MAX_CONFIRM_ASKS = 2

// Resolution precedence:
// L1: Live hard remote (Happy, Claude Web/Bridge) — localhost is unreachable.
// L2: Claude Desktop per-message steering (bidirectional).
// L3: Explicit per-session override (`--session`) when newer than global mode.
// L4: Global dynamic device mode (`device-mode.json`).
// L5: Positive proof of local unbridged Claude CLI/VS Code process.
// L6: Unknown (up to MAX_CONFIRM_ASKS confirmations).
export function remoteStatus(mark, env = process.env) {
  if (mark?.remote || envSaysHardRemote(env)) return { remote: true, confirmed: true, local: false }
  // Claude desktop reports both directions per message. A stale manual choice
  // must not keep it remote after that host reports a local message.
  const desktop = desktopSteeringStatus(env)
  if (desktop !== null) return { remote: desktop, confirmed: true, local: !desktop }
  const globalMode = readDeviceMode(env)
  if (typeof mark?.manualRemote === 'boolean') {
    const sessionAt = Number(mark.manualRemoteAt ?? mark.at ?? 0)
    const globalAt = Number(globalMode?.at ?? 0)
    if (!globalMode || sessionAt >= globalAt) {
      return { remote: mark.manualRemote, confirmed: true, local: !mark.manualRemote }
    }
  }
  if (globalMode?.mode === 'remote' || globalMode?.mode === 'local') {
    return { remote: globalMode.mode === 'remote', confirmed: true, local: globalMode.mode === 'local' }
  }
  if (claudeLocalUnbridged(env)) return { remote: false, confirmed: true, local: true }
  const gaveUp = Number(mark?.confirmAsks ?? 0) >= MAX_CONFIRM_ASKS
  return { remote: false, confirmed: gaveUp, local: false }
}

export function recordConfirmAsk(sessionId, mark, env = process.env) {
  return writeMark(sessionId, {
    awaitingManualRemote: true,
    confirmAsks: Number(mark?.confirmAsks ?? 0) + 1,
  }, env)
}

// Shared by the PreToolUse and Stop hooks.
export function confirmReason(sessionId, lead) {
  const session = markPath(sessionId, process.env) ? ` --session ${sessionId}` : ''
  const scopeHint = session ? ` (add \`${session.trim()}\` for this session only)` : ''
  return `${lead} Device unknown: ask in chat "Are you using this session from a phone or other remote device? Reply only 远端 or 本机." and end the turn; do not use an asynchronous question tool. `
    + `The next exact reply is saved globally; fallback: \`mp remote on\` / \`mp remote off\`${scopeHint}. `
    + `Do not infer remote mode or open a tunnel. ${SCOPE}`
}

export function isRemoteNow(mark, env = process.env) {
  return remoteStatus(mark, env).remote
}

// ---- choices the user makes once, for every session ----
//
// Not per session: "write complex replies as HTML" is how this person wants
// to read, not something about one task, and a switch they have to flip
// again in every new session is a switch they stop using.

function settingsPath(env) {
  return join(stateDir(env), 'settings.json')
}

export function readSettings(env = process.env) {
  try {
    const value = JSON.parse(readFileSync(settingsPath(env), 'utf8'))
    return value && typeof value === 'object' ? value : {}
  } catch {
    return {}
  }
}

export function writeSettings(patch, env = process.env) {
  const next = { ...readSettings(env), ...patch }
  return writeJsonAtomic(settingsPath(env), next) ? next : null
}

export function htmlRepliesOn(env = process.env) {
  const override = parseEnvFlag(env.MP_HTML)
  if (override !== null) return override
  return readSettings(env).htmlReplies === true
}
