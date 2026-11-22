// The page rules as Chromium judges them, on the real DOM of the delivered
// HTML. Collected from every review round: each case below once slipped
// through, or was refused wrongly, when the rules were read off the source.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { inlineKit } from '../src/page-kit.js'
import { VIEWPORTS, checkInBrowser } from '../src/page-browser.js'
import { FIG, FORM, SVG, browserMissing, dataUri, page, png, workspace } from './page-helpers.js'
import { findBrowserExecutable } from '../src/browser.js'

const ws = workspace('rules')
after(ws.cleanup)
let missing = null
before(async () => { missing = await browserMissing() })

// Everything the check says about a page, in one string.
async function verdict(html, opts = {}) {
  const r = await checkInBrowser(inlineKit(html), { expectSubject: true, ...opts })
  return [...r.problems, ...r.looks].join(' | ')
}
const H1 = '<h1>只有拿不准的才问你</h1>'
// ---- resources: whatever the page really requests, and nothing else ----

test('every request the page makes is refused by its URL, with scripts on and off', async (t) => {
  if (missing) return t.skip(missing)
  const cases = [
    ['<img src="data:image/png;base64,iVBORw0KGgo=" srcset="https://cdn.example/a@2x.png 2x" alt="">', /found: https:\/\/cdn\.example\/a@2x\.png/],
    ['<svg viewBox="0 0 10 10"><image href="https://cdn.example/b.png" width="10" height="10"/></svg>', /found: https:\/\/cdn\.example\/b\.png/],
    ['<svg viewBox="0 0 10 10"><script href="https://cdn.example/c.js"/></svg>', /found: https:\/\/cdn\.example\/c\.js/],
    ['<svg viewBox="0 0 10 10"><script xlink:href="https://cdn.example/d.js"></script></svg>', /found: https:\/\/cdn\.example\/d\.js/],
    ['<div style="width:9px;height:9px;background:url(&quot;https://cdn.example/e.png&quot;)"></div>', /found: https:\/\/cdn\.example\/e\.png/],
    ['<img src="chart.png" alt="">', /the page loads `chart\.png`, a file beside it/],
    ['<noscript><img src="fallback.png" alt=""></noscript>', /the page loads `fallback\.png`/],
    ['<div style="width:9px;height:9px;background-image:url(&quot;plot.png&quot;)"></div>', /the page loads `plot\.png`/],
    ['<img src="../outside/secret.png" alt="">', /the page loads `\.\.\/outside\/secret\.png`/],
  ]
  for (const [html, want] of cases) assert.match(await verdict(page(`${H1}${FIG}${html}`)), want, html)
})

test('URLs that load nothing are not refused: comments, script strings, CSS text, links, anchors', async (t) => {
  if (missing) return t.skip(missing)
  const html = page(`<h1 id="top">结论</h1>${FIG}`
    + '<!-- <img src="https://old.example/a.png"> <img src="old.png"> -->'
    + '<script>var t = \'<img src="https://x.example/y.png">\'</script>'
    + '<p class="say"></p><p><a href="https://example.com/doc">文档</a> <a href="./next.html">下一页</a> <a href="#top">顶部</a></p>'
    + `<div style="width:9px;height:9px;background:url(${dataUri(png(2, 2))})"></div>`,
  { head: '<style>.say::after{content:"url(previous.png)"} /* .x{background:url(gone.png)} */</style>' })
  assert.equal(await verdict(html), '')
})

// ---- the main figure: rendered, unfolded, on the first screen ----

test('a figure folded away, removed by a script, or moved off screen is refused; a later good one is chosen', async (t) => {
  if (missing) return t.skip(missing)
  assert.match(await verdict(page(`${H1}<details><summary>看图</summary>${FIG}</details>`)), /no main subject is visible/)
  assert.match(await verdict(page(`${H1}<details><summary>看图</summary>${SVG}</details>`)), /no main subject is visible/)
  assert.equal(await verdict(page(`${H1}<details><summary>${SVG} 看图</summary><p>x</p></details>`)), '')
  assert.match(await verdict(page(`${H1}${FIG}<script>document.querySelector('figure').remove()</script>`)),
    /none is left once its scripts have run/)
  const head = '<style>html,body{overflow-x:hidden}.up{position:relative;top:-400px}.side{position:relative;left:-3000px}</style>'
  for (const cls of ['up', 'side']) {
    const v = await verdict(page(`${H1}<figure class="${cls}"><figcaption>图</figcaption>${SVG}</figure>`, { head }))
    assert.match(v, /phone 390×844: the first visible subject is .*not on the first screen/)
    assert.match(v, /desktop 1280×800: the first visible subject is .*not on the first screen/)
  }
  assert.equal(await verdict(page(`${H1}<figure style="display:none"><figcaption>旧</figcaption>${SVG}</figure>`
    + `<figure class="side"><figcaption>旧</figcaption>${SVG}</figure>${FIG}`, { head })), '')
})

// ---- the conclusion: the <h1> the reader sees ----

test('an h1 in a template, hidden, folded, hidden by CSS or off screen is refused at both sizes', async (t) => {
  if (missing) return t.skip(missing)
  const head = '<style>html,body{overflow-x:hidden}.gone{display:none}.up{position:relative;top:-300px}.side{position:relative;left:3000px}</style>'
  for (const h of ['<template><h1>结论</h1></template>', '<h1>   </h1>', '<h1 hidden>结论</h1>', '<details><summary>看</summary><h1>结论</h1></details>',
    '<h1 class="gone">结论</h1>']) {
    const v = await verdict(page(`${h}${FIG}`, { head }))
    assert.match(v, /phone 390×844: no `<h1>` is visible/, h)
    assert.match(v, /desktop 1280×800: no `<h1>` is visible/, h)
  }
  for (const cls of ['up', 'side']) {
    const v = await verdict(page(`<h1 class="${cls}">结论</h1>${FIG}`, { head }))
    assert.match(v, /phone 390×844: the `<h1>` is rendered .*not on the first screen/)
    assert.match(v, /desktop 1280×800: the `<h1>` is rendered .*not on the first screen/)
  }
})

test('the h1 actually shown decides: in a caption, or after hidden and off-screen ones; its length counts', async (t) => {
  if (missing) return t.skip(missing)
  const long = Array.from({ length: 45 }, (_, i) => `word${i}`).join(' ')
  const head = '<style>html,body{overflow-x:hidden}.gone{display:none}.up{position:relative;top:-300px}</style>'
  assert.equal(await verdict(page(`<figure><figcaption><h1>只有拿不准的才问你</h1></figcaption>${SVG}</figure>`)), '')
  assert.equal(await verdict(page(`<template><h1>旧</h1></template><h1 hidden>草稿</h1><h1 class="up">屏外</h1>`
    + `<h1 class="gone">${long}</h1>${H1}${FIG}`, { head })), '')
  assert.match(await verdict(page(`<h1 class="gone">短</h1><h1>${long}</h1>${FIG}`, { head })), /the visible `<h1>` is 45 words/)
  assert.match(await verdict(page(`<figure><figcaption><h1>${long}</h1></figcaption>${SVG}</figure>`)), /the visible `<h1>` is 45 words/)
})
// ---- open prose: what is rendered when the page opens ----

test('prose counts what is open: open folds in full, closed ones by their summary, whatever their title says', async (t) => {
  if (missing) return t.skip(missing)
  const at = (fold) => verdict(page(`${H1}${FIG}${fold}`))
  for (const body of [`<p>${'word '.repeat(200)}</p>`, `<p>${'测试口径说明'.repeat(30)}</p>`]) {
    for (const f of [`<details open><summary>细节</summary>${body}</details>`, `<details open="false"><summary>细节</summary>${body}</details>`,
      `<mp-evidence kind="观察" title="口径" open>${body}</mp-evidence>`, `<h2>细节</h2>${body}`]) {
      assert.match(await at(f), /words of unfolded prose/, f.slice(0, 40))
    }
    for (const f of [`<details title="click to open details"><summary>细节</summary>${body}</details>`,
      `<details class="open"><summary>细节</summary>${body}</details>`, `<mp-evidence kind="观察" title="open me">${body}</mp-evidence>`]) {
      assert.equal(await at(f), '', f.slice(0, 40))
    }
  }
  assert.match(await at(`<details><summary>${'摘要很长'.repeat(40)}</summary>x</details>`), /unfolded prose/)
  assert.equal(await at(`<details><summary>细节</summary>${'隐藏的直接文本'.repeat(30)}</details>`), '')
  assert.match(await verdict(page(`${H1}<p>${'先读这一段背景说明。'.repeat(12)}</p>${FIG}`)), /words come before the first subject/)
})

// ---- figures and kit components ----

test('captions, kit placement and component attributes', async (t) => {
  if (missing) return t.skip(missing)
  assert.match(await verdict(page(`${H1}<figure>${SVG}</figure>`)), /figure 1 has no `<figcaption>`/)
  assert.match(await verdict(page(`${H1}<figure><figcaption>${'太长的图注'.repeat(10)}</figcaption>${SVG}</figure>`)), /caption is \d+ words/)
  assert.match(await verdict(page(`${H1}${FIG}<figure><figcaption>三个</figcaption><mp-cases>`
    + `<figure><figcaption>一</figcaption>${SVG}</figure><figure>${SVG}</figure></mp-cases></figure>`)), /figure 4 has no `<figcaption>`/)
  assert.match(await verdict(page(`${H1}${FIG}<mp-compare><mp-side label="a">x</mp-side></mp-compare>`)), /`<mp-compare>` is not inside a `<figure>`/)
  const flow = (nodes) => page(`${H1}<figure><figcaption>流程</figcaption><mp-flow>${nodes}</mp-flow></figure>`)
  assert.match(await verdict(flow('<mp-node id="a">申请</mp-node><mp-node from="nope">放行</mp-node>')), /node ids that do not exist: nope/)
  const r = await checkInBrowser(inlineKit(flow('<mp-node id="a">申请</mp-node>'
    + Array.from({ length: 6 }, (_, i) => `<mp-node from="a">规则已经覆盖这个用途所以直接放行${i}</mp-node>`).join(''))))
  assert.match(r.warnings.join(' '), /7 nodes/)
  assert.match(r.warnings.join(' '), /labels over 12 words/)
  const fig = (x) => page(`${H1}<figure><figcaption>数字</figcaption>${x}</figure>`)
  assert.match(await verdict(fig('<mp-ratio n="4" label="首轮"></mp-ratio>')), /needs both `n` and `of`/)
  assert.match(await verdict(fig('<mp-bars><mp-bar>回放</mp-bar></mp-bars>')), /needs a `value`/)
  assert.equal(await verdict(fig('<mp-ratio n="4" of="9" label="首轮"></mp-ratio>')), '')
})

test('a page that scrolls sideways is refused at phone width', async (t) => {
  if (missing) return t.skip(missing)
  assert.match(await verdict(page(`${H1}${FIG}<div style="width:900px">宽</div>`)), /phone 390×844: the page scrolls sideways/)
  // On an `ask` page the bridge's own requests are not the page's.
  assert.equal(await verdict(page(`${H1}${FIG}${FORM}<script>fetch('/state').catch(()=>{})</script>`), { bridge: true }), '')
})

test('visible data and section budget are checked independently of subject type', async (t) => {
  if (missing) return t.skip(missing)
  const table = (content) => '<table><tr><td>' + content + '</td></tr></table>'
  const at = (html, opts = {}) => checkInBrowser(inlineKit(page(H1 + html, opts)), { bridge: true, expectSubject: true })
  const budgetsOf = (res) => VIEWPORTS.map(({ name }) => {
    assert.ok(Array.isArray(res.sectionBudgets[name]) && res.sectionBudgets[name].length > 0, `missing budgets for ${name}`)
    return res.sectionBudgets[name]
  })

  for (const bad of [
    '<table><tr><th>只有表头</th></tr></table>',
    '<table><tr><td></td></tr></table>',
    '<table><tr><td><input type="radio" name="d" value="a"></td></tr></table>',
    '<figure><figcaption>空表</figcaption><table><tr><th>只有表头</th></tr></table></figure>',
    '<ul><li hidden>x</li></ul>',
    '<ul><li>   </li></ul>',
  ]) {
    assert.match((await at(bad)).looks.join(' '), /no main subject is visible/, bad)
  }

  // Row-header decision table with a control cell, hidden/empty candidate before a good one,
  // and a table over the writing-guidance row/column count still pass within budget.
  assert.deepEqual((await at('<table><tr><th scope="row">方案 A</th><td><input type="radio" name="d" value="a"></td></tr></table>')).looks, [])
  assert.deepEqual((await at('<table hidden><tr><td>旧</td></tr></table><table><tr><th>空</th></tr></table>' + table('有效'))).looks, [])
  const denseRows = Array.from({ length: 7 }, (_, i) => `<tr><td>${i}</td><td>a</td><td>b</td><td>c</td><td>d</td></tr>`).join('')
  assert.deepEqual((await at(`<table>${denseRows}</table>`)).looks, [])

  // Removed by script, or table header on screen while its first data cell is below the fold.
  assert.match((await at(table('值') + '<script>document.querySelector("table").remove()</script>')).looks.join(' '),
    /none is left once its scripts have run/)
  const tallHead = '<table><thead><tr><th style="height:900px">表头</th></tr></thead><tbody><tr><td>数据</td></tr></tbody></table>'
  assert.match((await at(tallHead)).looks.join(' '), /first visible subject is .*not on the first screen/)

  // Exact 80/120 boundary and isolated before-subject vs section-budget failures.
  const accepted = await at('<p>' + '字'.repeat(80) + '</p>' + table('字'.repeat(40)))
  assert.deepEqual(accepted.looks, [])
  for (const [first] of budgetsOf(accepted)) {
    assert.equal(first.used, 120)
    assert.equal(first.remaining, 0)
  }
  const tooLongLead = await at('<p>' + '字'.repeat(81) + '</p>' + table('字'.repeat(30)))
  assert.match(tooLongLead.looks.join(' '), /81 words come before/)
  assert.doesNotMatch(tooLongLead.looks.join(' '), /unfolded prose/)

  const tooLongSection = await at(table('字'.repeat(121)))
  assert.doesNotMatch(tooLongSection.looks.join(' '), /words come before/)
  assert.match(tooLongSection.looks.join(' '), /121 words of unfolded prose/)

  // mp-side labels and body prose share the budget; mp-ratio inside mp-cases stays excluded,
  // while raw prose inside mp-cases is still counted.
  const comparison = '<figure><figcaption>示例</figcaption><mp-compare><mp-side label="之前"><p>已有</p></mp-side></mp-compare>'
    + '<mp-cases><mp-ratio n="4" of="9" label="首轮直接保存" note="改动前"></mp-ratio></mp-cases></figure>'
  const measured = await at('<ul><li>变化</li></ul>' + comparison)
  assert.deepEqual(measured.looks, [])
  for (const [first] of budgetsOf(measured)) assert.equal(first.used, 6)

  const casesProse = await at('<figure><figcaption>卡片</figcaption><mp-cases><p>' + '图'.repeat(121) + '</p></mp-cases></figure>')
  assert.match(casesProse.looks.join(' '), /121 words of unfolded prose/)

  // <section><h2> does not emit a phantom empty section, and trailing siblings after </section> stay separate.
  const structured = await at(table('变化') + '<section><h2>决定</h2><p>选项</p></section><mp-evidence kind="示例" title="样例"><p>折叠</p></mp-evidence>')
  assert.deepEqual(structured.looks, [])
  for (const sections of budgetsOf(structured)) {
    assert.equal(sections.length, 3)
    assert.deepEqual(sections.map((s) => [s.heading, s.used]), [[null, 2], ['决定', 4], [null, 4]])
  }
})

test('mp-bars respects per-bar max, shared scale, and avoids duplicate ::after fallback text', async (t) => {
  if (missing) return t.skip(missing)
  const { chromium } = await import('playwright')
  const executablePath = findBrowserExecutable()
  const browser = await chromium.launch(executablePath ? { executablePath } : {})
  try {
    const html = inlineKit(page(`${H1}
      <figure id="per-bar">
        <figcaption>各自有独立分母</figcaption>
        <mp-bars>
          <mp-bar value="34" max="34" unit="/34">单元测试</mp-bar>
          <mp-bar value="20" max="20" unit="/20">核心格式</mp-bar>
          <mp-bar value="6" max="6" unit="/6">遗留契约</mp-bar>
          <mp-bar value="3" max="6" unit="/6">部分通过</mp-bar>
        </mp-bars>
      </figure>
      <figure id="shared">
        <figcaption>同尺度比较</figcaption>
        <mp-bars>
          <mp-bar value="34" unit="ms">慢</mp-bar>
          <mp-bar value="17" unit="ms">快</mp-bar>
        </mp-bars>
      </figure>
      <figure id="container-max">
        <figcaption>容器统一上限</figcaption>
        <mp-bars max="100">
          <mp-bar value="25" unit="%">占比</mp-bar>
        </mp-bars>
      </figure>`))
    const p = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    await p.setContent(html, { waitUntil: 'load' })
    const result = await p.evaluate(() => {
      const readBars = (figId) => [...document.querySelectorAll(`#${figId} mp-bar`)].map((bar) => ({
        width: bar.querySelector('.mp-bar-fill')?.style.width || '',
        ready: bar.getAttribute('data-mp-kit-ready'),
        afterContent: getComputedStyle(bar, '::after').content,
      }))
      return {
        perBar: readBars('per-bar'),
        shared: readBars('shared'),
        containerMax: readBars('container-max'),
      }
    })
    assert.deepEqual(result.perBar.map((b) => b.width), ['100%', '100%', '100%', '50%'])
    assert.deepEqual(result.shared.map((b) => b.width), ['100%', '50%'])
    assert.deepEqual(result.containerMax.map((b) => b.width), ['25%'])
    for (const bar of [...result.perBar, ...result.shared, ...result.containerMax]) {
      assert.equal(bar.ready, '1')
      assert.equal(bar.afterContent, 'none')
    }
  } finally {
    await browser.close()
  }
})
