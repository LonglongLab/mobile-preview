// Whether a page, as delivered, works on a phone and shows its answer —
// judged by Chromium on the real DOM, not by reading the source.
//
// It opens exactly the HTML that will be delivered, under its delivery URL, at phone and desktop size, and:
//
//   - records every request the page makes, with scripts on and off. The
//     phone gets one HTML file and nothing else, so anything but data: is a
//     problem: a file beside the page (`chart.png`) never arrives, and nothing
//     on the network may be fetched. This catches what a reading of the
//     source misses — a srcset candidate, an SVG <image href>, a CSS
//     background, a <noscript> fallback — and ignores what it would wrongly
//     flag: a URL in a comment, a script string, CSS `content: "url(…)"`.
//   - finds the conclusion and the main subject the reader actually meets:
//     rendered, not folded or hidden, and inside the first screen.
//   - measures captions, flow labels and open prose on what is rendered.
//
// Optional by design: playwright and a Chromium may be missing, and then this
// reports itself as skipped — never as passed.
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { basename, dirname, join, relative } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { INTERACTION_CSP } from './interaction-form.js'
import { findBrowserExecutable } from './browser.js'
import { prose } from './interaction-page.js'
import { SUBJECT_SELECTOR, LIMITS } from './page-visual.js'

// The phone is a phone: its pixel density (Chromium fetches only the srcset
// candidate it picks), and touch with mobile layout, so `(pointer: coarse)`
// and `(hover: none)` in a <picture> or a stylesheet match as on a device.
const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, hasTouch: true, isMobile: true }
const DESKTOP = { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 }
export const VIEWPORTS = [
  { name: 'phone 390×844', device: PHONE },
  { name: 'desktop 1280×800', device: DESKTOP },
]

// Intercepted in Chromium. Loopback has the same secure-context APIs as
// local ask and the HTTPS tunnel. The shared link opens at the root.
const WEB_ORIGIN = 'http://127.0.0.1'
const WEB_URL = WEB_ORIGIN + '/'

const ANSWERS = '[data-mp-decision], input[name], select[name], textarea[name], [data-mp-value][name], [data-mp-submit]'
// What the interaction bridge itself asks the machine for, on an `ask` page.
const BRIDGE = /^\/(?:state|draft|submit)$/
const words = (text) => prose(String(text ?? '').replace(/</g, ' ')).words
// Runs inside the page. Plain function, no closures: playwright serialises it.
function measure([subjectSel, answersSel]) {
  // The layout viewport. With mobile emulation innerWidth can grow to fit
  // an overflowing page; clientWidth stays the device width.
  const vw = document.documentElement.clientWidth
  const vh = window.innerHeight
  const overflow = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - vw
  const wide = []
  if (overflow > 1) {
    for (const el of document.body.querySelectorAll('*')) {
      const r = el.getBoundingClientRect()
      if (r.right > vw + 1 && r.width > 0) {
        const cls = typeof el.className === 'string' && el.className ? `.${el.className.split(' ')[0]}` : ''
        wide.push(el.tagName.toLowerCase() + cls)
        if (wide.length >= 3) break
      }
    }
  }
  // Rendered: not under display:none/visibility:hidden/opacity 0, and not in
  // the body of a closed <details> (whose first <summary> is shown).
  const rendered = (el) => {
    if (el.checkVisibility && !el.checkVisibility({ contentVisibilityAuto: true, opacityProperty: true, visibilityProperty: true })) return false
    for (let e = el; e && e.nodeType === 1; e = e.parentElement) {
      const p = e.parentElement
      if (p && p.tagName === 'DETAILS' && !p.open && e !== p.querySelector(':scope > summary')) return false
      const cs = getComputedStyle(e)
      if (cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) === 0) return false
    }
    return true
  }
  const shown = (el) => {
    const r = el.getBoundingClientRect()
    return el.getClientRects().length > 0 && r.width >= 2 && r.height >= 2 && rendered(el)
  }
  // On the first screen: shown, and its box crosses the top 80% of the
  // viewport and its width before any scrolling.
  const box = (el) => {
    const r = el.getBoundingClientRect()
    return { top: Math.round(r.top + scrollY), bottom: Math.round(r.bottom + scrollY), left: Math.round(r.left + scrollX), right: Math.round(r.right + scrollX) }
  }
  const onFirstScreen = (el) => {
    if (!shown(el)) return false
    const b = box(el)
    return b.bottom > 0 && b.top < vh * 0.8 && b.right > 0 && b.left < vw
  }
  // The first candidate on the first screen; failing that, the first shown.
  const pick = (sel, content = (el) => [el]) => {
    let first = null
    for (const el of document.querySelectorAll(sel)) {
      for (const item of content(el)) {
        if (onFirstScreen(item)) return { el, ok: true }
        if (!first && shown(item)) first = item
      }
    }
    return first ? { el: first, ok: false } : null
  }
  const heading = pick('h1', (el) => el.innerText.trim() ? [el] : [])
  const hasControl = (cell) => [...cell.querySelectorAll('input:not([type="hidden"]), select, textarea, button')].some(rendered)
  const dataItems = (el) => {
    const cells = el.querySelectorAll(el.matches('table') ? 'td' : 'li')
    return [...cells].filter((cell) => rendered(cell) && (
      cell.innerText.trim()
      || (el.matches('table') && hasControl(cell) && cell.closest('tr')?.innerText.trim())
    ))
  }
  const subject = pick(subjectSel, (el) => {
    if (el.matches('table, ul, ol')) return dataItems(el)
    if (el.matches('figure')) {
      const body = [...el.children].filter((c) => c.tagName !== 'FIGCAPTION')
      if (body.length && body.every((c) => c.matches('table, ul, ol'))) return body.flatMap(dataItems)
    }
    return [el]
  })

  const own = (el, sel) => [...el.querySelectorAll(sel)].find((c) => c.closest('figure') === el) || null
  const figures = [...document.querySelectorAll('figure')].filter(rendered).map((f) => {
    const cap = own(f, 'figcaption')
    return cap ? cap.innerText : null
  })
  const loose = [...document.querySelectorAll('mp-flow, mp-compare, mp-bars, mp-ratio, mp-cases')]
    .filter((e) => !e.closest('figure')).map((e) => e.tagName.toLowerCase())
  const flows = [...document.querySelectorAll('mp-flow')].map((f) => {
    const nodes = [...f.querySelectorAll('mp-node')]
    const ids = new Set(nodes.map((n) => n.id).filter(Boolean))
    const refs = [...f.querySelectorAll('mp-node[from], mp-case[path]')]
      .flatMap((e) => (e.getAttribute('from') ?? e.getAttribute('path') ?? '').split(/\s+/).filter(Boolean))
    const labels = nodes.map((n) => {
      const c = n.cloneNode(true)
      c.querySelectorAll('.mp-glyph').forEach((g) => g.remove())
      return c.textContent.replace(/\s+/g, ' ').trim()
    })
    return { nodes: nodes.length, labels, unknown: [...new Set(refs.filter((r) => !ids.has(r)))] }
  })
  const badRatio = [...document.querySelectorAll('mp-ratio')].some((r) => !r.hasAttribute('n') || !r.hasAttribute('of'))
  const badBar = [...document.querySelectorAll('mp-bar')].some((b) => !b.hasAttribute('value'))

  // Graph labels have their own rules. Comparisons, native tables and lists
  // contain ordinary prose, including inside a figure or <mp-cases>.
  const excluded = 'h1, figcaption, svg, mp-flow, mp-bars, mp-ratio, script, style, template, noscript'
  const sections = []
  let current = null
  const ensureSection = () => {
    if (!current) {
      current = { heading: null, text: '' }
      sections.push(current)
    }
    return current
  }
  let before = ''
  const appendText = (node, text) => {
    if (!text.trim()) return
    ensureSection().text += ` ${text}`
    if (subject && subject.ok && (subject.el.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_PRECEDING)) {
      before += ` ${text}`
    }
  }
  const walk = (node) => {
    if (node.nodeType === 3) {
      appendText(node, node.data)
      return
    }
    if (node.nodeType !== 1 || node.matches(excluded) || !rendered(node)) return
    if (node.tagName === 'DETAILS' && !node.open) {
      const summary = node.querySelector(':scope > summary')
      if (summary) walk(summary)
      return
    }
    if (node.tagName === 'SECTION') {
      current = null
      for (const child of node.childNodes) walk(child)
      current = null
      return
    }
    if (node.tagName === 'H2') {
      current = { heading: node.innerText, text: '' }
      sections.push(current)
    } else if (node.tagName === 'MP-SIDE') {
      const label = node.getAttribute('label')
      if (label) appendText(node, label)
    }
    for (const child of node.childNodes) walk(child)
  }
  walk(document.body)
  if (!sections.length) sections.push({ heading: null, text: '' })

  return {
    vh,
    vw,
    overflow,
    wide,
    heading: heading ? { ok: heading.ok, box: box(heading.el), text: heading.el.innerText } : null,
    anySubject: document.querySelectorAll(subjectSel).length,
    subject: subject ? { ok: subject.ok, box: box(subject.el) } : null,
    figures,
    loose: [...new Set(loose)],
    flows,
    badRatio,
    badBar,
    sections,
    before,
    decisionTop: (() => {
      for (const el of document.querySelectorAll(answersSel)) if (shown(el)) return box(el).top
      return null
    })(),
    decision: Boolean(document.querySelector('[data-mp-submit]')),
  }
}

function where(b, vw, vh) {
  if (b.bottom <= 0) return `above the page (top ${b.top}px)`
  if (b.right <= 0 || b.left >= vw) return `off to the side (left ${b.left}px)`
  if (b.top >= vh * 0.8) return `${b.top}px down, below the first screen`
  return `at ${b.top}px`
}
const clip = (s, n = 24) => {
  const t = String(s).replace(/\s+/g, ' ').trim()
  return t.length > n ? `${t.slice(0, n)}…` : t
}

// The rules, from one measurement. `looks`: the page works but does not show
// its answer.
function judge(m, vp, expectSubject, looks, warnings) {
  if (m.overflow > 1) {
    looks.push(`${vp}: the page scrolls sideways by ${Math.round(m.overflow)}px`
      + (m.wide.length ? ` (${m.wide.join(', ')})` : '') + '; let it wrap or shrink instead of fixing a width')
  }
  if (!m.heading) {
    looks.push(`${vp}: no \`<h1>\` is visible when the page opens — empty, hidden, folded, in a \`<template>\`, or never rendered; `
      + 'the conclusion has to be on the first screen')
  } else if (!m.heading.ok) {
    looks.push(`${vp}: the \`<h1>\` is rendered ${where(m.heading.box, m.vw, m.vh)}, not on the first screen; the conclusion opens the page`)
  } else if (words(m.heading.text) > LIMITS.conclusion) {
    looks.push(`${vp}: the visible \`<h1>\` is ${words(m.heading.text)} words; the conclusion gets at most ${LIMITS.conclusion}. `
      + 'Say the answer in one sentence and put supporting detail below it')
  }
  if (!m.subject && (m.anySubject || expectSubject)) {
    looks.push(`${vp}: no main subject is visible when the page opens — `
      + (m.anySubject ? 'each candidate is empty, folded, hidden or has no size' : 'the source has one, but none is left once its scripts have run')
      + '; put the main subject on the first screen, unfolded')
  } else if (m.subject && !m.subject.ok) {
    looks.push(`${vp}: the first visible subject is ${where(m.subject.box, m.vw, m.vh)}, not on the first screen; move it up under the conclusion`)
  } else if (m.subject && words(m.before) > LIMITS.beforeSubject) {
    looks.push(`${vp}: ${words(m.before)} words come before the first subject; at most ${LIMITS.beforeSubject}. `
      + 'The first screen is the conclusion and the main subject')
  }
  m.figures.forEach((cap, i) => {
    if (cap === null) looks.push(`figure ${i + 1} has no \`<figcaption>\`: give it one sentence that states its claim`)
    else if (words(cap) > LIMITS.caption) {
      looks.push(`figure ${i + 1}'s caption is ${words(cap)} words; at most ${LIMITS.caption}. `
        + 'If the claim needs three sentences, the figure is wrong: redraw it rather than lengthen the caption')
    }
  })
  for (const tag of m.loose) {
    looks.push(`a \`<${tag}>\` is not inside a \`<figure>\`: wrap it in one, with a \`<figcaption>\` that states its claim`)
  }
  m.flows.forEach((f, i) => {
    if (!f.nodes) looks.push(`flow ${i + 1} has no \`<mp-node>\``)
    if (f.unknown.length) looks.push(`flow ${i + 1} refers to node ids that do not exist: ${f.unknown.slice(0, 5).join(', ')}`)
    if (f.nodes > LIMITS.nodes) warnings.push(`flow ${i + 1} has ${f.nodes} nodes; aim for at most ${LIMITS.nodes} and split or layer the rest`)
    const long = f.labels.filter((l) => words(l) > LIMITS.label).map((l) => clip(l))
    if (long.length) {
      warnings.push(`flow ${i + 1}: node labels over ${LIMITS.label} words (${long.slice(0, 3).join('; ')}). `
        + 'A node is a label; the reason goes on the edge `verb` or into the case `note`')
    }
  })
  if (m.badRatio) looks.push('every `<mp-ratio>` needs both `n` and `of`: a share without its denominator cannot be read')
  if (m.badBar) looks.push('every `<mp-bar>` needs a `value`')
  const budgets = m.sections.map((s, i) => {
    const n = words(s.text)
    return { section: i + 1, heading: s.heading, used: n, remaining: LIMITS.section - n }
  })
  budgets.forEach(({ used: n, heading }, i) => {
    if (n <= LIMITS.section) return
    const name = heading ? `section "${clip(heading)}"` : i === 0 ? 'the opening section' : `section ${i + 1}`
    looks.push(`${name} has ${n} words of unfolded prose; at most ${LIMITS.section}. `
      + 'Shorten the visible text or fold supporting detail into `<mp-evidence>`')
  })
  if (m.decision && m.decisionTop !== null && m.decisionTop > m.vh * 2) {
    warnings.push(`${vp}: the first answer control is ${Math.round(m.decisionTop / m.vh * 10) / 10} screens down; `
      + 'say near the top what the reader has to decide, or mark it with `data-mp-decision`')
  }
  return budgets
}
// `expectSubject`: the source has a subject candidate, so a rendered page with no
// visible subject lost it on the way. `bridge`: the page is the `ask` version,
// whose injected bridge talks to /state, /draft and /submit.
export async function checkInBrowser(html, {
  timeoutMs = 20_000, expectSubject = false, bridge = false, filename = 'report.html',
} = {}) {
  let chromium
  try {
    ({ chromium } = await import('playwright'))
  } catch {
    return { skipped: 'playwright is not installed' }
  }
  let browser
  try {
    const executablePath = findBrowserExecutable()
    browser = await chromium.launch(executablePath ? { executablePath } : {})
  } catch (err) {
    return { skipped: `no Chromium to check with (${String(err?.message || err).split('\n')[0]}); run \`npx playwright install chromium\`` }
  }
  const problems = new Set()
  const looks = []
  const warnings = []
  const sectionBudgets = {}
  // A virtual file at the actual output name. Fulfill the document from
  // memory and abort subresource requests before Chromium reads any files.
  const diskUrl = pathToFileURL(join(tmpdir(), `mp-check-${randomUUID()}`, 'output', basename(filename))).href
  const virtualFolder = new URL('../', diskUrl).href
  const namedUrl = WEB_URL + encodeURIComponent(basename(filename))
  const pages = bridge ? [WEB_URL] : [WEB_URL, namedUrl, diskUrl]

  function recordRequest(url, pageUrl) {
    // Chromium can report a CSP-blocked img.currentSrc as the original
    // relative spelling rather than an absolute URL.
    const ref = new URL(url, pageUrl)
    let name
    if (ref.origin === WEB_ORIGIN) {
      try { name = decodeURIComponent(ref.pathname.slice(1)) } catch { name = ref.pathname.slice(1) }
    } else if (ref.protocol === 'file:') {
      if (ref.href.startsWith(virtualFolder)) {
        try { name = relative(dirname(fileURLToPath(diskUrl)), fileURLToPath(ref)).replaceAll('\\', '/') } catch { name = url }
      } else {
        problems.add(`the page loads local file \`${ref.href}\`, which is unavailable through the share link. Inline it or remove it`)
        return
      }
    }
    if (name !== undefined) {
      problems.add(`the page loads \`${name}\`, a file beside it, which the phone never receives (only the HTML is served). Inline it or remove it`)
    } else {
      problems.add(`external resources are not allowed, found: ${url} (the page requested it). Inline it, or draw it as inline SVG`)
    }
  }

  async function load(pageUrl, device, checkLayout) {
    const ctx = await browser.newContext({ ...device, serviceWorkers: 'block' })
    try {
      const page = await ctx.newPage()
      const session = await ctx.newCDPSession(page)
      // Chromium announces local subresource attempts even when its origin
      // policy stops them before Playwright can intercept them.
      session.on('Network.requestWillBeSent', ({ request, type }) => {
        if (request.url.startsWith('file:') && !(request.url === pageUrl && type === 'Document')) {
          recordRequest(request.url, pageUrl)
        }
      })
      await session.send('Network.enable')
      if (bridge) {
        session.on('Audits.issueAdded', ({ issue }) => {
          const csp = issue.details.contentSecurityPolicyIssueDetails
          if (csp && !csp.isReportOnly) {
            if (csp.blockedURL?.startsWith(WEB_URL)) recordRequest(csp.blockedURL, pageUrl)
            else problems.add(`the decision page's content security policy blocked ${csp.blockedURL || 'content'} (${csp.violatedDirective})`)
          }
        })
        await session.send('Audits.enable')
      }
      let opened = false
      await ctx.route('**/*', (route) => {
        const request = route.request()
        const url = request.url()
        const ref = new URL(url)
        if (!opened && url === pageUrl && request.isNavigationRequest() && request.frame() === page.mainFrame()) {
          opened = true
          const headers = bridge ? { 'Content-Security-Policy': INTERACTION_CSP } : {}
          return route.fulfill({ contentType: 'text/html; charset=utf-8', headers, body: html })
        }
        // A separate fetch of either document alias isn't an in-page SVG
        // reference. Serving HTML to it can leave a <use> silently empty.
        const path = ref.origin + ref.pathname
        if (url === diskUrl || path === WEB_URL || (!bridge && path === namedUrl)) {
          const entry = ref.protocol === 'file:' ? basename(filename) : ref.pathname
          problems.add(`the page fetches its own HTML at \`${entry}\` as a resource. For an in-page SVG symbol use a fragment-only reference such as href="#id"`)
          return route.abort()
        }
        if (bridge && ref.origin === WEB_ORIGIN && BRIDGE.test(ref.pathname)) {
          if (ref.pathname === '/state' && route.request().method() === 'GET') {
            return route.fulfill({ json: { status: 'waiting', requestId: 'i-check0', revision: 1, draft: null } })
          }
          return route.abort()
        }
        recordRequest(url, pageUrl)
        return route.abort()
      })
      await page.goto(pageUrl, { waitUntil: 'load', timeout: timeoutMs })
      await page.waitForTimeout(150)
      // A load blocked by the browser itself (notably file: from HTTP)
      // may never reach the request router.
      const brokenImages = await page.evaluate(() => Array.from(document.images)
        .filter((img) => img.currentSrc && img.complete && img.naturalWidth === 0)
        .map((img) => img.currentSrc))
      for (const url of brokenImages) {
        if (url.startsWith('data:')) problems.add('an inline image could not be decoded')
        else recordRequest(url, pageUrl)
      }
      if (checkLayout) {
        const metrics = await page.evaluate(measure, [SUBJECT_SELECTOR, ANSWERS])
        const budgets = judge(metrics, checkLayout, expectSubject, looks, warnings)
        if (pageUrl === (bridge ? WEB_URL : diskUrl)) sectionBudgets[checkLayout] = budgets
      }
    } finally {
      await ctx.close()
    }
  }

  try {
    for (const url of pages) {
      for (const vp of VIEWPORTS) await load(url, vp.device, vp.name)
      await load(url, { ...PHONE, javaScriptEnabled: false })
    }
  } finally {
    await browser.close().catch(() => {})
  }
  return { problems: [...problems], looks: [...new Set(looks)], warnings: [...new Set(warnings)], sectionBudgets }
}
