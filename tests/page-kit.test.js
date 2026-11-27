// The parts of page delivery that need no browser: putting the kit in, the
// bare structure check, the static resource scan, and what build writes.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { inlineKit, usesKit } from '../src/page-kit.js'
import { buildPage, checkPage } from '../src/interaction-page.js'
import { checkVisual } from '../src/page-visual.js'
import { builtPath, validatePage } from '../src/page-build.js'
import { FIG, FORM, GOOD, page, workspace } from './page-helpers.js'

const ws = workspace('kit')
after(ws.cleanup)

test('the stylesheet goes into the file once, after the doctype, and only when linked', () => {
  const once = inlineKit(GOOD)
  assert.ok(once.startsWith('<!doctype html>'))
  assert.equal((once.match(/<style data-mp-kit>/g) || []).length, 1)
  assert.equal((once.match(/<script data-mp-kit>/g) || []).length, 0)
  assert.doesNotMatch(once, /href="mp-kit.css"/)
  assert.equal(inlineKit(once), once)
  const bare = '<!doctype html><html><head></head><body><h1>x</h1></body></html>'
  assert.equal(inlineKit(bare), bare)
  assert.equal(usesKit(bare), false)
  const customOnly = '<!doctype html><html><body><mp-flow></mp-flow></body></html>'
  assert.equal(usesKit(customOnly), false)
  assert.equal(inlineKit(customOnly), customOnly)
  assert.equal((buildPage(once, { requestId: 'i-1' }).match(/<script data-mp-kit>/g) || []).length, 0)
})

test('the page\'s own markup and scripts are left byte for byte', () => {
  const script = "document.getElementById('slot').innerHTML = '<link rel=\"stylesheet\" href=\"mp-kit.css\" data-mp-kit>'"
  const body = `<h1>结论</h1>${FIG}<!-- <link rel="stylesheet" href="mp-kit.css" data-mp-kit> --><div id="slot"></div><script>${script}</script>`
    + '<details><summary>数据</summary><p>4/9</p></details>'
  const out = inlineKit(page(body))
  assert.ok(out.includes(body), 'everything the page wrote is still there, unchanged')
})

test('without a browser: an h1 and a subject candidate are required, nothing else is guessed', () => {
  assert.deepEqual(checkVisual(GOOD).problems, [])
  for (const candidate of ['<table></table>', '<ol></ol>', '<ul></ul>']) {
    assert.ok(checkVisual(page('<h1>结果</h1>' + candidate)).ok)
    assert.equal(checkVisual(page('<h1>结果</h1><template>' + candidate + '</template>')).ok, false)
  }
  assert.match(checkVisual(page(FIG)).problems.join(' '), /no `<h1>`/)
  assert.match(checkVisual(page(`<template><h1>结论</h1></template>${FIG}`)).problems.join(' '), /no `<h1>`/)
  assert.match(checkVisual(page('<h1>结论</h1><p>只有字。</p>')).problems.join(' '), /no main subject/)
  assert.match(checkVisual(page(`<h1>结论</h1><!-- ${FIG} -->`)).problems.join(' '), /no main subject/)
})

test('static resource scan: comments and script bodies fetch nothing; real tags and CSS still refused', () => {
  const contract = (body) => checkPage(page(`<h1>x</h1>${FIG}${body}${FORM}`)).problems.join(' ')
  assert.doesNotMatch(contract('<!-- <img src="https://old.example/a.png"> -->'), /external/)
  assert.doesNotMatch(contract('<script>var t = \'<img src="https://x.example/y.png">\'; var c = "url(https://x/z.png)"</script>'), /external/)
  assert.match(contract('<script src=https://cdn.example/x.js></script>'), /external resources are not allowed, found: https:\/\/cdn\.example\/x\.js/)
  assert.match(contract('<img src="//cdn.example/a.png">'), /found: \/\/cdn\.example\/a\.png/)
  assert.match(contract('<style>body{background:url(https://x/y.png)}</style>'), /stylesheet fetches an external URL/)
})

test('a report needs no submit button; a page being asked does', async () => {
  assert.deepEqual((await validatePage(GOOD, { browser: false })).problems, [])
  const decision = GOOD.replace('</body>', '<button data-mp-submit>确认</button></body>')
  assert.match((await validatePage(decision, { browser: false })).broken.join(' '), /no answer carriers/)
  assert.match((await validatePage(GOOD, { kind: 'decision', browser: false })).broken.join(' '), /data-mp-submit/)
})

test('without a browser the result says what was not checked', async () => {
  const r = await validatePage(GOOD, { browser: false })
  assert.equal(r.browser, 'skipped: --no-browser')
  assert.match(r.warnings.join(' '), /not checked in a browser: layout, .* every resource the page would load/)
})

test('MP_VISUAL_CHECK=warn turns visual refusals into warnings, never contract ones', async () => {
  const before = process.env.MP_VISUAL_CHECK
  process.env.MP_VISUAL_CHECK = 'warn'
  try {
    const r = await validatePage(page('<h1>结论</h1><p>只有字</p>'), { browser: false })
    assert.deepEqual(r.problems, [])
    assert.match(r.warnings.join(' '), /no main subject/)
    assert.match((await validatePage(GOOD, { kind: 'decision', browser: false })).problems.join(' '), /data-mp-submit/)
  } finally {
    if (before === undefined) delete process.env.MP_VISUAL_CHECK
    else process.env.MP_VISUAL_CHECK = before
  }
})

test('build writes <name>.html from <name>.src.html, and nothing when a ✗ remains', async () => {
  const src = ws.file('b', 'report.src.html', GOOD)
  assert.equal(builtPath(src), join(ws.root, 'b', 'report.html'))
  assert.equal(builtPath(join(ws.root, 'x.html')), join(ws.root, 'x.built.html'))
  const ok = await ws.mp(['html', 'build', src, '--no-browser'])
  assert.equal(ok.status, 0, ok.stderr)
  const built = readFileSync(join(ws.root, 'b', 'report.html'), 'utf8')
  assert.match(built, /<style data-mp-kit>/)
  assert.doesNotMatch(built, /<script data-mp-kit>/)
  assert.match(ok.stdout + ok.stderr, /not checked in a browser/)
  const bad = ws.file('b', 'wall.src.html', page('<h1>结论</h1><p>只有字。</p>'))
  const no = await ws.mp(['html', 'build', bad, '--no-browser'])
  assert.equal(no.status, 1)
  assert.match(no.stderr, /✗ no main subject/)
  assert.equal(existsSync(join(ws.root, 'b', 'wall.html')), false)
})
