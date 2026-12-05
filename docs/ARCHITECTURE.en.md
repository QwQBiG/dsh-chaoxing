# Architecture

**English** ｜ [中文](ARCHITECTURE.md)

Four layers, one-way dependencies, every layer testable on its own.

```
index.js            registration surface: tool schemas, /chaoxing command, Config
  ↓
lib/report.mjs      the text a model or a person reads (pure: result object in, string out)
lib/session.mjs     orchestration: read → decode → plan → apply → verify
  ↓
lib/browser.mjs     CDP: launch the browser, attach, walk frames, dispatch clicks and typing
lib/page-scripts.mjs  functions injected into the page (self-contained, no imports)
  ↓
lib/guard.mjs       gates: plan audit, readback diff (pure)
lib/format.mjs      type codes, answer normalisation and validation (pure)
lib/model.mjs       stem normalisation, question identity, SimHash (pure)
lib/paths.mjs       every path the plugin writes to
lib/images.mjs      stem images: download and content-addressed cache (`downloadImages`)
lib/verdicts.mjs    verdict cache: reuse a decided answer per stem (`useVerdictCache`)
lib/cdp.mjs         minimal DevTools socket wrapper
lib/host.mjs        resolve packages that ship with the Harness instead of the bundle
```

Dependencies only point down. Nothing in `lib/` may import `index.js`, `tools/` or `test/` — `test/layering.test.mjs` enforces it. `index.js` only wires things together and holds no prose; the same test enforces that too.

## Why it is cut this way

| Split | Problem it solves |
|---|---|
| Prose moved into `lib/report.mjs` | Those strings are what users actually see. They used to live inside registration closures, reachable only by faking a context; now they are pure functions with direct assertions |
| Gates (`guard.mjs`) separate from application (`session.mjs`) | Every reason to refuse is reproducible without a browser: unknown qid, bad format, type mismatch, stem drift |
| Paths centralised (`paths.mjs`) | The browser profile and the glyph cache are different things — clearing one must not take the other with it, and Chrome must never share Edge's sign-in |
| Page scripts self-contained (`page-scripts.mjs`) | They are injected via `toString()`, so they cannot reference outer scope. The constraint is documented at the top of the file so nobody adds an import and watches it fail silently |

## Data flow

```
chaoxing_read
  session.read() → pageExtract (once per frame) → keep the frame with the most questions
  → glyph decode (sprite + cache) → questions[]

chaoxing_fill
  ensureRead() → auditPlan (pure) → pagePlanFill (computes the click/typing diff)
  → rect/focus + click/insertText per item → pageVerify (readback) → diffVerify (pure) → verdict
```

Three verdict words: `refused` (gate said no, zero clicks), `filled` (applied, not verified), `verified` / `drifted` (what the readback said).

## Platforms

| Platform | Browser discovery | Profile directory | State |
|---|---|---|---|
| Windows | Edge / Chrome install paths + explicit `browserExe` | `%USERPROFILE%\.dsh\chaoxing` | verified on real hardware |
| macOS | `/Applications/*.app/Contents/MacOS/*` (Edge, Chrome, Chromium) + `browserExe` | `~/.dsh/chaoxing` | paths covered, tested, not run on hardware |
| Linux | `/usr/bin`, `/snap/bin`, `/opt/microsoft` | `~/.dsh/chaoxing` | paths covered, tested, not run on hardware |

`lib/host.mjs` locates host packages through `process.resourcesPath`, which is identical on all three; when nothing matches it returns null and the plugin still loads (only the settings form is missing).

## Portability boundary (the seam for a mobile port)

Pure core = `format.mjs` / `guard.mjs` / `model.mjs` / `report.mjs` / `paths.mjs`: no browser, no CDP, no network. A layering test guards that boundary.

A non-desktop host (say a WebView on mobile) reuses exactly this line:

```
        ┌── desktop adapter: session.mjs → browser.mjs(CDP) → page-scripts.mjs
host ───┤
        └── mobile adapter: reads the DOM itself (page-scripts.mjs is reusable as-is)
                            → the same guard/format/model → the same report strings
```

The functions in `page-scripts.mjs` depend only on the DOM and `window`, not on CDP; a different host changes how they are injected, not what they do. What actually needs rewriting is turning a plan into actions: `Input.dispatchMouseEvent` on the desktop, synthetic events or the page's own click handler in a WebView.

## One pipeline, two surfaces

Homework pages (`mooc-ans/work/dowork`) and exam pages (`exam-ans/.../exam/preview`) are **not two pipelines**: they are one flow plus a set of DOM adapters. Read, plan, apply, verify, and "stop before submit" exist once; every difference lives in the extractor and the writer.

| Stage | Shared | Surface difference (adapters only) |
|---|---|---|
| Read | frame walk, qid de-duplication, stem normalisation | option container `div.answerBg`; answer key `span.num_option[data]` (exam options are shuffled per student); type from `input[name="type<qid>"]`; blank arity from `blankNum<qid>`; `page.surface` says homework or exam |
| Plan | diff clicks, skip what is already selected, `\|` splits blanks only | none |
| Apply | real mouse events, real keyboard, configurable delay | text fields go through the editor (`setContent + sync`, UEditor) and fall back to typing |
| Verify | compare per qid, drop `missing` rows, ignore whitespace | compares the `data` key rather than the visible letter; editor HTML is entity-decoded and tag-stripped first |
| Submit | never touched | none |

**Why not split them**: divergence is what bit us — `optionNodes` once existed in both `pagePlanFill` and `pageVerify`, so adapting the exam surface meant editing two places, and missing one produced "options are read but nothing gets filled". Differences are therefore allowed only where the DOM is read; the flow stays single, and a new surface means a new adapter, not a copied pipeline.

## Lines that must not be crossed

- **No submit path.** `pageSubmitHint` only reads whether the button exists; a test asserts `window.__submitted === false`.
- **The plan precedes the act.** If `auditPlan` fails, not a byte is written.
- **The readback is the only evidence.** "The click looked fine" does not count; the page saying it is selected does.

## Layout

```
index.js              registration surface
lib/                  all logic (above)
tools/                CLI equivalents: cli / inspect / capture-fixture / probe
fixtures/             four fixtures: homework / exam / obfuscated font / late render
test/                 unit tests (no browser) and test/e2e (real browser, dedicated port + temp profile)
docs/                 DETAIL (for users), EXAM (exam surface), RELEASE (publishing), this file
research/             pre-implementation research (historical, not published to npm)
locale/               plugin title and description
```
