/**
 * Capture the live paper's markup as a test fixture.
 *
 *   node tools/capture-fixture.mjs --out fixtures/paper.html
 *
 * Read-only: it attaches to whatever page the plugin browser is already showing, pulls the form
 * element verbatim, and writes it out with the page's own handlers replaced by a small shim. Use it
 * after the platform changes its DOM, so the regression tests keep running against real markup
 * instead of a hand-written guess.
 */

import { writeFile } from 'node:fs/promises'
import path from 'node:path'

import { attachPage, ensureBrowser } from '../lib/browser.mjs'

const argv = process.argv.slice(2)
const flag = (name, fallback) => {
  const index = argv.indexOf(`--${name}`)
  if (index < 0) return fallback
  return argv[index + 1] ?? fallback
}

const outFile = path.resolve(flag('out', 'fixtures/paper.html'))
const url = flag('url', null)

const CAPTURE = `(() => {
  const first = document.querySelector('div.questionLi, div.singleQuesId')
  if (!first) return { error: 'no question container on this page' }
  const form = document.querySelector('form')
  const holder = form && form.contains(first) ? form : first.parentElement
  const questions = document.querySelectorAll('div.singleQuesId, div.questionLi')
  const types = {}
  for (const node of questions) {
    const name = node.getAttribute('typename') || '?'
    types[name] = (types[name] || 0) + 1
  }
  return {
    html: holder.outerHTML,
    count: questions.length,
    types,
    title: document.title,
    url: location.href,
  }
})()`

/**
 * The real handlers live in the platform's bundle, which cannot be captured. These reproduce only
 * what the submit payload depends on, so the fixture still exercises the same state transitions.
 */
const SHIM = `
<script>
  function addChoice(el) {
    var qid = el.getAttribute('qid')
    var root = document.getElementById('question' + qid)
    if (!root) return
    Array.prototype.forEach.call(root.querySelectorAll('[qid][qtype]'), function (x) { x.classList.remove('check_answer') })
    el.classList.add('check_answer')
    var span = el.querySelector('.num_option')
    var data = span ? span.getAttribute('data') : ''
    var input = root.querySelector('input[name="answer' + qid + '"]')
    if (input) input.value = data
  }
  function addChoiceKeyDown(event) {
    if (event && (event.key === 'Enter' || event.key === ' ')) addChoice(event.currentTarget || event.target)
  }
  function addMultipleChoice(el) {
    var qid = el.getAttribute('qid')
    var root = document.getElementById('question' + qid)
    if (!root) return
    el.classList.toggle('check_answer')
    var letters = []
    Array.prototype.forEach.call(root.querySelectorAll('[qid][qtype].check_answer'), function (x) {
      var span = x.querySelector('.num_option')
      if (span) letters.push(span.getAttribute('data'))
    })
    var input = root.querySelector('input[name="answer' + qid + '"]')
    if (input) input.value = letters.sort().join('')
  }
  function btnBlueSubmit() { window.__submitted = true }
  function savePaper() { window.__saved = true }
</script>
`

/**
 * Keep the handlers: the shim below defines every function the paper calls, so a click still runs
 * the same state transition. Stripping them silently turns every click into a no-op, which is
 * exactly the false-pass this fixture exists to prevent.
 */
function keepHandlers(html) {
  return html
}

/**
 * The capture must represent an *unanswered* paper. A live page may carry leftover selections, so
 * clear every answer field and selection marker; `answertype` is structural and stays.
 */
function sanitize(html) {
  return html
    .replace(/(name="answer\d+"[^>]*?value=")[^"]*"/g, '$1"')
    .replace(/(<input[^>]*name="answer\d+"[^>]*?)(\s+value="[^"]*")/g, '$1 value=""')
    // Selection is recorded three ways on the live page: a class, an aria flag, and the hidden
    // field. All three have to be cleared or the fixture starts out half-answered.
    .replace(/\saria-checked="true"/gi, ' aria-checked="false"')
    .replace(/\sclass="([^"]*?)\s*check_answer([^"]*)"/g, ' class="$1$2"')
    .replace(/class="check_answer\s*([^"]*)"/g, 'class="$1"')
}

async function main() {
  await ensureBrowser({ port: 9411 })
  const page = await attachPage({ port: 9411 })
  if (url) await page.navigate(url, { settleMs: 1500 })

  // The paper is server-rendered but arrives a beat after readyState flips, so poll.
  let capture = null
  const deadline = Date.now() + 20000
  while (Date.now() < deadline) {
    capture = await page.evaluate(CAPTURE)
    if (!capture.error) break
    await new Promise((resolve) => setTimeout(resolve, 400))
  }
  if (capture.error) throw new Error(capture.error)

  const body = sanitize(keepHandlers(capture.html))
  const doc = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>${capture.title || '作业'}</title>
<!--
  Captured from a live Chaoxing paper by tools/capture-fixture.mjs.
  Markup is verbatim; inline handlers are stripped and replaced by the shim at the end of the body,
  because the platform's own script bundle cannot be captured. Source: ${capture.url}
-->
<style>
  body { font-family: "Microsoft YaHei", system-ui, sans-serif; margin: 0; background: #f5f7fb; }
  .questionLi { background: #fff; padding: 16px 20px; margin: 10px auto; max-width: 980px; border-radius: 6px; }
  .answerBg { padding: 8px 10px; border-radius: 4px; cursor: pointer; }
  .answerBg.check_answer { background: #e7eeff; }
  #paperBar { position: sticky; top: 0; background: #3b4a63; color: #fff; padding: 10px 20px; display: flex; gap: 12px; align-items: center; }
  #paperBar button { padding: 6px 18px; }
</style>
</head>
<body>
<div id="paperBar">
  <span>${capture.title || '作业'}</span>
  <span style="margin-left:auto"></span>
  <button type="button" onclick="savePaper()">暂时保存</button>
  <button type="button" onclick="btnBlueSubmit()">提交</button>
</div>
${body}
${SHIM}
</body>
</html>
`
  await writeFile(outFile, doc, 'utf8')
  process.stdout.write(`captured ${capture.count} questions (${JSON.stringify(capture.types)}) -> ${outFile}\n`)
  process.stdout.write(`bytes: ${doc.length}\n`)
}

main()
  .catch((error) => {
    process.stderr.write(`${error?.stack ?? error}\n`)
    process.exitCode = 1
  })
  .then(() => process.exit(process.exitCode ?? 0))
