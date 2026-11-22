// The ways a page leaves this machine — `mp html build`, `mp start --serve`,
// `mp interaction ask` — through the real CLI, and the two reference pages
// end to end.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createStaticServer } from '../src/static.js'
import { VIEWPORTS } from '../src/page-browser.js'
import { BLUE, EXAMPLES, FIG, FORM, GOOD, browserMissing, colorAt, dataUri, launch, near, open, page, png, workspace } from './page-helpers.js'

const ws = workspace('delivery')
after(ws.cleanup)
let missing = null
before(async () => { missing = await browserMissing() })

const H1 = '<h1>只有拿不准的才问你</h1>'
const DECISION = page(`${H1}${FIG}${FORM}`)
const canvas = (kit) => page(`${H1}<figure><figcaption>图</figcaption><canvas width="900" height="40"></canvas></figure>${FORM}`, { kit })

async function ask(file, env = {}) {
  const r = await ws.mp(['interaction', 'ask', '--local', '--purpose', 'review', '--html', file, '--json'], { env })
  let out = null
  try { out = JSON.parse(r.stdout) } catch { /* refused */ }
  return { ...r, out }
}
const close = (id) => (id ? ws.mp(['interaction', 'close', '--id', id]) : null)
// The page as the browser receives it from `ask`.
async function served(localUrl) {
  const ex = await fetch(localUrl, { redirect: 'manual' })
  const cookie = ex.headers.get('set-cookie').split(';')[0]
  return (await fetch(new URL('/', localUrl), { headers: { Cookie: cookie } })).text()
}
const width = (tab) => tab.evaluate(() => document.documentElement.scrollWidth)

// ---- `mp start --serve <name>.src.html` never writes beside the source ----

const HAND = '<!doctype html><title>mine</title><p>the user wrote this by hand</p>'
const servedFiles = () => (existsSync(join(ws.state, 'served')) ? readdirSync(join(ws.state, 'served'), { recursive: true }) : [])

test('serve: refused arguments and a source that does not build leave report.html as it was', async () => {
  const d = ws.dir('serve')
  writeFileSync(join(d, 'report.html'), HAND, 'utf8')
  writeFileSync(join(d, 'report.src.html'), GOOD, 'utf8')
  for (const bad of [['--ttl', 'abc'], ['--grace', '-1'], ['--port', '4321'], ['--dev']]) {
    const r = await ws.mp(['start', '--serve', join(d, 'report.src.html'), ...bad])
    assert.notEqual(r.status, 0, bad.join(' '))
    assert.equal(readFileSync(join(d, 'report.html'), 'utf8'), HAND)
    assert.deepEqual(servedFiles(), [])
  }
  writeFileSync(join(d, 'report.src.html'), page('<h1>结论</h1><p>只有字。</p>'), 'utf8')
  const r = await ws.mp(['start', '--serve', join(d, 'report.src.html')])
  assert.notEqual(r.status, 0)
  assert.match(r.stderr, /did not build/)
  assert.equal(readFileSync(join(d, 'report.html'), 'utf8'), HAND)
  assert.deepEqual(servedFiles(), [])
})

test('serve: the built page lives in the preview\'s own directory and leaves with its state', async () => {
  const before = process.env.MP_STATE_DIR
  process.env.MP_STATE_DIR = ws.state
  try {
    const state = await import('../src/state.js')
    const d = state.servedDir(43210)
    mkdirSync(d, { recursive: true })
    writeFileSync(join(d, 'report.html'), GOOD, 'utf8')
    state.write(43210, { targetPort: 43210, serve: join(d, 'report.html') })
    state.clear(43210)
    assert.equal(existsSync(d), false)
  } finally {
    if (before === undefined) delete process.env.MP_STATE_DIR
    else process.env.MP_STATE_DIR = before
  }
})
// ---- each way out is checked as it is delivered ----

test('a decision page that overflows as a file is refused by build and --serve; ask checks its own version', async (t) => {
  if (missing) return t.skip(missing)
  const src = ws.file('deliver', 'p.src.html', canvas(false))
  const b = await ws.mp(['html', 'build', src])
  assert.equal(b.status, 1)
  assert.match(b.stderr, /phone 390×844: the page scrolls sideways/)
  assert.equal(existsSync(join(ws.root, 'deliver', 'p.html')), false)
  const s = await ws.mp(['start', '--serve', src])
  assert.notEqual(s.status, 0)
  assert.match(s.stdout + s.stderr, /scrolls sideways[\s\S]*did not build/)
  // As `ask` serves it, the base stylesheet shrinks the canvas: it fits.
  const a = await ask(ws.file('deliver', 'p.html', canvas(false)))
  try {
    assert.equal(a.status, 0, a.stderr)
    const browser = await launch()
    try { assert.ok(await width((await open(browser, a.out.localUrl)).tab) <= 390) } finally { await browser.close() }
  } finally { await close(a.out?.id) }
})

test('a page build passes fits on disk, through the static server, and through ask', async (t) => {
  if (missing) return t.skip(missing)
  const src = ws.file('fits', 'p.src.html', canvas(true))
  const b = await ws.mp(['html', 'build', src])
  assert.equal(b.status, 0, b.stderr)
  assert.match(b.stdout, /browser: checked at 390×844 and 1280×800/)
  const built = join(ws.root, 'fits', 'p.html')
  const server = createStaticServer({ root: join(ws.root, 'fits'), file: 'p.html' })
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
  const a = await ask(built)
  const browser = await launch()
  try {
    for (const url of [built, `http://127.0.0.1:${server.address().port}/p.html`, a.out.localUrl]) {
      for (const w of [390, 1280]) assert.ok(await width((await open(browser, url, { width: w })).tab) <= w, `${url} at ${w}`)
    }
  } finally { await browser.close(); server.close(); await close(a.out?.id) }
})

test('ask refuses what build refuses, for a .src.html and a built .html alike', async (t) => {
  if (missing) return t.skip(missing)
  const wide = page(`${H1}${FIG}${FORM}<div style="width:940px;height:8px"></div>`)
  assert.equal((await ws.mp(['html', 'build', ws.file('agree', 'w.src.html', wide)])).status, 1)
  for (const name of ['w-ask.src.html', 'w-ask.html']) {
    const r = await ask(ws.file('agree', name, wide))
    assert.notEqual(r.status, 0)
    assert.match(r.stderr, /does not show its answer[\s\S]*scrolls sideways/)
    await close(r.out?.id)
  }
  const svgScript = page(`${H1}${FIG}<svg viewBox="0 0 9 9"><script href="https://cdn.example/a.js"/></svg>${FORM}`)
  const r = await ask(ws.file('agree', 'svg-script.html', svgScript))
  assert.notEqual(r.status, 0)
  assert.match(r.stderr, /found: https:\/\/cdn\.example\/a\.js/)
})

test('ask serves the kit once, keeps its contract rules, honours warn mode and says when it had no Chromium', async (t) => {
  for (const env of [{}, { MP_VISUAL_CHECK: 'warn' }]) {
    const r = await ask(ws.file('rules', 'no-submit.html', GOOD), env)
    assert.notEqual(r.status, 0)
    assert.match(r.stderr, /interaction page contract[\s\S]*data-mp-submit/)
  }
  const none = await ask(ws.file('rules', 'no-chromium.html', DECISION), { PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH: ws.file('rules', 'nope.exe', 'x') })
  try {
    assert.equal(none.status, 0, none.stderr)
    assert.match(none.stderr, /layout check skipped/)
    assert.match(none.stderr, /not checked in a browser/)
  } finally { await close(none.out?.id) }
  if (missing) return t.skip(missing)
  for (const name of ['d.src.html', 'd.html']) {
    const r = await ask(ws.file('rules', name, DECISION))
    try {
      assert.equal(r.status, 0, r.stderr)
      const body = await served(r.out.localUrl)
      assert.equal((body.match(/<script data-mp-kit>/g) || []).length, 1)
    } finally { await close(r.out?.id) }
  }
  const warned = await ask(ws.file('rules', 'wide-warn.html', page(`${H1}${FIG}${FORM}<div style="width:940px;height:8px"></div>`)),
    { MP_VISUAL_CHECK: 'warn' })
  try {
    assert.equal(warned.status, 0, warned.stderr)
    assert.match(warned.stderr, /note: .*scrolls sideways/)
  } finally { await close(warned.out?.id) }
})

test('a file beside the page is refused by build and ask, by its reference', async (t) => {
  if (missing) return t.skip(missing)
  const d = ws.dir('img')
  writeFileSync(join(d, 'chart.png'), 'not read')
  const body = `${H1}<figure><figcaption>图</figcaption><img src="./chart.png" alt=""></figure>`
  writeFileSync(join(d, 'r.src.html'), page(body), 'utf8')
  const b = await ws.mp(['html', 'build', join(d, 'r.src.html')])
  assert.equal(b.status, 1)
  assert.match(b.stderr, /the page loads `chart\.png`, a file beside it/)
  writeFileSync(join(d, 'a.html'), page(body + FORM), 'utf8')
  const a = await ask(join(d, 'a.html'))
  assert.notEqual(a.status, 0)
  assert.match(a.stderr, /chart\.png/)
})
// ---- the reference pages ----
async function buildReference(name, out) {
  const result = await ws.mp(['html', 'build', join(EXAMPLES, name + '.src.html'), '--out', out, '--json'])
  assert.equal(result.status, 0, result.stderr)
  const report = JSON.parse(result.stdout)
  assert.equal(report.browser, 'checked at 390×844 and 1280×800')
  for (const { name: viewport } of VIEWPORTS) {
    const sections = report.sectionBudgets[viewport]
    assert.ok(sections.length > 0)
    for (const row of sections) {
      assert.equal(row.used + row.remaining, 120)
      assert.ok(row.remaining >= 0)
    }
  }
}


test('SelfAtlas: labels and ratios read without scripts; with scripts the dots replace them, nothing twice', async (t) => {
  if (missing) return t.skip(missing)
  const out = join(ws.root, 'selfatlas.html')
  await buildReference('selfatlas-statement', out)
  const groups = [['首轮直接保存', '4/9'], ['同批回放', '12/12'], ['独立新题', '4/4']]
  const browser = await launch()
  try {
    // Without scripts the text is CSS generated content (attr()), which is
    // what the reader sees; innerText does not include it.
    const off = (await open(browser, out, { javaScriptEnabled: false })).tab
    const shown = await off.evaluate(() => [...document.querySelectorAll('mp-ratio, mp-side')]
      .map((e) => getComputedStyle(e, '::before').content))
    for (const [label, ratio] of groups) assert.ok(shown.includes(`"${label} ${ratio}"`), `without JS: ${label} ${ratio} in ${shown}`)
    assert.ok(shown.includes('"预期"') && shown.includes('"首轮实际"'))

    const { tab, errors } = await open(browser, out)
    assert.deepEqual(errors, [])
    const text = await tab.evaluate(() => document.body.innerText)
    for (const [label, ratio] of groups) {
      assert.equal(text.split(label).length - 1, 1, `${label} once`)
      assert.equal((text.match(new RegExp(`(?<![\\d/])${ratio}(?![\\d/])`, 'g')) || []).length, 1, `${ratio} once`)
    }
    assert.equal(await tab.locator('mp-ratio .mp-dot').count(), 9 + 12 + 4)
    assert.deepEqual(await tab.evaluate(() => [...document.querySelectorAll('mp-ratio')].map((e) => getComputedStyle(e, '::before').content)),
      ['none', 'none', 'none'], 'once drawn, the generated text is gone')
  } finally { await browser.close() }
})

test('secret approval: built, asked, a case lights its path, and the answer comes back', async (t) => {
  if (missing) return t.skip(missing)
  const out = join(ws.root, 'secret-approval.html')
  await buildReference('secret-approval', out)
  const a = await ask(out)
  assert.equal(a.status, 0, a.stderr)
  const browser = await launch()
  try {
    // Desktop first: once the phone has submitted, the page is answered.
    for (const [w, h] of [[1280, 800], [390, 844]]) {
      const { tab } = await open(browser, a.out.localUrl, { width: w, height: h })
      assert.ok(await width(tab) <= w)
      await tab.getByRole('button', { name: '未知文件' }).click()
      assert.deepEqual(await tab.$$eval('mp-node.mp-on', (els) => els.map((e) => e.id)), ['req', 'ai', 'you'])
      assert.equal(await tab.locator('svg.mp-edges path.mp-on').count(), 2)
      assert.match(await tab.locator('.mp-flow-note').innerText(), /用途说不清/)
      if (w === 390) {
        await tab.getByLabel('仅这一次').check()
        await tab.getByRole('button', { name: '提交', exact: true }).click()
        await tab.locator('[data-mp-receipt]').filter({ hasText: '已提交' }).waitFor({ timeout: 15_000 })
      }
    }
    const w = JSON.parse((await ws.mp(['interaction', 'wait', '--id', a.out.id, '--json'])).stdout)
    assert.equal(w.status, 'submitted')
    assert.equal(w.disposition, 'answered')
    assert.deepEqual(w.answers, { decision: 'once' })

    // Re-ask through the CLI: an invalid replacement must leave the first answer intact.
    const stateFile = join(ws.state, 'interactions', a.out.id + '.json')
    const snapshot = () => JSON.parse(readFileSync(stateFile, 'utf8'))
    const prior = snapshot()
    const reask = (file) => ws.mp(['interaction', 'ask', '--id', a.out.id, '--html', file, '--json'])
    const wall = ws.file('reopen', 'wall.src.html', page(H1 + '<ul><li>' + '字'.repeat(121) + '</li></ul>' + FORM))
    const rejected = await reask(wall)
    assert.notEqual(rejected.status, 0)
    assert.match(rejected.stdout + rejected.stderr, /unfolded prose/)
    assert.equal(snapshot().revision, prior.revision)
    assert.equal(snapshot().contentDigest, prior.contentDigest)
    assert.deepEqual(snapshot().response, prior.response)
    assert.deepEqual(snapshot().draft, prior.draft)

    const replacement = ws.file('reopen', 'table.src.html', page(H1 + '<table><tr><td>仅这一次</td></tr></table>' + FORM))
    const second = await reask(replacement)
    assert.equal(second.status, 0, second.stderr)
    const link = JSON.parse(second.stdout)
    assert.equal(link.revision, 2)
    const next = (await open(browser, link.localUrl)).tab
    await next.getByLabel('仅这一次').check()
    await next.locator('[data-mp-submit]').click()
    await next.locator('[data-mp-receipt]').filter({ hasText: '已提交' }).waitFor()
    const nextAnswer = await ws.mp(['interaction', 'wait', '--id', a.out.id, '--json'])
    assert.deepEqual(JSON.parse(nextAnswer.stdout).answers, { d: 'once' })
  } finally { await browser.close(); await close(a.out?.id) }
})

// ---- checked as served: an HTTP origin, a touch phone, the author's scripts ----

const PHONE = VIEWPORTS[0].device
const DESKTOP = VIEWPORTS[1].device
async function serveOne(dir, name) {
  const server = createStaticServer({ root: dir, file: name })
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
  return { url: `http://127.0.0.1:${server.address().port}/${name}`, close: () => server.close() }
}
async function openWith(browser, url, device) {
  const ctx = await browser.newContext(device)
  const tab = await ctx.newPage()
  const errors = []
  tab.on('pageerror', (e) => errors.push(e.message))
  await tab.goto(url)
  await tab.waitForTimeout(250)
  return { tab, errors, close: () => ctx.close() }
}

test('an SVG <use> of charts.svg is refused by build, --serve and ask; the same symbol in the page shows', async (t) => {
  if (missing) return t.skip(missing)
  const external = page(`${H1}<figure><figcaption>趋势</figcaption>`
    + '<svg viewBox="0 0 10 10" width="80" height="80"><use href="charts.svg#trend"/></svg></figure>')
  const d = ws.dir('use')
  writeFileSync(join(d, 'u.src.html'), external, 'utf8')
  const b = await ws.mp(['html', 'build', join(d, 'u.src.html')])
  assert.equal(b.status, 1, b.stdout)
  assert.match(b.stderr, /the page loads `charts\.svg`/)
  const s = await ws.mp(['start', '--serve', join(d, 'u.src.html')])
  assert.notEqual(s.status, 0)
  assert.match(s.stdout + s.stderr, /the page loads `charts\.svg`[\s\S]*did not build/)
  const a = await ask(ws.file('use', 'u-ask.html', external.replace('</body>', `${FORM}</body>`)))
  assert.notEqual(a.status, 0)
  assert.match(a.stderr, /the page loads `charts\.svg`/)

  const inline = page(`${H1}<figure><figcaption>趋势</figcaption><svg viewBox="0 0 10 10" width="80" height="80">`
    + '<defs><g id="trend"><rect width="10" height="10" fill="#0000ff"/></g></defs><use id="u" href="#trend"/></svg></figure>')
  writeFileSync(join(d, 'i.src.html'), inline, 'utf8')
  const ok = await ws.mp(['html', 'build', join(d, 'i.src.html')])
  assert.equal(ok.status, 0, ok.stderr)
  // The built file through the project's own single-file server.
  const srv = await serveOne(d, 'i.html')
  const browser = await launch()
  try {
    for (const device of [PHONE, DESKTOP]) {
      const o = await openWith(browser, srv.url, device)
      try { assert.ok(near(await colorAt(o.tab, '#u'), BLUE), 'the symbol in the page paints') } finally { await o.close() }
    }
  } finally { await browser.close(); srv.close() }
})

test('the phone check is a touch device: a (pointer: coarse) image is fetched, and refused when missing', async (t) => {
  if (missing) return t.skip(missing)
  const GREEN = [0, 160, 0]
  const pic = (touch) => page(`${H1}<figure><figcaption>图</figcaption><picture>`
    + `<source media="(pointer: coarse)" srcset="${touch}">`
    + `<img id="pic" src="${dataUri(png(40, 20, GREEN))}" width="40" height="20" alt=""></picture></figure>`)
  const d = ws.dir('touch')
  writeFileSync(join(d, 'm.src.html'), pic('touch-chart.png'), 'utf8')
  const b = await ws.mp(['html', 'build', join(d, 'm.src.html')])
  assert.equal(b.status, 1, b.stdout)
  assert.match(b.stderr, /the page loads `touch-chart\.png`/)

  const touch = dataUri(png(40, 20, BLUE))
  writeFileSync(join(d, 'ok.src.html'), pic(touch), 'utf8')
  const ok = await ws.mp(['html', 'build', join(d, 'ok.src.html')])
  assert.equal(ok.status, 0, ok.stderr)
  const srv = await serveOne(d, 'ok.html')
  const browser = await launch()
  try {
    const phone = await openWith(browser, srv.url, PHONE)
    try {
      const got = await phone.tab.evaluate(async () => {
        const img = document.getElementById('pic')
        await img.decode()
        return { coarse: matchMedia('(pointer: coarse)').matches, src: img.currentSrc, w: img.naturalWidth }
      })
      assert.equal(got.coarse, true, '(pointer: coarse) matches on the phone')
      assert.equal(got.src, touch, 'the phone picks the touch candidate')
      assert.ok(got.w > 0, 'and it decodes')
    } finally { await phone.close() }
    const desk = await openWith(browser, srv.url, DESKTOP)
    try {
      assert.equal(await desk.tab.evaluate(() => matchMedia('(pointer: coarse)').matches), false)
      assert.ok(near(await colorAt(desk.tab, '#pic'), GREEN), 'the desktop keeps its own image')
    } finally { await desk.close() }
  } finally { await browser.close(); srv.close() }
})

test('a kit declaration in a script string or a comment is left alone; the real one is inlined once', async (t) => {
  const app = "var example = '<link data-mp-kit href=\"mp-kit.css\">';\n"
    + "document.getElementById('out').textContent = '4 of 9 saved'"
  const src = page(`${H1}${FIG}<!-- 示例：<link data-mp-kit href="mp-kit.css"> --><p id="out"></p><script id="app">${app}</script>`)
  const d = ws.dir('kit-string')
  writeFileSync(join(d, 'k.src.html'), src, 'utf8')
  const b = await ws.mp(['html', 'build', join(d, 'k.src.html'), ...(missing ? ['--no-browser'] : [])])
  assert.equal(b.status, 0, b.stderr)
  const out = readFileSync(join(d, 'k.html'), 'utf8')
  assert.equal(/<script id="app">([\s\S]*?)<\/script>/.exec(out)[1], app, 'the author\'s script, byte for byte')
  assert.ok(out.includes('<!-- 示例：<link data-mp-kit href="mp-kit.css"> -->'))
  assert.equal((out.match(/<style data-mp-kit>/g) || []).length, 1)
  assert.equal((out.match(/<script data-mp-kit>/g) || []).length, 1)
  const again = await ws.mp(['html', 'build', join(d, 'k.html'), '--out', join(d, 'k2.html'), '--no-browser'])
  assert.equal(again.status, 0, again.stderr)
  assert.equal(readFileSync(join(d, 'k2.html'), 'utf8'), out, 'building the built page changes nothing')
  if (missing) return t.skip(missing)
  const srv = await serveOne(d, 'k.html')
  const browser = await launch()
  try {
    const o = await openWith(browser, srv.url, PHONE)
    try {
      assert.deepEqual(o.errors, [])
      assert.equal(await o.tab.locator('#out').innerText(), '4 of 9 saved')
    } finally { await o.close() }
  } finally { await browser.close(); srv.close() }
})

test('build rejects a file URL image and a sprite named page.html at a different output name', async (t) => {
  if (missing) return t.skip(missing)
  const pic = ws.file('delivery-assets', 'plot.png', png(20, 10, BLUE))
  const charts = [
    [`<img src="${pathToFileURL(pic).href}">`, /plot\.png/],
    ['<svg width="80" height="40"><use href="page.html#trend"/></svg>', /page\.html/],
  ]
  for (const [chart, error] of charts) {
    const src = ws.file('delivery-names', 'page.src.html', page(`${H1}<figure><figcaption>Trend</figcaption>${chart}</figure>`))
    const out = join(ws.root, 'weekly report.html')
    const r = await ws.mp(['html', 'build', src, '--out', out, '--json'])
    assert.equal(r.status, 1)
    assert.match(JSON.parse(r.stdout).problems.join(' '), error)
    assert.equal(existsSync(out), false)
  }
})

test('ask checks the live CSP before handing out a decision link', async (t) => {
  if (missing) return t.skip(missing)
  const chart = '<figure><figcaption>Trend</figcaption><img id="chart"></figure>'
    + '<script>const c = document.createElement("canvas");'
    + 'c.toBlob(b => document.querySelector("#chart").src = URL.createObjectURL(b))</script>'
  const r = await ask(ws.file('ask-policy', 'chart.html', page(H1 + chart + FORM)))
  try {
    assert.equal(r.status, 1)
    assert.match(r.out.problems.join(' '), /content security policy.*img-src/i)
  } finally { await close(r.out?.id) }
})

test('template declarations stay byte-for-byte and the delivered kit paints the active chart', async (t) => {
  if (missing) return t.skip(missing)
  const link = '<link rel="stylesheet" href="mp-kit.css" data-mp-kit>'
  const template = '<template id="export-head"><template>' + link + '</template>' + link + '</template>'
  const chart = '<figure><figcaption>Saved</figcaption><mp-ratio n="4" of="9" label="Saved"></mp-ratio></figure>'
  const src = ws.file('template-chart', 'report.src.html', page(H1 + chart, { kit: false, head: template + link }))
  const r = await ws.mp(['html', 'build', src, '--json'])
  assert.equal(r.status, 0, r.stderr)
  assert.ok(readFileSync(JSON.parse(r.stdout).out, 'utf8').includes(template))
  const srv = await serveOne(ws.dir('template-chart'), 'report.html')
  const browser = await launch()
  try {
    const o = await openWith(browser, srv.url, PHONE)
    try {
      assert.equal(await o.tab.locator('style[data-mp-kit]').count(), 1)
      assert.equal(await o.tab.locator('mp-ratio .mp-dot').count(), 9)
      assert.ok((await o.tab.locator('mp-ratio .mp-dot').first().boundingBox()).width > 0)
    } finally { await o.close() }
  } finally { await browser.close(); srv.close() }
})

test('a Web Crypto chart renders on disk and on the single-file server', async (t) => {
  if (missing) return t.skip(missing)
  const content = H1 + '<figure hidden><figcaption>Digest</figcaption><output></output></figure>'
    + '<script>crypto.subtle.digest("SHA-256", new Uint8Array([1])).then(b => {'
    + 'document.querySelector("output").textContent = b.byteLength; document.querySelector("figure").hidden = false})</script>'
  const src = ws.file('digest', 'digest.src.html', page(content))
  const r = await ws.mp(['html', 'build', src, '--json'])
  assert.equal(r.status, 0, r.stderr)
  const srv = await serveOne(ws.dir('digest'), 'digest.html')
  const browser = await launch()
  try {
    for (const url of [pathToFileURL(JSON.parse(r.stdout).out).href, srv.url]) {
      const o = await openWith(browser, url, PHONE)
      try {
        assert.equal(await o.tab.locator('figure').isVisible(), true)
        assert.equal(await o.tab.locator('output').innerText(), '32')
      } finally { await o.close() }
    }
  } finally { await browser.close(); srv.close() }
})

test('SVG self references must paint at both shared paths and on disk, with scripts on or off', async (t) => {
  if (missing) return t.skip(missing)
  const dir = ws.dir('svg-self')
  const src = join(dir, 'page.src.html')
  const name = 'weekly report.html'
  const out = join(dir, name)
  const build = (href) => {
    writeFileSync(src, page(H1 + '<figure><figcaption>Trend</figcaption><svg width="80" height="80" viewBox="0 0 10 10">'
      + '<defs><g id="trend"><rect width="10" height="10" fill="#00f"/></g></defs>'
      + `<use href="${href}"/></svg></figure>`))
    return ws.mp(['html', 'build', src, '--out', out, '--json'])
  }
  for (const href of ['weekly%20report.html#trend', './#trend']) {
    const r = await build(href)
    assert.equal(r.status, 1, href + ' passed')
    assert.match(JSON.parse(r.stdout).problems.join(' '), /fragment-only/)
    assert.equal(existsSync(out), false)
  }
  const r = await build('#trend')
  assert.equal(r.status, 0, r.stderr)
  const server = await serveOne(dir, name)
  const browser = await launch()
  try {
    for (const url of [pathToFileURL(out).href, new URL('/', server.url).href, server.url]) {
      for (const javaScriptEnabled of [true, false]) {
        const o = await openWith(browser, url, { ...PHONE, javaScriptEnabled })
        try {
          assert.ok(near(await colorAt(o.tab, 'figure svg'), BLUE), url)
        } finally { await o.close() }
      }
    }
  } finally { await browser.close(); server.close() }
})

test('files blocked before routing are reported by their file URLs, including SVG and CSS', async (t) => {
  if (missing) return t.skip(missing)
  const file = (name) => pathToFileURL(ws.file('author-assets', name, '<svg xmlns="http://www.w3.org/2000/svg"/>')).href
  const use = file('trend chart.svg')
  const fallback = file('fallback.svg')
  const image = file('image.svg')
  const background = file('background.svg')
  const diskOnly = file('disk-only.svg')
  const body = H1 + '<figure><figcaption>Trend</figcaption><svg width="80" height="80">'
    + `<use href="${use}#trend"/><image href="${image}" width="10" height="10"/></svg></figure>`
    + `<div style="height:20px;background:url('${background}')"></div>`
    + `<noscript><svg><use xlink:href="${fallback}#t"/></svg></noscript>`
    + `<script>if (location.protocol === 'file:') document.querySelector('use').setAttribute('href', ${JSON.stringify(diskOnly + '#t')})</script>`
  const src = ws.file('blocked-local', 'page.src.html', page(body + FORM))
  const r = await ws.mp(['html', 'build', src, '--json'])
  const a = await ask(src)
  try {
    for (const result of [r, a]) {
      assert.equal(result.status, 1)
      const messages = JSON.parse(result.stdout).problems.join('\n')
      for (const url of [use, fallback, image, background]) assert.ok(messages.includes(url), messages)
      assert.equal(messages.includes(diskOnly), result === r, messages)
      assert.doesNotMatch(messages, /\.\.\/mp-|mp-check-/)
    }
  } finally { await close(a.out?.id) }
})
