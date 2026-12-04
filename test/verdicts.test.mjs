/**
 * The verdict cache: a decided answer keyed by stem identity, so the same question is not reasoned
 * about twice. Two properties matter more than speed: a corrupt file must not break a read, and a hit
 * must be labelled as a hit.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { attachCached, loadVerdicts, rememberVerdicts, saveVerdicts } from '../lib/verdicts.mjs'

test('a missing or corrupt cache is an empty cache, never a crash', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'cx-verdict-'))
  const file = path.join(dir, 'verdicts.json')
  try {
    assert.deepEqual(await loadVerdicts(file), {}, 'missing file')
    await writeFile(file, '{ this is not json', 'utf8')
    assert.deepEqual(await loadVerdicts(file), {}, 'corrupt file')
    await writeFile(file, '[1,2,3]', 'utf8')
    assert.deepEqual(await loadVerdicts(file), {}, 'wrong shape')
    await writeFile(file, JSON.stringify({ k: { answer: '' }, good: { answer: 'true' } }), 'utf8')
    const parsed = await loadVerdicts(file)
    assert.deepEqual(Object.keys(parsed), ['good'], 'entries without an answer are dropped')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('entries survive a save and load round trip, and a newer decision wins', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'cx-verdict-'))
  const file = path.join(dir, 'verdicts.json')
  try {
    const first = rememberVerdicts({}, [
      { titleKey: 'k1', value: 'B', confidence: 0.9, reason: '教材 §3' },
      { titleKey: '', value: 'C' },
      { titleKey: 'k2' },
    ], '2026-01-01T00:00:00.000Z')
    assert.equal(first.added, 1, 'only entries with a key and a value are stored')
    await saveVerdicts(file, first.data)

    const loaded = await loadVerdicts(file)
    assert.deepEqual(loaded.k1, { answer: 'B', confidence: 0.9, reason: '教材 §3', at: '2026-01-01T00:00:00.000Z' })

    const second = rememberVerdicts(loaded, [{ titleKey: 'k1', value: 'A', confidence: 0.99 }], '2026-02-02T00:00:00.000Z')
    await saveVerdicts(file, second.data)
    const again = await loadVerdicts(file)
    assert.equal(again.k1.answer, 'A', 'the later decision replaces the earlier one')
    assert.equal(again.k1.at, '2026-02-02T00:00:00.000Z')

    const raw = await readFile(file, 'utf8')
    assert.match(raw, /\n$/, 'the file ends with a newline so diffs stay readable')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('a hit is attached as cached, and questions without one stay untouched', () => {
  const questions = [
    { qid: '1', titleKey: 'k1' },
    { qid: '2', titleKey: 'k2' },
    { qid: '3' },
  ]
  const hits = attachCached(questions, {
    k1: { answer: 'true', confidence: 0.8, at: '2026-03-03T00:00:00.000Z' },
  })
  assert.equal(hits, 1)
  assert.deepEqual(questions[0].cached, { answer: 'true', confidence: 0.8, at: '2026-03-03T00:00:00.000Z' })
  assert.equal(questions[1].cached, undefined)
  assert.equal(questions[2].cached, undefined, 'no titleKey means no lookup, not a guess')
})

test('the cache keeps the newest 500 decisions and drops the rest', () => {
  let data = {}
  for (let i = 0; i < 520; i += 1) {
    const at = new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString()
    data = rememberVerdicts(data, [{ titleKey: `k${i}`, value: 'A' }], at).data
  }
  const keys = Object.keys(data)
  assert.equal(keys.length, 500, 'the cache must stay bounded')
  assert.equal(data.k519.answer, 'A', 'the newest decision is still there')
  assert.equal(data.k0, undefined, 'the oldest decision was dropped')
})
