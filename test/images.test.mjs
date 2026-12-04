/**
 * Stem-image caching. A question's figure is often the whole question on maths and physics papers,
 * so "here is a URL" is not an answer: the URL needs the user's session, which the model does not
 * have. The bytes are cached under the data directory and the read result carries local paths.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { attachImagePaths, cacheFileName, downloadImages } from '../lib/images.mjs'

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')

function stubFetch(handler) {
  return async (url) => handler(url)
}

function response(body, { status = 200, type = 'image/png' } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name) => (name.toLowerCase() === 'content-type' ? type : null) },
    arrayBuffer: async () => body,
  }
}

test('a file name is derived from the URL, and the content type wins over the extension', () => {
  const fromUrl = cacheFileName('https://p.ananas.chaoxing.com/star3/origin/abc.png?x=1')
  assert.match(fromUrl, /^[0-9a-f]{16}\.png$/)
  assert.equal(cacheFileName('https://x/y'), cacheFileName('https://x/y'), 'stable for the same URL')
  assert.notEqual(cacheFileName('https://x/y'), cacheFileName('https://x/z'))
  assert.match(cacheFileName('https://x/noext', 'image/jpeg'), /\.jpg$/)
  assert.match(cacheFileName('https://x/noext', ''), /\.img$/, 'unknown type falls back instead of guessing')
})

test('an image is downloaded once and reused from the cache afterwards', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'cx-img-'))
  let calls = 0
  const fetchImpl = stubFetch(() => { calls += 1; return response(PNG) })
  try {
    const first = await downloadImages(['https://x/a.png'], { dir, fetchImpl })
    assert.equal(first[0].ok, true)
    assert.equal(first[0].reason, 'downloaded')
    assert.deepEqual(await readFile(first[0].file), PNG)

    const second = await downloadImages(['https://x/a.png'], { dir, fetchImpl })
    assert.equal(second[0].ok, true)
    assert.equal(second[0].reason, 'cached')
    assert.equal(calls, 1, 'a cached image must not be fetched again')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('a broken image never fails the read, it only reports why', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'cx-img-'))
  try {
    const cases = await downloadImages(
      ['https://x/404.png', 'https://x/empty.png', 'https://x/boom.png'],
      {
        dir,
        fetchImpl: stubFetch((url) => {
          if (url.endsWith('404.png')) return response('', { status: 404 })
          if (url.endsWith('empty.png')) return response(new ArrayBuffer(0))
          throw new TypeError('fetch failed')
        }),
      },
    )
    assert.deepEqual(cases.map((c) => c.ok), [false, false, false])
    assert.equal(cases[0].reason, 'http-404')
    assert.equal(cases[1].reason, 'empty-body')
    assert.equal(cases[2].reason, 'fetch-failed')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('questions get local paths, keep the original URLs, and say the stem needs eyes', () => {
  const questions = [
    { qid: '1', images: ['https://x/a.png', 'https://x/b.png'] },
    { qid: '2', images: [] },
    { qid: '3' },
  ]
  attachImagePaths(questions, [
    { url: 'https://x/a.png', file: 'C:/cache/a.png', ok: true },
    { url: 'https://x/b.png', file: '', ok: false, reason: 'timeout' },
  ])
  assert.deepEqual(questions[0].images, ['C:/cache/a.png', 'https://x/b.png'], 'a failed image keeps its URL')
  assert.deepEqual(questions[0].imageUrls, ['https://x/a.png', 'https://x/b.png'])
  assert.equal(questions[0].needsVision, true)
  assert.equal(questions[0].imagesMissing, 1)
  assert.equal(questions[1].needsVision, undefined, 'a text-only question must not be flagged')
  assert.equal(questions[2].images, undefined)
})

test('a cache hit survives the extension coming from the content type', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'cx-img-'))
  let calls = 0
  const fetchImpl = stubFetch(() => { calls += 1; return response(PNG, { type: 'image/png' }) })
  try {
    const first = await downloadImages(['https://x/no-extension-here'], { dir, fetchImpl })
    assert.equal(first[0].ok, true)
    assert.equal(first[0].reason, 'downloaded')
    assert.match(first[0].file, /\.png$/, 'the extension must come from the content type')

    const second = await downloadImages(['https://x/no-extension-here'], { dir, fetchImpl })
    assert.equal(second[0].reason, 'cached', 'a read that already has the bytes must not fetch again')
    assert.equal(calls, 1)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('the image index stays bounded, keeping the most recent mappings', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'cx-img-idx-'))
  const fetchImpl = stubFetch(() => response(PNG, { type: 'image/png' }))
  try {
    const urls = Array.from({ length: 1005 }, (_, i) => `https://x/img-${i}`)
    for (const url of urls) await downloadImages([url], { dir, fetchImpl })
    const index = JSON.parse(await readFile(path.join(dir, 'index.json'), 'utf8'))
    assert.ok(Object.keys(index).length <= 1000, `index must stay bounded, got ${Object.keys(index).length}`)
    assert.equal(index['https://x/img-1004'] !== undefined, true, 'the newest mapping survives')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
