# dsh-quiz · online course quiz filler (Chaoxing / Zhihuishu)

[![test](https://github.com/QwQBiG/dsh-quiz/actions/workflows/test.yml/badge.svg)](https://github.com/QwQBiG/dsh-quiz/actions/workflows/test.yml)

[中文](README.md) ｜ **English**

Opens an online course assignment, exam, or chapter quiz page, reads every question, answers them, clicks the options and fills the blanks — then **stops right before Submit** so you decide whether to hand it in.

A DSH plugin. Answers come from the model you are already talking to, so there is no extra API key. The reads are real reads, the clicks are real clicks, and the verification compares against what the page itself reports.

| Platform | Status |
|---|---|
| Chaoxing / Xuexitong (assignment and exam pages) | Supported and exercised on real papers (a 27-question exam and a 4-question essay assignment) |
| Zhihuishu / Zhidao (chapter quizzes, assignments) | Supported: reads type/options/current answer, answers page by page (the platform saves on next), verifies by reading back; **stems** come from DOM piercing and some papers do not expose them (see [docs/PLATFORMS.md](docs/PLATFORMS.md)) |

One pipeline, several platform surfaces: read, plan, apply, verify, and "stop before submit" exist once; platform differences live only in how a page is recognised and how answers are written into it.

---

## What it does

| | |
|---|---|
| **Read** | All 25 questions on a page at once: stems, options, what is currently selected, how many blanks each question has |
| **Answer** | Answered by the current session's model, no extra key |
| **Fill** | Real clicks and real typing, not DOM faking |
| **Verify** | Reads the page back; when something does not match it names the question, the expectation and the observed value |

## What it does not do

- **Never clicks Submit or Save-draft.** There is no code path to those buttons; they only appear in results as `present (left untouched)`.
- **Never bypasses a CAPTCHA, liveness check or face verification.** It stops and reports where it stopped.
- **Never decides a contested answer for you.** Low-confidence questions are listed separately, with both readings spelled out.
- No course-watching bots, no watch-time inflation, no grade changes.

## Three steps

1. **Install** — see below.
2. **Read** — ask the model to call `quiz_read`. The first call launches a browser window; sign in to Chaoxing there once, and the session sticks.
3. **Fill** — ask for `quiz_fill`. It clicks and types question by question, then reads the page back.

That is all. Every setting has a default; no configuration is required.

Day to day it is one sentence:

> Do this assignment without submitting it: `<url>`

## Install

**1. GitHub Release (works today)** — download the [0.3.5 tarball](https://github.com/QwQBiG/dsh-quiz/releases/tag/0.3.5), then:

```
plugin_manager
  action: install_bundle
  target: file:<full path to the download>\dsh-quiz-0.3.5.tgz
```

**2. npm** — package `dsh-quiz`, available once the first version is published:

```
plugin_manager
  action: install_bundle
  target: dsh-quiz@0.3.5
```

**3. Plugin market** — once the DSH Go market lists it, search “学习通” or `chaoxing`.

**4. Local directory** — for development:

```
plugin_manager
  action: install_bundle
  target: link:D:\Projects\MyDsh\dsh-quiz
```

Takes effect immediately: six `chaoxing_*` tools and the `/chaoxing` command. After you edit the plugin's own source, toggle `set_bundle` off and on to reload.

### When the install fails

| Error | Real cause | Fix |
|---|---|---|
| `EPERM ... rename '...dsh-quiz_tmp_...' -> '...dsh-quiz'` | The old install entry still occupies that directory — typical when switching from a local link to npm/market | Delete `<profile>\node_modules\dsh-quiz` and retry. The “fix permissions” hint is misleading |
| `pnpm.mjs` not found | The distribution shipped `resources/runtime/primary-runtime/dependencies` empty | See the collapsible block below |
| Installed but no tools | The bundle is installed but disabled, or this session did not reload | Toggle `set_bundle`; if still missing, check `plugin_manager list_plugins` for `dsh-quiz` |

<details>
<summary>If <code>install_bundle</code> complains about a missing pnpm</summary>

Some distributions ship `resources/runtime/primary-runtime/dependencies` empty, so `install_bundle` fails on a missing `pnpm.mjs`. Link it by hand instead (this is exactly what pnpm's `link:` dependency does):

```powershell
$p = "$env:USERPROFILE\.dsh\profiles\desktop"   # your profile
Copy-Item "$p\package.json" "$p\package.json.bak"
# in package.json add:
#   dependencies: "dsh-quiz": "link:D:/Projects/MyDsh/dsh-quiz"
#   and append "dsh-quiz" to dsh.profile.bundles
New-Item -ItemType Junction -Path "$p\node_modules\dsh-quiz" `
  -Target "D:\Projects\MyDsh\dsh-quiz"
```

Restart DSH. To uninstall, delete the junction and those two entries.

</details>

## Tools

Two are enough: **`quiz_read` to read, `quiz_fill` to apply**. The rest are for troubleshooting.

| Tool | Purpose |
|---|---|
| `quiz_read` | Read the whole page (stems, options, current selections, qids). Launches the browser on first call |
| `quiz_fill` | Click options / type text, then read back. **Never submits** |
| `quiz_status` | Optional: browser, page, sign-in state |
| `quiz_open` | Optional: navigate, or sign in the first time |
| `quiz_glyphs` | Optional: map obfuscated glyphs to real characters |
| `quiz_check` | Optional: independent readback of what is answered |

The `/chaoxing` command inspects the same state without going through the model:

```
/quiz                 browser, current page, sign-in state, open tabs
/quiz open <url>      navigate, and report whether you are signed in
/quiz read            read once; report question count and type mix
/quiz check           which questions have an answer
/quiz stop            drop the DevTools connection (window and session stay)
```

## Two passes: fast first, precise second (optional)

**The first pass does not research anything.** It answers everything in one go; low-confidence questions get a single marker line and nothing slower.

For a second pass, research only those questions (search the spec, run a snippet through the compiler, read the course material), then re-fill just them:

```
quiz_fill { answers: [ {qid: "…", answer: "…", confidence: 0.95} ],
                allowBlank: true, check: "readback" }
```

Every other question is left untouched; `strict` refuses here because it demands the whole page be answered. If the research is inconclusive, keep the first-pass answer and write the conflict down.

## Blanks and long answers

- **Blanks (short, plain text)** — filled directly, including expressions like `-13/64` or `2πr²`.
- **Essays, programming and physics problems** — not typed into the page. The text goes in the reply, with a handwriting route.
- When unsure, treat it as a long answer and show the user first.

Handwriting happens outside this plugin; there is no image generation here. Take the text to ChatGPT / Gemini / Claude and use [handwrite-page](https://github.com/QwQBiG/skills/blob/main/skills/handwrite-page/SKILL.md), or copy it by hand.

## Three hard rules

1. **The gate runs before any click.** A qid that is not on the page, an invalid answer format, or a type mismatch rejects the whole batch: **zero clicks**.
2. **If even one obfuscated glyph is unresolved, it returns the raw text plus a sprite image — never a half-decoded string.** Half-decoded text makes the model answer the noise.
3. **Multiple choice reads the current value and clicks only the difference**, so it never toggles an answer off by accident.

## Settings

Everything lives in **Settings → Plugins → dsh-quiz** and applies immediately (source edits need a reload).

| Key | Default | Meaning |
|---|---|---|
| `edgePort` | `9411` | DevTools port for the browser the plugin launches |
| `browser` | `auto` | `auto` tries Edge then Chrome; `edge` / `chrome` accept only that one |
| `browserExe` | empty | Explicit executable path; wins over `browser` |
| `edgeExe` | empty | Legacy alias for `browserExe` |
| `userDataDir` | empty | Browser profile; defaults to `~/.dsh/chaoxing/browser` (Chrome: `browser-chrome`) |
| `headless` | `false` | Headless mode. Keep it off for the first sign-in |
| `attachTimeoutMs` | `15000` | DevTools attach deadline; fails loudly instead of hanging |
| `decodeGlyphs` | `true` | Decode font-obfuscated text and export a sprite |
| `downloadImages` | `true` | Cache stem images/formulas locally so `read` returns local paths; off means raw URLs only |
| `useVerdictCache` | `true` | Reuse a decided answer for the same stem, labelled as a cache hit |
| `readWaitMs` | `6000` | How long `read` waits for a paper that renders after load (ms) |
| `dataDir` | empty | Glyph cache directory; defaults to `~/.dsh/chaoxing` |
| `checkMode` | `readback` | Default verification: `none` / `readback` / `strict` |
| `minConfidence` | `0.75` | Below this, questions are flagged but not blocked |
| `allowBlank` | `false` | Fill even when some questions have no answer |
| `clickDelayMs` | `60` | Delay between clicks |
| `settleMs` | `350` | Wait between filling and reading back |
| `maxQuestions` | `200` | Page size guard; exceeding it refuses the batch |

Per-call overrides: `quiz_read {includeGlyphs}`, `quiz_fill {check, allowBlank, minConfidence, dryRun}`.

### Which browser

| Value | Behaviour | Profile |
|---|---|---|
| `auto` (default) | Edge first, then Chrome | `~/.dsh/chaoxing/browser` |
| `edge` | Edge only; fails rather than silently switching | `~/.dsh/chaoxing/browser` |
| `chrome` | Chrome only; fails if absent | `~/.dsh/chaoxing/browser-chrome` |

Chrome keeps its own profile, so **the sign-in is separate from Edge's**: switching to Chrome means scanning once, and switching back keeps the old Edge session.

One port belongs to one browser. If the config asks for Chrome while Edge already holds the port, `quiz_status` says so on the first line.

Or configure it in `cordis.patch.yml`:

```yaml
- id: chaoxing
  config:
    checkMode: strict
    minConfidence: 0.8
    browser: chrome
```

## Sign-in state

The session lives in the browser profile (`~/.dsh/chaoxing/browser`, or `browser-chrome` for Chrome). It drops in three different ways, and they look different:

| Symptom | Cause | What to do |
|---|---|---|
| `quiz_read` says the browser is not signed in, and the page is `passport2.chaoxing.com/...` | The session expired, or that window was closed | Scan once in that window, then read again |
| `quiz_status` says `login-page` while the window looks signed in | The page was read while still bouncing through the referral chain | Let it settle; `quiz_open` waits for the URL to stop moving |
| Signed in on Edge, then Chrome asks again | Each browser keeps its own profile directory | By design. Switching back keeps the Edge session; pin `browser` if you only want to sign in once |

**Do not close that browser window.** Closing it loses the non-persistent session cookies and you will have to scan again. `headless: true` hides the window, so the first sign-in cannot work there.

## How it works (skippable)

- **The questions sit three iframes deep** (`studentstudy → knowledge/cards → work/index.html → doHomeWorkNew`), one of them cross-origin. The plugin walks every execution context, runs the same extractor in each frame, then merges and de-duplicates by `qid`.
- **Font obfuscation** (`font-cxsecret`): the DOM holds fake characters that an embedded font renders as the real glyph. The plugin rasterizes the glyph to a canvas, hashes its shape, and checks a local cache; misses are composited into one sprite PNG for the model to read once, then cached forever by signature. No 20,000-entry lookup table, and it gets better with use.
- **Verification compares against the page's own state**, not "did I click it": selection classes, hidden input values, and sorted multiple-choice sets.

Layering and dependency direction: [docs/ARCHITECTURE.en.md](docs/ARCHITECTURE.en.md).

Maintainer release steps: [docs/RELEASE.md](docs/RELEASE.md).

## Requirements and platforms

| | |
|---|---|
| DSH | Desktop (Electron), providing the `tools` / `commands` services |
| Browser | Edge or Chrome on Windows; `/Applications/*.app` on macOS; `/usr/bin`, `/snap/bin` on Linux |
| Node | **22.13+** (uses the global `WebSocket`) |
| Other | Zero runtime dependencies: no npm installs, no Python packages |

macOS and Linux browser paths are covered by tests but have not been exercised end to end on real hardware — see [issues](https://github.com/QwQBiG/dsh-quiz/issues).

## Development

```powershell
npm test          # pure logic + config surface + layering guards, 96 tests, no browser
npm run test:e2e  # browser regression, 43 tests, local fixture, dedicated port and temp profile
npm run probe     # one manual read → fill → verify run, prints JSON
```

`fixtures/quiz.html` mirrors the real DOM structure and the `addChoice` / `addMultipleChoice` behaviour of four question types; `fixtures/fonts.html` mirrors the `style#cxSecretStyle` + `font-cxsecret` loading path. Both are synthetic and contain no platform content.

After a platform redesign:

```powershell
node tools/inspect.mjs --url "<broken page>" --q 0
node tools/capture-fixture.mjs --url "<same page>" --out fixtures/paper.html
npm run test:e2e
```

## Known limits

- Selectors track the platform: Chaoxing has three generations of pages (`mooc2-ans` / `mooc-ans` / the old `mycourse`), and a redesign may need extractor fixes. The `frames` field in `quiz_read` tells you which frame actually matched.
- Image and formula questions: stem images are cached under `~/.dsh/chaoxing/images/` (content-addressed by URL, so a repeated read downloads nothing) and `quiz_read` returns local paths; any image that failed to download keeps its original URL and is counted in the report.
- **Exam pages are supported** (`exam-ans/.../exam/preview`): options are shuffled per student, so the answer is read from `span.num_option[data]`; blanks and essays go through UEditor, and line breaks plus code indentation are preserved. Details and traps: [docs/EXAM.md](docs/EXAM.md).
- An exam saves each question as soon as it is clicked, so compute first and click second; the submit button is still never touched.
- Essays: fillable, but the real page's rich-text editor (`contenteditable`) is not covered end to end — only `input`/`textarea` are.
- Type codes 0–7 are all recognised: single, multiple, blank, judge, essay, glossary, discussion, calculation. 5–7 are long answers — validated as free text, and by project policy not typed into the page.
- The desktop client (`cxstudy.exe`) is not supported; web pages only.
- The sign-in lives in the browser profile; if it drops, scan again.

## Disclaimer

A personal tool: use it on your own account and on coursework you are entitled to handle. A wrong answer that reaches a grade usually cannot be taken back — look before you submit.

## License

Apache License 2.0 — see [LICENSE](LICENSE) and [NOTICE](NOTICE)
