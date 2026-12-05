/**
 * The window between planning and clicking.
 *
 * A plan is a set of coordinates inside one document. If that document is replaced before the clicks
 * go out, the coordinates belong to a page that no longer exists and every click lands in empty space
 * — the paper stays blank while the tool believes it clicked. This test forces that replacement at the
 * worst possible moment: a `MutationObserver` fires the moment the planner stamps the document, so the
 * reload happens inside the planning-to-clicking window by construction, not by luck.
 *
 * With the document stamp in place the session notices the plan is stale, plans again against the new
 * document, and the clicks land where they should.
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

const PORT = 9420

let server
let session
let profileDir
let dataDir
let target
let read

before(async () => {
  profileDir = await mkdtemp(path.join(tmpdir(), 'cx-race-profile-'))
  dataDir = await mkdtemp(path.join(tmpdir(), 'cx-race-data-'))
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
  await new Promise((resolve) => server.listen(8797, '127.0.0.1', resolve))
  target = 'http://127.0.0.1:8797/paper.html'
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

test('a reload landing between plan and click is survived, not clicked blind', async () => {
  const page = await session.page()
  // Reload the instant the planner stamps this document, so the replacement happens inside the
  // planning-to-clicking window by construction.
  await page.evaluate(`(() => {
    const observer = new MutationObserver(() => {
      if (document.documentElement.getAttribute('data-cx-plan')) {
        observer.disconnect()
        location.reload()
      }
    })
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-cx-plan'] })
    return true
  })()`)

  const answers = read.questions.slice(0, 3).map((q) => ({
    qid: q.qid,
    answer: q.type === TYPE.JUDGE ? 'true' : 'A',
    confidence: 0.9,
  }))
  const result = await session.fill({ answers, allowBlank: true, check: 'readback' })
  assert.equal(result.verdict, 'verified', JSON.stringify(result.verify?.issues))
  assert.equal(result.applied.clicks, 3, 'the clicks were issued after the page had settled')

  // Independent proof: read what is on screen now. The injection above died with the old document, so
  // only a real selection in the surviving document can show up here.
  const again = await session.read({ url: target })
  for (const answer of answers) {
    const stored = again.questions.find((q) => q.qid === answer.qid)
    assert.equal(
      stored.current.judge || stored.current.selected,
      answer.answer,
      `qid ${answer.qid} must show the answer in the document that is on screen`,
    )
  }
})

test('a page that never settles is refused instead of clicked', async () => {
  const page = await session.page()
  // Reload on every stamp, so no plan can ever be trusted. The session gets one retry and then has to
  // refuse; clicking would be guessing.
  await page.evaluate(`(() => {
    window.__alwaysReload = setInterval(() => {
      if (document.documentElement.getAttribute('data-cx-plan')) location.reload()
    }, 60)
    return true
  })()`)

  const answer = read.questions.slice(0, 1).map((q) => ({ qid: q.qid, answer: 'A', confidence: 0.9 }))
  const result = await session.fill({ answers: answer, allowBlank: true, check: 'readback' })
  assert.ok(
    result.verdict === 'refused' || result.verdict === 'drifted',
    `expected refusal or drift, got ${result.verdict}: ${JSON.stringify(result.issues)}`,
  )
  assert.equal(result.applied.clicks, 0, 'nothing may be clicked when the plan is never trustworthy')
})
