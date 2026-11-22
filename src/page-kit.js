import { parse } from 'parse5'

// The shared figure kit for mp pages: decision pages and HTML reports.
//
// A page is still written by the model, freely, as plain HTML and inline SVG.
// What the kit takes off its hands is the part that kept going wrong when
// every page drew everything from scratch: a palette and Chinese typography
// that hold up on a phone and on a monitor, and the figures that come up
// again and again — a branching flow whose paths light up, a side-by-side
// comparison, bars, a ratio that always shows its denominator, small
// multiples, and evidence folded away until asked for.
//
// A page opts in with `<link rel="stylesheet" href="mp-kit.css" data-mp-kit>`
// or simply by using one of the `<mp-…>` elements; `inlineKit` then puts the
// CSS and JS into the file itself, so what reaches the phone is still one
// self-contained page with nothing to fetch.
//
// The JS is ES5 with no template literals and no custom element classes, for
// the same reason as the bridge: it is embedded in a template literal here
// and runs on whatever browser the phone has. Every component degrades to
// readable markup when the script does not run.
//
// Written up in docs/superpowers/plans/2026-11-21-visual-delivery.md.

export const KIT_TAGS = ['mp-flow', 'mp-compare', 'mp-bars', 'mp-ratio', 'mp-cases', 'mp-evidence']

export const KIT_CSS = `
:root{
  --mp-content-width:46rem;
  --mp-bg:#faf9f6;--mp-fg:#1d1c1a;--mp-muted:#68645c;--mp-rule:#dcd7cc;--mp-card:#fff;--mp-soft:#f1eee7;
  --mp-accent:#2c56c9;--mp-ok:#1e7a4c;--mp-ask:#a35a00;--mp-stop:#b4261c;--mp-ai:#5a49b3;
  --mp-font:-apple-system,"SF Pro Text","PingFang SC","Hiragino Sans GB","Noto Sans SC","Microsoft YaHei",sans-serif;
  --mp-mono:ui-monospace,"SF Mono",Menlo,Consolas,monospace;
  color-scheme:light dark;
}
@media (prefers-color-scheme:dark){:root{
  --mp-bg:#161513;--mp-fg:#ecebe7;--mp-muted:#a29d93;--mp-rule:#3b3833;--mp-card:#1f1e1b;--mp-soft:#2a2824;
  --mp-accent:#7ea2ff;--mp-ok:#5cc28c;--mp-ask:#e6a143;--mp-stop:#ff7a70;--mp-ai:#a99bff;
}}
html{-webkit-text-size-adjust:100%}
html body{background:var(--mp-bg);color:var(--mp-fg);font:16px/1.65 var(--mp-font);margin:0 auto;padding:20px 16px 48px;overflow-wrap:anywhere;line-break:strict}
html body:not([data-mp-layout="full"]){max-width:var(--mp-content-width)}
*,*::before,*::after{box-sizing:border-box}
img,video,canvas{max-width:100%;height:auto}
h1{font-size:clamp(1.35rem,4.8vw,1.8rem);line-height:1.3;margin:.2rem 0 .6rem}
h2{font-size:1.1rem;line-height:1.4;margin:1.8rem 0 .5rem}
p{margin:.4rem 0}
.mp-lede{color:var(--mp-muted);margin:0 0 1rem}
code,kbd{font-family:var(--mp-mono);font-size:.9em;background:var(--mp-soft);padding:.05em .3em;border-radius:4px}
figure{margin:1rem 0 1.4rem;padding:14px;border:1px solid var(--mp-rule);border-radius:14px;background:var(--mp-card)}
figure>figcaption{font-weight:600;line-height:1.45;margin:0 0 .75rem}
figure>figcaption:last-child{margin:.75rem 0 0}
figure svg{max-width:100%;height:auto;display:block}
[tone="ok"]{--mp-tone:var(--mp-ok)}[tone="ask"]{--mp-tone:var(--mp-ask)}[tone="stop"]{--mp-tone:var(--mp-stop)}[tone="ai"]{--mp-tone:var(--mp-ai)}
mp-flow,mp-compare,mp-bars,mp-ratio,mp-cases,mp-evidence,mp-side,mp-bar,mp-node{display:block}
mp-flow{position:relative;padding:2px 0}
mp-flow .mp-flow-rows{position:relative}
mp-flow .mp-flow-row{display:flex;flex-wrap:nowrap;justify-content:center;gap:8px;margin:0 0 46px;position:relative;z-index:1}
mp-flow .mp-flow-row:last-of-type{margin-bottom:0}
mp-node{flex:1 1 0;min-width:0;max-width:13rem;min-height:46px;padding:8px 10px;display:flex;align-items:center;justify-content:center;gap:6px;text-align:center;font-size:14px;line-height:1.35;background:var(--mp-card);border:2px solid var(--mp-tone,var(--mp-rule));border-radius:10px;transition:opacity .2s,box-shadow .2s}
mp-node[tone="ask"]{border-style:dashed}
mp-node[tone="ai"]{border-style:dotted;border-width:3px}
mp-node[tone="stop"]{border-width:3px;border-radius:4px}
mp-node .mp-glyph{font-weight:700;color:var(--mp-tone,var(--mp-muted))}
mp-flow svg.mp-edges{position:absolute;left:0;top:0;width:100%;height:100%;overflow:visible;pointer-events:none;z-index:0}
mp-flow svg.mp-edges path{fill:none;stroke:var(--mp-muted);stroke-opacity:.55;stroke-width:2;transition:stroke .2s,opacity .2s}
mp-flow .mp-edge-label{position:absolute;z-index:2;transform:translate(-50%,-50%);font-size:12px;line-height:1.2;padding:1px 6px;border-radius:999px;background:var(--mp-card);color:var(--mp-muted);white-space:nowrap;pointer-events:none;transition:color .2s,opacity .2s}
mp-flow.mp-tracing mp-node{opacity:.32}
mp-flow.mp-tracing mp-node.mp-on{opacity:1;box-shadow:0 0 0 3px var(--mp-soft),0 0 0 5px var(--mp-accent)}
mp-flow.mp-tracing svg.mp-edges path{opacity:.25}
mp-flow.mp-tracing svg.mp-edges path.mp-on{opacity:1;stroke:var(--mp-accent);stroke-opacity:1;stroke-width:3}
mp-flow.mp-tracing .mp-edge-label{opacity:.35}
mp-flow.mp-tracing .mp-edge-label.mp-on{opacity:1;color:var(--mp-accent);font-weight:600}
mp-flow .mp-flow-cases{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 14px}
mp-flow .mp-flow-cases button{min-height:40px;padding:6px 12px;border:1px solid var(--mp-rule);border-radius:999px;background:var(--mp-soft);color:var(--mp-fg);font:14px/1.2 var(--mp-font);cursor:pointer}
mp-flow .mp-flow-cases button[aria-pressed="true"]{background:var(--mp-accent);border-color:var(--mp-accent);color:#fff}
mp-flow .mp-flow-note{margin:14px 0 0;font-size:14px;color:var(--mp-muted)}
mp-flow .mp-flow-note:empty{display:none}
mp-case{display:none}

mp-compare{display:grid;grid-template-columns:repeat(auto-fit,minmax(13rem,1fr));gap:10px}
mp-side{padding:12px;border:2px solid var(--mp-tone,var(--mp-rule));border-radius:10px;background:var(--mp-card);font-size:15px}
mp-side[tone="stop"]{border-style:dashed}
mp-side[label]::before{content:attr(label);display:block;font-size:13px;font-weight:700;color:var(--mp-tone,var(--mp-muted));margin:0 0 6px}
mp-compare mark{background:var(--mp-soft);color:inherit;padding:0 .2em;border-radius:3px;box-shadow:inset 0 -2px 0 var(--mp-ask)}

mp-bars{display:grid;gap:8px}
mp-bar{display:grid;grid-template-columns:minmax(5rem,32%) 1fr auto;align-items:center;gap:8px;font-size:14px}
mp-bar .mp-bar-track{height:14px;border-radius:7px;background:var(--mp-soft);overflow:hidden}
mp-bar .mp-bar-fill{display:block;height:100%;border-radius:7px;background:var(--mp-tone,var(--mp-accent))}
mp-bar .mp-bar-value{font-variant-numeric:tabular-nums;color:var(--mp-muted)}

mp-ratio{padding:6px 0}
mp-ratio .mp-ratio-head{display:flex;justify-content:space-between;align-items:baseline;gap:8px;font-size:14px;margin:0 0 6px}
mp-ratio .mp-ratio-num{font-weight:700;font-variant-numeric:tabular-nums;font-size:16px}
mp-ratio .mp-ratio-dots{display:flex;flex-wrap:wrap;gap:4px}
mp-ratio .mp-dot{width:14px;height:14px;border-radius:50%;border:2px solid var(--mp-tone,var(--mp-accent))}
mp-ratio .mp-dot.mp-hit{background:var(--mp-tone,var(--mp-accent))}
mp-ratio .mp-ratio-track{height:14px;border-radius:7px;background:var(--mp-soft);overflow:hidden}
mp-ratio .mp-ratio-fill{height:100%;background:var(--mp-tone,var(--mp-accent))}
mp-ratio .mp-ratio-note{font-size:12px;color:var(--mp-muted);margin:4px 0 0}
mp-ratio:not([data-mp-kit-ready])::before{content:attr(label) " " attr(n) "/" attr(of);display:block;font-size:14px}
mp-bar:not([data-mp-kit-ready])::after{content:" " attr(value) attr(unit);color:var(--mp-muted)}

mp-cases{display:grid;grid-template-columns:repeat(auto-fit,minmax(10rem,1fr));gap:10px}
mp-cases>*{margin:0}

details.mp-evidence,mp-evidence{margin:.8rem 0;border:1px solid var(--mp-rule);border-radius:10px;background:var(--mp-card);font-size:15px}
details.mp-evidence>summary{cursor:pointer;padding:10px 12px;font-weight:600}
details.mp-evidence>.mp-evidence-body{padding:0 12px 12px}
.mp-kind{display:inline-block;font-size:12px;font-weight:700;padding:0 6px;margin-right:6px;border-radius:4px;border:1px solid currentColor;color:var(--mp-muted)}
.mp-kind[data-kind="观察"]{color:var(--mp-ok)}.mp-kind[data-kind="推断"]{color:var(--mp-ask)}.mp-kind[data-kind="示例"]{color:var(--mp-ai)}
`
export const KIT_JS = `
(function () {
  'use strict'
  var GLYPH = { ok: '\\u2713', ask: '?', stop: '\\u2715', ai: '\\u25c7' }
  var SVGNS = 'http://www.w3.org/2000/svg'
  var seq = 0

  function all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)) }
  function kids(el, tag) {
    return Array.prototype.slice.call(el.children).filter(function (c) { return c.tagName.toLowerCase() === tag })
  }
  function num(v, d) { var n = parseFloat(v); return isFinite(n) ? n : d }
  function words(v) { return String(v || '').split(/\\s+/).filter(Boolean) }
  function make(tag, cls, text) {
    var el = document.createElement(tag)
    if (cls) el.className = cls
    if (text != null) el.textContent = text
    return el
  }

  // ---- mp-flow: rows by depth along the "from" links, edges drawn over them ----
  function flow(root) {
    var nodes = kids(root, 'mp-node')
    var byId = {}
    nodes.forEach(function (n) {
      if (!n.id) { seq += 1; n.id = 'mp-node-' + seq }
      byId[n.id] = n
    })
    var level = {}
    function depth(n, seen) {
      if (level[n.id] != null) return level[n.id]
      if (seen[n.id]) return 0
      seen[n.id] = true
      var d = 0
      words(n.getAttribute('from')).forEach(function (p) { if (byId[p]) d = Math.max(d, depth(byId[p], seen) + 1) })
      level[n.id] = d
      return d
    }
    nodes.forEach(function (n) { depth(n, {}) })

    var cases = kids(root, 'mp-case')
    var bar = null
    if (cases.length) {
      bar = make('div', 'mp-flow-cases')
      bar.setAttribute('role', 'group')
      bar.setAttribute('aria-label', root.getAttribute('cases-label') || '\\u70b9\\u4e00\\u4e2a\\u4f8b\\u5b50')
    }
    var note = make('p', 'mp-flow-note')
    note.setAttribute('aria-live', 'polite')

    var rows = make('div', 'mp-flow-rows')
    var max = 0
    nodes.forEach(function (n) { max = Math.max(max, level[n.id]) })
    var rowEls = []
    for (var i = 0; i <= max; i += 1) { rowEls.push(make('div', 'mp-flow-row')); rows.appendChild(rowEls[i]) }
    nodes.forEach(function (n) {
      var tone = n.getAttribute('tone')
      if (tone && GLYPH[tone] && !n.querySelector('.mp-glyph')) {
        var g = make('span', 'mp-glyph', GLYPH[tone])
        g.setAttribute('aria-hidden', 'true')
        n.insertBefore(g, n.firstChild)
      }
      rowEls[level[n.id]].appendChild(n)
    })
    var svg = document.createElementNS(SVGNS, 'svg')
    svg.setAttribute('class', 'mp-edges')
    svg.setAttribute('aria-hidden', 'true')
    rows.appendChild(svg)
    if (bar) root.appendChild(bar)
    root.appendChild(rows)
    root.appendChild(note)
    var edges = []
    nodes.forEach(function (n) {
      words(n.getAttribute('from')).forEach(function (p) {
        if (!byId[p]) return
        var path = document.createElementNS(SVGNS, 'path')
        svg.appendChild(path)
        var label = null
        var verb = n.getAttribute('verb')
        // One label per node: it sits above the node, so a second incoming
        // edge would only stack the same verb on top of the first.
        if (verb && !n.getAttribute('data-mp-labelled')) {
          n.setAttribute('data-mp-labelled', '1')
          label = make('span', 'mp-edge-label', verb)
          rows.appendChild(label)
        }
        edges.push({ from: p, to: n.id, path: path, label: label })
      })
    })

    function draw() {
      var box = rows.getBoundingClientRect()
      edges.forEach(function (e) {
        var a = byId[e.from].getBoundingClientRect()
        var b = byId[e.to].getBoundingClientRect()
        var x1 = a.left + a.width / 2 - box.left
        var y1 = a.bottom - box.top
        var x2 = b.left + b.width / 2 - box.left
        var y2 = b.top - box.top
        var my = (y1 + y2) / 2
        e.path.setAttribute('d', 'M' + x1 + ' ' + y1 + ' C' + x1 + ' ' + my + ' ' + x2 + ' ' + my + ' ' + x2 + ' ' + y2)
        // Just above the node it leads to: siblings are spread out there,
        // while at the midpoint every label of a fan-out lands on the others.
        if (e.label) { e.label.style.left = x2 + 'px'; e.label.style.top = (y2 - 12) + 'px' }
      })
    }

    function trace(ids, text, button) {
      var on = {}
      ids.forEach(function (id) { on[id] = true })
      root.classList.add('mp-tracing')
      nodes.forEach(function (n) { n.classList.toggle('mp-on', Boolean(on[n.id])) })
      var into = {}
      edges.forEach(function (e) {
        var lit = false
        for (var i = 0; i + 1 < ids.length; i += 1) if (ids[i] === e.from && ids[i + 1] === e.to) lit = true
        e.path.classList.toggle('mp-on', lit)
        if (lit) into[e.to] = true
      })
      edges.forEach(function (e) { if (e.label) e.label.classList.toggle('mp-on', Boolean(into[e.to])) })
      note.textContent = text || ''
      if (bar) all('button', bar).forEach(function (b) { b.setAttribute('aria-pressed', b === button ? 'true' : 'false') })
    }

    cases.forEach(function (c, i) {
      var b = make('button', null, c.textContent.replace(/\\s+/g, ' ').trim())
      b.type = 'button'
      b.setAttribute('aria-pressed', 'false')
      b.addEventListener('click', function () {
        trace(words(c.getAttribute('path')), c.getAttribute('note') || '', b)
      })
      bar.appendChild(b)
      if (i === 0 && root.hasAttribute('autoplay')) b.click()
    })

    draw()
    if (window.ResizeObserver) new ResizeObserver(draw).observe(rows)
    else window.addEventListener('resize', draw)
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(draw)
  }

  function compare() { /* labels come from CSS: mp-side[label]::before */ }

  function bars(root) {
    var list = kids(root, 'mp-bar')
    var top = num(root.getAttribute('max'), 0)
    list.forEach(function (b) { top = Math.max(top, num(b.getAttribute('max'), 0), num(b.getAttribute('value'), 0)) })
    list.forEach(function (b) {
      var v = num(b.getAttribute('value'), 0)
      var label = make('span', 'mp-bar-label', b.textContent.replace(/\\s+/g, ' ').trim())
      var track = make('span', 'mp-bar-track')
      var fill = make('span', 'mp-bar-fill')
      fill.style.width = (top > 0 ? Math.max(0, Math.min(100, v / top * 100)) : 0) + '%'
      track.appendChild(fill)
      var value = make('span', 'mp-bar-value', (b.getAttribute('value') || '0') + (b.getAttribute('unit') || ''))
      b.textContent = ''
      b.setAttribute('role', 'img')
      b.setAttribute('aria-label', label.textContent + ' ' + value.textContent)
      b.appendChild(label)
      b.appendChild(track)
      b.appendChild(value)
    })
  }
  function ratio(r) {
    var n = Math.max(0, Math.round(num(r.getAttribute('n'), 0)))
    var of = Math.max(0, Math.round(num(r.getAttribute('of'), 0)))
    var label = r.getAttribute('label') || r.textContent.replace(/\\s+/g, ' ').trim()
    r.textContent = ''
    var head = make('div', 'mp-ratio-head')
    head.appendChild(make('span', 'mp-ratio-label', label))
    head.appendChild(make('span', 'mp-ratio-num', n + '/' + of))
    r.appendChild(head)
    r.setAttribute('role', 'img')
    r.setAttribute('aria-label', label + ' ' + n + '/' + of)
    if (of > 0 && of <= 60) {
      var dots = make('div', 'mp-ratio-dots')
      dots.setAttribute('aria-hidden', 'true')
      for (var i = 0; i < of; i += 1) dots.appendChild(make('span', 'mp-dot' + (i < n ? ' mp-hit' : '')))
      r.appendChild(dots)
    } else if (of > 0) {
      var track = make('div', 'mp-ratio-track')
      var fill = make('div', 'mp-ratio-fill')
      fill.style.width = Math.min(100, n / of * 100) + '%'
      track.appendChild(fill)
      r.appendChild(track)
    }
    var note = r.getAttribute('note')
    if (note) r.appendChild(make('p', 'mp-ratio-note', note))
  }

  function evidence(e) {
    var d = document.createElement('details')
    d.className = 'mp-evidence'
    if (e.hasAttribute('open')) d.open = true
    var s = document.createElement('summary')
    var kind = e.getAttribute('kind')
    if (kind) {
      var k = make('span', 'mp-kind', kind)
      k.setAttribute('data-kind', kind)
      s.appendChild(k)
    }
    s.appendChild(document.createTextNode(e.getAttribute('title') || '\\u8bc1\\u636e'))
    var body = make('div', 'mp-evidence-body')
    while (e.firstChild) body.appendChild(e.firstChild)
    d.appendChild(s)
    d.appendChild(body)
    e.parentNode.replaceChild(d, e)
  }

  function each(sel, fn) {
    all(sel).forEach(function (el) {
      if (el.getAttribute('data-mp-kit-ready')) return
      el.setAttribute('data-mp-kit-ready', '1')
      try { fn(el) } catch (err) { if (window.console) console.error('mp-kit ' + sel, err) }
    })
  }

  function start() {
    each('mp-evidence', evidence)
    each('mp-compare', compare)
    each('mp-bars', bars)
    each('mp-ratio', ratio)
    each('mp-flow', flow)
    document.documentElement.setAttribute('data-mp-kit-ready', '1')
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start)
  else start()
})()
`

const KIT_TAG = new RegExp(`<(?:${KIT_TAGS.join('|')})\\b`, 'i')
// parse5 supplies source locations so the author’s HTML never needs to be
// serialized. A template's contents live in a separate DocumentFragment.
function kitLocations(html) {
  const document = parse(html, { sourceCodeLocationInfo: true })
  const found = { links: [], style: false, script: false, head: null, body: null, doctypeEnd: 0 }
  const visit = (node) => {
    const loc = node.sourceCodeLocation
    if (node.nodeName === '#documentType' && loc) found.doctypeEnd = loc.endOffset
    if (node.namespaceURI === 'http://www.w3.org/1999/xhtml') {
      if (node.tagName === 'template') return
      if (node.tagName === 'head') found.head = loc
      if (node.tagName === 'body') found.body = loc
      if (loc && node.attrs.some((a) => a.name === 'data-mp-kit')) {
        if (node.tagName === 'link') found.links.push(loc)
        if (node.tagName === 'style') found.style = true
        if (node.tagName === 'script') found.script = true
      }
    }
    for (const child of node.childNodes ?? []) visit(child)
  }
  visit(document)
  return found
}

export function usesKit(html) {
  const s = String(html ?? '')
  if (KIT_TAG.test(s)) return true
  if (!/data-mp-kit/i.test(s)) return false
  const { links, style, script } = kitLocations(s)
  return links.length > 0 || style || script
}

export function inlineKit(html) {
  const s = String(html ?? '')
  if (!KIT_TAG.test(s) && !/data-mp-kit/i.test(s)) return s
  const { links, style, script, head, body, doctypeEnd } = kitLocations(s)
  if (!links.length && !style && !script && !KIT_TAG.test(s)) return s

  const css = `<style data-mp-kit>${KIT_CSS}</style>`
  const edits = links.map((loc, i) => ({
    start: loc.startOffset, end: loc.endOffset, value: !style && i === 0 ? css : '',
  }))
  if (!style && !links.length) {
    const at = head?.endTag?.startOffset ?? head?.startTag?.endOffset ?? body?.startTag?.startOffset ?? doctypeEnd
    edits.push({ start: at, end: at, value: css + '\n' })
  }
  if (!script) {
    const at = body?.endTag?.startOffset ?? s.length
    edits.push({ start: at, end: at, value: `<script data-mp-kit>${KIT_JS}</script>\n` })
  }
  let out = s
  for (const e of edits.sort((a, b) => b.start - a.start || b.end - a.end)) {
    out = out.slice(0, e.start) + e.value + out.slice(e.end)
  }
  return out
}
