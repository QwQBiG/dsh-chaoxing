/**
 * 面向模型和用户的文字：输入工具的结果对象，输出一段纯文本。
 *
 * 这些函数从 index.js 里搬出来，只为一件事——它们才是用户真正看到的东西，而之前它们埋在注册
 * 闭包里，只能靠伪造 ctx 才能测。现在它们是纯函数，`test/report.test.mjs` 直接断言字符串。
 *
 * 约定：不读全局状态、不发请求、不改入参；同一份输入必须永远输出同一段文字。
 */

const TYPE_LABELS = { 0: '单选', 1: '多选', 2: '填空', 3: '判断', 4: '简答', 5: '名词解释', 6: '论述', 7: '计算' }
const DECODE_LABELS = { plain: '明文', decoded: '已解码', pending: '加密未解码' }

/** `quiz_status` */
export function statusReport(value) {
  if (value.browser !== 'running') {
    const target = value.channel ? `${value.channel}${value.exe ? ` → ${value.exe}` : ''}` : 'auto'
    return `浏览器没在跑（${target}）。quiz_read 或 quiz_open 会在 ${value.port} 端口把它拉起来。`
  }
  const mismatch = value.channel && value.channel !== 'auto' && value.family && value.channel !== value.family
  const lines = [`${value.family ?? '浏览器'} · 端口 ${value.port}${value.version ? ` · ${value.version}` : ''}${mismatch ? ` — 设置里要的是 ${value.channel}，但这个端口被 ${value.family} 占着` : ''}`]
  lines.push(value.url ? `当前页面：${value.url}` : '当前页面：（没挂页面）')
  if (value.login && value.login !== 'content') lines.push(`登录：${value.login} — 在浏览器窗口里登录`)
  if (value.pages?.length > 1) {
    lines.push('打开的页面：')
    for (const page of value.pages.slice(0, 8)) {
      const label = typeof page === 'string' ? page : (page.title || page.url || '(空页)')
      lines.push(`  ${page.attached ? '*' : ' '} ${label}`)
    }
    if (value.pages.length > 8) lines.push(`  … 还有 ${value.pages.length - 8} 个`)
    lines.push('  （* 是现在正在驱动的那一个）')
  }
  if (value.lastRead) lines.push(`上次读取：${value.lastRead.questionCount} 题，${value.lastRead.at}`)
  return lines.join('\n')
}

/** `quiz_open` */
export function openReport(value) {
  return value.login === 'content'
    ? `${value.url}\n已登录，可以读题了`
    : `${value.url}\n没登录——在浏览器窗口里扫码登录，然后调 quiz_read`
}

/** `quiz_read` */
export function readReport(value) {
  if (value.questionCount === 0) {
    const where = value.url && !/^about:blank/.test(value.url) ? value.url : '（当前是空白页）'
    // Trust the URL as well as the reported login state: the banner can be misread while the page is
    // still bouncing through the referral chain.
    const loginWall = value.login === 'login-page' || /passport2\.chaoxing\.com/i.test(value.url ?? '')
    if (loginWall) {
      return `这个浏览器还没登录学习通。到屏幕上那个浏览器窗口里扫码登录一次，然后直接再读一次就行。\n当前页：${where}`
    }
    if (!value.url || /^about:blank/.test(value.url)) {
      return '浏览器开着，但里面没有作业页。用 quiz_open 打开作业地址：quiz_open { url: "<作业页地址>" }。第一次打开需要先在窗口里登录。'
    }
    return `${where} 上没有读到题目。可能不是作业页，也可能还没登录——先 quiz_status 看一眼登录状态。`
  }

  const decodeLabel = DECODE_LABELS[value.textDecode] ?? value.textDecode
  const mixed = {}
  for (const q of value.questions) mixed[q.type] = (mixed[q.type] ?? 0) + 1
  const mix = Object.entries(mixed).map(([code, count]) => `${TYPE_LABELS[code] ?? `type${code}`} ${count}`).join(' / ')
  const lines = [`${value.questionCount} 题${mix ? `（${mix}）` : ''} · 文字：${decodeLabel}`]

  if (value.page?.review === true) {
    lines.push('注意：这是已批改的回顾页，不是可答页——填上去也不记分。先确认是不是打开了旧作业。')
  }
  if (value.page?.surface === 'zhihuishu') {
    lines.push('智慧树（知到）：一次只显示一题，题干是从 closed shadow root 里穿透读出来的；选项每次刷新都会重新打乱，所以按字母作答只能在同一份页面里有效。平台在你点「下一题」时保存当前题，插件会逐题翻页作答，最后停在「提交作业」前面。')
  }
  if (value.page?.exam === true) {
    lines.push('考试页：选项顺序是按人打乱的，答案按选项的 data 键走（插件已经这么解析，报告里字母即答案键）；填空和简答走富文本编辑器，换行与缩进会保留；交卷按钮不会被碰。')
  }
  if (value.glyphs && value.glyphs.unknown > 0) {
    lines.push(`还有 ${value.glyphs.unknown} 个加密字形没认：图片在 ${value.glyphs.png || '（没写出来）'}，看完用 quiz_glyphs 认字，再读一次。`)
  }
  // Formulas live in images (or MathJax), so the extracted text can be missing the whole point of the
  // question. Surface them instead of letting the model answer a stem it cannot see.
  const withImages = value.questions.filter((q) => (q.images ?? []).length > 0)
  if (withImages.length > 0) {
    const missing = withImages.reduce((sum, q) => sum + (q.imagesMissing ?? 0), 0)
    lines.push(`有 ${withImages.length} 题的题干含图片/公式，纯文字会缺内容——图已经存到本地，按路径看；看不清就列为“需要人工确认”，不要猜。`)
    if (missing > 0) lines.push(`其中 ${missing} 张没下载下来，只有原始 URL。`)
  }
  // Big questions (essay/programming/physics) are not a typing job: put the text in the reply.
  const big = value.questions.filter((q) => Number(q.type) >= 4)
  if (big.length > 0) {
    const list = big.slice(0, 8).map((q) => `#${q.number}(${q.qid})`).join('、')
    lines.push(`其中 ${big.length} 题是简答/大题（type ≥ 4）：${list}。这类不要把答案打进页面——正文放在对话里；手写页用 handwrite-page（把正文拿到 ChatGPT / Gemini / Claude 里跑，本机没有生图能力，这里不安装也不执行）。其余题用 allowBlank: true + readback 填。`)
  }

  const cached = value.questions.filter((q) => q.cached?.answer).length
  if (cached > 0) {
    lines.push(`有 ${cached} 题命中了裁决缓存——那是之前定过的答案，不是这次推理的结论。要重新判断就把设置里的「复用裁决缓存」关掉。`)
  }
  for (const q of value.questions.slice(0, 40)) {
    const judge = q.current?.judge ?? ''
    const chosen = q.current?.selected ?? ''
    lines.push(`${q.number}. (${q.qid}) [${q.type}] ${q.title}${q.cached?.answer ? `   ← 缓存：${q.cached.answer}` : ''}`)
    // One line per question's options: same information, about half the tokens of one line each.
    if ((q.options ?? []).length > 0) {
      const opts = q.options.map((o) => {
        const picked = q.type === 3 ? String(o.value) === judge && judge !== '' : chosen.includes(o.letter)
        return `${o.letter}${picked ? '✓' : ''} ${String(o.text ?? '').slice(0, 60)}`
      })
      lines.push(`   ${opts.join(' | ')}`)
    }
    if (q.blanks?.count > 0) {
      // `current.raw` is plain text now, but an essay is still long: show enough to recognise it.
      const text = String(q.current?.raw ?? '')
      const shown = text.length > 80 ? `${text.slice(0, 80)}…` : text
      if (Number(q.type) >= 4) {
        lines.push(`   已作答 ${text.length} 字${text ? `：${shown}` : '（还空着）'}`)
      } else {
        lines.push(`   填空 ${q.blanks.count} 处${text ? `，当前 "${shown}"` : '，未填'}`)
      }
    }
    if ((q.images ?? []).length > 0) {
      lines.push(`   [图 ${q.images.length}] ${q.images.slice(0, 3).join(' ')}`)
    }  }
  if (value.questions.length > 40) lines.push(`… ${value.questions.length - 40} more in the structured result`)
  return lines.join('\n')
}

/** `quiz_glyphs` */
export function glyphsReport(value) {
  return [
    `认了 ${value.added} 个字（共缓存 ${value.total} 个）。`,
    value.conflicts > 0 ? `${value.conflicts} 个形状和已缓存的不一致，保留最早的读法。` : '',
    value.unresolved > 0 ? `${value.unresolved} 个编号不在上次读取的结果里。` : '',
    '再调一次 quiz_read 就能看到解出来的文字。',
  ].filter(Boolean).join('\n')
}

/** `quiz_fill` */
export function fillReport(value) {
  const dry = value.verdict === 'dry-run'
  const counts = (dry ? value.planned : value.applied) ?? value.applied ?? { clicks: 0, texts: 0, skipped: 0 }
  const suffix = dry ? '（只算计划，页面没动）' : ''
  const lines = [`已点 ${counts.clicks} 处、填 ${counts.texts} 处、已有答案跳过 ${counts.skipped} 处${suffix}`]

  const blocking = (value.issues ?? []).filter((i) => i.severity === 'blocker')
  // A partial pass deliberately leaves the other questions alone; nagging about them is noise.
  const warning = (value.issues ?? []).filter((i) => i.severity !== 'blocker'
    && !(value.partial === true && i.code === 'MISSING_ANSWER'))
  if (blocking.length > 0) lines.push(`被拦下：${blocking.slice(0, 8).map((i) => `${i.qid ?? '-'} ${i.code}`).join('；')}`)
  if (warning.length > 0) lines.push(`需要你确认：${warning.slice(0, 8).map((i) => `${i.qid ?? '-'} ${i.code}`).join('；')}`)
  if (value.partial === true && !dry) lines.push('这是局部补填：只动了上面这个范围的题，其他题保持原样。')

  const left = value.unanswered ?? []
  if (left.length > 0) {
    const bigLeft = left.filter((q) => Number(q.type) >= 4)
    const list = left.slice(0, 10).map((q) => `#${q.number ?? q.qid}`).join('、')
    lines.push(bigLeft.length > 0
      ? `没填的 ${left.length} 题：${list}。其中 ${bigLeft.length} 题是简答/大题——正文放进对话里，手写页用 handwrite-page（外部 AI 工具，本机不跑），别往页面里打字。`
      : `没填的 ${left.length} 题：${list}。`)
  }

  const low = (value.issues ?? []).filter((i) => i.code === 'LOW_CONFIDENCE')
  if (low.length > 0) {
    lines.push(`复核（可选，不影响本次填写）：拿不准的是 ${low.slice(0, 8).map((i) => i.qid).join('、')}。想更稳就自己查一下依据（搜索、编译器、文档都行），再只对这几题调一次 quiz_fill —— 记得带 allowBlank: true、check 用 readback，其他题不会被重复点。`)
    lines.push('口径提醒：判分口径以同一份卷子的其他题为基准。如果相邻题都按教材口径答（技术上不严谨但教材就这么写），这几题也按同一口径，不要一道题用教材口径、另一道用技术口径。你认定考试要哪个答案，就填哪个，别填一个再在报告里建议另一个。')
  }
  // A refusal never verified anything, so `verify` is absent rather than empty.
  if (value.verify?.checked > 0) lines.push(value.verify.ok ? `回读：${value.verify.checked} 题全部确认` : `回读：${value.verify.issues.length} 处不一致`)
  if (value.verdictsSaved > 0) lines.push(`已记住 ${value.verdictsSaved} 条裁决，下次遇到同题干直接复用。`)
  if (value.submitButton) lines.push(`提交按钮：${value.submitButton === 'absent' ? '页面上没有' : '还在，没动它'}`)
  return lines.join('\n')
}

/** `quiz_check` */
export function checkReport(value) {
  const lines = [`${value.checked} 题里 ${value.filled} 题有答案，${value.empty} 题空着`]
  for (const q of value.questions.filter((x) => !x.filled).slice(0, 20)) lines.push(`空着：#${q.number} ${q.title}`)
  return lines.join('\n')
}

// ---------------------------------------------------------------- `/chaoxing` 命令（给人看的）

/** `/quiz status` */
export function commandStatusReport(status) {
  if (status.browser !== 'running') {
    return `浏览器未启动（端口 ${status.port}）。调用 quiz_read 或 quiz_open 会启动它。\n可用：/quiz open <url>`
  }
  const lines = [`端口 ${status.port}${status.version ? ` · ${status.version}` : ''}`, `当前页：${status.url || '(未连接)'}`]
  if (status.login && status.login !== 'content') lines.push(`登录态：${status.login} —— 请在浏览器窗口里扫码登录`)
  if (status.pages?.length > 1) {
    lines.push(`打开的页面（${status.pages.length}）：`)
    for (const page of status.pages.slice(0, 6)) {
      const label = typeof page === 'string' ? page : (page.title || page.url || '(空页)')
      lines.push(`  ${page.attached ? '*' : ' '} ${label}`)
    }
  }
  if (status.lastRead) lines.push(`上次读取：${status.lastRead.questionCount} 题 @ ${status.lastRead.at}`)
  lines.push('', '可用：/quiz read · /quiz check · /quiz open <url> · /quiz stop')
  return lines.join('\n')
}

/** `/quiz read` */
export function commandReadReport(read) {
  if (read.questions.length === 0) return `没读到题：${read.url}`
  const lines = [`${read.questions.length} 题 · ${read.url} · 文本 ${read.textDecode}`]
  if (read.textDecode === 'pending' && read.glyphs?.png) lines.push(`字体未解码，字形图：${read.glyphs.png}`)
  const counts = {}
  for (const q of read.questions) {
    const key = q.typeLabel || q.type
    counts[key] = (counts[key] ?? 0) + 1
  }
  lines.push(Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(' · '))
  lines.push('', '要我答题就说一声：我先读题、给答案、点选项，最后停在你按提交之前。')
  return lines.join('\n')
}

/** `/quiz open` */
export function commandOpenReport(url, login) {
  return `${url}\n${login === 'content' ? '已登录，可以 /quiz read' : '未登录 —— 请在浏览器窗口里扫码，然后 /quiz read'}`
}
