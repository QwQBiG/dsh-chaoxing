/**
 * Homework blanks: the shape issue #1 is about.
 *
 * A homework page with a two-empty fill-in question (plain text inputs, `a|b` must split) and a judge
 * question beside it. The exam surface never looks like this — its blanks sit behind UEditor — so this
 * fixture keeps the homework path covered while the exam path has its own fixture.
 */

import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { ChaoxingSession } from '../../lib/session.mjs'
import { TYPE } from '../../lib/format.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const fixtures = path.resolve(here, '..', '..', 'fixtures')

const PORT = 9418

let server
let session
let profileDir
let dataDir
let target
let read

before(async () => {
  profileDir = await mkdtemp(path.join(tmpdir(), 'cx-hw-profile-'))
  dataDir = await mkdtemp(path.join(tmpdir(), 'cx-hw-data-'))
  process.env.CHAOXING_DATA_DIR = dataDir
  server = http.createServer(async (req, res) => {
    try {
      const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, '') || 'homework-blank.html'
      const body = await readFile(path.join(fixtures, rel))
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      res.end(body)
    } catch {
      res.writeHead(404).end('not found')
    }
  })
  await new Promise((resolve) => server.listen(8796, '127.0.0.1', resolve))
  target = 'http://127.0.0.1:8796/homework-blank.html'
  session = new ChaoxingSession({ edgePort: PORT, userDataDir: profileDir, settleMs: 150, clickDelayMs: 10 })
  read = await session.read({ url: target })
})

after(async () => {
  const page = await session?.page().catch(() => null)
  await page?.closeBrowser()
  session?.close()
  server?.closeAllConnections?.()
  server?.close()
  if (profileDir) await rm(profileDir, { recursive: true, force: true }).catch(() => {})
  if (dataDir) await rm(dataDir, { recursive: true, force: true }).catch(() => {})
})

test('a homework page is labelled as such, not mistaken for an exam', () => {
  assert.equal(read.page.surface, 'homework')
  assert.equal(read.page.exam, false)
})

test('a blank reports its two empty fields', () => {
  const blank = read.questions.find((q) => q.type === TYPE.BLANK)
  assert.ok(blank, 'the blank question must be read')
  assert.equal(blank.blanks.count, 2)
  assert.equal(blank.current.raw, '', 'an untouched blank has no answer text')
})

test('two empties accept an answer split on the pipe', async () => {
  const blank = read.questions.find((q) => q.type === TYPE.BLANK)
  const result = await session.fill({
    answers: [{ qid: blank.qid, answer: '北京|上海', confidence: 0.99 }],
    allowBlank: true,
    check: 'readback',
  })
  assert.equal(result.verdict, 'verified', JSON.stringify(result.verify?.issues))

  const values = await session.page().then((page) => page.evaluate(`(() => {
    const el = document.getElementById('question900201') || document.querySelector('[data="900201"]')
    return [...el.querySelectorAll('input[type="text"]')].map((i) => i.value)
  })()`))
  assert.deepEqual(values, ['北京', '上海'], 'each empty gets its own part')
})

test('a judge answer reaches the page as true, not as a letter', async () => {
  const judge = read.questions.find((q) => q.type === TYPE.JUDGE)
  const result = await session.fill({
    answers: [{ qid: judge.qid, answer: 'true', confidence: 0.95 }],
    allowBlank: true,
    check: 'readback',
  })
  assert.equal(result.verdict, 'verified', JSON.stringify(result.verify?.issues))
  const stored = await session.page().then((page) => page.evaluate('document.querySelector(\'input[name="answer900202"]\').value'))
  assert.equal(stored, 'true')
})

test('a reloaded page starts empty: a static fixture has no server-side save', async () => {
  // This is the one behaviour a fixture cannot show. On the real platform a homework answer lives in
  // the page until 提交 (which this plugin never presses), so a reload really does lose it; the exam
  // surface saves each click server-side. Reading again here proves the reader reports the truth.
  const again = await session.read({ url: target, reload: true })
  const blank = again.questions.find((q) => q.type === TYPE.BLANK)
  assert.equal(blank.current.raw, '', 'no save, no answer')
  const judge = again.questions.find((q) => q.type === TYPE.JUDGE)
  assert.equal(judge.current.judge, '', 'no save, no selection')
})

test('the submit button is still untouched', async () => {
  const page = await session.page()
  assert.equal(await page.evaluate('window.__submitted'), false)
})
