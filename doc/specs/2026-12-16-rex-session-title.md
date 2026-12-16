# Rex Tab Title Sync for `session-name`

**Goal:** Remove Pi's hardcoded `π - ` terminal-title prefix in Rex TUI by adding an idiomatic, default-on `rexTab` sink to `extensions/session-name.ts` that writes the session's derived 1-4 word tab label via Pi's `ctx.ui.setTitle` API.
**Amend-grant:** every later spec amendment in this flow (corrected facts, paths, verification lines, and scope, acceptance-criteria, or public-contract edits alike) applies without asking; only a redraw (changed problem statement, component added, removed, or re-bounded) still stops for you, and the grant never stands in for a spec approval.
**Engine:** loop
**Predecessor:** none

## Problem

Under the Rex terminal emulator, `extensions/session-name.ts` renames Pi sessions accurately, but every Rex tab in the sidebar still shows `π - <sessionName> - <cwd>` next to the Pi app icon.

Checked claims (verified against the worktree and installed Pi 1.10.0 runtime):

- **Held:** Pi's built-in title writer (`node_modules/@earendil-works/pi-coding-agent/dist/config.js:491`, `dist/modes/interactive/interactive-mode.js:926-934`, `node_modules/@earendil-works/pi-tui/dist/terminal.js:479-483`) writes OSC 0 `π - <sessionName> - <cwdBasename>` (or `π - <cwdBasename>` when unnamed) at startup, on session switch, and on every `session_info_changed`, with no Pi setting to disable `APP_TITLE`.
- **Held:** Pi exposes `ctx.ui.setTitle(title)` to extensions (`interactive-mode.js:2259`, `types.d.ts:136`), calling the same sanitized `ProcessTerminal.setTitle` (OSC 0) path that Rex already reflects in `rex block call title` (`"π - Remove pi prefix in Rex TUI - pi-quiver"` with `owner.name = "node"`).
- **Held:** `extensions/session-name.ts:162-173,272-278,480-513` only overrides the terminal title when `isGhosttyActive()` is true; with Rex's environment (`TERM_PROGRAM=rex`, `TERM=xterm-256color`, `REX_BLOCK=block:...`) and `isTTY=true`, `isGhosttyActive` returns `false`, so no override runs.
- **Held:** `extensions/session-name.ts:658-674` (`session_info_changed`) does not re-sync the tab title after Pi's built-in `/name` unless `cfg.deny` rewrites the name, and `interactive-mode.js:1784` runs `updateTerminalTitle()` after `bindExtensions` awaits all `session_start` handlers and `extendResourcesFromExtensions` (`agent-session.js:2835-2846`, `runner.js:828-851`); on `/reload`, `resetExtensionUI()` calls `updateTerminalTitle()` before `session.reload()` (`interactive-mode.js:5634`), and on Windows (`win32`) the startup update check can also call `updateTerminalTitle()` late (`interactive-mode.js:957-969`). `turn_start` (`session-name.ts:679-683`) catches up on the next turn.
- **Held:** `lib/settings-core.ts:26-47` and `extensions/session-name.ts:58-109` register every `quiver.sessionAutoName` key in `QUIVER_CONFIG_KEYS` (enforced by `test/extension-config.test.ts:60-66`), and `coerce` maps boolean shorthand across `enabled` and its sink toggles.
- **Not checked:** Rendering a replacement OSC 0 title on a live interactive Rex desktop tab (`stdout.isTTY` is undefined in non-interactive bash subshells and live terminal mutation was skipped during read-only recon; Rex displaying Pi's OSC 0 `setTitle` output is confirmed via `rex block call title`).

Framing: kept - upstream Pi hardcodes `APP_TITLE = "π"` with no opt-out setting, so overriding the title via Pi's public `ctx.ui.setTitle` API inside `extensions/session-name.ts` is the right layer in `pi-quiver`.

## Acceptance criteria

Drafted from the design, no ticket rows:

- [ ] Under Rex (`TERM_PROGRAM=rex` or non-empty `REX_BLOCK` on a TTY in TUI mode) with `rexTab` enabled (default `true`), auto-naming, `/session-name`, revisit renames, and `turn_start` re-assertion call `ctx.ui.setTitle` with the session's derived 1-4 word tab label (deny-filtered, `#N` for bare numbers) without Pi's `π - ` prefix.
  in-scope
- [ ] When a user renames a session via Pi's built-in `/name` (`session_info_changed`) with `sessionAutoName.enabled: true` and `rexTab: true`, the Rex tab title updates immediately to the derived tab label without waiting for `turn_start`; when `enabled` is `false`, `session_info_changed` remains a no-op.
  in-scope
- [ ] When resuming or reloading an already-named session (`session_start`) with `enabled: true` and `rexTab: true` in an eligible Rex TUI context, `session-name` schedules a best-effort deferred unref'd timer after `session_start` returns to re-assert the Rex tab title (with `turn_start` restoring the short label if Pi writes after the timer), verifies that activation and the reflected session name still match before writing, and cancels any pending timer on `setName`, non-echo `session_info_changed` (including clears), `turn_start`, a subsequent `session_start`, or `session_shutdown`.
  in-scope
- [ ] Manual `/session-name` updates the Rex tab title when `rexTab` is `true` even if `enabled` is `false`, while unnamed sessions, whitespace-only labels, non-TUI modes (`mode !== "tui"`), `hasUI: false`, missing `ui.setTitle`, non-TTY stdout, non-Rex environments (including empty `REX_BLOCK`), and `rexTab: false` produce zero `ctx.ui.setTitle` calls.
  in-scope
- [ ] `quiver.sessionAutoName.rexTab` defaults to `true`, is registered in `QUIVER_CONFIG_KEYS.sessionAutoName` with zero unknown-key lint warnings, follows boolean shorthand (`sessionAutoName: true/false`), ignores non-boolean values so the preceding config layer stays intact (with `true` as the base default), and operates independently of `ghosttyTab` and `herdrTab`.
  in-scope

## Legs

### Leg: jjuraszek/pi-quiver
branch: rex-session-title
contract:
- create: git worktree add <home> -b <branch>
- home: .worktrees/<name>
- spec-dir: doc/specs
- plan-dir: doc/plans
- verification: env -u PI_CODING_AGENT_DIR npm run test:all
Rules: AGENTS.md
Rules: README.md
Rules: CHANGELOG.md
Rules: doc/fetch.md
Rules: doc/doc-to-md.md
Rules: doc/provider-stall-watchdog.md
Rules: doc/slack.md
Rules: .pi/gauntlet.md
Rules: .agents/skills/release/SKILL.md
Rules: AGENTS.core.md
scope: AC 1, AC 2, AC 3, AC 4, AC 5
design: Owns `extensions/session-name.ts`, `lib/settings-core.ts`, `test/session-name.test.ts`, `test/extension-config.test.ts`, `README.md`, and `CHANGELOG.md` delivering the `rexTab` sink, Rex detection, immediate `/name` and post-`session_start` re-assertion, and config registration.

## Design

### Architecture and idiomatic Rex integration

`session-name` retains the session name as the single source of truth and fans its derived 1-4 word `currentTabLabel` (from `TAB` or `toTabLabel(applyDenyList(..., cfg.deny))`) out to three independent, default-on sinks:

- **Ghostty** (`ghosttyTab`, raw OSC 2 via `process.stdout.write`) - unchanged.
- **Herdr** (`herdrTab`, socket CLI via `lib/herdr-tab.ts`) - unchanged.
- **Rex** (`rexTab`, Pi's public `ctx.ui.setTitle` API, which emits sanitized OSC 0 through `ProcessTerminal.setTitle`) - new.

Using `ctx.ui.setTitle(clean)` is the idiomatic Rex integration: Rex's sidebar displays the pane's OSC title (`block.title`, attributed to `owner: { pid, name: "node" }`) automatically unless overridden by a manual window rename. Routing through `ctx.ui.setTitle` avoids spawning `rex` CLI subprocesses, strips control characters via `ProcessTerminal`, works over SSH from Rex (`TERM_PROGRAM=rex` without `$REX_BLOCK`), never touches the user's Rex session label (`rex session rename`) or manually renamed Rex window labels (`rex window rename`), and requires no `session_shutdown` restore because the shell reclaims its OSC title when Pi exits.

### Detection, helpers, and data flow

- `export function isRexActive(env: NodeJS.ProcessEnv = process.env, isTTY: boolean = Boolean(process.stdout.isTTY)): boolean`: returns `false` when `!isTTY`; otherwise returns `env.TERM_PROGRAM === "rex" || Boolean(env.REX_BLOCK)`.
- `titleSetter(ctx)`: internal helper returning `ctx.hasUI && typeof ctx.ui?.setTitle === "function" ? ctx.ui.setTitle.bind(ctx.ui) : undefined`.
- `renameRexTab(label, enabled, mode, setTitle)`: internal helper that returns immediately unless `enabled`, `mode === "tui"`, `setTitle` is defined, and `isRexActive()` is true; trims `label` and calls `setTitle(clean)` when non-empty.
- **Auto-naming, `/session-name`, and revisits**: `setName` clears any pending `startupTitleTimer`, calls `pi.setSessionName(clean)` (which synchronously triggers Pi's `updateTerminalTitle()` writing `π - <clean> - <cwd>` once `subscribeToAgent` has bound after startup), computes `currentTabLabel`, then calls `renameGhosttyTab`, `renameRexTab`, and `syncHerdrTab`. Because `renameRexTab` executes after `pi.setSessionName`, `ctx.ui.setTitle(currentTabLabel)` immediately overwrites Pi's `π - ` title on post-startup renames. `startInitial` captures `setTitle = titleSetter(ctx)` alongside `mode` and `notify` so background completion uses the originating session's UI safely under the existing `activation` guard.
- **Built-in `/name` (`session_info_changed`)**: After confirming the event was external and `cfg.enabled` is true, clear any pending `startupTitleTimer`. If the session name was cleared (`!current`), reset `lastSyncedName` and `currentTabLabel` and return. Otherwise record human authorship; if `cfg.deny` changes the name, `setName` runs as before (now with `titleSetter(ctx)`), and if `cfg.deny` makes no rewrite, update `lastSyncedName` and derive `currentTabLabel = toTabLabel(current)`, then call only `renameRexTab` so Rex updates immediately without waiting for `turn_start` while leaving Ghostty's existing deny-rewrite and `turn_start` behavior unchanged.
- **Resumed/reloaded sessions (`session_start`)**: On startup and session switch, Pi's `rebindCurrentSession` awaits `bindCurrentSessionExtensions()` - which sequentially awaits every extension's `session_start` handler (`runner.js:828-851`) and `extendResourcesFromExtensions` (`agent-session.js:2835-2846`) - before calling `subscribeToAgent` (`interactive-mode.js:1780`) and `updateTerminalTitle()` (`interactive-mode.js:1784`). On `/reload`, `handleReloadCommand` calls `resetExtensionUI()` (`updateTerminalTitle()`) at `interactive-mode.js:5634` before `session.reload()` emits `session_start`, and on Windows (`win32`) Pi's startup package-update check can also call `updateTerminalTitle()` late (`interactive-mode.js:957-969`). When `session_start` reflects an existing non-empty session name, capture `identity = activation`, `mode = ctx.mode`, `setTitle = titleSetter(ctx)`, and the reflected `name` before awaiting `setName` (which awaits Herdr socket I/O). After `await setName(...)` resolves, verify `activation === identity`, verify the reflected name still matches the current session name, capture a non-blank `label = currentTabLabel?.trim()`, and arm `startupTitleTimer = setTimeout(..., 0)` (calling `startupTitleTimer.unref?.()`) only when the Rex sink is eligible (`cfg.rexTab && mode === "tui" && Boolean(setTitle) && isRexActive() && Boolean(label)`). Inside the timer callback, re-verify `activation === identity` and that the session name still matches the captured name before calling `renameRexTab(label, cfg.rexTab, mode, setTitle)` without reading the old `ctx`. The timer is best-effort: if a later-loaded handler yields to async I/O so Pi writes after the timer (or on Windows's late update check), `turn_start` recovers the short label. `clearStartupTitleTimer()` runs at the start of `session_start`, in `setName`, on non-echo `session_info_changed` (including clears), in `turn_start`, and in `session_shutdown`.
- **Turn re-assertion (`turn_start`)**: `syncTab` clears `startupTitleTimer`, re-derives `currentTabLabel` if the session name drifted, and re-asserts both `renameGhosttyTab` and `renameRexTab`, serving as the recovery point if Pi overwrote the Rex title after `startupTitleTimer`. Unnamed sessions remain untouched until named.

### Moving parts

Remove: none.

Add:
- `lib/settings-core.ts`: add `"rexTab"` to `QUIVER_CONFIG_KEYS.sessionAutoName`.
- `extensions/session-name.ts`:
  - Add `rexTab: boolean` to `Config`, `DEFAULT_CONFIG` (`rexTab: true`), and `coerce` (boolean shorthand sets `rexTab: raw`; object branch reads `typeof o.rexTab === "boolean"`).
  - Export `isRexActive`.
  - Add internal `titleSetter`, `renameRexTab`, `startupTitleTimer`, and `clearStartupTitleTimer`.
  - Thread `setTitle` through `setName`, `syncTab`, `startInitial`, `session_start`, `session_info_changed`, `turn_start`, `agent_settled`, and `/session-name`.
  - In `session_info_changed`, clear `startupTitleTimer` on non-echo changes, reset `lastSyncedName` and `currentTabLabel` when the name is cleared, and when `cfg.deny` makes no rewrite on a non-empty name, derive `currentTabLabel` and call only `renameRexTab` (no Ghostty dispatch).
  - In `session_start`, capture `identity`, `mode`, `setTitle`, and the reflected name before awaiting `setName`, gate `startupTitleTimer` creation on eligibility (`cfg.rexTab`, `mode === "tui"`, `setTitle` defined, `isRexActive()`, non-blank captured label) plus post-await identity/name verification, and re-verify identity and name inside the timer callback without reading the old `ctx`.
  - Document `rexTab` in the file header comment and align the nearby `lastSyncedName` title re-assertion comment with the revised startup and turn behavior.
- `test/session-name.test.ts`:
  - Extend `extensionHarness` to expose `titles: string[]` via `ctx.ui.setTitle` and set `rexTab: false` in the harness default settings so existing non-Rex tests remain isolated when `node --test` runs inside Rex; keep the existing named-resume zero-timer assertion green under that default.
  - Add `withRexEnv` helper (saving/restoring `TERM_PROGRAM`, `REX_BLOCK`, and `process.stdout.isTTY`); set `herdrTab: false` in Rex-only tests and use the existing fake Herdr socket for combined-sink tests so forcing TTY mode cannot reach a live Herdr socket.
  - Update `coerce` boolean-shorthand expectations to include `rexTab`, and test layered fallback (global `rexTab: false` plus malformed project value preserves `false`).
  - Add tests covering `isRexActive`, Rex tab sync across auto-name, `/session-name` (including `enabled: false`), built-in `/name` (`session_info_changed`, confirming no extra Ghostty write before `turn_start`), revisits, resumed `session_start` deferred re-assert (final title with host write before timer, yielding later handler letting host write after timer followed by `turn_start` recovery) and timer cancellation (including external clear before timer fires), `turn_start`, non-TUI/`hasUI: false`/missing `setTitle`/unnamed/empty gating, and `rexTab` independence from `ghosttyTab` and `herdrTab`.
- `README.md`: document `rexTab` (default `true`) in the `quiver.sessionAutoName` settings example and prose, and mention Rex alongside Ghostty and Herdr in the `session-name` extension overview.
- `CHANGELOG.md`: create the `## Unreleased` section and add a bullet for Rex tab-title support in `session-name`.

### Paid or external actions

None. All unit, lint, and type checks run locally via `env -u PI_CODING_AGENT_DIR npm run test:all`.

## Integration

- Use the read-only `rex block call title` in a live Rex pane after rename and named resume to confirm the short label and report it separately from the headless checks; if a live pane is unavailable, record the result as unverified.

## Errors and edge cases

- **Non-TUI, headless, and partial UI contexts**: `pi -p` / RPC (`mode !== "tui"`), `ctx.hasUI === false`, or a harness `ctx.ui` without `setTitle` all resolve to a silent no-op and never throw.
- **Detection boundaries**: `isRexActive` returns `false` when `isTTY` is false, when `env` is empty or another terminal (e.g. `TERM_PROGRAM=iTerm.app`), or when `REX_BLOCK` is `""`. Returns `true` when `isTTY` is true and `TERM_PROGRAM === "rex"` or `REX_BLOCK` is a non-empty string.
- **Inherited terminal markers**: If a Rex pane inherits `GHOSTTY_*` env vars, both sinks remain independent and write the same derived `currentTabLabel`; turning `rexTab: false` disables Rex `ctx.ui.setTitle` calls without affecting `ghosttyTab` or `herdrTab`.
- **Empty labels and unnamed sessions**: Whitespace-only or empty labels do not call `setTitle`; unnamed sessions leave Pi's `π - <cwd>` title untouched until a name is assigned.
- **Timer lifecycle and host title ordering**: `startupTitleTimer` is armed only when Rex is eligible (`cfg.rexTab`, TUI mode, `setTitle` defined, `isRexActive()`, non-blank captured label), is unref'd so it never keeps Node alive on exit, captures `activation`, `mode`, `setTitle`, reflected name, and non-blank label without reading the old `ctx` inside the callback, checks `activation === identity` and name equality both after `await setName` and before writing, and is cancelled on `setName`, non-echo `session_info_changed` (including external clears, which also reset `lastSyncedName` and `currentTabLabel`), `turn_start`, next `session_start`, and `session_shutdown`. Because Pi runs `updateTerminalTitle()` after awaiting all `session_start` and `resources_discover` handlers (and can run it late after the `win32` update check), the zero-delay timer is best-effort and `turn_start` recovers the short label if Pi writes last; on `/reload`, Pi resets the title before `session_start`.
- **Opt-in gating vs manual command**: `session_info_changed`, `session_start`, and `turn_start` still return early when `cfg.enabled` is false; explicit `/session-name` invokes `setName` and respects `cfg.rexTab` even when `cfg.enabled` is false.
- **Config coercion and unknown-key lint**: Non-boolean `rexTab` values in `settings.json` are ignored by `coerce`, leaving any preceding config layer intact (for example, global `rexTab: false` with a malformed project value stays `false`), with `DEFAULT_CONFIG.rexTab === true` only as the base default; boolean shorthand `sessionAutoName: false` sets `rexTab: false`, and registering `"rexTab"` in `QUIVER_CONFIG_KEYS.sessionAutoName` prevents `pi-quiver settings` unknown-key warnings.

## Tests

- `isRexActive` env and TTY matrix (`TERM_PROGRAM=rex`, non-empty `REX_BLOCK`, empty `REX_BLOCK`, non-TTY, `iTerm.app`, empty env) - `test/session-name.test.ts`
- `coerce` boolean shorthand (`true`/`false`), object `rexTab`, and layered non-boolean fallback (global `rexTab: false` plus malformed project value preserves `false`, with `true` as base default) - `test/session-name.test.ts`
- `QUIVER_CONFIG_KEYS.sessionAutoName` matches `sessionNameDefaults` with zero unknown-key warnings - `test/extension-config.test.ts`
- Auto-naming, `/session-name`, revisit renames, and `turn_start` re-assertion call `ctx.ui.setTitle` with derived `currentTabLabel` (1-4 words, deny-filtered, `#N` for bare numbers) under Rex (with `herdrTab: false` in Rex-only tests and the existing fake Herdr socket in combined-sink tests) - `test/session-name.test.ts`
- Built-in `/name` (`session_info_changed`) updates Rex title immediately when `enabled: true` without adding a Ghostty write before `turn_start`, and no-ops when `enabled: false` - `test/session-name.test.ts`
- Resumed `session_start` keeps the existing zero-timer assertion green under `rexTab: false`; when Rex is eligible, tests final title when the host writes before the timer, simulates a yielding later handler letting the host write after the timer followed by `turn_start` restoring the short title, and verifies cancellation on `setName`, non-echo `session_info_changed` (including an external clear before the timer fires), `turn_start`, `session_start`, and `session_shutdown` without leaking across sessions - `test/session-name.test.ts`
- Manual `/session-name` updates Rex title when `enabled: false` and `rexTab: true` - `test/session-name.test.ts`
- Unnamed sessions, whitespace-only labels, `mode !== "tui"`, `hasUI: false`, missing `ui.setTitle`, non-TTY, non-Rex env, and `rexTab: false` produce zero `setTitle` calls, and `rexTab` is independent of `ghosttyTab` and `herdrTab` - `test/session-name.test.ts`
- Live Rex desktop sidebar rendering without `π - ` - none: headless `node --test` has no interactive Rex GUI or TTY; covered up to the `ctx.ui.setTitle` boundary in `test/session-name.test.ts`

## Documentation impact

Materiality evaluated against `documentation-impact.md`:

- Feature / user-facing docs introduced: none
- Materially amended existing docs: `README.md` (Operations / tunable parameters: documents `quiver.sessionAutoName.rexTab` default `true` and Rex tab sync), `CHANGELOG.md` (`## Unreleased` bullet)
- Derived / memory docs invalidated: none

## Out of scope

- Changing Ghostty's raw OSC 2 writer, `isGhosttyActive`, or Ghostty test write counts.
- Changing Herdr tab sync (`lib/herdr-tab.ts`, `herdrTab`) or invoking `rex` CLI commands (`rex session rename`, `rex window rename`).
- Stripping `π - ` from unnamed sessions before a session name exists.
- Overriding terminal titles in other terminals (such as iTerm2, WezTerm, or Kitty) or modifying upstream `@earendil-works/pi-coding-agent`.

## Open questions

- **Rex environment marker semantics (`TERM_PROGRAM` vs `REX_BLOCK`) and SSH forwarding**
  - **Probe run:** `timeout 30 rg --max-count 20 'TERM_PROGRAM|REX_BLOCK|isGhosttyActive|isHerdr' .` across the worktree (`doc/`, `extensions/`, `lib/`, `test/`, scripts, and configs).
  - **Outcome:** not found (no Rex env specification or SSH forwarding contract exists in the worktree; only this spec mentions `REX_BLOCK`, and local recon observed both `TERM_PROGRAM=rex` and `REX_BLOCK` set together).
  - **Obtain-hint:** Inspect Rex's terminal environment documentation or run a nested terminal (such as an editor terminal or `tmux`) and an SSH session launched from Rex to check which variables are set or inherited.
  - **Affected edits settled:** Whether `isRexActive` honors `REX_BLOCK` only as a fallback when `TERM_PROGRAM` is unset or empty (accepting `TERM_PROGRAM=rex` on its own and rejecting a foreign `TERM_PROGRAM` with an inherited `REX_BLOCK`), aligning AC 1 and the `isRexActive` detection matrix/edge cases with that rule, and removing or qualifying the unverified SSH forwarding claim in `Design`.
  - **Settlement path:** The user supplies the fact at the gate, or the first plan task that obtains the Rex environment semantics settles it via brainstorming's amendment path.
