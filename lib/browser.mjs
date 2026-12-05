/**
 * Edge on a debug port, plus the frame walk that Chaoxing forces on us.
 *
 * The question list sits three frames deep (`studentstudy → knowledge/cards →
 * work/index.html → doHomeWorkNew`) and at least one hop crosses an origin. Rather than guessing
 * which frame holds the paper, every page function is evaluated in *every* default execution
 * context and the results are merged — a frame with no questions simply answers nothing.
 */

import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import path from 'node:path'

import { Cdp, CdpError, withTimeout } from './cdp.mjs'
import { PAGE_FUNCTIONS } from './page-scripts.mjs'
import { browserProfileDir } from './paths.mjs'

const HOME = process.env.HOME || process.env.USERPROFILE || ''

/** Message used when a tab takes the WebSocket but never answers a DevTools call. */
const TAB_STUCK = 'the tab accepted the connection but never answered'

/**
 * Where each channel lives, per platform. Windows keeps `auto` prefering Edge because it is on every
 * install; macOS and Linux have no Edge by default, so the same order still ends at Chrome/Chromium.
 */
const BROWSER_PATHS = {
  win32: {
    edge: [
      'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
      'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    ],
    chrome: [
      'C:/Program Files/Google/Chrome/Application/chrome.exe',
      'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
      `${process.env.LOCALAPPDATA ?? ''}/Google/Chrome/Application/chrome.exe`,
    ],
  },
  darwin: {
    edge: [
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      `${HOME}/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge`,
    ],
    chrome: [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      `${HOME}/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`,
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
    ],
  },
  linux: {
    edge: [
      '/usr/bin/microsoft-edge',
      '/usr/bin/microsoft-edge-stable',
      '/opt/microsoft/msedge/msedge',
    ],
    chrome: [
      '/usr/bin/google-chrome',
      '/usr/bin/google-chrome-stable',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
      '/snap/bin/chromium',
    ],
  },
}

const PLATFORM_PATHS = BROWSER_PATHS[process.platform] ?? BROWSER_PATHS.linux

export const BROWSER_CHANNELS = ['auto', 'edge', 'chrome']

/** Which family a path or a `/json/version` banner belongs to. */
export function familyOf(source = '') {
  const text = String(source).toLowerCase()
  if (text.includes('msedge') || text.startsWith('edg/')) return 'edge'
  if (text.includes('chrome') || text.startsWith('chrome/')) return 'chrome'
  if (text.includes('chromium')) return 'chrome'
  return 'other'
}

/**
 * Pick a browser executable. An explicit path wins; otherwise the configured channel decides the
 * order, and `auto` tries Edge first because it is present on every Windows install.
 * @param {object} [options]
 * @param {string} [options.exe] - Explicit executable path.
 * @param {string} [options.browser] - `auto`, `edge`, or `chrome`.
 * @param {string} [options.platform] - Injected for tests; defaults to the running platform.
 * @param {(candidate: string) => boolean} [options.exists] - Injected for tests.
 * @returns {string|null} The executable, or null when the requested channel is not installed.
 */
export function resolveBrowserExe({ exe = '', browser = 'auto', platform = process.platform, exists = existsSync } = {}) {
  if (exe && exists(exe)) return exe
  const paths = BROWSER_PATHS[platform] ?? BROWSER_PATHS.linux
  const channel = BROWSER_CHANNELS.includes(browser) ? browser : 'auto'
  const order = channel === 'auto' ? ['edge', 'chrome'] : [channel]
  for (const kind of order) {
    for (const candidate of paths[kind] ?? []) if (candidate && exists(candidate)) return candidate
  }
  return null
}

/**
 * Profile directory for a channel. Chrome gets its own so switching browsers does not overwrite the
 * Edge sign-in, and the default (`auto`/`edge`) stays where earlier versions kept it.
 *
 * Kept as a named export from this module because callers and tests already import it from here; the
 * implementation lives in `paths.mjs`, next to the data directory it must not collide with.
 */
export function defaultUserDataDir(browser = 'auto') {
  return browserProfileDir(browser)
}

async function endpoint(port, suffix) {
  const response = await fetch(`http://127.0.0.1:${port}${suffix}`, { signal: AbortSignal.timeout(8000) })
  if (!response.ok) throw new CdpError(suffix, `HTTP ${response.status}`)
  return response.json()
}

export async function probe(port, timeoutMs = 800) {
  try {
    const version = await withTimeout(endpoint(port, '/json/version'), timeoutMs, 'probe')
    return { up: true, version }
  } catch {
    return { up: false, version: null }
  }
}

const LAUNCH_ARGS = [
  '--no-first-run',
  '--no-default-browser-check',
  // A fresh profile gets served the English Chaoxing UI ("Submit"/"Save"); the page scripts and the
  // reports assume the Chinese one, so pin the language instead of shipping two selector sets.
  '--lang=zh-CN',
  '--accept-lang=zh-CN,zh;q=0.9,en;q=0.8',
  '--disable-background-timer-throttling',
  '--disable-backgrounding-occluded-windows',
  '--disable-renderer-backgrounding',
  '--disable-features=CalculateNativeWinOcclusion,TranslateUI',
  '--disable-popup-blocking',
  '--hide-crash-restore-bubble',
]

/**
 * Start the browser if the debug port is not already answering. Returns whether this call started
 * the process so the caller can decide whether to leave it running.
 */
export async function ensureBrowser({ port, exe, browser = 'auto', userDataDir, headless = false, timeoutMs = 20000 }) {
  const existing = await probe(port)
  if (existing.up) return { started: false, version: existing.version }

  const channel = BROWSER_CHANNELS.includes(browser) ? browser : 'auto'
  const binary = resolveBrowserExe({ exe, browser: channel })
  if (!binary) {
    const wanted = channel === 'auto' ? 'Edge or Chrome' : channel === 'chrome' ? 'Chrome' : 'Edge'
    throw new Error(`No ${wanted} executable found; install it, or set \`browserExe\` in the plugin config`)
  }
  const profile = userDataDir || defaultUserDataDir(channel)
  await mkdir(profile, { recursive: true })

  const args = [
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profile}`,
    ...LAUNCH_ARGS,
  ]
  if (headless) args.push('--headless=new')
  args.push('about:blank')

  const child = spawn(binary, args, { detached: true, stdio: 'ignore' })
  child.unref()

  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const check = await probe(port)
    if (check.up) return { started: true, version: check.version, profile, exe: binary }
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  throw new Error(`Browser did not open port ${port} within ${timeoutMs}ms`)
}

/** One attached page target with every reachable execution context. */
export class Page {
  #cdp
  #contexts = new Map()
  #sessions = new Set()
  #off

  constructor(cdp, target) {
    this.#cdp = cdp
    this.target = target
    this.#off = [
      cdp.on('Runtime.executionContextCreated', (params, sessionId) => this.#addContext(params, sessionId)),
      cdp.on('Runtime.executionContextDestroyed', (params, sessionId) => {
        this.#contexts.delete(`${sessionId ?? 'root'}:${params.executionContextId}`)
      }),
      cdp.on('Target.attachedToTarget', (params) => this.#attachChild(params)),
    ]
  }

  static async attach(cdp, target) {
    const page = new Page(cdp, target)
    await page.#init()
    return page
  }

  /**
   * True once the socket underneath is gone. The session keys off this to drop a dead page and
   * attach again; without it a dead connection is reused forever and every call reports
   * "socket closed" while the browser itself is perfectly healthy.
   */
  get closed() {
    return this.#cdp.closed
  }

  async #init() {
    // A wedged renderer accepts the WebSocket and then answers nothing, so every call below needs its
    // own deadline and a message that says which step stalled.
    const step = (promise, what) => withTimeout(promise, 4000, what)
    await step(this.#cdp.send('Page.enable'), TAB_STUCK)
    await step(this.#cdp.send('Runtime.enable'), TAB_STUCK)
    try {
      await step(this.#cdp.send('Target.setAutoAttach', {
        autoAttach: true,
        waitForDebuggerOnStart: false,
        flatten: true,
      }), TAB_STUCK)
    } catch (error) {
      if (String(error?.message ?? '').includes(TAB_STUCK)) throw error
      /* older builds ignore this; same-origin frames still work */
    }
    await new Promise((resolve) => setTimeout(resolve, 120))
  }

  #addContext(params, sessionId) {
    const ctx = params?.context
    if (!ctx) return
    this.#contexts.set(`${sessionId ?? 'root'}:${ctx.id}`, {
      sessionId: sessionId ?? null,
      contextId: ctx.id,
      frameId: ctx.auxData?.frameId ?? '',
      isDefault: ctx.auxData?.isDefault !== false,
      origin: ctx.origin ?? '',
      name: ctx.name ?? '',
    })
  }

  async #attachChild(params) {
    const sessionId = params?.sessionId
    if (!sessionId || this.#sessions.has(sessionId)) return
    this.#sessions.add(sessionId)
    try {
      await this.#cdp.send('Runtime.enable', {}, sessionId)
    } catch { /* the child may already be gone */ }
  }

  get contexts() {
    return [...this.#contexts.values()]
      .filter((c) => c.isDefault && /^(https?|file|chrome-extension):/i.test(c.origin))
  }

  async evaluate(expression, { sessionId = null, contextId, timeoutMs = 15000 } = {}) {
    const params = { expression, awaitPromise: true, returnByValue: true, userGesture: true }
    if (contextId !== undefined) params.contextId = contextId
    const result = await withTimeout(
      this.#cdp.send('Runtime.evaluate', params, sessionId ?? undefined),
      timeoutMs,
      'Runtime.evaluate',
    )
    if (result.exceptionDetails) {
      const detail = result.exceptionDetails.exception?.description
        || result.exceptionDetails.text
        || 'evaluation threw'
      throw new CdpError('Runtime.evaluate', detail)
    }
    return result.result?.value
  }

  /**
   * Run a page function in every frame and return the non-empty results.
   * @param {keyof typeof PAGE_FUNCTIONS} name
   * @param {object} arg
   */
  async runEverywhere(name, arg = {}) {
    const fn = PAGE_FUNCTIONS[name]
    if (typeof fn !== 'function') throw new Error(`unknown page function: ${name}`)
    // A page that just navigated has no execution contexts until Chrome announces them; running the
    // loop over an empty map silently produces "no questions" instead of an error.
    await this.#waitForContexts()
    const source = fn.toString()
    const expression = `(${source})(${JSON.stringify(arg)})`
    const results = []
    for (const ctx of this.contexts) {
      try {
        const value = await this.evaluate(expression, {
          sessionId: ctx.sessionId,
          contextId: ctx.contextId,
          timeoutMs: 12000,
        })
        if (value && value.ok !== false) results.push({ ctx, value })
      } catch (error) {
        results.push({ ctx, error: error?.message ?? String(error) })
      }
    }
    return results
  }

  /** Wait (bounded) for at least one execution context to exist. */
  async #waitForContexts(timeoutMs = 4000) {
    if (this.#contexts.size > 0) return this.#contexts.size
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 100))
      if (this.#contexts.size > 0) return this.#contexts.size
    }
    throw new Error('page has no execution context yet')
  }

  async url() {
    return this.evaluate('location.href').catch(() => '')
  }

  /** Whether the attached page is the login wall rather than course content. */
  async loginState() {
    const url = await this.url()
    if (/passport2\.chaoxing\.com\/login/i.test(url)) return 'login-page'
    if (/passport2\.chaoxing\.com/i.test(url)) return 'passport'
    const body = await this.evaluate('document.body ? document.body.innerText.slice(0, 200) : ""').catch(() => '')
    if (/请先登录|用户登录|扫码登录/.test(body) && !/我的课程|章节|任务点/.test(body)) return 'login-page'
    return 'content'
  }

  /**
   * Navigate and wait for the page to actually be the new page.
   *
   * Two traps this has to survive:
   *  - `document.readyState === 'complete'` can still describe the *old* document right after
   *    `Page.navigate`, so a caller that reads or clicks immediately lands on a page that is being
   *    torn down. `performance.timeOrigin` changes with the document, so it is the "this is new" token.
   *  - Chaoxing bounces through `passport2.../login?refer=...` even with a valid session, so a login
   *    state read on the bounce is wrong. Wait until the URL stops moving and is off the login wall.
   *
   * `stableForMs` is the URL-stability requirement. Tests set it to 0 to leave the `timeOrigin` check
   * as the only thing standing between a caller and the old document.
   */
  /** Same wait as `navigate`, but forces a real document load (a hash-only navigation does not). */
  async reload({ settleMs = 1200, stableForMs = 800, timeoutMs = 30000 } = {}) {
    const token = await this.evaluate('performance.timeOrigin').catch(() => 0)
    await this.#cdp.send('Page.reload', { ignoreCache: true })
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      const origin = await this.evaluate('performance.timeOrigin').catch(() => token)
      const ready = await this.evaluate('document.readyState').catch(() => '')
      if (origin && origin !== token && ready === 'complete') {
        if (stableForMs > 0) await new Promise((resolve) => setTimeout(resolve, stableForMs))
        if (settleMs > 0) await new Promise((resolve) => setTimeout(resolve, settleMs))
        return true
      }
      await new Promise((resolve) => setTimeout(resolve, 120))
    }
    return false
  }

  async navigate(url, { settleMs = 1200, stableForMs = 800, timeoutMs = 30000 } = {}) {
    const token = await this.evaluate('performance.timeOrigin').catch(() => 0)
    await this.#cdp.send('Page.navigate', { url })
    const deadline = Date.now() + timeoutMs
    let previous = ''
    let stableSince = 0
    while (Date.now() < deadline) {
      const origin = await this.evaluate('performance.timeOrigin').catch(() => token)
      const ready = await this.evaluate('document.readyState').catch(() => '')
      const current = await this.url().catch(() => '')
      const freshDocument = !token || origin !== token
      if (ready === 'complete' && current && current === previous) {
        if (stableSince === 0) stableSince = Date.now()
        const stableFor = Date.now() - stableSince
        const onLoginWall = /passport2\.chaoxing\.com/i.test(current)
        // A same-document navigation never changes timeOrigin, so the 3s fallback is what ends those.
        if (stableFor >= stableForMs && freshDocument && !onLoginWall) break
        if (stableFor > 3000) break
      } else {
        stableSince = 0
      }
      previous = current
      await new Promise((resolve) => setTimeout(resolve, 150))
    }
    await new Promise((resolve) => setTimeout(resolve, settleMs))
  }

  async bringToFront() {
    await this.#cdp.send('Page.bringToFront').catch(() => {})
  }

  /** Real pointer events, so the page's own handlers run the same way they do for a person. */
  async click(x, y) {
    const base = { x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1, buttons: 1 }
    await this.#cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...base, buttons: 0 })
    await this.#cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...base })
    await new Promise((resolve) => setTimeout(resolve, 12))
    await this.#cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...base })
  }

  async type(text) {
    if (!text) return
    await this.#cdp.send('Input.insertText', { text })
  }

  /** PNG of the visible viewport, for reports and for the user to eyeball. */
  /**
   * Text that lives in closed shadow roots cannot be reached from page script, but the DevTools
   * protocol can pierce it. Every element matching `ancestorSelector` becomes one entry: all shadow
   * text inside that subtree, in document order.
   *
   * The host is not reliably the element you would pick — on Zhihuishu the stem's shadow root hangs on
   * an unclassed Vue wrapper two levels down — so this walks each matched subtree instead of guessing a
   * single host.
   *
   * @param {string} ancestorSelector - single class selector, e.g. `.examPaper_subject`
   * @returns {Promise<string[]>} one entry per match, document order
   */
  async shadowTexts(ancestorSelector) {
    const wanted = String(ancestorSelector).trim()
    if (!wanted.startsWith('.')) throw new Error('shadowTexts takes a single class selector, e.g. ".examPaper_subject"')
    const cls = wanted.slice(1)
    await this.#cdp.send('DOM.enable').catch(() => {})
    const doc = await this.#cdp.send('DOM.getDocument', { depth: -1, pierce: true })

    const shadowIds = (node, sink) => {
      for (const root of node.shadowRoots || []) {
        for (const child of root.children || []) sink.push(child.nodeId)
      }
      for (const child of node.children || []) shadowIds(child, sink)
      for (const root of node.shadowRoots || []) for (const child of root.children || []) shadowIds(child, sink)
    }

    const matches = []
    const walk = (node) => {
      if (!node) return
      const attrs = node.attributes || []
      const classAt = attrs.indexOf('class')
      const classes = classAt >= 0 ? String(attrs[classAt + 1]).split(/\s+/) : []
      if (classes.includes(cls)) matches.push(node)
      for (const child of node.children || []) walk(child)
      for (const root of node.shadowRoots || []) walk(root)
    }
    walk(doc.result?.root)

    const texts = []
    for (const node of matches) {
      const ids = []
      shadowIds(node, ids)
      let text = ''
      for (const nodeId of ids) {
        const html = await this.#cdp.send('DOM.getOuterHTML', { nodeId }).catch(() => null)
        text += String(html?.result?.outerHTML ?? '').replace(/<[^>]*>/g, ' ')
      }
      texts.push(text.replace(/\s+/g, ' ').trim())
    }
    return texts
  }

  /**
   * Run `action`, then hand back every JSON response whose URL matches `pattern`.
   *
   * Some surfaces never put the question text in the DOM (a closed shadow root that the page builds
   * after the fact), but they do fetch it as plain JSON. Watching the network is then the only honest
   * source for the stem.
   *
   * @param {RegExp} pattern
   * @param {() => Promise<any>} action
   * @returns {Promise<any[]>}
   */
  async captureJson(pattern, action) {
    const seen = []
    const off = this.#cdp.on('Network.responseReceived', (params) => {
      if (pattern.test(params?.response?.url ?? '')) seen.push(params.requestId)
    })
    await this.#cdp.send('Network.enable')
    try {
      await action()
    } finally {
      off()
    }
    const out = []
    for (const requestId of seen) {
      const body = await this.#cdp.send('Network.getResponseBody', { requestId }).catch(() => null)
      const text = body?.result?.body
      if (!text) continue
      try { out.push(JSON.parse(text)) } catch { /* not JSON, ignore */ }
    }
    return out
  }

  async screenshot({ fullPage = false, clip = null } = {}) {
    const result = await this.#cdp.send('Page.captureScreenshot', {
      format: 'png',
      captureBeyondViewport: fullPage || Boolean(clip),
      ...(clip ? { clip: { ...clip, scale: clip.scale ?? 2 } } : {}),
    })
    return Buffer.from(result.data, 'base64')
  }

  /** Scroll to a tagged element so it is inside the viewport before a screenshot. */
  async scrollTo(selector) {
    return this.evaluate(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)})
      if (!el) return false
      el.scrollIntoView({ block: 'start', behavior: 'instant' })
      return true
    })()`)
  }

  /** Close the whole browser, not just this socket. Used by tests that own their own instance. */
  async closeBrowser() {
    try {
      await this.#cdp.send('Browser.close')
    } catch { /* the socket usually dies before the reply arrives */ }
  }

  close() {
    for (const off of this.#off) off()
    this.#cdp.close()
  }
}

/** Every page target, ranked so the caller can show the user what is actually open. */
export async function listPages(port) {
  const targets = await endpoint(port, '/json/list')
  return targets
    .filter((t) => t.type === 'page')
    .map((t) => ({ id: t.id, url: t.url || '', title: t.title || '', score: scorePage(t.url) }))
    .sort((a, b) => b.score - a.score)
}

/**
 * Page targets worth driving, most specific first. A user with the course list, the work page and
 * a video tab open must not get whichever tab Chrome happens to sort first.
 */
const PAGE_PRIORITY = [
  /\/dowork/i,
  /\/mooc-ans\/work\//i,
  /\/exam\//i,
  /studentstudy/i,
  /knowledge\/cards/i,
  /\/mycourse/i,
  /chaoxing\.com/i,
]

function scorePage(url) {
  const text = String(url ?? '')
  for (const [index, pattern] of PAGE_PRIORITY.entries()) {
    if (pattern.test(text)) return PAGE_PRIORITY.length - index
  }
  return 0
}

/** Pick the page target to drive: an explicit id, a URL substring, or the best Chaoxing page. */
export async function attachPage({ port, targetId, urlMatch, timeoutMs = 15000 } = {}) {
  const targets = await endpoint(port, '/json/list')
  const pages = targets.filter((t) => t.type === 'page' && t.webSocketDebuggerUrl)
  let chosen = null
  if (targetId) chosen = pages.find((t) => t.id === targetId) ?? null
  // A remembered target that is gone must not create a new tab: fall through to the ranking, so the
  // caller lands on the paper the browser already has open.
  if (!chosen && urlMatch) chosen = pages.find((t) => (t.url || '').includes(urlMatch)) ?? null
  if (!chosen) {
    const ranked = [...pages].sort((a, b) => scorePage(b.url) - scorePage(a.url))
    chosen = ranked.find((t) => scorePage(t.url) > 0)
      ?? pages.find((t) => /^https?:/.test(t.url || ''))
      ?? pages[0]
      ?? null
  }
  if (!chosen) {
    const created = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })
    if (!created.ok) throw new Error('No page target available and could not create one')
    chosen = await created.json()
  }
  // A browser can hold the port open while its DevTools socket never finishes the handshake — for
  // instance right after a close that did not complete. Without a bound the caller waits forever and
  // prints nothing, so every step that talks to the socket gets a deadline.
  const cdp = await withTimeout(
    Cdp.connect(chosen.webSocketDebuggerUrl),
    timeoutMs,
    `connect to ${chosen.webSocketDebuggerUrl}`,
  ).catch((error) => {
    throw new Error(`Cannot attach to the browser on port ${port} (${error?.message ?? error}). Close that browser window and retry, or raise attachTimeoutMs.`)
  })
  let page
  try {
    page = await withTimeout(Page.attach(cdp, chosen), timeoutMs, `attach to the page on port ${port}`)
  } catch (error) {
    cdp.close?.()
    if (!String(error?.message ?? '').includes(TAB_STUCK)) throw error
    const label = chosen.title || chosen.url || chosen.id
    // A renderer that stopped answering cannot be revived from here: switching to another tab would
    // silently read the wrong page, so say which tab is dead and how to replace it.
    throw new Error(`The tab "${label}" is stuck: it accepted the connection but never answered a DevTools call. Close that tab (or the whole automation browser window) and retry — quiz_read starts a fresh browser.`)
  }
  return page
}

export { endpoint }
