# Changelog

Format follows sibling pi packages (e.g. [`pi-condense`](https://github.com/jjuraszek/pi-condense/blob/main/CHANGELOG.md)):
one entry per `vX.Y.Z` tag, newest first, terse bullets, dated.

## Unreleased

- `sword-header` accepts optional `image`, `ascii`, `maxWidthCells`, and `maxHeightCells` settings under `quiver.swordHeader` to display a custom local PNG/JPEG/GIF/WebP inline on Kitty/iTerm2 terminals, falling back to a caller-supplied `ascii` art file or the built-in greatsword when inline graphics are unavailable or the image cannot be loaded. (#58)

## v6.22.0 - 2026-12-21

- On compiled Bun hosts such as Pi-Bolt, `fetch` turns web pages into Markdown and `doc_to_md` converts local HTML, extracts PDF text and inspects PDF metadata without Python or a separate `node` on `PATH`. (#56)

## v6.21.0 - 2026-12-16

- `session-name` shows the short session label in Rex tabs without Pi's prefix or working directory. Set `quiver.sessionAutoName.rexTab` to `false` to keep Pi's title.

## v6.20.0 - 2026-12-10

- `compact-footer` adds an opt-in terminal footer (`quiver.compactFooter`, off by default) that omits the token, cache hit rate, and session cost prefix while keeping context usage (`%/window`), active worktree/branch, session name, model/thinking, and shared extension statuses readable at 48-column widths. Set `quiver.compactFooter.showUsagePrefix` to `true` to opt back into the usage/cost prefix; disabling restores pi's built-in footer on the next session. (#53)

## v6.19.0 - 2026-12-03

- The Slack CLI adds `update`, `delete`, `pin`, `upload`, `thread`, `search`, `download`, and `cache-refresh`. Channel and user targets accept names as well as IDs. In `post`, `reply`, and `dm` text, `@name` now mentions a matching workspace user; write `\@name` to keep it literal. During target lookup or cache refresh, the pi tools and the CLI report `unexpected_response` if a parsed channel or user list page they read lacks its list array, a record's name or ID is not a non-empty string, or a paging cursor is present but is not a string. They skip users marked `deleted` without checking their name or ID. A failed mention lookup does not stop the send. The pi tools and the CLI look up channels and users named like object members (such as `constructor`) as names. (#51)

## v6.18.1 - 2026-12-01

- `slack_thread` shows cached authors as `@Display Name` in compact thread lines. Uncached authors keep their user IDs. (#49)

## v6.18.0 - 2026-11-26

- `slack_thread` lists attachment names and file IDs on their message lines. `slack_download` saves one file by ID or Slack file link to a fresh temp folder or a directory you choose. (#47)
- On Windows, `doc_to_md` retries briefly locked staging deletes on Node 24.21.0 or later in the 24.x line and on Node 26.8.0 or later, so timed-out PDF conversions can fall back to text extraction. On older supported Node versions, the first locked delete fails the conversion.

## v6.17.1 - 2026-11-22

- `message-timestamps` shows times as `2026-11-22 15:24` (`YYYY-MM-DD HH:mm`, local time zone, same for every system language) in the footer and the transcript. The footer no longer prefixes the time with `last message`.

## v6.17.0 - 2026-11-20

- `message-timestamps` shows the newest saved message's local date and time in pi's shared terminal footer by default. Set `quiver.messageTimestamps.transcript` to `true` for dim time lines after prompts and settled runs, or use `/timestamps` to change either display for the current session. (#44)

## v6.16.4 - 2026-11-19

- `slack_search` and `slack_thread` compact text renders `<@U...>` as `@Display Name` when the user is in the name cache, and a labeled `<!subteam^S...|@handle>` as `@handle`. A `rich_text` `usergroup` element renders as `<!subteam^S...>` instead of `[usergroup]`. Uncached user tokens keep their original spelling and optional label; uncached `rich_text` users render as `<@ID>`. Literal text, code, raw output, and structured results keep Slack's tokens. (#42)

## v6.16.3 - 2026-11-17

- `fast-mode` applies to a custom provider entry whose `baseUrl` host is `api.anthropic.com`, not only to pi's built-in `anthropic` provider. Proxy providers stay excluded. (#41)

## v6.16.2 - 2026-11-15

- `fast-mode` covers every model in Anthropic's fast-mode availability table: Claude Fable 5.2 and Mythos 5.2 join Opus 5.5, Opus 5, and Opus 4.8. The `fast-mode-2026-02-01` beta header goes only to Opus 5 (research preview) and Opus 4.8 (deprecated), the two models Anthropic still requires it on; Fable 5.2, Mythos 5.2, and Opus 5.5 get `speed: "fast"` alone and keep the `anthropic-beta` header pi built. Opus 5.5 previously got the header through the `claude-opus-5` prefix, which dropped pi's `message-threads-2026-08-12` beta and cost a rejected first attempt on every request. Cost correction stays 2x, checked against the rate card for all five models. (#40)

## v6.16.1 - 2026-11-09

- doc_to_md result and option enums share one declaration in `lib/`, so members cannot drift between TypeScript types and tool schemas. (#38)

Published to npm as `pi-quiver` (`pi install npm:pi-quiver`). Pushing a
`vX.Y.Z` tag triggers `.github/workflows/release.yml`, which publishes to npm
via OIDC trusted publishing. The release helper at
`.agents/skills/release/scripts/release.sh` cuts the tag; CI publishes.

## v6.16.0 - 2026-11-08

- Typed results: `doc_to_md`, `fetch`, `slack_thread`, and `slack_search` declare `outputSchema` and return `structuredContent` to codemode scripts, without changing direct-call text or CLI output. Slack reads keep pagination metadata alongside inline message arrays or a separate JSON spill file.
- Script-only refresh: `slack_cache_refresh` is callable as `await tools.slack_cache_refresh({})` from codemode scripts, not as a direct model tool. Pi's `channel_not_found` hint names that call; the CLI instead asks callers to check the channel ID and token-user membership. These host APIs require Pi 0.99.0 or later.
- Description diet: `slack_post` and `slack_update` no longer repeat formatting guidance in `description`; it stays in `promptGuidelines`, with the native-list example last. `doc_to_md` keeps only call-shaping sentences in its tool description and uses compact `toolHelp` for `pages`, `outputDir`, `words`, `ocrMode`, and `hideAnnotations`; `pi-quiver doc-to-md --help` and the generated Claude Code skill keep the long form. `test/tool-descriptions.test.ts` pins per-tool declaration ceilings using the host's own codemode renderer and asserts the default-mode catalog lists every non-direct tool.

- Dependencies move to current: `jsdom` ^31, `unpdf` ^2.1, `turndown` ^7.2.5 at runtime; `@earendil-works/pi-*` ^1.5.0, TypeScript ^7, `@types/jsdom` ^30, `@types/node` ^26.6 for development. `engines.node` is `^24.15.0 || >=26.0.0` (the intersection of `unpdf` 2's `>=24` and `jsdom` 31's `^22.22.2 || ^24.15.0 || >=26`); the README install section states the floor; the README watchdog section is verified against Pi 1.5.0.

## v6.15.2 - 2026-11-03

- `/elevator` and `/quiver:elevator` ask for a PM elevator talk in prose instead of five numbered answers, with a short-answer release valve. The checkout-only `eval/elevator/` target replays the body through pi-gauntlet at commit `d0a2cadacf20cd4b530ae651fcd2b536cbea07ad` (`--root` support and runner-owned judge).

## v6.15.1 - 2026-11-03

- `doc_to_md`: keep the pages that carry pictures when the bundle and the child's temp directory sit on different volumes. `os.replace()` cannot cross volumes (Windows `WinError 17`), which failed the whole page and reported it as both failed and empty; the move now falls back to copy-and-unlink. The image-link rewrite also registers the cwd-relative form pymupdf4llm emits, so a temp dir under the cwd no longer fails the call with "unexpected image reference in output". (#34)

## v6.15.0 - 2026-10-30

- Add the pi `/elevator` prompt and user-invoked Claude Code `/quiver:elevator` skill for outcome-first explanations and frank judgment, with optional free-text input that defaults to the prior discussion when omitted. (#32)

## v6.14.3 - 2026-10-29

- `slack`: exclude deactivated users from cache refreshes and live name lookups so matching names resolve only to active users.

## v6.14.2 - 2026-10-20

- `session-name`: the default naming prompt asks for a PR's referenced ticket in both the session name and tab label, for example `PR#123 for A-123`; user naming rules still override the built-ins.

## v6.14.1 - 2026-10-19

- Bot-identity `pi-quiver slack post|dm|reply` accepts text up to Slack's 40,000-unit hard limit; the 4000 headline limit stays for user announce posts. (#30)

## v6.14.0 - 2026-10-19

- `pi-quiver slack`: adds `post`, `reply`, `dm`, and full-document `canvas` replacement through the shared Slack core, with user/bot credentials, headline-plus-thread detail, multi-line bot posts, `--no-unfurl`, DM `--blocks-file`, env-only `--token-from-env`, network-free `--dry-run`, and one-line results including structured exit-4 `error=` codes for retry safety. Claude Code and CI use the CLI directly; no Slack plugin skill ships. (#30)

## v6.13.2 - 2026-10-08

- `provider-stall-watchdog`: a `before_provider_request` that arrives while a tool is executing no longer arms the first-event deadline. Pi >= 0.86 prompt-cache warming (`cacheWarming: "streaming"`, the default) re-sends the captured request about 270s into a long tool call with the extension hooks attached; that request emits no `message_start`, so the watchdog aborted the run `firstEventMs` later and SIGTERMed every running subagent (exit 143). Real provider requests never start mid-tool.

## v6.13.1 - 2026-10-08

- `pi-quiver` CLI: SIGTERM/SIGINT/SIGHUP now kill the detached doc-to-md converter group (python, raster worker, soffice) before exiting with 128+signo; before, a signal-killed CLI orphaned the converter because the `exit` hook does not run on signal death. Library behavior inside pi is unchanged.

## v6.13.0 - 2026-10-06

- `doc_to_md` / `pi-quiver doc-to-md`: `quiver.docToMd.ocrMaxPages` (default 10, settings-only) caps the pages one call OCRs. `ocrMode: "all"` rejects a larger distinct-page selection before any work (CLI exit 2), counting merged ranges without expanding them; textless mode OCRs the first `ocrMaxPages` textless pages and lists the rest as `ceilingStopped` with the `pages` to rerun. Integer settings now require safe integers. (#29)

## v6.12.0 - 2026-10-06

- `/rebase-worktree [base]` prompt template (pi only, `prompts/`): rebases the current worktree onto `origin/<base>` (default `main`), resolves conflicts inline, runs only the tests covering the resolved files, never pushes.

## v6.11.0 - 2026-10-02

- `doc_to_md`: textless PDF pages holding one eligible full-page image deliver the embedded stream without re-encoding; the handle prints `Native-Images:` and tool details / CLI JSON carry `nativeImages` (#27).
- `doc_to_md`: native probing, PDF page renders, and textless-page inline OCR run in a spawned raster worker with per-job budgets; a toxic page becomes a `Failed pages` note instead of failing the conversion when other pages succeed (#27).
- `doc_to_md`: the render ceiling rises from 16 to 50 Mpx; clamped PDF renders add Notes and report effective `pageImages[].dpi` plus `requestedDpi` (#27).
- `doc_to_md`: `hideAnnotations` / `--hide-annotations` hides PDF annotations and form widgets on renders and lets annotated scans use native delivery; default runs keep their painted render (#27).
- `doc_to_md`: `.done` markers retain native-image and clamp metadata for completed pages across primary-tier failure and fallback; corrupt metadata does not discard completed images (#27).

## v6.10.0 - 2026-10-02

- `doc_to_md`: new per-call `words` option (`--words`; not settable) writes `<stem>.words.json` - per selected PDF/image page, every text-layer word and every word inline OCR recognized in the same run, with display-space bbox (points; source pixels for images) and `source` `text`/`ocr`. Under `--ocr-mode all` each sidecar gets `ocr/<stem>-pNNN.words.json`. Never triggers OCR; Markdown, page stats and OCR outcome are unchanged. Handle gains `Words:`, `--json` gains `wordsPath`, `wordsReason`, `wordsErrors`, `ocr.wordSidecars`; `--info --words` is a usage error (#28).
- `doc_to_md`: `--help` and the generated skill list every bundle artifact under `Bundle layout` (#28).

## v6.9.0 - 2026-10-01

- `doc_to_md`: every conversion that goes through the Python PDF tiers (PDF, PPTX, `.doc`, DOCX via LibreOffice) writes `<stem>.pages.json` (per-page `chars`, `images`, `imageCoverage`) and the handle prints `Page-Stats:`; CLI `--json` gains `pageStats`, `pageStatsPath`, `ocrDir`. The unpdf tier writes no stats (#26).
- `doc_to_md`: new per-call `ocrMode` (`--ocr-mode textless|all`). `all` forces OCR on an explicit `pages` selection in a second, kill-capped Python child and writes `ocr/<stem>-pNNN.md` sidecars; the Markdown stays byte-identical to the same selected-page call without OCR. Refused without `--ocr`, without explicit pages, or on non-PDF/PPTX/DOC inputs (exit 2); missing Tesseract data is a hard error. The `OCR:` line names written, no-text, failed, budget-stopped, killed and not-attempted pages, with the exact `--pages` to re-run for budget-stopped and not-attempted pages (#26).
- `doc_to_md`: `--help` and the generated `skills/doc-to-md/SKILL.md` end with the two-pass OCR usage block (#26).

## v6.8.0 - 2026-10-01

- `session-name`: opt-in automatic naming starts in the background after three completed model/tool rounds. Shorter runs start a non-blocking attempt at run end; initial generation is best-effort with a 30-second local deadline and no automatic retry per session activation.

## v6.7.1 - 2026-10-01

- `slack_post`/`slack_update` explain native Slack representations for skill-required formatting, with complete readable fallback; otherwise plain content stays plain.
- `slack_post` announcements carry native blocks in the detail reply without upload fallback and preserve structured detail in JSON for existing-thread recovery.

## v6.7.0 - 2026-09-30

- README: `swordHeader` note on why pi's built-in logo flashes before the sword appears and how `quietStartup` removes it.
- `doc_to_md` keeps embedded images on text-bearing PDF pages when OCR is enabled; only textless pages run OCR.
- Changed: the OCR handle says `no text on pages <ranges>` rather than counting pages without recognized text.
- `.xlsm` uses the Excel route (macros ignored) with an aggregated `preview truncated: ...` note; `.doc` uses LibreOffice -> PDF and reports `Degraded:`; `.msg`/`.eml` convert email bodies and stage attachments.
- `pageImages` / `--page-images` writes selected page renders to `pages/` and adds a `Pages-Dir:` handle line; Word auto-numbering labels are computed on the mammoth path with a non-blocking `Numbering:` fallback.
- Zero-byte input fails at the boundary with `empty file: <path>`. `--json` prints structured conversion or info data; `--pages ""` selects all pages.
- Changed: same-stem collisions write `<stem>-2.md` instead of failing with `Output exists`, with a `renamed to <stem>-2 (<stem>.md exists)` note (or a held-lock note when only the lock exists).
- Changed: the managed Python venv is `doc-to-md-venv-v4` with pinned `extract-msg==0.56.1`.
- Changed: the Claude Code `skills/doc-to-md/SKILL.md` is generated from the option schema and pins `pi-quiver@<release version>` instead of `@latest`; the marketplace `version` follows the npm version. DOCX without explicit breaks reports `Page-Count: 1 (no explicit page breaks) - no page markers; cite by Outline line`.

## v6.6.0 - 2026-09-29

- `doc_to_md` converts local `.html`/`.htm` (markdownify; Readability-free Turndown fallback) with local and `data:` images copied into the bundle and remote images kept as links.
- `doc_to_md` accepts `.png .jpg .jpeg .tif .tiff .bmp .gif`; the image is copied into the bundle.
- Pages without a text layer now keep a page picture on both Python tiers (a scanned PDF used to convert to nothing).
- Opt-in OCR: `ocr` (default `false`) and `ocrLanguage` (default `eng`) tunables, `--ocr`/`--no-ocr`; needs Tesseract language data (optional OS dependency). A small-image gate and a time budget keep OCR from eating the primary timeout; the handle's `OCR:` line reports what ran.
- DOCX tables with `|` in a cell now render as `\|` instead of breaking the table; code blocks with a `language-*` class keep their fence language.

## v6.5.0 - 2026-09-29

- `doc_to_md` converts DOCX directly in the Python child (mammoth -> markdownify, python-docx text fallback) instead of LibreOffice -> PDF: heading styles survive as `#` headings, hyperlinks and footnotes are kept, pictures land under `images/` (#24). DOCX page semantics change: only author-inserted page breaks become `--- end of page.page_number=N ---` markers, `Page-Count` is suffixed `(explicit page breaks, not printed pages)` / `(no explicit page breaks)`, `pages` selects those segments and is rejected on a break-less file, and DOCX that falls back to LibreOffice (no DOCX-capable Python, or both DOCX engines failed) is marked degraded with `(LibreOffice pagination)` and rejects `pages`. LibreOffice is now optional for DOCX and still required for PPTX. Backend probe gains a `DOCX` line and pins `mammoth==1.13.0`, `markdownify==1.2.3`, `python-docx==1.2.0`; the managed venv moves to `doc-to-md-venv-v3` and the older venvs are removed after the first successful build.
- `doc_to_md` handle: the `Outline` gains a `p<N>` page column (the page whose marker closes each heading's segment) for every format that emits page markers, and prints `Outline: none` when the Markdown has no headings. DOCX `info` returns core properties and a heading TOC with segment pages, or `TOC: none (no heading styles found)`.

## v6.4.0 - 2026-09-28

- provider-stall-watchdog: per-model threshold overrides via a `models` map on `quiver.providerStallWatchdog` - glob keys like `lmstudio/*` override `firstEventMs`/`warningMs`/`recoveryMs` for matching models, so slow local servers get patience without raising the global defaults (#18).

## v6.3.1 - 2026-09-25

- `provider-stall-watchdog` recovers again on pi >= 0.86 ([#23](https://github.com/jjuraszek/pi-quiver/issues/23)): pi's session abort now fences the run so its retry loop never runs after a watchdog abort; the watchdog omits the aborted attempt from the model's context at `turn_end` and re-drives the request itself via a hidden custom message after pi's backoff, honoring pi's `retry.enabled` / `retry.baseDelayMs` / `retry.maxAgentDelayMs` live and the existing `maxStallRetries` cap. Print/json await the backoff; TUI/RPC show `Retrying (n/m) in Ns... (Esc to cancel)` in the status bar on the timer path. In TUI, Esc, a new prompt, a tree switch, or compaction cancels the pending retry; RPC cancels on a new prompt, not Esc. Behavior guide: `doc/provider-stall-watchdog.md`. Dev dependencies on `@earendil-works/*` move to `^0.87.1`.

## v6.3.0 - 2026-09-16

- `session-name` Herdr sink claims any numeric tab label (optionally behind one `* `) at any position instead of only the label equal to the tab's live position, so tabs reordered before the first auto-name - or after a `/new` restore - get named; the claim resets at every `session_start` (`/new`, resume, fork behave like a fresh process) and a tab that reverts to a bare number is re-claimed on the next turn. The extension never writes a digits-only label (`1234` -> `#1234`) and the naming prompt asks for `PR 1234` / `issue 123` / `ticket ABC-123` over a bare ID.

## v6.2.0 - 2026-09-15

- `slack_thread` flattens Block Kit blocks in its default rendering (blocks joined by ` / `, `[<type>]` for unknown types) and gains an opt-in `raw: true` mode returning thread messages as a pure JSON array for `slack_update` round-trips; both modes go through the existing size gate. (#21)

## v6.1.0 - 2026-09-15

- `slack`: tokens also resolve from a fixed per-user file - `$XDG_CONFIG_HOME/pi-quiver/.env` or `~/.config/pi-quiver/.env` (Linux/macOS), `%APPDATA%\pi-quiver\.env` (Windows) - after process env, the repo `.env`, and the primary checkout's `.env`. Every rung now falls through when it lacks the key; a repo `.env` holding only the bot token no longer blocks the user token. Breaking: an unreadable `.env` at any rung propagates the raw filesystem error instead of collapsing to `missing_token`; the `missing_token` message now lists every checked path (#22).
- `slack`: every `channel` parameter accepts `@name` or a user ID (`U...`/`W...`) and targets that person's DM - `resolveChannel` opens it via `conversations.open` (needs `im:write`; `slack_thread` DM reads need `im:history`) and tools echo the resulting `D...`. Cached display/real-name aliases are trusted only after a `slack_cache_refresh` snapshot (#20).

## v6.0.1 - 2026-09-13

- `session-name` Herdr sink tolerates herdr-ntfy-notify's armed marker: exactly one leading `* ` on the live label no longer counts as a human rename, is preserved on every rename and on the shutdown restore, and its removal keeps the claim (#19).
- `release.sh <level>` promotes the CHANGELOG `## Unreleased` section to `## vX.Y.Z - <date>` and commits it with `package.json` in the single `Release X.Y.Z` commit; a missing or empty section fails the run. New CONFIG field `CHANGELOG_HEADING`.
- Release skill and `/release` prompt: a user instruction naming the level is the approval - no proposal step or re-confirmation; bundled follow-ups run after `verify`.
- AGENTS.md rewritten to always-on essentials plus routing; shared core bumped to v3.
- Added `.pi/gauntlet-overrides.md` (`tracker: github`, release path, write-gate carve-out for user-named writes).

## v6.0.0 - 2026-09-10

- doc_to_md (Excel, breaking): `maxCellsPerSheet` is removed from the tool schema, CLI (`--max-cells-per-sheet`), and `quiver.docToMd` settings; a leftover key is reported by the settings lint. Sheet indices are now 0-based workbook positions covering worksheets and chartsheets, so embedded-image files move from `<stem>-s1-<n>.*` to `<stem>-s0-<n>.*` and `SheetInfo.index` is rebased.
- doc_to_md (Excel): the Markdown opens with a `## Sheets` inventory (kind, size, hidden, chart/image counts, rendered view, CSV link); every non-empty worksheet's full content is exported to `sheets/<stem>-s<idx>-<slug>.csv`; the in-Markdown preview is capped at 100 rows x 50 columns and, when truncated, followed by a per-column profile (type, non-empty, min/max, distinct). Chartsheets and embedded charts are listed with type, title, and series refs.
- doc_to_md (Excel): sheets carrying charts or images get a rendered view (`images/<stem>-s<idx>.<fmt>`) when LibreOffice is on `PATH` - one PDF page per sheet via `calc_pdf_Export` `SinglePageSheets`, rasterized by a new PyMuPDF `render-pages` child under a 16 Mpx budget. Any soffice or render failure degrades to `Rendered view: unavailable (<reason>)` plus a handle note; the conversion never fails. `.xls` keeps inventory/CSV/preview but has no visual detection.
- doc_to_md: handle prints `Sheets-Dir` when CSVs were written; `info` lists chartsheets with kind and chart/image counts. Bundle overwrite now removes only this stem's owned-pattern files in `images/` and `sheets/`.

## v5.5.0 - 2026-09-10

- doc_to_md: rewrite primary-PDF image links correctly on Windows.
- slack: optionally resolve the user token through a credential command on every user-identity tool call, with a configurable timeout in seconds, allowing running pi sessions to use replaced credentials without leaking secrets on command failure or falling back to stale env tokens.

## v5.4.0 - 2026-09-10

- Settings: one condensed `pi-quiver settings` warning (each distinct message
  once per process) lists flat legacy keys in use, unknown `quiver.<block>`
  names, and unknown fields inside
  known blocks, with accepted names inline; unknown keys fall back to defaults.
  Replaces the separate non-object-`quiver` and flat+nested-duplicate sentences;
  a flat legacy key alone now warns (still honoured). Accepted names are the
  exported `QUIVER_CONFIG_KEYS` registry in `lib/extension-config.ts` (#14).
- Settings warnings from `fast-mode`, `session-name`, and `slack` reach stderr
  when no UI is bound (print/json modes) instead of being dropped by the no-op
  headless `notify`.
- doc_to_md: the coercer no longer warns about unknown `quiver.docToMd` keys (the
  settings lint does); the `pi-quiver` CLI reader warns about them itself.

## v5.3.0 - 2026-09-09

- doc_to_md: results are now a bundle on disk (`<stem>.md` + `images/`, temp dir
  or `outputDir`) plus a bounded handle (paths, page count, outline,
  diagnostics) - Markdown is never returned inline; `read` the `Saved-To` file.
  The former 32KB inline/spill size gate is gone (#13).
- doc_to_md: `info` mode (page count, metadata, TOC or sheet inventory),
  optional 1-based `pages` selection, canonical `--- end of page.page_number=N ---`
  separators on every tier, images always extracted with relative links.
- doc_to_md: three terminable child tiers - pymupdf4llm -> PyMuPDF per-page text
  (degraded, marked) -> unpdf worker only when no Python backend; each spawn is
  tree-killed on its own timeout; backend discovery bounded by one absolute
  `warmTimeoutMs`; managed venv moves to `doc-to-md-venv-v2` with openpyxl,
  xlrd and pillow pinned alongside pymupdf4llm.
- doc_to_md: direct `.xlsx`/`.xls` conversion to per-worksheet matrices
  (formulas + cached values, merged/hidden/truncation disclosed, sheet images).
- doc_to_md: one option descriptor table drives the tool schema, the new
  `quiver.docToMd` settings block (per-call > settings > deprecated
  `PI_DOC_TO_MD_*` env > default) and the CLI (`pi-quiver doc-to-md [flags]`,
  `--help`, exit codes 0/1/2). `scripts/pdf_to_md.py` replaced by
  `scripts/doc_to_md.py`; `unpdf` bumped to ^1.8.1.
- Tests: synthetic PDF/DOCX/PPTX/XLSX/XLS fixtures, uv/soffice-gated integration
  suite; CI installs uv and LibreOffice.

## v5.2.4 - 2026-09-08

- doc_to_md: build the LibreOffice `-env:UserInstallation` value with
  `pathToFileURL()` instead of `file://` + raw path. A profile dir with a
  space (or a Windows drive path) produced an invalid URI, soffice aborted,
  and every DOCX/PPTX conversion failed (#12).

## v5.2.3 - 2026-09-04

- `fast-mode`: fix `400 fallbacks: Extra inputs are not permitted` on OAuth/subscription auth with fallback-capable models (`claude-opus-5` on pi 0.84.x). The 5.2.2 beta probe imported `@earendil-works/pi-ai/api/anthropic-messages.lazy`, which pi's extension loader does not alias for installed packages, so it always failed in real installs and the static beta list dropped `server-side-fallback-2026-07-01` while pi kept `fallbacks` in the body. Probe now imports the aliased `@earendil-works/pi-ai/compat`; the static fallback also adds the fallback beta whenever `model.compat.allowedFallbackModels` is non-empty.

## v5.2.2 - 2026-09-03

- fast-mode: discover pi's `anthropic-beta` list at request time by probing
  pi-ai's request assembly (capturing fetch, zero network) instead of
  rebuilding it from a fixed list - fixes 400 "fallbacks: Extra inputs are
  not permitted" on `claude-opus-5` (#11). Probe failure degrades to the
  previous static header.

## v5.2.1 - 2026-09-02

- sword-header: clip each header line to the terminal width in `render(width)` (ANSI-aware `truncateToWidth`, hard clip). Fixes a hard crash (`Rendered line N exceeds terminal width`) in terminals/panes narrower than 80 columns.

## v5.2.0 - 2026-09-01

- session-name: sync the session name to the Herdr tab label (`herdrTab`, default true within the opt-in `quiver.sessionAutoName`). Claim-once - only a tab still on its default numeric label is adopted; manual renames always win. Restores the default label on shutdown; crash leaves the last label (rename by hand to recover).

## v5.1.0 - 2026-09-01

- `slack`: optional `policyPath` config injects a repo policy file into the system prompt every turn (`<slack-policy source="...">`); a missing/unreadable/empty file degrades to a `status=` block plus one deduped warning, tools stay fully usable either way (#9). `slack_post`/`slack_update` now resolve `@name` mentions to `<@U...>` (cache-first, one batched `users.list` live pass), leaving unresolvable names literal and reported via `unresolved mentions: ...` plus `details.unresolvedMentions`. The name cache gained an optional per-user `email` field and a file-level `snapshot_at` marker (set only by a full `slack_cache_refresh`, gating whether an alias match can be trusted straight from cache); `slack_cache_refresh`'s result line now reports an email/user ratio with a missing-scope hint. `slack_post` gained `unfurl_links`/`unfurl_media` params, applied to the headline and inline detail leg (never the upload stub), omitted when unset so Slack's default stands; `slack_update` has no equivalent (`chat.update` has no unfurl argument). See [doc/slack.md](doc/slack.md).

## v5.0.0 - 2026-08-29

- **New opt-in `slack` extension** (#7): eight `slack_*` tools (search, thread, post, update, delete, pin, upload, cache refresh) for context-safe Slack search/threads/posting. Dual `user`/`bot` token identities resolved per call from process env or the repo's `.env`, never cross-identity fallback. Workspace-keyed channel/user name->ID cache with a repo-overridable `cachePath`. Fetch-style output size gating on search/thread reads. `slack_post`'s `thread_body` (no `thread_ts`) posts a transactional headline+thread announce - oversized detail bodies upload as a file - with a documented recovery path on delivery failure. OFF by default; nested-only `quiver.slack` config, no legacy flat form. See [doc/slack.md](doc/slack.md).

## v4.5.0 - 2026-08-29

- Settings resolution: every pi-quiver setting is now read from an optional `"quiver"` root object in `settings.json` (`quiver.<key>`), grouping the four legacy flat keys (`fastMode`, `sessionAutoName`, `swordHeader`, `providerStallWatchdog`) plus any future key. The flat top-level form keeps working, but only for those four legacy keys - it is frozen there and never extended to new settings. Within a layer, `quiver.<key>` wins over flat `<key>` by presence; malformed values and flat/nested duplicates now emit a warning instead of resolving silently.

## v4.4.0 - 2026-08-26

- doc_to_md: backend ladder now tries a system Python >= 3.12 with `pymupdf4llm` importable, then a one-time managed venv (bootstrapped at the version pin into a per-OS cache dir) between the existing `uv` and `unpdf` rungs. Data plane extracted to pi-free `lib/doc-to-md-core.ts`; new `pi-quiver doc-to-md <path>` CLI subcommand and `doc-to-md` Claude Code skill. `uv`/`soffice` detection is now spawn-based (Windows-correct). The bundled Python conversion script is now resolved from the package root, fixing a path bug that broke it under the bundled CLI.

## v4.3.0 - 2026-08-25

- fetch: GitHub Actions job URLs (`.../actions/runs/<runId>/job/<jobId>`, singular `/job/` as GitHub's UI produces) now route through `gh run view --job <jobId> --repo <slug>`; plural `/jobs/<id>` paths still fall back to plain HTTP. Both run and job fetches now make a best-effort second `gh run view ... --log-failed` call and append its output under a `## Failed step logs` heading; when nothing failed, the run is still in progress, or logs have expired, the call yields no section and behavior is unchanged (summary-only).

## v4.2.0 - 2026-08-20

- fetch: data plane extracted to `lib/fetch-core.ts`; new `pi-quiver fetch` CLI (esbuild-built `dist/` bin) with full parameter parity; Claude Code skill + plugin marketplace (`quiver:fetch` via `npx -y pi-quiver@latest`). pi tool behavior unchanged.

## v4.1.1 - 2026-08-17

- **`session-name`: fix silent auto-naming failure on GitHub Copilot business/enterprise accounts.** Those credentials pin requests to an account-specific endpoint (`auth.baseUrl` from `getApiKeyAndHeaders`); the naming call ignored it and hit the catalog's individual endpoint, failing with `421 Misdirected Request` and leaving sessions unnamed. The naming request now mirrors pi's own request path and prefers the credential's endpoint.

## v4.1.0 - 2026-08-14

- **`session-name`: configurable naming policy** (#5). New `sessionAutoName` keys: `rules` (house conventions appended to the naming prompt, later rules win), `deny` (literal case-insensitive phrases stripped from every name, loose interior whitespace so `"acme corp"` also catches `AcmeCorp`), and `revisitFirstTurn`/`revisitEveryTurns` (re-derive the name once those round-trip counts are crossed; default `0` = off, each revisit is one short LLM call). Machine-generated names are replaced when stale; human-set names only get a non-blocking suggestion notification. Name provenance and cadence persist across resume. Revisits run detached and only after the agent has fully settled, so automated multi-turn runs (chains, workflows) are never renamed or delayed mid-flight.

## v4.0.1 - 2026-08-04

- **Trimmed `fetch`/`doc_to_md` system-prompt guidelines that duplicated the tool descriptions** (~200 tokens). The two additive bits (degraded-result fidelity warning, grep-the-spilled-file guidance) moved into the tool descriptions; `promptGuidelines` dropped from both tools.

## v4.0.0 - 2026-08-04

- **BREAKING: extension sources moved out of the package root** into `extensions/`; the shared config helper moved to `lib/extension-config.ts` (#4). If you disabled an extension through `pi config`, the stored filter (e.g. `-fast-mode.ts`) no longer matches any path and the extension will load again - re-disable it, or update the entry to `extensions/fast-mode.ts`. Hand-written `!fast-mode.ts` entries in `settings.json` are unaffected.
- **Local-checkout invocation changed:** `pi -e <path>/fetch.ts` is now `pi -e <path>/extensions/fetch.ts`.
- No behaviour change in any extension; `pi.extensions` is now a single directory entry and typecheck flags moved into `tsconfig.json`.

## v3.4.1 - 2026-08-04

- **`fast-mode` now corrects reported `usage.cost` to true 2x fast pricing for Opus 4.8/5** (statusline, persisted cost, and pi-cohort `Σ$` per load order) (#6).
- **Documented Anthropic stall-retry activation.** A session trace confirmed Pi's existing 2/4/8-second exponential backoff was active and that the watchdog retained the retry budget resolved when its extension instance started. Local `retry.maxRetries: 5` now takes effect after a fresh session or explicit reload, with no watchdog cooldown, resubmission path, or runtime code change.

## v3.4.0 - 2026-07-30

- **`provider-stall-watchdog`: new `firstEventMs` tier (default 20s) fast-fails a request that never streams.** A pre-first-event deadline is armed at every provider request and cleared by the first assistant `message_start`; on expiry the request is aborted and converted to a retryable error, cutting recovery for an unresponsive request from ~240s to ~22s (detection + Pi's 2s backoff). Previously only the 240s mid-stream `recoveryMs` timer caught this case.
- **Widened activation.** The `firstEventMs` tier arms in every mode (`tui`, `print`, `json`, `rpc`) and from every origin, including extension-triggered turns that never emit `before_agent_start`; activation is now lazy inside `before_provider_request`, so the `input` and `before_agent_start` handlers are gone. The mid-stream `warningMs`/`recoveryMs` tier stays TUI-only - an unattended abort discards billed output tokens with nobody reading the warning. Headless runs report on stderr via `console.warn` (never stdout, which `json` mode uses for its protocol).
- **Behaviour change: `maxStallRetries: 0` is now valid** and means "detect and stop, never auto-retry" - it previously failed validation and disabled the extension. When unset, `maxStallRetries` inherits the layered `retry.maxRetries` including an explicit `0`, matching Pi's own `?? 3` instead of silently resolving 0 to 3. Both tiers share the one budget.
- **Abort-hang escalation.** After any watchdog abort a fixed 10s deadline announces that the provider connection is unresponsive if the request never terminates; any post-abort stream event re-arms it, so a straggler followed by a wedge still escalates. It reduces the hang, it cannot force the provider to stop - undici's `headersTimeout`/`bodyTimeout` (pi's `httpIdleTimeoutMs`, default 300s) stay the backstop.
- **Config is read once per session,** on the first provider request, instead of per prompt. Editing `settings.json` mid-session - including repairing an invalid block that disabled the extension - now requires a session restart.
- **`"providerStallWatchdog": false` now works.** The boolean shorthand the README already documented was rejected as "must be an object"; it is now accepted as `{ "enabled": <bool> }`, matching `swordHeader`, `fastMode`, and `sessionAutoName`. Previously harmless (the warning was TUI-only), the widened activation above would otherwise have printed a config error to stderr on every headless run.

## v3.3.2 - 2026-07-30

- **`fast-mode` supports Claude Opus 5.** Added `claude-opus-5` to the model prefix allowlist (fast mode API mechanics are identical to Opus 4.8: `speed: "fast"` + `fast-mode-2026-02-01` beta; compat verified identical in pi-ai 0.82.1, so `buildBetaHeader`'s OAuth-only preservation still holds).

## v3.3.1 - 2026-07-19

- **`provider-stall-watchdog`: bounded multi-stall retry via `maxStallRetries`.** Each semantic stall converts to a retryable error until the budget is exhausted; previously only the first stall retried, so a longer provider outage forced manual resubmission (observed stuck streams recover in seconds on a fresh request). Default = layered `retry.maxRetries` (Pi default 3); explicit config wins; positive integer, fails closed. A successful assistant turn resets the counter, mirroring Pi's retry loop.
- **Watchdog notices moved to the main window.** The silence warning is now a `notify(..., "warning")` transcript line instead of a bottom status-line entry; the status-line integration is removed. Recovery notices report the attempt as `(used/max)`.

## v3.3.0 - 2026-07-17

- **`provider-stall-watchdog`: opt-in semantic-silence recovery.** Policy D warns after configured silence, aborts the first semantic stall, and offers it once to Pi's existing retry loop; a second stall stops without another watchdog retry. OFF by default.
- **Human-TUI boundary.** Arms only for confirmed human interactive TUI runs; JSON, RPC, print, and subagent runs are excluded by activation rather than environment or session lineage.
- **Compatibility and fallback.** Verified against Pi 0.80.10. Automatic continuation requires enabled Pi retry with remaining capacity; disabled, exhausted, or incompatible retry leaves the request stopped for manual resubmission. Pending steering and follow-ups return to the editor and are excluded from automatic continuation; invalid merged watchdog configuration fails closed.

## v3.2.0 - 2026-07-12

- Add `fast-mode` extension: opt-in Anthropic fast mode for Claude Opus 4.8 (`speed: "fast"` payload + `fast-mode-2026-02-01` beta header), controlled via `fastMode` settings key, `--fast` flag, and `/fast [on|off|status]`. OFF by default. Preserves OAuth identity betas. Requires pi bundling `@earendil-works/pi-coding-agent` >= 0.80.5 (the `before_provider_headers` hook).

## v3.1.2 - 2026-07-07

- **`fetch` routes GitHub Actions run URLs through `gh`.** `github.com/{owner}/{repo}/actions/runs/{id}` URLs are served by `gh run view {id} --repo {owner}/{repo}` and returned through the existing size gate with a `Source: gh run view ...` header, alongside the existing issue/PR/repo routing. Only the bare run URL routes; deeper paths (`.../runs/{id}/jobs/{jobId}`, `.../actions/workflows/{file}`) fall back to HTTP. Falls back silently when `gh` is absent/unauthenticated/errors; `raw=true` forces the rendered page.

## v3.1.1 - 2026-07-05

Branding, funding, and gallery preview. No behavior change.

- **Logo + pi.dev gallery preview.** Repo-root `pi-quiver.png` (640x640), shown in the README and wired as `pi.image`.
- **Buy Me a Coffee funding.** `funding` in `package.json`, `.github/FUNDING.yml`, and a README badge.
- Rewrote `description`; added `docx`, `pptx` keywords.
- Fixed stale sibling references: README `pi-superpowers` -> `pi-gauntlet`; this CHANGELOG's format note `pi-context-prune` -> `pi-condense`.

## v3.1.0 - 2026-07-04

- **`fetch` auto-routes GitHub URLs through the `gh` CLI.** `github.com` issue,
  PR, and repo-root URLs are served by `gh issue|pr view --comments` /
  `gh repo view` and returned through the existing size gate, tagged with a
  `Source: gh ...` header. Falls back silently to the HTTP path when `gh` is
  absent, unauthenticated, or errors; `raw=true` forces the rendered page. No
  new npm dependencies. `gh` is documented as an optional runtime binary in the
  new README Prerequisites section.

## v3.0.1 - 2026-07-04

- **`release.yml` posts GitHub Release notes.** A new `release-notes` job (`needs: publish`, `contents: write`) extracts the CHANGELOG section matching the pushed tag with `awk` and publishes it as the GitHub Release body via `gh release create` (falling back to `gh release edit`). No LLM or API key; only `github.token`.

## v3.0.0 - 2026-07-02

- **Distribution moved from git-tag pins to npm, and the package renamed
  `pi-essentials` -> `pi-quiver`.** Installed with `pi install npm:pi-quiver`
  instead of `git:github.com/jjuraszek/pi-essentials@<tag>`. This is a breaking
  change to the install mechanism and package name only; extension behavior is
  unchanged. Existing git-tag-pin consumers migrate their `settings.json` entry
  to `npm:pi-quiver@<version>` (stale `pi-essentials` pins are flagged by
  `release.sh sync-presets`).
- **Tag-triggered CI publish.** New `.github/workflows/release.yml` publishes
  `npm publish --provenance --access public` via OIDC trusted publishing when a
  `v[0-9]+.[0-9]+.[0-9]+` tag is pushed, gated on `tag == package.json` and
  `npm run test:all`. New `.github/workflows/test.yml` runs unit tests +
  typecheck on ubuntu + windows for every push and PR.
- **`release.sh` rewritten** to the shared pi-* skeleton (propose / current /
  patch / minor / major / verify / sync-presets); only its CONFIG header is
  repo-specific. It bumps + tags + pushes and lets CI publish; it never runs
  `npm publish`. `sync-presets` reports old git-tag pins for manual migration
  and bumps same-form `npm:` pins under `--apply`.
- **`package.json`:** added `author`, `engines.node >=20`, a `files` allowlist
  (ships the runtime `.ts`, `scripts/pdf_to_md.py`, `types/`, docs), expanded
  `keywords`, `peerDependenciesMeta` (peers optional), a `test:all` script, and
  `devDependencies` for the peers + type packages so CI runs offline of a pi
  host. `typecheck` now runs via `npx tsc` (was `bun x tsc`). Bundled runtime
  deps (`jsdom`, `@mozilla/readability`, `turndown`, `turndown-plugin-gfm`,
  `unpdf`) stay in `dependencies` and ship in the tarball.
- **Docs:** `README`, `AGENTS.md`, the release skill, and `/release` prompt
  updated to the npm model; added README Development section. Removed the stale
  `.npmignore` (superseded by the `files` allowlist).

## v2.0.2 - 2026-06-28

- **`session-name`: fix auto-naming silently never running.** Two bugs compounded into zero auto-named sessions:
  - **Env-key auth was rejected.** `generateName` bailed on `!auth.apiKey`, but `ModelRegistry.getApiKeyAndHeaders` resolves keys with `includeFallback: false` — so a key that lives only in the environment (e.g. `ANTHROPIC_API_KEY`, the common case with no stored provider credential) returns `ok: true` with `apiKey: undefined`. The bail discarded that path even though `complete()` resolves the env key itself via `withEnvApiKey`/`getEnvApiKey`. Now only bails on `!auth.ok`, and forwards `auth.env`.
  - **Fragile `complete` import.** `complete` is re-exported from the pi-ai package index in older builds but only from the `/compat` subpath in newer ones; the static `import { complete }` aborted extension load entirely (taking the manual command with it) whenever the installed pi-ai used the other layout. Now resolved lazily at call time, trying the index then `/compat`.

## v2.0.1 — 2026-06-18

- **`session-name`: keep the Ghostty tab in sync with the session name.** Pi owns the OS terminal title (OSC 0, `pi - <name> - <cwd>`) and rewrites it on every name change and session switch, clobbering our short OSC-2 tab label. The extension now re-asserts the tab label at the start of every turn (`turn_start`) — the only hook that fires after pi's writer on a session swap — so the tab and the session name move together. Self-heals when the name is changed outside the extension (re-derives the label from the new name) and reflects names on reload as well as resume. No behavior when OFF (default).

## v2.0.0 — 2026-06-16

- **New `session-name` extension.** Names work sessions; **OFF by default**.
  - **Manual `/session-name [name]`** sets or prints the session name; always available regardless of config. A manual name suppresses later auto-naming.
  - **Automatic naming (opt-in):** after the first agent turn, asks the current model for a 3-6 word session title + 1-4 word tab label and applies both, once per session, never overwriting an existing name. Also re-applies the tab label when a named session is resumed.
  - **Ghostty tab rename** via OSC 2, fired only when the active terminal is really Ghostty (`TERM_PROGRAM=ghostty` / `TERM=xterm-ghostty` / `GHOSTTY_*` dir env) and stdout is a TTY.
  - **Config `sessionAutoName`** in `settings.json` (`{ "enabled": bool, "ghosttyTab": bool }` or boolean shorthand); project `.pi/settings.json` overrides the global layer. The global `settings.json` is located via pi's `getAgentDir()` (honours `PI_CODING_AGENT_DIR`), so it resolves correctly when installed as a git-tag-pinned package — replacing the previous `import.meta.url` heuristic that only worked for in-tree `extensions/` files.
  - **Cost:** when enabled, one extra short LLM call per session (low reasoning effort), once. When OFF (default): no model calls, no terminal writes.
- **New `sword-header` extension.** Replaces the TUI startup logo with a theme-colored ASCII greatsword; **OFF by default**, installed only when enabled via `settings.json` (`swordHeader: true` or `{ "enabled": true }`). `/builtin-header` restores the built-in header at runtime. TUI-only (no-op under `-p`).
- **New runtime dependency:** `@earendil-works/pi-ai` (peer; matches the host pi runtime).
- **New shared module `extension-config.ts`:** `getAgentDir()`-based global + project `.pi/settings.json` layering (`resolveConfig`), used by both `session-name` and `sword-header`.

## v1.0.0 — 2026-06-15

- **New `doc_to_md` extension.** Converts a local PDF/DOCX/PPTX to Markdown.
  - **Primary engine `pymupdf4llm`** (high fidelity) run as an arms-length subprocess via `uv run --with pymupdf4llm==<pin> --python 3.14` — no project venv, wheel fetched into uv's cache on first use, Python pinned to 3.14. Warmed once per process (generous install budget, then a short per-document budget).
  - **Fallback engine `unpdf`** (pure JS) when `uv` is absent, the warm probe fails, or a conversion times out. Degraded output is marked and carries a `Fallback-Reason:`.
  - **DOCX/PPTX** convert to PDF via headless LibreOffice (`soffice`, isolated per-call profile) then through the same PDF pipeline; missing `soffice` errors office inputs only. Spreadsheets/other formats out of scope.
  - **Size-gated** like `fetch` (≤ 32 KB and ≤ 1000 lines inline, else spill to `${TMPDIR}/pi-doc-to-md/` with a preview).
  - **Config via env vars:** `PI_DOC_TO_MD_PYMUPDF_VERSION` (default `1.27.2.3`), `PI_DOC_TO_MD_WARM_TIMEOUT_MS` (120000), `PI_DOC_TO_MD_CONVERT_TIMEOUT_MS` (60000), `PI_DOC_TO_MD_SOFFICE_TIMEOUT_MS` (120000).
  - **AGPL note:** PyMuPDF/pymupdf4llm are AGPL-3.0; no code is shipped (uv fetches the wheel at runtime) and it runs as a separate subprocess, keeping pi-quiver MIT.
- **`fetch`:** map OOXML content types (`...wordprocessingml.document`, `...presentationml.presentation`) to `.docx`/`.pptx` so fetched office docs are saved with the correct extension for the `fetch` → `doc_to_md` chain.
- **New runtime dependency:** `unpdf`. Optional system binaries `uv` and `soffice` are detected at runtime.

## v0.2.0 — 2026-06-03

- **Content routing rewrite.** `fetch` now classifies responses by type and routes them:
  - **HTML → Markdown:** Mozilla Readability extracts main content (strips nav/boilerplate), Turndown converts to Markdown with GFM plugin (pipe tables, fenced code, ATX headings). Page title becomes `#` heading.
  - **Binary (images, PDFs, archives, fonts, audio/video):** Streamed untouched to `${TMPDIR}/pi-fetch/` without decoding. NUL-byte sniff in first ≤64 KB detects mislabeled payloads. Download cap raised to **50 MB**. Returns file path only, no preview.
  - **Text / JSON:** Pretty-printed (JSON: 2-space indent). Inline gate tightened to **≤ 32 KB and ≤ 1000 lines**; larger content spills to file with preview + grep-able Markdown headings. Parsable download cap remains **1 MB**.
- **Truncation notes:** Parsable content over 1 MB notes truncation; binary over 50 MB notes truncation.
- **Parameters:** `raw=true` skips HTML→Markdown and JSON pretty-printing (still subject to size gate).
- **New runtime dependencies:** `jsdom`, `@mozilla/readability`, `turndown`, `turndown-plugin-gfm`. Pi installs them automatically via git tag pin.

## v0.1.0 — 2026-06-02

- Initial release. Extracts the personal `fetch` extension out of the per-profile
  `~/.pi/agent*/extensions/` dirs into a versioned, tag-pinned package.
- **`fetch` context hygiene:** bodies over 50 KB or 2000 lines are written to
  `${TMPDIR}/pi-fetch/` and returned as a preview + file path instead of being
  inlined whole. Small bodies are returned inline unchanged. Download stays
  capped at 1 MB. Prevents a single fetch from flooding the context window.
