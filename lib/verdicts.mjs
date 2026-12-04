/**
 * Verdict cache: a decided answer for a stem, reused on the next encounter.
 *
 * Same assignment twice, or two assignments from the same course, keep asking the model to reason
 * about the same stems. The stem is stable (`titleKey` is a short hash of the normalised text), so a
 * decided answer can be looked up instead of re-derived.
 *
 * Two rules keep this from becoming a trap:
 *  - a hit is always labelled as a cache hit, never presented as fresh reasoning;
 *  - the caller can turn it off entirely, and a corrupt file is treated as an empty cache.
 */

import { readFile, rename, writeFile } from 'node:fs/promises'

/** Read the cache. A missing or corrupt file is an empty cache, never an error. */
export async function loadVerdicts(file) {
  try {
    const raw = await readFile(file, 'utf8')
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const clean = {}
    for (const [key, value] of Object.entries(parsed)) {
      if (!key || !value || typeof value !== 'object') continue
      if (typeof value.answer !== 'string' || value.answer === '') continue
      clean[key] = {
        answer: value.answer,
        confidence: typeof value.confidence === 'number' ? value.confidence : null,
        reason: typeof value.reason === 'string' ? value.reason : '',
        at: typeof value.at === 'string' ? value.at : '',
      }
    }
    return clean
  } catch {
    return {}
  }
}

/** Write via a temporary file: a half-written cache must never replace a good one. */
export async function saveVerdicts(file, data) {
  const tmp = `${file}.tmp`
  await writeFile(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
  await rename(tmp, file)
}

/** A cache that grows forever is a cache that eventually costs more than it saves. */
const MAX_ENTRIES = 500

/**
 * Merge decided answers in. Later entries win, so a fresh decision replaces an older one.
 * @param {object} data - Current cache.
 * @param {Array<{titleKey?: string, value?: string, confidence?: number|null, reason?: string}>} items
 * @param {string} at - ISO timestamp for the entries written.
 * @returns {{data: object, added: number, dropped: number}}
 */
export function rememberVerdicts(data, items, at = new Date().toISOString()) {
  const next = { ...data }
  let added = 0
  for (const item of items ?? []) {
    if (!item?.titleKey || typeof item.value !== 'string' || item.value === '') continue
    next[item.titleKey] = {
      answer: item.value,
      confidence: typeof item.confidence === 'number' ? item.confidence : null,
      reason: item.reason ?? '',
      at,
    }
    added += 1
  }
  const keys = Object.keys(next)
  if (keys.length > MAX_ENTRIES) {
    // Oldest first: `at` is ISO-8601, so string order is time order; entries without one go first.
    const ordered = keys.sort((a, b) => String(next[a]?.at ?? '').localeCompare(String(next[b]?.at ?? '')))
    for (const key of ordered.slice(0, keys.length - MAX_ENTRIES)) delete next[key]
  }
  return { data: next, added }
}

/**
 * Attach `cached` to every question whose stem has a decided answer.
 * @returns {number} how many questions were hit.
 */
export function attachCached(questions, data) {
  let hits = 0
  for (const question of questions ?? []) {
    const hit = question.titleKey ? data?.[question.titleKey] : null
    if (!hit) continue
    question.cached = { answer: hit.answer, confidence: hit.confidence, at: hit.at }
    hits += 1
  }
  return hits
}
