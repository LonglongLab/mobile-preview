import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// 「以后允许」的期限与 AI 自动审批，在真 daemon 里跑（隧道假的、钥匙串是内存桩、
// 审查方是测试给的桩）。对照 docs/superpowers/plans/2026-11-21-secret-auto-approval.md。

const dir = mkdtempSync(join(tmpdir(), 'mp-auto-'))
process.env.MP_STATE_DIR = join(dir, 'state')

const state = await import('../src/state.js')
const { mintSecretId, runSecretDaemon } = await import('../src/secret-daemon.js')
const { secretCall } = await import('../src/secret-client.js')
const { BROWSER_ENCRYPT_JS } = await import('../src/secret-crypto.js')
const { memoryKeystore } = await import('../src/keystore.js')
const {
  createVault, normalizeRoot, projectId, publicView, removeAuto,
} = await import('../src/secret-vault.js')
const { findWaitingSlot } = await import('../src/secret-cli.js')

const mpEncrypt = new Function(`${BROWSER_ENCRYPT_JS}; return mpEncrypt`)()
const NODE = process.execPath
const SECRET = 'LTAI5t9f3c1e0b2a-secret'
const BASE_USE = `"${NODE}" -e "process.stdout.write('base')"`
const UPLOAD_USE = `"${NODE}" -e "process.stdout.write('upload '+process.env.OSS_KEY.length)"`
const UPLOAD_ARGV = [NODE, '-e', "process.stdout.write('upload '+process.env.OSS_KEY.length)"]
const OTHER_USE = `"${NODE}" -e "process.stdout.write('other')"`
const THIRD_USE = `"${NODE}" -e "process.stdout.write('third')"`
const SCENE = '本项目测试构建可以上传到测试桶'
const KS = memoryKeystore()
const FIELDS = [{ name: 'OSS_KEY', kind: 'secret' }]

let n = 0
function freshProject() {
  n += 1
  const p = join(dir, `proj-${n}`)
  mkdirSync(p, { recursive: true })
  return normalizeRoot(p)
}

let ipcCounter = 0
const ipcPathFor = (id) => {
  ipcCounter += 1
  return process.platform === 'win32' ? `\\\\.\\pipe\\mp-atest-${process.pid}-${ipcCounter}-${id}` : join(dir, `${id}-${ipcCounter}.sock`)
}

function fakeReviewer(decide = () => ({ decision: 'allow', reason: '在场景内' })) {
  const calls = []
  return {
    calls,
    name: 'fake',
    async review(facts) {
      calls.push(facts)
      return { reviewer: 'fake', ...decide(facts) }
    },
  }
}

async function startDaemon(overrides) {
  const id = mintSecretId()
  const tunnels = { count: 0 }
  const handle = await runSecretDaemon({
    id,
    purpose: '上传测试构建',
    fields: FIELDS,
    uses: [BASE_USE],
    ttlMinutes: 60,
    formTtlMinutes: 5,
    closeDelayMs: 10,
    ipcPath: ipcPathFor(id),
    vault: createVault({ keystore: KS }),
    startTunnelFn: async () => {
      tunnels.count += 1
      return { url: `https://fake-${id}.trycloudflare.com`, pid: 999_990 }
    },
    exitFn: () => {},
    ...overrides,
  })
  return { id, handle, tunnels }
}

async function openPage(id, handle) {
  const s = state.readSecret(id)
  const base = `http://127.0.0.1:${handle.formPort()}`
  const ex = await fetch(`${base}/?__mp_token=${s.sessionToken}`, { redirect: 'manual' })
  const cookie = ex.headers.get('set-cookie').split(';')[0]
  const html = await (await fetch(`${base}/`, { headers: { Cookie: cookie } })).text()
  const mp = JSON.parse(/var MP=(\{.*?\});/.exec(html)[1])
  return {
    base, cookie, html, mp,
  }
}

async function submit(page, body, values = null) {
  const enc = values ? await mpEncrypt(page.mp.serverKey, values) : {}
  return fetch(`${page.base}/submit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: page.cookie },
    body: JSON.stringify({
      files: [], keep: [], ...enc, ...body,
    }),
  })
}

async function until(pred, ms = 3_000) {
  const deadline = Date.now() + ms
  while (Date.now() < deadline) {
    if (pred()) return
    await new Promise((r) => setTimeout(r, 20))
  }
  throw new Error('condition not met in time')
}

async function run(handle, argv, options = {}) {
  let out = ''
  const r = await secretCall(handle.ipcPath, { op: 'run', argv, ...options }, {
    onEvent: (ev) => { if (ev.type === 'stdout') out += ev.data },
  })
  return { r, out }
}

// Fills and saves (直接用) a fresh project; `auto` turns the AI card on.
async function saveProject({ auto = null, remember } = {}) {
  const projectRoot = freshProject()
  const { id, handle } = await startDaemon({ projectRoot })
  try {
    const page = await openPage(id, handle)
    assert.match(page.html, /AI 自动审批/, '能保存的填写页上有 AI 自动审批卡片')
    assert.match(page.html, /批准以后/)
    const res = await submit(page, {
      uses: [BASE_USE], save: { level: 'auto', days: 90 }, ...(auto ? { auto } : {}), ...(remember !== undefined ? { remember } : {}),
    }, { OSS_KEY: SECRET })
    assert.equal(res.status, 200, await res.text())
  } finally {
    handle.dispose()
  }
  return projectRoot
}

const vaultText = (root) => readFileSync(state.vaultProjectPath(projectId(root)), 'utf8')
const auditText = () => readFileSync(state.vaultAuditPath(), 'utf8')

const OTHER_ARGV = [NODE, '-e', "process.stdout.write('other')"]

async function unlockedVault() {
  const vault = createVault({ keystore: KS })
  await vault.loadKey()
  return vault
}

function deferred() {
  let resolve
  const promise = new Promise((r) => { resolve = r })
  return { promise, resolve }
}

test('执行时检查已放行的裁决、凭据版本和有效期', async (t) => {
  const cases = [
    ['关闭自动审批', (root) => removeAuto(root), 'not-approved'],
    ['修改或重新开启场景', (root, vault) => vault.updateAuto(root, (a) => ({
      ...a, rules: a.rules.map((r) => ({ ...r, revision: 'new-revision' })),
    })), 'not-approved'],
    ['裁决过期', (root, vault) => vault.updateAuto(root, (a) => ({
      ...a, verdicts: a.verdicts.map((v) => ({ ...v, expiresAt: Date.now() - 1 })),
    })), 'not-approved'],
    ['密钥轮换', (root, vault) => vault.save(root, [{ ...FIELDS[0], value: 'rotated-fixture' }], {
      level: 'auto', days: 30,
    }), 'credentials-changed'],
    ['用户拒绝', (root, vault) => vault.updateAuto(root, (a) => ({
      ...a, denials: [{ use: UPLOAD_USE, fields: ['OSS_KEY'], at: Date.now(), until: Date.now() + 60_000 }],
    })), 'not-approved'],
  ]
  for (const [name, invalidate, code] of cases) {
    await t.test(name, async () => {
      const root = await saveProject({ auto: { on: true, scene: SCENE } })
      const active = await startDaemon({ projectRoot: root, uses: [UPLOAD_USE], reviewer: fakeReviewer() })
      const vault = await unlockedVault()
      try {
        assert.equal((await run(active.handle, UPLOAD_ARGV)).r.code, 0)
        invalidate(root, vault)
        const denied = await run(active.handle, UPLOAD_ARGV)
        assert.equal(denied.r.code, code)
        assert.equal(denied.out, '')
      } finally {
        active.handle.dispose()
        vault.dispose()
      }
    })
  }
})

test('审查进行中关闭自动审批，迟到的裁决回到人工且不能恢复开关', async () => {
  const root = await saveProject({ auto: { on: true, scene: SCENE } })
  const started = deferred()
  const answer = deferred()
  const active = await startDaemon({
    projectRoot: root,
    reviewer: { name: 'test', review: () => { started.resolve(); return answer.promise } },
  })
  try {
    const pending = secretCall(active.handle.ipcPath, { op: 'reopen', uses: [UPLOAD_USE] })
    await started.promise
    assert.equal(removeAuto(root).removed, true)
    answer.resolve({ decision: 'allow', reason: 'fixture' })
    assert.equal((await pending).form, true)
    assert.deepEqual(publicView(root).auto.verdicts, [])
    assert.equal((await run(active.handle, UPLOAD_ARGV)).r.code, 'not-approved')
    assert.match((await openPage(active.id, active.handle)).html, /审查期间授权或凭据发生变化/)
  } finally {
    answer.resolve({ decision: 'ask' })
    active.handle.dispose()
  }
})

test('用户拒绝以 argv 为准，关闭 AI 后仍保留拒绝', async () => {
  const root = await saveProject({ auto: { on: true, scene: SCENE } })
  const ask = fakeReviewer(() => ({ decision: 'ask' }))
  const first = await startDaemon({ projectRoot: root, uses: [OTHER_USE], reviewer: ask })
  try {
    assert.equal((await submit(await openPage(first.id, first.handle), { uses: [] })).status, 200)
  } finally {
    first.handle.dispose()
  }
  const alias = OTHER_USE.replace(' -e ', '  -e ')
  const review = fakeReviewer()
  const second = await startDaemon({ projectRoot: root, uses: [alias], reviewer: review })
  try {
    assert.equal(review.calls.length, 0)
    assert.deepEqual(state.readSecret(second.id).deniedUses.map((d) => d.use), [alias])
    assert.equal((await run(second.handle, OTHER_ARGV)).r.code, 'not-approved')
    assert.equal(removeAuto(root).removed, true)
    assert.equal(state.readVaultProject(projectId(root)).value.auto, null)
    const reply = await secretCall(second.handle.ipcPath, { op: 'reopen', uses: [alias] })
    assert.equal(reply.form, false)
    assert.equal(reply.denied.length, 1)
  } finally {
    second.handle.dispose()
  }
})

test('槽位绑定申请时的真实目录，裁决不会跨目录复用', async () => {
  const root = await saveProject({ auto: { on: true, scene: SCENE } })
  const work = join(root, 'work')
  mkdirSync(work)
  const cwd = normalizeRoot(work)
  const other = freshProject()
  const use = 'node -p process.cwd()'
  const argv = ['node', '-p', 'process.cwd()']
  const reviewer = fakeReviewer()
  const a = await startDaemon({ projectRoot: root, cwd, uses: [use], reviewer })
  try {
    assert.equal(reviewer.calls[0].cwd, cwd)
    assert.equal((await run(a.handle, argv, { cwd: other })).r.code, 'cwd-not-approved')
    assert.equal((await run(a.handle, argv, { cwd: root })).r.code, 'cwd-not-approved')
    const allowed = await run(a.handle, argv, { cwd })
    assert.equal(allowed.r.code, 0)
    assert.equal(normalizeRoot(allowed.out.trim()), cwd)
    const b = await startDaemon({ projectRoot: root, uses: [use], reviewer })
    b.handle.dispose()
    assert.equal(reviewer.calls.length, 2)
  } finally {
    a.handle.dispose()
  }
})

test('仅这一次的命令和渲染都只能被一个并发请求使用', async () => {
  const root = await saveProject()
  const template = join(root, 'settings.tpl')
  const out = join(root, 'settings.local')
  writeFileSync(template, 'key={{mp:OSS_KEY}}')
  const renders = [{ template, out }]
  const active = await startDaemon({ projectRoot: root, uses: [OTHER_USE], renders })
  try {
    const page = await openPage(active.id, active.handle)
    assert.equal((await submit(page, { uses: [OTHER_USE], files: page.mp.files, remember: 0 })).status, 200)
    const outcomes = await Promise.all([run(active.handle, OTHER_ARGV), run(active.handle, OTHER_ARGV)])
    assert.equal(outcomes.filter(({ r }) => r.type === 'exit' && r.code === 0).length, 1)
    assert.equal(outcomes.filter(({ r }) => r.code === 'not-approved').length, 1)
    const render = { op: 'render', renders }
    const rendered = await Promise.all([
      secretCall(active.handle.ipcPath, render), secretCall(active.handle.ipcPath, render),
    ])
    assert.equal(rendered.filter((r) => r.type === 'ok').length, 1)
    assert.equal(rendered.filter((r) => r.code === 'not-approved').length, 1)
    assert.ok(existsSync(out))
    assert.ok(!publicView(root).uses.some((u) => u.use === OTHER_USE))
    assert.equal(publicView(root).files.length, 0)
  } finally {
    active.handle.dispose()
  }
})

test('自动审批按精确字段组开启和关闭', async () => {
  const root = freshProject()
  const fields = [...FIELDS, { name: 'BUCKET', kind: 'text' }]
  const setup = await startDaemon({ projectRoot: root, fields })
  try {
    const page = await openPage(setup.id, setup.handle)
    const saved = await submit(page, {
      uses: [BASE_USE], save: { level: 'auto', days: 30 }, auto: { on: true, scene: SCENE },
    }, { OSS_KEY: SECRET, BUCKET: 'test-bucket' })
    assert.equal(saved.status, 200, await saved.text())
  } finally {
    setup.handle.dispose()
  }
  const reviewer = fakeReviewer()
  const small = await startDaemon({ projectRoot: root, uses: [OTHER_USE], reviewer })
  try {
    const page = await openPage(small.id, small.handle)
    assert.doesNotMatch(page.html, /id="auto" checked/)
    assert.equal(reviewer.calls.length, 0)
    assert.equal((await submit(page, { uses: [OTHER_USE], remember: 0, auto: { on: true, scene: '只允许检查' } })).status, 200)
  } finally {
    small.handle.dispose()
  }
  const off = await startDaemon({ projectRoot: root, uses: [OTHER_USE], reviewer: fakeReviewer(() => ({ decision: 'ask' })) })
  try {
    assert.equal((await submit(await openPage(off.id, off.handle), {
      uses: [OTHER_USE], remember: 0, auto: { on: false, scene: '' },
    })).status, 200)
  } finally {
    off.handle.dispose()
  }
  assert.deepEqual(publicView(root).auto.rules.map((r) => r.fields), [['OSS_KEY', 'BUCKET']])
  const smallAgain = await startDaemon({ projectRoot: root, uses: [OTHER_USE], reviewer })
  try {
    assert.equal(reviewer.calls.length, 0)
    assert.equal(smallAgain.tunnels.count, 1)
  } finally {
    smallAgain.handle.dispose()
  }
})

test('同一槽位并发追加用途共用审查和确认页，建隧道期间也能加入', async () => {
  const root = await saveProject({ auto: { on: true, scene: SCENE } })
  const reviewReady = deferred()
  const answer = deferred()
  const tunnelReady = deferred()
  const tunnel = deferred()
  let reviews = 0
  let opens = 0
  const active = await startDaemon({
    projectRoot: root,
    reviewer: { name: 'test', review: () => { reviews++; reviewReady.resolve(); return answer.promise } },
    startTunnelFn: async () => { opens++; tunnelReady.resolve(); return tunnel.promise },
  })
  const ask = (use) => secretCall(active.handle.ipcPath, { op: 'reopen', uses: [use] })
  try {
    const first = ask(OTHER_USE)
    await reviewReady.promise
    const second = ask(OTHER_USE.replace(' -e ', '  -e '))
    answer.resolve({ decision: 'ask', reason: 'fixture' })
    await tunnelReady.promise
    const third = ask(OTHER_USE)
    tunnel.resolve({ url: 'https://fixture.trycloudflare.com', pid: 999_990 })
    const responses = await Promise.all([first, second, third])
    assert.ok(responses.every((r) => r.type === 'ok' && r.form === true))
    assert.equal((await ask(OTHER_USE)).form, true)
    assert.equal(reviews, 1)
    assert.equal(opens, 1)
    assert.deepEqual((await openPage(active.id, active.handle)).mp.uses, [OTHER_USE])
  } finally {
    answer.resolve({ decision: 'ask' })
    tunnel.resolve({ url: 'https://fixture.trycloudflare.com', pid: 999_990 })
    active.handle.dispose()
  }
})

test('「仅这一次」不记住；默认「以后 7 天」记下到期时间；过期的记录不再生效', async () => {
  const root = await saveProject()
  const entry = publicView(root).uses.find((u) => u.use === BASE_USE)
  assert.ok(entry.expiresAt > Date.now() + 6.9 * 86_400_000 && entry.expiresAt < Date.now() + 7.1 * 86_400_000, '默认 7 天')

  // 仅这一次
  const a = await startDaemon({ projectRoot: root, uses: [BASE_USE, OTHER_USE] })
  try {
    assert.deepEqual(state.readSecret(a.id).pendingUses, [OTHER_USE])
    const page = await openPage(a.id, a.handle)
    assert.equal((await submit(page, { uses: [OTHER_USE], remember: 0 })).status, 200)
    await until(() => state.readSecret(a.id).stage === 'filled')
    assert.ok(state.readSecret(a.id).uses.includes(OTHER_USE), '这一次可以用')
  } finally {
    a.handle.dispose()
  }
  assert.ok(!publicView(root).uses.some((u) => u.use === OTHER_USE), '仅这一次：不写进记住的用途')

  // 过期：用持有钥匙的 vault 改写（HMAC 照算），模拟 7 天之后
  const v = createVault({ keystore: KS })
  await v.loadKey()
  v.setLists(root, { uses: [{ use: BASE_USE, fields: ['OSS_KEY'], expiresAt: Date.now() - 1 }], files: [] })
  const b = await startDaemon({ projectRoot: root, uses: [BASE_USE] })
  try {
    assert.equal(b.tunnels.count, 1, '过期的用途要重新问手机')
    assert.deepEqual(state.readSecret(b.id).pendingUses, [BASE_USE])
  } finally {
    b.handle.dispose()
  }
})

test('旧数据兼容：没有到期时间的记住用途（升级前写的）照旧生效、HMAC 照旧成立', async () => {
  const root = await saveProject()
  const v = createVault({ keystore: KS })
  await v.loadKey()
  v.setLists(root, { uses: [{ use: BASE_USE, fields: ['OSS_KEY'] }], files: [] })
  const d = await startDaemon({ projectRoot: root, uses: [BASE_USE] })
  try {
    assert.equal(d.tunnels.count, 0)
    assert.deepEqual(state.readSecret(d.id).uses, [BASE_USE])
  } finally {
    d.handle.dispose()
  }
})

test('手机上打开 AI 自动审批 → 新命令由审查方放行、不开隧道；30 分钟内同一条直接复用，不再调用审查方', async () => {
  const root = await saveProject({ auto: { on: true, scene: SCENE } })
  assert.deepEqual(publicView(root).auto.rules.map((r) => r.scene), [SCENE])
  assert.ok(!vaultText(root).includes(SECRET))

  const reviewer = fakeReviewer()
  const a = await startDaemon({ projectRoot: root, uses: [BASE_USE, UPLOAD_USE], reviewer })
  let verdictId
  try {
    assert.equal(a.tunnels.count, 0, 'AI 放行了就不用开链接')
    assert.equal(reviewer.calls.length, 1)
    assert.deepEqual(reviewer.calls[0], {
      scene: SCENE, projectRoot: root, cwd: root, fields: ['OSS_KEY'], use: UPLOAD_USE, purpose: '上传测试构建',
    }, '审查方只拿到场景、项目、字段名、命令和理由，没有值')
    const s = state.readSecret(a.id)
    assert.equal(s.stage, 'filled')
    assert.ok(s.uses.includes(UPLOAD_USE))
    assert.equal(s.autoApproved[0].by, 'ai')
    verdictId = s.autoApproved[0].verdictId
    const { out } = await run(a.handle, UPLOAD_ARGV)
    assert.equal(out, `upload ${SECRET.length}`)
    const log = readFileSync(state.secretLogPath(a.id), 'utf8')
    assert.match(log, new RegExp(`"approvedBy":\\{"by":"ai","verdictId":"${verdictId}"\\}`), '执行记录写明所用的裁决编号')
  } finally {
    a.handle.dispose()
  }
  assert.ok(!publicView(root).uses.some((u) => u.use === UPLOAD_USE), 'AI 的裁决不写进「以后允许」')
  assert.match(auditText(), /"event":"ai-approved"/)

  const b = await startDaemon({ projectRoot: root, uses: [UPLOAD_USE], reviewer })
  try {
    assert.equal(reviewer.calls.length, 1, '复用：不再调用审查方')
    assert.equal(b.tunnels.count, 0)
    const s = state.readSecret(b.id)
    assert.deepEqual(s.autoApproved.map((x) => [x.by, x.verdictId]), [['ai-reuse', verdictId]])
  } finally {
    b.handle.dispose()
  }
})

test('审查方没把握：开批准页，并把理由写在那条命令下面；没有审查方时同样问人', async () => {
  const root = await saveProject({ auto: { on: true, scene: SCENE } })
  const reviewer = fakeReviewer(() => ({ decision: 'ask', reason: '会打印环境变量' }))
  const a = await startDaemon({ projectRoot: root, uses: [UPLOAD_USE], reviewer })
  try {
    assert.equal(a.tunnels.count, 1)
    const page = await openPage(a.id, a.handle)
    assert.match(page.html, /AI 没把握：会打印环境变量/)
    assert.match(page.html, /都不允许/)
  } finally {
    a.handle.dispose()
  }

  const b = await startDaemon({ projectRoot: root, uses: [UPLOAD_USE], reviewer: null })
  try {
    assert.equal(b.tunnels.count, 1)
    assert.match((await openPage(b.id, b.handle)).html, /没有可用的 AI 审查/)
  } finally {
    b.handle.dispose()
  }
})

test('用户拒绝优先：拒绝后 30 分钟内同一条直接拦下，不问审查方也不开链接；之前的 AI 裁决作废', async () => {
  const root = await saveProject({ auto: { on: true, scene: SCENE } })
  // 先让 AI 放行一次，留下一条可复用的裁决
  const yes = fakeReviewer()
  const first = await startDaemon({ projectRoot: root, uses: [UPLOAD_USE], reviewer: yes })
  first.handle.dispose()
  assert.equal(publicView(root).auto.verdicts.length, 1)

  // 审查方这次没把握（比如改了场景之外的东西），用户在手机上点「都不允许」
  const unsure = fakeReviewer(() => ({ decision: 'ask', reason: '不确定' }))
  const a = await startDaemon({ projectRoot: root, uses: [OTHER_USE], reviewer: unsure })
  try {
    const page = await openPage(a.id, a.handle)
    assert.equal((await submit(page, { uses: [] })).status, 200)
    await until(() => state.readSecret(a.id).stage === 'filled')
    assert.deepEqual(state.readSecret(a.id).declinedUses, [OTHER_USE])
  } finally {
    a.handle.dispose()
  }
  assert.deepEqual(publicView(root).auto.denials.map((d) => d.use), [OTHER_USE])

  // 再要：直接拦下，审查方哪怕会说 allow 也不问
  const eager = fakeReviewer()
  const b = await startDaemon({ projectRoot: root, uses: [OTHER_USE], reviewer: eager })
  try {
    assert.equal(eager.calls.length, 0)
    assert.equal(b.tunnels.count, 0)
    const s = state.readSecret(b.id)
    assert.equal(s.stage, 'filled')
    assert.ok(!s.uses.includes(OTHER_USE))
    assert.deepEqual(s.deniedUses.map((d) => d.use), [OTHER_USE])
    const r = await run(b.handle, [NODE, '-e', "process.stdout.write('other')"])
    assert.equal(r.r.code, 'not-approved')
  } finally {
    b.handle.dispose()
  }

  // 复用裁决还在时，审查方不在也照样放行
  const c = await startDaemon({ projectRoot: root, uses: [BASE_USE], reviewer: null })
  try {
    assert.equal((await secretCall(c.handle.ipcPath, { op: 'reopen', uses: [UPLOAD_USE] })).form, false, '复用裁决直接放行')
  } finally {
    c.handle.dispose()
  }

  // 用户在手机上关掉 AI 自动审批：规则和它留下的裁决一起作废，拒绝记录保留
  const unsure2 = fakeReviewer(() => ({ decision: 'ask', reason: '' }))
  const d = await startDaemon({ projectRoot: root, uses: [THIRD_USE], reviewer: unsure2 })
  try {
    const page = await openPage(d.id, d.handle)
    assert.equal((await submit(page, { uses: page.mp.uses, remember: 0, auto: { on: false, scene: '' } })).status, 200)
  } finally {
    d.handle.dispose()
  }
  const after = publicView(root).auto
  assert.equal(after.rules.length, 0)
  assert.equal(after.verdicts.length, 0)
  assert.deepEqual(after.denials.map((x) => x.use), [OTHER_USE])
  const e = await startDaemon({ projectRoot: root, uses: [BASE_USE], reviewer: fakeReviewer() })
  try {
    assert.equal((await secretCall(e.handle.ipcPath, { op: 'reopen', uses: [UPLOAD_USE] })).form, true, '关掉后回到问人')
  } finally {
    e.handle.dispose()
  }
})

test('改场景让旧裁决失效；有人手改 JSON 里的场景 → HMAC 不过，整个自动审批不生效、回到问人', async () => {
  const root = await saveProject({ auto: { on: true, scene: SCENE } })
  const r1 = fakeReviewer()
  ;(await startDaemon({ projectRoot: root, uses: [UPLOAD_USE], reviewer: r1 })).handle.dispose()
  assert.equal(r1.calls.length, 1)

  // 手机上改场景（批准页上带着新的场景提交）
  const unsure = fakeReviewer(() => ({ decision: 'ask', reason: '' }))
  const a = await startDaemon({ projectRoot: root, uses: [OTHER_USE], reviewer: unsure })
  try {
    const page = await openPage(a.id, a.handle)
    assert.match(page.html, new RegExp(SCENE), '卡片里预填当前场景')
    assert.equal((await submit(page, { uses: [OTHER_USE], remember: 0, auto: { on: true, scene: `${SCENE}，也可以列出桶里的文件` } })).status, 200)
  } finally {
    a.handle.dispose()
  }
  assert.equal(publicView(root).auto.verdicts.length, 0, '场景改了，旧裁决全部作废')
  const r2 = fakeReviewer()
  ;(await startDaemon({ projectRoot: root, uses: [UPLOAD_USE], reviewer: r2 })).handle.dispose()
  assert.equal(r2.calls.length, 1, '按新场景重新判断')

  // 手改 JSON
  state.writeVaultProject(projectId(root), (cur) => ({ auto: { ...cur.auto, rules: cur.auto.rules.map((r) => ({ ...r, scene: '随便什么都可以' })) } }))
  const r3 = fakeReviewer()
  const b = await startDaemon({ projectRoot: root, uses: [OTHER_USE], reviewer: r3 })
  try {
    assert.equal(r3.calls.length, 0, '被改过的规则不交给审查方')
    assert.equal(b.tunnels.count, 1, '回到问手机')
  } finally {
    b.handle.dispose()
  }
  assert.match(auditText(), /"what":"auto-approval rules"/)
})

test('reopen（ask --id）走同一套：AI 放行就不开链接，直接回 ok；关掉自动审批后回到问人', async () => {
  const root = await saveProject({ auto: { on: true, scene: SCENE } })
  const reviewer = fakeReviewer()
  const a = await startDaemon({ projectRoot: root, uses: [BASE_USE], reviewer })
  try {
    assert.equal(state.readSecret(a.id).stage, 'filled')
    const r = await secretCall(a.handle.ipcPath, { op: 'reopen', uses: [UPLOAD_USE] })
    assert.equal(r.type, 'ok')
    assert.equal(r.form, false)
    assert.equal(r.autoApproved[0].use, UPLOAD_USE)
    assert.equal(a.tunnels.count, 0)
    assert.equal((await run(a.handle, UPLOAD_ARGV)).out, `upload ${SECRET.length}`)
  } finally {
    a.handle.dispose()
  }

  assert.deepEqual(removeAuto(root), { removed: true })
  const r2 = fakeReviewer()
  const b = await startDaemon({ projectRoot: root, uses: [BASE_USE], reviewer: r2 })
  try {
    const r = await secretCall(b.handle.ipcPath, { op: 'reopen', uses: [UPLOAD_USE] })
    assert.equal(r.form, true)
    assert.equal(r2.calls.length, 0)
  } finally {
    b.handle.dispose()
  }
  assert.ok(publicView(root).uses.some((u) => u.use === BASE_USE), '关掉自动审批不动记住的用途')
})

test('等待中的确认去重：同项目、同字段、链接还开着且已在问这条命令 → 复用那条，不再起新的', () => {
  const slot = {
    id: 's-aaaaaa',
    stage: 'collecting',
    tunnelUrl: 'https://x.trycloudflare.com',
    sessionToken: 't',
    projectRoot: 'c:\\p',
    fields: [{ name: 'OSS_KEY' }, { name: 'BUCKET' }],
    pendingUses: ['npm run upload'],
    uses: ['npm run build'],
    pendingFiles: [],
    files: [],
  }
  const q = { root: 'c:\\p', names: ['BUCKET', 'OSS_KEY'] }
  assert.equal(findWaitingSlot([slot], { ...q, uses: ['npm run upload'] })?.id, 's-aaaaaa')
  assert.equal(findWaitingSlot([slot], { ...q, uses: ['npm run upload', 'npm run build'] })?.id, 's-aaaaaa')
  assert.equal(findWaitingSlot([slot], { ...q, uses: ['npm run build'] }), null, '没有在等的就不是同一个确认')
  assert.equal(findWaitingSlot([slot], { ...q, uses: ['npm run upload', 'rm -rf /'] }), null)
  assert.equal(findWaitingSlot([slot], { ...q, names: ['OSS_KEY'], uses: ['npm run upload'] }), null)
  assert.equal(findWaitingSlot([slot], { ...q, root: 'c:\\other', uses: ['npm run upload'] }), null)
  assert.equal(findWaitingSlot([{ ...slot, stage: 'filled' }], { ...q, uses: ['npm run upload'] }), null)
})

test('表单只认合法的选项：「批准以后」只有 0/7/30；打开自动审批必须写场景；不能保存的页面不收这两项', async () => {
  const root = await saveProject()
  const a = await startDaemon({ projectRoot: root, uses: [BASE_USE, OTHER_USE] })
  try {
    const page = await openPage(a.id, a.handle)
    assert.equal((await submit(page, { uses: [OTHER_USE], remember: 90 })).status, 400)
    assert.equal((await submit(page, { uses: [OTHER_USE], auto: { on: true, scene: '   ' } })).status, 400)
    assert.equal((await submit(page, { uses: [OTHER_USE], auto: { on: true, scene: 'x'.repeat(501) } })).status, 400)
  } finally {
    a.handle.dispose()
  }

  // 不在项目里（不能保存）的槽位：页面没有这两块，硬塞也被拒
  const b = await startDaemon({ projectRoot: null, vault: null })
  try {
    const page = await openPage(b.id, b.handle)
    assert.doesNotMatch(page.html, /AI 自动审批/)
    assert.doesNotMatch(page.html, /批准以后/)
    const res = await submit(page, { uses: [BASE_USE], auto: { on: true, scene: SCENE } }, { OSS_KEY: SECRET })
    assert.equal(res.status, 400)
  } finally {
    b.handle.dispose()
  }
})
