import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  normalizeTitle,
  normalizeOption,
  stripOptionPrefix,
  questionKey,
  simhash,
  hamming64,
  optionCoverage,
  toHex64,
} from '../lib/model.mjs'

test('normalizeTitle drops numbering, type labels, punctuation and whitespace', () => {
  assert.equal(
    normalizeTitle('1. 【单选题】马克思主义产生的阶级基础是（  ）'),
    normalizeTitle('马克思主义产生的阶级基础是'),
  )
  assert.equal(normalizeTitle('(3) 下列说法正确的是？'), normalizeTitle('下列说法正确的是'))
  assert.equal(normalizeTitle('第12题：民主集中制'), normalizeTitle('民主集中制'))
})

test('normalizeTitle folds CJK compatibility variants', () => {
  assert.equal(normalizeTitle('⻛'), normalizeTitle('风'))
})

test('normalizeTitle strips inline markup and entities', () => {
  assert.equal(normalizeTitle('<p>甲&nbsp;&amp;&nbsp;乙</p>'), normalizeTitle('甲乙'))
})

test('stripOptionPrefix removes common letter prefixes only', () => {
  assert.equal(stripOptionPrefix('A. 生产力'), '生产力')
  assert.equal(stripOptionPrefix('b、生产关系'), '生产关系')
  assert.equal(stripOptionPrefix('（C）上层建筑'), '上层建筑')
  assert.equal(stripOptionPrefix('A'), 'A')
  assert.equal(stripOptionPrefix('Android 系统'), 'Android 系统')
})

test('normalizeOption is insensitive to letter prefix and punctuation', () => {
  assert.equal(normalizeOption('A. 生产力。'), normalizeOption('生产力'))
})

test('questionKey is stable across option order and letter prefixes', () => {
  const a = {
    type: 0,
    title: '1. 马克思主义产生的阶级基础是',
    options: [{ text: 'A. 无产阶级' }, { text: 'B. 资产阶级' }],
  }
  const b = {
    type: 0,
    title: '马克思主义产生的阶级基础是',
    options: ['B、资产阶级', 'A、无产阶级'],
  }
  assert.equal(questionKey(a), questionKey(b))
})

test('questionKey changes when the option set changes', () => {
  const base = { type: 0, title: '中国的根本政治制度是' }
  const a = questionKey({ ...base, options: ['人民代表大会制度', '政治协商制度'] })
  const b = questionKey({ ...base, options: ['人民代表大会制度', '民族区域自治制度'] })
  assert.notEqual(a, b)
})

test('questionKey rejects a stem too short to identify', () => {
  assert.equal(questionKey({ type: 0, title: '1.', options: ['A. 甲'] }), null)
})

test('simhash distinguishes near-duplicate stems and separates unrelated ones', () => {
  const near = hamming64(simhash('民主集中制是民主基础上的集中'), simhash('民主集中制是民主基础上的集中和集中指导下的民主'))
  const far = hamming64(simhash('民主集中制是民主基础上的集中'), simhash('牛顿第二定律的表达式'))
  assert.ok(near < far, `near=${near} far=${far}`)
  assert.ok(near <= 20)
})

test('hamming64 round-trips through hex', () => {
  const h = simhash('测试字符串')
  assert.equal(hamming64(h, h), 0)
  assert.equal(BigInt(`0x${toHex64(h)}`), h)
})

test('optionCoverage punishes a different option set', () => {
  assert.equal(optionCoverage(['甲', '乙'], ['乙', '甲']), 1)
  assert.equal(optionCoverage(['甲', '乙'], ['甲', '丙']), 0.5)
  assert.equal(optionCoverage([], []), 1)
})
