/**
 * Read-only page inspector. Never clicks, never types.
 *
 *   node tools/inspect.mjs --url "<chaoxing url>" [--q 11] [--out dir]
 *
 * Prints every execution context, the question-type histogram of the frame that holds the paper,
 * and the outerHTML of one question. `--q` is 1-based, matching the numbers on the page.
 */

import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'

import { attachPage, ensureBrowser } from '../lib/browser.mjs'

const argv = process.argv.slice(2)
const flag = (name, fallback = null) => {
  const index = argv.indexOf(`--${name}`)
  if (index < 0) return fallback
  const next = argv[index + 1]
  return next && !next.startsWith('--') ? next : true
}

const url = flag('url')
const outDir = path.resolve(flag('out', 'tmp-inspect'))
const qIndex = Number(flag('q', 0))

if (!url) {
  process.stderr.write('usage: node tools/inspect.mjs --url "<url>" [--q N] [--out dir]\n')
  process.exit(2)
}

const PROBE = `(() => {
  const text = document.body ? document.body.innerText : ''
  return {
    url: location.href,
    title: document.title,
    ready: document.readyState,
    bodyLength: text.length,
    head: text.slice(0, 300),
    counts: {
      singleQuesId: document.querySelectorAll('div.singleQuesId').length,
      questionLi: document.querySelectorAll('div.questionLi').length,
      timu: document.querySelectorAll('div.TiMu').length,
      zyTitle: document.querySelectorAll('div.Zy_TItle').length,
      markName: document.querySelectorAll('.mark_name').length,
      answerBg: document.querySelectorAll('.answerBg').length,
      stemAnswer: document.querySelectorAll('.stem_answer').length,
      answerInputs: document.querySelectorAll('input[name^="answer"]').length,
      iframes: document.querySelectorAll('iframe').length,
      fontCx: document.querySelectorAll('.font-cxsecret').length,
      cxSecretStyle: document.querySelectorAll('#cxSecretStyle').length,
    },
    types: (() => {
      const out = {}
      for (const node of document.querySelectorAll('div.singleQuesId, div.questionLi')) {
        const name = node.getAttribute('typename') || '?'
        out[name] = (out[name] || 0) + 1
      }
      return out
    })(),
  }
})()`

const DUMP = `(() => {
  const nodes = document.querySelectorAll('div.singleQuesId, div.questionLi')
  const node = nodes[${qIndex}]
  if (!node) return { error: 'no question at index ${qIndex}', total: nodes.length }
  const html = node.outerHTML
  return {
    index: ${qIndex},
    id: node.id,
    typename: node.getAttribute('typename'),
    length: html.length,
    html: html.length > 9000 ? html.slice(0, 9000) + '\\n<!-- truncated -->' : html,
  }
})()`

async function main() {
  await ensureBrowser({ port: 9411 })
  const page = await attachPage({ port: 9411 })
  await page.navigate(url, { settleMs: 1500 })
  await mkdir(outDir, { recursive: true })

  process.stdout.write(`url: ${await page.url()}\ncontexts: ${page.contexts.length}\n\n`)

  let holder = null
  for (const ctx of page.contexts) {
    const info = await page.evaluate(PROBE, { sessionId: ctx.sessionId, contextId: ctx.contextId }).catch((error) => ({ error: error.message }))
    if (info.counts) {
      process.stdout.write(`${ctx.origin}\n  title: ${info.title}\n  counts: ${JSON.stringify(info.counts)}\n  types: ${JSON.stringify(info.types)}\n`)
      if (!holder && info.counts.singleQuesId > 0) holder = ctx
    } else {
      process.stdout.write(`${ctx.origin}\n  ${info.error}\n`)
    }
    process.stdout.write('\n')
  }

  if (!holder) {
    process.stdout.write('no frame reports question containers\n')
    return
  }

  const dump = await page.evaluate(DUMP, { sessionId: holder.sessionId, contextId: holder.contextId })
  const file = path.join(outDir, `question-${qIndex}.html`)
  await writeFile(file, dump.html ?? dump.error ?? '(none)', 'utf8')
  process.stdout.write(`question frame: ${holder.origin}\n`)
  process.stdout.write(`question[${qIndex}] ${dump.id} typename=${dump.typename} bytes=${dump.length}\n`)
  process.stdout.write(`wrote ${file}\n`)
}

main()
  .catch((error) => {
    process.stderr.write(`${error?.stack ?? error}\n`)
    process.exitCode = 1
  })
  .finally(async () => {
    void 0
  })
  .then(() => process.exit(process.exitCode ?? 0))
