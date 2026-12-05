/**
 * Font pipeline: detection, shape signatures, sprite export, cache, and the refusal to hand back
 * half-decoded text.
 *
 * The markup is the real captured paper; the obfuscated font is injected at run time, because a
 * live obfuscated page cannot be captured as a static fixture — its font is per-page and its
 * characters only render correctly with that page's own TTF.
 */

import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { ChaoxingSession } from '../../lib/session.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const fixtures = path.resolve(here, '..', '..', 'fixtures')

const FACE = [
  // Serif first: in a sans fallback, uppercase I and lowercase l are the same vertical bar and
  // would share one signature, which is a fixture artefact rather than a decoder bug.
  '@font-face { font-family: font-cxsecret; src: local("Times New Roman"), local("KaiTi"), local("Microsoft YaHei"); }',
  '.font-cxsecret { font-family: font-cxsecret !important; }',
].join('\n')

/** Mark the real stems and option texts as obfuscated without changing their text. */
const INJECT = `(() => {
  const style = document.createElement('style')
  style.id = 'cxSecretStyle'
  style.textContent = ${JSON.stringify(FACE)}
  document.head.appendChild(style)
  for (const el of document.querySelectorAll('.mark_name, .answer_p')) el.classList.add('font-cxsecret')
  return document.querySelectorAll('.font-cxsecret').length
})()`

/** The class alone, with no @font-face: the DOM text is already readable. */
const INJECT_CLASS_ONLY = `(() => {
  const style = document.createElement('style')
  style.id = 'cxSecretStyle'
  style.textContent = '.font-cxsecret { font-family: font-cxsecret !important; }'
  document.head.appendChild(style)
  for (const el of document.querySelectorAll('.mark_name')) el.classList.add('font-cxsecret')
  return true
})()`

let server
let session
let target
let dataDir
let profileDir

before(async () => {
  dataDir = await mkdtemp(path.join(tmpdir(), 'cx-glyph-'))
  profileDir = await mkdtemp(path.join(tmpdir(), 'cx-font-profile-'))
  process.env.CHAOXING_DATA_DIR = dataDir
  server = http.createServer(async (req, res) => {
    try {
      const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, '') || 'paper.html'
      const body = await readFile(path.join(fixtures, rel))
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      res.end(body)
    } catch {
      res.writeHead(404).end('not found')
    }
  })
  await new Promise((resolve) => server.listen(8793, '127.0.0.1', resolve))
  target = 'http://127.0.0.1:8793/paper.html'
  session = new ChaoxingSession({
    // Its own port: sharing the paper suite's port meant the two browsers raced each other's
  // shutdown and every fill in the shared suite started failing under a full run.
  edgePort: 9419,
    userDataDir: profileDir,
    settleMs: 200,
    clickDelayMs: 15,
  })
})

after(async () => {
  const page = await session?.page().catch(() => null)
  await page?.closeBrowser()
  session?.close()
  server?.closeAllConnections?.()
  server?.close()
  if (dataDir) await rm(dataDir, { recursive: true, force: true }).catch(() => {})
  if (profileDir) await rm(profileDir, { recursive: true, force: true }).catch(() => {})
})

/** Reload the paper and inject a given font setup. */
async function markPage(snippet = INJECT) {
  const page = await session.page({ url: target })
  await page.navigate(target, { settleMs: 300 })
  return page.evaluate(snippet)
}

test('a page that only declares the class, with no font face, is read as plain text', async () => {
  await markPage(INJECT_CLASS_ONLY)
  const read = await session.read({})
  assert.equal(read.font?.encrypted, false, 'a font-family rule alone is not obfuscation')
  assert.equal(read.textDecode, 'plain')
  assert.match(read.questions[0].title, /Java中定义接口的关键字是/)
})

test('obfuscated text is left raw and a sprite is written', async () => {
  const marked = await markPage()
  assert.ok(marked > 0)
  const read = await session.read({})
  assert.equal(read.font?.encrypted, true, 'a declared face bound to the marked elements is obfuscation')
  assert.equal(read.textDecode, 'pending', 'half-decoded text must never be handed back')
  assert.ok(read.glyphs, 'a pending read must carry a sprite')
  assert.ok(read.glyphs.unknown > 0)
  assert.ok(read.glyphs.png, 'the sprite has to land on disk so the model can open it')

  const info = await stat(read.glyphs.png)
  assert.ok(info.size > 200, 'sprite file is not empty')
  const head = await readFile(read.glyphs.png)
  assert.equal(head.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', 'sprite is a real PNG')

  const ids = read.glyphs.cells.map((cell) => cell.h)
  assert.equal(new Set(ids).size, ids.length, 'every glyph gets its own id')
  for (const id of ids) assert.match(id, /^g\d{3}$/)
})

test('every distinct shape gets a distinct signature, so no glyph can inherit another reading', async () => {
  await markPage()
  const read = await session.read({})
  const pairs = read.glyphs.cells.map((cell) => ({ h: cell.h, ch: cell.c }))
  const learned = await session.learnGlyphs(pairs)
  // A collision would collapse two shapes onto one cache key and one of them would decode wrong.
  assert.equal(learned.added, pairs.length)
  assert.equal(learned.conflicts, 0, 'two characters must never share a shape signature')
  assert.equal(learned.unresolved, 0)
})

test('learning the shapes makes the next read plain text', async () => {
  await markPage()
  const first = await session.read({})
  await session.learnGlyphs(first.glyphs.cells.map((cell) => ({ h: cell.h, ch: cell.c })))

  const second = await session.read({})
  assert.equal(second.textDecode, 'decoded')
  assert.equal(second.glyphs.unknown, 0)
  assert.match(second.questions[0].title, /Java中定义接口的关键字是/)
  assert.equal(second.questions[0].options[0].text, 'implements')
})

test('the glyph cache is a JSON object keyed by shape signature', async () => {
  const raw = await readFile(path.join(dataDir, 'glyphs.json'), 'utf8')
  const parsed = JSON.parse(raw)
  assert.ok(Object.keys(parsed).length > 0)
  for (const [sig, char] of Object.entries(parsed)) {
    assert.match(sig, /^[0-9a-f]{256}$/, 'signature is a 16x16 grid of 4-level luminance')
    assert.equal(char.length, 1)
  }
})

test('an unknown glyph id is reported instead of silently dropped', async () => {
  await markPage()
  await session.read({})
  const result = await session.learnGlyphs([{ h: 'g999', ch: '甲' }])
  assert.equal(result.added, 0)
  assert.equal(result.unresolved, 1)
})

test('a decoded page still fills correctly', async () => {
  await markPage()
  const read = await session.read({})
  await session.learnGlyphs(read.glyphs.cells.map((cell) => ({ h: cell.h, ch: cell.c })))
  const decoded = await session.read({})
  const first = decoded.questions[0]
  // One question only, so readback (not strict: strict demands the whole page be answered).
  const result = await session.fill({
    answers: [{ qid: first.qid, answer: 'B', confidence: 0.9 }],
    check: 'readback',
    allowBlank: true,
  })
  assert.equal(result.verdict, 'verified', JSON.stringify(result.issues))
  assert.equal(result.applied.clicks, 1)
})
