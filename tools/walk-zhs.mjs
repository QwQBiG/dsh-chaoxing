// 走一遍智慧树的 5 道题：穿透读题干 + 选项文本 + 当前选中；只翻页，不点提交/暂存
const list = await (await fetch('http://127.0.0.1:9411/json/list')).json()
const target = list.find((t) => t.type === 'page' && /dohomework/.test(t.url || ''))
if (!target) { console.log('NO TARGET'); process.exit(1) }
const ws = new WebSocket(target.webSocketDebuggerUrl)
await new Promise((r) => ws.addEventListener('open', r, { once: true }))
let id = 0
const pending = new Map()
ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id) } })
const send = (method, params = {}) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })) })
const evalJs = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
  if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 200))
  return r.result?.result?.value
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// 题干在 closed shadow root 里：用 pierce 的 DOM 树取文本
async function stemText() {
  const doc = await send('DOM.getDocument', { depth: -1, pierce: true })
  let text = ''
  const walk = (node, underStem) => {
    if (!node) return
    const attrs = node.attributes || []
    const cls = attrs[attrs.indexOf('class') + 1] || ''
    const here = underStem || /subject_describe/.test(cls)
    if (here) {
      for (const sr of node.shadowRoots || []) for (const kid of sr.children || []) collect.push(kid.nodeId)
    }
    for (const child of node.children || []) walk(child, here)
    for (const sr of node.shadowRoots || []) walk(sr, here)
  }
  const collect = []
  walk(doc.result.root, false)
  for (const nodeId of collect) {
    const html = await send('DOM.getOuterHTML', { nodeId })
    const raw = html.result?.outerHTML || ''
    text += raw.replace(/<[^>]*>/g, ' ')
  }
  return text.replace(/\s+/g, ' ').trim()
}

async function clickText(label) {
  const box = await evalJs(`(() => {
    const nodes = [...document.querySelectorAll('button, a, div, span, li')]
    const hit = nodes.reverse().find((el) => (el.innerText || '').trim() === ${JSON.stringify(label)} && el.getBoundingClientRect().width > 0)
    if (!hit) return null
    hit.scrollIntoView({ block: 'center' })
    const r = hit.getBoundingClientRect()
    return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }
  })()`)
  if (!box) return false
  for (const type of ['mousePressed', 'mouseReleased']) {
    await send('Input.dispatchMouseEvent', { type, x: box.x, y: box.y, button: 'left', clickCount: 1 })
  }
  return true
}

const out = []
for (let step = 1; step <= 6; step += 1) {
  await sleep(400)
  const meta = await evalJs(`(() => {
    const num = (document.querySelector('.subject_num') || {}).innerText || ''
    const type = (document.querySelector('.subject_type') || {}).innerText || ''
    const opts = [...document.querySelectorAll('.examPaper_subject .nodeLab')].map((row, i) => ({
      i, letter: ((row.querySelector('.ABCase') || {}).innerText || '').trim(),
      text: ((row.querySelector('.node_detail') || {}).textContent || '').trim(),
      inputType: (row.querySelector('input') || {}).type || '',
      value: (row.querySelector('input') || {}).value || '',
      checked: !!(row.querySelector('input') || {}).checked,
      cls: (row.querySelector('.flagChecked') || {}).className || '',
    }))
    const hidden = [...document.querySelectorAll('.examPaper_subject input[type=hidden]')].map((i) => i.value)
    return { num, type, opts, hidden }
  })()`)
  const stem = await stemText()
  out.push({ step, ...meta, stem })
  const advanced = await clickText('下一题')
  if (!advanced) break
}
console.log(JSON.stringify(out, null, 2))
ws.close()
