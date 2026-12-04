import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'

import { DEFAULTS } from '../index.js'

const read = (name) => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8')
const SESSION = read('lib/session.mjs')
const INDEX = read('index.js')

/** Keys the plugin reads off its own config object: `cfg.x`, `this.#config.x`, `config.x`. */
function keysRead(source) {
  return [...source.matchAll(/(?:#config|cfg|config)\.([A-Za-z][A-Za-z0-9]*)/g)].map((match) => match[1])
}

const declared = new Set(Object.keys(DEFAULTS))
const used = new Set([...keysRead(SESSION), ...keysRead(INDEX)])

test('the code never reads a config key the settings form does not offer', () => {
  // `dataDir` used to be read here while missing from the schema: the user could not set it at all.
  const missing = [...used].filter((key) => !declared.has(key))
  assert.deepEqual(missing, [], `read but never declared: ${missing.join(', ')}`)
})

test('every declared setting is actually used, so the form has no dead knobs', () => {
  const dead = [...declared].filter((key) => !used.has(key))
  assert.deepEqual(dead, [], `declared but never read: ${dead.join(', ')}`)
})

test('values are in the shape the code compares against', () => {
  for (const key of ['browser', 'edgeExe', 'browserExe', 'userDataDir', 'dataDir']) {
    assert.equal(typeof DEFAULTS[key], 'string', `${key} must be a string`)
  }
  assert.ok(['auto', 'edge', 'chrome'].includes(DEFAULTS.browser))
  assert.ok(['none', 'readback', 'strict'].includes(DEFAULTS.checkMode))
  assert.equal(DEFAULTS.allowBlank, false, 'a blank answer must never be accepted by default')
  assert.equal(DEFAULTS.decodeGlyphs, true, 'decoding must be on by default, or the text arrives garbled')
  assert.ok(DEFAULTS.attachTimeoutMs > 0, 'attaching without a deadline hangs forever')
})

test('the intro users read is one line, and the detail page it names exists', () => {
  for (const lang of ['zh', 'en']) {
    const meta = JSON.parse(read(`locale/${lang}.json`)).meta
    assert.ok(meta.title && meta.title.length <= 40, `${lang} title must stay short`)
    assert.ok(meta.description && meta.description.length <= 120, `${lang} description must stay one line, got ${meta.description.length}`)
    assert.ok(!/\n/.test(meta.description), `${lang} description must not wrap`)
    assert.ok(existsSync(new URL(`../${meta.detail}`, import.meta.url)), `meta.detail ${meta.detail} does not exist`)
  }
})

test('every setting appears in both README tables, so the docs cannot drift from the form', () => {
  // The settings table is what a person reads before touching anything: a knob that exists but is not
  // listed there is invisible, and a listed knob that no longer exists is a lie.
  for (const file of ['README.md', 'README.en.md']) {
    const text = read(file)
    const missing = [...declared].filter((key) => !text.includes(`| \`${key}\` |`))
    assert.deepEqual(missing, [], `${file} does not document: ${missing.join(', ')}`)
  }
})
