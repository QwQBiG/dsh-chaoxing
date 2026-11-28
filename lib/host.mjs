/**
 * Resolve a package that ships with the Harness rather than with this bundle.
 *
 * A profile-installed bundle lives in `~/.dsh/profiles/<name>/node_modules`, so a bare
 * `import '@deepseek-ai/schemastery'` cannot resolve: Node walks up from the bundle and never
 * reaches the application's own `node_modules`. Resolving through a known Harness manifest fixes
 * that without vendoring a copy. Returns null when nothing matches, so callers can degrade.
 */

import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import path from 'node:path'

function manifestCandidates() {
  const out = []
  const push = (value) => {
    if (value && !out.includes(value)) out.push(value)
  }

  if (process.argv[1]) push(process.argv[1])

  const resources = process.resourcesPath
  if (typeof resources === 'string' && resources) {
    push(path.join(resources, 'app', 'dsh', 'node_modules', '@deepseek-ai', 'dsh', 'package.json'))
    push(path.join(resources, 'app', 'node_modules', '@deepseek-ai', 'dsh', 'package.json'))
  }

  if (process.execPath) {
    const dir = path.dirname(process.execPath)
    push(path.join(dir, 'resources', 'app', 'dsh', 'node_modules', '@deepseek-ai', 'dsh', 'package.json'))
    push(path.join(dir, '..', 'lib', 'node_modules', '@deepseek-ai', 'dsh', 'package.json'))
  }

  const home = process.env.DSH_HOME || path.join(homedir(), '.dsh')
  for (const profile of ['desktop', 'web', 'default']) {
    push(path.join(home, 'profiles', profile, 'node_modules', '@deepseek-ai', 'dsh', 'package.json'))
  }
  return out
}

export function resolveHost(specifier) {
  try {
    return createRequire(import.meta.url)(specifier)
  } catch { /* the bundle has no copy; fall through to the host */ }

  for (const manifest of manifestCandidates()) {
    if (!existsSync(manifest)) continue
    try {
      return createRequire(manifest)(specifier)
    } catch { /* try the next candidate */ }
  }
  return null
}
