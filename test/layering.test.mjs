/**
 * The dependency direction, enforced instead of documented.
 *
 *   index.js  →  lib/*.mjs  →  node builtins
 *
 * `lib/` is the bottom layer: nothing there may import the plugin entry, the CLI tools, or the tests.
 * A quick check that keeps the next refactor honest — a helper that reaches "up" makes the module
 * untestable and drags the whole harness into every unit test.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import path from 'node:path'

const ROOT = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))

async function importsOf(file) {
  const text = await readFile(file, 'utf8')
  const found = []
  for (const match of text.matchAll(/^\s*(?:import|export)[^'"]*from\s+['"]([^'"]+)['"]/gm)) {
    found.push(match[1])
  }
  return found
}

test('nothing under lib/ imports the entry, the tools, or the tests', async () => {
  const dir = path.join(ROOT, '..', 'lib')
  const files = (await readdir(dir)).filter((name) => name.endsWith('.mjs'))
  assert.ok(files.length >= 8, `expected the lib layer, found ${files.length} files`)
  for (const name of files) {
    const specifiers = await importsOf(path.join(dir, name))
    for (const specifier of specifiers) {
      assert.doesNotMatch(specifier, /index\.js|tools\/|test\//, `lib/${name} imports ${specifier}`)
      const relative = specifier.startsWith('.')
      assert.ok(relative || specifier.startsWith('node:'), `lib/${name} imports ${specifier}; only relative and node: are allowed`)
    }
  }
})

test('the entry point only wires modules together', async () => {
  const text = await readFile(path.join(ROOT, '..', 'index.js'), 'utf8')
  // User-facing prose belongs in lib/report.mjs; the entry passes function references around.
  assert.doesNotMatch(text, /lines\.push\(/, 'index.js formats prose again — move it to lib/report.mjs')
  assert.match(text, /from '\.\/lib\/report\.mjs'/)
})

test('the pure core stays free of the browser, so a non-CDP host can reuse it', async () => {
  // This is the seam a mobile adapter would sit on: the day the answers are produced by something
  // that is not a desktop browser, these four modules must still compile and run untouched.
  const pure = ['format.mjs', 'guard.mjs', 'model.mjs', 'report.mjs', 'paths.mjs']
  const forbidden = /\.\/(browser|cdp|session|page-scripts)\.mjs/
  for (const name of pure) {
    const specifiers = await importsOf(path.join(ROOT, '..', 'lib', name))
    for (const specifier of specifiers) {
      assert.doesNotMatch(specifier, forbidden, `lib/${name} imports ${specifier}; the pure core must not depend on the browser`)
    }
  }
})
