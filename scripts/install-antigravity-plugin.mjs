import {
  copyFileSync, existsSync, mkdirSync, readdirSync, rmSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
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

function collectFiles(rootDir, baseDir = rootDir) {
  if (!existsSync(rootDir)) return []
  const out = []
  for (const entry of readdirSync(rootDir, { withFileTypes: true })) {
    const abs = join(rootDir, entry.name)
    if (entry.isDirectory()) out.push(...collectFiles(abs, baseDir))
    else if (entry.isFile()) out.push(relative(baseDir, abs).replaceAll('\\', '/'))
  }
  return out.sort()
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

  const skillRelDir = join('skills', 'mobile-preview')
  const skillFiles = collectFiles(join(srcRoot, skillRelDir))
    .map((rel) => join(skillRelDir, rel))

  const assetFiles = collectFiles(join(srcRoot, 'assets'))
    .map((rel) => join('assets', rel))

  const files = [
    ['plugin.json', 'plugin.json'],
    ['hooks.json', 'hooks.json'],
    ...assetFiles.map((rel) => [rel, rel]),
    ...hookModules.map((name) => [join('hooks', name), join('hooks', name)]),
    [join('scripts', 'check-prerequisites.mjs'), join('scripts', 'check-prerequisites.mjs')],
    ...skillFiles.map((rel) => [rel, rel]),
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

  const removed = []
  const dstHooksDir = join(dstRoot, 'hooks')
  const expectedHooks = new Set(hookModules)
  if (existsSync(dstHooksDir)) {
    for (const name of readdirSync(dstHooksDir)) {
      if (name.endsWith('.mjs') && !expectedHooks.has(name)) {
        rmSync(join(dstHooksDir, name), { force: true })
        removed.push(`hooks/${name}`)
      }
    }
  }

  const dstRefsDir = join(dstRoot, 'skills', 'mobile-preview', 'references')
  const expectedRefs = new Set(
    skillFiles
      .map((rel) => rel.replaceAll('\\', '/'))
      .filter((rel) => rel.startsWith('skills/mobile-preview/references/'))
      .map((rel) => rel.slice('skills/mobile-preview/references/'.length)),
  )
  if (existsSync(dstRefsDir)) {
    for (const name of collectFiles(dstRefsDir)) {
      if (!expectedRefs.has(name)) {
        rmSync(join(dstRefsDir, name), { force: true })
        removed.push(`skills/mobile-preview/references/${name}`)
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
