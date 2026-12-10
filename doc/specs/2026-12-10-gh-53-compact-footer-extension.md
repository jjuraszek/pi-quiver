# Opt-in compact footer extension

**Ticket:** #53
**Goal:** Provide an opt-in compact Pi terminal footer under `quiver.compactFooter` that replaces Pi's built-in footer, hides the token, cache, and cost prefix by default while preserving context usage, model and thinking level, session name, active Git branch or linked worktree (including mid-session nested or sibling worktrees), and line-3 shared extension statuses cleanly at 48 and 120 columns.
**Amend-grant:** every later spec amendment in this flow (corrected facts, paths, verification lines, and scope, acceptance-criteria, or public-contract edits alike) applies without asking; only a redraw (changed problem statement, component added, removed, or re-bounded) still stops for you, and the grant never stands in for a spec approval.
**Engine:** loop
**Predecessor:** none

## Problem

Pi's built-in terminal footer renders the working directory, Git branch, and session name on line 1, token counts, cache hit rate, session cost, context usage, and right-aligned model and thinking level on line 2, and sorted shared extension statuses on line 3. Pi provides no setting to hide individual fields on that footer. On narrow mobile terminals such as a 48-column Rex viewport on iPhone, the built-in 38-column usage and cost prefix (`↑291k ↓25k R1.7M CH95.4% $1.506 (sub) `) clips context usage to `10.4%/1...` and pushes the active model and thinking level off screen, while line 1 clips the session name and does not distinguish linked worktrees. Separately, when a Pi session starts in a primary checkout and a workflow such as `pi-gauntlet` creates a linked worktree (nested under `.worktrees/<name>` or in a sibling directory such as `../gridstrong-<name>`), Pi's session `cwd` and built-in `FooterDataProvider` stay bound to the primary checkout and `main` rather than showing the active worktree directory and branch.

In this extension suite, grand-total session cost (`Σ$`) and last-message timestamps (`2026-12-10 12:22`) are already published onto line 3 as shared extension statuses (`footerData.getExtensionStatuses()`), and `pi-quiver` ships standalone TUI extensions as opt-in features disabled by default under `quiver.*` in `settings.json`.

### Verified claims and constraints
- Held: Pi's built-in `FooterComponent` (`node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/components/footer.js:149-248`) has no per-field visibility toggle; `ctx.ui.setFooter(factory)` replaces and hides it wholesale and `ctx.ui.setFooter(undefined)` restores it (`types.d.ts:122-130`, `interactive-mode.js:2138-2154`).
- Held: Public extension APIs expose `ctx.cwd`, `ctx.sessionManager.getSessionName()`, `ctx.sessionManager.getBranch()`, `ctx.sessionManager.getEntries()`, `ctx.sessionManager.getLeafId()`, `ctx.model`, `ctx.modelRegistry.isUsingOAuth()`, `pi.getThinkingLevel()`, `ctx.getContextUsage()`, `footerData.getGitBranch()`, `footerData.getExtensionStatuses()`, `footerData.getAvailableProviderCount()`, `footerData.onBranchChange()`, and `pi.events` (`types.d.ts:239-274,1273-1278,1359,1450-1465`, `session-manager.d.ts:178,350`, `model-registry.d.ts:53`, `footer-data-provider.d.ts:34-63`, `event-bus.d.ts:1-10`).
- Held: `pi-quiver` auto-discovers every top-level default-exported file in `extensions/` via `package.json` `pi.extensions: ["./extensions"]` (`test/layout.test.ts:12-18`), validates `quiver.*` config blocks against `QUIVER_CONFIG_KEYS` (`lib/settings-core.ts:35-44`, `test/extension-config.test.ts:58-78`), and gates terminal-only UI components on `ctx.mode === "tui"` because `ctx.hasUI` is also true in RPC mode (`extensions/sword-header.ts:70`, `extensions/message-timestamps.ts:70`, `types.d.ts:242-246`).
- Held: Shared extension statuses (`message-timestamps`, `pi-cohort-grand-total` `Σ$`, pruner) flow through `footerData.getExtensionStatuses()`; this change builds on `doc/specs/2026-11-19-gh-44-message-timestamps-footer-transcript.md` (whose time-format and footer-status-text clauses were superseded by `doc/specs/2026-11-22-footer-timestamp-label-24h.md`) by consuming `getExtensionStatuses()` without altering timestamp or cost producers.
- Corrected: Pi 1.9.0 is installed in this repository (`package.json`, `pi --version`), whereas the ticket scenario mentions Pi 1.5.0; verification runs against Pi 1.9.0 APIs.
- Corrected: Pi 1.9.0 fires `session_start` with `reason: "startup" | "reload" | "new" | "resume" | "fork"` (not a separate `session_switch` hook), plus `session_info_changed`, `model_select`, `thinking_level_select`, `tool_result`, and `session_shutdown` (`types.d.ts:1240-1278`).
- Corrected: `pi-gauntlet` keeps Pi's process `cwd` in the primary checkout (`../pi-gauntlet/skills/gauntlet/worktrees.md:185-206`) and currently publishes no active-worktree event or status (`rg` over `../pi-gauntlet/extensions/` found zero `setStatus` or `events.emit` worktree publications). Showing mid-session worktrees immediately therefore uses passive `tool_result` tracking verified against Git's `commondir`, while also subscribing to the single active-worktree `pi.events` channel (`"workspace:worktree"`, carrying `{ path, branch }` and emitting the primary checkout and its current branch on teardown) aligned with `jjuraszek/pi-gauntlet#215`.
- Not checked: Live Rex terminal on iPhone - checked environment capabilities - not checkable (no live iPhone/Rex device or interactive harness available here; 48-column and 120-column layouts are verified via in-memory ANSI-aware `visibleWidth` renders).
- Implicit dependencies checked: `env -u PI_CODING_AGENT_DIR npm run test:all` and `npm pack --dry-run` tooling (Node v26.13.1, npm 11.20.0, local `tsc`, `esbuild`) - found; LibreOffice (optional CI DOCX path, unrelated to footer) - not found locally; project-local `.pi/settings.json` in this worktree - not found (tests create temp project directories).

Framing: kept

## Acceptance criteria

Ticket #53, Acceptance Criteria, rows verbatim:

- [ ] The compact footer is off by default behind a `quiver.*` setting in `settings.json`, leaving Pi's built-in footer active when unset or disabled; when enabled in an interactive TUI session, it replaces and hides Pi's built-in footer, omitting the token, cache hit rate, and session cost prefix (`↑... ↓... R... CH... $...`) while always displaying context usage (`%/window`, e.g. `10.4%/1.0M`) when context usage is available.
  in-scope
- [ ] A setting under the same `quiver.*` block allows opting back into showing the usage/cost prefix while the compact footer is active (default: hidden), and disabling the compact footer restores Pi's built-in footer.
  in-scope
- [ ] The compact footer renders in two lines and displays the session's working directory, active Git worktree name when inside a linked worktree or Git branch name otherwise when inside a Git repository, session name when set, context usage, active model and thinking level when available, and shared extension statuses when present.
  deviates: render 2 core lines plus an optional 3rd line for shared extension statuses (matching stock Pi's 3-line structure), keeping working directory, worktree/branch, session name, context usage, model/thinking, and shared statuses visible
- [ ] At both 48-column (matching the Rex/iPhone viewport in the screenshot) and 120-column terminal widths, every rendered footer line fits within the terminal width without wrapping or overflowing; in default prefix-hidden mode at 48 columns (e.g. with `10.4%/1.0M`, branch/worktree, session name, and an active model), context usage (`%/window`) is not clipped and the active worktree/branch, session name, and model remain visible instead of being pushed off screen.
  in-scope
- [ ] Outside interactive TUI sessions (non-TUI or headless modes), the extension makes no footer changes and completes without error.
  in-scope

## Legs

### Leg: jjuraszek/pi-quiver
branch: compact-footer
contract:
- create: git worktree add <home> -b <branch>
- home: .worktrees/<name>
- spec-dir: doc/specs
- plan-dir: doc/plans
- verification: env -u PI_CODING_AGENT_DIR npm run test:all && npm pack --dry-run
Rules: AGENTS.md
Rules: AGENTS.core.md
Rules: README.md
Rules: CHANGELOG.md
Rules: doc/fetch.md
Rules: doc/doc-to-md.md
Rules: doc/provider-stall-watchdog.md
Rules: doc/slack.md
Rules: .pi/gauntlet.md
Rules: .agents/skills/release/SKILL.md
Rules: eval/elevator/README.md
scope: AC 1, AC 2, AC 3, AC 4, AC 5
design: Owns `extensions/compact-footer.ts`, `lib/settings-core.ts` (`QUIVER_CONFIG_KEYS`), `test/compact-footer.test.ts`, `test/extension-config.test.ts`, `README.md`, `CHANGELOG.md`, and `AGENTS.md`, delivering the opt-in compact footer, 3-line width-safe rendering at 48 and 120 columns, and mid-session nested/sibling worktree tracking with `pi.events` override.

## Design

### Moving parts
- Remove: none
- Add: `extensions/compact-footer.ts` (default export, `DEFAULT_CONFIG`, `coerce`, `renderCompactFooterLines`, `inspectGitWorktree`, `listLinkedWorktrees`, `extractTouchedPathFromToolResult`, `WorktreeTracker`), `compactFooter` entry in `QUIVER_CONFIG_KEYS` (`lib/settings-core.ts`), `test/compact-footer.test.ts`, registry assertion in `test/extension-config.test.ts`, docs in `README.md`, `CHANGELOG.md`, and `AGENTS.md`

### Settings and registration
Register `"compactFooter"` in `QUIVER_CONFIG_KEYS` (`lib/settings-core.ts`) with no legacy flat fallback (new keys live strictly under `quiver.compactFooter`). Export `DEFAULT_CONFIG: CompactFooterConfig = { enabled: false, showUsagePrefix: false }` and `coerce(raw: unknown): Partial<CompactFooterConfig> | undefined` from `extensions/compact-footer.ts`:
- `true` -> `{ enabled: true }`, `false` -> `{ enabled: false }`.
- Plain object -> validate optional boolean `enabled` and optional boolean `showUsagePrefix`; reject non-boolean values or non-plain objects by returning `undefined` so `resolveConfig` emits a process-deduplicated warning and skips only the malformed layer (preserving any valid inherited settings from an earlier layer, or defaults when none exist).

### Lifecycle hooks (Pi 1.9.0)
The default-exported extension subscribes once per extension instance to `pi.events.on("workspace:worktree", ...)` in the extension factory before `session_start` fires (storing the unsubscribe callback for `session_shutdown`), and registers hooks on `ExtensionAPI`:
- `pi.events` (`"workspace:worktree"`, single active-worktree event carrying `{ path, branch }`, aligned with `jjuraszek/pi-gauntlet#215`):
  - Before `session_start` finishes TUI initialization, retain only the latest valid payload in a pending buffer without mutating tracker or footer state (because `pi.events` does not replay, a producer emitting during `session_start` before this extension's handler runs is not lost). Producer startup emissions should fire after extension listeners subscribe or during `session_start`.
  - Once active in TUI mode (`enabled === true`), apply incoming payloads to `WorktreeTracker` and call `tui.requestRender()` on change.
  - When non-TUI or disabled, ignore events without modifying tracker or footer state.
- `session_start`:
  - First check `if (ctx.mode !== "tui") return;` without touching `ctx.ui.setFooter`, worktree state, or settings resolution (discarding any pending pre-init event).
  - Resolve `quiver.compactFooter` via `resolveConfig(ctx.cwd, "compactFooter", DEFAULT_CONFIG, coerce, (msg) => ctx.ui.notify(msg, "warning"))`.
  - When `config.enabled` is `false`: discard any pending pre-init event and leave `ctx.ui.setFooter` uncalled. Pi's host runtime invokes `resetExtensionUI()` (which restores the built-in footer via `setExtensionFooter(undefined)`) after `session_shutdown` and before reload or session replacement, so a fresh disabled instance leaves Pi's built-in footer active.
  - When `config.enabled` is `true`: reset `WorktreeTracker` for the session, inspect `ctx.cwd` with `inspectGitWorktree` to establish `sessionCommonGitDir`, `sessionPrimaryRoot`, initial linked-worktree state, and the initial same-repo linked-worktree inventory (`listLinkedWorktrees`), apply any pending pre-init `"workspace:worktree"` payload that belongs to this session repo, and call `ctx.ui.setFooter(factory)`.
- `session_info_changed`, `model_select`, `thinking_level_select`: When active in TUI mode, invalidate cached metrics as needed and call `tui.requestRender()` so session name, model, and thinking-level updates redraw immediately.
- `tool_result`: When active in TUI mode and `!event.isError`, feed `event` into `WorktreeTracker` (`write`/`edit` touched-path check or `bash` same-repo linked-worktree inventory diff) and refresh active tracked metadata; if state changes, call `tui.requestRender()`.
- `session_shutdown`: Unsubscribe the `pi.events` listener, stop any metadata refresh timer, clear pending pre-init payload, active `tui` handle, and worktree tracker state.

Inside the `setFooter` factory `(tui, theme, footerData) => Component`:
- Subscribe to `footerData.onBranchChange(() => { tracker.refreshActiveMetadata(); tui.requestRender(); })`.
- Run a bounded background metadata refresh interval (e.g. every 2 seconds, `unref()`'d so it never keeps Node alive) while tracking a non-startup checkout, calling `tui.requestRender()` only when tracked metadata changes.
- Return `{ render(width), invalidate(), dispose() }` where `invalidate()` clears cached derived context/usage metrics and `dispose()` unsubscribes the branch listener, stops the refresh timer, and clears the component's `tui` handle if still current.

### Three-line layout and width budget
The compact footer renders **2 core lines plus an optional 3rd line** (present only when `footerData.getExtensionStatuses().size > 0`), satisfying the adopted AC 3 fields: working directory, active linked worktree name or Git branch, session name, context usage, active model and thinking level, and shared extension statuses (preserving last-message timestamp and `Σ$` cost sum).

All width measurements use `visibleWidth` and `truncateToWidth` from `@earendil-works/pi-tui`, guaranteeing every rendered line has `visibleWidth(line) <= width` with zero wrapping or overflow at 48 columns, 120 columns, and narrow fallback widths.

1. **Line 1 (identity: directory, worktree/branch, session name):**
   - Resolve active location: `explicitSelection` (primary or linked) > `passiveWorktree` > startup `ctx.cwd` (with `inspectGitWorktree` when Pi started directly inside a linked worktree, or `footerData.getGitBranch()` for startup primary checkouts).
   - Format the full directory with `~` replacing `os.homedir()` using platform `path.sep` (`~${path.sep}...`, matching stock Pi).
   - Format the Git badge:
     - Outside a Git repo (`branch === null`, `!detached`, not a linked worktree): omit badge.
     - Primary checkout: `(<branch>)` when on a named branch, `(detached)` when detached, omit when branch is unknown (e.g. `.invalid` ref).
     - Linked worktree (nested `.worktrees/<name>` or sibling `../<repo>-<name>`):
       - Wide path: `<tildeWorktreePath> (wt:<branch>)` when `branch` is known, or `<tildeWorktreePath> (wt:<worktreeName>)` when detached or branch unknown; if `worktreeName !== basename(worktreePath)` and `branch && branch !== worktreeName`, `<tildeWorktreePath> (wt:<worktreeName>:<branch>)`.
       - Narrow path (when full line exceeds `width`): replace `<tildeWorktreePath>` with `<dirBase>` (`path.basename(activePath)`). Let `dedupLabel = branch ?? worktreeName`; when `dirBase === dedupLabel`, shorten the badge to `(wt)` to avoid repeating the name (e.g. `compact-footer (wt) • Add custom footer for #53`); when they differ (e.g. sibling `../gridstrong-fix-auth` on branch `fix-auth`), show `<dirBase> (wt:<branch>)` (or `(wt:<worktreeName>)` when detached).
   - Append ` • <sessionName>` when `ctx.sessionManager.getSessionName()` is non-empty.
   - Width priority when line 1 exceeds `width`:
     1. First shorten the directory from `<tildePath>` to `<dirBase>` (and apply the deduplicated `(wt)` badge when `dirBase === dedupLabel`).
     2. If still over `width`, budget location (`<dirBase>`, separating space, `<badge>`) and session (` • <sessionName>`) separately:
        - When `<sessionName>` is present, reserve `minSessionBudget = 3 + Math.min(visibleWidth(sessionName), 8)` cells (` • `, 3 cells, plus at least 8 cells of the name or the full name if shorter).
        - Allocate `locationBudget = Math.max(0, width - minSessionBudget)` (or `width` when no session name is present) across `<dirBase>` and `<badge>`:
          - Shorten `<dirBase>` with `"..."` before shortening `<badge>`'s label. When `<badge>` is deduplicated `(wt)` (so `<dirBase>` carries the worktree name), keep `<dirBase>` at least `Math.min(visibleWidth(dirBase), 8)` cells so the worktree name stays readable.
          - If `<badge>` still exceeds the remaining location budget, preserve the badge wrapper (`(` / `(wt:` ... `)`) and `"..."` while keeping a readable prefix of the branch or worktree label.
        - Fit `<sessionName>` into the remaining `width - visibleWidth(locationChunk) - 3` cells (guaranteed at least `Math.min(visibleWidth(sessionName), 8)` cells at 48 columns), truncating with `"..."` only if needed.
     3. Apply `truncateToWidth(line1, width, theme.fg("dim", "..."))` only as an ultra-narrow safety clamp (e.g. `width < 20`), never consuming the reserved badge or session-name prefix at 48 columns.

2. **Line 2 (metrics and model/thinking):**
   - **Per-frame caching:** Cache derived context usage (`ctx.getContextUsage()`) and optional usage/cost totals separately inside the footer component, keyed on session identity, `ctx.sessionManager.getLeafId()`, `ctx.sessionManager.getEntries().length`, and `ctx.model?.id` (invalidated on `invalidate()` and relevant lifecycle hooks) so unchanged frames do not repeat session history scans or context projections.
   - **Context usage (`leftCore`):** Read cached `ctx.getContextUsage()`. Omit the field completely when usage is `undefined` or `contextWindow <= 0`. Render `?/<window>` only when `percent === null` and `contextWindow > 0`. Otherwise format `percent` with 1 decimal and `contextWindow` with `k`/`M` suffix (matching Pi's `formatTokens`, e.g. `10.7%/1.0M`), colorized via `theme.fg("error", ...)` when `percent > 90`, `theme.fg("warning", ...)` when `percent > 70`, else `theme.fg("dim", ...)`.
   - **Optional usage/cost prefix (`showUsagePrefix: true` only):** Scan `ctx.sessionManager.getEntries()` (all entries, not just `getBranch()`, matching stock Pi's `getSessionStats()`) and sum `input`, `output`, `cacheRead`, `cacheWrite`, and `cost.total` across `usage`, `assistant` message, `toolResult`, `branch_summary`, and `compaction` entries (skipped completely when `showUsagePrefix` is `false`). Build ordered segments: nonzero `↑<in>`, `↓<out>`, `R<cacheRead>`, `W<cacheWrite>`; `CH<hitRate>%` computed from the latest assistant message's `cacheRead / (input + cacheRead + cacheWrite)` formatted to 1 decimal (`toFixed(1)`), shown only when that latest assistant message has `cacheRead > 0 || cacheWrite > 0`; and nonzero cost `$${cost.toFixed(3)}` with ` (sub)` appended when `ctx.model` is present and `ctx.modelRegistry.isUsingOAuth(ctx.model)` is true.
   - **Model and thinking (`right`):** When `ctx.model` is present, build:
     - `providerPrefix`: `(${ctx.model.provider}) ` only when `footerData.getAvailableProviderCount() > 1`.
     - `modelId`: `ctx.model.id`.
     - `thinkingSuffix`: when `ctx.model.reasoning` is true, read `pi.getThinkingLevel()` (falling back to `ctx.thinkingLevel`); format ` • ${level}` when `level !== "off"` and ` • thinking off` when `level === "off"`.
   - **Width priority on Line 2:**
     - Reserve `leftCore` (`%/window`) in full FIRST in BOTH modes so context usage is never clipped at 48 columns.
     - **Default (`showUsagePrefix: false`):** Reserve `leftCore` in full (for example `10.7%/1.0M` = 10 cells, leaving 36 cells for `right` after 2-space minimum padding). Fit `right` into `availableRight = width - visibleWidth(leftCore) - 2`:
       1. Try `providerPrefix + modelId + thinkingSuffix`.
       2. If wider than `availableRight`, drop `providerPrefix` and try `modelId + thinkingSuffix`.
       3. If still wider than `availableRight`, keep `thinkingSuffix` intact (when `availableRight > visibleWidth(thinkingSuffix) + 4`) and truncate only `modelId` with `"..."`, guaranteeing context usage, a readable model name, AND the thinking level remain visible at 48 columns.
       4. Pad between left and right with `Math.max(2, width - visibleWidth(left) - visibleWidth(right))` spaces when both fit, else 1 space and final `truncateToWidth(..., width)`.
     - **Opt-back (`showUsagePrefix: true`):** Reserve `leftCore` in full first; fit optional prefix segments into `width - visibleWidth(leftCore) - 1` (fitting leading segments or truncating only the prefix before `leftCore`, never clipping `leftCore` at 48 columns), and right-align `right` when space permits (e.g. 120 columns). Apply `truncateToWidth(..., width)` only as an ultra-narrow fallback when `width < visibleWidth(leftCore)`.

3. **Line 3 (shared extension statuses, optional):**
   - Read `footerData.getExtensionStatuses()`. If size is 0, return `[line1, line2]` (2 lines).
   - Sanitize each value by replacing `[\r\n\t]+` and runs of whitespace with a single space and trimming, dropping empty strings.
   - Priority budgeting: reserve full width for `message-timestamps` and `pi-cohort-grand-total` when present before fitting remaining statuses (sorted by key, `a.localeCompare(b)`) into the leftover width. Other statuses (such as `context-prune`) truncate with `"..."` or drop if needed so both the complete timestamp and complete `Σ$` cost sum remain intact at 48 and 120 columns. Join retained segments with `" "` and apply `truncateToWidth(statusLine, width, theme.fg("dim", "..."))` as a final ultra-narrow safety clamp.

### Mid-session worktree tracking (nested and sibling layouts)
Export pure, zero-subprocess Git metadata helpers in `extensions/compact-footer.ts`:
- `canonicalPath(targetPath: string): string`: returns `fs.realpathSync(targetPath)` when the path exists on disk, falling back to `path.resolve(targetPath)` when it does not.
- `inspectGitWorktree(startPath: string): GitWorktreeInfo | null`:
  - Returns `{ worktreeRoot, commonGitDir, isLinkedWorktree, worktreeName, branch, detached }` (with `worktreeRoot` and `commonGitDir` canonicalized via `canonicalPath`), or `null` outside Git.
  - Resolves `startPath` and walks ancestor directories looking for `.git`.
  - If `.git` is a directory: primary checkout (`isLinkedWorktree: false`, `commonGitDir: canonicalPath(dotGit)`, `worktreeRoot: canonicalPath(dir)`, `worktreeName: null`).
  - If `.git` is a file containing `gitdir: <target>`: resolves `gitdir = path.resolve(dir, target)`.
    - If `<gitdir>/commondir` exists and is readable: resolves `commonGitDir = canonicalPath(path.resolve(gitdir, commondirText.trim()))`, sets `isLinkedWorktree: true`, `worktreeRoot: canonicalPath(dir)`, `worktreeName: path.basename(gitdir)`.
    - If `<gitdir>/commondir` is absent (an ordinary separate-Git-dir checkout or submodule gitfile): treats `commonGitDir = canonicalPath(gitdir)` and sets `isLinkedWorktree: false`, `worktreeRoot: canonicalPath(dir)`, `worktreeName: null`.
  - Parses `<gitdir>/HEAD`:
    - `ref: refs/heads/.invalid` (reftable placeholder) -> `{ branch: null, detached: false }` (unknown; never display `.invalid`).
    - `ref: refs/heads/<branch>` -> `{ branch: "<branch>", detached: false }`.
    - 40-hex commit SHA -> `{ branch: null, detached: true }` (keeping detached state separate from `branch`).
  - Works identically for nested worktrees (`.worktrees/<name>`) and sibling worktrees (`../gridstrong-<name>` or any path on disk) because Git writes `.git` gitfiles with a `commondir` pointing to `<primary>/.git` for every linked worktree.
- `listLinkedWorktrees(commonGitDir: string): Map<string, GitWorktreeInfo>`:
  - Scans `<commonGitDir>/worktrees/<name>/gitdir` without subprocesses. For each entry, reads the `gitdir` target (which points to `<worktreeRoot>/.git`), inspects `path.dirname(target)` via `inspectGitWorktree`, keeps entries with `isLinkedWorktree === true` and matching `commonGitDir`, and indexes them by canonical `info.worktreeRoot`. Ignores unreadable or stale entries without throwing.
- `extractTouchedPathFromToolResult(event, cwd): string | null`:
  - For `write` / `edit` tools: reads `event.input.path` (string) and returns `path.resolve(cwd, event.input.path)`.
- `WorktreeTracker`:
  - Holds `sessionCommonGitDir: string | null`, `sessionPrimaryRoot: string | null`, `knownLinkedRoots: Set<string>`, `explicitSelection: WorktreeRecord | null`, and `passiveWorktree: WorktreeRecord | null`, where `WorktreeRecord = { kind: "primary" | "linked"; path: string; branch: string | null; detached: boolean; worktreeName: string | null }` and `path` always stores the canonical checkout root (`info.worktreeRoot`), never a touched child file path.
  - **Session initialization:** Inspects `ctx.cwd` via `inspectGitWorktree`:
    - Sets `sessionCommonGitDir = initialInfo?.commonGitDir ?? null`.
    - Derives `sessionPrimaryRoot`: if `initialInfo?.isLinkedWorktree === false`, uses `initialInfo.worktreeRoot`; if `initialInfo?.isLinkedWorktree === true` and `path.basename(initialInfo.commonGitDir) === ".git"`, checks `primaryCandidate = canonicalPath(path.dirname(initialInfo.commonGitDir))` via `inspectGitWorktree` and stores it when it identifies a primary checkout with matching `sessionCommonGitDir` (otherwise `null`, falling back to `sessionCommonGitDir` validation on explicit primary events).
    - Snapshots `knownLinkedRoots` from `listLinkedWorktrees(sessionCommonGitDir)`.
  - **Explicit single-event contract (`pi.events`, channel `"workspace:worktree"`):**
    - Payload shape: `{ path: string; branch?: string | null }`. Ignores non-object payloads or empty/non-string `path`.
    - Resolves `resolvedPath = path.resolve(ctx.cwd, payload.path)` and inspects `inspectGitWorktree(resolvedPath)` when present on disk.
    - Rejects unrelated repositories: if `info` exists with a different `commonGitDir` than `sessionCommonGitDir`, or if `sessionCommonGitDir !== null` and neither `info?.commonGitDir === sessionCommonGitDir` nor `(sessionPrimaryRoot !== null && canonicalPath(resolvedPath) === sessionPrimaryRoot)`, ignores the event.
    - **Return to primary (teardown / release):** When `info?.isLinkedWorktree === false` (matching `sessionCommonGitDir`) OR `(sessionPrimaryRoot !== null && canonicalPath(resolvedPath) === sessionPrimaryRoot)` (including when a workflow ends with a kept worktree on disk and emits the primary checkout and its current branch), clears `passiveWorktree` and sets `explicitSelection = { kind: "primary", path: info?.worktreeRoot ?? sessionPrimaryRoot ?? canonicalPath(resolvedPath), branch: info?.branch ?? payload.branch ?? null, detached: info?.detached ?? false, worktreeName: null }`. Keeping an explicit primary selection distinct from startup `ctx.cwd` ensures that even when Pi started inside a linked worktree, emitting the primary checkout displays the primary checkout and its live branch (with `payload.branch` as fallback until superseded by live metadata).
    - **Linked worktree activation / rebind:** Otherwise sets `explicitSelection = { kind: "linked", path: info?.worktreeRoot ?? canonicalPath(resolvedPath), branch: info?.branch ?? payload.branch ?? null, detached: info?.detached ?? false, worktreeName: info?.worktreeName ?? path.basename(resolvedPath) }` and clears `passiveWorktree`. `explicitSelection` outranks `passiveWorktree` until a subsequent `"workspace:worktree"` event switches it or returns to primary.
  - **Passive update:**
    - On successful `write` / `edit` (`extractTouchedPathFromToolResult`): if the resolved path lies inside `sessionCommonGitDir`, ignore it (so Git/Gauntlet metadata writes under `<primary>/.git/worktrees/<name>/...` do not look like a return to primary). Otherwise inspect `inspectGitWorktree(touchedPath)`:
      - If `info.isLinkedWorktree === true` AND `sessionCommonGitDir !== null` AND `info.commonGitDir === sessionCommonGitDir`: set `passiveWorktree` using canonical `info.worktreeRoot` and record it in `knownLinkedRoots`.
      - If `info.isLinkedWorktree === false` AND `sessionCommonGitDir !== null` AND `info.commonGitDir === sessionCommonGitDir`: clear `passiveWorktree` (passive return to primary while a linked checkout remains on disk), leaving `explicitSelection` untouched.
    - On successful `bash` (`!event.isError`): re-scan `listLinkedWorktrees(sessionCommonGitDir)` without parsing or evaluating shell text and compare against `knownLinkedRoots`. If exactly ONE new canonical linked worktree root appeared, adopt it as `passiveWorktree`; if zero or multiple new roots appeared (ambiguous), update `knownLinkedRoots` without guessing.
  - **Background metadata freshness (outside `render()`):**
    - `render()` never performs synchronous Git walks; it reads the cached active `WorktreeRecord`.
    - `refreshActiveMetadata()` runs on `tool_result`, `"workspace:worktree"`, `footerData.onBranchChange`, and on the bounded refresh interval while a non-startup checkout is active. All filesystem reads are wrapped so errors never throw.
    - Updates `branch`/`detached` when HEAD changes (returning `true` so the caller calls `tui.requestRender()`).
    - If a tracked checkout (passive or explicit) is confirmed deleted on disk (its root or `.git` disappeared), clears that record and falls back cleanly (to primary or startup `ctx.cwd`) rather than displaying a stale badge.

### Paid or external actions
None. All implementation and verification run locally offline (`env -u PI_CODING_AGENT_DIR npm run test:all` and `npm pack --dry-run`) without credentials, network access, or paid API calls.

## Errors and edge cases

- **Malformed `quiver.compactFooter` setting:** `coerce` returns `undefined`; `resolveConfig` emits each distinct warning once per process (via its module-level warning set) and skips only the malformed layer so inherited valid settings from an earlier layer (such as a valid global `enabled: true` alongside a malformed project layer) stay effective, falling back to `{ enabled: false, showUsagePrefix: false }` when no valid layer sets a value.
- **Non-TUI / headless / RPC sessions:** `if (ctx.mode !== "tui") return;` runs first in `session_start` (before tracker reset or config resolution) and guards `tool_result`, event application, and redraw hooks; `ctx.ui.setFooter` is never called and the extension completes without error.
- **Disabling after active install:** Pi's host runtime runs `session_shutdown`, disposes the previous footer, calls `resetExtensionUI()` (restoring Pi's built-in footer), and starts a fresh extension instance; when `session_start` resolves `enabled: false`, the extension leaves `ctx.ui.setFooter` uncalled so the restored built-in footer stays active.
- **Missing optional data:** Outside a Git repo (`branch === null`, `!detached`), omit the Git badge; on detached HEAD, show `(detached)` for primary checkouts and `(wt:<worktreeName>)` for linked worktrees; treat reftable `.invalid` HEAD refs as unknown rather than displaying `.invalid`; when session name is unset/blank, omit ` • <name>`; when `ctx.getContextUsage()` is `undefined` or `contextWindow <= 0`, omit context usage; when `percent === null` and `contextWindow > 0`, render `?/<window>`; when `ctx.model` is `undefined`, omit the right side; when `model.reasoning === false`, omit the thinking suffix; when `getExtensionStatuses()` is empty, render 2 lines only.
- **Ultra-narrow widths (< 20 cols) and `showUsagePrefix: true` at 48 cols:** Every rendered line passes ANSI-aware `truncateToWidth` so `visibleWidth(line) <= width` always holds with zero wrapping or overflow; in both default and `showUsagePrefix: true` modes at 48 columns, context usage (`%/window`) is reserved in full before optional prefix segments.
- **Competing / unrelated worktrees, ordinary gitfiles, and failed tool calls:** `tool_result` with `isError: true` is ignored; file edits inside a different Git repository (different `commonGitDir`) or outside Git (e.g. `/tmp`) are ignored; ordinary separate-Git-dir or submodule gitfiles without `commondir` are not misclassified as linked worktrees; writes under `commonGitDir` (e.g. `<primary>/.git/worktrees/<name>/...`) do not trigger passive return to primary; ambiguous `bash` runs that create multiple linked worktrees at once are ignored; sibling worktrees (`../gridstrong-<name>`) belonging to the session repo match via `commonGitDir` identically to `.worktrees/<name>`.
- **Removed worktree, metadata read errors, or malformed `pi.events` payload:** Metadata refresh catches filesystem read errors without throwing; deleted tracked checkouts (passive or explicit) whose root or `.git` disappeared clear cleanly instead of rendering a stale badge; malformed or unrelated-repo `"workspace:worktree"` payloads are ignored without throwing; emitting the primary checkout on `"workspace:worktree"` (even when Pi started linked or a linked worktree remains on disk) switches cleanly to the primary checkout.
- **Session reset and startup event ordering:** Every TUI `session_start` (including `reload`, `new`, `resume`, `fork`) resets tracker state, re-inspects `ctx.cwd`, and then applies any valid `"workspace:worktree"` event buffered before `session_start` finished initializing.

## Tests

- Default-off startup leaves `setFooter` uncalled; enabling `quiver.compactFooter` installs custom footer hiding built-in footer and token/cost prefix while keeping `%/window` (AC 1) - `test/compact-footer.test.ts` (`default-off and opt-in prefix-hidden lifecycle`)
- `showUsagePrefix: true` matches stock Pi's `getEntries()` accounting across `usage`, `assistant`, `toolResult`, `branch_summary`, and `compaction` entries (surviving branching/compaction), latest-assistant `CH` with 1 decimal (omitted when no cache reads/writes), 3-decimal nonzero `$`, and `(sub)` via `ctx.modelRegistry.isUsingOAuth()`; disabling follows real host lifecycle (`session_shutdown` + `dispose()`, host reset, fresh disabled startup with zero `setFooter` calls leaving built-in footer active) (AC 2) - `test/compact-footer.test.ts` (`showUsagePrefix opt-back and host-owned disabled restore`)
- 3-line render displays cwd, linked worktree name or Git branch, session name, context usage, active model and thinking level, and line-3 shared extension statuses prioritizing complete `message-timestamps` and `pi-cohort-grand-total` (`Σ$`) alongside realistic `context-prune` status (AC 3 deviation) - `test/compact-footer.test.ts` (`three-line fields and prioritized shared statuses`)
- 48-column and 120-column ANSI-aware `visibleWidth <= width` checks confirming unclipped `10.4%/1.0M` in both default and overflowing read+write `showUsagePrefix: true` modes, individual field visibility for long primary basenames, long sibling worktree names, and long branches (retaining badge + readable session-name prefix + deduplicated worktree basename), visible model and thinking level, and complete timestamp + `Σ$` on line 3 with `context-prune` present (AC 4) - `test/compact-footer.test.ts` (`48-column and 120-column width budgets`)
- Non-TUI (`rpc`, `json`, `print`) sessions never call `ctx.ui.setFooter`, ignore buffered/live worktree events, and complete without error (AC 5) - `test/compact-footer.test.ts` (`non-TUI mode guard`)
- Malformed-only config warns once per process and stays off; valid-global + malformed-project config warns once and preserves inherited global setting; missing optional fields (omitted context when undefined, `?/<window>` when `percent: null` with positive window), detached HEAD (`(detached)` primary, `(wt:<worktreeName>)` linked), `.invalid` HEAD ref, empty statuses (2-line output), ultra-narrow (< 20 col) widths, and cached unchanged renders (verifying repeated unchanged `render()` calls do not re-scan entries or filesystem) - `test/compact-footer.test.ts` (`config layers, missing fields, and render caching`)
- Nested `.worktrees/<name>`, sibling `../<repo>-<wt>`, and ordinary separate-Git-dir (no `commondir`) real Git fixtures (canonicalized with `fs.realpathSync` and using `path.sep`/`path.join` for Ubuntu + Windows portability): starting inside linked worktree, passive `write`/`edit` tracking (storing canonical `worktreeRoot`), passive return on primary-checkout `write`/`edit` while linked worktree stays on disk (excluding writes under `commonGitDir`), passive `bash` inventory discovery on stock variable-based `git -C "$ROOT" worktree add "$ROOT/.worktrees/$NAME" -b "$BRANCH"` without synthetic ready lines (ignoring ambiguous multi-worktree additions), unrelated-repo rejection, deleted-worktree fallback and non-throwing read errors, timer disposal, single-event `"workspace:worktree"` activation, rebind, linked-start -> linked-rebind -> primary-checkout teardown on a non-default primary branch, both startup handler orders (event before and after `session_start`), and malformed-payload safety - `test/compact-footer.test.ts` (`mid-session nested and sibling worktree tracking`)
- `compactFooter` registered in `QUIVER_CONFIG_KEYS` and `extensions/compact-footer.ts` satisfies top-level entry-point layout - `test/extension-config.test.ts`, `test/layout.test.ts`
- Live Rex on iPhone visual verification - none: no live iPhone/Rex device available in this environment; covered by 48-column and 120-column ANSI-aware render assertions in `test/compact-footer.test.ts`

## Documentation impact

Evaluated scout `Docs touched:` candidates (`README.md`, `CHANGELOG.md`) and `AGENTS.md` against `documentation-impact.md`:

- Feature / user-facing docs introduced: none
- Materially amended existing docs: `README.md` (adds `quiver.compactFooter` opt-in setting block, defaults, and the single-event `"workspace:worktree"` contract - clears Operations / tunable parameters and Communication contracts); `CHANGELOG.md` (adds `## Unreleased` bullet for the new `compact-footer` extension per repo contract)
- Derived / memory docs invalidated: `AGENTS.md` (top-level shipped-extension list must include `compact-footer` to prevent router drift)

## Out of scope

- Enforcing a strict 2-line maximum when shared extension statuses are present (cut via AC 3 `deviates:` in favor of 2 core lines plus an optional 3rd line for shared statuses).
- Emitting `"workspace:worktree"` from `pi-gauntlet` (tracked separately in `jjuraszek/pi-gauntlet#215`).
- Rendering a new session cost total (already owned by `pi-cohort`'s `Σ$` status) or duplicating Pi host-internal badges not exposed on `ExtensionContext` (auto-compaction toggle, virtual-model routing arrow, experimental badge).
- Adding extra developer metrics beyond working directory, worktree/branch, session name, context usage, model/thinking, and shared extension statuses, or adding a runtime `/compact-footer` slash command.
- Any code coupling between `pi-quiver` and `pi-gauntlet` or other sibling extensions.
