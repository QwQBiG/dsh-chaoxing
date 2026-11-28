/**
 * Answer formatting. Chaoxing rejects most answer shapes silently: the request returns success and
 * the paper is graded wrong. Every rule here exists because the platform requires exactly one
 * representation.
 */

/**
 * Chaoxing question type codes (`div.TiMu[data]` and `input[name="answertype<qid>"]`).
 *
 * 0–4 are what this plugin actually writes answers for. 5–7 were observed on real papers (glossary,
 * discussion, and the physics "calculation" type 7) and are treated as long-answer text: they are
 * never choice types, so they never go through letter parsing.
 */
export const TYPE = Object.freeze({
  SINGLE: 0,
  MULTIPLE: 1,
  BLANK: 2,
  JUDGE: 3,
  ESSAY: 4,
  GLOSSARY: 5,
  DISCUSSION: 6,
  CALCULATION: 7,
})

/** Types whose answer is free text rather than a click. */
export const LONG_ANSWER_TYPES = Object.freeze([
  TYPE.ESSAY,
  TYPE.GLOSSARY,
  TYPE.DISCUSSION,
  TYPE.CALCULATION,
])

/** Every type the plugin recognises; anything else is reported instead of guessed. */
export const KNOWN_TYPES = Object.freeze(Object.values(TYPE))

export function isLongAnswerType(type) {
  return LONG_ANSWER_TYPES.includes(Number(type))
}

export const TYPE_LABEL = Object.freeze({
  0: 'single',
  1: 'multiple',
  2: 'blank',
  3: 'judge',
  4: 'essay',
  5: 'glossary',
  6: 'discussion',
  7: 'calculation',
})

const JUDGE_TRUE = new Set(['true', 't', '1', '对', '正确', '√', '是', 'yes', 'y', 'a'])
const JUDGE_FALSE = new Set(['false', 'f', '0', '错', '错误', '×', 'x', '否', 'no', 'n', '不对', '不正确', 'b'])

export function isChoiceType(type) {
  return type === TYPE.SINGLE || type === TYPE.MULTIPLE || type === TYPE.JUDGE
}

export function letterOf(index) {
  return String.fromCharCode(65 + index)
}

/**
 * Pull the option letters out of whatever an answer source produced: "A", "a,c", "A、C", "ACD",
 * "选A和C", or an array. Judgement answers collapse to true/false before this runs.
 */
export function collectLetters(raw) {
  const items = Array.isArray(raw) ? raw : [raw]
  const found = []
  for (const item of items) {
    if (item == null) continue
    const text = String(item).trim()
    if (!text) continue
    // A bare run of letters, possibly separated: "ACD", "A,C,D", "A C D"
    const cleaned = text.replace(/[\s,，、/;；|]+/g, '')
    if (/^[A-Za-z]{1,8}$/.test(cleaned)) {
      for (const ch of cleaned.toUpperCase()) found.push(ch)
      continue
    }
    // Letters embedded in prose: "选A和C", "答案是(B)".
    for (const match of text.matchAll(/(?:^|[^A-Za-z])([A-Ha-h])(?![A-Za-z])/g)) {
      found.push(match[1].toUpperCase())
    }
  }
  return [...new Set(found)]
}

export function normalizeJudge(raw) {
  const text = String(raw ?? '').trim().toLowerCase()
  if (!text) return null
  if (JUDGE_TRUE.has(text)) return 'true'
  if (JUDGE_FALSE.has(text)) return 'false'
  // Fall back to the first meaningful token: "正确答案：对" → 对
  const tail = text.replace(/^[^对错是否正确误]*/, '')
  if (tail && JUDGE_TRUE.has(tail[0])) {
    return text.includes('不') || text.includes('错') || text.includes('否') ? 'false' : 'true'
  }
  if (tail && JUDGE_FALSE.has(tail[0])) return 'false'
  return null
}

/**
 * Convert a raw answer into the exact string the page expects.
 * @returns {{ok: true, value: string} | {ok: false, reason: string}}
 */
export function formatAnswer(type, raw, options = []) {
  if (raw == null || String(raw).trim() === '') return { ok: false, reason: 'empty' }

  if (type === TYPE.SINGLE) {
    const letters = collectLetters(raw)
    if (letters.length === 0) return { ok: false, reason: 'no-letter' }
    if (letters.length > 1) return { ok: false, reason: 'multiple-letters-for-single' }
    return withBounds(letters[0], options)
  }

  if (type === TYPE.MULTIPLE) {
    const letters = collectLetters(raw)
    if (letters.length === 0) return { ok: false, reason: 'no-letter' }
    if (letters.length === 1) return withBounds(letters[0], options)
    const sorted = [...letters].sort()
    for (const letter of sorted) {
      const bounded = withBounds(letter, options)
      if (!bounded.ok) return bounded
    }
    return { ok: true, value: sorted.join('') }
  }

  if (type === TYPE.JUDGE) {
    const value = normalizeJudge(raw)
    if (value == null) return { ok: false, reason: 'not-boolean' }
    return { ok: true, value }
  }

  if (type === TYPE.BLANK) {
    const parts = Array.isArray(raw) ? raw : String(raw).split(/\s*[|｜]\s*/)
    const cleaned = parts.map((p) => String(p ?? '').trim()).filter((p) => p.length > 0)
    if (cleaned.length === 0) return { ok: false, reason: 'empty' }
    return { ok: true, value: cleaned.join('|') }
  }

  const text = String(raw).trim()
  if (!text) return { ok: false, reason: 'empty' }
  return { ok: true, value: text }
}

function withBounds(letter, options) {
  if (Array.isArray(options) && options.length > 0) {
    const letters = options.map((o) => (typeof o === 'string' ? o.trim().charAt(0) : o?.letter)).filter(Boolean)
    if (letters.length > 0 && !letters.includes(letter)) {
      return { ok: false, reason: `letter-out-of-range:${letter}` }
    }
  }
  return { ok: true, value: letter }
}

/** Does the answer satisfy the shape the page will accept for this type? */
export function isValidAnswer(type, value, options = []) {
  if (typeof value !== 'string' || value.length === 0) return false
  if (type === TYPE.SINGLE) return /^[A-H]$/.test(value) && withBounds(value, options).ok
  if (type === TYPE.MULTIPLE) {
    if (!/^[A-H]{1,8}$/.test(value)) return false
    const letters = [...value]
    if (new Set(letters).size !== letters.length) return false
    if (letters.join('') !== [...letters].sort().join('')) return false
    return letters.every((l) => withBounds(l, options).ok)
  }
  if (type === TYPE.JUDGE) return value === 'true' || value === 'false'
  return true
}

/** How many blanks the stem declares, so a blank answer can be checked for arity. */
export function countBlanks(title) {
  const text = String(title ?? '')
  const underscored = text.match(/_{2,}|＿{2,}/g)
  if (underscored && underscored.length > 0) return underscored.length
  const numbered = text.match(/[（(]\s*\d+\s*[)）]\s*(?:_{1,}|$)/g)
  if (numbered && numbered.length > 0) return numbered.length
  return 0
}
