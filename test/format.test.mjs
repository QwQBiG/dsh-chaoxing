import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  TYPE,
  KNOWN_TYPES,
  collectLetters,
  normalizeJudge,
  formatAnswer,
  isLongAnswerType,
  isValidAnswer,
  countBlanks,
} from '../lib/format.mjs'

const OPTS = ['A. 甲', 'B. 乙', 'C. 丙', 'D. 丁']

test('collectLetters handles bare runs, separators and prose', () => {
  assert.deepEqual(collectLetters('ACD'), ['A', 'C', 'D'])
  assert.deepEqual(collectLetters('a,c,d'), ['A', 'C', 'D'])
  assert.deepEqual(collectLetters('A、C'), ['A', 'C'])
  assert.deepEqual(collectLetters('选A和C'), ['A', 'C'])
  assert.deepEqual(collectLetters('答案是(B)'), ['B'])
  assert.deepEqual(collectLetters(['A', 'C']), ['A', 'C'])
  assert.deepEqual(collectLetters('答案：无'), [])
})

test('collectLetters does not read English words as letters', () => {
  assert.deepEqual(collectLetters('All of the above'), [])
  assert.deepEqual(collectLetters('B 项'), ['B'])
})

test('normalizeJudge maps every platform spelling to true/false', () => {
  for (const value of ['true', '对', '正确', '√', '是', 'T', '1', 'A']) {
    assert.equal(normalizeJudge(value), 'true', value)
  }
  for (const value of ['false', '错', '错误', '×', '否', 'F', '0', 'B', '不对', '不正确']) {
    assert.equal(normalizeJudge(value), 'false', value)
  }
  assert.equal(normalizeJudge(''), null)
  assert.equal(normalizeJudge('不确定'), null)
})

test('single answer rejects multi-letter and out-of-range output', () => {
  assert.deepEqual(formatAnswer(TYPE.SINGLE, 'b', OPTS), { ok: true, value: 'B' })
  assert.equal(formatAnswer(TYPE.SINGLE, 'AB', OPTS).ok, false)
  assert.equal(formatAnswer(TYPE.SINGLE, 'E', OPTS).reason, 'letter-out-of-range:E')
  assert.equal(formatAnswer(TYPE.SINGLE, '', OPTS).reason, 'empty')
})

test('multiple answer is deduplicated and dictionary-ordered', () => {
  assert.deepEqual(formatAnswer(TYPE.MULTIPLE, 'C,A,D', OPTS), { ok: true, value: 'ACD' })
  assert.deepEqual(formatAnswer(TYPE.MULTIPLE, 'a a c', OPTS), { ok: true, value: 'AC' })
  assert.deepEqual(formatAnswer(TYPE.MULTIPLE, ['C', 'A'], OPTS), { ok: true, value: 'AC' })
})

test('judge answer always lands on the platform value, not the label', () => {
  assert.deepEqual(formatAnswer(TYPE.JUDGE, '正确'), { ok: true, value: 'true' })
  assert.deepEqual(formatAnswer(TYPE.JUDGE, '错'), { ok: true, value: 'false' })
  assert.equal(formatAnswer(TYPE.JUDGE, '大概吧', OPTS).ok, false)
})

test('blank answer joins multiple blanks with a pipe', () => {
  assert.deepEqual(formatAnswer(TYPE.BLANK, ['生产力', '生产关系']), { ok: true, value: '生产力|生产关系' })
  assert.deepEqual(formatAnswer(TYPE.BLANK, ' 生产力 | 生产关系 '), { ok: true, value: '生产力|生产关系' })
})

test('isValidAnswer enforces ordering and shape per type', () => {
  assert.equal(isValidAnswer(TYPE.MULTIPLE, 'ACD', OPTS), true)
  assert.equal(isValidAnswer(TYPE.MULTIPLE, 'CA', OPTS), false, 'not dictionary ordered')
  assert.equal(isValidAnswer(TYPE.MULTIPLE, 'AA', OPTS), false, 'duplicate letter')
  assert.equal(isValidAnswer(TYPE.SINGLE, 'E', OPTS), false, 'out of range')
  assert.equal(isValidAnswer(TYPE.JUDGE, 'true', OPTS), true)
  assert.equal(isValidAnswer(TYPE.JUDGE, '正确', OPTS), false)
  assert.equal(isValidAnswer(TYPE.ESSAY, '任意文字', OPTS), true)
})

test('countBlanks finds underscore blanks and numbered blanks', () => {
  assert.equal(countBlanks('中国的首都是______，最大的城市是______。'), 2)
  assert.equal(countBlanks('（1）____ （2）____'), 2)
  assert.equal(countBlanks('没有空'), 0)
})

test('the codes observed on real papers are named, not guessed at', () => {
  // 5/6/7 turned up on live assignments: glossary, discussion, and the physics calculation type.
  assert.deepEqual([...KNOWN_TYPES].sort((a, b) => a - b), [0, 1, 2, 3, 4, 5, 6, 7])
  assert.equal(TYPE.GLOSSARY, 5)
  assert.equal(TYPE.DISCUSSION, 6)
  assert.equal(TYPE.CALCULATION, 7)
})

test('long-answer types take free text and never go through letter parsing', () => {
  for (const type of [TYPE.ESSAY, TYPE.GLOSSARY, TYPE.DISCUSSION, TYPE.CALCULATION]) {
    assert.equal(isLongAnswerType(type), true, `type ${type} is a long answer`)
    // "B" is the letter B here, not option B: it is stored as text and must survive unchanged.
    assert.deepEqual(formatAnswer(type, 'B'), { ok: true, value: 'B' })
    assert.deepEqual(formatAnswer(type, '解：v = 3t² + 2'), { ok: true, value: '解：v = 3t² + 2' })
    assert.equal(formatAnswer(type, '   ').ok, false, 'blank text is rejected')
    assert.equal(isValidAnswer(type, 'B'), true)
    assert.equal(isValidAnswer(type, ''), false)
  }
  for (const type of [TYPE.SINGLE, TYPE.MULTIPLE, TYPE.BLANK, TYPE.JUDGE]) {
    assert.equal(isLongAnswerType(type), false, `type ${type} is not a long answer`)
  }
})

test('an essay keeps its pipe characters; only a blank splits on them', () => {
  const essay = 'OP(4位) | A1(4位) | A2(4位)'
  assert.deepEqual(formatAnswer(TYPE.ESSAY, essay), { ok: true, value: essay })
  assert.deepEqual(formatAnswer(TYPE.BLANK, 'a|b'), { ok: true, value: 'a|b' })
})
