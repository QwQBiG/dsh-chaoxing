import test from 'node:test'
import assert from 'node:assert/strict'

import { defaultUserDataDir, familyOf, resolveBrowserExe } from '../lib/browser.mjs'

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'

/** Pretend exactly these paths exist. */
const fsWith = (...paths) => (candidate) => paths.includes(candidate)

test('the configured channel decides which family wins', () => {
  const both = fsWith(EDGE, CHROME)
  assert.equal(resolveBrowserExe({ platform: 'win32', browser: 'auto', exists: both }), EDGE)
  assert.equal(resolveBrowserExe({ platform: 'win32', browser: 'edge', exists: both }), EDGE)
  assert.equal(resolveBrowserExe({ platform: 'win32', browser: 'chrome', exists: both }), CHROME)
  assert.equal(resolveBrowserExe({ platform: 'win32', exists: both }), EDGE, 'no channel means auto')
})

test('an explicit chrome request never silently launches Edge', () => {
  assert.equal(resolveBrowserExe({ platform: 'win32', browser: 'chrome', exists: fsWith(EDGE) }), null)
  assert.equal(resolveBrowserExe({ platform: 'win32', browser: 'edge', exists: fsWith(CHROME) }), null)
  assert.equal(resolveBrowserExe({ platform: 'win32', browser: 'auto', exists: fsWith(CHROME) }), CHROME)
})

test('an explicit path wins over the channel, and a stale path falls through', () => {
  const custom = 'D:/custom/my-browser.exe'
  assert.equal(resolveBrowserExe({ platform: 'win32', exe: custom, browser: 'chrome', exists: fsWith(custom) }), custom)
  assert.equal(resolveBrowserExe({ platform: 'win32', exe: 'D:/gone/my-browser.exe', browser: 'auto', exists: fsWith(EDGE) }), EDGE)
  assert.equal(resolveBrowserExe({ platform: 'win32', exe: 'D:/gone/my-browser.exe', browser: 'chrome', exists: fsWith(EDGE, CHROME) }), CHROME)
})

test('chrome keeps its own profile directory so the Edge sign-in survives', () => {
  const saved = process.env.DSH_HOME
  process.env.DSH_HOME = 'C:/tmp/dsh-home'
  try {
    const slash = (value) => value.replace(/\\/g, '/')
    assert.equal(slash(defaultUserDataDir('chrome')), 'C:/tmp/dsh-home/chaoxing/browser-chrome')
    assert.equal(slash(defaultUserDataDir('auto')), 'C:/tmp/dsh-home/chaoxing/browser')
    assert.equal(slash(defaultUserDataDir('edge')), 'C:/tmp/dsh-home/chaoxing/browser')
  } finally {
    if (saved === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = saved
  }
})

test('familyOf reads both executable paths and version banners', () => {
  assert.equal(familyOf(EDGE), 'edge')
  assert.equal(familyOf('Edg/158.0.4370.45'), 'edge')
  assert.equal(familyOf(CHROME), 'chrome')
  assert.equal(familyOf('Chrome/141.0.7390.55'), 'chrome')
  assert.equal(familyOf('/Applications/Chromium.app/Contents/MacOS/Chromium'), 'chrome')
  assert.equal(familyOf(''), 'other')
})

const MAC_CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const MAC_EDGE = '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'
const LINUX_CHROME = '/usr/bin/google-chrome'

test('macOS finds the browser inside the app bundle, which is the only place it lives', () => {
  assert.equal(resolveBrowserExe({ platform: 'darwin', browser: 'chrome', exists: fsWith(MAC_CHROME) }), MAC_CHROME)
  assert.equal(resolveBrowserExe({ platform: 'darwin', browser: 'edge', exists: fsWith(MAC_EDGE) }), MAC_EDGE)
  // auto still prefers Edge, then falls through to Chrome — same order as Windows.
  assert.equal(resolveBrowserExe({ platform: 'darwin', exists: fsWith(MAC_EDGE, MAC_CHROME) }), MAC_EDGE)
  assert.equal(resolveBrowserExe({ platform: 'darwin', exists: fsWith(MAC_CHROME) }), MAC_CHROME)
})

test('macOS without any supported browser resolves to null instead of a Windows path', () => {
  assert.equal(resolveBrowserExe({ platform: 'darwin', browser: 'chrome', exists: () => false }), null)
  assert.equal(resolveBrowserExe({ platform: 'darwin', exists: () => false }), null)
})

test('Linux falls back to chrome/chromium from /usr/bin', () => {
  assert.equal(resolveBrowserExe({ platform: 'linux', browser: 'chrome', exists: fsWith(LINUX_CHROME) }), LINUX_CHROME)
  assert.equal(resolveBrowserExe({ platform: 'linux', browser: 'edge', exists: fsWith(LINUX_CHROME) }), null)
  assert.equal(resolveBrowserExe({ platform: 'linux', exists: fsWith(LINUX_CHROME) }), LINUX_CHROME)
})

test('an explicit path wins on every platform', () => {
  const custom = '/opt/my-browser'
  for (const platform of ['darwin', 'linux', 'win32']) {
    assert.equal(resolveBrowserExe({ platform, exe: custom, exists: fsWith(custom) }), custom)
  }
})
