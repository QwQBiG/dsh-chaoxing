import { attachPage } from '../lib/browser.mjs'
const page = await attachPage({ port: 9411, timeoutMs: 20000 })
const info = await page.evaluate(`(() => {
  const out = { ue: typeof window.UE, editors: window.UE && window.UE.instants ? Object.keys(window.UE.instants).length : 0, q: {} }
  for (const qid of ['406112182', '406112185']) {
    const ta = document.querySelector('textarea[name="answerEditor' + qid + '1"], textarea[name="answer' + qid + '"]')
    out.q[qid] = ta ? { name: ta.getAttribute('name'), len: ta.value.length, head: ta.value.slice(0, 90) } : 'missing'
  }
  return out
})()`)
console.log(JSON.stringify(info, null, 2))
