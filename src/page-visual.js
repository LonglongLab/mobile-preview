import { parse } from 'parse5'

export const LIMITS = {
  conclusion: 40, // the <h1>: one sentence that is the answer
  caption: 40, // a <figcaption>: the figure's one claim
  label: 12, // a node in <mp-flow>
  nodes: 6, // main nodes per <mp-flow>
  section: 120, // unfolded prose per section
  beforeSubject: 80, // prose between the top of the page and the first subject
}

const subjects = new Set(['figure', 'svg', 'mp-flow', 'mp-compare', 'mp-bars', 'mp-ratio', 'mp-cases', 'table', 'ul', 'ol'])
export const SUBJECT_SELECTOR = [...subjects].join(', ')

// Source presence only. Chromium checks what remains on screen after rendering.
export function checkVisual(html) {
  let heading = false
  let subject = false
  const pending = [parse(String(html ?? ''))]
  while (pending.length && !(heading && subject)) {
    const node = pending.pop()
    heading ||= node.tagName === 'h1'
    subject ||= subjects.has(node.tagName)
    if (node.childNodes && !['template', 'noscript', 'script', 'style'].includes(node.tagName)) {
      for (const child of node.childNodes) pending.push(child)
    }
  }
  const problems = []
  if (!heading) problems.push('no `<h1>`: open with the conclusion or decision')
  if (!subject) problems.push('no main subject: use a figure, a compact table or a short list')
  return { ok: problems.length === 0, problems, subject }
}
