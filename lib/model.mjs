/**
 * Question identity and text normalization.
 *
 * A question is identified by (type, normalized title, sorted normalized options) so the same
 * question matches across courses, accounts, and page revisions. Everything here is pure so the
 * matching behaviour can be tested without a browser.
 */

import { createHash } from 'node:crypto'

/** CJK compatibility forms that Chaoxing exports inconsistently between pages. */
const VARIANT = new Map([
  ['⻛', '风'], ['⻔', '门'], ['⻋', '车'], ['⻢', '马'], ['⻆', '角'], ['⻅', '见'],
  ['⻉', '贝'], ['⻓', '长'], ['⻘', '青'], ['⻙', '韦'], ['⻚', '页'], ['⻛', '风'],
])

export function stripHtml(html) {
  return String(html ?? '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
}

function foldVariants(text) {
  let out = ''
  for (const ch of text) out += VARIANT.get(ch) ?? ch
  return out
}

/**
 * Reduce a question stem to a comparison key: no numbering, no type label, no punctuation,
 * no whitespace, NFKC-folded.
 */
export function normalizeTitle(input) {
  let s = stripHtml(input).normalize('NFKC')
  s = foldVariants(s)
  // Leading "第N题：" form, whose separator trails the 题 character.
  s = s.replace(/^[\s\u3000]*第\s*\d+\s*题[\s:：.、,，-]*/, '')
  // Leading question number: "1." "1、" "(1)"
  s = s.replace(/^[\s\u3000]*[（(]?\s*\d+\s*[)）.、:：]\s*/, '')
  // Leading type label: 【单选题】 [单选]
  s = s.replace(/^[\s\u3000]*[【\[][^】\]]{1,10}[】\]][\s\u3000]*/, '')
  s = s.toLowerCase()
  // Everything that is not a letter, digit, or space.
  s = s.replace(/[^\p{L}\p{N}\s]/gu, '')
  return s.replace(/\s+/gu, '')
}

/** Drop the "A." / "A、" / "A)" prefix an option carries in the DOM. */
export function stripOptionPrefix(input) {
  return String(input ?? '')
    .replace(/^[\s\u3000]*[A-Za-z]\s*[.、)．:：]\s*/, '')
    .replace(/^[\s\u3000]*[（(]\s*[A-Za-z]\s*[)）]\s*/, '')
}

export function normalizeOption(input) {
  const s = stripHtml(input).normalize('NFKC')
  return stripOptionPrefix(foldVariants(s))
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, '')
    .replace(/\s+/gu, '')
}

function sha1(text) {
  return createHash('sha1').update(text, 'utf8').digest('hex')
}

/**
 * Stable identity for one question. Options are sorted so a shuffled option order still matches.
 * Returns null when the stem collapsed to nothing, which means the extractor read garbage.
 */
export function questionKey(question) {
  const title = normalizeTitle(question?.title)
  if (title.length < 2) return null
  const options = (question?.options ?? [])
    .map((o) => normalizeOption(typeof o === 'string' ? o : o?.text))
    .filter(Boolean)
    .sort()
  return sha1(`${question.type}|${title}|${options.join('\u0001')}`)
}

function hash64(text) {
  const digest = createHash('sha1').update(text, 'utf8').digest()
  return digest.readBigUInt64BE(0)
}

/**
 * 64-bit SimHash over character bigrams. Chinese text has no word boundaries, so bigrams are the
 * smallest unit that still distinguishes "民主集中制" from "民主集中制度".
 */
export function simhash(text) {
  const s = String(text ?? '')
  const grams = []
  for (let i = 0; i + 1 < s.length; i += 1) grams.push(s.slice(i, i + 2))
  if (grams.length === 0) grams.push(s)
  const v = new Array(64).fill(0)
  for (const gram of grams) {
    const h = hash64(gram)
    for (let i = 0; i < 64; i += 1) {
      v[i] += (h >> BigInt(i)) & 1n ? 1 : -1
    }
  }
  let out = 0n
  for (let i = 0; i < 64; i += 1) if (v[i] > 0) out |= 1n << BigInt(i)
  return out
}

export function popcount64(value) {
  let x = BigInt(value) & 0xffffffffffffffffn
  let count = 0
  while (x) {
    x &= x - 1n
    count += 1
  }
  return count
}

export function hamming64(a, b) {
  return popcount64(BigInt(a) ^ BigInt(b))
}

/**
 * Share of the candidate option set that the stored option set also covers. Guards against a
 * matching stem with a different option list (the platform ships variants like that on purpose).
 */
export function optionCoverage(a, b) {
  const left = new Set((a ?? []).map(normalizeOption).filter(Boolean))
  const right = new Set((b ?? []).map(normalizeOption).filter(Boolean))
  if (left.size === 0 && right.size === 0) return 1
  if (left.size === 0 || right.size === 0) return 0
  let shared = 0
  for (const value of left) if (right.has(value)) shared += 1
  return shared / Math.max(left.size, right.size)
}

export function toHex64(value) {
  return BigInt(value).toString(16).padStart(16, '0')
}

export function fromHex64(hex) {
  return BigInt(`0x${String(hex).replace(/^0x/, '') || '0'}`)
}
