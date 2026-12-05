import { attachPage } from '../lib/browser.mjs'
const page = await attachPage({ port: 9411, urlMatch: 'zhihuishu', timeoutMs: 20000 })
await page.bringToFront()
console.log('url:', (await page.url()).slice(-60))
const before = await page.shadowTexts('.examPaper_subject').catch((e) => 'ERR ' + e.message)
console.log('shadowTexts before reload:', JSON.stringify(before).slice(0, 200))
await page.reload({ settleMs: 1500, stableForMs: 800 })
await new Promise((r) => setTimeout(r, 2500))
const after = await page.shadowTexts('.examPaper_subject').catch((e) => 'ERR ' + e.message)
console.log('shadowTexts after reload:', JSON.stringify(after).slice(0, 400))
const px = await page.evaluate(`(() => {
  const b = [...document.querySelectorAll('.examPaper_subject')].find((x) => x.getBoundingClientRect().height > 0)
  const stem = b && b.querySelector('.subject_describe')
  const r = stem ? stem.getBoundingClientRect() : null
  return { text: stem ? stem.textContent.trim().slice(0, 40) : '', h: r ? Math.round(r.height) : 0 }
})()`)
console.log('visible stem dom:', JSON.stringify(px))
