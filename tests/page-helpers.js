// Shared by the page tests: a temp state dir, the real CLI, page fixtures,
// and — when there is one — a real Chromium and a pixel reader.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import zlib from 'node:zlib'
import { checkInBrowser } from '../src/page-browser.js'
import { findBrowserExecutable } from '../src/browser.js'

export const BIN = fileURLToPath(new URL('../src/bin.js', import.meta.url))
export const EXAMPLES = fileURLToPath(new URL('../docs/superpowers/examples/', import.meta.url))

export function workspace(name) {
  const state = mkdtempSync(join(tmpdir(), `mp-${name}-state-`))
  const root = mkdtempSync(join(tmpdir(), `mp-${name}-`))
  const dir = (sub) => { const d = join(root, sub); mkdirSync(d, { recursive: true }); return d }
  const file = (sub, name, html) => { const f = join(dir(sub), name); writeFileSync(f, html, 'utf8'); return f }
  const mp = (args, { env = {}, timeoutMs = 60_000 } = {}) => new Promise((resolve) => {
    const child = spawn(process.execPath, [BIN, ...args], { env: { ...process.env, MP_STATE_DIR: state, ...env }, windowsHide: true })
    let stdout = ''
    let stderr = ''
    let killed = false
    child.stdout.setEncoding('utf8').on('data', (d) => { stdout += d })
    child.stderr.setEncoding('utf8').on('data', (d) => { stderr += d })
    const timer = setTimeout(() => { killed = true; child.kill('SIGKILL') }, timeoutMs)
    child.on('close', (status) => { clearTimeout(timer); resolve({ status, stdout, stderr, killed }) })
  })
  const cleanup = () => { rmSync(state, { recursive: true, force: true }); rmSync(root, { recursive: true, force: true }) }
  return { state, root, dir, file, mp, cleanup }
}

export const HEAD = '<!doctype html>\n<html lang="zh"><head><meta charset="utf-8">'
  + '<meta name="viewport" content="width=device-width, initial-scale=1">'
export const KIT = '<link rel="stylesheet" href="mp-kit.css" data-mp-kit>'
export const page = (body, { kit = true, head = '' } = {}) => `${HEAD}${kit ? KIT : ''}${head}</head><body>${body}</body></html>`
export const SVG = '<svg width="200" height="80" viewBox="0 0 200 80"><rect width="200" height="80" fill="#ccc"/></svg>'
export const FIG = `<figure><figcaption>两条路</figcaption>${SVG}</figure>`
export const FORM = '<label><input type="radio" name="d" value="once" required> 仅这一次</label>'
  + '<button data-mp-submit>提交</button><p data-mp-receipt hidden></p>'
export const GOOD = page(`<h1>只有拿不准的申请才需要你确认</h1>${FIG}`)

// A solid PNG of a known size and colour, as a data: URI or bytes.
export function png(w, h, [r, g, b] = [0x88, 0x88, 0x88]) {
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length)
    const body = Buffer.concat([Buffer.from(type), data])
    const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(body))
    return Buffer.concat([len, body, crc])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2
  const row = Buffer.concat([Buffer.from([0]), ...Array.from({ length: w }, () => Buffer.from([r, g, b]))])
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(Buffer.concat(Array.from({ length: h }, () => row)))), chunk('IEND', Buffer.alloc(0))])
}
export const dataUri = (buf) => `data:image/png;base64,${buf.toString('base64')}`
export const BLUE = [0, 0, 255]
export const near = (a, b) => a.every((v, k) => Math.abs(v - b[k]) <= 24)

// null when a Chromium is available, else why not.
export async function browserMissing() {
  const probe = await checkInBrowser(GOOD)
  return probe.skipped ?? null
}
export async function launch() {
  const { chromium } = await import('playwright')
  const exe = findBrowserExecutable()
  return chromium.launch(exe ? { executablePath: exe } : {})
}
export async function open(browser, url, { width = 390, height = 844, javaScriptEnabled = true } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, javaScriptEnabled, deviceScaleFactor: 1 })
  const tab = await ctx.newPage()
  const errors = []
  tab.on('pageerror', (e) => errors.push(e.message))
  await tab.goto(url.startsWith('http') ? url : pathToFileURL(url).href)
  await tab.waitForTimeout(250)
  return { tab, errors }
}
// The colour painted at the centre of an element, from a 1×1 screenshot
// (for one pixel every PNG filter leaves the bytes as they are).
export async function colorAt(tab, selector) {
  const box = await tab.locator(selector).boundingBox()
  if (!box) throw new Error(`${selector} has no box`)
  const shot = await tab.screenshot({ clip: { x: Math.floor(box.x + box.width / 2), y: Math.floor(box.y + box.height / 2), width: 1, height: 1 } })
  let i = 8
  const idat = []
  while (i < shot.length) {
    const len = shot.readUInt32BE(i)
    if (shot.toString('ascii', i + 4, i + 8) === 'IDAT') idat.push(shot.subarray(i + 8, i + 8 + len))
    i += 12 + len
  }
  const row = zlib.inflateSync(Buffer.concat(idat))
  return [row[1], row[2], row[3]]
}
