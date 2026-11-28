/**
 * Formula and figure images from a question stem.
 *
 * Physics and maths papers put the actual question inside `<img>` tags, so the extracted text is a
 * sentence with a hole in it. Handing the model a URL is not enough — it cannot fetch a page that
 * needs the user's session — so the bytes are cached on disk and the local path is what the read
 * result carries.
 *
 * The cache is content-addressed by URL: the same figure on the next read costs nothing.
 */

import { createHash } from 'node:crypto'
import { mkdir, stat, writeFile } from 'node:fs/promises'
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

/** Stable file name for a URL, so a second read of the same paper reuses the download. */
export function cacheFileName(url, contentType = '') {
  const digest = createHash('sha1').update(String(url)).digest('hex').slice(0, 16)
  const fromUrl = String(url).split('?')[0].split('.').pop()?.toLowerCase() ?? ''
  const ext = EXT_BY_TYPE[contentType.split(';')[0].trim().toLowerCase()] ?? EXT_BY_URL[fromUrl] ?? 'img'
  return `${digest}.${ext}`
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

  const out = []
  for (const url of list) {
    const file = path.join(dir, cacheFileName(url))
    try {
      const cached = await stat(file).catch(() => null)
      if (cached?.isFile() && cached.size > 0) {
        out.push({ url, file, ok: true, reason: 'cached' })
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
      // Derive the extension from the real content type before writing, then rename if it differs.
      const renamed = path.join(dir, cacheFileName(url, response.headers?.get?.('content-type') ?? ''))
      await writeFile(renamed, buffer)
      out.push({ url, file: renamed, ok: true, reason: 'downloaded' })
    } catch (error) {
      out.push({ url, file: '', ok: false, reason: error?.name === 'TimeoutError' ? 'timeout' : 'fetch-failed' })
    }
  }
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
