<p align="center">
  <img src="https://raw.githubusercontent.com/jjuraszek/pi-quiver/main/pi-quiver.png" alt="pi-quiver" width="180">
</p>

# pi-quiver

[![Buy Me A Coffee](https://img.shields.io/badge/Buy%20Me%20A%20Coffee-donate-yellow?logo=buymeacoffee&logoColor=black)](https://buymeacoffee.com/jjurasszek)

Ground-truth ingestion for the [Pi coding agent](https://github.com/earendil-works/pi): pull real web pages, docs, and local files into context without flooding it.

## The problem

Reasoning from a model's training memory instead of the real page, the current docs, or the actual PDF is how agents confidently ship wrong answers about APIs that changed last month. Mature engineering work has to be data-driven - the agent needs to read the real source.

But the moment an agent does that, one `fetch` or PDF read can dump hundreds of kilobytes of boilerplate into context, degrading every turn after it.

## Why pi-quiver exists

`fetch` brings real web pages and GitHub issues/PRs into context and is size-gated by construction: over 32 KB or 1000 lines spills to a temp file with a preview and a grep/read hint. `doc_to_md` converts local PDF/DOCX/DOC/PPTX/XLSX/XLSM/XLS, MSG/EML, HTML, and image files into a Markdown bundle on disk and returns only a concise handle; OCR is opt-in and uses optional Tesseract language data. Ingestion is what makes data-driven work possible; bounded tool results keep it safe.

`message-timestamps` shows the newest saved message's date and time in the terminal footer without setup. Its transcript lines are opt-in. `session-name`, `sword-header`, `fast-mode`, `provider-stall-watchdog`, and `slack` are opt-in ergonomics, recovery, and integration controls: session labeling, a themed startup header, Anthropic fast mode, semantic-stall recovery, and context-safe Slack search/threads/posting with repo-policy injection, `@name` mention resolution, cached emails, and per-call unfurl control.

## Part of the pi agent toolkit

Four independent extensions for the [pi coding agent](https://github.com/earendil-works/pi), each owning one concern of running agents seriously:

- **pi-quiver** - capabilities (fetch, doc conversion, session tools)
- [pi-cohort](https://github.com/jjuraszek/pi-cohort) - coordination (delegate to focused child agents)
- [pi-condense](https://github.com/jjuraszek/pi-condense) - context economy (prune context, keep it recoverable)
- [pi-gauntlet](https://github.com/jjuraszek/pi-gauntlet) - process (the gated brainstorm->ship workflow)

No code dependency between them. pi-quiver is call-level: `fetch` gates the size of what comes *in*, while `doc_to_md` writes a bundle and returns its handle. [pi-condense](https://github.com/jjuraszek/pi-condense) is loop-level: it prunes what's already *in context* once a tool call is done. Different problem, same discipline.

## Mental model

Every ingestion extension here is context-safe by construction, not by convention: `fetch` size-gates every call, while `doc_to_md` always writes a bundle and returns a handle instead of inline Markdown. `fetch` and `doc_to_md` bring real sources in, and `message-timestamps` shows the last-message time in the footer by default. Its transcript lines stay off until enabled. `session-name`, `sword-header`, `fast-mode`, `provider-stall-watchdog`, and `slack` are opt-in.

```mermaid
flowchart LR
    S[web page] --> T[fetch]
    T --> E[extract main content]
    E --> G{"over 32KB or 1000 lines?"}
    G -->|no| I[return inline to context]
    G -->|yes| F[spill to temp file<br/>return preview + grep/read hint]
    D[local PDF / Office / Excel] --> B[doc_to_md]
    B --> H[Markdown bundle on disk<br/>return handle]
```

## Quick example

```bash
pi install npm:pi-quiver
```

```
> fetch https://example.com/some-huge-changelog
Saved-To: /tmp/pi-fetch/2026-...-example.com-....md
60-line preview follows. grep '^#' the file for headings, or read a slice.
```

A 300 KB changelog page never touches your context window - you get a preview and a path.

## Architecture

| Extension | Tool | What it does |
| --- | --- | --- |
| `extensions/fetch.ts` | `fetch` | Retrieve URLs over HTTP(S). HTML -> Markdown (Readability extraction, Turndown conversion). Binary saved untouched to a temp file. GitHub issue/PR/repo/actions-run/actions-job URLs auto-route through `gh` (falls back to HTTP); failed runs/jobs include failed-step logs (best-effort, summary-only otherwise). Same size gate as `fetch`. Behavior lives in `lib/fetch-core.ts`; also exposed as the `pi-quiver fetch` CLI (see [Claude Code support](#claude-code-support)). |
| `extensions/doc_to_md.ts` | `doc_to_md` | Convert a local PDF/DOCX/DOC/PPTX/XLSX/XLSM/XLS, MSG/EML, HTML, or image file to a Markdown bundle on disk (`<stem>.md` + `images/`, spreadsheet `sheets/`, optional `pageImages` in `pages/`, and email `attachments/`) and return a handle (paths, page count, outline, diagnostics) - never inline Markdown. `info` inspects PDF/Office inputs; `pages` selects 1-based PDF/Office pages (DOCX: explicit-page-break segments); HTML, image, and email inputs reject both; every selected PDF/PPTX page or DOCX segment when `pageCount > 1` ends with `--- end of page.page_number=N ---`. Tiers: pymupdf4llm -> PyMuPDF text (degraded) -> unpdf worker (no Python only). Excel -> sheet inventory, full CSVs, bounded previews, and optional rendered views. HTML keeps local and `data:` images in the bundle and remote images as links; image inputs keep the original image. Scanned PDF pages keep a page picture on both Python tiers; eligible single full-page images are delivered as their embedded stream, without re-encoding or render DPI; opt-in OCR needs Tesseract language data. DOCX converts directly (mammoth, python-docx fallback); LibreOffice pagination marks the degraded route. The Outline lists `L<line>` and `p<page>` per heading. Settings under `quiver.docToMd`. Every conversion that goes through the Python PDF tiers (PDF, PPTX, `.doc`, DOCX via LibreOffice) writes `<stem>.pages.json` (per-page chars, image count, image coverage; handle line `Page-Stats:`); unpdf writes no stats. `ocrMode: "all"` with `ocr: true` and an explicit `pages` forces OCR on those pages into `ocr/<stem>-pNNN.md` sidecars, leaving the Markdown byte-identical to the same selected-page call without OCR. `words: true` (CLI `--words`, per-call only - no settings key) writes `<stem>.words.json` with every word's bbox per selected PDF/image page (`source` `text` or `ocr`), plus `ocr/<stem>-pNNN.words.json` beside each forced-OCR sidecar; it never triggers OCR. |
| `extensions/message-timestamps.ts` | `/timestamps` | Show the newest saved message time in the shared footer (on by default). Add dim time lines after prompts and settled runs (off by default). |
| `extensions/compact-footer.ts` | - | Opt-in compact terminal footer replacing pi's built-in footer: omits token, cache hit rate, and session cost prefix by default (opt back in via `showUsagePrefix`), preserves context usage (`%/window`), tracks active git worktrees, fits 48-column viewports, and preserves shared extension statuses (`message-timestamps`, `pi-cohort-grand-total`). OFF by default. |
| `extensions/session-name.ts` | `/session-name` | Manual + opt-in automatic session naming, naming rules and deny list, long-session revisits, and tab labels in Ghostty, Herdr, and Rex. Automatic naming is off by default. |
| `extensions/sword-header.ts` | `/builtin-header` | Themed ASCII greatsword or custom image/ASCII startup header replacing pi's default logo. OFF by default. |
| `extensions/fast-mode.ts` | `/fast` | Inject Anthropic fast-mode (`speed: "fast"`, plus `anthropic-beta: fast-mode-2026-02-01` where the model needs it) into every Claude Fable 5.2 / Mythos 5.2 / Opus 5.5 / Opus 5 / Opus 4.8 request, any thinking level. `--fast` flag + `/fast [on\|off\|status]`. OFF by default. |
| `extensions/provider-stall-watchdog.ts` | - | Opt-in provider-stall recovery, in two tiers: a pre-first-event deadline (`firstEventMs`, 20s) on every provider request in every mode, and the mid-stream pair (warn at 2 min, recover at 4 min) in TUI runs only. Each stall is aborted; while pi's `retry.enabled` is true and the stall retry budget (`maxStallRetries`, default = `retry.maxRetries`) remains, its aborted attempt is hidden from the model and re-driven by the watchdog after pi's backoff; behavior guide: [doc/provider-stall-watchdog.md](doc/provider-stall-watchdog.md). OFF by default. |
| `extensions/slack.ts` | `slack_search`, `slack_thread`, `slack_download`, `slack_post`, `slack_update`, `slack_delete`, `slack_pin`, `slack_upload`, `slack_cache_refresh` | Context-safe Slack search/threads/posting with dual `user`/`bot` token identities, Block Kit flattening and optional raw JSON output for threads, a workspace-keyed channel/user name->ID cache, DM targets by `@name` / user ID, fetch-style output size gating, and a transactional headline+detail-thread announce protocol with a documented recovery path. Pi registration is OFF by default. Behavior lives in `lib/slack-core.ts` and `lib/slack-cache.ts`; the [Slack CLI](doc/slack.md#cli) exposes `post`, `reply`, `dm`, `canvas`, `update`, `delete`, `pin`, `upload`, `thread`, `search`, `download`, and `cache-refresh` without enabling pi registration. |
| `prompts/rebase-worktree.md` | `/rebase-worktree [base]` | Prompt template, pi only. Rebases the current worktree onto `origin/<base>` (default `main`), resolves conflicts inline with the authorization stated in the prompt, runs only the tests that cover the resolved files, and reports the resolutions and fix commits. Never pushes; it syncs the branch so a later CI run or `/skill:gatekeep-pr` sees current `main`. |
| `prompts/elevator.md` | `/elevator [ticket\|PR\|path\|topic\|free text]` | Outcome-first PM explanations and frank judgment. Takes a free-text subject or question; omitting it uses the prior discussion. Claude Code counterpart: `/quiver:elevator`, user-invoked only. |

Full routing rules, size-gate mechanics, and config: [doc/fetch.md](doc/fetch.md), [doc/doc-to-md.md](doc/doc-to-md.md), [doc/slack.md](doc/slack.md).

## Key concepts

| Concept | Meaning |
| --- | --- |
| Size gate | Text/Markdown/JSON output over 32 KB or 1000 lines spills to a temp file with a 60-line preview instead of inlining. |
| Content routing | HTML -> Markdown, binary -> untouched file, GitHub URLs -> `gh` CLI (failed runs/jobs get failed-step logs appended), everything else -> the size gate. |
| Graceful degradation | Optional binaries (`gh`, `uv`, LibreOffice) are never hard install-time deps; each has a defined, documented fallback or failure mode. |
| Opt-in extensions | `compact-footer`, `sword-header`, `fast-mode`, `provider-stall-watchdog`, and `slack` do nothing until explicitly enabled in `settings.json`. Automatic session naming is opt-in. The manual command `/session-name` is always available and honors the independent tab settings `rexTab`, `ghosttyTab`, and `herdrTab` (all on by default). The timestamp footer is on without setup; transcript lines are opt-in. |
| Provider stall recovery | The watchdog detects a missing first stream event and missing parsed semantic progress, not network liveness. The pre-first-event tier covers every mode and origin; the mid-stream tier is TUI-only. |

## When to use

- An agent needs to reason from a real web page, GitHub issue/PR, or local PDF/DOCX/PPTX instead of memory.
- You want that ingestion to be safe by default, with no risk of a single call blowing the context budget.
- A Pi run needs an opt-in guard against provider requests that never produce a first stream event, plus mid-stream silence recovery in interactive TUI sessions.

## When NOT to use

- You need a general-purpose web scraper (JS-rendered pages, pagination, auth flows) - `fetch` does plain HTTP + Readability extraction, nothing more.
- You need in-grid chart/image placement, `.xls` visual detection or range selection - out of scope; chart/image association is per sheet only.
- You want automatic session naming, a custom header, fast mode, or stall recovery without opting in - all stay off until you flip the config.
- You need *mid-stream* stall recovery in JSON, RPC, or print runs - only the pre-first-event tier arms there; mid-stream silence falls through to pi's transport timeout.

## Install

Published to npm as the unscoped `pi-quiver` package. See [Prerequisites](#prerequisites) for the runtime requirements by host.

Pi 0.99.0 or later is required for typed results from `doc_to_md`, `fetch`, `slack_thread`, `slack_search`, and `slack_download`, and for the script-only cache refresh. With codemode enabled, scripts receive structured objects instead of rendered text. When Slack is enabled, refresh is reachable from codemode scripts only via `await tools.slack_cache_refresh({})`, not as a direct model tool. With `codemode.mode: "only"`, the host's inline catalog (default `codemode.inlineBudget`: 3000 tokens) does not have room for `doc_to_md`, `slack_post`, and `slack_update`; they stay callable, and a script can read their declaration with `await describeTool("doc_to_md")` or find them with `searchTools`. In the default mode `"on"`, nothing is omitted because direct tools are not listed in that catalog. The `pi-quiver` CLI does not require Pi.

**User scope** (all repos under your pi profile):

```bash
pi install npm:pi-quiver
```

**Project scope** (current repo only, committable via `.pi/settings.json`):

```bash
pi install -l npm:pi-quiver
```

**Try without installing**:

```bash
pi -e npm:pi-quiver
```

**From a local checkout** (for hacking on the extensions):

```bash
git clone git@github.com:jjuraszek/pi-quiver.git ~/repos/pi-quiver
pi -e ~/repos/pi-quiver/extensions/fetch.ts
```

## Prerequisites

- **Node-hosted Pi and the standalone `pi-quiver` CLI** require Node `^24.15.0 || >=26.0.0`.
- **Compiled standalone Bun Pi hosts** such as Pi-Bolt run the extensions without a separate `node` on `PATH`. Install with `pi install npm:pi-quiver` so Pi loads them at runtime.

The npm package's bundled JS deps install automatically on `pi install`. A few **runtime system binaries** are optional; each degrades gracefully when absent:

| Prerequisite | Needed by | If absent |
| --- | --- | --- |
| `gh` (GitHub CLI, installed + `gh auth login`) | `fetch` GitHub issue/PR/repo/actions-run/actions-job routing | Falls back to an HTTP fetch of the rendered page (private repos hit a login wall). |
| `uv` (+ managed Python 3.14, fetched on first use) | `doc_to_md` high-fidelity PDF and Excel conversion and DOCX (preferred route), with `pymupdf4llm`, `openpyxl`, `xlrd`, `pillow`, `mammoth`, `markdownify`, `python-docx`, and `extract-msg` | Falls back to a system Python >= 3.12 or one-time managed venv; PDF degrades to `unpdf` only when no capable Python exists. Excel requires the Python backend (no JS fallback). |
| Tesseract language data (`tesseract` on `PATH` or `TESSDATA_PREFIX`) | `doc_to_md` OCR with `ocr: true` for scanned pages and images | OCR is skipped and the handle reports `OCR: unavailable` (or an install hint when OCR is off); pages keep their picture. |
| LibreOffice (`soffice` on `PATH`) | `doc_to_md` PPTX conversion, the DOCX fallback route, and Excel rendered views | PPTX errors with a remedy; DOCX converts directly via the Python backend (LibreOffice fills in when that backend lacks the DOCX packages or its DOCX child exits 1); Excel omits rendered views. |

None is a hard install-time dependency of the package; they are tools you provide in the environment where pi runs.

### Message timestamps

The two displays work only in the terminal UI. Set them independently under `quiver.messageTimestamps` in `settings.json`. A project's `.pi/settings.json` applies only when pi trusts the project.

| Switch | What it shows |
|---|---|
| `footer` (default `true`) | The newest saved message's local date and time on the shared footer row. Tool and shell results and saved custom messages count; timestamp records do not. |
| `transcript` (default `false`) | A dim local date and time after each prompt delivered to the model and after each settled run. The records stay in the session file and never reach the model. |

If you run a `!` shell command during a model run, its output can appear below the final time line in live chat. On resume, the output appears above that line; the time stays the same.

A shell result or custom message saved while pi is idle updates the footer time on the next prompt, `/tree`, `/timestamps footer on`, or session start. During a run, another extension can queue several custom messages for the end of the turn. Pi saves them in one batch. At the next refresh, the footer shows only the newest message's time. The extension adds no timer or polling.

Use `/timestamps` to see both settings. `/timestamps footer on` and `/timestamps footer off` change the footer immediately. `/timestamps transcript on` and `/timestamps transcript off` control new lines from the next message. These commands apply only to the current session; reloading or switching sessions restores the settings from disk.

Changing the transcript switch does not redraw the chat. After switching it off, Ctrl+O hides lines that pi redraws. After switching it on, a stored line that was not drawn needs a transcript rebuild (such as `/tree`) to appear.

### Opt-in extension config

The following extensions are opt-in via `settings.json` (project `.pi/settings.json` overrides the global agent-dir layer), nested under an optional `"quiver"` root:

```jsonc
{
  "quiver": {
    "sessionAutoName": {
      "enabled": false,
      "ghosttyTab": true,
      "herdrTab": true,
      "rexTab": true,
      "rules": [],
      "deny": [],
      "revisitFirstTurn": 0,
      "revisitEveryTurns": 0
    }, // or boolean shorthand
    "swordHeader": false, // or { "enabled": true, "image": ".pi/header.png", "ascii": ".pi/header.txt" }
    "compactFooter": { "enabled": false, "showUsagePrefix": false }, // or boolean shorthand
    "fastMode": false,                                         // or { "enabled": true }
    "providerStallWatchdog": false,                            // or { "enabled": true }
    "slack": false                                             // or { "enabled": true, ... }
  }
}
```

Each key resolves independently: within a layer, `quiver.<key>` wins over a
flat top-level `<key>` by presence alone (even when the winning value is
malformed); across layers, each layer's candidate is validated into a partial
patch and `Object.assign`ed over the accumulator in layer order (project
last), so project fields override matching global fields while unmatched
global fields survive - a flat-vs-nested shape difference between layers
never changes this. The flat top-level form still works, but only for four
legacy keys, frozen at `fastMode`, `sessionAutoName`, `swordHeader`, and
`providerStallWatchdog` - never extended to new settings (see [Migrating from
flat keys](#migrating-from-flat-keys)).

pi-quiver lints the whole `quiver` object in both files each time a setting is
resolved and emits **one** condensed warning (TUI: a `Warning:` block in the
chat; headless: stderr) listing every flat legacy key in use, every unknown
`quiver.<block>`, and every unknown field inside a known block, with the
accepted names inline. Unknown keys fall back to their defaults. Each distinct
message fires once per pi process; a clean file emits nothing. A wrong value
type (`"fastMode": "yes"`) is a separate per-key `unrecognized value` warning.
The accepted names live in `QUIVER_CONFIG_KEYS` in `lib/settings-core.ts`,
with a compatibility re-export from `lib/extension-config.ts` - a new
setting is registered in the core or it warns as unknown.

```text
Warning: pi-quiver settings (/Users/x/.pi/agent/settings.json): unknown or misplaced keys - unknown ones fall back to defaults
  "providerStallWatchdog" at top level - move under "quiver"
  "quiver.providerStallWatchdog.timeoutMs" - unknown; accepted: enabled, firstEventMs, warningMs, recoveryMs, maxStallRetries, models
```

Worked mixed-shape example: global `settings.json` has flat
`"fastMode": false`, project `.pi/settings.json` has
`"quiver": { "fastMode": { "enabled": true } }`. The project layer's
patch (`{ "enabled": true }`) is `Object.assign`ed over the accumulator
seeded from global's patch, so the resolved config is `{ "enabled": true }` -
same outcome here because `enabled` is the only field either layer sets, but
the merge is per-field: a global field with no project counterpart would
survive untouched.

`sessionAutoName.enabled` starts one background initial naming attempt for an unnamed session after three completed model/tool rounds in the current agent run, not three user messages. A round is one completed assistant turn and its tool results, regardless of how many tools run. If the run ends sooner, it starts the same background attempt at run end. Initial naming is best-effort: preparation and generation have a 30-second local deadline, and the agent, editor return, and shutdown do not wait for naming. The session can remain unnamed if generation fails, times out, or the process exits first; there is no automatic retry during that session activation, though reopening an unnamed session allows another attempt on its next run. An existing name suppresses initial naming, and a human rename while generation is pending takes precedence. `false` (default) makes no automatic naming model calls. `rules` appends house conventions to the naming prompt (later rules win when they conflict with the built-ins). Literal, case-insensitive `deny` phrases are stripped from every name; whitespace inside a phrase is loose, so `"acme corp"` also catches `AcmeCorp`. `revisitFirstTurn` re-evaluates the name once that many model round trips have completed, while `revisitEveryTurns` does so at every multiple; both default to `0` (off) because each revisit costs another short LLM call. For example, `10` and `100` mark round trips 10, 100, 200, 300. Revisits only run when the agent has fully settled (idle, nothing queued) - an automated multi-turn run such as a subagent chain is never renamed or delayed mid-flight by a revisit; cadence points it crossed fire once, at the settle. A machine-generated name is replaced when stale. A name set by a human is never overwritten: the extension strongly prefers it, and announces a suggestion only when the work has clearly moved on. Revisit counts come from the persisted transcript, so they survive resume.

`rexTab` (default `true`) gives Rex tabs the session's short label (1-4 words) instead of Pi's title with its prefix and working directory. It uses Pi's terminal title API in TUI mode on a TTY with `TERM_PROGRAM=rex` or a non-empty `REX_BLOCK`. Set `rexTab: false` to keep Pi's title without changing Ghostty or Herdr. The manual `/session-name` command honors `rexTab` even when automatic naming is off.

`herdrTab` (default `true`) mirrors the same curated label to the Herdr tab bar over Herdr's unix socket, independent of `ghosttyTab` - either sink can be toggled off without affecting the other. A tab is claimable while its label is a bare number (`1`, `4`, ...) at any position - Herdr's vocabulary for "unnamed" - so reordering tabs before or after naming never matters; a tab you deliberately name `3` is taken over too. A non-numeric label is treated as a human's and is never overwritten; the check repeats every turn, so renumbering the tab by hand hands it back. Exactly one leading `* ` (herdr-ntfy-notify's armed marker) is not a human rename - it is preserved across renames and the shutdown restore, and removing it keeps the claim. Every session claims afresh: on each shutdown (quit, reload, `/new`, resume, fork) a claimed tab is restored to its then-current position number, and the successor session in the pane claims it again on its first name. The label the extension writes is never digits-only - a bare `1234` becomes `#1234`, and the naming prompt asks the model for `PR 1234` / `issue 123` / `ticket ABC-123` instead of a bare ID. It only ever runs in TUI mode, on an attached TTY, under Herdr (`HERDR_ENV`/`HERDR_TAB_ID`/`HERDR_SOCKET_PATH` all set) - `pi -p`/json/rpc runs and background subagents never touch the tab. Caveat: the restored number is internally a custom name (Herdr has no clear-to-auto API), so that tab keeps a number-looking label but stops renumbering on later tab closes/reorders.

`swordHeader` swaps the header at `session_start`, which runs after pi has already drawn its built-in pixel logo, so the logo shows for a moment before the custom header replaces it. To skip that flash set pi's own `"quietStartup": true` in `~/.pi/agent/settings.json`: pi then draws an empty header slot at startup and `swordHeader` fills it. Quiet startup also drops pi's key-hint lines, which the header does not reproduce.

When `quiver.swordHeader.enabled` is `true`, you can optionally replace the built-in greatsword with your own assets:

- `image`: path to a local PNG, JPEG, GIF, or WebP file (`~/...`, absolute, or relative to the working directory), rendered inline through `@earendil-works/pi-tui`'s `Image` component on Kitty- and iTerm2-protocol terminals.
- `ascii`: path to a local text/ASCII art file (same path resolution), used when the terminal does not support inline images (or Kitty cannot render a non-PNG without a transcoder), when `image` fails to load, or standalone when `image` is unset. Plain text is tinted with the theme's `accent` token; files containing ANSI SGR color sequences (`\x1b[...m`) keep their own colors.
- `maxWidthCells` / `maxHeightCells`: optional positive integers bounding the rendered image size (`maxHeightCells` defaults to `10` to match the greatsword height).

If a configured `image` or `ascii` file is missing, unreadable, empty, or unsupported, `swordHeader` notifies a warning and falls back to `ascii` (when available) or the built-in greatsword. `/builtin-header` restores pi's built-in header at runtime.

`compactFooter` (`quiver.compactFooter.enabled`, default `false`) replaces pi's built-in footer in interactive TUI sessions only. It omits the token, cache hit rate, and session cost prefix (`↑... ↓... R... CH... $...`) by default so context usage (`%/window`), active worktree/branch, session name, model/thinking, and shared extension statuses stay readable on 48-column viewports; set `quiver.compactFooter.showUsagePrefix` to `true` to restore the usage/cost prefix while keeping compact width budgeting. Disabling `compactFooter` restores pi's built-in footer on the next session. The footer tracks `write`/`edit`/`bash` activity without spawning `git` and accepts `workspace:worktree` events with payload `{ path, branch? }`. When the session starts in a Git repository, the footer ignores selections outside that repository. On teardown, the producer emits the same event with the primary checkout's path and current branch.

`fastMode` only affects `claude-fable-5-2`, `claude-mythos-5-2`, `claude-opus-5-5`, `claude-opus-5`, and `claude-opus-4-8` requests on Anthropic's `anthropic-messages` API - the models in Anthropic's [fast-mode availability table](https://platform.claude.com/docs/en/build-with-claude/fast-mode#feature-availability); enabling it opts into premium fast-mode pricing. `--fast` forces it on for one launch; `/fast on|off` toggles live. The provider must be pi's built-in `anthropic` or a custom provider whose `baseUrl` host is `api.anthropic.com`; proxy providers (opencode, cloudflare-ai-gateway) are excluded. Fable 5.2, Mythos 5.2, and Opus 5.5 get `speed: "fast"` alone, and pi's `anthropic-beta` header goes out as pi built it. Opus 5 (research preview) and Opus 4.8 (deprecated by Anthropic, removal date 2026-11-30) also get the `fast-mode-2026-02-01` beta header. That header injection needs the `before_provider_headers` hook (pi bundling `@earendil-works/pi-coding-agent` >= 0.80.5); on older pi the beta header is silently not sent. The `anthropic-beta` header is discovered at request time by probing pi's own request assembly (no network), so conditional betas pi adds - e.g. `server-side-fallback-2026-07-01` for models with server-side fallback - are preserved alongside `fast-mode-2026-02-01`. If the probe fails, the header falls back to the static OAuth-identity + fast-mode list. See [doc/fetch.md](doc/fetch.md) and [doc/doc-to-md.md](doc/doc-to-md.md) for the ingestion tools' full reference; session-name/sword-header behavior above is complete.

`pi-ai` prices every fast request at standard rates - it has no `usage.speed` support and no request-level pricing modifier - so `fastMode` corrects the reported cost itself: a `message_end` handler scales all four `usage.cost` components by `FAST_MODE_COST_MULTIPLIER` (2x) and returns the corrected message. Persisted session JSONL and pi's own native cost display are always exact, since they're written from this corrected message. pi-cohort's live `Σ$` reflects the correction only when pi-quiver's `message_end` handler runs before pi-cohort's - best-effort, depending on extension load order - and is reconciled on pi-cohort's next `session_start` regardless. The upstream fix (teaching `pi-ai`'s `Usage`/`calculateCost` about `usage.speed`) is the better long-term path and is tracked separately.

Recommended explicit retry and watchdog settings - `providerStallWatchdog`
nests under `quiver`, while pi-core's own `retry` stays flat beside it (it is
not a pi-quiver setting and is never nested):

```json
{
  "quiver": {
    "providerStallWatchdog": {
      "enabled": true,
      "firstEventMs": 20000,
      "warningMs": 120000,
      "recoveryMs": 240000,
      "maxStallRetries": 3,
      "models": {
        "lmstudio/*": { "firstEventMs": 600000, "recoveryMs": 600000 }
      }
    }
  },
  "retry": {
    "enabled": true,
    "maxRetries": 3,
    "baseDelayMs": 2000
  }
}
```

| Key | Default | Where it arms | What it measures |
| --- | --- | --- | --- |
| `enabled` | `false` | - | Master switch. OFF means the extension does nothing. |
| `firstEventMs` | `20000` | every provider request, every mode (`tui`/`print`/`json`/`rpc`), every origin | Silence between the request and the first assistant `message_start`. |
| `warningMs` | `120000` | mid-stream, `ctx.mode === "tui"` only | Silence since the last non-empty text/thinking/toolcall delta; notifies. |
| `recoveryMs` | `240000` | mid-stream, `ctx.mode === "tui"` only | Same clock; aborts and converts. Must be `> warningMs`. |
| `maxStallRetries` | layered `retry.maxRetries`, else `3` | shared by both tiers | Watchdog aborts that may convert to a retryable error before stopping. |
| `models` | `{}` | per-model overrides of the three thresholds | Glob keys match `provider/model` (case-insensitive, `*` matches any run of characters, first match wins); each entry may override `firstEventMs`, `warningMs`, and/or `recoveryMs`. |

`providerStallWatchdog` is OFF by default. Once enabled it arms in two tiers per provider request:

- **Pre-first-event (`firstEventMs`).** Armed at every provider request, in every mode and from every origin - including extension-triggered turns that never emit `before_agent_start` - and cleared by the first assistant `message_start`. On expiry the request is aborted and, budget permitting, converted to a retryable error and re-driven after pi's backoff when `retry.enabled` is true, so an unresponsive request recovers in ~22s (20s detection + 2s backoff) instead of the ~240s it took when only the mid-stream tier existed.
- **Mid-stream (`warningMs` / `recoveryMs`).** Armed from the first assistant `message_start` onward, and only when `ctx.mode === "tui"`. Aborting mid-generation discards billed output tokens and an unattended run has nobody to read the warning, so headless mid-stream silence deliberately falls through to the transport timeout instead.

`models` retunes the three thresholds per model. A request's effective thresholds are the base knobs overlaid with the first entry whose glob matches its `provider/model` label - `"lmstudio/*"` covers a whole local server, `"openai/gpt-5.4"` one remote model. An override that would leave the merged `warningMs >= recoveryMs` is invalid and fails closed at startup like any other invalid watchdog config.

**Raise `firstEventMs` if your provider is legitimately slow to first event** - per model via `models` when only one provider is slow. Queueing gateways, throttled endpoints, and busy single-slot local model servers can hold the connection for well over 20s before their first stream event; every false abort re-uploads the whole context and spends one stall retry.

**Leave pi's own `httpIdleTimeoutMs` (default `300000`) at its default.** It is the transport backstop, and a single value drives undici's `headersTimeout` *and* `bodyTimeout` - lowering it to get fast pre-stream failure also truncates legitimate mid-stream gaps. `firstEventMs` is the knob for pre-stream silence.

Verified with Pi 1.5.0: each eligible stall is aborted, its message omitted from the model's context, and the request re-driven by the watchdog after pi's backoff (`retry.baseDelayMs`, capped at `retry.maxAgentDelayMs`) until `maxStallRetries` conversions are used; further stalls stop for manual resubmission. Both tiers draw on that one budget. `maxStallRetries` defaults to the layered `retry.maxRetries` (Pi default 3, an explicit `0` honoured); `0` is valid and means "detect and stop, never auto-retry". A successful assistant turn resets the stall counter (mirroring Pi's own retry counter). pi's `retry.enabled: false` disables the re-drive and degrades to manual resubmission without omitting the aborted message. Pending steering or follow-ups return to the editor and are excluded from automatic continuation. Invalid merged watchdog config fails closed. Print/json await pi's backoff before re-driving; TUI/RPC show a timer-path countdown that a new prompt cancels. Why the watchdog re-drives instead of pi, the hidden re-drive message, and the wait behavior: [doc/provider-stall-watchdog.md](doc/provider-stall-watchdog.md).

Operational notes:

- **Settings are read once per session,** on the first provider request. Editing watchdog settings in `settings.json` mid-session changes nothing until you restart the session - that includes repairing an invalid block that already disabled the extension. The exception is pi's `retry.enabled`, `retry.baseDelayMs`, and `retry.maxAgentDelayMs`, which the re-drive reads live at each stall.
- **A watchdog abort that the provider ignores escalates after a fixed 10s.** Any post-abort stream event re-arms that deadline (bytes prove only that the connection was alive at that instant), so a stream that emits a straggler and then wedges still escalates 10s after its last event. This reduces the hang; it cannot force the provider to stop, and undici's timeouts remain the final backstop.
- **Headless runs report on stderr.** In `print`/`json` mode pi binds a no-op UI, so watchdog notices go out via `console.warn`. Nothing is ever written to stdout, which `json` mode uses for its protocol. In TUI and RPC the notices render as main-window notifications, not the bottom status line.

`slack` is OFF by default and, once enabled, adds nine `slack_*` tools (search, thread, download, post, update, delete, pin, upload, cache refresh) covering context-safe Slack search/threads/posting under dual `user`/`bot` token identities. Nested-only from day one (no legacy flat form):

```json
{
  "quiver": {
    "slack": {
      "enabled": true,
      "cachePath": ".pi/slack-cache.json",
      "userTokenEnv": "SLACK_USER_TOKEN",
      "botTokenEnv": "SLACK_BOT_TOKEN",
      "uploadThresholdChars": 4000
    }
  }
}
```

| Key | Default | Meaning |
| --- | --- | --- |
| `enabled` | `false` | Master switch, checked at `session_start`; toggling takes effect next session. |
| `cachePath` | user-scope per-OS cache dir | Overrides where the workspace-keyed channel/user name->ID cache file is written; relative paths resolve against the repo root. |
| `userTokenEnv` | `SLACK_USER_TOKEN` | Env var name holding the user token when `userTokenCommand` is unset (required for `slack_search`/`slack_thread`, no bot fallback). |
| `userTokenCommand` | unset | Executable argv array that prints the current user token to stdout; resolved on every user-identity tool call. |
| `userTokenCommandTimeoutSeconds` | `10` | Positive finite timeout in seconds for `userTokenCommand`. Increase this when an interactive credential helper may need authorization. |
| `botTokenEnv` | `SLACK_BOT_TOKEN` | Env var name holding the bot token. |
| `uploadThresholdChars` | `4000` | Link-collapsed length above which an announce/thread detail body is delivered as a file upload instead of inline text. |

Each setting can also be overridden per-process via `PI_QUIVER_SLACK_ENABLED`, `PI_QUIVER_SLACK_CACHE_PATH`, `PI_QUIVER_SLACK_USER_TOKEN_ENV`, `PI_QUIVER_SLACK_BOT_TOKEN_ENV`, and `PI_QUIVER_SLACK_UPLOAD_THRESHOLD_CHARS` - applied on top of the resolved `settings.json` layers, same override rung the extension's config resolver defines. `userTokenCommand` and `userTokenCommandTimeoutSeconds` are settings-only: pi executes the argv directly, without a shell, on every user-identity Slack tool call. For example, macOS Keychain can supply the token with `"userTokenCommand": ["security", "find-generic-password", "-s", "slack-user-token", "-w"]`. Its stdout is the token; empty output, nonzero exit, or timeout is a sanitized hard error and never falls back to `userTokenEnv`. Without the command, tokens resolve per call from process env, then the repo `.env`, then the primary checkout's `.env` (linked worktrees), then a per-user `~/.config/pi-quiver/.env` (`$XDG_CONFIG_HOME` / `%APPDATA%` aware); a file lacking the key falls through to the next rung - see [doc/slack.md](doc/slack.md). Bot resolution is unchanged. Restart pi after changing Slack settings because the extension captures them at session start. `slack_thread` flattens Block Kit blocks by default and accepts `raw: true` for JSON output suitable for `slack_update` round-trips. Compact `slack_search` and `slack_thread` text renders cached user mentions as `@Display Name` and keeps uncached tokens as Slack sent them, including any label. Full reference incl. cache layering, the announce protocol, thread output modes, and the `search.messages`/`conversations.replies` throttle caveats: [doc/slack.md](doc/slack.md).

### doc_to_md settings

`doc_to_md` is always registered. Configure tunables in `quiver.docToMd`; per-call > `quiver.docToMd` > `PI_DOC_TO_MD_*` env (deprecated) > default. The result is a handle; `read` the `Saved-To` file (offset/limit) for the Markdown, images live under `Images-Dir`.

| Key | Default | Meaning |
|---|---|---|
| `primaryTimeoutMs` | `60000` | pymupdf4llm tier, DOCX child (`docx` mode), and unpdf tier deadline. |
| `fallbackTimeoutMs` | `30000` | PyMuPDF text tier (including the DOCX LibreOffice fallback), PDF and DOCX info, and Excel rendered-view rasterization deadline. |
| `sofficeTimeoutMs` | `120000` | PPTX -> PDF, the DOCX LibreOffice fallback, and the Excel rendered-view export deadline. |
| `excelTimeoutMs` | `60000` | Excel child and Excel info deadline. |
| `warmTimeoutMs` | `120000` | Absolute first-call backend discovery/bootstrap deadline. |
| `pymupdfVersion` | `1.27.2.3` | pymupdf4llm pin, minimum `1.27.0`. |
| `imageDpi` | `150` | Render DPI for page images and Excel rendered views (capped by a 50 Mpx budget). |
| `imageFormat` | `png` | Rendered image format: `png` or `jpg`; embedded images retain their extension. |
| `hideAnnotations` | `false` | Hide annotations on PDF textless-page and `pages/` renders, including form-field widgets (filled values disappear). Default paints them. Does not affect OCR text or embedded images; also lets an annotated scan be delivered as its embedded image. |
| `maxOutputBytes` | `20000000` | Child stdout cap in bytes. |
| `outlineMaxEntries` | `40` | Heading outline, TOC, or sheet inventory entries in the handle. |
| `ocr` | `false` | Opt-in OCR for scanned pages and images when Tesseract language data is installed. |
| `ocrLanguage` | `eng` | Plain `+`-joined Tesseract language codes for OCR. |
| `ocrMaxPages` | `10` | Most pages one call OCRs. Settings-only - no tool parameter or CLI flag, so an agent cannot raise it per call. `ocrMode: "all"` rejects a larger distinct-page selection before any work (CLI exit 2); textless mode OCRs the first `ocrMaxPages` textless pages in page order and the `OCR:` line names the rest with the `pages` to rerun. Must be a positive safe integer; an invalid value warns and the lower layer or the default applies. |

`ocrMode` (`textless` | `all`) is a per-call parameter and `--ocr-mode` flag only; a `quiver.docToMd.ocrMode` key is reported as unknown and ignored, so persisted settings cannot enable forced OCR or bypass its explicit-pages guard. `ocrMaxPages` is the mirror image: settings-only, so a per-call argument cannot lift the ceiling. Convert without OCR first, read `Page-Stats` to find the scanned pages, and select only those; for more than `ocrMaxPages` pages run explicit sequential batches within the ceiling and inspect each result before the next.

A bundle is `<outputDir>/<stem>.md` plus `<outputDir>/<stem>.pages.json` on Python PDF tiers, optional OCR sidecars under `<outputDir>/ocr/`, and `<outputDir>/images/` and, for spreadsheets with data, `<outputDir>/sheets/`; without `outputDir`, the tool creates a per-call temp root. A conversion owns `<stem>.md.lock` until it atomically publishes the Markdown. An existing `<stem>.md` fails the call unless `overwrite` is set; `overwrite` replaces that Markdown and the files it owns (`images/<stem>-p<N>-<n>.*`, `images/<stem>-s<idx>[-<n>].*`, `sheets/<stem>-s<idx>-<slug>.csv`, `<stem>.pages.json`, `ocr/<stem>-pNNN.md`), nothing else. Temp bundles are caller-owned - the tool never deletes a bundle it produced.

Excel needs a Python backend with openpyxl, xlrd and pillow - otherwise the call fails with `Remedy: install uv, or pip install openpyxl xlrd pillow`. The Markdown opens with a `## Sheets` table listing every sheet in workbook order (0-based `#`, `worksheet`/`chartsheet`, size, hidden, chart and image counts, rendered view, CSV link for non-empty worksheets), then one section per sheet: a `Data:` line linking the full-content CSV under `sheets/` for non-empty worksheets, chart metadata from the workbook model, embedded images, an optional rendered view, a preview of at most the first 100 rows x 50 columns, and - only when the preview is truncated - a `Columns:` profile (type, non-empty count, min/max, distinct up to 50). Sizes are the extent of non-empty cells (the `info` handle reports the raw worksheet dimensions instead, which may be larger). Rendered views (`images/<stem>-s<idx>.<fmt>`) are produced for sheets carrying charts or images when LibreOffice is on `PATH`: the workbook is exported one PDF page per sheet and rasterized under a 50 Mpx budget. Any LibreOffice or rasterization failure degrades to `Rendered view: unavailable (<reason>)` and a handle note; it never fails the conversion. Workbooks whose chartsheet drawings carry a zero-size anchor (openpyxl-authored files; Excel-authored files are unaffected) render as a degenerate page and are reported as such. `.xls` gets the inventory, CSVs and previews but no visual detection or rendering.

Worst-case wall time: PDF `warmTimeoutMs (first call) + primaryTimeoutMs + fallbackTimeoutMs`; PPTX adds `sofficeTimeoutMs`; DOCX on the Python path `warmTimeoutMs + primaryTimeoutMs` (success or a terminal child failure), DOCX child exit 1 then LibreOffice `warmTimeoutMs + primaryTimeoutMs + sofficeTimeoutMs + primaryTimeoutMs + fallbackTimeoutMs`, DOCX without a DOCX-capable backend `warmTimeoutMs + sofficeTimeoutMs + primaryTimeoutMs + fallbackTimeoutMs`; Excel `warmTimeoutMs + excelTimeoutMs + sofficeTimeoutMs + fallbackTimeoutMs`. Add `KILL_GRACE_MS` (2000 ms) per kill. There is no cap on image count, image bytes, cell count or workbook memory - deliberately; the per-tier timeouts, the rendered-view pixel budget and `maxOutputBytes` are the bounds.

### Migrating from flat keys

The flat top-level form (`"fastMode": ...` etc. directly under `settings.json`)
is the outdated configuration style. It is legacy-frozen to exactly the four
keys above - `fastMode`, `sessionAutoName`, `swordHeader`,
`providerStallWatchdog` - and will never gain a fifth. To migrate, wrap your
existing keys under `"quiver": { ... }` and delete the flat copies:

```jsonc
// before
{ "fastMode": true }

// after
{ "quiver": { "fastMode": true } }
```

A flat copy keeps resolving (nested wins within a layer, project layer wins
across layers) but every flat legacy key in use is listed in the condensed
settings warning above (`"fastMode" at top level - move under "quiver"`) until
it is moved. Every new pi-quiver setting introduced after this change (for
example `slack`) is nested-only from day one: it has no flat form to fall back
to, and a flat `slack` block is ignored without a warning.

## Claude Code support

`fetch`, `doc_to_md`, and Slack cores are also published through the CLI, so Claude Code and CI can use the same behavior as pi's native tools - without pi ever seeing Claude-only files. Slack is CLI-only in this lane: pi uses native `slack_*` tools, while Claude Code/CI command files inline `npx -y pi-quiver@latest slack post ...` (or a pinned version). Use `post`, `reply`, `dm`, `update`, `delete`, and `pin` for messages, `thread` and `search` to read, `upload` and `download` for files, `cache-refresh` for saved names, and `canvas` to replace a canvas. `--token-from-env` limits credential reads to the process environment; `--dry-run` validates without calling Slack. No Slack plugin skill ships by design; see the [Slack CLI contract and migration](doc/slack.md#cli).

**Exposed:** the `quiver` plugin, served from this repo's `.claude-plugin/marketplace.json`, with three skills: `fetch` (invoked as `quiver:fetch` / `/quiver:fetch`), `doc-to-md` (invoked as `quiver:doc-to-md` / `/quiver:doc-to-md`), and `elevator` (invoked as `/quiver:elevator`, user-invoked only). The `fetch` skill runs `npx -y pi-quiver@latest fetch <url> [flags]` via Bash - full parameter parity with the pi tool (`--method`, `--header`, `--body`, `--raw`, `--timeout-ms`), same GitHub `gh` routing (including failed-step logs on failed runs/jobs), same size gate, same binary-to-temp-file handling. See [doc/fetch.md](doc/fetch.md#claude-code-cli-pi-quiver-fetch) for exit codes and flags. The `doc-to-md` skill is generated at release from its hand-written intro and option schema; it runs `npx -y pi-quiver@<release version> doc-to-md [flags] <path>` with full flag parity and the same handle output. See [doc/doc-to-md.md](doc/doc-to-md.md#cli-pi-quiver-doc-to-md) for exit codes and flags, and [install channels](doc/doc-to-md.md#install-channels) for npm versus marketplace updates.

**Not exposed as plugin skills:** the other pi extensions in this package (`message-timestamps`, `compact-footer`, `session-name`, `sword-header`, `fast-mode`, `provider-stall-watchdog`, `slack`); Slack is available through the CLI instead. The marketplace allowlists only `./skills/fetch`, `./skills/doc-to-md`, and `./skills/elevator`, and the npm tarball never ships `skills/` or `.claude-plugin/` (pi's own `files` allowlist excludes them, and pi's explicit `pi.extensions` manifest makes them invisible to pi's convention-directory auto-discovery either way).

Add the marketplace and enable the plugin in `.claude/settings.json`:

```json
{
	"extraKnownMarketplaces": {
		"pi-quiver": { "source": { "source": "github", "repo": "jjuraszek/pi-quiver" } }
	},
	"enabledPlugins": { "quiver@pi-quiver": true }
}
```

Activates on folder trust.

The generated doc-to-md skill uses the package version at release; the marketplace entry uses that same version so plugin updates track npm releases.

## Development

Deps are peers (`@earendil-works/*`, `@sinclair/typebox`) plus the bundled
runtime deps; install them transiently and run the full check:

```bash
npm install
npm run test:all      # node --test test/*.test.ts  +  tsc --noEmit typecheck
```

`npm test` runs the unit tests alone; `npm run typecheck` runs the type pass.
Both run in CI on ubuntu + windows (`.github/workflows/test.yml`).

## How this fits the platform

pi-quiver is how ground truth gets into an agent's context - real pages, PDFs, docs, cleanly and safely. The other three then coordinate work over it ([pi-cohort](https://github.com/jjuraszek/pi-cohort)), prune it once it's stale ([pi-condense](https://github.com/jjuraszek/pi-condense)), and govern the process end to end ([pi-gauntlet](https://github.com/jjuraszek/pi-gauntlet)).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) - issues follow a Context / Problem / Idea / Acceptance Criteria template; PRs run the [pi-gauntlet](https://github.com/jjuraszek/pi-gauntlet) workflow (one-liners exempt from ceremony, never from keeping docs truthful).

## Support

If this saves you time, consider [buying me a coffee](https://buymeacoffee.com/jjurasszek).

## Release

Published to npm by CI. Pushing a `vX.Y.Z` tag triggers
`.github/workflows/release.yml`, which gates on `tag == package.json`, runs
`npm run test:all`, and publishes with `npm publish --provenance --access
public` via OIDC trusted publishing. **Never run `npm publish` by hand.**

Cut a release with the helper script (also exposed as the project-local
`/release` prompt in `.pi/prompts/` + the `release` skill at `.agents/skills/release/`):

```bash
bash .agents/skills/release/scripts/release.sh propose      # suggest a level
bash .agents/skills/release/scripts/release.sh patch        # or minor / major
bash .agents/skills/release/scripts/release.sh --dry-run patch
```

It promotes the `## Unreleased` CHANGELOG section to `## vX.Y.Z - <date>`,
bumps `package.json`, commits `Release <version>`, runs the tests, creates and
pushes the `vX.Y.Z` tag, then monitors the publish. See
`.agents/skills/release/SKILL.md` for the full flow (`sync-presets --apply`
rewrites same-form `npm:pi-quiver@<old>` pins; git-tag pins are reported for
manual migration).
