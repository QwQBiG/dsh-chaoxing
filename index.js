/**
 * DSH host plugin for Chaoxing (Xuexitong).
 *
 * Six tools, no submit path anywhere. The plugin reads the whole page, hands the questions to the
 * model, applies the answers as real clicks and keystrokes, and then proves what landed. The
 * platform's submit button is only ever *reported*, never pressed.
 *
 * This file is the registration surface only: schemas, wiring, and the `/chaoxing` command. The text
 * a model or a person actually reads lives in `lib/report.mjs`, so it can be tested without a harness.
 */

import { resolveHost } from './lib/host.mjs'
import {
  checkReport,
  commandOpenReport,
  commandReadReport,
  commandStatusReport,
  fillReport,
  glyphsReport,
  openReport,
  readReport,
  statusReport,
} from './lib/report.mjs'
import { ChaoxingSession } from './lib/session.mjs'

export const name = 'chaoxing'
export const inject = ['tools']

const z = resolveHost('@deepseek-ai/schemastery')?.default ?? resolveHost('@deepseek-ai/schemastery') ?? null

/**
 * Declared only when the Harness's own schemastery resolves. Without a schema the plugin still
 * loads and falls back to defaults; a missing form is better than a bundle that refuses to start.
 */
export const Config = z ? z.object({
  edgePort: z.number().min(1024).max(65535).default(9411).description('调试端口。插件自己起的浏览器用它，可以改成空闲端口。'),
  browser: z.union([z.const('auto'), z.const('edge'), z.const('chrome')]).default('auto').description('用哪个浏览器：auto 先找 Edge 再找 Chrome，edge / chrome 只认那一个。Chrome 用独立的配置目录，登录态和 Edge 分开。'),
  browserExe: z.string().default('').description('浏览器可执行文件路径，显式指定时优先于 browser。留空按 browser 自动查找。'),
  edgeExe: z.string().default('').description('旧字段，等价于 browserExe，保留兼容。'),
  userDataDir: z.string().default('').description('浏览器配置目录。留空时 Edge 用 ~/.dsh/chaoxing/browser，Chrome 用 ~/.dsh/chaoxing/browser-chrome，登录态存在这里。'),
  headless: z.boolean().default(false).description('无头模式。首次登录必须关闭，否则看不到窗口。'),
  attachTimeoutMs: z.number().min(1000).max(120000).default(15000).description('连接浏览器 DevTools 的等待上限，毫秒。超时会报错而不是一直卡住；机器慢或浏览器刚启动可以调大。'),
  decodeGlyphs: z.boolean().default(true).description('读取时自动解析字体加密的乱码文字，并导出字形图片。关掉只适合快速看页面结构。'),
  downloadImages: z.boolean().default(true).description('把题干里的图片/公式下载到本地，返回本地路径。关掉只给原始 URL（需要有网络和登录态的模型自己取）。'),
  useVerdictCache: z.boolean().default(true).description('复用之前决定过的答案：同一道题干再遇到时标出缓存值，省一轮推理。关掉就每次重新判断。'),
  readWaitMs: z.number().min(0).max(30000).default(6000).description('读题时等页面把题目渲染出来的上限，毫秒。有些作业页导航完成后才异步填试卷，太早读会读到 0 题。'),
  dataDir: z.string().default('').description('数据目录，存字形缓存和字形图片。留空用 ~/.dsh/chaoxing。'),
  checkMode: z.union([z.const('none'), z.const('readback'), z.const('strict')]).default('readback').description('填完之后的校验强度：不回读 / 逐题回读比对 / 回读并要求每题都有答案。'),
  minConfidence: z.number().min(0).max(1).default(0.75).description('低于这个置信度的题只报警告，不拦截。'),
  allowBlank: z.boolean().default(false).description('允许在有题没答案的情况下仍然填写。默认不允。'),
  clickDelayMs: z.number().min(0).max(2000).default(60).description('两次点击之间的间隔，毫秒。页面卡的时候调大。'),
  settleMs: z.number().min(0).max(5000).default(350).description('填完到回读之间的等待，毫秒。'),
  maxQuestions: z.number().min(1).max(500).default(200).description('单页题目上限，超过就拒绝，防跑飞。'),
}) : undefined

export const DEFAULTS = {
  edgePort: 9411,
  browser: 'auto',
  browserExe: '',
  edgeExe: '',
  userDataDir: '',
  headless: false,
  attachTimeoutMs: 15000,
  decodeGlyphs: true,
  downloadImages: true,
  useVerdictCache: true,
  readWaitMs: 6000,
  dataDir: '',
  checkMode: 'readback',
  minConfidence: 0.75,
  allowBlank: false,
  clickDelayMs: 60,
  settleMs: 350,
  maxQuestions: 200,
}

const ANSWER_ITEM = {
  type: 'object',
  additionalProperties: false,
  properties: {
    qid: { type: 'string', description: '题目 id，照抄 quiz_read 返回的原值，不要自己编。' },
    answer: {
      type: 'string',
      description: '单选给一个字母如 "B"；多选给字母如 "C,A"（顺序随意）；判断给 true 或 false；填空多空用 "|" 分开；简答给正文。',
    },
    confidence: { type: 'number', description: '0 到 1。低于阈值的题会被单独列出来提醒，不会悄悄丢掉。' },
    reason: { type: 'string', description: '一句话说明为什么这么答，或者你在犹豫什么。' },
  },
  required: ['qid', 'answer'],
}

const ISSUE = {
  type: 'object',
  additionalProperties: true,
  properties: {
    code: { type: 'string' },
    severity: { type: 'string' },
    detail: { type: 'string' },
    qid: { type: 'string' },
  },
}

/** Tool descriptor. `render` turns the structured result into the one text block the model reads. */
function tool(name, description, parameters, outputSchema, report, execute) {
  return {
    name,
    description,
    parameters,
    output: {
      schema: outputSchema,
      render: (_args, value) => [{ type: 'text', text: report(value) }],
    },
    execute,
  }
}

/** Tool results must survive a JSON round-trip: the host rejects values it cannot represent. */
const jsonSafe = (value) => JSON.parse(JSON.stringify(value ?? null))

export function apply(ctx, rawConfig = {}) {
  const config = { ...DEFAULTS, ...(rawConfig ?? {}) }
  const session = new ChaoxingSession(config)

  // A read older than this is treated as absent: a fill must plan against the page as it is now, not
  // against what a previous chat saw half an hour ago.
  const READ_MAX_AGE_MS = 10 * 60 * 1000
  async function ensureRead() {
    const at = Date.parse(session.lastRead?.at ?? '')
    const stale = !Number.isFinite(at) || Date.now() - at > READ_MAX_AGE_MS
    if (!session.lastRead || stale) await session.read({ includeGlyphs: config.decodeGlyphs !== false })
  }

  ctx.effect(() => () => session.close(), 'chaoxing: close browser session')

  ctx.tools.register(tool(
    'quiz_status',
    '看浏览器在不在、当前在哪个页面、有没有登录、这次会话读过几题。排查问题时用；正常答题不需要先调它。',
    { type: 'object', additionalProperties: false, properties: {} },
    {
      type: 'object',
      additionalProperties: true,
      properties: {
        browser: { type: 'string' },
        port: { type: 'integer', description: '调试端口。' },
        channel: { type: 'string', description: '设置里要的浏览器：auto / edge / chrome。' },
        family: { type: 'string', description: '实际占着这个端口的浏览器：edge / chrome / other。' },
        version: { type: 'string' },
        exe: { type: 'string', description: '解析出来的浏览器可执行文件；没找到时是空字符串。' },
        url: { type: 'string', description: '没挂页面时是空字符串。' },
        login: { type: 'string' },
        attached: { type: 'boolean' },
        lastRead: {
          type: 'object',
          additionalProperties: true,
          description: '上一次读取的时间和题目数；没读过时是 null。',
          properties: {
            at: { type: 'string' },
            url: { type: 'string' },
            questionCount: { type: 'integer' },
          },
        },
        pages: {
          type: 'array',
          description: '打开的页面；attached 为 true 的那个就是当前正在驱动的。',
          items: {
            type: 'object',
            additionalProperties: true,
            properties: {
              url: { type: 'string' },
              title: { type: 'string' },
              attached: { type: 'boolean' },
            },
          },
        },
      },
    },
    statusReport,
    async () => {
      const value = await session.status()
      return { ...value, url: value.url ?? '' }
    },
  ))

  ctx.tools.register(tool(
    'quiz_open',
    '打开网课答题页（学习通 / 智慧树）。第一次用、要人工扫码登录时用它；之后再读题登录态会自己留着。不带 url 就只报告当前页面。',
    {
      type: 'object',
      additionalProperties: false,
      properties: {
        url: { type: 'string', description: '要打开的页面地址。省略就只报告当前页面。' },
      },
    },
    {
      type: 'object',
      additionalProperties: true,
      properties: {
        url: { type: 'string' },
        login: { type: 'string' },
      },
    },
    openReport,
    async (args) => {
      const page = await session.page({ url: args.url })
      return { url: await page.url(), login: await page.loginState() }
    },
  ))

  ctx.tools.register(tool(
    'quiz_read',
    '一次读完页面上所有题目：题干、选项、当前已选、填空处数、题目 id。读到加密字体时会返回一张字形图片，先用 quiz_glyphs 认字再读一次。第一次调用会把浏览器拉起来，所以通常直接用它就行，不用先 status 或 open。',
    {
      type: 'object',
      additionalProperties: false,
      properties: {
        url: { type: 'string', description: '先打开这个地址，省略就用当前页面。' },
        includeGlyphs: { type: 'boolean', description: '是否解析加密字体。默认跟插件设置 decodeGlyphs 走。' },
      },
    },
    {
      type: 'object',
      additionalProperties: true,
      properties: {
        url: { type: 'string' },
        login: { type: 'string', description: 'content 表示已登录；login-page 表示停在登录页，需要在浏览器窗口里登录。' },
        questionCount: { type: 'integer' },
        textDecode: { type: 'string' },
        page: {
          type: 'object',
          additionalProperties: true,
          description: '页面级判断：review 是已批改的回顾页，exam 是考试页（选项按人打乱）。',
          properties: {
            review: { type: 'boolean' },
            exam: { type: 'boolean' },
            hasSubmit: { type: 'boolean' },
            questionCount: { type: 'integer' },
          },
        },
        questions: { type: 'array', items: { type: 'object', additionalProperties: true } },
        glyphs: { type: 'object', additionalProperties: true, description: '一直有值；页面是明文时 unknown 为 0。' },
      },
    },
    readReport,
    async (args) => {
      const read = await session.read({ url: args.url, includeGlyphs: args.includeGlyphs ?? config.decodeGlyphs !== false })
      return jsonSafe({
        url: read.url,
        login: read.login ?? '',
        at: read.at,
        questionCount: read.questions.length,
        textDecode: read.textDecode,
        font: read.font,
        page: read.page,
        frames: read.frames,
        glyphs: read.glyphs ?? { png: '', cells: [], unknown: 0, status: 'plain' },
        questions: read.questions.map((q) => ({
          qid: q.qid,
          number: q.number,
          type: q.type,
          typeLabel: q.typeLabel,
          title: q.title,
          images: q.images,
          imageUrls: q.imageUrls ?? [],
          needsVision: q.needsVision === true,
          imagesMissing: q.imagesMissing ?? 0,
          cached: q.cached ?? null,
          options: q.options.map((o) => ({ letter: o.letter, text: o.text, value: o.value })),
          current: q.current,
          blanks: q.blanks,
          reviewed: q.reviewed,
          titleKey: q.titleKey,
        })),
      })
    },
  ))

  ctx.tools.register(tool(
    'quiz_glyphs',
    '把字形图片里的形状认成真正的字：每个 g001 这样的编号给一个字符。认过的形状会缓存，同一门课只需认一次。',
    {
      type: 'object',
      additionalProperties: false,
      properties: {
        pairs: {
          type: 'array',
          description: '每个字形一条，按你在图片里读到的顺序给。',
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              h: { type: 'string', description: 'quiz_read 返回的形状编号，例如 "g007"。' },
              ch: { type: 'string', description: '这个形状实际渲染成的字。认不出来就写 "?"。' },
            },
            required: ['h', 'ch'],
          },
        },
      },
      required: ['pairs'],
    },
    {
      type: 'object',
      additionalProperties: true,
      properties: {
        added: { type: 'integer' },
        conflicts: { type: 'integer' },
        unresolved: { type: 'integer' },
        total: { type: 'integer' },
      },
    },
    glyphsReport,
    async (args) => {
      const usable = (args.pairs ?? []).filter((p) => p && p.ch && p.ch !== '?')
      return session.learnGlyphs(usable)
    },
  ))

  ctx.tools.register(tool(
    'quiz_fill',
    '按题目 id 逐题点选项、填文字，然后回读确认。不点提交，也不点暂时保存。答案格式不对、或者 id 不在页面上，整批拒绝，不会只填一半。',
    {
      type: 'object',
      additionalProperties: false,
      properties: {
        answers: { type: 'array', items: ANSWER_ITEM, description: '每题一条。没把握的题可以不给，留空。' },
        check: {
          type: 'string',
          enum: ['none', 'readback', 'strict'],
          description: '填完怎么校验：none 只填 / readback 回读比对（默认）/ strict 回读且每题都必须有答案。',
        },
        allowBlank: { type: 'boolean', description: '有题没答案时也照样填。默认不允。' },
        minConfidence: { type: 'number', description: '低于这个置信度的题只提醒，不拦截。' },
        dryRun: { type: 'boolean', description: '只算点击计划，不动页面。' },
      },
      required: ['answers'],
    },
    {
      type: 'object',
      additionalProperties: true,
      properties: {
        verdict: { type: 'string' },
        partial: { type: 'boolean', description: '是不是局部补填：为真时其他题没有被碰过。' },
        planned: { type: 'object', additionalProperties: true, description: 'dryRun 时算出来的计划。' },
        applied: { type: 'object', additionalProperties: true },
        unanswered: {
          type: 'array',
          description: '这一轮没填的题（局部补填时就是留在页面上的那些）。',
          items: {
            type: 'object',
            additionalProperties: true,
            properties: {
              qid: { type: 'string' },
              number: { type: 'integer' },
              type: { type: 'integer' },
            },
          },
        },
        verdictsSaved: { type: 'integer', description: '写进裁决缓存的条数。' },
        issues: { type: 'array', items: ISSUE },
        verify: { type: 'object', additionalProperties: true, description: '一定会返回；没做校验时 checked 是 0。' },
      },
    },
    fillReport,
    async (args) => {
      // 自己的状态自己搞定：没读过、或者读得太久，就先读一次，别让用户为内部状态多跑一步。
      await ensureRead()
      const result = await session.fill({
        answers: args.answers,
        check: args.check,
        allowBlank: args.allowBlank,
        minConfidence: args.minConfidence,
        dryRun: args.dryRun,
      })
      return { ...result, verify: result.verify ?? { ok: true, checked: 0, issues: [], skipped: true } }
    },
  ))

  ctx.tools.register(tool(
    'quiz_check',
    '单独回读一遍：每题有没有答案、题干有没有变。填完之后、或者手动改过页面之后，用它核对。',
    { type: 'object', additionalProperties: false, properties: {} },
    {
      type: 'object',
      additionalProperties: true,
      properties: {
        ok: { type: 'boolean' },
        checked: { type: 'integer' },
        filled: { type: 'integer' },
        empty: { type: 'integer' },
        questions: { type: 'array', items: { type: 'object', additionalProperties: true } },
      },
    },
    checkReport,
    async () => {
      await ensureRead()
      return session.check({})
    },
  ))

  // Human-facing surface. Registered only where the profile provides a command adapter, so the
  // plugin stays usable in headless compositions too.
  if (typeof ctx.inject === 'function') ctx.inject(['commands'], (scoped) => {
    scoped.commands.register({
      name: 'chaoxing',
      description: '网课答题（学习通 / 智慧树）：看状态、读题、核对、打开页面（不会提交）',
      input: { hint: '[status|read|check|open <url>|stop]' },
      handler: async (invocation) => {
        const raw = String(invocation?.rawInput ?? '').trim()
        const [word, ...rest] = raw.split(/\s+/).filter(Boolean)
        const action = (word ?? 'status').toLowerCase()
        try {
          if (action === 'status') {
            return { kind: 'success', text: commandStatusReport(await session.status()) }
          }

          if (action === 'open') {
            const url = rest.join(' ')
            if (!url) return { kind: 'error', text: '用法：/quiz open <url>' }
            const page = await session.page({ url })
            return { kind: 'success', text: commandOpenReport(await page.url(), await page.loginState()) }
          }

          if (action === 'read') {
            const read = await session.read({})
            if (read.questions.length === 0) return { kind: 'error', text: `没读到题：${read.url}` }
            return { kind: 'success', text: commandReadReport(read) }
          }

          if (action === 'check') {
            const result = await session.check({})
            return { kind: 'success', text: checkReport(result) }
          }

          if (action === 'stop') {
            session.close()
            return { kind: 'success', text: '已断开调试连接。浏览器窗口还开着，登录态保留。' }
          }

          return { kind: 'error', text: `未知子命令：${action}\n可用：status|read|check|open <url>|stop` }
        } catch (error) {
          return { kind: 'error', text: `${error?.message ?? error}\n先 /quiz status 看看浏览器和页面状态。` }
        }
      },
    })
  })
}
