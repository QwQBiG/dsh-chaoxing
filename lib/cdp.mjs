/**
 * Minimal Chrome DevTools Protocol client over the WebSocket built into Node.
 *
 * One connection per page target. Flattened child sessions (cross-origin iframes) are addressed
 * with `sessionId`, which is what Chaoxing needs: the question list lives three frames deep and at
 * least one of those frames is a different origin.
 */

export class CdpError extends Error {
  constructor(method, detail) {
    super(`${method}: ${detail}`)
    this.name = 'CdpError'
    this.method = method
  }
}

export class Cdp {
  #ws
  #nextId = 1
  #pending = new Map()
  #listeners = new Set()
  #closed = false

  static async connect(url, { timeoutMs = 8000 } = {}) {
    const ws = new WebSocket(url)
    const client = new Cdp(ws)
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new CdpError('connect', 'timed out')), timeoutMs)
      ws.addEventListener('open', () => { clearTimeout(timer); resolve() }, { once: true })
      ws.addEventListener('error', (event) => {
        clearTimeout(timer)
        reject(new CdpError('connect', event?.message || 'socket error'))
      }, { once: true })
    })
    return client
  }

  constructor(ws) {
    this.#ws = ws
    ws.addEventListener('message', (event) => this.#receive(event.data))
    ws.addEventListener('close', () => {
      this.#closed = true
      for (const [, entry] of this.#pending) entry.reject(new CdpError(entry.method, 'connection closed'))
      this.#pending.clear()
    })
  }

  get closed() {
    return this.#closed
  }

  #receive(raw) {
    let message
    try {
      message = JSON.parse(typeof raw === 'string' ? raw : String(raw))
    } catch {
      return
    }
    if (message.id !== undefined) {
      const entry = this.#pending.get(message.id)
      if (!entry) return
      this.#pending.delete(message.id)
      if (message.error) entry.reject(new CdpError(entry.method, message.error.message || JSON.stringify(message.error)))
      else entry.resolve(message.result ?? {})
      return
    }
    for (const listener of this.#listeners) {
      if (listener.method !== message.method) continue
      if (listener.sessionId !== undefined && listener.sessionId !== (message.sessionId ?? null)) continue
      try { listener.fn(message.params ?? {}, message.sessionId ?? null) } catch { /* listener errors are not protocol errors */ }
    }
  }

  send(method, params = {}, sessionId) {
    if (this.#closed) return Promise.reject(new CdpError(method, 'socket closed'))
    const id = this.#nextId++
    const payload = { id, method, params }
    if (sessionId) payload.sessionId = sessionId
    return new Promise((resolve, reject) => {
      this.#pending.set(id, { resolve, reject, method })
      this.#ws.send(JSON.stringify(payload))
    })
  }

  /** Subscribe to an event. `sessionId: null` matches only messages outside a child session. */
  on(method, fn, sessionId) {
    const listener = { method, fn, sessionId }
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }

  once(method, sessionId) {
    return new Promise((resolve) => {
      const off = this.on(method, (params) => { off(); resolve(params) }, sessionId)
    })
  }

  close() {
    if (!this.#closed) {
      this.#closed = true
      try { this.#ws.close() } catch { /* already closing */ }
    }
    for (const [, entry] of this.#pending) entry.reject(new CdpError(entry.method, 'closed by caller'))
    this.#pending.clear()
  }
}

/** Wrap a CDP call so a hung page cannot stall the tool. */
export function withTimeout(promise, ms, label) {
  let timer
  const guard = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new CdpError(label, `timed out after ${ms}ms`)), ms)
  })
  return Promise.race([promise, guard]).finally(() => clearTimeout(timer))
}
