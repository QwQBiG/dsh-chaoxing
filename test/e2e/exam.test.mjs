/**
 * Exam surface (`exam-ans/mooc2/exam/preview`): a different DOM from the homework pages.
 *
 * Three things it does differently, all covered here:
 *  - options are `div.answerBg` rows without qid/qtype, and the visible letter is the shuffled
 *    position while `span.num_option[data]` is the real answer key;
 *  - the type comes from `input[name="type<qid>"]`;
 *  - blanks live in `textarea[name="answerEditor<qid><n>"]`, essays in `textarea[name="answer<qid>"]`,
 *    and both hold editor HTML rather than plain text.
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

const PORT = 9414

let server
let session
let profileDir
let dataDir
let target
let read

before(async () => {
  profileDir = await mkdtemp(path.join(tmpdir(), 'cx-exam-profile-'))
  dataDir = await mkdtemp(path.join(tmpdir(), 'cx-exam-data-'))
  process.env.CHAOXING_DATA_DIR = dataDir
  server = http.createServer(async (req, res) => {
    try {
      const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, '') || 'exam.html'
      const body = await readFile(path.join(fixtures, rel))
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      res.end(body)
    } catch {
      res.writeHead(404).end('not found')
    }
  })
  await new Promise((resolve) => server.listen(8794, '127.0.0.1', resolve))
  target = 'http://127.0.0.1:8794/exam.html'
  session = new ChaoxingSession({
    edgePort: PORT,
    userDataDir: profileDir,
    settleMs: 200,
    clickDelayMs: 15,
  })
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

test('the exam surface yields all three question types with their real ids', () => {
  assert.equal(read.page.exam, true, 'the extractor must flag the exam surface')
  assert.equal(read.questions.length, 3)
  assert.deepEqual(read.questions.map((q) => q.qid), ['900001', '900002', '900003'])
  assert.deepEqual(read.questions.map((q) => q.type), [TYPE.SINGLE, TYPE.BLANK, TYPE.ESSAY])
})

test('the option letter is the answer key, not the shuffled position', () => {
  const [first] = read.questions
  assert.equal(first.options.length, 2)
  // DOM order is "A" then "B"; the keys underneath are B then A.
  assert.deepEqual(first.options.map((o) => o.letter), ['B', 'A'])
  assert.deepEqual(first.options.map((o) => o.display), ['A', 'B'])
  assert.deepEqual(first.options.map((o) => o.text), ['选项文本甲', '选项文本乙'])
})

test('the blank reports its declared arity', () => {
  assert.equal(read.questions[1].blanks.count, 1)
})

test('answering by key clicks the row that carries it, and the readback agrees', async () => {
  const result = await session.fill({
    answers: [{ qid: '900001', answer: 'B', confidence: 0.99 }],
    allowBlank: true,
    check: 'readback',
  })
  assert.equal(result.verdict, 'verified', JSON.stringify(result.verify?.issues))
  assert.equal(result.applied.clicks, 1)

  const hidden = await session.page().then((page) => page.evaluate('document.querySelector(\'input[name="answer900001"]\').value'))
  assert.equal(hidden, 'B', 'the platform stores the key, not the visible letter')


})

test('a blank answer lands as text and compares without whitespace noise', async () => {
  const result = await session.fill({
    answers: [{ qid: '900002', answer: '早,上,好', confidence: 0.99 }],
    allowBlank: true,
    check: 'readback',
  })
  assert.equal(result.verdict, 'verified', JSON.stringify(result.verify?.issues))
})

test('a multi-line essay is stored with its line breaks and still verifies', async () => {
  const code = 'public class Prime {\n    public static void main(String[] args) {\n        System.out.println("ok");\n    }\n}'
  const result = await session.fill({
    answers: [{ qid: '900003', answer: code, confidence: 0.9 }],
    allowBlank: true,
    check: 'readback',
  })
  assert.equal(result.verdict, 'verified', JSON.stringify(result.verify?.issues))

  const stored = await session.page().then((page) => page.evaluate('document.querySelector(\'textarea[name="answer900003"]\').value'))
  assert.match(stored, /public class Prime/)
  assert.match(stored, /System\.out\.println\((&quot;|")ok(&quot;|")\)/)
  // One <p> per source line, and the indentation survives as non-breaking spaces.
  assert.match(stored, /<p>public class Prime \{<\/p>/)
  assert.match(stored, /<p>&nbsp;&nbsp;&nbsp;&nbsp;public static void main/)
  assert.match(stored, /<p>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;System\.out\.println/)
})

test('nothing on the exam page ever presses its submit button', async () => {
  const page = await session.page()
  assert.equal(await page.evaluate('window.__submitted'), false)
})

test('an essay keeps pipes that would split a blank answer', async () => {
  // Blanks use `|` as the separator between empty fields; an essay must not be treated the same way,
  // or `OP(4位) | A1(4位)` is truncated to its first segment.
  const text = 'OP(4位) | A1(4位) | A2(4位)'
  const result = await session.fill({
    answers: [{ qid: '900003', answer: text, confidence: 0.9 }],
    allowBlank: true,
    check: 'readback',
  })
  assert.equal(result.verdict, 'verified', JSON.stringify(result.verify?.issues))

  const stored = await session.page().then((page) => page.evaluate('document.querySelector(\'textarea[name="answer900003"]\').value'))
  assert.match(stored, /OP\(4位\) \| A1\(4位\) \| A2\(4位\)/, 'the whole answer must land, pipes included')
})
