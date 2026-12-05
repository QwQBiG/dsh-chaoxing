/**
 * One browser session: read the page, decode obfuscated glyphs, apply a plan, verify it landed.
 *
 * The orchestration lives here so the tool definitions stay thin and every side effect (browser,
 * cache files, clicks) is in one place.
 */

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'

import { attachPage, ensureBrowser, familyOf, listPages, probe, resolveBrowserExe } from './browser.mjs'
import { TYPE, isChoiceType } from './format.mjs'
import { CODES, auditPlan, buildPlan, diffVerify, verdictOf } from './guard.mjs'
import { normalizeTitle, questionKey } from './model.mjs'
import { attachImagePaths, downloadImages } from './images.mjs'
import { attachCached, loadVerdicts, rememberVerdicts, saveVerdicts } from './verdicts.mjs'
import { dataDir } from './paths.mjs'

/** Stem text straight out of a Zhihuishu paper payload: `rt.examBase.workExamParts[].questionDtos[].name`. */
function apiStems(payloads) {
  for (const payload of payloads ?? []) {
    const parts = payload?.rt?.examBase?.workExamParts
    if (!Array.isArray(parts)) continue
    const stems = parts
      .flatMap((part) => part?.questionDtos ?? [])
      .map((q) => String(q?.name ?? '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim())
    if (stems.length > 0) return stems
  }
  return null
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** A failure that means the DevTools socket died, not that the command was wrong. Worth one retry. */
function socketGone(error) {
  return /socket closed|connection closed|Target closed|not open|WebSocket|no execution context/i.test(String(error?.message ?? error))
}

export class ChaoxingSession {
  #config
  #page = null
  #targetId = null
  #lastRead = null
  #glyphIndex = new Map()

  constructor(config = {}) {
    this.#config = config
  }

  get config() {
    return this.#config
  }

  /**
   * The attached page, attached again when the connection underneath died.
   *
   * A browser can outlive its DevTools socket: the tab closes, the renderer crashes, or the window is
   * reopened. Reusing the cached page then fails every later call with "socket closed" even though the
   * browser is fine, and the only way out used to be a fresh process. So: drop dead pages, and retry
   * once on a socket-level failure.
   */
  async page({ url, stableForMs } = {}) {
    try {
      return await this.#openPage({ url, stableForMs })
    } catch (error) {
      if (!socketGone(error)) throw error
      this.#page = null
      return this.#openPage({ url })
    }
  }

  async #openPage({ url, stableForMs } = {}) {
    const cfg = this.#config
    if (this.#page?.closed) {
      this.#page = null
      this.#targetId = null
    }
    if (!this.#page) {
      await ensureBrowser({
        port: cfg.edgePort ?? 9411,
        exe: cfg.browserExe || cfg.edgeExe || '',
        browser: cfg.browser || 'auto',
        userDataDir: cfg.userDataDir || '',
        headless: cfg.headless === true,
      })
      // Stay on the tab already driving: re-ranking every call can jump between a paper and the
      // login wall the browser also has open.
      this.#page = await attachPage({
        port: cfg.edgePort ?? 9411,
        targetId: this.#targetId ?? undefined,
        urlMatch: url,
        timeoutMs: cfg.attachTimeoutMs ?? 15000,
      })
      this.#targetId = this.#page.target?.id ?? null
    }
    if (url) {
      const current = await this.#page.url().catch(() => '')
      if (current !== url) {
        await this.#page.navigate(url, {
          settleMs: cfg.settleMs ?? 350,
          stableForMs: stableForMs ?? 800,
        })
      }
    }
    return this.#page
  }

  get lastRead() {
    return this.#lastRead
  }

  // ---------------------------------------------------------------- read

  async read({ url, reload = false, includeGlyphs = true, stableForMs } = {}) {
    const page = await this.page({ url, stableForMs })
    if (reload) {
      const target = url || (await page.url())
      if (target) {
        await page.navigate(target, {
          settleMs: this.#config.settleMs ?? 350,
          // Tests drive this to 0 to reproduce the window where the previous document is still the
          // one answering; production keeps the default.
          stableForMs: stableForMs ?? 800,
        })
      }
    }
    const here = await page.url().catch(() => '')
    if (/onlineexamh5new\.zhihuishu\.com/.test(here)) return this.#readZhihuishu(page, here)
    const results = await this.#extractWhenReady(page)

    const merged = new Map()
    const frames = []
    let pageMeta = null
    let font = null
    for (const entry of results) {
      if (entry.error) {
        frames.push({ origin: entry.ctx.origin, error: entry.error })
        continue
      }
      const value = entry.value
      frames.push({ origin: entry.ctx.origin, questions: value.questions?.length ?? 0 })
      if (!pageMeta && value.page) pageMeta = value.page
      if (!font && value.font?.encrypted) font = value.font
      for (const question of value.questions ?? []) {
        if (!merged.has(question.qid)) merged.set(question.qid, question)
      }
    }

    const questions = [...merged.values()].sort((a, b) => a.number - b.number)
    const read = {
      url: await page.url(),
      at: new Date().toISOString(),
      // Surfaces the one thing that explains an empty read: the page is a login wall, not a paper.
      login: await page.loginState().catch(() => 'unknown'),
      frames,
      page: pageMeta ?? {},
      font: font ?? results.find((r) => r.value?.font)?.value?.font ?? null,
      questions,
    }

    let glyphs = null
    if (includeGlyphs && read.font?.encrypted) {
      glyphs = await this.#decodeGlyphs(page)
      if (glyphs.decoded) {
        for (const question of questions) {
          question.title = glyphs.decoded(question.title)
          for (const option of question.options) {
            option.text = glyphs.decoded(option.text)
            option.label = glyphs.decoded(option.label)
          }
        }
      }
      read.textDecode = glyphs.status
    } else {
      read.textDecode = read.font?.encrypted ? 'pending' : 'plain'
    }

    for (const question of questions) {
      question.titleKey = questionKey(question) ? hashShort(normalizeTitle(question.title)) : null
    }

    // Stem images carry the actual question on maths/physics papers. The model cannot fetch them —
    // the URLs need the user's session — so cache the bytes and hand over local paths.
    if (this.#config.downloadImages !== false) {
      const urls = questions.flatMap((q) => (Array.isArray(q.images) ? q.images : []))
      if (urls.length > 0) {
        const results = await downloadImages(urls, { dir: path.join(dataDir(this.#config.dataDir), 'images') })
        attachImagePaths(questions, results)
      }
    }

    // A stem already decided once does not need the model to reason again. The hit is labelled, so
    // nobody mistakes it for this run's own judgement.
    if (this.#config.useVerdictCache !== false) {
      const cache = await loadVerdicts(this.#verdictPath())
      read.verdictHits = attachCached(questions, cache)
    }

    this.#lastRead = read
    return {
      ...read,
      glyphs: glyphs
        ? {
          png: glyphs.png,
          cells: glyphs.cells.map((cell) => ({ h: cell.h, c: cell.c })),
          unknown: glyphs.unknown,
          status: glyphs.status,
        }
        : null,
    }
  }

  /**
   * Extract, but give a late-rendering paper a moment to appear.
   *
   * `readyState === 'complete'` does not mean the paper is in the DOM: the homework page fills it in
   * from its own XHR after load. Reading too early used to answer "0 题" for a page that clearly has
   * questions, so poll with a deadline before believing the page is empty.
   */
  async #extractWhenReady(page) {
    const deadline = Date.now() + (this.#config.readWaitMs ?? 6000)
    for (;;) {
      const results = await page.runEverywhere('extract', { maxQuestions: this.#config.maxQuestions ?? 200 })
      const found = results.reduce((sum, entry) => sum + (entry.value?.questions?.length ?? 0), 0)
      if (found > 0 || Date.now() >= deadline) return results
      await sleep(300)
    }
  }

  /**
   * Plan, then confirm the plan still belongs to the document that is on screen.
   *
   * A reload between planning and clicking turns every planned coordinate into a point in a page that
   * no longer exists, and the clicks land in empty space. `pagePlanFill` stamps the document it planned
   * against; if that stamp is gone, the plan is re-computed once against the new document. A second
   * replacement in a row is reported instead of guessed at.
   */
  async #planInLivingDocument(page, payload) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const results = await page.runEverywhere('planFill', payload)
      const entry = results.find((row) => !row.error && row.value) ?? null
      if (!entry) return { intent: null }
      const token = entry.value.docToken
      const live = await page.evaluate('document.documentElement.getAttribute("data-cx-plan")', {
        sessionId: entry.ctx?.sessionId,
        contextId: entry.ctx?.contextId,
      }).catch(() => null)
      if (live === token) return { intent: entry.value }
      await sleep(150)
    }
    return { reloaded: true }
  }

  /**
   * Read a Zhihuishu paper.
   *
   * The paged UI keeps every question mounted but only one visible, so one pass sees the whole paper.
   * Stems live in closed shadow roots, which page script cannot read — `shadowTexts` pierces them over
   * the DevTools protocol, which is why this path talks to the page in two steps.
   */
  async #readZhihuishu(page, url) {
    // The paper is a Vue route: the URL can be right while the questions are still mounting.
    const deadline = Date.now() + Number(this.#config.readWaitMs ?? 6000)
    let data = null
    for (;;) {
      data = await pick(page, 'zhsQuestions', {})
      if ((data?.questions?.length ?? 0) > 0) break
      if (Date.now() >= deadline) break
      await sleep(300)
    }
    let stems = await page.shadowTexts('.examPaper_subject').catch(() => [])
    if (!stems.some((text) => text && text.trim() !== '')) {
      // The page builds its stems somewhere page script cannot see. The paper itself arrives as plain
      // JSON though, so ask the network once and take `questionDtos[].name` in order.
      const payloads = await page.captureJson(/doHomework/i, () => page.reload({ settleMs: 1200, stableForMs: 600 })).catch(() => [])
      stems = apiStems(payloads) ?? stems
    }
    const questions = (data?.questions ?? []).map((q) => {
      const title = stems[q.index] || `第 ${q.index + 1} 题`
      return {
        number: q.index + 1,
        qid: q.qid,
        type: q.type,
        title,
        titleKey: hashShort(normalizeTitle(title)),
        options: q.options.map((o) => ({ letter: o.letter, display: o.letter, text: o.text })),
        current: { selected: q.current?.selected ?? '', judge: '', raw: '', value: '' },
        blanks: { count: 0, declared: '' },
        images: [],
        points: q.points,
      }
    })
    const pageMeta = { surface: 'zhihuishu', exam: false, hasSubmit: data?.page?.hasSubmit === true, questionCount: questions.length }
    this.#lastRead = { at: new Date().toISOString(), url, questions, page: pageMeta }
    return {
      url,
      login: 'content',
      questionCount: questions.length,
      textDecode: 'plain',
      page: pageMeta,
      questions,
      glyphs: null,
      font: null,
      frames: [{ origin: url, questions: questions.length }],
    }
  }

  /**
   * Apply a plan on the Zhihuishu paged paper.
   *
   * Only one question is on screen, so each answer means: move the pager to that question, click the
   * chosen options, then move on — the move is what makes the platform save. The submit button is never
   * touched, and the last question is left for the caller to hand in.
   */
  async #fillZhihuishu({ plan, audit, issues, check, dryRun, allowBlanks }) {
    const page = await this.page()
    // Without focus the synthetic clicks land on whatever tab has it instead of this paper.
    await page.bringToFront().catch(() => {})
    const mode = check ?? this.#config.checkMode ?? 'readback'
    const submitHint = await pick(page, 'zhsQuestions', {}).then((data) => (data?.page?.hasSubmit ? 'present (left untouched)' : 'absent'))
    const targets = plan.items.filter((item) => item.value != null)
    const planned = { clicks: targets.reduce((n, item) => n + String(item.value).replace(/[^A-Za-z]/g, '').length, 0), texts: 0, skipped: 0 }

    if (dryRun) {
      return { verdict: 'dry-run', audit: { ok: true, stats: audit.stats }, issues, planned, applied: { clicks: 0, texts: 0, skipped: 0 }, unanswered: [], submitButton: submitHint }
    }

    let loc = await pick(page, 'zhsLocate', {})
    if (!loc?.ok) {
      return {
        verdict: 'refused',
        audit: { ok: true, stats: audit.stats },
        issues: [...issues, { code: 'NO_PAGE', severity: 'blocker', detail: 'no visible question on the paged paper' }],
        applied: { clicks: 0, texts: 0, skipped: 0 },
        unanswered: [],
        submitButton: submitHint,
      }
    }

    const applied = { clicks: 0, texts: 0, skipped: 0 }
    const moveTo = async (wanted) => {
      for (let hop = 0; hop < 12; hop += 1) {
        if (loc.index + 1 === wanted) return true
        const label = loc.index + 1 < wanted ? '下一题' : '上一题'
        const button = loc.nav.find((n) => n.label === label)
        if (!button) return false
        await page.click(button.x, button.y)
        await sleep(450)
        loc = await pick(page, 'zhsLocate', {})
        if (!loc?.ok) return false
      }
      return false
    }

    // The platform reshuffles the options on save, so a letter read once means nothing later. Map the
    // answer to the option *text* at read time and match on that from here on.
    const asked = new Map((this.#lastRead?.questions ?? []).map((q) => [String(q.qid), q]))
    const expectedTexts = (item) => {
      const letters = String(item.value).toUpperCase().replace(/[^A-Z]/g, '')
      const options = asked.get(String(item.qid))?.options ?? []
      return letters.split('').map((letter) => options.find((o) => o.letter === letter)?.text ?? '').filter(Boolean)
    }

    for (const item of targets) {
      const wanted = Number(item.qid)
      if (!Number.isFinite(wanted) || !(await moveTo(wanted))) {
        issues.push({ code: CODES.NOT_APPLIED, severity: 'blocker', detail: 'question is not reachable with the pager', qid: item.qid })
        continue
      }
      const texts = expectedTexts(item)
      if (texts.length === 0) {
        issues.push({ code: CODES.NOT_APPLIED, severity: 'blocker', detail: `no option text matches answer "${item.value}"`, qid: item.qid })
        continue
      }
      // The page re-renders after every click, which can move the rows mid-loop. Click, read back, and
      // try again with fresh coordinates instead of trusting the first attempt.
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const selectedNow = (await pick(page, 'zhsState', { qids: [item.qid] }))?.observed?.[0]?.texts ?? []
        const wantsRow = (row) => texts.some((text) => row.text === text || row.text.includes(text.slice(0, 12)))
        const settled = loc.rows.every((row) => wantsRow(row) === row.selected)
        if (settled && selectedNow.length === texts.length) break
        for (const row of loc.rows) {
          if (wantsRow(row) === row.selected) continue
          await page.click(row.x, row.y)
          applied.clicks += 1
          await sleep(360)
          loc = (await pick(page, 'zhsLocate', {})) ?? loc
        }
        // Some rows (the 判断 ones especially) ignore a synthesised mouse click but honour a DOM click,
        // which still runs the component's handler.
        const stillOff = (await pick(page, 'zhsState', { qids: [item.qid] }))?.observed?.[0]?.texts ?? []
        if (attempt >= 1 && stillOff.length !== texts.length) {
          await page.evaluate(`(() => {
            const block = [...document.querySelectorAll('.examPaper_subject')].find((b) => b.getBoundingClientRect().height > 0)
            if (!block) return false
            const rows = [...block.querySelectorAll('.nodeLab')]
            const wanted = ${JSON.stringify(texts)}
            rows.forEach((row) => {
              const text = ((row.querySelector('.node_detail') || {}).textContent || '').trim()
              const hit = wanted.some((want) => text === want || text.includes(want.slice(0, 12)))
              const input = row.querySelector('input')
              const img = row.querySelector('img.flagChecked')
              const src = (img ? img.getAttribute('src') : '') || ''
              const blank = (input || {}).type === 'checkbox' ? '39942f89' : 'e7778644'
              const picked = (input || {}).type === 'checkbox' ? !!(input || {}).checked : (src !== '' && !src.includes(blank))
              if (hit !== picked) row.click()
            })
            return true
          })()`).catch(() => {})
          await sleep(500)
          loc = (await pick(page, 'zhsLocate', {})) ?? loc
        }
      }
    }

    // A move after the last answered question is what makes the platform persist that answer.
    const last = Math.max(...targets.map((item) => Number(item.qid)).filter(Number.isFinite))
    if (Number.isFinite(last) && last < 99) {
      await moveTo(last)
      const next = loc?.nav?.find((n) => n.label === '下一题')
      if (next && last < plan.items.length) {
        await page.click(next.x, next.y)
        await sleep(700)
      }
    }

    let verify = null
    if (mode !== 'none') {
      const qids = targets.map((item) => item.qid)
      // One row per question: several frames answer with the same shape, and a duplicate would shadow
      // the real one when the map is built.
      const rows = new Map()
      for (const value of await pickAll(page, 'zhsState', { qids })) {
        for (const row of value?.observed ?? []) if (!rows.has(String(row.qid))) rows.set(String(row.qid), row)
      }
      const verifyIssues = []
      for (const item of targets) {
        const wanted = expectedTexts(item).map((text) => text.trim()).sort()
        const seen = (rows.get(String(item.qid))?.texts ?? []).map((text) => text.trim()).sort()
        if (wanted.length !== seen.length || wanted.some((text, i) => text !== seen[i])) {
          verifyIssues.push({
            code: CODES.NOT_APPLIED,
            severity: 'blocker',
            detail: `expected ${JSON.stringify(wanted)}, page shows ${JSON.stringify(seen)}`,
            qid: item.qid,
          })
        }
      }
      verify = { ok: verifyIssues.length === 0, checked: targets.length, issues: verifyIssues, skipped: false }
    }

    const unanswered = plan.items.filter((item) => item.value == null).map((item) => ({ qid: item.qid }))
    return {
      verdict: verdictOf(audit, verify, mode),
      audit: { ok: true, stats: audit.stats },
      issues,
      planned,
      applied,
      unanswered,
      partial: allowBlanks,
      verify,
      submitButton: submitHint,
    }
  }

  async #decodeGlyphs(page) {
    const cfg = this.#config
    const text = await pick(page, 'encryptedText', {})
    if (!text || !Array.isArray(text.chars) || text.chars.length === 0) {
      return { status: 'plain', decoded: null, cells: [], unknown: 0, png: null }
    }
    const rendered = await pick(page, 'glyphs', { chars: text.chars })
    if (!rendered || !Array.isArray(rendered.cells)) {
      return { status: 'failed', decoded: null, cells: [], unknown: text.chars.length, png: null }
    }

    const cache = await this.#loadGlyphs()
    const index = new Map()
    for (const cell of rendered.cells) index.set(cell.h, cell.sig)
    this.#glyphIndex = index

    const unknown = rendered.cells.filter((cell) => !cache[cell.sig])
    let png = null
    if (unknown.length > 0) {
      const dir = path.join(dataDir(cfg.dataDir), 'glyphs')
      await mkdir(dir, { recursive: true })
      const file = path.join(dir, `glyphs-${Date.now()}.png`)
      const base64 = String(rendered.sprite || '').replace(/^data:image\/png;base64,/, '')
      if (base64) {
        await writeFile(file, Buffer.from(base64, 'base64'))
        png = file
      }
    }

    const map = new Map(rendered.cells.map((cell) => [cell.c, cache[cell.sig] ?? null]))
    const decoded = (input) => {
      let out = ''
      for (const ch of String(input ?? '')) {
        if (map.has(ch)) out += map.get(ch) ?? ch
        else out += ch
      }
      return out
    }

    // Partial decoding is refused on purpose: half-decoded text reads like nonsense and the model
    // would answer the nonsense. Either every glyph is known, or the caller reads the sprite first.
    const complete = unknown.length === 0
    return {
      status: complete ? 'decoded' : 'pending',
      decoded: complete ? decoded : null,
      cells: rendered.cells,
      unknown: unknown.length,
      png,
    }
  }

  async #glyphFile() {
    return path.join(dataDir(this.#config.dataDir), 'glyphs.json')
  }

  /** Where decided answers live, next to the glyph cache but a separate file. */
  #verdictPath() {
    return path.join(dataDir(this.#config.dataDir), 'verdicts.json')
  }

  async #loadGlyphs() {
    try {
      const file = await this.#glyphFile()
      const raw = await readFile(file, 'utf8')
      const parsed = JSON.parse(raw)
      return parsed && typeof parsed === 'object' ? parsed : {}
    } catch {
      return {}
    }
  }

  /**
   * Persist glyph shapes the caller read off the sprite. Pairs carry the short id the model saw
   * (`g01`); the shape signature stays host-side, keyed into the cache.
   */
  async learnGlyphs(pairs) {
    const file = await this.#glyphFile()
    const cache = await this.#loadGlyphs()
    let added = 0
    let unresolved = 0
    let conflicts = 0
    for (const pair of pairs ?? []) {
      const id = String(pair?.h ?? '').trim()
      const char = String(pair?.ch ?? '').trim()
      if (!char) continue
      const sig = this.#glyphIndex.get(id)
      if (!sig) { unresolved += 1; continue }
      const existing = cache[sig]
      if (existing === char) continue
      if (existing !== undefined) {
        // Two characters rendering to the same shape cannot be told apart from pixels alone.
        // Keep the first reading and report it instead of overwriting on every read.
        conflicts += 1
        continue
      }
      cache[sig] = char
      added += 1
    }
    await mkdir(path.dirname(file), { recursive: true })
    const temp = `${file}.${process.pid}.tmp`
    await writeFile(temp, JSON.stringify(cache, null, 0), 'utf8')
    await rename(temp, file)
    return { added, conflicts, unresolved, total: Object.keys(cache).length }
  }

  // ---------------------------------------------------------------- fill

  async fill({ answers, check, allowBlank, minConfidence, dryRun } = {}) {
    // A fresh session (new browser, new process) must not dead-end on "call read first": read here,
    // which is also the state the audit is checked against.
    if (!this.#lastRead) await this.read({})
    const read = this.#lastRead
    if (read.questions.length === 0) {
      throw new Error('页面上没读到题目：先确认已经打开作业页并登录（quiz_open），再填')
    }

    const plan = buildPlan(answers)
    const allowBlanks = allowBlank ?? this.#config.allowBlank === true
    const audit = auditPlan(plan, read.questions, {
      minConfidence: minConfidence ?? this.#config.minConfidence ?? 0.75,
      allowBlank: allowBlanks,
      maxQuestions: this.#config.maxQuestions ?? 200,
    })
    const issues = [...plan.issues, ...audit.issues]

    if (!audit.ok) {
      return {
        verdict: 'refused',
        audit: { ok: false, stats: audit.stats },
        issues,
        applied: { clicks: 0, texts: 0, skipped: 0 },
        }
    }

    // 智慧树 is a paged surface: one question on screen, and the platform saves the answer when the
    // pager moves. Planning, the gate and the verdict are shared; only the apply loop differs.
    if (read.page?.surface === 'zhihuishu') {
      return this.#fillZhihuishu({ plan, audit, issues, check, dryRun, allowBlanks })
    }

    // Questions this pass leaves alone. On a paper with essays the caller fills the short ones and    // gets these back, so the reply can name what still needs a written answer instead of typing it.
    const answeredQids = new Set(plan.items.filter((i) => i.value != null).map((i) => i.qid))
    const unanswered = read.questions
      .filter((q) => !answeredQids.has(String(q.qid)))
      .map((q) => ({ qid: String(q.qid), number: q.number, type: q.type }))

    const page = await this.page()
    const planPayload = {
      plan: plan.items
        .filter((item) => item.value != null)
        .map((item) => ({ qid: item.qid, type: item.type, value: item.value })),
    }
    // A plan is a set of coordinates in one document. If the document is replaced between planning and
    // clicking, those coordinates belong to a page that no longer exists and the clicks land in empty
    // space — the mark the planner stamped on the document is what makes that detectable.
    const planned = await this.#planInLivingDocument(page, planPayload)
    if (planned.reloaded) {
      return {
        verdict: 'refused',
        audit: { ok: true, stats: audit.stats },
        issues: [...issues, {
          code: CODES.PAGE_RELOADED,
          severity: 'blocker',
          detail: 'the page was replaced twice while planning; read it again before filling',
        }],
        applied: { clicks: 0, texts: 0, skipped: 0 },
      }
    }
    const intent = planned.intent

    if (!intent) {
      return {
        verdict: 'refused',
        audit: { ok: false, stats: audit.stats },
        issues: [...issues, { code: 'NO_PAGE', severity: 'blocker', detail: 'the fill planner returned nothing' }],
        applied: { clicks: 0, texts: 0, skipped: 0 },
        }
    }

    const applyIssues = [...issues, ...(intent.errors ?? []).map((e) => ({
      code: e.code === 'NOT_FOUND' ? CODES.UNKNOWN_QID : CODES.BAD_FORMAT,
      severity: 'blocker',
      detail: `${e.code}: ${e.detail}`,
      qid: e.qid,
    }))]

    // The submit hint is read across every frame: the toolbar is in the top window, the paper is in
    // an iframe, and the first frame that answers can be the wrong one. "present" always wins.
    const hints = await pickAll(page, 'submitHint', {})
    const seen = hints.map((row) => row?.hint ?? '').join('; ')
    const submitHint = /present \(left untouched\)/.test(seen)
      ? (/save button present/.test(seen)
        ? 'present (left untouched); save button present (untouched)'
        : 'present (left untouched)')
      : (intent.submitHint ?? 'absent')

    if (dryRun) {
      return {
        verdict: 'dry-run',
        audit: { ok: true, stats: audit.stats },
        issues: applyIssues,
        unanswered,
        planned: { clicks: intent.clicks.length, texts: intent.texts.length, skipped: intent.skipped.length },
        applied: { clicks: 0, texts: 0, skipped: 0 },
          submitButton: submitHint,
      }
    }

    const clickDelay = Number(this.#config.clickDelayMs ?? 60)
    const settle = Number(this.#config.settleMs ?? 350)
    let clicks = 0
    let texts = 0

    await page.bringToFront()

    for (const [index, target] of intent.clicks.entries()) {
      const rect = await pick(page, 'rect', { selector: target.selector })
      if (!rect || !rect.ok || !rect.visible) {
        applyIssues.push({ code: CODES.NOT_APPLIED, severity: 'blocker', detail: `option ${target.value} is not clickable`, qid: target.qid })
        continue
      }
      const jitter = ((index * 37) % 7) - 3
      await page.click(rect.x + jitter, rect.y + (jitter >> 1))
      clicks += 1
      if (clickDelay > 0) await sleep(clickDelay)
    }

    for (const target of intent.texts) {
      // An editor-backed field (the exam surface uses UEditor) has to be written through the editor;
      // typing at its hidden textarea lands nowhere.
      const viaEditor = await pick(page, 'setField', { selector: target.selector, value: target.value })
      if (viaEditor && viaEditor.ok) {
        texts += 1
        if (clickDelay > 0) await sleep(clickDelay)
        continue
      }
      const focused = await pick(page, 'focus', { selector: target.selector })
      if (!focused || !focused.ok) {
        applyIssues.push({ code: CODES.NOT_APPLIED, severity: 'blocker', detail: 'text field not found', qid: target.qid })
        continue
      }
      await sleep(30)
      await page.type(target.value)
      texts += 1
      if (clickDelay > 0) await sleep(clickDelay)
    }

    if (settle > 0) await sleep(settle)

    const mode = check ?? this.#config.checkMode ?? 'readback'
    let verify = null
    if (mode !== 'none') {
      const qids = plan.items.filter((i) => i.value != null).map((i) => i.qid)
      const observedRaw = await pickAll(page, 'verify', { qids })
      const observed = []
      for (const entry of observedRaw) {
        for (const row of entry.observed ?? []) {
          // Every frame that does not hold the question still answers with `missing: true`. Keeping
          // those would let an editor iframe's row shadow the real one and make every answer look
          // unapplied.
          if (row.missing === true) continue
          const planned = plan.items.find((i) => i.qid === row.qid)
          observed.push({
            ...row,
            titleKey: typeof row.title === 'string' && planned && typeof planned.titleKey === 'string'
              ? hashShort(normalizeTitle(row.title))
              : undefined,
          })
        }
      }
      // A caller who allowed blanks is doing a partial pass: answers already on the page belong to
      // earlier rounds, not to this plan, so they are not drift.
      verify = diffVerify(plan, observed, { partial: allowBlanks })
      if (mode === 'strict') {
        const answered = new Set(plan.items.filter((i) => i.value != null).map((i) => i.qid))
        const missingIssues = read.questions
          .filter((q) => !answered.has(String(q.qid)))
          .map((q) => ({
            code: CODES.MISSING_ANSWER,
            severity: 'blocker',
            detail: 'strict 要求每道题都有答案；只补几道题请用 check: readback',
            qid: String(q.qid),
          }))
        if (missingIssues.length > 0) {
          verify = { ok: false, checked: verify.checked, issues: [...verify.issues, ...missingIssues] }
        }
      }
    }

    // Remember what was just decided, so the next encounter does not re-derive it. Refused runs never
    // reach here, and a cache write never fails a fill.
    let verdictsSaved = 0
    if (this.#config.useVerdictCache !== false) {
      const decided = plan.items
        .filter((item) => item.value != null && item.titleKey)
        .map((item) => ({ titleKey: item.titleKey, value: item.value, confidence: item.confidence, reason: item.reason }))
      if (decided.length > 0) {
        try {
          const file = this.#verdictPath()
          const { data, added } = rememberVerdicts(await loadVerdicts(file), decided)
          if (added > 0) {
            await saveVerdicts(file, data)
            verdictsSaved = added
          }
        } catch { /* a cache write is best effort; the fill itself already succeeded */ }
      }
    }

    return {
      verdict: verdictOf(audit, verify, mode),
      audit: { ok: audit.ok, stats: audit.stats },
      // Echo whether this was a partial pass, so the report does not nag about the questions the
      // caller deliberately left to an earlier round.
      partial: allowBlanks,
      unanswered,
      verdictsSaved,
      issues: applyIssues,
      planned: { clicks: intent.clicks.length, texts: intent.texts.length, skipped: intent.skipped.length },
      applied: { clicks, texts, skipped: intent.skipped.length },
      verify,
      submitButton: submitHint,
    }
  }

  // ---------------------------------------------------------------- check

  async check() {
    if (!this.#lastRead) await this.read({})
    const read = this.#lastRead
    if (read.questions.length === 0) throw new Error('页面上没读到题目：先确认已经打开作业页并登录（quiz_open）')
    const page = await this.page()
    const qids = read.questions.map((q) => q.qid)
    // 智慧树 keeps every question mounted and reports its own selection in one go; there is no
    // per-question DOM row to verify against, so the read-back uses the pager's own state reader.
    const observedRaw = read.page?.surface === 'zhihuishu'
      ? await pickAll(page, 'zhsState', { qids })
      : await pickAll(page, 'verify', { qids })
    const observed = observedRaw.flatMap((entry) => entry.observed ?? []).filter((row) => row.missing !== true)

    const issues = []
    const selectedByQid = new Map(observed.map((row) => [String(row.qid), row]))
    for (const question of read.questions) {
      const row = selectedByQid.get(question.qid)
      if (!row) {
        issues.push({ code: CODES.NOT_APPLIED, severity: 'blocker', detail: 'question vanished', qid: question.qid })
        continue
      }
      if (typeof question.titleKey === 'string' && typeof row.title === 'string') {
        if (hashShort(normalizeTitle(row.title)) !== question.titleKey) {
          issues.push({ code: CODES.TITLE_DRIFT, severity: 'blocker', detail: 'the stem changed since it was read', qid: question.qid })
        }
      }
      if (isChoiceType(question.type)) {
        const selected = row.selected ?? []
        const seen = question.type === TYPE.JUDGE
          ? [question.current?.judge].filter(Boolean)
          : (question.current?.selected ?? '').split('').filter(Boolean)
        if (selected.join('') !== seen.join('')) {
          issues.push({ code: 'STATE', severity: 'warn', detail: `page shows ${selected.join('') || '(none)'}, read saw ${seen.join('') || '(none)'}`, qid: question.qid })
        }
      } else if ((row.value ?? '') !== (question.current?.value ?? '')) {
        issues.push({ code: 'STATE', severity: 'warn', detail: 'text field changed since it was read', qid: question.qid })
      }
    }

    const filled = observed.filter((row) => (row.selected?.length ?? 0) > 0 || (row.value ?? '').trim() !== '').length
    const ok = issues.every((i) => i.severity !== 'blocker')
    return {
      ok,
      checked: read.questions.length,
      filled,
      empty: read.questions.length - filled,
      issues,
      questions: read.questions.map((q) => {
        const row = selectedByQid.get(q.qid) ?? {}
        return {
          qid: q.qid,
          number: q.number,
          type: q.type,
          title: q.title.slice(0, 80),
          filled: (row.selected?.length ?? 0) > 0 || (row.value ?? '').trim() !== '',
          value: (row.selected ?? []).join('') || (row.value ?? ''),
        }
      }),
    }
  }

  async status() {
    const port = this.#config.edgePort ?? 9411
    const alive = await probe(port)
    if (!alive.up) {
      const wanted = this.#config.browser || 'auto'
      return {
        browser: 'stopped',
        port,
        channel: wanted,
        exe: resolveBrowserExe({ exe: this.#config.browserExe || this.#config.edgeExe || '', browser: wanted }) ?? '',
        url: '',
        attached: false,
        pages: [],
      }
    }
    const page = await this.page().catch(() => null)
    const pages = await listPages(port).catch(() => [])
    const version = alive.version?.['Browser'] ?? ''
    return {
      browser: 'running',
      port,
      channel: this.#config.browser || 'auto',
      version,
      family: familyOf(version),
      url: page ? await page.url() : '',
      login: page ? await page.loginState().catch(() => 'unknown') : 'unknown',
      attached: Boolean(page),
      pages: pages.map((entry) => ({
        url: entry.url,
        title: entry.title,
        // Which tab the session is actually driving right now; the others are just open.
        attached: Boolean(page) && entry.id === (page.target?.id ?? ''),
      })),
      // Omitted when nothing has been read: the output schema types it as an object, and a null
      // would be rejected as invalid tool output instead of reaching the caller.
      ...(this.#lastRead
        ? { lastRead: { at: this.#lastRead.at, url: this.#lastRead.url, questionCount: this.#lastRead.questions.length } }
        : {}),
    }
  }

  close() {
    if (this.#page) {
      try { this.#page.close() } catch { /* already closed */ }
      this.#page = null
    }
  }
}

function hashShort(text) {
  let h = 2166136261
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return (h >>> 0).toString(16)
}

/** First successful result across frames. */
async function pick(page, name, arg) {
  const results = await page.runEverywhere(name, arg)
  for (const entry of results) if (!entry.error && entry.value) return entry.value
  return null
}

/** Every result across frames, so question rows split over iframes are all seen. */
async function pickAll(page, name, arg) {
  const results = await page.runEverywhere(name, arg)
  return results.filter((entry) => !entry.error && entry.value).map((entry) => entry.value)
}
