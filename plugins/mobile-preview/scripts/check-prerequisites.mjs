// The plugin ships separately from the CLI, so this script has to work both
// ways round: when the CLI is reachable it reuses the CLI's own checks (one
// source of truth, no drift), and when it is not — which is itself the most
// common finding — it says exactly that, with the command that fixes it.
//
// It used to report a bare `missing: mp.cmd` for every one of those cases,
// which sent people off reinstalling cloudflared when all they needed was
// `npm link`.

import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const WIN = process.platform === 'win32'
const MP_COMMAND = WIN ? 'mp.cmd' : 'mp'

function resolveCommand(name) {
  try {
    const out = execFileSync(WIN ? 'where.exe' : 'which', [name], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 10_000,
    })
    return out.split(/\r?\n/).find(Boolean)?.trim() || null
  } catch {
    return null
  }
}

// Keep this lookup in lockstep with src/tunnel.js. cloudflared is routinely
// installed somewhere that is not on PATH — a check that only asks PATH
// reports it missing while `mp start` uses it happily, and that contradiction
// has already cost a debugging session.
function resolveCloudflared() {
  const fromPath = resolveCommand('cloudflared')
  if (fromPath) return fromPath

  const candidates = [
    `${process.env.LOCALAPPDATA || ''}\\Microsoft\\WinGet\\Links\\cloudflared.exe`,
    'C:\\Program Files\\cloudflared\\cloudflared.exe',
    'C:\\Program Files (x86)\\cloudflared\\cloudflared.exe',
  ]
  return candidates.find((candidate) => candidate && existsSync(candidate)) || null
}

function globalNpmRoot() {
  try {
    const out = execFileSync(WIN ? 'npm.cmd' : 'npm', ['root', '-g'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 20_000,
      shell: WIN,
    })
    return out.trim() || null
  } catch {
    return null
  }
}

// Detached plugins can sit outside any project. Try the published name and
// the older npm link name locally, then under npm's global package directory.
const CLI_PACKAGES = ['mobile-preview-cli', 'mobile-preview']

async function loadDoctor() {
  const inCheckout = new URL('../../../src/doctor.js', import.meta.url)
  if (existsSync(inCheckout)) {
    try {
      return await import(inCheckout.href)
    } catch {
      // fall through
    }
  }

  for (const name of CLI_PACKAGES) {
    try {
      return await import(`${name}/doctor`)
    } catch {
      // Try the next location.
    }
  }

  const root = globalNpmRoot()
  if (!root) return null
  for (const name of CLI_PACKAGES) {
    const file = join(root, name, 'src', 'doctor.js')
    try {
      return await import(pathToFileURL(file).href)
    } catch {
      // Try the next location.
    }
  }

  return null
}

const doctor = await loadDoctor()

if (doctor) {
  const checks = doctor.runChecks()
  console.log(doctor.formatDoctor(checks))
  console.log('')
  console.log(doctor.LOCALHOST_HARDCODE_HINT)
  if (checks.some((c) => !c.ok && !c.optional)) process.exitCode = 1
} else {
  // No reachable CLI. Report that as the specific, actionable thing it is, and
  // still check the external tools so one run tells the whole story.
  const onPath = resolveCommand(MP_COMMAND)
  console.log(onPath
    ? `MISSING  mobile-preview: ${MP_COMMAND} is on PATH at ${onPath}, but its package could not be imported`
    : `MISSING  mobile-preview: ${MP_COMMAND} is not installed`)
  console.log('         fix: npm i -g mobile-preview-cli  (from a checkout: `npm install && npm link`)')

  const cloudflared = resolveCloudflared()
  console.log(cloudflared
    ? `ok       cloudflared: ${cloudflared}`
    : 'MISSING  cloudflared\n         fix: winget install --id Cloudflare.cloudflared')

  const ffmpeg = resolveCommand('ffmpeg')
  console.log(ffmpeg
    ? `ok       ffmpeg: ${ffmpeg}`
    : 'optional ffmpeg: not found — only `mp capture --video` needs it')

  if (WIN) {
    console.log('')
    console.log('On Windows PowerShell, `mp` resolves to the Move-ItemProperty alias — call `mp.cmd`.')
  }

  process.exitCode = 1
}
