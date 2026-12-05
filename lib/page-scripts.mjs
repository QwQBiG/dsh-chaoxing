/**
 * Page-side functions.
 *
 * Each export is a self-contained function that runs inside the Chaoxing page through
 * `Runtime.evaluate`. The browser calls `fn.toString()` and invokes it with one JSON argument, so a
 * function may not reference anything from this module — everything it needs is inlined. Writing
 * them as real functions (not template strings) keeps them syntax-checked by Node.
 *
 * Two DOM generations are in production at once and they disagree about everything:
 *
 *   mooc2 (2023+, verified on a live paper)      legacy
 *   div.questionLi.singleQuesId[typename]        div.singleQuesId
 *     h3.mark_name > span.colorShallow             div.Zy_TItle > span.newZy_TItle
 *     div.stem_answer > div.answerBg[qid][qtype]   ul.Zy_ulTop > li[qid][qtype]
 *       span.num_option[data] + div.answer_p         span.num_option[data] + a
 *
 * The helpers below probe for the new shape first and fall back to the old one.
 */

/** Every question on the page, with the raw text still under font obfuscation. */
export function pageExtract(opts) {
  const options = opts || {}
  const norm = (value) => String(value == null ? '' : value).replace(/\u00a0/g, ' ').trim()
  const textOf = (el) => (el ? norm(el.innerText || el.textContent || '') : '')
  // Editor content arrives as HTML (`<p>30</p>`); comparisons must be against plain text.
  const plain = (html) => String(html == null ? '' : html)
    .replace(/<\s*br\s*\/?>/gi, ' ')
    .replace(/<\s*\/\s*p\s*>/gi, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&#x0*27;/gi, "'")
    .replace(/&apos;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim()

  const TYPE_BY_LABEL = {
    单选题: 0, 多选题: 1, 不定项选择题: 1, 填空题: 2, 判断题: 3,
    简答题: 4, 名词解释: 5, 论述题: 6, 计算题: 7, 问答题: 4, 分析题: 6,
  }

  function typeFromName(name) {
    const key = String(name || '').replace(/[【】\[\]()（）\s]/g, '')
    if (!key) return null
    for (const label of Object.keys(TYPE_BY_LABEL)) {
      if (key.indexOf(label) >= 0) return TYPE_BY_LABEL[label]
    }
    return null
  }

  function qidOf(node) {
    const id = node.getAttribute('id') || ''
    const byId = id.match(/^question([0-9A-Za-z_]+)$/)
    if (byId) return byId[1]
    const data = node.getAttribute('data')
    if (data && /^[0-9A-Za-z_]{1,40}$/.test(data)) return data
    const input = node.querySelector('input[name^="answer"]')
    if (input) {
      const m = (input.getAttribute('name') || '').match(/^answer([0-9A-Za-z_]+)$/)
      if (m) return m[1]
    }
    const child = node.querySelector('[qid]')
    return child ? child.getAttribute('qid') : ''
  }

  function typeOf(node, qid) {
    const byName = typeFromName(node.getAttribute('typename'))
    if (byName != null) return byName
    const timu = node.querySelector('.TiMu')
    const raw = timu ? timu.getAttribute('data') : null
    if (raw != null && /^\d+$/.test(String(raw).trim())) return Number(String(raw).trim())
    const hidden = node.querySelector('input[name="answertype' + qid + '"]') || node.querySelector('input[name="type' + qid + '"]')
    if (hidden) {
      const v = String(hidden.getAttribute('value') || '').trim()
      if (/^\d+$/.test(v)) return Number(v)
    }
    const byLabel = typeFromName(textOf(node.querySelector('.newZy_TItle')) || textOf(node.querySelector('.colorShallow')))
    if (byLabel != null) return byLabel
    return node.querySelector('input[type="checkbox"]') ? 1 : 0
  }

  function titleOf(node) {
    const holder = node.querySelector('.Zy_TItle') || node.querySelector('.mark_name') || node
    const clone = holder.cloneNode(true)
    for (const junk of clone.querySelectorAll('.newZy_TItle, .num_option, .colorShallow')) junk.remove()
    for (const child of Array.from(clone.children)) if (child.tagName === 'I') child.remove()
    let text = textOf(clone)
    text = text.replace(/^\s*[（(]?\s*\d+\s*[)）.、:：]\s*/, '')
    const images = Array.from(holder.querySelectorAll('img')).map((img) => img.getAttribute('src') || '').filter(Boolean)
    return { text, images }
  }

  function optionNodes(node) {
    const scope = node.querySelector('.stem_answer') || node
    const tagged = Array.from(scope.querySelectorAll('[qid][qtype]'))
    if (tagged.length > 0 && !scope.querySelector('ul')) return tagged
    const list = scope.querySelector('ul.Zy_ulTop') || scope.querySelector('ul')
    if (list) {
      const items = Array.from(list.querySelectorAll('li'))
      if (items.length > 0) return items
    }
    // Exam surface: plain `div.answerBg` rows, no qid/qtype attributes on the options.
    const exam = Array.from(scope.querySelectorAll('div.answerBg'))
    if (exam.length > 0) return exam
    return tagged
  }

  /**
   * Exam pages shuffle the options per paper: `span.num_option` shows the position (A/B/C…) while its
   * `data` attribute carries the real answer key. The key is what the answer must use, so it wins.
   */
  function letterOf(num, index) {
    const text = num ? textOf(num) : ''
    const data = num ? norm(num.getAttribute('data')) : ''
    if (/^[A-Ha-h]$/.test(data)) return { letter: data.toUpperCase(), display: /^[A-Ha-h]$/.test(text) ? text.toUpperCase() : '' }
    if (/^[A-Ha-h]$/.test(text)) return { letter: text.toUpperCase(), display: '' }
    return { letter: String.fromCharCode(65 + index), display: '' }
  }

  function optionOf(el, index) {
    const num = el.querySelector('.num_option, [class*="num_option"]')
    const numData = num ? norm(num.getAttribute('data')) : ''
    const { letter, display } = letterOf(num, index)

    const answerP = el.querySelector('.answer_p')
    const anchor = el.querySelector('a')
    let text = norm((answerP && textOf(answerP)) || (anchor && textOf(anchor)) || '')
    if (!text) {
      text = norm(el.getAttribute('aria-label') || '').replace(/^[A-H]\s*/, '').replace(/选\s*择$/, '').replace(/^[A-H]\s*/, '')
    }
    if (!text) text = textOf(el).replace(/^\s*[A-Ha-h]\s*/, '').trim()

    const elData = norm(el.getAttribute('data'))
    const judge = /^(true|false)$/i.test(numData) ? numData.toLowerCase()
      : (/^(true|false)$/i.test(elData) ? elData.toLowerCase() : '')

    return { letter, display: display && display !== letter ? display : '', text, value: judge }
  }

  function fontInfo() {
    let styleEl = document.getElementById('cxSecretStyle')
    if (!styleEl) {
      for (const el of Array.from(document.querySelectorAll('style'))) {
        if (/@font-face[\s\S]{0,400}?font-family\s*:\s*['"]?font-cxsecret/i.test(el.textContent || '')) { styleEl = el; break }
      }
    }
    const css = styleEl ? styleEl.textContent || '' : ''
    // A `.font-cxsecret { font-family: font-cxsecret }` rule alone is not obfuscation: without an
    // @font-face the browser falls back and the DOM text is already readable. Only a declared face
    // that the marked elements actually resolve to means the characters are fake.
    const hasFace = /@font-face\s*\{[\s\S]{0,600}?font-family\s*:\s*['"]?font-cxsecret/i.test(css)
    const b64 = (css.match(/base64,([A-Za-z0-9+/=]{64,})/) || [])[1] || ''
    const marked = Array.from(document.querySelectorAll('.font-cxsecret'))
    let real = 0
    for (const el of marked) {
      const family = (window.getComputedStyle(el).fontFamily || '').toLowerCase()
      if (family.indexOf('font-cxsecret') >= 0) real += 1
    }
    return {
      hasFace,
      hasData: b64.length > 0,
      b64Length: b64.length,
      markedElements: marked.length,
      renderedWithFace: real,
      encrypted: hasFace && real > 0,
    }
  }

  const candidates = Array.from(document.querySelectorAll('div.singleQuesId, div.questionLi'))
  const roots = []
  for (const node of candidates) {
    if (!node.querySelector('.mark_name') && !node.querySelector('.Zy_TItle') && !node.querySelector('.stem_answer')) continue
    let nested = false
    for (const other of candidates) {
      if (other !== node && other.contains(node) && (other.querySelector('.mark_name') || other.querySelector('.Zy_TItle'))) {
        nested = true
        break
      }
    }
    if (!nested) roots.push(node)
  }

  const questions = []
  const seen = new Set()
  roots.forEach((node, index) => {
    const qid = qidOf(node) || ('idx' + index)
    if (seen.has(qid)) return
    seen.add(qid)
    const type = typeOf(node, qid)
    const title = titleOf(node)
    const optsList = optionNodes(node).map((el, i) => optionOf(el, i))
    const answerInput = node.querySelector('input[name="answer' + qid + '"], textarea[name="answer' + qid + '"]')
    const typeInput = node.querySelector('input[name="answertype' + qid + '"]') || node.querySelector('input[name="type' + qid + '"]')
    // The mirror of a rich-text answer holds HTML (`<p>…</p>`), and that is not what a caller should
    // have to read: keep the text, remember that it was markup.
    let raw = plain(answerInput ? answerInput.value : '')
    if (!raw && (type === 2 || type === 4)) {
      // Exam blank: `textarea[name="answerEditor<qid><n>"]`; exam essay: `textarea[name="answer<qid>"]`.
      const editors = Array.from(node.querySelectorAll('textarea, input[type="text"]'))
        .filter((el) => !/^(answertype|type)\d/.test(el.getAttribute('name') || ''))
      raw = editors.map((el) => plain(el.value)).filter(Boolean).join('|')
    }
    const isChoice = type === 0 || type === 1 || type === 3

    questions.push({
      qid: String(qid),
      number: index + 1,
      type,
      typeLabel: norm(node.getAttribute('typename')) || textOf(node.querySelector('.colorShallow')).replace(/[()（）]/g, ''),
      title: title.text,
      images: title.images,
      options: optsList,
      current: {
        raw,
        selected: isChoice && type !== 3 ? raw.replace(/[^A-Za-z]/g, '').toUpperCase() : '',
        value: type === 3 ? '' : (isChoice ? '' : raw),
        judge: type === 3 ? raw.toLowerCase() : '',
        typeCode: norm(typeInput ? typeInput.value : ''),
      },
      reviewed: !!node.querySelector('.Py_answer'),
      blanks: (function () {
        // The exam surface declares the arity up front: `blankNum<qid>` = "1,2," style.
        const declared = norm((node.querySelector('input[name="blankNum' + qid + '"]') || {}).value || '')
        if (declared) {
          const parts = declared.split(/[,，]/).map((p) => p.trim()).filter(Boolean)
          if (parts.length > 0) return { count: parts.length, declared: declared }
        }
        const fields = node.querySelectorAll('input[type="text"], textarea, [contenteditable="true"]')
        let count = 0
        for (const f of Array.from(fields)) {
          const name = f.getAttribute('name') || ''
          if (/^answertype/.test(name) || /^type\d/.test(name)) continue
          if (f.tagName === 'INPUT' && String(f.type || '').toLowerCase() === 'hidden') continue
          count += 1
        }
        return { count: count, declared: '' }
      })(),
    })
  })

  const bodyText = document.body ? document.body.innerText || '' : ''
  return {
    ok: true,
    url: location.href,
    title: document.title,
    questions,
    font: fontInfo(),
    page: {
      review: /正确答案/.test(bodyText) && /我的答案/.test(bodyText),
      // The exam surface shuffles options, keeps answers in `input[name="answer<qid>"]`, and hides
      // blanks behind UEditor; the read report says so instead of letting the model guess.
      exam: /\/exam-/.test(location.href) || !!document.querySelector('input[name^="type"]'),
      // One pipeline, two surfaces: the flow is identical, only the DOM adapters differ.
      surface: (/\/exam-/.test(location.href) || !!document.querySelector('input[name^="type"]')) ? 'exam' : 'homework',
      hasSubmit: Array.from(document.querySelectorAll('button, a, input[type="button"], input[type="submit"], span'))
        .some((el) => /^提\s*交$|^交\s*卷$/.test(textOf(el))),
      questionCount: questions.length,
    },
    truncated: questions.length > (options.maxQuestions || 200),
  }
}

/** Decide which option to click and which blank to type for every planned answer. */
export function pagePlanFill(payload) {
  const plan = payload.plan || []
  const tag = 'data-cx-target'
  for (const el of Array.from(document.querySelectorAll('[' + tag + ']'))) el.removeAttribute(tag)

  const norm = (value) => String(value == null ? '' : value).replace(/\u00a0/g, ' ').trim()
  const textOf = (el) => (el ? norm(el.innerText || el.textContent || '') : '')

  function rootOf(qid) {
    const byId = document.getElementById('question' + qid)
    if (byId) return byId
    for (const node of Array.from(document.querySelectorAll('div.singleQuesId, div.questionLi'))) {
      if (node.getAttribute('data') === String(qid)) return node
      if (node.querySelector('input[name="answer' + qid + '"]')) return node
    }
    return null
  }

  function optionNodes(node) {
    const scope = node.querySelector('.stem_answer') || node
    const tagged = Array.from(scope.querySelectorAll('[qid][qtype]'))
    if (tagged.length > 0 && !scope.querySelector('ul')) return tagged
    const list = scope.querySelector('ul.Zy_ulTop') || scope.querySelector('ul')
    if (list) {
      const items = Array.from(list.querySelectorAll('li'))
      if (items.length > 0) return items
    }
    // Exam surface: plain `div.answerBg` rows, no qid/qtype attributes on the options.
    const exam = Array.from(scope.querySelectorAll('div.answerBg'))
    if (exam.length > 0) return exam
    return tagged
  }

  function optionOf(el, index) {
    const num = el.querySelector('.num_option, [class*="num_option"]')
    const numText = num ? textOf(num) : ''
    const numData = num ? norm(num.getAttribute('data')) : ''
    // The exam surface shuffles options: the visible letter is the position, `data` is the key.
    const letter = /^[A-Ha-h]$/.test(numData) ? numData.toUpperCase()
      : (/^[A-Ha-h]$/.test(numText) ? numText.toUpperCase() : String.fromCharCode(65 + index))
    const elData = norm(el.getAttribute('data'))
    const judge = /^(true|false)$/i.test(numData) ? numData.toLowerCase()
      : (/^(true|false)$/i.test(elData) ? elData.toLowerCase() : '')
    return { letter, value: judge }
  }

  function mark(el, n) {
    el.setAttribute(tag, String(n))
    return '[' + tag + '="' + n + '"]'
  }

  const clicks = []
  const texts = []
  const skipped = []
  const errors = []
  let cursor = 0

  for (const item of plan) {
    const qid = String(item.qid)
    const root = rootOf(qid)
    if (!root) {
      errors.push({ qid, code: 'NOT_FOUND', detail: 'question element not present' })
      continue
    }
    const input = root.querySelector('input[name="answer' + qid + '"]')
    const current = norm(input ? input.value : '').toLowerCase()
    const nodes = optionNodes(root)
    const options = nodes.map((el, i) => optionOf(el, i))

    if (item.type === 0 || item.type === 3) {
      const want = String(item.value || '').trim()
      if (!want) { errors.push({ qid, code: 'EMPTY', detail: 'no answer value' }); continue }
      const wanted = want.toLowerCase()
      let index = -1
      if (item.type === 3) index = options.findIndex((o) => o.value === wanted)
      if (index < 0) index = options.findIndex((o) => o.letter === want.toUpperCase())
      if (index < 0) {
        errors.push({ qid, code: 'OPTION_NOT_FOUND', detail: 'wanted ' + want })
        continue
      }
      if (current && current === wanted) {
        skipped.push({ qid, reason: 'already-selected', value: current })
        continue
      }
      if (item.type === 0 && current && current === want.toUpperCase().toLowerCase()) {
        skipped.push({ qid, reason: 'already-selected', value: current })
        continue
      }
      clicks.push({ qid, value: want, selector: mark(nodes[index], cursor++) })
      continue
    }

    if (item.type === 1) {
      const want = String(item.value || '').toUpperCase()
      const have = current.toUpperCase().replace(/[^A-H]/g, '')
      let changed = false
      options.forEach((option, index) => {
        const wants = want.indexOf(option.letter) >= 0
        const has = have.indexOf(option.letter) >= 0
        if (wants === has) return
        clicks.push({ qid, value: option.letter, toggle: wants ? 'on' : 'off', selector: mark(nodes[index], cursor++) })
        changed = true
      })
      if (!changed) skipped.push({ qid, reason: 'already-selected', value: have })
      continue
    }

    const fields = Array.from(root.querySelectorAll('input[type="text"], textarea, [contenteditable="true"]'))
      .filter((el) => {
        const name = el.getAttribute('name') || ''
        if (/^answertype/.test(name) || /^type\d/.test(name)) return false
        if (el.tagName === 'INPUT' && String(el.type || '').toLowerCase() === 'hidden') return false
        // The exam essay field is a visible `answer<qid>` textarea; the homework hidden mirror is not.
        return true
      })
    if (fields.length === 0) { errors.push({ qid, code: 'NO_FIELD', detail: 'no text field in question' }); continue }
    // Only a blank splits on `|` (one separator per empty). An essay is one text field and its answer
    // may legitimately contain pipes — splitting it there truncates the answer.
    const parts = item.type === 2 ? String(item.value || '').split('|') : [String(item.value || '')]
    for (let i = 0; i < fields.length; i += 1) {
      const value = parts[i] != null ? parts[i] : ''
      texts.push({ qid, index: i, value: String(value), selector: mark(fields[i], cursor++) })
    }
    if (item.type === 2 && fields.length < parts.length) {
      errors.push({ qid, code: 'BLANK_COUNT', detail: 'answer has ' + parts.length + ' parts but the page has ' + fields.length + ' fields' })
    }
  }

  const submitEl = Array.from(document.querySelectorAll('button, a, input[type="button"], span'))
    .find((el) => /^提\s*交$|^交\s*卷$/.test(textOf(el)))

  // The marks above point into *this* document. If it is replaced before the clicks go out, the same
  // selectors resolve in a page with different geometry and the clicks land in empty space, so the
  // stamp travels back with the plan and the caller checks it right before applying.
  const docToken = (function () {
    const token = 'p' + Math.random().toString(36).slice(2) + Date.now().toString(36)
    document.documentElement.setAttribute('data-cx-plan', token)
    return token
  })()

  return {
    ok: errors.length === 0,
    clicks,
    texts,
    skipped,
    errors,
    submitHint: submitEl ? 'present (left untouched)' : 'absent',
    docToken,
  }
}

/** The plan's document stamp; null once that document is gone. */
export function pageDocToken() {
  return { ok: true, token: document.documentElement.getAttribute('data-cx-plan') }
}

/**
 * 智慧树（知到）章节小测。
 *
 * 一页只显示一题，靠「上一题 / 下一题」翻页，而且**翻页时平台会保存当前题的答案**——所以作答必须
 * 跟着翻页走。题目块全部挂在 DOM 里，可见的只有一块；题干在 closed shadow root 里（由
 * `Page.shadowTexts` 另行穿透读取）。
 */
export function pageZhsQuestions() {
  const TYPE_BY_NAME = { 单选题: 0, 多选题: 1, 填空题: 2, 判断题: 3, 简答题: 4 }
  const RADIO_BLANK = 'e7778644'
  const CHECKBOX_BLANK = '39942f89'
  const blocks = [...document.querySelectorAll('.examPaper_subject')]
  const questions = blocks.map((block, index) => {
    const label = (block.querySelector('.subject_type') || {}).innerText || ''
    const typeName = (label.match(/【(.+?)】/) || [])[1] || ''
    const rows = [...block.querySelectorAll('.nodeLab')]
    const options = rows.map((row, i) => {
      const input = row.querySelector('input')
      const img = row.querySelector('img.flagChecked')
      const type = (input || {}).type || ''
      const blank = type === 'checkbox' ? CHECKBOX_BLANK : RADIO_BLANK
      const src = (img ? img.getAttribute('src') : '') || ''
      return {
        letter: String.fromCharCode(65 + i),
        text: ((row.querySelector('.node_detail') || {}).textContent || '').trim(),
        value: (input || {}).value || '',
        inputType: type,
        // 单选靠图标判断（radio.checked 永远是 false），多选靠 checked。
        selected: type === 'checkbox' ? !!(input || {}).checked : (src !== '' && !src.includes(blank)),
      }
    })
    return {
      index,
      qid: String(index + 1),
      type: TYPE_BY_NAME[typeName] ?? -1,
      typeName,
      points: (label.match(/(\d+)\s*分/) || [])[1] || '',
      visible: block.getBoundingClientRect().height > 0,
      options,
      current: { selected: options.filter((o) => o.selected).map((o) => o.letter).join('') },
    }
  })
  const submit = [...document.querySelectorAll('button, a, div, span')]
    .some((el) => (el.innerText || '').trim() === '提交作业' && el.getBoundingClientRect().width > 0)
  return { ok: true, questions, page: { surface: 'zhihuishu', hasSubmit: submit } }
}

/** Which question the pager is showing, and where its option rows are. */
export function pageZhsLocate(payload) {
  const block = [...document.querySelectorAll('.examPaper_subject')].find((b) => b.getBoundingClientRect().height > 0)
  if (!block) return { ok: false, reason: 'no visible question' }
  const index = [...document.querySelectorAll('.examPaper_subject')].indexOf(block)
  const rows = [...block.querySelectorAll('.nodeLab')].map((row, i) => {
    const input = row.querySelector('input')
    const type = (input || {}).type || ''
    const img = row.querySelector('img.flagChecked')
    const hit = img ? img.getBoundingClientRect() : row.getBoundingClientRect()
    const src = (img ? img.getAttribute('src') : '') || ''
    const blank = type === 'checkbox' ? '39942f89' : 'e7778644'
    return {
      letter: String.fromCharCode(65 + i),
      text: ((row.querySelector('.node_detail') || {}).textContent || '').trim(),
      selected: type === 'checkbox' ? !!(input || {}).checked : (src !== '' && !src.includes(blank)),
      // The click handler sits on the little circle, not on the sentence next to it.
      x: Math.round(hit.x + hit.width / 2),
      y: Math.round(hit.y + hit.height / 2),
    }
  })
  const nav = [...document.querySelectorAll('button, a, div, span')]
    .filter((el) => ['上一题', '下一题', '提交作业', '暂存作业'].includes((el.innerText || '').trim()) && el.getBoundingClientRect().width > 0)
    .map((el) => {
      const rect = el.getBoundingClientRect()
      return { label: (el.innerText || '').trim(), x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2) }
    })
  return { ok: true, index, rows, nav }
}

/** What the platform currently shows as chosen. Letters are positions and reshuffle; texts do not. */
export function pageZhsState(payload) {
  const qids = payload?.qids ?? null
  const RADIO_BLANK = 'e7778644'
  const CHECKBOX_BLANK = '39942f89'
  const out = []
  for (const block of [...document.querySelectorAll('.examPaper_subject')]) {
    const index = [...document.querySelectorAll('.examPaper_subject')].indexOf(block)
    const rows = [...block.querySelectorAll('.nodeLab')]
    const picked = []
    rows.forEach((row, i) => {
      const input = row.querySelector('input')
      const type = (input || {}).type || ''
      const img = row.querySelector('img.flagChecked')
      const src = (img ? img.getAttribute('src') : '') || ''
      const blank = type === 'checkbox' ? CHECKBOX_BLANK : RADIO_BLANK
      const isPicked = type === 'checkbox' ? !!(input || {}).checked : (src !== '' && !src.includes(blank))
      if (isPicked) picked.push({ letter: String.fromCharCode(65 + i), text: ((row.querySelector('.node_detail') || {}).textContent || '').trim() })
    })
    out.push({ qid: String(index + 1), type: -1, selected: picked.map((p) => p.letter), texts: picked.map((p) => p.text), value: '', missing: false })
  }
  return { ok: true, observed: out.filter((row) => !qids || qids.includes(row.qid)) }
}

/** Read the page back after filling, in the shape diffVerify consumes. */
export function pageVerify(payload) {
  const qids = payload.qids || []
  const norm = (value) => String(value == null ? '' : value).replace(/\u00a0/g, ' ').trim()
  const textOf = (el) => (el ? norm(el.innerText || el.textContent || '') : '')
  // Editor content arrives as HTML (`<p>30</p>`); comparisons must be against plain text.
  const plain = (html) => String(html == null ? '' : html)
    .replace(/<\s*br\s*\/?>/gi, ' ')
    .replace(/<\s*\/\s*p\s*>/gi, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&#x0*27;/gi, "'")
    .replace(/&apos;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim()

  function rootOf(qid) {
    const byId = document.getElementById('question' + qid)
    if (byId) return byId
    for (const node of Array.from(document.querySelectorAll('div.singleQuesId, div.questionLi'))) {
      if (node.getAttribute('data') === String(qid)) return node
    }
    return null
  }

  function optionNodes(node) {
    const scope = node.querySelector('.stem_answer') || node
    const tagged = Array.from(scope.querySelectorAll('[qid][qtype]'))
    if (tagged.length > 0 && !scope.querySelector('ul')) return tagged
    const list = scope.querySelector('ul.Zy_ulTop') || scope.querySelector('ul')
    if (list) {
      const items = Array.from(list.querySelectorAll('li'))
      if (items.length > 0) return items
    }
    // Exam surface: plain `div.answerBg` rows, no qid/qtype attributes on the options.
    const exam = Array.from(scope.querySelectorAll('div.answerBg'))
    if (exam.length > 0) return exam
    return tagged
  }

  function selectionFromClasses(node, options) {
    const picked = []
    const nodes = optionNodes(node)
    nodes.forEach((el, index) => {
      const cls = String(el.className || '')
      const aria = el.getAttribute('aria-checked')
      const checked = !!el.querySelector('input:checked')
      if (!/check|active|selected/i.test(cls) && aria !== 'true' && !checked) return
      const option = options[index]
      if (!option) return
      picked.push(option.value || option.letter)
    })
    return picked
  }

  function optionsOf(node) {
    return optionNodes(node).map((el, index) => {
      const num = el.querySelector('.num_option, [class*="num_option"]')
      const numText = num ? textOf(num) : ''
      const numData = num ? norm(num.getAttribute('data')) : ''
      // The exam surface shuffles options: the visible letter is the position, `data` is the key.
      const letter = /^[A-Ha-h]$/.test(numData) ? numData.toUpperCase()
        : (/^[A-Ha-h]$/.test(numText) ? numText.toUpperCase() : String.fromCharCode(65 + index))
      const elData = norm(el.getAttribute('data'))
      const judge = /^(true|false)$/i.test(numData) ? numData.toLowerCase()
        : (/^(true|false)$/i.test(elData) ? elData.toLowerCase() : '')
      return { letter, value: judge }
    })
  }

  const out = []
  for (const qid of qids) {
    const root = rootOf(qid)
    if (!root) { out.push({ qid: String(qid), missing: true }); continue }

    const options = optionsOf(root)
    const answerInput = root.querySelector('input[name="answer' + qid + '"], textarea[name="answer' + qid + '"]')
    const typeInput = root.querySelector('input[name="answertype' + qid + '"]') || root.querySelector('input[name="type' + qid + '"]')
    let raw = norm(answerInput ? answerInput.value : '')
    const typeCode = norm(typeInput ? typeInput.value : '')

    let selected = []
    let value = ''
    if (typeCode === '3') {
      const lowered = raw.toLowerCase()
      selected = lowered === 'true' || lowered === 'false' ? [lowered] : selectionFromClasses(root, options)
    } else if (typeCode === '0' || typeCode === '1') {
      const letters = raw.toUpperCase().replace(/[^A-H]/g, '')
      selected = letters ? Array.from(letters) : selectionFromClasses(root, options)
    } else {
      const fields = Array.from(root.querySelectorAll('input[type="text"], textarea'))
        .filter((el) => {
          const name = el.getAttribute('name') || ''
          if (/^answertype/.test(name) || /^type\d/.test(name)) return false
          if (el.tagName === 'INPUT' && String(el.type || '').toLowerCase() === 'hidden') return false
          return true
        })
      value = fields.map((el) => plain(el.value)).filter(Boolean).join('|')
      if (!value) value = raw
    }

    const titleEl = root.querySelector('.Zy_TItle') || root.querySelector('.mark_name')
    let titleText = ''
    if (titleEl) {
      const clone = titleEl.cloneNode(true)
      for (const junk of clone.querySelectorAll('.newZy_TItle, .num_option, .colorShallow')) junk.remove()
      for (const child of Array.from(clone.children)) if (child.tagName === 'I') child.remove()
      titleText = textOf(clone).replace(/^\s*[（(]?\s*\d+\s*[)）.、:：]\s*/, '')
    }

    out.push({ qid: String(qid), selected, value, raw, title: titleText, typeCode })
  }
  return { ok: true, observed: out }
}

/** Bounding box of one tagged element, in CSS pixels, after scrolling it into view. */
export function pageRect(payload) {
  const el = document.querySelector(payload.selector)
  if (!el) return { ok: false, reason: 'not-found' }
  el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' })
  const rect = el.getBoundingClientRect()
  return {
    ok: true,
    x: rect.left + rect.width / 2,
    y: rect.top + rect.height / 2,
    width: rect.width,
    height: rect.height,
    visible: rect.width > 0 && rect.height > 0
      && rect.bottom > 0 && rect.top < (window.innerHeight || 0)
      && rect.right > 0 && rect.left < (window.innerWidth || 0),
  }
}

/**
 * Write a text field through its editor, when it has one.
 *
 * The exam surface covers blanks and essays with UEditor: the visible editing area lives in an
 * iframe of its own and the `textarea` is a hidden mirror that only syncs when the editor says so.
 * Typing at the textarea therefore goes nowhere; the editor has to be asked to set its content.
 */
export function pageSetField(payload) {
  const el = document.querySelector(payload.selector)
  if (!el) return { ok: false, reason: 'not-found' }
  const value = String(payload.value == null ? '' : payload.value)
  const name = el.getAttribute('name') || ''
  const UE = typeof window.UE === 'object' && window.UE ? window.UE : null
  if (UE && name) {
    let editor = null
    try { editor = typeof UE.getEditor === 'function' ? UE.getEditor(name) : null } catch { editor = null }
    if (!editor && UE.instants) editor = UE.instants[name] || null
    if (editor && typeof editor.setContent === 'function') {
      const escape = (text) => text
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;')
      // HTML collapses leading spaces, which is exactly where code indentation lives. Turn the indent
      // into non-breaking spaces so the editor (and whatever it saves) keeps the shape of the code.
      const paragraphs = value.split(/\r?\n/).map((line) => {
        const indentMatch = line.match(/^[ \t]+/)
        const indent = indentMatch ? indentMatch[0] : ''
        const rest = indent ? line.slice(indent.length) : line
        const nbsp = indent.replace(/\t/g, '    ').replace(/ /g, '&nbsp;')
        if (!rest) return '<p>' + (nbsp || '<br/>') + '</p>'
        return '<p>' + nbsp + escape(rest) + '</p>'
      })
      editor.setContent(paragraphs.join(''))
      if (typeof editor.sync === 'function') editor.sync()
      el.dispatchEvent(new Event('input', { bubbles: true }))
      el.dispatchEvent(new Event('change', { bubbles: true }))
      return { ok: true, via: 'ueditor' }
    }
  }
  return { ok: false, reason: 'no-editor' }
}

/** Focus a tagged text field and select what is already in it. */
export function pageFocus(payload) {
  const el = document.querySelector(payload.selector)
  if (!el) return { ok: false, reason: 'not-found' }
  el.scrollIntoView({ block: 'center', behavior: 'instant' })
  if (el.focus) el.focus()
  if (typeof el.select === 'function') {
    try { el.select() } catch { /* contenteditable has no select */ }
  }
  if (el.isContentEditable) {
    const range = document.createRange()
    range.selectNodeContents(el)
    const sel = window.getSelection()
    if (sel) { sel.removeAllRanges(); sel.addRange(range) }
  }
  return { ok: true, editable: el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable === true }
}

/**
 * Render obfuscated glyphs, export a sprite, and fingerprint each shape exactly.
 *
 * The fingerprint is a 16x16 grid of 4-level luminance, written as 256 hex nibbles. A 64-bit
 * dHash was tried first and collided on Latin letters — `Java` decoded as `dovo` — because an 8x8
 * gradient signature cannot separate `J` from `d`. The cache key has to be lossless-ish, so most
 * of the grid is kept; the model only ever sees the short id `g01`, never the signature.
 */
export function pageGlyphs(payload) {
  const chars = Array.from(new Set(payload.chars || []))
  const family = payload.family || 'font-cxsecret'
  const cell = 72
  const grid = 16
  const cols = Math.max(1, Math.min(8, Math.ceil(Math.sqrt(chars.length)) || 1))
  const rows = Math.max(1, Math.ceil(chars.length / cols))

  const work = document.createElement('canvas')
  work.width = cell
  work.height = cell
  const wctx = work.getContext('2d', { willReadFrequently: true })

  const sprite = document.createElement('canvas')
  sprite.width = cols * cell
  sprite.height = rows * cell
  const sctx = sprite.getContext('2d')
  sctx.fillStyle = '#000000'
  sctx.fillRect(0, 0, sprite.width, sprite.height)

  const cells = []
  const blank = []
  chars.forEach((ch, index) => {
    const col = index % cols
    const row = Math.floor(index / cols)
    wctx.fillStyle = '#000000'
    wctx.fillRect(0, 0, cell, cell)
    wctx.fillStyle = '#ffffff'
    wctx.textAlign = 'center'
    wctx.textBaseline = 'middle'
    wctx.font = Math.floor(cell * 0.78) + 'px "' + family + '", sans-serif'
    wctx.fillText(ch, cell / 2, cell / 2 + cell * 0.04)

    const data = wctx.getImageData(0, 0, cell, cell).data
    const sums = new Array(grid * grid).fill(0)
    const counts = new Array(grid * grid).fill(0)
    let ink = 0
    for (let y = 0; y < cell; y += 1) {
      for (let x = 0; x < cell; x += 1) {
        // The canvas is opaque black, so alpha is useless as a coverage signal: read luminance.
        const offset = (y * cell + x) * 4
        const luma = (data[offset] * 299 + data[offset + 1] * 587 + data[offset + 2] * 114) / 1000
        if (luma > 24) ink += 1
        const gx = Math.floor((x * grid) / cell)
        const gy = Math.floor((y * grid) / cell)
        const slot = gy * grid + gx
        sums[slot] += luma
        counts[slot] += 1
      }
    }

    const drawSprite = () => {
      sctx.drawImage(work, col * cell, row * cell)
      sctx.strokeStyle = 'rgba(255,255,255,0.18)'
      sctx.strokeRect(col * cell + 0.5, row * cell + 0.5, cell - 1, cell - 1)
    }

    if (ink === 0) {
      // The page declares the family but the face never rendered: every glyph is a blank frame.
      blank.push(ch)
      sctx.strokeStyle = 'rgba(64,64,64,0.6)'
      sctx.strokeRect(col * cell + 0.5, row * cell + 0.5, cell - 1, cell - 1)
      return
    }

    const avg = sums.map((sum, i) => (counts[i] ? sum / counts[i] : 0))
    let peak = 0
    for (const value of avg) if (value > peak) peak = value
    let sig = ''
    for (const value of avg) sig += Math.min(3, Math.floor((value / peak) * 4)).toString(16)

    cells.push({ h: 'g' + String(index).padStart(3, '0'), c: ch, sig, ink })
    drawSprite()
  })

  if (blank.length === chars.length && chars.length > 0) {
    return { ok: false, reason: 'font-not-rendered', family, blank: blank.length }
  }

  return {
    ok: true,
    family,
    cell,
    grid,
    cols,
    rows,
    cells,
    blank: blank.length,
    sprite: sprite.toDataURL('image/png'),
  }
}

/** Grab the raw text of every obfuscated element so the host can decide what to decode. */
export function pageEncryptedText(payload) {
  const family = payload.family || 'font-cxsecret'
  const chars = new Set()
  let count = 0
  for (const el of Array.from(document.querySelectorAll('.font-cxsecret'))) {
    const computed = (window.getComputedStyle(el).fontFamily || '').toLowerCase()
    if (computed.indexOf(family) < 0) continue
    count += 1
    for (const ch of String(el.textContent || '')) {
      if (ch.trim() === '') continue
      if (/[0-9A-Za-z\u4e00-\u9fff]/.test(ch)) chars.add(ch)
    }
  }
  return { ok: true, count, chars: Array.from(chars) }
}

/**
 * Whether a submit or save control exists on the page at all.
 *
 * Two independent hazards this has to survive:
 *  - The toolbar sits in the top window while the paper lives in an iframe, so every frame is asked
 *    and the caller merges the answers. Reading only the first frame reported "absent" on a page
 *    that had the button right there.
 *  - Chaoxing localises its toolbar. A fresh Chrome profile gets served English, so matching only
 *    `提交` reported "absent" while a blue `Submit` button sat in the header. Both label sets count.
 *
 * A report must never understate a control that can end the attempt.
 */
export function pageSubmitHint() {
  const text = (el) => (el.textContent || '').replace(/\s+/g, ' ').trim()
  const label = (el) => text(el) || el.getAttribute('value') || ''
  const controls = Array.from(document.querySelectorAll('button, a, input[type="button"], input[type="submit"], span'))
  const match = (pattern) => controls.some((el) => pattern.test(label(el)))
  const submit = match(/^(提\s*交|交\s*卷|submit)$/i)
  const save = match(/^(暂\s*时\s*保\s*存|保\s*存|save)$/i)
  const parts = [submit ? 'present (left untouched)' : 'absent']
  if (save) parts.push('save button present (untouched)')
  return { hint: parts.join('; ') }
}

export const PAGE_FUNCTIONS = {
  extract: pageExtract,
  planFill: pagePlanFill,
  verify: pageVerify,
  rect: pageRect,
  focus: pageFocus,
  setField: pageSetField,
  docToken: pageDocToken,
  zhsQuestions: pageZhsQuestions,
  zhsLocate: pageZhsLocate,
  zhsState: pageZhsState,
  glyphs: pageGlyphs,
  encryptedText: pageEncryptedText,
  submitHint: pageSubmitHint,
}
