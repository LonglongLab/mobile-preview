import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import {
  chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { fileURLToPath } from 'node:url'

// AI 自动审批走真入口：真钥匙串、真 `mp` CLI 拉起的独立 daemon、真的按名字
// 在 PATH 上找到的审查方——只是这个「codex」是测试放在 PATH 最前面的替身，
// 它读 stdin 里的提示词、记下被调用了几次，回答 allow。
// 钥匙串不可用的机器上跳过。

const dir = mkdtempSync(join(tmpdir(), 'mp-auto-cli-'))
process.env.MP_STATE_DIR = join(dir, 'state')

const state = await import('../src/state.js')
const { mintSecretId, runSecretDaemon } = await import('../src/secret-daemon.js')
const { BROWSER_ENCRYPT_JS } = await import('../src/secret-crypto.js')
const { platformKeystore } = await import('../src/keystore.js')
const { createVault, normalizeRoot } = await import('../src/secret-vault.js')

const keystore = platformKeystore()
const available = await keystore.available()

const BIN = fileURLToPath(new URL('../src/bin.js', import.meta.url))
const mpEncrypt = new Function(`${BROWSER_ENCRYPT_JS}; return mpEncrypt`)()
const NODE = process.execPath
const SECRET = 'LTAI5t9f3c1e0b2a-secret'
const SCENE = '本项目测试构建可以上传到测试桶'
const BASE_USE = `"${NODE}" -e "process.stdout.write('base')"`
const UPLOAD_ARGV = [NODE, '-e', "process.stdout.write('upload '+process.env.OSS_KEY.length)"]
const UPLOAD_USE = `"${NODE}" -e "process.stdout.write('upload '+process.env.OSS_KEY.length)"`

// The stand-in reviewer, installed under the name the daemon looks for.
const binDir = join(dir, 'bin')
mkdirSync(binDir)
const calls = join(dir, 'calls.log')
const readyToAnswer = join(dir, 'review-ready')
writeFileSync(join(binDir, 'fake-codex.mjs'), `
import { appendFileSync, existsSync } from 'node:fs'
import { setTimeout } from 'node:timers/promises'
let s = ''
process.stdin.setEncoding('utf8').on('data', (d) => { s += d }).on('end', async () => {
  appendFileSync(${JSON.stringify(calls)}, JSON.stringify({ argv: process.argv.slice(2), sawScene: s.includes(${JSON.stringify(SCENE)}), sawSecret: s.includes(${JSON.stringify(SECRET)}) }) + '\\n')
  const deadline = Date.now() + 15_000
  while (!existsSync(${JSON.stringify(readyToAnswer)}) && Date.now() < deadline) await setTimeout(20)
  const verdict = JSON.stringify({ decision: 'allow', reason: '上传测试桶，在场景内' })
  const events = [{ type: 'thread.started' }, { type: 'turn.started' },
    { type: 'item.completed', item: { type: 'agent_message', text: verdict } }, { type: 'turn.completed' }]
  process.stdout.write(events.map((e) => JSON.stringify(e)).join('\\n') + '\\n')
})
`)
if (process.platform === 'win32') {
  writeFileSync(join(binDir, 'codex.cmd'), `@"${NODE}" "%~dp0fake-codex.mjs" %*\r\n`)
} else {
  writeFileSync(join(binDir, 'codex'), `#!/bin/sh\nexec "${NODE}" "$(dirname "$0")/fake-codex.mjs" "$@"\n`)
  chmodSync(join(binDir, 'codex'), 0o755)
}

function mp(args, { cwd, timeoutMs = 60_000, onStderr } = {}) {
  return new Promise((resolve) => {
    const pathKey = Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH') || 'PATH'
    const child = spawn(NODE, [BIN, ...args], {
      cwd,
      env: {
        ...process.env, MP_STATE_DIR: process.env.MP_STATE_DIR, MP_SECRET_REVIEWER: 'codex', [pathKey]: `${binDir}${delimiter}${process.env[pathKey]}`,
      },
      windowsHide: true,
    })
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8').on('data', (d) => { stdout += d })
    child.stderr.setEncoding('utf8').on('data', (d) => {
      stderr += d
      onStderr?.(stderr)
    })
    const timer = setTimeout(() => child.kill(), timeoutMs)
    child.on('close', (status) => {
      clearTimeout(timer)
      resolve({ status, stdout, stderr })
    })
  })
}

const callCount = () => (existsSync(calls) ? readFileSync(calls, 'utf8').trim().split('\n').length : 0)

test('真入口：手机上开了 AI 自动审批 → `mp secret ask` 带新命令直接 filled、不发链接；再 ask 复用裁决；forget --auto 关掉', { skip: !available && 'no usable system keystore here' }, async () => {
  const project = join(dir, 'proj')
  mkdirSync(project, { recursive: true })
  const projectRoot = normalizeRoot(project)

  // 1. 手机填一次：保存（直接用）并打开 AI 自动审批
  const id0 = mintSecretId()
  const d0 = await runSecretDaemon({
    id: id0,
    purpose: '上传测试构建',
    fields: [{ name: 'OSS_KEY', kind: 'secret' }],
    uses: [BASE_USE],
    projectRoot,
    vault: createVault({ keystore }),
    closeDelayMs: 10,
    ipcPath: process.platform === 'win32' ? `\\\\.\\pipe\\mp-acli-${process.pid}` : join(dir, 'd0.sock'),
    startTunnelFn: async () => ({ url: 'https://fake.trycloudflare.com', pid: 999_990 }),
    exitFn: () => {},
  })
  try {
    const s = state.readSecret(id0)
    const base = `http://127.0.0.1:${d0.formPort()}`
    const ex = await fetch(`${base}/?__mp_token=${s.sessionToken}`, { redirect: 'manual' })
    const cookie = ex.headers.get('set-cookie').split(';')[0]
    const html = await (await fetch(`${base}/`, { headers: { Cookie: cookie } })).text()
    const page = JSON.parse(/var MP=(\{.*?\});/.exec(html)[1])
    const enc = await mpEncrypt(page.serverKey, { OSS_KEY: SECRET })
    const res = await fetch(`${base}/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        ...enc, uses: [BASE_USE], files: [], save: { level: 'auto', days: 90 }, remember: 7, auto: { on: true, scene: SCENE },
      }),
    })
    assert.equal(res.status, 200, await res.text())
  } finally {
    d0.dispose()
  }

  // 2. 真 CLI 要一条新命令：审查方放行，直接 filled，没有链接
  const request = ['secret', 'ask', '--purpose', '上传测试构建', '--field', 'OSS_KEY']
  const options = {
    cwd: project, timeoutMs: 120_000,
    onStderr: (s) => {
      if (s.includes('the same request is already in progress')) writeFileSync(readyToAnswer, '')
    },
  }
  const [ask, shared] = await Promise.all([
    mp([...request, '--use', UPLOAD_USE], options),
    mp([...request, '--use', UPLOAD_USE.replace(' -e ', '  -e ')], options),
  ])
  assert.equal(ask.status, 0, ask.stderr)
  assert.match(ask.stdout, /used saved values — no phone needed/)
  assert.match(ask.stdout, /approved by the AI reviewer \(AI verdict v-[0-9a-f]+\): .*上传测试桶，在场景内/)
  assert.ok(!ask.stdout.includes('trycloudflare'), '不发链接')
  assert.equal(callCount(), 1)
  const call = JSON.parse(readFileSync(calls, 'utf8').trim())
  assert.equal(call.sawScene, true, '审查方拿到了用户写的场景')
  assert.equal(call.sawSecret, false, '审查方的输入里没有值')
  assert.ok(call.argv.includes('--ignore-user-config'))
  assert.ok(call.argv.includes('--json'))
  assert.equal(call.argv.at(-1), '-')
  const id = /id: (s-[0-9a-f]+)/.exec(ask.stdout)[1]
  assert.equal(shared.status, 0, shared.stderr)
  assert.equal(/id: (s-[0-9a-f]+)/.exec(shared.stdout)[1], id, '并发发起相同 argv 复用同一槽位')

  try {
    const run = await mp(['secret', 'run', '--id', id, '--', ...UPLOAD_ARGV], { cwd: project })
    assert.equal(run.status, 0, run.stderr)
    assert.equal(run.stdout, `upload ${SECRET.length}`)
  } finally {
    await mp(['secret', 'forget', '--id', id], { cwd: project })
  }

  // 3. 再要一次：复用裁决，审查方不再被调用
  const again = await mp(['secret', 'ask', '--purpose', '上传测试构建', '--field', 'OSS_KEY', '--use', UPLOAD_USE, '--json'], { cwd: project, timeoutMs: 120_000 })
  assert.equal(again.status, 0, again.stderr)
  const j = JSON.parse(again.stdout)
  assert.equal(j.status, 'filled')
  assert.equal(j.autoApproved[0].by, 'ai-reuse')
  assert.equal(callCount(), 1, '30 分钟内复用，不再调用审查方')
  await mp(['secret', 'forget', '--id', j.id], { cwd: project })

  // 4. saved 列出规则与裁决；forget --auto 关掉
  const saved = await mp(['secret', 'saved'], { cwd: project })
  assert.match(saved.stdout, new RegExp(`AI auto-approval on \\(OSS_KEY\\): "${SCENE}"`))
  assert.match(saved.stdout, /AI verdict v-[0-9a-f]+ reused for (29|30) more min/)
  assert.match(saved.stdout, /expires in 7 days/)
  assert.ok(!saved.stdout.includes(SECRET))
  const off = await mp(['secret', 'forget', '--auto'], { cwd: project })
  assert.equal(off.status, 0, off.stderr)
  assert.match(off.stderr + off.stdout, /AI auto-approval is off/)
  const after = await mp(['secret', 'saved'], { cwd: project })
  assert.doesNotMatch(after.stdout, /AI auto-approval on/)

  await mp(['secret', 'forget', '--saved'], { cwd: project })
})
