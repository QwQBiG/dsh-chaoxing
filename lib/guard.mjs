/**
 * Gates. Pure functions that decide whether a plan may be applied and whether a readback proves it
 * landed. Nothing here touches the browser, so every refusal is reproducible in a test.
 */

import { TYPE, formatAnswer, isValidAnswer, isChoiceType } from './format.mjs'

export const CODES = Object.freeze({
  NO_QUESTIONS: 'NO_QUESTIONS',
  DUPLICATE_QID: 'DUPLICATE_QID',
  MISSING_QID: 'MISSING_QID',
  UNKNOWN_QID: 'UNKNOWN_QID',
  MISSING_ANSWER: 'MISSING_ANSWER',
  EMPTY_ANSWER: 'EMPTY_ANSWER',
  BAD_FORMAT: 'BAD_FORMAT',
  TYPE_MISMATCH: 'TYPE_MISMATCH',
  LOW_CONFIDENCE: 'LOW_CONFIDENCE',
  TITLE_DRIFT: 'TITLE_DRIFT',
  NOT_APPLIED: 'NOT_APPLIED',
  EXTRA_SELECTION: 'EXTRA_SELECTION',
  PAGE_RELOADED: 'PAGE_RELOADED',
  TOO_MANY: 'TOO_MANY',
})

const SEVERITY = {
  NO_QUESTIONS: 'blocker',
  DUPLICATE_QID: 'blocker',
  MISSING_QID: 'blocker',
  UNKNOWN_QID: 'blocker',
  MISSING_ANSWER: 'warn',
  EMPTY_ANSWER: 'warn',
  BAD_FORMAT: 'blocker',
  TYPE_MISMATCH: 'blocker',
  LOW_CONFIDENCE: 'warn',
  TITLE_DRIFT: 'blocker',
  NOT_APPLIED: 'blocker',
  PAGE_RELOADED: 'blocker',
  EXTRA_SELECTION: 'blocker',
  REVIEW_PAGE: 'blocker',
  TOO_MANY: 'blocker',
}

function issue(code, detail, scope = {}) {
  return { code, severity: SEVERITY[code] ?? 'blocker', detail, ...scope }
}

/**
 * Turn loose model output into a canonical plan.
 * @param {Array<{qid: string, type?: number, answer: unknown, confidence?: number, source?: string, reason?: string}>} answers
 * @returns {{items: Array<object>, issues: Array<object>}}
 */
export function buildPlan(answers) {
  const items = []
  const issues = []
  const seen = new Set()
  for (const [index, raw] of (answers ?? []).entries()) {
    const qid = String(raw?.qid ?? '').trim()
    if (!qid) {
      issues.push(issue(CODES.MISSING_QID, `answer #${index + 1} has no qid`, { index }))
      continue
    }
    if (seen.has(qid)) {
      issues.push(issue(CODES.DUPLICATE_QID, `qid ${qid} appears twice in the plan`, { qid }))
      continue
    }
    seen.add(qid)
    items.push({
      qid,
      type: raw?.type,
      raw: raw?.answer,
      value: null,
      confidence: typeof raw?.confidence === 'number' ? raw.confidence : null,
      source: typeof raw?.source === 'string' ? raw.source : 'model',
      reason: typeof raw?.reason === 'string' ? raw.reason : '',
    })
  }
  return { items, issues }
}

/**
 * Check a plan against the page as it was read, and fill in the formatted `value` for each item.
 * Mutates `items` to add `value`.
 *
 * @param {{items: Array<object>}} plan
 * @param {Array<object>} questions - extractor output
 * @param {{minConfidence?: number, allowBlank?: boolean, maxQuestions?: number}} options
 */
export function auditPlan(plan, questions, options = {}) {
  const minConfidence = options.minConfidence ?? 0.75
  const allowBlank = options.allowBlank === true
  const maxQuestions = options.maxQuestions ?? 200
  const issues = []
  const byQid = new Map()

  if (!Array.isArray(questions) || questions.length === 0) {
    issues.push(issue(CODES.NO_QUESTIONS, 'the page reported no questions'))
    return { ok: false, issues, stats: emptyStats(plan) }
  }
  if (questions.length > maxQuestions) {
    issues.push(issue(CODES.TOO_MANY, `${questions.length} questions exceeds the limit of ${maxQuestions}`))
    return { ok: false, issues, stats: emptyStats(plan) }
  }
  if (questions.some((q) => q?.reviewed === true)) {
    issues.push(issue(CODES.REVIEW_PAGE, 'the page is a graded review, not an answerable paper'))
    return { ok: false, issues, stats: emptyStats(plan) }
  }

  for (const q of questions) {
    const qid = String(q?.qid ?? '')
    if (!qid) {
      issues.push(issue(CODES.MISSING_QID, 'a question on the page has no id'))
      continue
    }
    if (byQid.has(qid)) issues.push(issue(CODES.DUPLICATE_QID, `qid ${qid} appears twice on the page`, { qid }))
    byQid.set(qid, q)
  }

  const planned = new Set()
  for (const item of plan.items) {
    planned.add(item.qid)
    const question = byQid.get(item.qid)
    if (!question) {
      issues.push(issue(CODES.UNKNOWN_QID, `qid ${item.qid} is not on this page`, { qid: item.qid }))
      continue
    }
    const type = typeof item.type === 'number' ? item.type : question.type
    if (typeof item.type === 'number' && typeof question.type === 'number' && item.type !== question.type) {
      issues.push(issue(
        CODES.TYPE_MISMATCH,
        `page says type ${question.type}, plan says type ${item.type}`,
        { qid: item.qid },
      ))
      continue
    }
    item.type = type
    item.titleKey = typeof question.titleKey === 'string' ? question.titleKey : null

    const formatted = formatAnswer(type, item.raw, question.options ?? [])
    if (!formatted.ok) {
      issues.push(issue(CODES.BAD_FORMAT, `answer rejected: ${formatted.reason}`, { qid: item.qid }))
      continue
    }
    item.value = formatted.value

    if (!isValidAnswer(type, item.value, question.options ?? [])) {
      issues.push(issue(CODES.BAD_FORMAT, `formatted answer ${JSON.stringify(item.value)} is not valid for type ${type}`, { qid: item.qid }))
      continue
    }
    if (item.confidence != null && item.confidence < minConfidence) {
      issues.push(issue(CODES.LOW_CONFIDENCE, `confidence ${item.confidence} below ${minConfidence}`, { qid: item.qid }))
    }
  }

  for (const [qid] of byQid) {
    if (planned.has(qid)) continue
    issues.push(issue(CODES.MISSING_ANSWER, `qid ${qid} has no answer`, { qid }))
  }

  const stats = summarize(plan, questions, issues)
  const blockers = issues.filter((i) => i.severity === 'blocker')
  const blanks = issues.filter((i) => i.code === CODES.MISSING_ANSWER || i.code === CODES.BAD_FORMAT)
  const ok = blockers.length === 0 && (allowBlank || blanks.length === 0)
  return { ok, issues, stats }
}

function emptyStats(plan) {
  return {
    total: 0,
    planned: plan?.items?.length ?? 0,
    filled: 0,
    skipped: 0,
    blockers: 0,
    warnings: 0,
    byType: {},
  }
}

function summarize(plan, questions, issues) {
  const stats = emptyStats(plan)
  stats.total = questions.length
  const filledQids = new Set(plan.items.filter((i) => i.value != null).map((i) => i.qid))
  stats.filled = filledQids.size
  stats.skipped = questions.length - filledQids.size
  stats.blockers = issues.filter((i) => i.severity === 'blocker').length
  stats.warnings = issues.filter((i) => i.severity === 'warn').length
  for (const q of questions) {
    const key = String(q?.type ?? '?')
    stats.byType[key] = (stats.byType[key] ?? 0) + 1
  }
  return stats
}

/**
 * Compare what the page now reports against what the plan asked for.
 *
 * `partial` is a second pass over a few questions: the rest of the page already holds answers the
 * plan never mentioned, so treating those as stray selections would call every second pass "drifted".
 *
 * @param {{items: Array<object>}} plan
 * @param {Array<object>} observed - readback from the page: `{qid, type, title, selected, value}`
 * @param {{strictTitles?: boolean, partial?: boolean}} options
 */
export function diffVerify(plan, observed, options = {}) {
  const strictTitles = options.strictTitles !== false
  const partial = options.partial === true
  const issues = []
  // Frames that do not hold the question answer with `missing: true`; such a row must never shadow
  // the frame that does, and it is not evidence that the answer failed to apply.
  const rows = (observed ?? []).filter((o) => o?.missing !== true)
  const byQid = new Map(rows.map((o) => [String(o?.qid ?? ''), o]))
  const planned = new Set()

  for (const item of plan.items) {
    if (item.value == null) continue
    planned.add(item.qid)
    const seen = byQid.get(item.qid)
    if (!seen) {
      issues.push(issue(CODES.NOT_APPLIED, 'question vanished between fill and verify', { qid: item.qid }))
      continue
    }
    if (strictTitles && typeof seen.titleKey === 'string' && typeof item.titleKey === 'string'
        && seen.titleKey !== item.titleKey) {
      issues.push(issue(CODES.TITLE_DRIFT, 'the stem changed since it was read', { qid: item.qid }))
      continue
    }

    if (isChoiceType(item.type)) {
      const want = item.type === TYPE.MULTIPLE ? [...item.value].sort() : [item.value]
      const got = Array.isArray(seen.selected) ? [...seen.selected].map(String).sort() : []
      if (want.join('') !== got.join('')) {
        issues.push(issue(
          CODES.NOT_APPLIED,
          `expected ${want.join('') || '(none)'}, page shows ${got.join('') || '(none)'}`,
          { qid: item.qid },
        ))
      }
    } else {
      // Editor-backed answers keep their own line breaks and indentation; a readback that differs only
      // in whitespace is still the same answer.
      const flat = (raw) => String(raw ?? '').replace(/\s+/g, ' ').trim()
      const want = flat(item.value)
      const got = flat(seen.value)
      if (want !== got) {
        issues.push(issue(CODES.NOT_APPLIED, `expected ${JSON.stringify(want)}, page shows ${JSON.stringify(got)}`, { qid: item.qid }))
      }
    }
  }

  if (!partial) {
    for (const [qid, seen] of byQid) {
      if (planned.has(qid)) continue
      const selected = Array.isArray(seen.selected) ? seen.selected.filter(Boolean) : []
      const hasText = typeof seen.value === 'string' && seen.value.trim() !== ''
      if (selected.length > 0 || hasText) {
        issues.push(issue(CODES.EXTRA_SELECTION, 'the page has an answer the plan did not place', { qid }))
      }
    }
  }

  const ok = issues.length === 0
  return { ok, issues, checked: planned.size }
}

/** One-line verdict for the tool result and the panel. */
export function verdictOf(audit, verify, checkMode) {
  if (!audit.ok) return 'refused'
  if (checkMode === 'none') return 'filled'
  if (!verify) return 'filled'
  return verify.ok ? 'verified' : 'drifted'
}
