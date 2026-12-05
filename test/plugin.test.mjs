/**
 * Structural guarantee for the host plugin: the tool surface is complete and, more importantly,
 * there is no path from any tool to the platform's submit button.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { apply, inject, name, Config } from '../index.js'

function fakeContext() {
  const tools = []
  const disposers = []
  const commands = []
  const injected = []
  const scoped = { commands: { register: (definition) => commands.push(definition) } }
  const ctx = {
    effect(fn) {
      const dispose = fn()
      disposers.push(dispose)
      return dispose
    },
    tools: {
      register(tool) {
        tools.push(tool)
      },
    },
    inject(deps, callback) {
      injected.push({ deps, callback })
      // Cordis runs the callback once the service exists; do the same here synchronously.
      callback(scoped)
    },
  }
  return { ctx, tools, disposers, commands, injected }
}

function load() {
  const { ctx, tools } = fakeContext()
  apply(ctx, {})
  return tools
}

test('the plugin identifies itself and needs only the tool registry', () => {
  assert.equal(name, 'chaoxing')
  assert.deepEqual(inject, ['tools'])
})

test('all six tools register with a valid model-facing shape', () => {
  const tools = load()
  assert.deepEqual(
    tools.map((t) => t.name).sort(),
    ['chaoxing_check', 'chaoxing_fill', 'chaoxing_glyphs', 'chaoxing_open', 'chaoxing_read', 'chaoxing_status'],
  )
  for (const tool of tools) {
    assert.equal(typeof tool.description, 'string')
    assert.ok(tool.description.length > 40, `${tool.name} needs a real description`)
    assert.equal(tool.parameters.type, 'object', `${tool.name} parameters must be an object schema`)
    assert.equal(tool.parameters.additionalProperties, false, `${tool.name} must reject unknown arguments`)
    assert.equal(typeof tool.output.schema, 'object')
    assert.equal(typeof tool.output.render, 'function')
    assert.equal(typeof tool.execute, 'function')
  }
})

test('every object schema is sealed, which the harness requires to load the preset', () => {
  const tools = load()
  const walk = (node, path) => {
    if (!node || typeof node !== 'object') return
    if (Array.isArray(node)) {
      node.forEach((item, i) => walk(item, `${path}[${i}]`))
      return
    }
    if (node.type === 'object') {
      assert.notEqual(node.additionalProperties, undefined, `${path} has no additionalProperties`)
    }
    for (const [key, value] of Object.entries(node)) walk(value, `${path}.${key}`)
  }
  for (const tool of tools) {
    walk(tool.parameters, `${tool.name}.parameters`)
    walk(tool.output.schema, `${tool.name}.output.schema`)
  }
})

test('no tool can submit the paper', () => {
  const tools = load()
  for (const tool of tools) {
    assert.doesNotMatch(tool.name, /submit/i, `${tool.name} looks like a submit path`)
    const text = `${tool.name} ${tool.description} ${JSON.stringify(tool.parameters)}`
    assert.doesNotMatch(text, /submit_paper|clickSubmit|交卷|submitPaper/i)
  }
})

test('the filler advertises the promise the user asked for', () => {
  const fill = load().find((t) => t.name === 'chaoxing_fill')
  assert.match(fill.description, /不点提交/)
  assert.match(fill.description, /暂时保存/)
  assert.deepEqual(fill.parameters.properties.check.enum, ['none', 'readback', 'strict'])
  assert.equal(fill.parameters.properties.check.description.includes('默认'), true)
})

test('every tool description is written for the person reading it', () => {
  for (const tool of load()) {
    assert.match(tool.description, /[\u4e00-\u9fa5]/, `${tool.name} must have a Chinese description`)
    assert.ok(tool.description.length <= 140, `${tool.name} description is too long for a tool card`)
  }
})

test('the reader tells the model to decode glyphs before answering', () => {
  const read = load().find((t) => t.name === 'chaoxing_read')
  assert.match(read.description, /chaoxing_glyphs/)
})

test('the plugin closes its browser session when it unloads', () => {
  const { ctx, disposers } = fakeContext()
  apply(ctx, {})
  assert.equal(disposers.length, 1)
  assert.equal(typeof disposers[0], 'function')
  assert.doesNotThrow(() => disposers[0]())
})

test('a /chaoxing command is registered when the profile has a command adapter', () => {
  const { ctx, commands, injected } = fakeContext()
  apply(ctx, {})
  assert.deepEqual(injected.map((entry) => entry.deps).flat(), ['commands'])
  assert.equal(commands.length, 1)
  const command = commands[0]
  assert.equal(command.name, 'chaoxing')
  assert.match(command.description, /学习通/)
  assert.equal(typeof command.handler, 'function')
  assert.match(command.input.hint, /status/)
})

test('the command reports usage instead of throwing on an unknown subcommand', async () => {
  const { ctx, commands } = fakeContext()
  apply(ctx, {})
  const result = await commands[0].handler({ rawInput: 'nonsense' })
  assert.equal(result.kind, 'error')
  assert.match(result.text, /未知子命令/)
})

test('Config is a real schema when the Harness packages resolve, and absent otherwise', () => {
  // In a bare `node` process the Harness node_modules are not on the resolution path, so the
  // plugin must still load with defaults. Under Electron it resolves and Settings gets a form.
  if (Config === undefined) return
  assert.equal(typeof Config, 'function')
  const parsed = Config({ edgePort: 9500, checkMode: 'strict' })
  assert.equal(parsed.edgePort, 9500)
  assert.equal(parsed.checkMode, 'strict')
  assert.equal(parsed.minConfidence, 0.75, 'defaults fill in')
  assert.throws(() => Config({ edgePort: 'x' }))
  assert.throws(() => Config({ checkMode: 'nope' }))
})

// ---------------------------------------------------------------- what the model actually reads

/** The text a tool hands back to the model. This is the layer users see through the model's reply. */
function renderOf(name) {
  const tool = load().find((entry) => entry.name === name)
  assert.ok(tool, `${name} is not registered`)
  return (value) => tool.output.render({}, value)[0].text
}

const PAPER = {
  questionCount: 2,
  url: 'https://mooc1-api.chaoxing.com/mooc-ans/mooc2/work/dowork?x=1',
  login: 'content',
  textDecode: 'plain',
  page: {},
  glyphs: { unknown: 0 },
  questions: [
    { number: 1, qid: 'q1', type: 0, title: '定义接口的关键字', options: [{ letter: 'A', text: 'class' }, { letter: 'B', text: 'interface' }], current: { selected: '' } },
    { number: 2, qid: 'q2', type: 3, title: '接口可以有构造方法', options: [{ letter: 'A', text: '对', value: true }, { letter: 'B', text: '错', value: false }], current: { judge: '' } },
  ],
}

test('an empty read sends the user to the login window, not into a guessing game', () => {
  const render = renderOf('chaoxing_read')
  const wall = render({ questionCount: 0, url: 'https://passport2.chaoxing.com/login?refer=x', login: 'unknown', glyphs: {} })
  assert.match(wall, /扫码登录/)
  const blank = render({ questionCount: 0, url: 'about:blank', login: 'content', glyphs: {} })
  assert.match(blank, /chaoxing_open/)
})

test('the read summary names the paper mix and every option letter', () => {
  const text = renderOf('chaoxing_read')(PAPER)
  assert.match(text, /2 题（单选 1 \/ 判断 1）/)
  assert.match(text, /A class \| B interface/)
  assert.match(text, /q1/)
})

test('a graded review page is called out before anything is filled', () => {
  const text = renderOf('chaoxing_read')({ ...PAPER, page: { review: true } })
  assert.match(text, /已批改/)
})

test('a partial fill says it once instead of nagging about the other questions', () => {
  const text = renderOf('chaoxing_fill')({
    verdict: 'verified',
    partial: true,
    applied: { clicks: 1, texts: 0, skipped: 0 },
    issues: [
      { code: 'MISSING_ANSWER', severity: 'warn', qid: 'q2' },
      { code: 'MISSING_ANSWER', severity: 'warn', qid: 'q3' },
    ],
    verify: { ok: true, checked: 1, issues: [] },
    submitButton: 'present (left untouched)',
  })
  assert.match(text, /局部补填/)
  assert.doesNotMatch(text, /需要你确认/)
  assert.match(text, /还在，没动它/)
})

test('a low-confidence run carries the calibration reminder the last run needed', () => {
  const text = renderOf('chaoxing_fill')({
    verdict: 'verified',
    applied: { clicks: 25, texts: 0, skipped: 0 },
    issues: [{ code: 'LOW_CONFIDENCE', severity: 'warn', qid: 'q18' }],
    verify: { ok: true, checked: 25, issues: [] },
    submitButton: 'present (left untouched)',
  })
  assert.match(text, /复核/)
  assert.match(text, /口径提醒/)
  assert.match(text, /同一份卷子/)
})

test('a dropped submission target is reported as absent, never as pressed', () => {
  const text = renderOf('chaoxing_fill')({
    verdict: 'filled',
    applied: { clicks: 0, texts: 0, skipped: 0 },
    issues: [],
    verify: { ok: true, checked: 0, issues: [], skipped: true },
    submitButton: 'absent',
  })
  assert.match(text, /页面上没有/)
  assert.doesNotMatch(text, /回读：/)
})

test('status marks which of several open tabs is the one being driven', () => {
  const text = renderOf('chaoxing_status')({
    browser: 'running',
    port: 9411,
    version: 'Edg/158.0.4370.45',
    family: 'edge',
    url: 'https://mooc1-api.chaoxing.com/mooc-ans/mooc2/work/dowork?x=1',
    login: 'content',
    attached: true,
    pages: [
      { url: 'https://mooc1-api.chaoxing.com/mooc-ans/mooc2/work/dowork?x=1', title: '作业 - 学习通', attached: true },
      { url: 'https://mooc1-api.chaoxing.com/mycourse', title: '课程 - 学习通', attached: false },
      { url: 'https://passport2.chaoxing.com/login', title: '登录', attached: false },
    ],
  })
  assert.match(text, /\* 作业 - 学习通/)
  assert.match(text, / {2}课程 - 学习通/)
  assert.match(text, /正在驱动/)
})

test('status truncates a browser with a dozen tabs and says how many are hidden', () => {
  const pages = Array.from({ length: 11 }, (_, i) => ({ url: `https://x/${i}`, title: `tab ${i}`, attached: i === 0 }))
  const text = renderOf('chaoxing_status')({ browser: 'running', port: 9411, pages, login: 'content', attached: true, url: 'https://x/0' })
  assert.match(text, /还有 3 个/)
})

test('a paper whose formulas live in images says so instead of answering blind', () => {
  const text = renderOf('chaoxing_read')({
    ...PAPER,
    questionCount: 1,
    questions: [{ number: 1, qid: 'q1', type: 7, title: '一质点在平面上运动，运动方程为', images: ['https://x/f1.png'], current: {} }],
  })
  assert.match(text, /含图片\/公式/)
  assert.match(text, /f1\.png/)
})

test('big questions come with the do-not-type rule and the handwriting pointer', () => {
  const text = renderOf('chaoxing_read')({
    ...PAPER,
    questionCount: 1,
    questions: [{ number: 1, qid: 'q1', type: 4, title: '写出对应的原码、补码和反码', current: {} }],
  })
  assert.match(text, /type ≥ 4/)
  assert.match(text, /handwrite-page/)
  assert.match(text, /allowBlank: true/)
})

test('a partial fill names what is left and sends the big ones to handwriting', () => {
  const text = renderOf('chaoxing_fill')({
    verdict: 'verified',
    partial: true,
    applied: { clicks: 3, texts: 0, skipped: 0 },
    issues: [],
    unanswered: [{ qid: 'q9', number: 4, type: 4 }],
    verify: { ok: true, checked: 3, issues: [] },
    submitButton: 'present (left untouched)',
  })
  assert.match(text, /没填的 1 题/)
  assert.match(text, /handwrite-page/)
})

test('the exam surface is called out, with the shuffled-key warning', () => {
  const text = renderOf('chaoxing_read')({
    ...PAPER,
    page: { exam: true },
    questions: [{ number: 1, qid: 'q1', type: 0, title: '下列哪个叙述是正确的', options: [{ letter: 'B', display: 'A', text: '输出 0' }], current: { selected: '' } }],
  })
  assert.match(text, /考试页/)
  assert.match(text, /打乱/)
  assert.match(text, /data 键/)
})

test('a refused fill renders without a verify object', () => {
  const render = renderOf('chaoxing_fill')
  for (const verify of [null, undefined, {}]) {
    const text = render({
      verdict: 'refused',
      applied: { clicks: 0, texts: 0, skipped: 0 },
      issues: [{ code: 'NO_PAGE', severity: 'blocker' }],
      unanswered: [],
      verify,
    })
    assert.match(text, /被拦下/)
    assert.doesNotMatch(text, /回读：/, 'a refusal must not claim a readback result')
  }
})

test('a dry run reports the plan and says the page was untouched', () => {
  const text = renderOf('chaoxing_fill')({
    verdict: 'dry-run',
    planned: { clicks: 3, texts: 2, skipped: 1 },
    applied: { clicks: 0, texts: 0, skipped: 0 },
    issues: [],
    unanswered: [],
  })
  assert.match(text, /已点 3 处、填 2 处/)
  assert.match(text, /只算计划，页面没动/)
})

test('an essay already on the page is shown as plain text, truncated', () => {
  const long = '采用4位操作码逐级扩展，三地址指令取0000～0111，二地址指令用保留码扩展，一地址指令再扩展。'.repeat(4)
  const text = renderOf('chaoxing_read')({
    url: 'x',
    questionCount: 1,
    textDecode: 'plain',
    questions: [{
      number: 1,
      qid: 'q1',
      type: 4,
      title: '某机主存容量为4M×16位',
      options: [],
      blanks: { count: 1 },
      current: { raw: long },
      images: [],
    }],
  })
  assert.doesNotMatch(text, /<p>/, 'editor markup must never reach the report')
  assert.match(text, /已作答 \d+ 字/)
  assert.match(text, /…/, 'a long essay is truncated, not pasted whole')
})
