import { test } from 'node:test'
import assert from 'node:assert/strict'

import { TYPE } from '../lib/format.mjs'
import { buildPlan, auditPlan, diffVerify, verdictOf, CODES } from '../lib/guard.mjs'

const QUESTIONS = [
  { qid: '1', type: TYPE.SINGLE, title: '1. 中国的根本政治制度是', options: ['A. 人大', 'B. 政协'], titleKey: 'k1' },
  { qid: '2', type: TYPE.MULTIPLE, title: '2. 属于基本经济制度的有', options: ['A. 公有制', 'B. 按劳分配', 'C. 三权分立'], titleKey: 'k2' },
  { qid: '3', type: TYPE.JUDGE, title: '3. 地球是圆的', options: [], titleKey: 'k3' },
  { qid: '4', type: TYPE.BLANK, title: '4. 首都是____', options: [], titleKey: 'k4' },
]

function planOf(raw) {
  const plan = buildPlan(raw)
  const audit = auditPlan(plan, QUESTIONS, { minConfidence: 0.75 })
  return { plan, audit }
}

test('buildPlan rejects duplicate and missing qids', () => {
  const { items, issues } = buildPlan([
    { qid: '1', answer: 'A' },
    { qid: '1', answer: 'B' },
    { qid: '', answer: 'C' },
  ])
  assert.equal(items.length, 1)
  assert.deepEqual(issues.map((i) => i.code).sort(), [CODES.MISSING_QID, CODES.DUPLICATE_QID].sort())
})

test('a complete, well-formed plan passes', () => {
  const { audit } = planOf([
    { qid: '1', answer: 'A', confidence: 0.9 },
    { qid: '2', answer: 'C,A', confidence: 0.9 },
    { qid: '3', answer: '对', confidence: 0.9 },
    { qid: '4', answer: '北京', confidence: 0.9 },
  ])
  assert.equal(audit.ok, true, JSON.stringify(audit.issues))
  assert.equal(audit.stats.filled, 4)
  assert.equal(audit.stats.skipped, 0)
})

test('multiple answer is normalized to dictionary order before it reaches the page', () => {
  const { plan } = planOf([
    { qid: '1', answer: 'A' }, { qid: '2', answer: 'C,A' }, { qid: '3', answer: '对' }, { qid: '4', answer: '北京' },
  ])
  assert.equal(plan.items.find((i) => i.qid === '2').value, 'AC')
})

test('a missing answer blocks unless the caller allows blanks', () => {
  const answers = [
    { qid: '1', answer: 'A' }, { qid: '2', answer: 'A' }, { qid: '3', answer: '对' },
  ]
  const plan = buildPlan(answers)
  const strict = auditPlan(plan, QUESTIONS, { minConfidence: 0.75, allowBlank: false })
  assert.equal(strict.ok, false)
  assert.ok(strict.issues.some((i) => i.code === CODES.MISSING_ANSWER && i.qid === '4'))

  const lenient = auditPlan(plan, QUESTIONS, { minConfidence: 0.75, allowBlank: true })
  assert.equal(lenient.ok, true, JSON.stringify(lenient.issues))
  assert.equal(lenient.issues.filter((i) => i.severity === 'warn').length, 1)
})

test('a qid that is not on the page is a blocker', () => {
  const { audit } = planOf([
    { qid: '1', answer: 'A' }, { qid: '2', answer: 'A' }, { qid: '3', answer: '对' },
    { qid: '4', answer: '北京' }, { qid: '99', answer: 'A' },
  ])
  assert.equal(audit.ok, false)
  assert.ok(audit.issues.some((i) => i.code === CODES.UNKNOWN_QID))
})

test('a type disagreement between plan and page is a blocker', () => {
  const { audit } = planOf([
    { qid: '1', type: TYPE.MULTIPLE, answer: 'A' },
    { qid: '2', answer: 'A' }, { qid: '3', answer: '对' }, { qid: '4', answer: '北京' },
  ])
  assert.ok(audit.issues.some((i) => i.code === CODES.TYPE_MISMATCH))
})

test('an unformattable answer is a blocker, not a warning', () => {
  const { audit } = planOf([
    { qid: '1', answer: '第一个选项' },
    { qid: '2', answer: 'A' }, { qid: '3', answer: '对' }, { qid: '4', answer: '北京' },
  ])
  assert.equal(audit.ok, false)
  assert.ok(audit.issues.some((i) => i.code === CODES.BAD_FORMAT))
})

test('low confidence is only a warning so it reaches the user, never blocks silently', () => {
  const { audit } = planOf([
    { qid: '1', answer: 'A', confidence: 0.2 },
    { qid: '2', answer: 'A' }, { qid: '3', answer: '对' }, { qid: '4', answer: '北京' },
  ])
  assert.equal(audit.ok, true)
  assert.ok(audit.issues.some((i) => i.code === CODES.LOW_CONFIDENCE && i.qid === '1'))
})

test('a review page is refused before anything is clicked', () => {
  const reviewed = QUESTIONS.map((q) => ({ ...q, reviewed: true }))
  const plan = buildPlan([{ qid: '1', answer: 'A' }])
  const audit = auditPlan(plan, reviewed, {})
  assert.equal(audit.ok, false)
  assert.ok(audit.issues.some((i) => i.code === CODES.REVIEW_PAGE))
})

test('an empty page is refused', () => {
  const audit = auditPlan(buildPlan([]), [], {})
  assert.equal(audit.ok, false)
  assert.ok(audit.issues.some((i) => i.code === CODES.NO_QUESTIONS))
})

test('diffVerify confirms a clean readback', () => {
  const plan = buildPlan([
    { qid: '1', answer: 'A' }, { qid: '2', answer: 'CA' }, { qid: '3', answer: '对' }, { qid: '4', answer: '北京' },
  ])
  auditPlan(plan, QUESTIONS, {})
  const observed = [
    { qid: '1', titleKey: 'k1', selected: ['A'] },
    { qid: '2', titleKey: 'k2', selected: ['C', 'A'] },
    { qid: '3', titleKey: 'k3', selected: ['true'] },
    { qid: '4', titleKey: 'k4', value: '北京' },
  ]
  const verify = diffVerify(plan, observed)
  assert.equal(verify.ok, true, JSON.stringify(verify.issues))
  assert.equal(verify.checked, 4)
})

test('diffVerify catches a click that did not register', () => {
  const plan = buildPlan([{ qid: '1', answer: 'A' }])
  auditPlan(plan, [QUESTIONS[0]], {})
  const verify = diffVerify(plan, [{ qid: '1', titleKey: 'k1', selected: [] }])
  assert.equal(verify.ok, false)
  assert.equal(verify.issues[0].code, CODES.NOT_APPLIED)
})

test('diffVerify catches a stale selection left on the page', () => {
  const plan = buildPlan([{ qid: '1', answer: 'A' }])
  auditPlan(plan, [QUESTIONS[0]], {})
  const verify = diffVerify(plan, [
    { qid: '1', titleKey: 'k1', selected: ['A'] },
    { qid: '2', titleKey: 'k2', selected: ['B'] },
  ])
  assert.equal(verify.ok, false)
  assert.ok(verify.issues.some((i) => i.code === CODES.EXTRA_SELECTION))
})

test('diffVerify catches a page that reloaded with different questions', () => {
  const plan = buildPlan([{ qid: '1', answer: 'A' }])
  auditPlan(plan, [QUESTIONS[0]], {})
  const verify = diffVerify(plan, [{ qid: '1', titleKey: 'drifted', selected: ['A'] }])
  assert.equal(verify.ok, false)
  assert.equal(verify.issues[0].code, CODES.TITLE_DRIFT)
})

test('verdict reflects the check mode', () => {
  const plan = buildPlan([{ qid: '1', answer: 'A' }])
  const audit = auditPlan(plan, QUESTIONS, { allowBlank: true })
  const verify = diffVerify(plan, [{ qid: '1', titleKey: 'k1', selected: ['A'] }])
  assert.equal(verdictOf({ ok: false }, null, 'none'), 'refused')
  assert.equal(verdictOf(audit, verify, 'none'), 'filled')
  assert.equal(verdictOf(audit, verify, 'readback'), 'verified')
  assert.equal(verdictOf(audit, { ok: false }, 'readback'), 'drifted')
})

test('a partial second pass does not call the rest of the page drift', () => {
  // Second pass: only question 1 is submitted; question 2 was answered by an earlier round.
  const plan = buildPlan([{ qid: '1', answer: 'A' }])
  auditPlan(plan, QUESTIONS, { allowBlank: true })
  const observed = [
    { qid: '1', titleKey: 'k1', selected: ['A'] },
    { qid: '2', titleKey: 'k2', selected: ['B'] },
  ]
  const full = diffVerify(plan, observed)
  assert.equal(full.ok, false, 'a whole-page pass still reports the answer it did not place')
  assert.ok(full.issues.some((i) => i.code === CODES.EXTRA_SELECTION))

  const partial = diffVerify(plan, observed, { partial: true })
  assert.equal(partial.ok, true, JSON.stringify(partial.issues))
  assert.equal(partial.checked, 1)
})

test('a text answer that differs only in whitespace still counts as applied', () => {
  const plan = buildPlan([{ qid: '4', answer: '北京 是 首都' }])
  auditPlan(plan, QUESTIONS, {})
  const verify = diffVerify(plan, [{ qid: '4', titleKey: 'k4', value: '北京\n是\t首都' }])
  assert.equal(verify.ok, true, JSON.stringify(verify.issues))
  const drifted = diffVerify(plan, [{ qid: '4', titleKey: 'k4', value: '上海 是 首都' }])
  assert.equal(drifted.ok, false, 'a real difference must still be reported')
})

test('a missing row from another frame never shadows the real one', () => {
  // Editor iframes answer `missing: true` for a question they do not hold; those rows used to land
  // first in the merged readback and make every answer look unapplied.
  const plan = { items: [{ qid: '7', type: 4, value: '答案正文', titleKey: 'k7', confidence: 1 }] }
  const observed = [
    { qid: '7', missing: true },
    { qid: '7', missing: true },
    { qid: '7', titleKey: 'k7', value: '答案正文' },
  ]
  const verify = diffVerify(plan, observed)
  assert.equal(verify.ok, true, JSON.stringify(verify.issues))
})
