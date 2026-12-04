/**
 * A page whose paper appears after `load`.
 *
 * The real `dowork` page fills its questions from its own XHR once the document is ready, so a read
 * that trusts `readyState === 'complete'` answers "0 questions" for a page that clearly has some.
 * `read()` polls for a bounded time; this fixture pins that behaviour.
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

const PORT = 9415

let server
let session
let profileDir
let dataDir

before(async () => {
  profileDir = await mkdtemp(path.join(tmpdir(), 'cx-slow-profile-'))
  dataDir = await mkdtemp(path.join(tmpdir(), 'cx-slow-data-'))
  process.env.CHAOXING_DATA_DIR = dataDir
  server = http.createServer(async (req, res) => {
    try {
      const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, '') || 'slow-paper.html'
      const body = await readFile(path.join(fixtures, rel))
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      res.end(body)
    } catch {
      res.writeHead(404).end('not found')
    }
  })
  await new Promise((resolve) => server.listen(8795, '127.0.0.1', resolve))
  session = new ChaoxingSession({
    edgePort: PORT,
    userDataDir: profileDir,
    settleMs: 0,
    clickDelayMs: 10,
  })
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

test('a paper that renders after load is still read, not reported as empty', async () => {
  const target = 'http://127.0.0.1:8795/slow-paper.html'
  const read = await session.read({ url: target })
  assert.equal(read.questions.length, 1, 'the poll must wait for the injected question')
  assert.equal(read.questions[0].qid, '900100')
  assert.equal(read.questions[0].type, TYPE.SINGLE)
  assert.match(read.questions[0].title, /晚到的题目/)
  assert.deepEqual(read.questions[0].options.map((o) => o.letter), ['A', 'B'])
})

test('with the wait turned off the same page reports zero questions, which is why the wait exists', async () => {
  const strict = new ChaoxingSession({
    edgePort: PORT,
    userDataDir: profileDir,
    settleMs: 0,
    clickDelayMs: 10,
    readWaitMs: 0,
  })
  try {
    const target = 'http://127.0.0.1:8795/slow-paper.html'
    const read = await strict.read({ url: target, reload: true })
    assert.equal(read.questions.length, 0, 'without waiting, the paper is still missing')
  } finally {
    strict.close()
  }
})
