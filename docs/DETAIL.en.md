# dsh-chaoxing

[中文](DETAIL.md) ｜ **English**

Opens a Chaoxing assignment page, reads every question, clicks the answers and fills the blanks — then stops before Submit and waits for you.

## How to use it

**First time**: ask the model to read a page. The plugin opens a browser window in the background; sign in to Chaoxing there once. The session is kept, so you will not need to sign in again.

**Every time after, two steps**:

1. `chaoxing_read` — read this page
2. `chaoxing_fill` — apply the answers

That is it. Browser, port and verification strength all have defaults; nothing needs configuring first.

## What it does for you

| | |
|---|---|
| Read | All 25 questions on a page at once: stems, options, current selections, number of blanks |
| Answer | Answered by the model you are already talking to — no API key |
| Fill | Real clicks and real typing, not DOM faking |
| Verify | Reads the page back and tells you which question does not match |

## What it never does

- **Never clicks Submit or Save-draft.** There is no code path for those buttons; you decide when to hand the assignment in.
- Never handles a CAPTCHA or face check — it stops and tells you where.
- Never pretends to be sure when it is not.

## Unsure answers are listed separately

The model gives every question a confidence level. The contested ones (a wording dispute, a textbook convention that differs from reality) are listed for you to decide, instead of being averaged away.

**The first pass never stops to research**; it answers everything in one go. For more certainty, do a second pass: let the model research the evidence (web search, running code, course material) and then re-fill only those questions. The others are never clicked twice.

## When something goes wrong

| Situation | What it does |
|---|---|
| The page is not an assignment, or you are signed out | Says exactly where it stopped; zero clicks |
| A malformed answer (two letters for a single-choice question) | Rejects the whole batch; zero clicks |
| The readback does not match | Names the question, the expectation and the actual page state |
| Too many questions (over the limit) | Refuses, to stop a runaway run |

## Settings

**Settings → Plugins → dsh-chaoxing**, 15 knobs, applied immediately. The three you are likely to touch:

- Which browser (Edge / Chrome / auto-detect)
- Default verification strength (read back / read back and require every question answered / no readback)
- The confidence threshold below which questions get flagged (default 0.75)

The rest are port, delay, page-size limits and so on; the defaults are usable as-is.

## Known limits

- Single choice, multiple choice, true/false, blanks and essays are all supported; real-page verification so far covers single choice and true/false.
- Font-obfuscated pages are supported but have not been met on a real page yet — only the fixtures cover them.
- It only fills answers in. Deadlines, grades and submission are out of scope.

## Before you use it

Your account, coursework you are entitled to handle. A wrong answer that reaches the system usually cannot be taken back — which is why it always stops before Submit.
