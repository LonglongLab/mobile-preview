import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import {
  antigravityDeliveryNote,
  extractUserText,
  handleAntigravityHook,
  handlePreInvocation,
  handlePreToolUse,
  handleSessionStart,
  handleStop,
  readTurnInfo,
} from '../plugins/mobile-preview/hooks/antigravity.mjs'
import { HTML_CONTEXT, HTML_LOCAL_CONTEXT, REMOTE_CONTEXT } from '../plugins/mobile-preview/hooks/session-start.mjs'
import { readDeviceMode, readMark, writeDeviceMode, writeMark, writeSettings } from '../plugins/mobile-preview/hooks/session-mark.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const PLUGIN_DIR = join(ROOT, 'plugins', 'mobile-preview')
const HOOK_SCRIPT = join(PLUGIN_DIR, 'hooks', 'antigravity.mjs')
const INSTALLER = join(ROOT, 'scripts', 'install-antigravity-plugin.mjs')

function tempEnv() {
  return { MP_STATE_DIR: mkdtempSync(join(tmpdir(), 'mp-agy-')) }
}

function runAgyHook(payload, extraEnv = {}, cwd = PLUGIN_DIR) {
  const env = { PATH: process.env.PATH, ...extraEnv }
  const res = spawnSync(process.execPath, ['./hooks/antigravity.mjs'], {
    cwd,
    env,
    input: JSON.stringify(payload),
    encoding: 'utf8',
    timeout: 5000,
  })
  assert.equal(res.status, 0, res.stderr)
  assert.equal(res.stderr, '')
  return JSON.parse(res.stdout)
}

function writeTranscript(dir, entries, fullEntries = null) {
  const transcriptPath = join(dir, 'transcript.jsonl')
  writeFileSync(transcriptPath, `${entries.map((e) => JSON.stringify(e)).join('\n')}\n`, 'utf8')
  if (fullEntries) {
    const fullPath = join(dir, 'transcript_full.jsonl')
    writeFileSync(fullPath, `${fullEntries.map((e) => JSON.stringify(e)).join('\n')}\n`, 'utf8')
  }
  return transcriptPath
}

test('plugins/mobile-preview/plugin.json 与 hooks.json 符合 Antigravity 原生插件契约', () => {
  const allowedManifestFields = new Set([
    'name', 'description', 'logo', 'suggestedPrompts', 'displayName',
    'version', 'author', 'homepage', 'repository', 'disabled',
  ])
  const manifest = JSON.parse(readFileSync(join(PLUGIN_DIR, 'plugin.json'), 'utf8'))
  assert.equal(manifest.name, 'mobile-preview')
  for (const key of Object.keys(manifest)) {
    assert.ok(allowedManifestFields.has(key), `plugin.json 包含未知顶层字段 ${key}`)
  }

  const hooksDoc = JSON.parse(readFileSync(join(PLUGIN_DIR, 'hooks.json'), 'utf8'))
  const spec = hooksDoc['mobile-preview']
  assert.ok(spec, 'hooks.json 必须包含 mobile-preview 命名钩子')

  for (const flatEvent of ['SessionStart', 'PreInvocation', 'Stop']) {
    assert.ok(Array.isArray(spec[flatEvent]) && spec[flatEvent].length === 1)
    assert.equal(spec[flatEvent][0].command, 'node ./hooks/antigravity.mjs')
    assert.ok(existsSync(resolve(PLUGIN_DIR, 'hooks', 'antigravity.mjs')))
  }

  assert.ok(Array.isArray(spec.PreToolUse) && spec.PreToolUse.length === 2)
  const matches = (tool) => spec.PreToolUse.filter((g) => new RegExp(g.matcher).test(tool)).length
  for (const tool of [
    'run_command', 'read_file', 'view_file', 'edit_file', 'write_file',
    'write_to_file', 'replace_file_content', 'multi_replace_file_content',
    'grep_search', 'ask_question',
  ]) {
    assert.equal(matches(tool), 1, `PreToolUse 必须匹配 ${tool}`)
  }
  for (const tool of ['run_command_extra', 'mcp__other__read_file', 'ask_question_v2', 'read_files']) {
    assert.equal(matches(tool), 0, `PreToolUse 不应误匹配 ${tool}`)
  }
})

test('SessionStart 在本地关闭 htmlReplies 时返回空对象且不触发进程树扫描，开启或远端时注入指引', async () => {
  const env = tempEnv()
  const artifactDir = 'C:\\Users\\demo\\.gemini\\antigravity\\brain\\conv-1'

  // PATH 为空证明不会调用 powershell.exe / ps 扫进程树。
  const quiet = await handleAntigravityHook({
    hookEventName: 'SessionStart',
    conversationId: 'agy-local-quiet',
    cwd: 'C:\\repo',
    artifactDirectoryPath: artifactDir,
  }, { ...env, PATH: '' })
  assert.deepEqual(quiet, {})
  assert.equal(readMark('agy-local-quiet', env).remote, false)

  writeSettings({ htmlReplies: true }, env)
  const htmlOut = runAgyHook({
    hookEventName: 'SessionStart',
    conversationId: 'agy-html-on',
    cwd: 'C:\\repo',
    artifactDirectoryPath: artifactDir,
  }, env)
  const htmlMsg = htmlOut.injectSteps?.[0]?.systemMessage?.systemMessage
  assert.ok(htmlMsg.includes(HTML_CONTEXT))
  assert.match(htmlMsg, /C:\/Users\/demo\/\.gemini\/antigravity\/brain\/conv-1\/scratch\//)
  assert.match(htmlMsg, /write_file.*UserFacing: true/)

  writeMark('agy-manual-remote', { manualRemote: true }, env)
  const remoteEnv = tempEnv()
  const happyOut = await handleAntigravityHook({
    hookEventName: 'SessionStart',
    conversationId: 'agy-happy',
    cwd: 'C:\\repo',
    artifactDirectoryPath: artifactDir,
  }, { ...remoteEnv, HAPPY_PROJECT_ROOT: '/src/happy', PATH: '' })
  const happyMsg = happyOut.injectSteps?.[0]?.systemMessage?.systemMessage
  assert.ok(happyMsg.includes(REMOTE_CONTEXT))
  assert.match(happyMsg, /start --serve/)
  assert.match(happyMsg, /--foreground/)
  assert.match(happyMsg, /IsDaemon: true/)
})

test('PreInvocation 提取 USER_REQUEST 确认词并按 transcript USER_INPUT step_index 去重同轮次调用', () => {
  assert.equal(extractUserText('<USER_REQUEST>\n本机\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\n</ADDITIONAL_METADATA>'), '本机')
  assert.equal(extractUserText('  远端  '), '远端')

  const env = tempEnv()
  const logDir = mkdtempSync(join(tmpdir(), 'mp-agy-log-'))
  const transcriptPath = writeTranscript(logDir, [
    { step_index: 0, type: 'USER_INPUT', content: '<USER_REQUEST>\n给我看报告\n</USER_REQUEST>' },
    { step_index: 1, type: 'PLANNER_RESPONSE', content: 'Are you remote or local?' },
    { step_index: 2, type: 'USER_INPUT', content: '<USER_REQUEST>\n本机\n</USER_REQUEST>' },
  ])

  writeMark('agy-confirm', { awaitingManualRemote: true }, env)
  const first = runAgyHook({
    hookEventName: 'PreInvocation',
    conversationId: 'agy-confirm',
    transcriptPath,
    lastUserInput: '<USER_REQUEST>\n本机\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nnow\n</ADDITIONAL_METADATA>',
    invocationNum: 1,
  }, env)
  assert.match(first.injectSteps[0].systemMessage.systemMessage, /User confirmed local mode/)
  assert.equal(readDeviceMode(env).mode, 'local')
  assert.equal(readMark('agy-confirm', env).manualRemote, undefined)
  assert.equal(readMark('agy-confirm', env).awaitingManualRemote, false)
  assert.equal(readMark('agy-confirm', env).presentationTurn, 'user-step-2')

  // 同一轮后续工具调用再次进入 PreInvocation 时不能重复注入或清空 lastPresentationTurn。
  writeMark('agy-confirm', { lastPresentationTurn: 'claimed-digest' }, env)
  const second = runAgyHook({
    hookEventName: 'PreInvocation',
    conversationId: 'agy-confirm',
    transcriptPath,
    lastUserInput: '<USER_REQUEST>\n本机\n</USER_REQUEST>',
    invocationNum: 2,
  }, env)
  assert.deepEqual(second, {})
  assert.equal(readMark('agy-confirm', env).lastPresentationTurn, 'claimed-digest')

  // 答非所问时清除 awaitingManualRemote。
  const t2 = writeTranscript(logDir, [
    { step_index: 3, type: 'USER_INPUT', content: '<USER_REQUEST>\n本机地址是 localhost\n</USER_REQUEST>' },
  ])
  writeMark('agy-unrelated', { awaitingManualRemote: true }, env)
  const unrelated = runAgyHook({
    hookEventName: 'PreInvocation',
    conversationId: 'agy-unrelated',
    transcriptPath: t2,
    lastUserInput: '本机地址是 localhost',
    invocationNum: 1,
  }, env)
  assert.deepEqual(unrelated, {})
  assert.equal(readMark('agy-unrelated', env).manualRemote, undefined)
  assert.equal(readMark('agy-unrelated', env).awaitingManualRemote, false)
})

test('PreToolUse 拦截密钥读取/导出、放行普通调用且不返回 allow', () => {
  const env = tempEnv()
  const workDir = mkdtempSync(join(tmpdir(), 'mp-agy-work-'))
  const rendered = join(workDir, 'config.yml')
  mkdirSync(join(env.MP_STATE_DIR, 'secrets'), { recursive: true })
  writeFileSync(join(env.MP_STATE_DIR, 'secrets', 's-1.json'), JSON.stringify({
    renderedFiles: [{ path: rendered }],
  }), 'utf8')

  for (const command of [
    'mp secret run -- node -e "console.log(process.env)"',
    'mp.cmd secret run -- Get-ChildItem env:',
  ]) {
    const out = runAgyHook({
      hookEventName: 'PreToolUse',
      conversationId: 'agy-sec',
      cwd: workDir,
      toolCall: { id: 'c1', name: 'run_command', args: { CommandLine: command } },
    }, env)
    assert.equal(out.decision, 'deny', command)
    assert.ok(out.reason)
  }

  for (const [name, args] of [
    ['read_file', { Path: rendered }],
    ['view_file', { AbsolutePath: join(env.MP_STATE_DIR, 'vault', 'vault.key') }],
    ['edit_file', { Path: rendered, Target: 'a', Replacement: 'b' }],
    ['replace_file_content', { TargetFile: rendered }],
    ['write_file', { Path: rendered, Content: 'x' }],
    ['write_to_file', { TargetFile: rendered, CodeContent: 'x' }],
    ['grep_search', { SearchPath: workDir, Query: 'secret' }],
  ]) {
    const out = runAgyHook({
      hookEventName: 'PreToolUse',
      conversationId: 'agy-sec',
      cwd: workDir,
      toolCall: { id: 'c2', name, args },
    }, env)
    assert.equal(out.decision, 'deny', name)
  }

  // 普通工具调用必须返回 { decision: 'ask' }（避免缺少 decision 被宿主 fail-closed 拒掉，且绝不返回 allow）。
  for (const toolCall of [
    { id: 'ok1', name: 'run_command', args: { CommandLine: 'git status --short' } },
    { id: 'ok2', name: 'read_file', args: { Path: join(workDir, 'README.md') } },
    { id: 'ok3', name: 'grep_search', args: { SearchPath: workDir, Includes: ['!config.yml'], Query: 'foo' } },
    { id: 'ok4', name: 'unknown_tool', args: {} },
  ]) {
    const out = runAgyHook({
      hookEventName: 'PreToolUse',
      conversationId: 'agy-sec',
      cwd: workDir,
      toolCall,
    }, env)
    assert.deepEqual(out, { decision: 'ask' })
    assert.notEqual(out.decision, 'allow')
  }
})

test('PreToolUse ask_question 在本机和未知模式下放行原生选择器，仅在远端拦截重型提问并与 Stop 共享每轮预算', () => {
  const env = tempEnv()
  const logDir = mkdtempSync(join(tmpdir(), 'mp-agy-ask-'))
  const transcriptPath = writeTranscript(logDir, [
    { step_index: 5, type: 'USER_INPUT', content: '<USER_REQUEST>\n帮我定一下方案\n</USER_REQUEST>' },
  ])
  const artifactDir = 'C:\\brain\\conv-ask'
  const simpleAsk = {
    id: 'q0',
    name: 'ask_question',
    args: { questions: [{ question: '要继续吗？', options: ['继续', '取消'], is_multi_select: false }] },
  }
  const heavyAsk = {
    id: 'q1',
    name: 'ask_question',
    args: { questions: [{ question: '选哪个方案？', options: ['A', 'B', 'C'].map((x) => x.repeat(170)), is_multi_select: false }] },
  }

  // 简单问题、未知模式、已确认本机均放行原生 ask_question（返回 allow 以免触发 v2.40+ 权限交互错配）。
  writeMark('agy-ask', { manualRemote: true }, env)
  assert.deepEqual(runAgyHook({
    hookEventName: 'PreToolUse',
    conversationId: 'agy-ask',
    transcriptPath,
    artifactDirectoryPath: artifactDir,
    cwd: '/repo',
    toolCall: simpleAsk,
  }, env), { decision: 'allow' })

  writeMark('agy-unknown', {}, env)
  assert.deepEqual(runAgyHook({
    hookEventName: 'PreToolUse',
    conversationId: 'agy-unknown',
    transcriptPath,
    artifactDirectoryPath: artifactDir,
    cwd: '/repo',
    toolCall: heavyAsk,
  }, env), { decision: 'allow' })
  assert.equal(readMark('agy-unknown', env)?.awaitingManualRemote, undefined)

  writeMark('agy-local', { manualRemote: false }, env)
  assert.deepEqual(runAgyHook({
    hookEventName: 'PreToolUse',
    conversationId: 'agy-local',
    transcriptPath,
    artifactDirectoryPath: artifactDir,
    cwd: '/repo',
    toolCall: heavyAsk,
  }, env), { decision: 'allow' })

  // 已确认远端 -> 拦截重型提问并提示交互页与 scratch 目录，且消耗本轮预算使 Stop 不再重复纠偏。
  writeMark('agy-remote', { manualRemote: true }, env)
  writeSettings({ htmlReplies: true }, env)
  const remoteAsk = runAgyHook({
    hookEventName: 'PreToolUse',
    conversationId: 'agy-remote',
    transcriptPath,
    artifactDirectoryPath: artifactDir,
    cwd: '/repo',
    toolCall: heavyAsk,
  }, env)
  assert.equal(remoteAsk.decision, 'deny')
  assert.match(remoteAsk.reason, /mp interaction ask/)
  assert.match(remoteAsk.reason, /--foreground/)
  assert.match(remoteAsk.reason, /IsDaemon: true/)
  assert.match(remoteAsk.reason, /C:\/brain\/conv-ask\/scratch\//)

  // 同轮第二次重型提问超出单轮表现预算，返回 { decision: 'allow' }。
  assert.deepEqual(runAgyHook({
    hookEventName: 'PreToolUse',
    conversationId: 'agy-remote',
    transcriptPath,
    artifactDirectoryPath: artifactDir,
    cwd: '/repo',
    toolCall: heavyAsk,
  }, env), { decision: 'allow' })

  const reportText = '## 背景\n## 范围\n' + '说明文字。'.repeat(350) + '\n## 对比\n## 结论'
  const stopTranscript = writeTranscript(logDir, [
    { step_index: 5, type: 'USER_INPUT', content: '<USER_REQUEST>\n帮我定一下方案\n</USER_REQUEST>' },
    { step_index: 6, type: 'PLANNER_RESPONSE', content: reportText },
  ])
  const sameTurnStop = runAgyHook({
    hookEventName: 'Stop',
    conversationId: 'agy-remote',
    transcriptPath: stopTranscript,
    artifactDirectoryPath: artifactDir,
    cwd: '/repo',
    terminationReason: 'NO_TOOL_CALL',
    fullyIdle: true,
    continuationActive: false,
  }, env)
  assert.deepEqual(sameTurnStop, { decision: '' })

  // 即使本轮已用掉表现预算，密钥拦截依然生效。
  const secStillDenied = runAgyHook({
    hookEventName: 'PreToolUse',
    conversationId: 'agy-remote',
    cwd: '/repo',
    toolCall: { id: 's1', name: 'run_command', args: { CommandLine: 'mp secret run -- node -e "1"' } },
  }, env)
  assert.equal(secStillDenied.decision, 'deny')
})

test('Stop 读取 transcript_full.jsonl 完整内容并正确处理报告、localhost 预览与退出条件', () => {
  const env = tempEnv()
  const logDir = mkdtempSync(join(tmpdir(), 'mp-agy-stop-'))
  const artifactDir = 'C:\\brain\\conv-stop'
  const fullReport = '## 背景\n## 现状\n' + '完整对比说明。'.repeat(300) + '\n| 项 | 值 |\n| --- | --- |\n| A | 1 |\n## 结论'

  // transcript.jsonl 截断并标记 truncated_fields: ["content"]，完整内容仅在 transcript_full.jsonl。
  const transcriptPath = writeTranscript(logDir, [
    { step_index: 0, type: 'USER_INPUT', content: '<USER_REQUEST>\n旧问题\n</USER_REQUEST>' },
    { step_index: 1, type: 'PLANNER_RESPONSE', content: 'Open http://localhost:5173/ in old turn' },
    { step_index: 2, type: 'USER_INPUT', content: '<USER_REQUEST>\n分析方案\n</USER_REQUEST>' },
    { step_index: 3, type: 'PLANNER_RESPONSE', content: fullReport.slice(0, 120), truncated_fields: ['content'] },
    { step_index: 4, type: 'PLANNER_RESPONSE', content: '', tool_calls: [{ name: 'read_file' }] },
  ], [
    { step_index: 0, type: 'USER_INPUT', content: '<USER_REQUEST>\n旧问题\n</USER_REQUEST>' },
    { step_index: 1, type: 'PLANNER_RESPONSE', content: 'Open http://localhost:5173/ in old turn' },
    { step_index: 2, type: 'USER_INPUT', content: '<USER_REQUEST>\n分析方案\n</USER_REQUEST>' },
    { step_index: 3, type: 'PLANNER_RESPONSE', content: fullReport },
    { step_index: 4, type: 'PLANNER_RESPONSE', content: '', tool_calls: [{ name: 'read_file' }] },
  ])

  const info = readTurnInfo({ transcriptPath }, { needMessage: true })
  assert.equal(info.turnId, 'user-step-2')
  assert.equal(info.lastAssistantMessage, fullReport)

  writeSettings({ htmlReplies: true }, env)

  // 1) 未知设备 -> 请求确认 远端/本机。
  const askDevice = runAgyHook({
    hookEventName: 'Stop',
    conversationId: 'agy-stop-unknown',
    transcriptPath,
    artifactDirectoryPath: artifactDir,
    cwd: '/repo',
    terminationReason: 'NO_TOOL_CALL',
    fullyIdle: true,
    continuationActive: false,
  }, env)
  assert.equal(askDevice.decision, 'continue')
  assert.match(askDevice.reason, /Device unknown/)
  assert.equal(readMark('agy-stop-unknown', env).awaitingManualRemote, true)

  // 2) 已确认本机 -> 强制继续并引导输出到 artifactDirectoryPath。
  writeMark('agy-stop-local', { manualRemote: false }, env)
  const localStop = runAgyHook({
    hookEventName: 'Stop',
    conversationId: 'agy-stop-local',
    transcriptPath,
    artifactDirectoryPath: artifactDir,
    cwd: '/repo',
    terminationReason: 'NO_TOOL_CALL',
    fullyIdle: true,
    continuationActive: false,
  }, env)
  assert.equal(localStop.decision, 'continue')
  assert.match(localStop.reason, /C:\/brain\/conv-stop\/scratch\//)
  assert.match(localStop.reason, /C:\/brain\/conv-stop\/<name>\.html/)

  // 3) 已确认远端 -> 强制继续并要求 --serve。
  writeMark('agy-stop-remote', { manualRemote: true }, env)
  const remoteStop = runAgyHook({
    hookEventName: 'Stop',
    conversationId: 'agy-stop-remote',
    transcriptPath,
    artifactDirectoryPath: artifactDir,
    cwd: '/repo',
    terminationReason: 'NO_TOOL_CALL',
    fullyIdle: true,
    continuationActive: false,
  }, env)
  assert.equal(remoteStop.decision, 'continue')
  assert.match(remoteStop.reason, /start --serve/)
  assert.match(remoteStop.reason, /--foreground/)
  assert.match(remoteStop.reason, /IsDaemon: true/)

  // 4) continuationActive / fullyIdle=false / 非 NO_TOOL_CALL 一律放行停止。
  for (const override of [
    { continuationActive: true },
    { fullyIdle: false },
    { terminationReason: 'USER_CANCELED' },
  ]) {
    const out = runAgyHook({
      hookEventName: 'Stop',
      conversationId: 'agy-stop-remote',
      transcriptPath,
      artifactDirectoryPath: artifactDir,
      cwd: '/repo',
      terminationReason: 'NO_TOOL_CALL',
      fullyIdle: true,
      continuationActive: false,
      ...override,
    }, env)
    assert.deepEqual(out, { decision: '' })
  }

  // 5) 本机纯决策提示（hint）不得在 Antigravity Stop 中强制 continue。
  writeSettings({ htmlReplies: false }, env)
  const decisionMsg = '说明'.repeat(400) + '\n你倾向哪个？\n1. 方案 A\n2. 方案 B'
  const decisionTranscript = writeTranscript(logDir, [
    { step_index: 7, type: 'USER_INPUT', content: '<USER_REQUEST>\n帮我选\n</USER_REQUEST>' },
    { step_index: 8, type: 'PLANNER_RESPONSE', content: decisionMsg },
  ])
  const localDecisionStop = runAgyHook({
    hookEventName: 'Stop',
    conversationId: 'agy-stop-local',
    transcriptPath: decisionTranscript,
    artifactDirectoryPath: artifactDir,
    cwd: '/repo',
    terminationReason: 'NO_TOOL_CALL',
    fullyIdle: true,
    continuationActive: false,
  }, env)
  assert.deepEqual(localDecisionStop, { decision: '' })

  // 6) 远端会话直接交出 localhost 预览链接 -> continue 拦截（即使前面是上一轮或无 htmlReplies）。
  const localLinkTranscript = writeTranscript(logDir, [
    { step_index: 9, type: 'USER_INPUT', content: '<USER_REQUEST>\n给我看看页面\n</USER_REQUEST>' },
    { step_index: 10, type: 'PLANNER_RESPONSE', content: '启动好了，访问 http://localhost:5173/ 即可。' },
  ])
  const previewBlocked = runAgyHook({
    hookEventName: 'Stop',
    conversationId: 'agy-stop-remote',
    transcriptPath: localLinkTranscript,
    artifactDirectoryPath: artifactDir,
    cwd: '/repo',
    terminationReason: 'NO_TOOL_CALL',
    fullyIdle: true,
    continuationActive: false,
  }, env)
  assert.equal(previewBlocked.decision, 'continue')
  assert.match(previewBlocked.reason, /mp start --port/)
  assert.match(previewBlocked.reason, /--foreground/)
  assert.match(previewBlocked.reason, /IsDaemon: true/)
})

test('mp remote on/off/status 自动识别 ANTIGRAVITY_CONVERSATION_ID', () => {
  const env = tempEnv()
  const cli = join(ROOT, 'src', 'bin.js')
  const runCli = (args, convId = 'agy-conv-99') => spawnSync(process.execPath, [cli, 'remote', ...args], {
    env: {
      ...process.env,
      ...env,
      CODEX_SESSION_ID: '',
      CODEX_THREAD_ID: '',
      ANTIGRAVITY_CONVERSATION_ID: convId,
    },
    encoding: 'utf8',
  })

  // 无参数默认切换全局，传入 --session 时只覆盖该会话。
  const on = runCli(['on'])
  assert.equal(on.status, 0, on.stderr)
  assert.equal(readDeviceMode(env).mode, 'remote')

  const status = runCli(['status'])
  assert.equal(status.status, 0, status.stderr)
  assert.match(status.stdout, /remote confirmed \(global\)/)

  const off = runCli(['off'])
  assert.equal(off.status, 0, off.stderr)
  assert.equal(readDeviceMode(env).mode, 'local')

  const sessOn = runCli(['on', '--session', 'agy-conv-99'])
  assert.equal(sessOn.status, 0, sessOn.stderr)
  assert.equal(readMark('agy-conv-99', env).manualRemote, true)
  assert.equal(readDeviceMode(env).mode, 'local')

  // 不带 --session 再切全局，清掉旧的同会话覆盖。
  assert.equal(runCli(['off']).status, 0)
  assert.equal(readMark('agy-conv-99', env).manualRemote, undefined)

  assert.equal(runCli(['reset']).status, 0)
  assert.equal(readDeviceMode(env), null)
})

test('install-antigravity-plugin.mjs 安装独立插件包（含 references/）、清理旧文件并可直接运行', () => {
  const dest = mkdtempSync(join(tmpdir(), 'mp-agy-install-'))
  mkdirSync(join(dest, 'hooks'), { recursive: true })
  writeFileSync(join(dest, 'hooks', 'obsolete-hook.mjs'), '// stale', 'utf8')
  mkdirSync(join(dest, 'skills', 'mobile-preview', 'references'), { recursive: true })
  writeFileSync(join(dest, 'skills', 'mobile-preview', 'references', 'stale.md'), '# stale', 'utf8')

  const res = spawnSync(process.execPath, [INSTALLER, '--dest', dest], {
    encoding: 'utf8',
    timeout: 5000,
  })
  assert.equal(res.status, 0, res.stderr)
  assert.match(res.stdout, /Installed Antigravity mobile-preview plugin/)

  assert.ok(existsSync(join(dest, 'plugin.json')))
  assert.ok(existsSync(join(dest, 'hooks.json')))
  assert.ok(existsSync(join(dest, 'assets', 'logo.svg')))
  assert.ok(existsSync(join(dest, 'hooks', 'antigravity.mjs')))
  assert.ok(existsSync(join(dest, 'scripts', 'check-prerequisites.mjs')))
  assert.ok(existsSync(join(dest, 'skills', 'mobile-preview', 'SKILL.md')))
  for (const ref of ['preview.md', 'credentials.md', 'pages.md']) {
    assert.ok(existsSync(join(dest, 'skills', 'mobile-preview', 'references', ref)), `必须复制 references/${ref}`)
  }
  assert.equal(existsSync(join(dest, 'hooks', 'hooks.json')), false, '不应把 Claude/Codex 的 hooks/hooks.json 拷入')
  assert.equal(existsSync(join(dest, 'hooks', 'obsolete-hook.mjs')), false, '过期 hook 脚本应被清理')
  assert.equal(existsSync(join(dest, 'skills', 'mobile-preview', 'references', 'stale.md')), false, '过期 reference 应被清理')

  const env = tempEnv()
  writeSettings({ htmlReplies: true }, env)
  const smoke = runAgyHook({
    hookEventName: 'SessionStart',
    conversationId: 'installed-smoke',
    artifactDirectoryPath: 'C:\\brain\\smoke',
  }, env, dest)
  assert.ok(smoke.injectSteps[0].systemMessage.systemMessage.includes(HTML_CONTEXT))
})

test('antigravityDeliveryNote 根据平台生成正确的命令名与路径格式', () => {
  const win = antigravityDeliveryNote('C:\\a\\b\\', { remote: true, platform: 'win32' })
  assert.match(win, /C:\/a\/b\/scratch\//)
  assert.match(win, /mp\.cmd start --serve/)
  assert.match(win, /--foreground/)
  assert.match(win, /IsDaemon: true/)

  const posix = antigravityDeliveryNote('/tmp/brain/', { remote: false, platform: 'linux' })
  assert.match(posix, /\/tmp\/brain\/scratch\//)
  assert.match(posix, /\/tmp\/brain\/<name>\.html/)
  assert.match(posix, /--foreground/)
  assert.match(posix, /IsDaemon: true/)
})

test('子代理（无 USER_INPUT）在 Stop 时不被提示/设备确认劫持，但 PreToolUse 密钥拦截照旧生效', () => {
  const env = tempEnv()
  const logDir = mkdtempSync(join(tmpdir(), 'mp-agy-subagent-'))
  const fullReport = '## 背景\n## 范围\n' + '内部对比结果。'.repeat(300) + '\n| 项 | 值 |\n| --- | --- |\n| A | 1 |\n## 结论'
  const transcriptPath = writeTranscript(logDir, [
    { step_index: 0, type: 'SYSTEM_MESSAGE', content: '<SYSTEM_MESSAGE>task from parent</SYSTEM_MESSAGE>' },
    { step_index: 1, type: 'PLANNER_RESPONSE', content: fullReport.slice(0, 120), truncated_fields: ['content'] },
  ], [
    { step_index: 0, type: 'SYSTEM_MESSAGE', content: '<SYSTEM_MESSAGE>task from parent</SYSTEM_MESSAGE>' },
    { step_index: 1, type: 'PLANNER_RESPONSE', content: fullReport },
  ])

  writeSettings({ htmlReplies: true }, env)
  const stopOut = runAgyHook({
    hookEventName: 'Stop',
    conversationId: 'agy-subagent',
    transcriptPath,
    cwd: '/repo',
    terminationReason: 'NO_TOOL_CALL',
    fullyIdle: true,
    continuationActive: false,
  }, env)
  assert.deepEqual(stopOut, { decision: '' })
  assert.equal(readMark('agy-subagent', env), null)

  const secOut = runAgyHook({
    hookEventName: 'PreToolUse',
    conversationId: 'agy-subagent',
    transcriptPath,
    cwd: '/repo',
    toolCall: { id: 'sec1', name: 'run_command', args: { CommandLine: 'mp secret run -- node -e 1' } },
  }, env)
  assert.equal(secOut.decision, 'deny')
})

test('Stop 置起 awaitingManualRemote 后，同轮后续或无输入的 PreInvocation 不得清空待确认状态，下一轮回答本机正常落盘', () => {
  const env = tempEnv()
  const logDir = mkdtempSync(join(tmpdir(), 'mp-agy-await-'))
  const report = '## 背景\n## 范围\n' + '完整对比说明。'.repeat(300) + '\n| 项 | 值 |\n| --- | --- |\n| A | 1 |\n## 结论'
  const t1 = writeTranscript(logDir, [
    { step_index: 10, type: 'USER_INPUT', content: '<USER_REQUEST>\n出报告\n</USER_REQUEST>' },
    { step_index: 11, type: 'PLANNER_RESPONSE', content: report },
  ])

  writeSettings({ htmlReplies: true }, env)
  // 模拟热启用场景：PreInvocation 此前未在本轮跑过，Stop 直接触发设备确认。
  const stopAsk = runAgyHook({
    hookEventName: 'Stop',
    conversationId: 'agy-await',
    transcriptPath: t1,
    cwd: '/repo',
    terminationReason: 'NO_TOOL_CALL',
    fullyIdle: true,
    continuationActive: false,
  }, env)
  assert.equal(stopAsk.decision, 'continue')
  assert.equal(readMark('agy-await', env).awaitingManualRemote, true)
  assert.equal(readMark('agy-await', env).presentationTurn, 'user-step-10')

  // Stop 续跑触发的同轮 PreInvocation，或无 transcript/无 lastUserInput 的 PreInvocation，都不得清除 awaitingManualRemote。
  assert.deepEqual(runAgyHook({
    hookEventName: 'PreInvocation',
    conversationId: 'agy-await',
    transcriptPath: t1,
    lastUserInput: '<USER_REQUEST>\n出报告\n</USER_REQUEST>',
    invocationNum: 2,
  }, env), {})
  assert.equal(readMark('agy-await', env).awaitingManualRemote, true)

  assert.deepEqual(runAgyHook({
    hookEventName: 'PreInvocation',
    conversationId: 'agy-await',
    lastUserInput: '',
    invocationNum: 3,
  }, env), {})
  assert.equal(readMark('agy-await', env).awaitingManualRemote, true)

  // 下一轮用户回复「本机」，写入全局 device-mode.json 并清除同会话残留，新会话直接免问。
  const t2 = writeTranscript(logDir, [
    { step_index: 10, type: 'USER_INPUT', content: '<USER_REQUEST>\n出报告\n</USER_REQUEST>' },
    { step_index: 11, type: 'PLANNER_RESPONSE', content: report },
    { step_index: 12, type: 'USER_INPUT', content: '<USER_REQUEST>\n本机\n</USER_REQUEST>' },
  ])
  const confirm = runAgyHook({
    hookEventName: 'PreInvocation',
    conversationId: 'agy-await',
    transcriptPath: t2,
    lastUserInput: '<USER_REQUEST>\n本机\n</USER_REQUEST>',
    invocationNum: 1,
  }, env)
  assert.match(confirm.injectSteps[0].systemMessage.systemMessage, /User confirmed local mode globally/)
  assert.equal(readDeviceMode(env).mode, 'local')
  assert.equal(readMark('agy-await', env).manualRemote, undefined)
  assert.equal(readMark('agy-await', env).awaitingManualRemote, false)

  const nextStart = runAgyHook({
    hookEventName: 'SessionStart',
    conversationId: 'agy-next-session',
    artifactDirectoryPath: 'C:\\brain\\next',
  }, env)
  assert.ok(nextStart.injectSteps[0].systemMessage.systemMessage.includes(HTML_LOCAL_CONTEXT))
})

test('Antigravity 子代理（parentConversationId / SUBAGENT）豁免表现与设备确认拦截，密钥拦截照旧生效', () => {
  const env = tempEnv()
  const logDir = mkdtempSync(join(tmpdir(), 'mp-agy-sub-flag-'))
  const report = '## 背景\n## 范围\n' + '完整对比说明。'.repeat(300) + '\n| 项 | 值 |\n| --- | --- |\n| A | 1 |\n## 结论'
  const transcriptPath = writeTranscript(logDir, [
    { step_index: 0, type: 'USER_INPUT', content: '<USER_REQUEST>\nparent prompt\n</USER_REQUEST>' },
    { step_index: 1, type: 'PLANNER_RESPONSE', content: report },
  ])
  writeSettings({ htmlReplies: true }, env)
  writeDeviceMode('remote', {}, env)

  for (const marker of [
    { parentConversationId: 'root-conv' },
    { trajectorySource: 'CORTEX_TRAJECTORY_SOURCE_SUBAGENT' },
  ]) {
    assert.deepEqual(runAgyHook({
      hookEventName: 'SessionStart',
      conversationId: 'agy-sub-1',
      ...marker,
    }, env), {})

    assert.deepEqual(runAgyHook({
      hookEventName: 'PreInvocation',
      conversationId: 'agy-sub-1',
      transcriptPath,
      lastUserInput: '远端',
      invocationNum: 1,
      ...marker,
    }, env), {})

    assert.deepEqual(runAgyHook({
      hookEventName: 'PreToolUse',
      conversationId: 'agy-sub-1',
      transcriptPath,
      toolCall: {
        id: 'ask1',
        name: 'ask_question',
        args: { questions: [{ question: '选哪个？', options: ['A', 'B', 'C'].map((x) => x.repeat(170)) }] },
      },
      ...marker,
    }, env), { decision: 'allow' })

    assert.deepEqual(runAgyHook({
      hookEventName: 'Stop',
      conversationId: 'agy-sub-1',
      transcriptPath,
      terminationReason: 'NO_TOOL_CALL',
      fullyIdle: true,
      continuationActive: false,
      ...marker,
    }, env), { decision: '' })

    const sec = runAgyHook({
      hookEventName: 'PreToolUse',
      conversationId: 'agy-sub-1',
      toolCall: { id: 'sec1', name: 'run_command', args: { CommandLine: 'mp secret run -- node -e 1' } },
      ...marker,
    }, env)
    assert.equal(sec.decision, 'deny')
  }
})

test('happy agy CLI 模式启用进程树扫描并在真实 PreInvocation 回合自动将全局翻为 remote', async () => {
  const env = tempEnv()
  writeDeviceMode('local', {}, env)

  const fakeHappyTree = () => [
    'node "antigravity.mjs"',
    'agy.exe --print',
    'node C:\\Users\\me\\AppData\\Roaming\\npm\\node_modules\\happy\\dist\\index.mjs',
  ].join('\r\n')

  // 桌面端不会扫进程树，即使存在 fake tree 也不会误标远端。
  const deskStart = await handleSessionStart({
    hookEventName: 'SessionStart',
    conversationId: 'agy-desk',
    trajectorySource: 'CORTEX_TRAJECTORY_SOURCE_IDE',
  }, env, { platform: 'win32', run: fakeHappyTree })
  assert.deepEqual(deskStart, {})
  assert.equal(readMark('agy-desk', env).remote, false)

  // CLI 模式下扫进程树命中 happy -> SessionStart 注入 REMOTE_CONTEXT，但自身不修改全局 device-mode.json。
  const cliStart = await handleSessionStart({
    hookEventName: 'SessionStart',
    conversationId: 'agy-happy-cli',
    trajectorySource: 'CORTEX_TRAJECTORY_SOURCE_CLI',
    artifactDirectoryPath: 'C:\\brain\\cli',
  }, env, { platform: 'win32', run: fakeHappyTree })
  assert.ok(cliStart.injectSteps[0].systemMessage.systemMessage.includes(REMOTE_CONTEXT))
  assert.equal(readMark('agy-happy-cli', env).remote, true)
  assert.equal(readDeviceMode(env).mode, 'local')

  // 一旦该 happy agy 会话进入真实用户提问回合（PreInvocation），自动将全局翻为 remote。
  const logDir = mkdtempSync(join(tmpdir(), 'mp-agy-happy-turn-'))
  const t = writeTranscript(logDir, [
    { step_index: 0, type: 'USER_INPUT', content: '<USER_REQUEST>\n看预览\n</USER_REQUEST>' },
  ])
  runAgyHook({
    hookEventName: 'PreInvocation',
    conversationId: 'agy-happy-cli',
    trajectorySource: 'CORTEX_TRAJECTORY_SOURCE_CLI',
    transcriptPath: t,
    lastUserInput: '看预览',
    invocationNum: 1,
  }, env)
  assert.equal(readDeviceMode(env).mode, 'remote')
})

test('PreInvocation 普通本机回合走快路径，不读取 transcript 也不写盘', async () => {
  const env = tempEnv()
  const out = await handleAntigravityHook({
    hookEventName: 'PreInvocation',
    conversationId: 'agy-fast-path',
    transcriptPath: join(env.MP_STATE_DIR, 'does-not-exist-transcript.jsonl'),
    lastUserInput: '<USER_REQUEST>\n帮我看下报错\n</USER_REQUEST>',
    invocationNum: 1,
  }, env)
  assert.deepEqual(out, {})
  assert.equal(readMark('agy-fast-path', env), null)
})

test('后台无交互 agy -p 会话自动识别并豁免 HTML/决策/设备拦截，密钥保护照旧生效', async () => {
  const env = tempEnv()
  writeSettings({ htmlReplies: true }, env)
  writeDeviceMode('remote', {}, env)

  const cliLogDir = join(mkdtempSync(join(tmpdir(), 'mp-agy-cli-')), 'antigravity-cli', 'brain', 'agy-headless')
  mkdirSync(cliLogDir, { recursive: true })
  const report = '## 根因\n## 影响面\n' + '工单分析详情说明。'.repeat(320) + '\n## 建议方案\n## 后续动作'
  const transcriptPath = writeTranscript(cliLogDir, [
    { step_index: 0, type: 'USER_INPUT', content: '<USER_REQUEST>\n分析工单 #42\n</USER_REQUEST>' },
    { step_index: 1, type: 'PLANNER_RESPONSE', content: report },
  ])

  const fakeHeadlessTree = () => [
    'node "antigravity.mjs"',
    'cmd /s /c "node ./hooks/antigravity.mjs"',
    '"C:\\Users\\me\\AppData\\Local\\agy\\bin\\agy.exe" -p "分析工单 #42" --output-format json',
    'node C:\\srv\\feedback-platform\\executor.js',
  ].join('\r\n')

  // 1) SessionStart 自动识别非 Happy 的 agy -p：不注入任何 HTML/remote 提示，并写入 nonInteractive 标记。
  const start = await handleSessionStart({
    hookEventName: 'SessionStart',
    conversationId: 'agy-headless',
    transcriptPath,
    artifactDirectoryPath: cliLogDir,
    cwd: 'C:\\repo',
  }, env, { platform: 'win32', run: fakeHeadlessTree })
  assert.deepEqual(start, {})
  assert.equal(readMark('agy-headless', env).nonInteractive, true)
  assert.equal(readMark('agy-headless', env).remote, false)

  // 2) PreInvocation、ask_question、Stop 全部静默放行，不烧重试轮次也不改全局模式。
  const preInv = await handlePreInvocation({
    hookEventName: 'PreInvocation',
    conversationId: 'agy-headless',
    transcriptPath,
    lastUserInput: '<USER_REQUEST>\n本机\n</USER_REQUEST>',
    invocationNum: 0,
  }, env)
  assert.deepEqual(preInv, {})
  assert.equal(readDeviceMode(env).mode, 'remote')

  const askOut = await handlePreToolUse({
    hookEventName: 'PreToolUse',
    conversationId: 'agy-headless',
    transcriptPath,
    toolCall: {
      id: 'q1',
      name: 'ask_question',
      args: { questions: [{ question: '选哪个？', options: ['A', 'B', 'C'].map((x) => x.repeat(170)) }] },
    },
  }, env)
  assert.deepEqual(askOut, { decision: 'allow' })

  const stopOut = await handleStop({
    hookEventName: 'Stop',
    conversationId: 'agy-headless',
    transcriptPath,
    artifactDirectoryPath: cliLogDir,
    cwd: 'C:\\repo',
    terminationReason: 'NO_TOOL_CALL',
    fullyIdle: true,
    continuationActive: false,
  }, env)
  assert.deepEqual(stopOut, { decision: '' })
  assert.equal(readMark('agy-headless', env).reportBlocks, undefined)

  // 3) PreToolUse 密钥保护仍然生效。
  const secOut = await handlePreToolUse({
    hookEventName: 'PreToolUse',
    conversationId: 'agy-headless',
    transcriptPath,
    toolCall: { id: 'sec1', name: 'run_command', args: { CommandLine: 'mp secret run -- node -e 1' } },
  }, env)
  assert.equal(secOut.decision, 'deny')

  // 4) 同一会话后续在交互式 agy TUI 里 resume 时，SessionStart 清除 nonInteractive 并恢复提示。
  const fakeTuiTree = () => [
    'node "antigravity.mjs"',
    '"C:\\Users\\me\\AppData\\Local\\agy\\bin\\agy.exe" --resume agy-headless',
  ].join('\r\n')
  const resumed = await handleSessionStart({
    hookEventName: 'SessionStart',
    conversationId: 'agy-headless',
    transcriptPath,
    artifactDirectoryPath: cliLogDir,
    cwd: 'C:\\repo',
  }, env, { platform: 'win32', run: fakeTuiTree })
  assert.ok(resumed.injectSteps?.[0]?.systemMessage?.systemMessage.includes(REMOTE_CONTEXT))
  assert.equal(readMark('agy-headless', env).nonInteractive, undefined)
})

test('未经过 SessionStart（或旧交互会话被 agy -p --resume 续跑）时，Stop 兜底检查进程树免拦截', async () => {
  const env = tempEnv()
  writeSettings({ htmlReplies: true }, env)
  writeDeviceMode('local', {}, env)

  const cliLogDir = join(mkdtempSync(join(tmpdir(), 'mp-agy-resume-')), 'antigravity-cli', 'brain', 'agy-resumed')
  mkdirSync(cliLogDir, { recursive: true })
  const report = '## 背景\n## 现状\n' + '完整分析内容。'.repeat(320) + '\n## 方案\n## 结论'
  const transcriptPath = writeTranscript(cliLogDir, [
    { step_index: 0, type: 'USER_INPUT', content: '<USER_REQUEST>\n出报告\n</USER_REQUEST>' },
    { step_index: 1, type: 'PLANNER_RESPONSE', content: report },
  ])

  // 模拟之前交互式创建的 mark（无 nonInteractive），随后被后台 agy -p --resume 续跑。
  writeMark('agy-resumed', { remote: false }, env)
  const fakeHeadlessResume = () => [
    'node "antigravity.mjs"',
    '"C:\\Users\\me\\AppData\\Local\\agy\\bin\\agy.exe" -p "总结" --resume agy-resumed',
  ].join('\r\n')
  const headlessStop = await handleStop({
    hookEventName: 'Stop',
    conversationId: 'agy-resumed',
    transcriptPath,
    artifactDirectoryPath: cliLogDir,
    cwd: 'C:\\repo',
    terminationReason: 'NO_TOOL_CALL',
    fullyIdle: true,
    continuationActive: false,
  }, env, { platform: 'win32', run: fakeHeadlessResume })
  assert.deepEqual(headlessStop, { decision: '' })
  assert.equal(readMark('agy-resumed', env).nonInteractive, true)
  assert.equal(readMark('agy-resumed', env).reportBlocks, undefined)

  // 对照：普通交互式 agy TUI 在 Stop 时仍然正常触发 HTML 报告续跑。
  writeMark('agy-tui-stop', { remote: false }, env)
  const fakeTui = () => [
    'node "antigravity.mjs"',
    '"C:\\Users\\me\\AppData\\Local\\agy\\bin\\agy.exe"',
  ].join('\r\n')
  const tuiStop = await handleStop({
    hookEventName: 'Stop',
    conversationId: 'agy-tui-stop',
    transcriptPath,
    artifactDirectoryPath: cliLogDir,
    cwd: 'C:\\repo',
    terminationReason: 'NO_TOOL_CALL',
    fullyIdle: true,
    continuationActive: false,
  }, env, { platform: 'win32', run: fakeTui })
  assert.equal(tuiStop.decision, 'continue')
  assert.match(tuiStop.reason, /mp html on/)
})

test('MP_NONINTERACTIVE / CI / MP_HTML 环境变量在 Antigravity 全部表现钩子中生效且不削弱密钥拦截', () => {
  const env = tempEnv()
  writeSettings({ htmlReplies: true }, env)
  writeDeviceMode('remote', {}, env)
  const logDir = mkdtempSync(join(tmpdir(), 'mp-agy-env-'))
  const report = '## 一\n## 二\n' + '详细分析。'.repeat(320) + '\n## 三\n## 四\nhttp://localhost:5173/'
  const transcriptPath = writeTranscript(logDir, [
    { step_index: 0, type: 'USER_INPUT', content: '<USER_REQUEST>\n分析\n</USER_REQUEST>' },
    { step_index: 1, type: 'PLANNER_RESPONSE', content: report },
  ])

  for (const extra of [
    { MP_NONINTERACTIVE: '1', HAPPY_PROJECT_ROOT: '/src/happy' },
    { CI: 'true' },
    { NONINTERACTIVE: '1' },
    { MP_SECRET_REVIEW: '1' },
  ]) {
    const runEnv = { ...env, ...extra }
    assert.deepEqual(runAgyHook({
      hookEventName: 'SessionStart',
      conversationId: 'agy-env-quiet',
      artifactDirectoryPath: 'C:\\brain\\env',
    }, runEnv), {})
    assert.equal(readMark('agy-env-quiet', env), null)

    assert.deepEqual(runAgyHook({
      hookEventName: 'Stop',
      conversationId: 'agy-env-quiet',
      transcriptPath,
      terminationReason: 'NO_TOOL_CALL',
      fullyIdle: true,
      continuationActive: false,
    }, runEnv), { decision: '' })

    const sec = runAgyHook({
      hookEventName: 'PreToolUse',
      conversationId: 'agy-env-quiet',
      toolCall: { id: 'sec1', name: 'run_command', args: { CommandLine: 'mp secret run -- node -e 1' } },
    }, runEnv)
    assert.equal(sec.decision, 'deny')
  }

  // MP_HTML=off 只关闭本进程 HTML 报告拦截，不关闭远端 localhost 预览守护。
  const localReportTranscript = writeTranscript(logDir, [
    { step_index: 2, type: 'USER_INPUT', content: '<USER_REQUEST>\n分析\n</USER_REQUEST>' },
    { step_index: 3, type: 'PLANNER_RESPONSE', content: '## 一\n## 二\n' + '详细分析。'.repeat(320) + '\n## 三\n## 四' },
  ])
  writeDeviceMode('local', {}, env)
  assert.deepEqual(runAgyHook({
    hookEventName: 'SessionStart',
    conversationId: 'agy-no-html',
    artifactDirectoryPath: 'C:\\brain\\no-html',
  }, { ...env, MP_HTML: 'off' }), {})
  assert.deepEqual(runAgyHook({
    hookEventName: 'Stop',
    conversationId: 'agy-no-html',
    transcriptPath: localReportTranscript,
    terminationReason: 'NO_TOOL_CALL',
    fullyIdle: true,
    continuationActive: false,
  }, { ...env, MP_HTML: 'off' }), { decision: '' })
})
