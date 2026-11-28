/**
 * Path invariants. These are the only writes the plugin makes outside the browser, and getting them
 * wrong is silent: a shared profile logs you out of one browser when you open the other, and a data
 * directory inside the profile gets wiped by a "reset the browser" that should not touch the glyphs.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'

import { browserProfileDir, dataDir, dshHome } from '../lib/paths.mjs'

function withEnv(patch, body) {
  const saved = {}
  for (const [key, value] of Object.entries(patch)) {
    saved[key] = process.env[key]
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  try {
    return body()
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
}

test('DSH_HOME moves everything, so a portable install writes nothing to the home directory', () => {
  withEnv({ DSH_HOME: 'C:/tmp/dsh-home', CHAOXING_DATA_DIR: undefined }, () => {
    assert.equal(dshHome(), 'C:/tmp/dsh-home')
    assert.equal(dataDir(''), path.join('C:/tmp/dsh-home', 'chaoxing'))
    assert.equal(browserProfileDir('edge'), path.join('C:/tmp/dsh-home', 'chaoxing', 'browser'))
  })
})

test('an explicit dataDir wins over the environment, which wins over the default', () => {
  withEnv({ DSH_HOME: 'C:/tmp/dsh-home', CHAOXING_DATA_DIR: 'C:/tmp/env-dir' }, () => {
    assert.equal(dataDir('C:/tmp/settings-dir'), 'C:/tmp/settings-dir')
    assert.equal(dataDir(''), 'C:/tmp/env-dir')
  })
})

test('Chrome never shares the Edge profile', () => {
  withEnv({ DSH_HOME: 'C:/tmp/dsh-home' }, () => {
    const edge = browserProfileDir('edge')
    const auto = browserProfileDir('auto')
    const chrome = browserProfileDir('chrome')
    assert.equal(edge, auto, 'auto and edge are the same directory, so existing sessions keep working')
    assert.notEqual(chrome, edge)
    assert.match(chrome, /browser-chrome$/)
  })
})

test('the glyph cache never lives inside the browser profile', () => {
  withEnv({ DSH_HOME: 'C:/tmp/dsh-home', CHAOXING_DATA_DIR: undefined }, () => {
    const cache = dataDir('')
    const profile = browserProfileDir('auto')
    assert.notEqual(cache, profile)
    assert.equal(profile.startsWith(`${cache}${path.sep}`), true, 'the profile is a child, the cache is not')
  })
})
