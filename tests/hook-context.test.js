import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, mkdirSync, utimesSync, existsSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync, spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import {
  HTML_CONTEXT, HTML_LOCAL_CONTEXT, HTML_REMOTE_ADDENDUM, REMOTE_CONTEXT, sessionContext,
} from '../plugins/mobile-preview/hooks/session-start.mjs'
import { readMark, writeDeviceMode, writeMark, writeSettings, confirmReason, claimPresentationTurn, sessionsDir } from '../plugins/mobile-preview/hooks/session-mark.mjs'
import { SCOPE, decisionReason, PREVIEW_REASON, reportReason } from '../plugins/mobile-preview/hooks/prompt-policy.mjs'

const HOOKS = fileURLToPath(new URL('../plugins/mobile-preview/hooks/', import.meta.url))
const local = { remote: false, via: null }
const remote = { remote: true, via: 'env' }
const bigChoice = { tool_name: 'request_user_input_async', tool_input: {
  questions: [{ title: 'Choose', options: ['A', 'B', 'C'].map(x => x.repeat(170)) }],
} }
const report = '## Background\n## Scope\n' + 'Explanation. '.repeat(360) + '\n## Comparison\n## Conclusion'
const decisionMessage = '说明'.repeat(420) + '\n你倾向哪个？\n1. 方案 A\n2. 方案 B'

function env() {
  return { MP_STATE_DIR: mkdtempSync(join(tmpdir(), 'mp-context-')) }
}

function run(file, payload, extra) {
  const result = spawnSync(process.execPath, [join(HOOKS, file)], {
    env: { PATH: process.env.PATH, CLAUDECODE: '1', ...extra },
    input: JSON.stringify(payload), encoding: 'utf8', timeout: 5000,
  })
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stderr, '')
  return result.stdout.trim() ? JSON.parse(result.stdout) : null
}

test('static context and correction text stay small and within project scope', () => {
  assert.ok(REMOTE_CONTEXT.length + HTML_REMOTE_ADDENDUM.length <= 1200)
  assert.ok(REMOTE_CONTEXT.length + HTML_CONTEXT.length <= 2000)
  for (const hint of [REMOTE_CONTEXT, HTML_CONTEXT, HTML_LOCAL_CONTEXT, decisionReason(), decisionReason(true),
    PREVIEW_REASON, reportReason(), reportReason(true), confirmReason('s1', 'Large decision.')]) {
    assert.ok(hint.includes(SCOPE))
    assert.ok(hint.length < 1200)
    assert.doesNotMatch(hint, /baoyu-design/)
  }
  const combinedRemoteHtml = `${REMOTE_CONTEXT}\n\n${HTML_REMOTE_ADDENDUM}`
  assert.equal(combinedRemoteHtml.split(SCOPE).length - 1, 1, 'remote + html must not inject SCOPE twice')
  assert.doesNotMatch(HTML_LOCAL_CONTEXT, /远端还是本机/)
  assert.match(HTML_LOCAL_CONTEXT, /Confirmed local mode/)
  for (const hint of [decisionReason(), PREVIEW_REASON, reportReason(), reportReason(true)]) {
    assert.ok(hint.length <= 650)
  }
})

test('compact hints keep the details a model needs without loading the skill', () => {
  assert.match(REMOTE_CONTEXT, /"waiting": run wait again/)
  assert.match(REMOTE_CONTEXT, /"expired_link": reopen with `--id <id>`/)
  assert.match(REMOTE_CONTEXT, /mp pages \(decisions and reports, not the app UI\)/)
  for (const hint of [decisionReason(), decisionReason(true)]) {
    assert.match(hint, /bare line \(not in a code block\)/)
    assert.match(hint, /act on its JSON/)
  }
  const confirm = confirmReason('s1', 'Large decision.')
  assert.match(confirm, /phone or other remote device/)
  assert.match(confirm, /Reply only 远端 or 本机/)
})

test('46 unchanged resumes emit zero repeated context; compaction restores rules', () => {
  const e = env()
  writeSettings({ htmlReplies: true }, e)
  const payload = { session_id: 'resume', cwd: '/project', source: 'startup' }
  const first = sessionContext(payload, remote, e)
  assert.ok(first.includes(REMOTE_CONTEXT) && first.includes(HTML_REMOTE_ADDENDUM))
  writeMark('resume', { blocks: 2, confirmAsks: 2 }, e)
  for (let i = 0; i < 46; i++) {
    assert.equal(sessionContext({ ...payload, source: 'resume' }, remote, e), '')
  }
  assert.equal(sessionContext({ ...payload, source: 'compact' }, remote, e), first)
  assert.equal(readMark('resume', e).blocks, 2)
  assert.equal(readMark('resume', e).confirmAsks, 2)
  assert.equal(sessionContext({ ...payload, source: 'fork' }, remote, e), first)
  assert.equal(sessionContext({ ...payload, source: 'clear' }, remote, e), first)
  assert.equal(readMark('resume', e).blocks, 0)
})

test('session hints refresh for changed cwd, text version and settings, including turning off', () => {
  const e = env()
  const payload = { session_id: 'changes', cwd: '/a', source: 'resume' }
  assert.equal(sessionContext(payload, local, e), '')
  writeSettings({ htmlReplies: true }, e)
  assert.equal(sessionContext(payload, local, e), HTML_CONTEXT)
  assert.equal(sessionContext(payload, local, e), '')
  assert.equal(sessionContext({ ...payload, cwd: '/b' }, local, e), HTML_CONTEXT)
  writeMark('changes', { contextDigest: 'old-version' }, e)
  assert.equal(sessionContext(payload, local, e), HTML_CONTEXT)
  writeDeviceMode('local', {}, e)
  assert.equal(sessionContext(payload, local, e), HTML_LOCAL_CONTEXT)
  writeDeviceMode('remote', {}, e)
  assert.equal(sessionContext(payload, local, e), `${REMOTE_CONTEXT}\n\n${HTML_REMOTE_ADDENDUM}`)
  writeDeviceMode('local', {}, e)
  writeSettings({ htmlReplies: false }, e)
  assert.match(sessionContext(payload, local, e), /HTML replies are off/)
  assert.equal(sessionContext(payload, local, e), '')
})

test('subagent sessions with agent_id stay quiet in SessionStart and Stop', () => {
  const e = env()
  writeSettings({ htmlReplies: true }, e)
  writeDeviceMode('remote', {}, e)
  assert.equal(run('session-start.mjs', { session_id: 'sub-ss', agent_id: 'a-1', source: 'startup' }, e), null)
  assert.equal(run('stop.mjs', { session_id: 'sub-ss', agent_id: 'a-1', last_assistant_message: report }, e), null)
  assert.equal(readMark('sub-ss', e), null)
})

test('manual remote choice gets compact hints and switching local cancels old guidance', () => {
  const e = env()
  writeMark('mode', { manualRemote: true }, e)
  const payload = { session_id: 'mode' }
  assert.equal(sessionContext(payload, local, e), REMOTE_CONTEXT)
  writeMark('mode', { manualRemote: false }, e)
  assert.match(sessionContext(payload, local, e), /no longer confirmed/)
  assert.equal(sessionContext(payload, local, e), '')
  assert.equal(sessionContext({ session_id: 'other' }, remote, e), REMOTE_CONTEXT)
})

test('SessionStart process emits JSON only once on ordinary resume', () => {
  const e = env()
  writeSettings({ htmlReplies: true }, e)
  const p = { session_id: 'process', source: 'startup' }
  assert.equal(run('session-start.mjs', p, e).hookSpecificOutput.additionalContext, HTML_CONTEXT)
  assert.equal(run('session-start.mjs', { ...p, source: 'resume' }, e), null)
  assert.equal(run('session-start.mjs', { ...p, source: 'compact' }, e).hookSpecificOutput.additionalContext, HTML_CONTEXT)
  assert.equal(readMark('process', e).awaitingManualRemote, undefined)
  assert.equal(readMark('process', e).confirmAsks, undefined)
})

test('unknown mode stays quiet through setup and ordinary preferences, then asks at HTML delivery', () => {
  const e = env()
  writeSettings({ htmlReplies: true }, e)
  const p = { session_id: 'deferred-device' }
  run('session-start.mjs', { ...p, source: 'startup' }, e)
  run('manual-confirm.mjs', { ...p, prompt: 'Design a project introduction page' }, e)
  const preferences = { tool_name: 'request_user_input_async', tool_input: {
    questions: [{ title: 'Choose a design direction', options: ['A', 'B', 'C'].map(x => x.repeat(70)) }],
  } }
  assert.equal(run('ask-question.mjs', { ...p, ...preferences }, e), null)
  assert.equal(run('stop.mjs', { ...p, last_assistant_message: 'I will prepare the design.' }, e), null)
  assert.equal(readMark(p.session_id, e).confirmAsks, undefined)
  const out = run('stop.mjs', { ...p, last_assistant_message: report }, e)
  assert.match(out.reason, /HTML page.*Device unknown/)
  assert.equal(readMark(p.session_id, e).awaitingManualRemote, true)
  assert.equal(readMark(p.session_id, e).confirmAsks, 1)

  run('manual-confirm.mjs', { ...p, prompt: '本机' }, e)
  const localReport = run('stop.mjs', { ...p, last_assistant_message: report }, e)
  assert.match(localReport.reason, /host HTML viewer/)
  assert.doesNotMatch(localReport.reason, /Device unknown/)
  assert.equal(readMark(p.session_id, e).confirmAsks, 1)
})

test('46 ordinary tool checks and user submissions inject no text or prompt content', () => {
  const e = env()
  for (let i = 0; i < 46; i++) {
    assert.equal(run('pre-tool-use.mjs', {
      session_id: 'quiet', tool_name: 'Bash', tool_input: { command: 'git status --short' },
    }, e), null)
    assert.equal(run('manual-confirm.mjs', { session_id: 'quiet', prompt: 'private-message-sentinel' }, e), null)
  }
  const state = JSON.stringify(readMark('quiet', e))
  assert.doesNotMatch(state, /private-message-sentinel/)
  assert.ok(state.length < 500, 'turn bookkeeping must not grow with history')
})

test('question and Stop share a turn budget even without stop_hook_active', () => {
  const e = env()
  writeSettings({ htmlReplies: true }, e)
  writeMark('shared', { manualRemote: true }, e)
  const p = { session_id: 'shared', turn_id: 'one', cwd: '/project' }
  assert.equal(run('ask-question.mjs', { ...p, ...bigChoice }, e).hookSpecificOutput.permissionDecision, 'deny')
  assert.equal(run('ask-question.mjs', { ...p, ...bigChoice }, e), null)
  assert.equal(run('stop.mjs', { ...p, last_assistant_message: report }, e), null)
  assert.equal(run('stop.mjs', { ...p, turn_id: 'two', last_assistant_message: report }, e).decision, 'block')
})

test('the remote preview guard is never silenced by the per-turn presentation budget', () => {
  const e = env()
  writeMark('preview-turn', { manualRemote: true }, e)
  const p = { session_id: 'preview-turn', turn_id: 'one', cwd: '/project' }
  assert.equal(run('ask-question.mjs', { ...p, ...bigChoice }, e).hookSpecificOutput.permissionDecision, 'deny')
  for (let i = 0; i < 2; i++) {
    assert.equal(run('stop.mjs', { ...p, last_assistant_message: 'Open http://localhost:5173/' }, e).decision, 'block')
  }
  assert.equal(run('stop.mjs', { ...p, stop_hook_active: true, last_assistant_message: 'Open http://localhost:5173/' }, e), null)
})

test('UserPromptSubmit reuses the host turn id so events with and without turn_id agree', () => {
  const e = env()
  writeSettings({ htmlReplies: true }, e)
  writeMark('mixed', { manualRemote: true }, e)
  assert.equal(run('manual-confirm.mjs', { session_id: 'mixed', turn_id: 'T1', prompt: 'go' }, e), null)
  assert.equal(readMark('mixed', e).presentationTurn, 'T1')
  assert.equal(run('ask-question.mjs', { session_id: 'mixed', ...bigChoice }, e).hookSpecificOutput.permissionDecision, 'deny')
  assert.equal(run('stop.mjs', { session_id: 'mixed', turn_id: 'T1', last_assistant_message: report }, e), null)
  assert.equal(run('manual-confirm.mjs', { session_id: 'mixed', turn_id: 'T2', prompt: 'more' }, e), null)
  assert.equal(run('stop.mjs', { session_id: 'mixed', turn_id: 'T2', last_assistant_message: report }, e).decision, 'block')
})

test('SessionStart never labels a session remote from the desktop app per-message flag', () => {
  const e = env()
  const app = join(e.MP_STATE_DIR, 'app')
  mkdirSync(join(app, 'claude-code-sessions', 'acc', 'org'), { recursive: true })
  writeFileSync(join(app, 'claude-code-sessions', 'acc', 'org', 'local_desk.json'),
    JSON.stringify({ steeredByRemoteClient: true }), 'utf8')
  const desk = { ...e, MP_CLAUDE_DESKTOP_DIR: app, CLAUDE_CODE_HOST_SESSION_ID: 'local_desk' }
  assert.equal(sessionContext({ session_id: 'desk', source: 'startup' }, local, desk), '')
  assert.equal(run('session-start.mjs', { session_id: 'desk-proc', source: 'startup' }, desk), null)
})

test('UserPromptSubmit supplies turn boundaries on hosts without turn_id', () => {
  const e = env()
  writeSettings({ htmlReplies: true }, e)
  const p = { session_id: 'legacy' }
  assert.equal(run('manual-confirm.mjs', { ...p, prompt: 'Explain' }, e), null)
  assert.equal(run('stop.mjs', { ...p, last_assistant_message: report }, e).decision, 'block')
  assert.equal(run('stop.mjs', { ...p, last_assistant_message: report + ' again' }, e), null)
  assert.equal(run('manual-confirm.mjs', { ...p, prompt: 'Explain more' }, e), null)
  assert.equal(run('stop.mjs', { ...p, last_assistant_message: report }, e).decision, 'block')
})

test('the question hook has no session cap and does not spend the Stop budget', () => {
  const e = env()
  writeMark('ask-cap', { manualRemote: true }, e)
  for (let i = 0; i < 4; i++) {
    const out = run('ask-question.mjs', { session_id: 'ask-cap', turn_id: `t${i}`, ...bigChoice }, e)
    assert.equal(out.hookSpecificOutput.permissionDecision, 'deny')
  }
  assert.equal(readMark('ask-cap', e).blocks ?? 0, 0)
})

test('Stop decision retry cap survives resume for legacy hosts with no turn events', () => {
  const e = env()
  writeMark('cap', { manualRemote: true }, e)
  const p = { session_id: 'cap', last_assistant_message: decisionMessage }
  assert.equal(run('stop.mjs', p, e).decision, 'block')
  assert.equal(run('stop.mjs', p, e).decision, 'block')
  run('session-start.mjs', { session_id: 'cap', source: 'resume' }, e)
  assert.equal(run('stop.mjs', p, e), null)
  assert.equal(readMark('cap', e).blocks, 2)
})

test('presentation exhaustion never silences credential protection', () => {
  const e = env()
  writeMark('secrets', { manualRemote: true, blocks: 2 }, e)
  const p = { session_id: 'secrets', turn_id: 'one' }
  run('stop.mjs', { ...p, last_assistant_message: 'Open http://localhost:5173/' }, e)
  for (let i = 0; i < 3; i++) {
    const out = run('pre-tool-use.mjs', { ...p, tool_name: 'Bash', tool_input: {
      command: 'mp secret run -- node -e "console.log(process.env)"',
    } }, e)
    assert.equal(out.hookSpecificOutput.permissionDecision, 'deny')
  }
})

test('invalid or missing session ids still return compact context without writing a mark', () => {
  const e = env()
  for (const id of [undefined, '../escape']) {
    assert.equal(sessionContext({ session_id: id }, remote, e), REMOTE_CONTEXT)
    assert.equal(readMark(id, e), null)
  }
})

test('tool matchers keep expected coverage without substring matches', () => {
  const hooks = JSON.parse(readFileSync(join(HOOKS, 'hooks.json'), 'utf8')).hooks.PreToolUse
  const matches = name => hooks.filter(h => new RegExp(h.matcher).test(name)).length
  for (const name of ['Bash', 'PowerShell', 'Read', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'Grep',
    'AskUserQuestion', 'request_user_input', 'request_user_input_async']) assert.equal(matches(name), 1, name)
  for (const name of ['mcp__other__ReadHistory', 'request_user_input_backup', 'Readme']) assert.equal(matches(name), 0, name)
})

test('fresh host turn ids override a stale fallback marker after resume', () => {
  const e = env()
  writeMark('turn-source', { presentationTurn: 'old-prompt' }, e)
  assert.equal(claimPresentationTurn({ session_id: 'turn-source', turn_id: 'a' }, e), true)
  assert.equal(claimPresentationTurn({ session_id: 'turn-source', turn_id: 'a' }, e), false)
  assert.equal(claimPresentationTurn({ session_id: 'turn-source', turn_id: 'b' }, e), true)
})

test('concurrent question hooks emit at most one correction for the same turn', async () => {
  const e = env()
  writeMark('parallel', { manualRemote: true }, e)
  const payload = { session_id: 'parallel', turn_id: 'one', ...bigChoice }
  const outputs = await Promise.all(Array.from({ length: 8 }, () => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [join(HOOKS, 'ask-question.mjs')], {
      env: { PATH: process.env.PATH, CLAUDECODE: '1', ...e }, windowsHide: true,
    })
    let stdout = '', stderr = ''
    child.stdout.on('data', chunk => { stdout += chunk })
    child.stderr.on('data', chunk => { stderr += chunk })
    child.on('error', reject)
    child.on('close', code => code === 0 ? resolve(stdout.trim()) : reject(new Error(stderr)))
    child.stdin.end(JSON.stringify(payload))
  })))
  assert.equal(outputs.filter(Boolean).length, 1)
})

test('a crashed presentation lock expires without disabling subsequent turns', () => {
  const e = env()
  writeMark('crashed', {}, e)
  const lock = join(sessionsDir(e), 'crashed.json.presentation-lock')
  mkdirSync(lock)
  assert.equal(claimPresentationTurn({ session_id: 'crashed', turn_id: 'a' }, e), false)
  const old = new Date(Date.now() - 60_000)
  utimesSync(lock, old, old)
  assert.equal(claimPresentationTurn({ session_id: 'crashed', turn_id: 'b' }, e), true)
  assert.equal(existsSync(lock), false)
})
