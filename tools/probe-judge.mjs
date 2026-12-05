import { attachPage } from '../lib/browser.mjs'
const page = await attachPage({ port: 9411, urlMatch: '459274', timeoutMs: 20000 })
await page.bringToFront()
// 走到第 7 题
const clickLabel = async (label) => {
  const box = await page.evaluate(`(() => {
    const hit = [...document.querySelectorAll('button, a, div, span')].filter((el) => (el.innerText || '').trim() === ${JSON.stringify(label)} && el.getBoundingClientRect().width > 0).pop()
    if (!hit) return null
    hit.scrollIntoView({ block: 'center' })
    const r = hit.getBoundingClientRect()
    return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }
  })()`)
  if (!box) return false
  await page.click(box.x, box.y); return true
}
const visible = () => page.evaluate(`(() => { const b = [...document.querySelectorAll('.examPaper_subject')].find((x) => x.getBoundingClientRect().height > 0); return b ? ((b.querySelector('.subject_num')||{}).innerText||'').trim().replace('.', '') : '' })()`)
for (let i = 0; i < 12; i += 1) { const n = await visible(); if (n === '7') break; await clickLabel(Number(n || 1) < 7 ? '下一题' : '上一题'); await new Promise((r) => setTimeout(r, 400)) }
console.log('on', await visible())
// 看第 7 题的行结构
console.log(await page.evaluate(`(() => {
  const b = [...document.querySelectorAll('.examPaper_subject')].find((x) => x.getBoundingClientRect().height > 0)
  const rows = [...b.querySelectorAll('.nodeLab')]
  return JSON.stringify(rows.map((r) => ({ cls: String(r.className), html: r.innerHTML.replace(/\\s+/g, ' ').slice(0, 160) })))
})()`))
// DOM click 第一行，再看选中
await page.evaluate(`(() => { const b = [...document.querySelectorAll('.examPaper_subject')].find((x) => x.getBoundingClientRect().height > 0); b.querySelectorAll('.nodeLab')[0].click(); return true })()`)
await new Promise((r) => setTimeout(r, 600))
console.log('after dom click:', await page.evaluate(`(() => {
  const b = [...document.querySelectorAll('.examPaper_subject')].find((x) => x.getBoundingClientRect().height > 0)
  const rows = [...b.querySelectorAll('.nodeLab')]
  return JSON.stringify(rows.map((r) => ({ text: ((r.querySelector('.node_detail')||{}).textContent||'').trim(), checked: !!r.querySelector('input').checked, src: ((r.querySelector('img.flagChecked')||{}).src||'').split('/').pop().slice(0,8) })))
})()`))
