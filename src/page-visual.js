// Whether a page shows its answer instead of writing it out.
//
// The rules (a conclusion on the first screen, a figure under it, captions
// and labels short, little open prose) are judged in Chromium, on the real
// DOM of the page as delivered: see page-browser.js. Chromium knows what is
// folded, hidden, off screen or removed by a script; a reading of the source
// does not, and every attempt here to approximate it was another way to be
// wrong.
//
// What stays here is what the source alone settles, for when no browser is
// available: there is an <h1>, and something is drawn.
//
// The thresholds are the starting values from
// docs/superpowers/plans/2026-11-21-visual-delivery.md.

export const LIMITS = {
  conclusion: 40, // the <h1>: one sentence that is the answer
  caption: 40, // a <figcaption>: the figure's one claim
  label: 12, // a node in <mp-flow>
  nodes: 6, // main nodes per <mp-flow>
  section: 120, // unfolded prose per section
  beforeFigure: 80, // prose between the top of the page and the first figure
}

export const DRAWN_SELECTOR = 'figure, svg, mp-flow, mp-compare, mp-bars, mp-ratio, mp-cases'
const DRAWN = /<(?:figure|svg|mp-flow|mp-compare|mp-bars|mp-ratio|mp-cases)\b/gi

// What the reader can never see, whatever the layout.
const unseen = (html) => String(html ?? '')
  .replace(/<!--[\s\S]*?-->/g, ' ')
  .replace(/<(script|style|template|noscript|title)\b[\s\S]*?<\/\1>/gi, ' ')

export function checkVisual(html) {
  const s = unseen(html)
  const problems = []
  if (!/<h1\b/i.test(s)) problems.push('no `<h1>`: open the page with one sentence that states the conclusion, not the topic')
  const drawn = (s.match(DRAWN) || []).length
  if (!drawn) {
    problems.push('nothing is drawn: no `<figure>`, `<svg>` or `<mp-…>` figure. A page exists to show what chat '
      + 'cannot: draw the branches, the before and after, the numbers. If nothing can be drawn, keep it in chat')
  }
  return { ok: problems.length === 0, problems, warnings: [], drawn }
}
