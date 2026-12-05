import { attachPage } from '../lib/browser.mjs'
const page = await attachPage({ port: 9411, urlMatch: 'zhihuishu', timeoutMs: 20000 })
const payloads = await page.captureJson(/doHomework/i, () => page.reload({ settleMs: 1500, stableForMs: 800 }))
console.log('payloads:', payloads.length)
for (const p of payloads.slice(0, 2)) {
  const parts = p?.rt?.examBase?.workExamParts
  console.log('parts:', Array.isArray(parts) ? parts.length : 'n/a', '| first stem:', parts ? String(parts[0]?.questionDtos?.[0]?.name ?? '').slice(0, 60) : '')
}
