import { attachPage } from '../lib/browser.mjs'
const page = await attachPage({ port: 9411, timeoutMs: 20000 })
const res = await page.runEverywhere('verify', { qids: ['406112182'] })
console.log('entries:', res.length)
for (const e of res) {
  const rows = e.value?.observed ?? []
  console.log(' origin', e.ctx.origin, '| err', e.error ?? '-', '| rows', rows.length)
  for (const r of rows) console.log('   qid', r.qid, 'missing', r.missing === true, 'type', r.type, 'valLen', (r.value ?? '').length, 'sel', JSON.stringify(r.selected ?? null))
}
