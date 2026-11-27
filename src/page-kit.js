import { parse } from 'parse5'

// Optional pure-CSS base stylesheet for mp pages: decision pages and HTML reports.
//
// A page is written by the model as plain HTML, CSS, and inline SVG. Linking
// `<link rel="stylesheet" href="mp-kit.css" data-mp-kit>` opts into a responsive
// palette (light/dark `--mp-*` tokens), Chinese/Latin typography, and default
// styles for native tables, figures, and `<details>` — with zero JS and zero
// custom tags. `inlineKit` expands that `<link>` into an inline `<style>` so
// what reaches the phone remains one self-contained page with nothing to fetch.

export const KIT_CSS = `
:root{
  --mp-content-width:46rem;
  --mp-bg:#f8fafc;--mp-fg:#0f172a;--mp-muted:#64748b;--mp-rule:#e2e8f0;--mp-card:#ffffff;--mp-soft:#f1f5f9;
  --mp-accent:#2563eb;--mp-ok:#059669;--mp-ask:#d97706;--mp-stop:#e11d48;--mp-ai:#7c3aed;
  --mp-shadow:0 1px 2px rgba(15,23,42,.04),0 4px 12px rgba(15,23,42,.03);
  --mp-font:-apple-system,BlinkMacSystemFont,"SF Pro Text","Inter","PingFang SC","Hiragino Sans GB","Noto Sans SC","Microsoft YaHei",sans-serif;
  --mp-mono:ui-monospace,"SF Mono","JetBrains Mono",Menlo,Consolas,monospace;
  color-scheme:light dark;
}
@media (prefers-color-scheme:dark){:root{
  --mp-bg:#0b0f19;--mp-fg:#f1f5f9;--mp-muted:#94a3b8;--mp-rule:#243044;--mp-card:#111827;--mp-soft:#1e293b;
  --mp-accent:#60a5fa;--mp-ok:#34d399;--mp-ask:#fbbf24;--mp-stop:#fb7185;--mp-ai:#a78bfa;
  --mp-shadow:0 1px 2px rgba(0,0,0,.35),0 8px 20px rgba(0,0,0,.22);
}}
html{-webkit-text-size-adjust:100%}
html body{background:var(--mp-bg);color:var(--mp-fg);font:15.5px/1.68 var(--mp-font);-webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility;margin:0 auto;padding:28px 18px 56px;overflow-wrap:anywhere;line-break:strict}
html body:not([data-mp-layout="full"]){max-width:var(--mp-content-width)}
*,*::before,*::after{box-sizing:border-box}
img,video,canvas{max-width:100%;height:auto}
h1{font-size:clamp(1.38rem,4.6vw,1.82rem);font-weight:700;letter-spacing:-.022em;line-height:1.3;margin:.1rem 0 .6rem}
h2{font-size:1.08rem;font-weight:650;letter-spacing:-.015em;line-height:1.38;margin:2rem 0 .65rem}
p{margin:.45rem 0}
.mp-lede{color:var(--mp-muted);font-size:15px;margin:0 0 1.25rem}
code,kbd{font-family:var(--mp-mono);font-size:.86em;background:var(--mp-soft);padding:.08em .36em;border-radius:5px}
table{width:100%;border-collapse:separate;border-spacing:0;margin:1rem 0 1.5rem;background:var(--mp-card);border:1px solid var(--mp-rule);border-radius:14px;overflow:hidden;box-shadow:var(--mp-shadow);font-size:14px}
th,td{padding:12px 14px;text-align:left;vertical-align:top;border-bottom:1px solid var(--mp-rule)}
thead th{background:var(--mp-soft);color:var(--mp-muted);font-size:12.5px;font-weight:600;letter-spacing:.01em}
tbody th{font-weight:600;color:var(--mp-fg)}
tbody td{color:var(--mp-muted)}
tbody td strong,tbody td b,tbody td mark{color:var(--mp-fg);font-weight:600}
tbody tr:last-child td,tbody tr:last-child th{border-bottom:0}
mark{background:color-mix(in srgb,var(--mp-accent) 12%,transparent);color:var(--mp-fg);padding:.04em .3em;border-radius:4px}
figure{margin:1.1rem 0 1.5rem;padding:18px;border:1px solid var(--mp-rule);border-radius:16px;background:var(--mp-card);box-shadow:var(--mp-shadow)}
figure>figcaption{font-size:15.5px;font-weight:650;letter-spacing:-.012em;line-height:1.45;margin:0 0 1rem}
figure>figcaption:last-child{margin:.95rem 0 0}
figure svg{max-width:100%;height:auto;display:block}
details{margin:.65rem 0;padding:0 14px;border:1px solid var(--mp-rule);border-radius:12px;background:transparent;font-size:14px;color:var(--mp-muted)}
details[open]{padding-bottom:12px}
details>summary{cursor:pointer;margin:0 -14px;padding:11px 14px;font-weight:550;color:var(--mp-muted)}
details[open]>summary{color:var(--mp-fg)}
details code{color:var(--mp-fg)}
`

// parse5 supplies source locations so the author's HTML never needs to be
// serialized. A template's contents live in a separate DocumentFragment.
function kitLocations(html) {
  const document = parse(html, { sourceCodeLocationInfo: true })
  const found = { links: [], style: false }
  const visit = (node) => {
    const loc = node.sourceCodeLocation
    if (node.namespaceURI === 'http://www.w3.org/1999/xhtml') {
      if (node.tagName === 'template') return
      if (loc && node.attrs.some((a) => a.name === 'data-mp-kit')) {
        if (node.tagName === 'link') found.links.push(loc)
        if (node.tagName === 'style') found.style = true
      }
    }
    for (const child of node.childNodes ?? []) visit(child)
  }
  visit(document)
  return found
}

export function usesKit(html) {
  const s = String(html ?? '')
  if (!/data-mp-kit/i.test(s)) return false
  const { links, style } = kitLocations(s)
  return links.length > 0 || style
}

export function inlineKit(html) {
  const s = String(html ?? '')
  if (!/data-mp-kit/i.test(s)) return s
  const { links, style } = kitLocations(s)
  if (!links.length) return s

  const css = `<style data-mp-kit>${KIT_CSS}</style>`
  const edits = links.map((loc, i) => ({
    start: loc.startOffset, end: loc.endOffset, value: !style && i === 0 ? css : '',
  }))
  let out = s
  for (const e of edits.sort((a, b) => b.start - a.start || b.end - a.end)) {
    out = out.slice(0, e.start) + e.value + out.slice(e.end)
  }
  return out
}
