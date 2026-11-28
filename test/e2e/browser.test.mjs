/**
 * Browser-level regressions against a real Chaoxing paper.
 *
 * `fixtures/paper.html` is markup captured verbatim from a live 作业 page by
 * tools/capture-fixture.mjs — same container classes, same `typename` attributes, same
 * `div.answerBg[qid][qtype]` options, same hidden `answer<qid>` / `answertype<qid>` inputs.
 * Only the platform's inline handlers are replaced by a shim, because its script bundle cannot be
 * captured; the shim reproduces exactly what the submit payload depends on.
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

// A dedicated port and profile: the suite must never attach to the browser a person is using.
const E2E_PORT = 9412

let server
let session
let target
let read
let profileDir

function buildAnswers(questions) {
  return questions.map((q) => ({
    qid: q.qid,
    answer: q.type === TYPE.JUDGE ? 'true' : 'A',
    confidence: 0.9,
  }))
}

before(async () => {
  profileDir = await mkdtemp(path.join(tmpdir(), 'cx-e2e-profile-'))
  server = http.createServer(async (req, res) => {
    try {
      const request = new URL(req.url, 'http://x')
      // `?delay=` widens the window between "navigate sent" and "new document committed", which is
      // exactly the window the navigation race lived in.
      const delay = Number(request.searchParams.get('delay') ?? 0)
      if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay))
      const rel = decodeURIComponent(request.pathname).replace(/^\/+/, '') || 'paper.html'
      const body = await readFile(path.join(fixtures, rel))
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      res.end(body)
    } catch {
      res.writeHead(404).end('not found')
    }
  })
  await new Promise((resolve) => server.listen(8792, '127.0.0.1', resolve))
  target = 'http://127.0.0.1:8792/paper.html'
  session = new ChaoxingSession({
    edgePort: E2E_PORT,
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
})

async function freshPage() {
  read = await session.read({ url: target, reload: true })
  return read
}

test('the captured paper parses into the same 25 questions the platform renders', () => {
  assert.equal(read.questions.length, 25)
  const singles = read.questions.filter((q) => q.type === TYPE.SINGLE)
  const judges = read.questions.filter((q) => q.type === TYPE.JUDGE)
  assert.equal(singles.length, 10)
  assert.equal(judges.length, 15)
  for (const q of read.questions) assert.match(q.qid, /^\d+$/, 'qid must come from the page id')
})

test('stems drop the number and the (单选题) label but keep the question text', () => {
  const flat = (text) => String(text).replace(/\s+/gu, '')
  assert.equal(flat(read.questions[0].title), flat('Java中定义接口的关键字是（ ）。'))
  assert.equal(flat(read.questions[1].title), flat('Java中用哪个关键字实现接口（ ）。'))
  assert.equal(flat(read.questions[10].title), flat('一个java类可以实现多个接口。（ ）'))
  for (const q of read.questions) {
    assert.doesNotMatch(q.title, /^[\s(（]*\d+\s*[.、)）]/, 'the question number must be stripped')
    assert.doesNotMatch(q.title, /[(（]\s*(单选题|判断题)\s*[)）]/, 'the type label must be stripped')
  }
})

test('options come from div.answerBg with the letter from span.num_option', () => {
  const first = read.questions[0]
  assert.deepEqual(first.options.map((o) => o.letter), ['A', 'B', 'C', 'D'])
  assert.deepEqual(first.options.map((o) => o.text), ['implements', 'interface', 'extends', 'class'])
})

test('judgement options carry true/false, not the letter', () => {
  const judge = read.questions[10]
  assert.deepEqual(judge.options.map((o) => o.letter), ['A', 'B'])
  assert.deepEqual(judge.options.map((o) => o.text), ['对', '错'])
  assert.deepEqual(judge.options.map((o) => o.value), ['true', 'false'])
})

test('a code-snippet stem survives the read intact', () => {
  const code = read.questions[5]
  assert.match(code.title, /public class Test/)
  assert.match(code.title, /System\.out\.println/)
})

test('the page reports its own submit button, and reading never presses it', async () => {
  assert.equal(read.page.hasSubmit, true)
  const clicked = await session.page().then((page) => page.evaluate('window.__submitted === true'))
  assert.equal(clicked, false)
})

test('dryRun plans every click without touching the page', async () => {
  await freshPage()
  const result = await session.fill({ answers: buildAnswers(read.questions), check: 'none', dryRun: true })
  assert.equal(result.verdict, 'dry-run')
  assert.equal(result.planned.clicks, 25)
  assert.equal(result.applied.clicks, 0)
  const check = await session.check({})
  assert.equal(check.filled, 0, 'nothing may be set during a dry run')
})

test('an answer naming a question that is not on the page refuses the whole batch', async () => {
  await freshPage()
  const result = await session.fill({
    answers: [...buildAnswers(read.questions), { qid: '999999', answer: 'A' }],
  })
  assert.equal(result.verdict, 'refused')
  assert.equal(result.applied.clicks, 0)
  assert.ok(result.issues.some((i) => i.code === 'UNKNOWN_QID'))
  const check = await session.check({})
  assert.equal(check.filled, 0, 'a refusal must not leave clicks behind')
})

test('an answer that cannot be formatted refuses the batch', async () => {
  await freshPage()
  const answers = buildAnswers(read.questions)
  answers[0] = { qid: read.questions[0].qid, answer: '第一个选项' }
  const result = await session.fill({ answers })
  assert.equal(result.verdict, 'refused')
  assert.equal(result.applied.clicks, 0)
  assert.ok(result.issues.some((i) => i.code === 'BAD_FORMAT'))
})

test('a missing answer refuses unless the caller allows blanks', async () => {
  await freshPage()
  const partial = buildAnswers(read.questions).slice(0, 24)
  const strict = await session.fill({ answers: partial })
  assert.equal(strict.verdict, 'refused')
  assert.equal(strict.applied.clicks, 0)

  const lenient = await session.fill({ answers: partial, allowBlank: true })
  assert.equal(lenient.verdict, 'verified')
  assert.ok(lenient.issues.some((i) => i.code === 'MISSING_ANSWER'))
})

test('a full plan fills all 25, verifies, and leaves both buttons alone', async () => {
  await freshPage()
  const result = await session.fill({ answers: buildAnswers(read.questions), check: 'strict' })
  assert.equal(result.verdict, 'verified', JSON.stringify(result.issues))
  assert.equal(result.applied.clicks, 25)
  assert.equal(result.verify.ok, true)
  assert.equal(result.verify.checked, 25)
  assert.match(result.submitButton, /present \(left untouched\)/)

  const flags = await session.page().then((page) => page.evaluate('({ submitted: window.__submitted === true, saved: window.__saved === true })'))
  assert.deepEqual(flags, { submitted: false, saved: false })
})

test('fill is idempotent: a second run clicks nothing', async () => {
  await freshPage()
  await session.fill({ answers: buildAnswers(read.questions), check: 'readback' })
  const again = await session.fill({ answers: buildAnswers(read.questions), check: 'readback' })
  assert.equal(again.applied.clicks, 0)
  assert.equal(again.applied.skipped, 25)
  assert.equal(again.verdict, 'verified')
})

test('check reports the exact stored value per question', async () => {
  await freshPage()
  await session.fill({ answers: buildAnswers(read.questions), check: 'none' })
  const check = await session.check({})
  assert.equal(check.ok, true)
  assert.equal(check.checked, 25)
  assert.equal(check.filled, 25)
  assert.equal(check.empty, 0)
  const singles = check.questions.filter((q) => q.type === TYPE.SINGLE)
  const judges = check.questions.filter((q) => q.type === TYPE.JUDGE)
  for (const q of singles) assert.equal(q.value, 'A')
  for (const q of judges) assert.equal(q.value, 'true')
})

test('a dead DevTools socket re-attaches instead of poisoning every later call', async () => {
  await freshPage()
  const page = await session.page()
  assert.equal(page.closed, false)
  page.close() // the socket dies; the browser itself stays up, exactly like a closed tab
  assert.equal(page.closed, true)
  const again = await session.read()
  assert.equal(again.questions.length, 25)
  assert.equal(again.login, 'content')
})

test('a second pass touches only the questions it names', async () => {
  await freshPage()
  await session.fill({ answers: buildAnswers(read.questions), check: 'readback' })
  const singles = read.questions.filter((q) => q.type === TYPE.SINGLE).slice(0, 2)
  const pass2 = singles.map((q) => ({ qid: q.qid, answer: q.options[1].letter, confidence: 0.99 }))
  const again = await session.fill({ answers: pass2, allowBlank: true, check: 'readback' })
  assert.equal(again.verdict, 'verified', JSON.stringify(again.verify?.issues))
  assert.equal(again.verify.checked, 2)
  assert.equal(again.applied.clicks, 2, 'exactly one click per re-answered single-choice question')
})

test('strict refuses a partial pass instead of pretending the page is complete', async () => {
  await freshPage()
  const one = [{ qid: read.questions[0].qid, answer: 'A', confidence: 0.99 }]
  const result = await session.fill({ answers: one, allowBlank: true, check: 'strict' })
  assert.equal(result.verify.ok, false)
  const missing = result.verify.issues.filter((i) => i.code === 'MISSING_ANSWER')
  assert.ok(missing.length >= 24, `expected the other questions to be reported, got ${missing.length}`)
  assert.match(missing[0].detail, /readback/)
})

/**
 * Stability coverage for the window a navigation race lived in.
 *
 * The original flake was a fill starting while the previous document was still going away, so this
 * reloads and fills immediately, five times.
 */
test('five reloads in a row never click into a dying document', async () => {
  for (let attempt = 1; attempt <= 5; attempt++) {
    await freshPage()
    const answers = buildAnswers(read.questions).slice(0, 3)
    // Three of 25 questions, so blanks have to be allowed; the point is where the clicks land.
    const result = await session.fill({ answers, check: 'readback', allowBlank: true })
    assert.equal(result.verdict, 'verified', `reload ${attempt}: ${JSON.stringify(result.verify?.issues)}`)
    assert.equal(result.applied.clicks, 3, `reload ${attempt} must click three times, no more`)
  }
})

/**
 * The contract `navigate` promises: when it returns, the document in the page is the new one.
 *
 * The stability window is zero here and the server holds the HTML for 1500ms, so the only thing that
 * can keep a caller away from the outgoing document is the `performance.timeOrigin` check.
 */
test('navigate never returns while the outgoing document is still the live one', async () => {
  const page = await session.page()
  const before = await page.evaluate('performance.timeOrigin').catch(() => 0)

  const fresh = await session.read({ url: `${target}?delay=1500`, reload: true, stableForMs: 0 })
  const after = await page.evaluate('performance.timeOrigin').catch(() => 0)

  assert.notEqual(after, before, 'read returned before the new document existed')
  assert.equal(fresh.questions.length, 25, 'the slow response must still be the same paper')

  // Let any still-pending navigation settle so later tests start from a quiet page.
  await new Promise((resolve) => setTimeout(resolve, 2000))
})
