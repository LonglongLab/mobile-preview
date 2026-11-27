// What makes an mp page fit to hand over, decided in one place for both ways
// a page leaves this machine: `mp html build` (reports, and decision pages
// before they are asked) and `mp interaction ask` (decision pages). The two
// used to disagree — `build` refused a page that scrolled 550px sideways on a
// phone, `ask` served it — because each ran its own subset of the checks.
//
// The model writes `<name>.src.html` freely and may link the optional base
// stylesheet (`data-mp-kit`). Validation inlines it when linked, then checks
// the result: the interaction contract, the bare structure, and — when a
// Chromium is there — everything else on exactly the HTML that will be
// delivered (page-browser.js). `build` writes `<name>.html` only when nothing
// blocks, so a half-fixed page can never be the one that gets shared.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { buildPage, checkPage } from './interaction-page.js'
import { inlineKit } from './page-kit.js'
import { checkVisual } from './page-visual.js'
import { checkInBrowser } from './page-browser.js'

export function builtPath(src) {
  const full = resolve(src)
  const name = basename(full)
  if (/\.src\.html?$/i.test(name)) return join(dirname(full), name.replace(/\.src(\.html?)$/i, '$1'))
  return join(dirname(full), name.replace(/(\.html?)?$/i, '.built.html'))
}

// Only the parts of the interaction contract that also hold for a report:
// a report has nothing to submit, so the answer-carrier rules do not apply.
const DECISION_ONLY = /data-mp-submit|answer carriers|data-mp-receipt/

// `MP_VISUAL_CHECK=warn` is the configured way to let a page through with its
// visual problems reported instead of refused — the rollback switch. It never
// waives the contract or a missing file: those break the page, not its looks.
export function visualBlocks() {
  return String(process.env.MP_VISUAL_CHECK || '').toLowerCase() !== 'warn'
}

// The request a decision page is checked with. Only its shape matters: the
// bridge reads it, and on a file it can reach nothing anyway.
const CHECK_REQUEST = { requestId: 'i-check0', revision: 1, contentDigest: 'check' }

// What the reader's browser will actually be given, by the way it leaves:
// 'file' — the built file as written, which is also what `mp start --serve`
// serves and what anyone gets who opens it — and 'ask', what `mp interaction
// ask` serves: the same HTML with the base stylesheet and the bridge put in.
// A decision page built to disk is checked as a file. It used to be checked
// in its 'ask' form, so a 900px canvas the base stylesheet happens to shrink
// passed, and the file on disk scrolled 558px sideways on a phone.
export function deliveredHtml(html, { delivery }) {
  return delivery === 'ask' ? buildPage(html, CHECK_REQUEST) : html
}

// kind: 'decision' when the page is being asked (the whole interaction
// contract applies), 'auto' when building (a page with `data-mp-submit` is a
// decision page, anything else a report). delivery: see deliveredHtml;
// asking means 'ask', anything else 'file'.
export async function validatePage(source, {
  kind = 'auto', browser = true, filename, delivery = kind === 'decision' ? 'ask' : 'file',
} = {}) {
  const html = inlineKit(source)
  const decision = kind === 'decision' || /data-mp-submit/.test(html)

  const contract = checkPage(html)
  const keep = (m) => decision || !DECISION_ONLY.test(m)
  // `broken`: the page would not work (contract, fetched resources) — never
  // waived. `looks`: it works but does not show its answer — waived by
  // MP_VISUAL_CHECK=warn.
  const broken = contract.problems.filter(keep)
  const warnings = contract.warnings.filter(keep).filter((w) => !/no main subject/.test(w))
  const visual = checkVisual(html)
  const looks = [...visual.problems]

  let sectionBudgets = {}
  let checked = 'not run: fix the problems above first'
  if (!broken.length && !(looks.length && visualBlocks())) {
    if (!browser) checked = 'skipped: --no-browser'
    else {
      const r = await checkInBrowser(deliveredHtml(html, { delivery }), {
        expectSubject: visual.subject, bridge: delivery === 'ask', filename,
      })
      if (r.skipped) checked = `skipped: ${r.skipped}`
      else {
        checked = 'checked at 390×844 and 1280×800'
        sectionBudgets = r.sectionBudgets
        broken.push(...r.problems)
        looks.push(...r.looks)
        warnings.push(...r.warnings)
      }
    }
  }
  if (/^skipped/.test(checked)) {
    warnings.push('not checked in a browser: layout, what is visible on the first screen, caption and prose limits, '
      + 'and every resource the page would load. Only the structure was checked')
  }
  const blockingLooks = visualBlocks() ? looks : []
  if (!visualBlocks()) warnings.push(...looks)
  const problems = [...broken, ...blockingLooks]

  return { ok: problems.length === 0, html, decision, problems, broken, looks: blockingLooks, warnings, browser: checked, sectionBudgets }
}

export async function buildPageFile(src, { out = null, browser = true } = {}) {
  const file = resolve(src)
  const source = readFileSync(file, 'utf8')
  const target = out ? resolve(out) : builtPath(file)
  if (target === file) throw new Error(`${file} would overwrite its own source; name it <name>.src.html or pass --out`)

  const r = await validatePage(source, { kind: 'auto', browser, filename: basename(target) })
  if (r.ok) {
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, r.html, 'utf8')
  }
  return {
    ok: r.ok,
    source: file,
    out: r.ok ? target : null,
    decision: r.decision,
    problems: r.problems,
    warnings: r.warnings,
    browser: r.browser,
    sectionBudgets: r.sectionBudgets,
  }
}
