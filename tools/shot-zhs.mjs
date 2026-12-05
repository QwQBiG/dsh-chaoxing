import { attachPage } from '../lib/browser.mjs'
import { writeFile } from 'node:fs/promises'
const page = await attachPage({ port: 9411, urlMatch: 'dohomework', timeoutMs: 20000 })
await page.bringToFront()
const shot = await page.screenshot()
await writeFile('tmp-zhs-final.png', Buffer.from(shot, 'base64'))
const info = await page.evaluate(`(() => {
  const text = (document.body.innerText || '').replace(/\\s+/g, ' ')
  const pct = (text.match(/完成率\\s*([0-9]+%)/) || [])[1] || ''
  const submitted = /已提交/.test(text)
  return { pct, submitted, buttons: ['提交作业', '暂存作业'].map((b) => b + ':' + text.includes(b)) }
})()`)
console.log(JSON.stringify(info))
console.log('screenshot bytes:', Buffer.from(shot, 'base64').length)
