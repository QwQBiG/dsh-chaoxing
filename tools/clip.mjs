import { attachPage } from '../lib/browser.mjs'
import { writeFile } from 'node:fs/promises'
const page = await attachPage({ port: 9411, urlMatch: '459274', timeoutMs: 20000 })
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
for (let i = 0; i < 12; i += 1) { if ((await visibleNum()) === '1') break; await clickLabel('上一题'); await new Promise((r) => setTimeout(r, 400)) }
const stems = []
for (let q = 1; q <= 10; q += 1) {
  const rect = await evalJs(`(() => {
    const b = [...document.querySelectorAll('.examPaper_subject')].find((x) => x.getBoundingClientRect().height > 0)
    const stem = b && b.querySelector('.subject_describe')
    if (!stem) return null
    stem.scrollIntoView({ block: 'center' })
    const r = stem.getBoundingClientRect()
    return { x: Math.max(0, r.x - 6), y: Math.max(0, r.y - 6), width: Math.min(r.width + 12, 1300), height: Math.max(r.height + 12, 30) }
  })()`)
  const shot = await page.captureScreenshot
    ? await page.captureScreenshot(rect)
    : null
  console.log('q', q, 'rect', JSON.stringify(rect), 'shot?', !!shot)
  if (q < 10) { await clickLabel('下一题'); await new Promise((r) => setTimeout(r, 800)) }
}
