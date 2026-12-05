import { attachPage } from '../lib/browser.mjs'
import { writeFile } from 'node:fs/promises'
const page = await attachPage({ port: 9411, urlMatch: 'zhihuishu', timeoutMs: 20000 })
await page.bringToFront()
const evalJs = (expr) => page.evaluate(expr)
const visibleNum = () => evalJs(`(() => { const b = [...document.querySelectorAll('.examPaper_subject')].find((x) => x.getBoundingClientRect().height > 0); return b ? ((b.querySelector('.subject_num')||{}).innerText||'').trim().replace('.', '') : '' })()`)
const clickLabel = async (label) => {
  const box = await evalJs(`(() => {
    const hit = [...document.querySelectorAll('button, a, div, span')].filter((el) => (el.innerText || '').trim() === ${JSON.stringify(label)} && el.getBoundingClientRect().width > 0).pop()
    if (!hit) return null
    hit.scrollIntoView({ block: 'center' })
    const r = hit.getBoundingClientRect()
    return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }
  })()`)
  if (!box) return false
  await page.click(box.x, box.y)
  return true
}
// 回到第 1 题
for (let i = 0; i < 8; i += 1) {
  if ((await visibleNum()) === '1') break
  await clickLabel('上一题')
  await new Promise((r) => setTimeout(r, 450))
}
for (let q = 1; q <= 5; q += 1) {
  const num = await visibleNum()
  const shot = await page.screenshot()
  await writeFile(`tmp-zs-q${q}.png`, Buffer.from(shot, 'base64'))
  const opts = await evalJs(`(() => {
    const b = [...document.querySelectorAll('.examPaper_subject')].find((x) => x.getBoundingClientRect().height > 0)
    return [...b.querySelectorAll('.nodeLab')].map((r) => ((r.querySelector('.node_detail')||{}).textContent||'').trim())
  })()`)
  console.log(`Q${num} shot saved; options: ${JSON.stringify(opts)}`)
  if (q < 5) { await clickLabel('下一题'); await new Promise((r) => setTimeout(r, 900)) }
}
