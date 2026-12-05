const list = await (await fetch('http://127.0.0.1:9411/json/list')).json()
const target = list.find((t) => t.type === 'page' && /dohomework/.test(t.url || ''))
const ws = new WebSocket(target.webSocketDebuggerUrl)
await new Promise((r) => ws.addEventListener('open', r, { once: true }))
let id = 0
const pending = new Map()
ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id) } })
const send = (method, params = {}) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })) })
const evalJs = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true })
  if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 160))
  return r.result?.result?.value
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const clickAt = async (x, y) => {
  for (const type of ['mousePressed', 'mouseReleased']) {
    await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 })
  }
}
const clickLabel = async (label) => {
  const box = await evalJs(`(() => {
    const hit = [...document.querySelectorAll('button, a, div, span')]
      .filter((el) => (el.innerText || '').trim() === ${JSON.stringify(label)} && el.getBoundingClientRect().width > 0)
      .pop()
    if (!hit) return null
    const r = hit.getBoundingClientRect()
    return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }
  })()`)
  if (!box) return false
  await clickAt(box.x, box.y)
  return true
}

// 当前可见题目的选项（带坐标），用于真实点击
const visibleOptions = () => evalJs(`(() => {
  const block = [...document.querySelectorAll('.examPaper_subject')].find((b) => b.getBoundingClientRect().height > 0)
  if (!block) return null
  const rows = [...block.querySelectorAll('.nodeLab')].map((row) => {
    const r = row.getBoundingClientRect()
    return {
      text: ((row.querySelector('.node_detail') || {}).textContent || '').trim(),
      checked: !!(row.querySelector('input') || {}).checked,
      x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2),
    }
  })
  const num = (block.querySelector('.subject_num') || {}).innerText || ''
  return { num, rows }
})()`)

const state = () => evalJs(`(() => [...document.querySelectorAll('.examPaper_subject')].map((b, i) => ({
  i,
  num: (b.querySelector('.subject_num') || {}).innerText || '',
  visible: b.getBoundingClientRect().height > 0,
  picked: [...b.querySelectorAll('.nodeLab')].filter((r) => (r.querySelector('input') || {}).checked)
    .map((r) => ((r.querySelector('.node_detail') || {}).textContent || '').trim().slice(0, 24)),
})))()`)

// 回到第 1 题
for (let i = 0; i < 5; i += 1) {
  const now = await visibleOptions()
  if (now && now.num.startsWith('1.') || (now && now.num === '1.')) break
  await clickLabel('上一题')
  await sleep(350)
}

const plan = [
  { q: 1, picks: ['《菊与刀》'] },
  { q: 2, picks: ['解剖一个国家的密码', '文化表象', '决策研究', '群体的'] },
  { q: 3, picks: ['动物性', '本能'] },
  { q: 4, picks: ['演绎法'] },
  { q: 5, picks: ['国家的文化实力'] },
]

for (const step of plan) {
  await sleep(300)
  const view = await visibleOptions()
  if (!view) { console.log('no visible question at', step.q); break }
  console.log(`--- Q${step.q} (page shows ${view.num.trim()}) ---`)
  for (const hint of step.picks) {
    const row = view.rows.find((r) => r.text.includes(hint))
    if (!row) { console.log('  MISS option:', hint); continue }
    await clickAt(row.x, row.y)
    await sleep(220)
    const after = await visibleOptions()
    const now = after.rows.find((r) => r.text.includes(hint))
    console.log(`  click "${hint}" -> checked=${now ? now.checked : 'n/a'}`)
  }
  const picked = (await visibleOptions()).rows.filter((r) => r.checked).map((r) => r.text.slice(0, 20))
  console.log('  picked now:', JSON.stringify(picked))
  if (step.q < 5) {
    const moved = await clickLabel('下一题')
    console.log('  下一题 ->', moved)
    await sleep(500)
  }
}

console.log('=== FINAL STATE ===')
console.log(JSON.stringify(await state(), null, 2))
ws.close()
