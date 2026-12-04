/**
 * Formula and figure images from a question stem.
 *
 * Physics and maths papers put the actual question inside `<img>` tags, so the extracted text is a
 * sentence with a hole in it. Handing the model a URL is not enough — it cannot fetch a page that
 * needs the user's session — so the bytes are cached on disk and the local path is what the read
 * result carries.
 *
 * The file name is derived from the URL, but the *extension* has to follow the response's content
 * type (a `.php?img=1` URL can serve a PNG). A small index remembers which name a URL ended up with,
 * otherwise the second read would look for the guessable name, miss, and download again.
 */

import { createHash } from 'node:crypto'
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'

const EXT_BY_URL = { png: 'png', jpg: 'jpg', jpeg: 'jpg', gif: 'gif', webp: 'webp', svg: 'svg', bmp: 'bmp' }
const EXT_BY_TYPE = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
  'image/bmp': 'bmp',
}
const INDEX_NAME = 'index.json'
/** One index line per image ever seen; old entries are dropped so the file stays small. */
const INDEX_LIMIT = 1000

/** Stable file name for a URL, so a second read of the same paper reuses the download. */
export function cacheFileName(url, contentType = '') {
  const digest = createHash('sha1').update(String(url)).digest('hex').slice(0, 16)
  const fromUrl = String(url).split('?')[0].split('.').pop()?.toLowerCase() ?? ''
  const ext = EXT_BY_TYPE[contentType.split(';')[0].trim().toLowerCase()] ?? EXT_BY_URL[fromUrl] ?? 'img'
  return `${digest}.${ext}`
}

/** url → file name, as written by earlier downloads. A missing or broken index is just empty. */
async function loadIndex(dir) {
  try {
    const parsed = JSON.parse(await readFile(path.join(dir, INDEX_NAME), 'utf8'))
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

async function saveIndex(dir, index) {
  const file = path.join(dir, INDEX_NAME)
  const tmp = `${file}.tmp`
  const keys = Object.keys(index)
  // Object key order is insertion order, so the tail is the most recently downloaded images.
  const trimmed = keys.length > INDEX_LIMIT
    ? Object.fromEntries(keys.slice(keys.length - INDEX_LIMIT).map((key) => [key, index[key]]))
    : index
  await writeFile(tmp, `${JSON.stringify(trimmed, null, 2)}\n`, 'utf8')
  await rename(tmp, file)
}

async function existing(file) {
  const info = await stat(file).catch(() => null)
  return info?.isFile() && info.size > 0 ? info : null
}

/**
 * Download each URL into `dir`. Never throws: a failed image must not fail a read, it only means the
 * model gets the original URL and the report says the download failed.
 *
 * @param {string[]} urls
 * @param {{dir: string, fetchImpl?: Function, timeoutMs?: number}} options
 * @returns {Promise<Array<{url: string, file: string, ok: boolean, reason: string}>>}
 */
export async function downloadImages(urls, options = {}) {
  const dir = options.dir
  const fetchImpl = options.fetchImpl ?? fetch
  const timeoutMs = options.timeoutMs ?? 8000
  const list = (urls ?? []).filter((u) => typeof u === 'string' && u.trim() !== '')
  if (list.length === 0) return []
  await mkdir(dir, { recursive: true })
  const index = await loadIndex(dir)
  let indexDirty = false

  const out = []
  for (const url of list) {
    try {
      // What a previous read recorded, then the URL-derived guess (covers older caches and the case
      // where the URL itself carries a usable extension).
      let hit = ''
      const remembered = index[url] ? path.join(dir, index[url]) : ''
      for (const candidate of [remembered, path.join(dir, cacheFileName(url))]) {
        if (!candidate) continue
        if (await existing(candidate)) {
          hit = candidate
          break
        }
      }
      if (hit) {
        out.push({ url, file: hit, ok: true, reason: 'cached' })
        continue
      }

      const response = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs) })
      if (!response?.ok) {
        out.push({ url, file: '', ok: false, reason: `http-${response?.status ?? 'error'}` })
        continue
      }
      const buffer = Buffer.from(await response.arrayBuffer())
      if (buffer.length === 0) {
        out.push({ url, file: '', ok: false, reason: 'empty-body' })
        continue
      }
      const name = cacheFileName(url, response.headers?.get?.('content-type') ?? '')
      const file = path.join(dir, name)
      if (!(await existing(file))) await writeFile(file, buffer)
      if (index[url] !== name) {
        index[url] = name
        indexDirty = true
      }
      out.push({ url, file, ok: true, reason: 'downloaded' })
    } catch (error) {
      out.push({ url, file: '', ok: false, reason: error?.name === 'TimeoutError' ? 'timeout' : 'fetch-failed' })
    }
  }

  if (indexDirty) await saveIndex(dir, index).catch(() => {})
  return out
}

/**
 * Attach local paths to questions that carry images, keeping the original URLs for the report.
 * Mutates the question objects: `imageUrls` keeps what the page said, `images` becomes local paths
 * when the download worked, `needsVision` says the stem cannot be understood from text alone.
 */
export function attachImagePaths(questions, results) {
  const byUrl = new Map()
  for (const row of results) byUrl.set(row.url, row)
  for (const question of questions ?? []) {
    const urls = Array.isArray(question.images) ? question.images : []
    if (urls.length === 0) continue
    question.imageUrls = [...urls]
    question.needsVision = true
    question.images = urls.map((url) => {
      const row = byUrl.get(url)
      return row?.ok ? row.file : url
    })
    const failed = urls.filter((url) => !byUrl.get(url)?.ok)
    if (failed.length > 0) question.imagesMissing = failed.length
  }
  return questions
}
