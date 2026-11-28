/**
 * One-shot smoke test: serve the captured paper, read it, answer it, verify, report.
 *
 *   node tools/probe.mjs            # against fixtures/paper.html
 *   node tools/probe.mjs --keep     # leave the browser open afterwards
 *   node tools/probe.mjs --url X    # against a live page instead
 *
 * Uses its own port and profile so it never touches the browser a person is signed into.
 * Exit code 1 when any stage refuses or the readback disagrees.
 */

import http from 'node:http'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { ChaoxingSession } from '../lib/session.mjs'
import { TYPE } from '../lib/format.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')

const argv = process.argv.slice(2)
const keep = argv.includes('--keep')
const urlFlag = argv.indexOf('--url')
const explicitUrl = urlFlag >= 0 ? argv[urlFlag + 1] : null
const PORT = 8791
const DEBUG_PORT = 9413

function report(label, value) {
  process.stdout.write(`\n### ${label}\n${JSON.stringify(value, null, 2)}\n`)
}

async function main() {
  let server = null
  let profileDir = null
  if (!explicitUrl) {
    server = http.createServer(async (req, res) => {
      try {
        const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, '') || 'paper.html'
        const body = await readFile(path.join(root, 'fixtures', rel))
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
        res.end(body)
      } catch {
        res.writeHead(404).end('not found')
      }
    })
    await new Promise((resolve) => server.listen(PORT, '127.0.0.1', resolve))
    profileDir = await mkdtemp(path.join(tmpdir(), 'cx-probe-'))
  }

  const target = explicitUrl ?? `http://127.0.0.1:${PORT}/paper.html`
  const session = new ChaoxingSession({ edgePort: DEBUG_PORT, userDataDir: profileDir ?? undefined, settleMs: 250 })

  let failures = 0
  try {
    const read = await session.read({ url: target })
    report('read', {
      url: read.url,
      questionCount: read.questions.length,
      textDecode: read.textDecode,
      hasSubmit: read.page.hasSubmit,
      types: read.questions.reduce((acc, q) => ({ ...acc, [q.type]: (acc[q.type] ?? 0) + 1 }), {}),
    })
    if (read.questions.length === 0) {
      process.stderr.write('no questions found\n')
      failures += 1
      return
    }

    const answers = read.questions.map((q) => ({
      qid: q.qid,
      answer: q.type === TYPE.JUDGE ? 'true' : 'A',
      confidence: 0.9,
      reason: 'smoke test',
    }))

    const fill = await session.fill({ answers, check: 'strict' })
    report('fill', {
      verdict: fill.verdict,
      planned: fill.planned,
      applied: fill.applied,
      verify: fill.verify ? { ok: fill.verify.ok, checked: fill.verify.checked, issues: fill.verify.issues.length } : null,
      submitButton: fill.submitButton,
    })
    if (fill.verdict !== 'verified') failures += 1

    const check = await session.check({})
    report('check', { ok: check.ok, checked: check.checked, filled: check.filled, empty: check.empty })
    if (!check.ok) failures += 1
    if (check.filled !== read.questions.length) failures += 1

    if (!keep) {
      const page = await session.page().catch(() => null)
      await page?.closeBrowser()
    }
  } finally {
    session.close()
    if (server) { server.closeAllConnections?.(); server.close() }
    if (profileDir) await rm(profileDir, { recursive: true, force: true }).catch(() => {})
  }

  process.stdout.write(`\n${failures === 0 ? 'PASS' : `FAIL (${failures})`}\n`)
  process.exitCode = failures === 0 ? 0 : 1
}

main().catch((error) => {
  process.stderr.write(`${error?.stack ?? error}\n`)
  process.exitCode = 1
})
