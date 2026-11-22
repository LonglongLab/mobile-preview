import {
  copyFileSync, existsSync, mkdirSync, readdirSync, rmSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath, pathToFileURL } from 'node:url'

const DEFAULT_SOURCE = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'plugins', 'mobile-preview')
const DEFAULT_DEST = join(homedir(), '.gemini', 'config', 'plugins', 'mobile-preview')

function parseArgs(argv) {
  let source = DEFAULT_SOURCE
  let dest = DEFAULT_DEST
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg.startsWith('--source=')) source = resolve(arg.slice('--source='.length))
    else if (arg === '--source' && argv[i + 1]) source = resolve(argv[++i])
    else if (arg.startsWith('--dest=')) dest = resolve(arg.slice('--dest='.length))
    else if (arg === '--dest' && argv[i + 1]) dest = resolve(argv[++i])
    else throw new Error(`Unknown or incomplete argument: ${arg}`)
  }
  return { source, dest }
}

export function installAntigravityPlugin({
  source = DEFAULT_SOURCE,
  dest = DEFAULT_DEST,
} = {}) {
  const srcRoot = resolve(source)
  const dstRoot = resolve(dest)

  const srcHooksDir = join(srcRoot, 'hooks')
  const hookModules = readdirSync(srcHooksDir)
    .filter((name) => name.endsWith('.mjs'))
    .sort()

  const files = [
    ['plugin.json', 'plugin.json'],
    ['hooks.json', 'hooks.json'],
    ...hookModules.map((name) => [join('hooks', name), join('hooks', name)]),
    [join('scripts', 'check-prerequisites.mjs'), join('scripts', 'check-prerequisites.mjs')],
    [join('skills', 'mobile-preview', 'SKILL.md'), join('skills', 'mobile-preview', 'SKILL.md')],
  ]

  for (const [relSrc] of files) {
    const absSrc = join(srcRoot, relSrc)
    if (!existsSync(absSrc)) {
      throw new Error(`Missing source file: ${absSrc}`)
    }
  }

  const copied = []
  for (const [relSrc, relDst] of files) {
    const absSrc = join(srcRoot, relSrc)
    const absDst = join(dstRoot, relDst)
    mkdirSync(dirname(absDst), { recursive: true })
    copyFileSync(absSrc, absDst)
    copied.push(relDst.replaceAll('\\', '/'))
  }

  const dstHooksDir = join(dstRoot, 'hooks')
  const expectedHooks = new Set(hookModules)
  const removed = []
  if (existsSync(dstHooksDir)) {
    for (const name of readdirSync(dstHooksDir)) {
      if (name.endsWith('.mjs') && !expectedHooks.has(name)) {
        rmSync(join(dstHooksDir, name), { force: true })
        removed.push(`hooks/${name}`)
      }
    }
  }

  return { source: srcRoot, dest: dstRoot, copied, removed }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const opts = parseArgs(process.argv.slice(2))
    const result = installAntigravityPlugin(opts)
    console.log(`Installed Antigravity mobile-preview plugin -> ${result.dest}`)
    console.log(`Synced (${result.copied.length}): ${result.copied.join(', ')}`)
    if (result.removed.length) {
      console.log(`Removed stale (${result.removed.length}): ${result.removed.join(', ')}`)
    }
  } catch (err) {
    console.error(err.message)
    process.exit(1)
  }
}
