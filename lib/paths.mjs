/**
 * Every path the plugin writes to lives here, so `~/.dsh/chaoxing` is spelled once.
 *
 * Two different directories live under it and they must not be confused:
 *  - the browser profile (`browser/`, `browser-chrome/`) holds the sign-in cookies
 *  - the data directory holds the glyph cache and the sprite images
 * Clearing one must not touch the other, and a per-channel profile keeps an Edge login alive when the
 * user switches to Chrome.
 */

import { homedir } from 'node:os'
import path from 'node:path'

/** Root of everything the plugin stores: `DSH_HOME`, else `~/.dsh`. */
export function dshHome() {
  return process.env.DSH_HOME || path.join(homedir(), '.dsh')
}

/**
 * Glyph cache and sprite images.
 * @param {string} [override] - Configured `dataDir`; wins when set.
 */
export function dataDir(override) {
  if (override) return override
  if (process.env.CHAOXING_DATA_DIR) return process.env.CHAOXING_DATA_DIR
  return path.join(dshHome(), 'chaoxing')
}

/**
 * Browser profile for a channel. `auto`/`edge` share the original directory so existing sign-ins keep
 * working; Chrome gets its own.
 * @param {string} [browser] - `auto`, `edge`, or `chrome`.
 */
export function browserProfileDir(browser = 'auto') {
  return path.join(dshHome(), 'chaoxing', browser === 'chrome' ? 'browser-chrome' : 'browser')
}
