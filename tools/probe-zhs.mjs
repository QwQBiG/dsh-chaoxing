import { attachPage } from '../lib/browser.mjs'
const page = await attachPage({ port: 9411, urlMatch: 'dohomework', timeoutMs: 20000 })
const info = await page.evaluate(`(() => {
  const stem = document.querySelector('.examPaper_subject .subject_stem')
  const out = []
  for (const el of [stem, ...stem.querySelectorAll('*')]) {
    const t = (el.textContent || '').trim()
    const r = el.getBoundingClientRect()
    if (t.length > 3 || el.children.length === 0) {
      out.push({
        tag: el.tagName, cls: String(el.className).slice(0, 34),
        text: t.slice(0, 40), len: t.length,
        x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height),
      })
    }
  }
  const overlays = [...document.querySelectorAll('.examPaper_subject ~ *, .subject_stem + *')].map((el) => ({
    tag: el.tagName, cls: String(el.className).slice(0, 30), text: (el.textContent || '').trim().slice(0, 30),
  }))
  return { nodes: out.slice(0, 25), overlays: overlays.slice(0, 6) }
})()`)
console.log(JSON.stringify(info, null, 2))
