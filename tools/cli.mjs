/**
 * Drive the plugin's browser from a terminal, one step at a time.
 *
 *   node tools/cli.mjs status [--port 9411] [--browser auto|edge|chrome]
 *   node tools/cli.mjs open --url "<url>" [--port 9420] [--browser chrome] [--exe <path>] [--data-dir <dir>]
 *   node tools/cli.mjs read [--out questions.json]
 *   node tools/cli.mjs fill --answers answers.json [--check strict] [--dry-run]
 *   node tools/cli.mjs check
 *
 * Nothing here can submit a paper: the fill path stops at the last click.
 */

import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'

import { ChaoxingSession } from '../lib/session.mjs'

const argv = process.argv.slice(2)
const command = argv[0]
const flags = {}
for (let i = 1; i < argv.length; i += 1) {
  const token = argv[i]
  if (!token.startsWith('--')) continue
  const key = token.slice(2)
  const next = argv[i + 1]
  if (next && !next.startsWith('--')) { flags[key] = next; i += 1 } else { flags[key] = true }
}

const session = new ChaoxingSession({
  edgePort: Number(flags.port ?? 9411),
  browser: flags.browser ?? 'auto',
  browserExe: flags.exe ?? '',
  userDataDir: flags['data-dir'] ?? '',
  settleMs: 400,
  clickDelayMs: 60,
})

function out(value) {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`)
}

async function main() {
  if (command === 'status') {
    const status = await session.status()
    out(status)
    return
  }

  if (command === 'open') {
    if (!flags.url) throw new Error('open needs --url')
    const page = await session.page({ url: flags.url })
    const url = await page.url()
    const login = await page.loginState()
    out({ url, login, hint: login === 'content' ? 'ready to read' : 'sign in inside the opened window, then run: node tools/cli.mjs read' })
    return
  }

  if (command === 'read') {
    const read = await session.read({ url: flags.url, reload: flags.reload === true })
    const summary = {
      url: read.url,
      questionCount: read.questions.length,
      textDecode: read.textDecode,
      page: read.page,
      font: read.font,
      frames: read.frames,
      glyphs: read.glyphs ? { status: read.glyphs.status, unknown: read.glyphs.unknown, png: read.glyphs.png, cells: read.glyphs.cells.length } : null,
      questions: read.questions.map((q) => ({
        qid: q.qid,
        number: q.number,
        type: q.type,
        typeLabel: q.typeLabel,
        title: q.title,
        options: q.options.map((o) => `${o.letter}. ${o.text}${o.value ? ` [${o.value}]` : ''}`),
        current: q.current,
        blanks: q.blanks,
        reviewed: q.reviewed,
      })),
    }
    if (flags.out) {
      await writeFile(path.resolve(flags.out), JSON.stringify(summary, null, 2), 'utf8')
      process.stdout.write(`wrote ${path.resolve(flags.out)}\n`)
    }
    out({ ...summary, questions: undefined })
    process.stdout.write(`\n${read.questions.length} questions\n`)
    for (const q of read.questions) {
      const opts = q.options.map((o) => `${o.letter}.${o.text}`).join(' ')
      process.stdout.write(`${q.number}. [${q.type}] ${q.title}\n   ${opts || `(blank fields: ${q.blanks?.count ?? 0})`}\n`)
    }
    return
  }

  if (command === 'fill') {
    if (!flags.answers) throw new Error('fill needs --answers <file.json>')
    const raw = JSON.parse(await readFile(path.resolve(flags.answers), 'utf8'))
    const answers = Array.isArray(raw) ? raw : raw.answers
    if (!Array.isArray(answers)) throw new Error('answers file must be a JSON array or { answers: [...] }')
    // Each CLI run is a fresh process, so the in-memory read from a previous command is gone.
    if (!session.lastRead) await session.read({ url: flags.url })
    const result = await session.fill({
      answers,
      check: flags.check ?? 'readback',
      allowBlank: flags['allow-blank'] === true,
      dryRun: flags['dry-run'] === true,
    })
    out(result)
    return
  }

  if (command === 'check') {
    if (!session.lastRead) await session.read({ url: flags.url })
    out(await session.check({}))
    return
  }

  if (command === 'shot') {
    const page = await session.page()
    const file = path.resolve(flags.out ?? 'tmp-inspect/shot.png')
    const target = flags.q ? `#question${flags.q}` : null
    if (target) await page.scrollTo(target)
    await new Promise((resolve) => setTimeout(resolve, 250))
    await writeFile(file, await page.screenshot({ fullPage: false }))
    process.stdout.write(`wrote ${file}\n`)
    return
  }

  throw new Error(`unknown command: ${command ?? '(none)'}. Use status|open|read|fill|check`)
}

main()
  .catch((error) => {
    process.stderr.write(`${error?.stack ?? error}\n`)
    process.exitCode = 1
  })
  .finally(() => {
    // Leave the browser running so the sign-in survives; only the DevTools socket is released.
    session.close()
  })
