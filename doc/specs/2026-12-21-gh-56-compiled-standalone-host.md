# Compiled Standalone Pi Host Compatibility

**Ticket:** #56
**Date:** 2026-12-21
**Goal:** Make `pi-quiver` extensions run transparently on compiled standalone Bun Pi executables (such as Pi-Bolt and stock Bun Pi) without requiring `node` on `PATH` or extra configuration, while keeping stock Node-hosted Pi and the standalone `pi-quiver` CLI unchanged.
**Amend-grant:** every later spec amendment in this flow (corrected facts, paths, verification lines, and scope, acceptance-criteria, or public-contract edits alike) applies without asking; only a redraw (changed problem statement, component added, removed, or re-bounded) still stops for you, and the grant never stands in for a spec approval.
**Engine:** loop
**Predecessor:** doc/specs/2026-09-09-gh-13-selective-image-linked-excel-conversion.md, Architecture and unpdf worker runtime selection only

## Problem

When `doc_to_md` converts a PDF without Python (`pdf-text`) or inspects PDF metadata without Python (`info`), `runTierReal` in `lib/doc-to-md-core.ts` invokes the `unpdf` worker by passing `[unpdfWorkerPath(), mode]` straight to `process.execPath` with no host-capability check. On Node-hosted Pi and the standalone CLI, `process.execPath` is `node`. On a compiled standalone Bun Pi executable such as Pi-Bolt, `process.execPath` is the compiled host binary (`pi-bin`, not `node` and not `pi-bolt`), which does not execute arbitrary JS script arguments directly and hangs until timeout.

A second, live-observed defect breaks HTML extraction on Bun-based hosts even before PDF fallback runs: fresh installs of `"jsdom": "^31.0.0"` resolve `jsdom@31.3.0`, whose `createResourceSettings()` (`node_modules/jsdom/lib/api.js:12,277`) unconditionally calls `undiciInterceptors.decompress({ preserveHeaders: true })` on every `new JSDOM(...)`. Bun's built-in `undici` module shadows `node_modules/undici` (`require.resolve("undici") === "undici"`) and exposes only `interceptors: ["redirect", "retry", "dump"]` without `decompress`. Under both Pi-Bolt 1.6.0 (embedded Bun 1.4.3) and stock Bun 1.4.5, `new JSDOM(...)` throws `TypeError: undiciInterceptors.decompress is not a function`. `lib/fetch-core.ts:304-332` (`htmlToMarkdown`) catches that error silently and returns `null` (dropping fetch Markdown extraction), and `lib/doc-to-md-core.ts:431-465` (`prepareHtml`) throws an unhandled `TypeError` on local HTML files.

### Verified claims and lookups

- **Held - PDF worker launch on compiled Bun hosts:** Inspected `lib/doc-to-md-core.ts:488-518` and tested against installed Pi-Bolt 1.6.0 (`Pi-Bolt 1.6.0, Pi 1.10.0, darwin-arm64, JIT off`, binary `pi-bin`, `process.versions.bun === "1.4.3"`). Running `runCapped` on `pi-bin` without `BUN_BE_BUN=1` timed out after 2500 ms. Running `pi-bin` with child-only `BUN_BE_BUN=1` and `PATH=/nonexistent` against `lib/unpdf-worker.ts` on `test/fixtures/multipage.pdf` succeeded for both `info` and `pdf-text`, matching Node 26.15.1 output (6 pages, `Multipage Fixture`, `PAGE-1`).
- **Held - Host runtime classification and extension aliases:** Inspected `node_modules/@earendil-works/pi-coding-agent/dist/core/extensions/loader.js:20-22,508-518` and Pi-Bolt's `packages/coding-agent/src/core/extensions/loader.ts`. Pi classifies hosts by runtime capability (`isBunBinary`, `isNodeSeaBinary`, `isBundledNode`), not executable name, and Pi-Bolt aliases `@earendil-works/*` and `@sinclair/typebox` for runtime-loaded extensions.
- **Held - No prior PRs or reporter notes:** Queried `gh pr list --state all --search "#56"` (`[]`) and issue comments (`0 fetched, 1 page`). No prior delivery or slice partition exists.
- **Corrected - HTML DOM construction fails on Bun/Pi-Bolt:** Observed live on `jsdom@31.3.0` under Pi-Bolt 1.6.0 (Bun 1.4.3) and stock Bun 1.4.5. Verified `require("undici").interceptors` is extensible and writable (`isFrozen: false`, `isExtensible: true`, `writable: true`) in Pi-Bolt 1.6.0, and neither `lib/fetch-core.ts` nor `lib/doc-to-md-core.ts` enables JSDOM network resource fetching. Both HTML DOM sites must be repaired alongside the PDF worker launch.
- **Corrected - PDF `info` timeout contract:** Inspected `lib/doc-to-md-core.ts:754` (`convertDocument` passes `primaryTimeoutMs` to `pdf-text`) and `lib/doc-to-md-core.ts:849` (`inspectDocument` passes `fallbackTimeoutMs` to `info`, including when `backend.kind === "none"`). `pdf-text` keeps `primaryTimeoutMs` and PDF `info` keeps `fallbackTimeoutMs` so stock Node behavior (AC 4) is unchanged.
- **Corrected - `README.md:106` engine attribution:** Inspected `node_modules/jsdom/package.json` (`engines.node: "^22.22.2 || ^24.15.0 || >=26.0.0"`) and `node_modules/unpdf/package.json` (no `engines` field). `package.json` retains `engines.node: "^24.15.0 || >=26.0.0"` per AC 5, and `README.md` corrects the attribution when stating prerequisites by host.
- **Not checked pre-approval - live Pi-Bolt interactive extension dispatch and non-Bun compiled binaries:** Embedded Bun probes verified `pi-bin` directly; live extension loading via `pi-bolt` will be verified post-approval, and no Node SEA Pi binary exists in this environment.

Framing: kept

## Acceptance criteria

Ticket #56, Acceptance Criteria, rows verbatim:

- [ ] Given a compiled standalone Pi host (where `process.execPath` is not `node`) with no `node` binary on `PATH` (or an incompatible Node version on `PATH`), `doc_to_md` PDF text fallback (`pdf-text`) writes a valid Markdown bundle containing the PDF's extracted text, and Python-less PDF `info: true` returns the PDF's page count and metadata.
  in-scope
- [ ] Under both Node-hosted Pi and a compiled standalone Pi host, the `unpdf` worker enforces `primaryTimeoutMs`, abort-signal cancellation, and `maxOutputBytes` output capping (`runCapped`, `lib/doc-to-md-core.ts`).
  in-scope
- [ ] Under a compiled standalone Pi host with no `node` binary on `PATH`, `fetch` HTML extraction (`jsdom`, `@mozilla/readability`, `turndown`, `turndown-plugin-gfm`) produces Markdown matching the Node baseline for the same HTML fixture, `doc_to_md` local HTML conversion (`jsdom`) writes a matching Markdown bundle, and `doc_to_md` PDF `unpdf` extraction/info (`unpdf`) returns matching extracted text and page count.
  in-scope
- [ ] On stock Node-hosted Pi (`^24.15.0 || >=26.0.0`) and the standalone `pi-quiver` CLI (`dist/bin/pi-quiver.js`), `fetch` HTML extraction, `doc_to_md` local HTML conversion, and `doc_to_md` PDF conversion and metadata inspection produce unchanged Markdown and metadata outputs.
  in-scope
- [ ] `package.json` and `README.md` state the runtime prerequisites by host - retaining the Node `^24.15.0 || >=26.0.0` requirement for Node-hosted Pi and the standalone CLI while documenting compiled standalone Pi host support without requiring a separate Node binary on `PATH`.
  in-scope

## Legs

### Leg: jjuraszek/pi-quiver
branch: compiled-standalone-host
contract:
- create: git worktree add <home> -b <branch>
- home: .worktrees/<name>
- spec-dir: doc/specs
- plan-dir: doc/plans
- verification: env -u PI_CODING_AGENT_DIR npm run test:all
Rules: AGENTS.md
Rules: doc/slack.md
Rules: eval/elevator/README.md
Rules: .agents/skills/release/SKILL.md
Rules: README.md
Rules: CHANGELOG.md
Rules: doc/fetch.md
Rules: doc/doc-to-md.md
Rules: doc/provider-stall-watchdog.md
Rules: .pi/gauntlet.md
Rules: AGENTS.core.md
scope: AC 1, AC 2, AC 3, AC 4, AC 5
design: Owns `lib/doc-to-md-core.ts`, `lib/fetch-core.ts`, `package.json`, `test/doc_to_md.test.ts`, `test/fetch-core.test.ts`, `test/unpdf-worker.test.ts`, `test/packed-install.test.ts`, `README.md`, `doc/doc-to-md.md`, and `CHANGELOG.md`. Delivers internal zero-config runtime detection for `unpdf-worker` launch and HTML DOM compatibility on Bun standalone hosts (Pi-Bolt and stock Bun Pi) with unchanged stock Node Pi and CLI behavior.

## Design

All host detection stays internal to the pi-free shared core modules (`lib/doc-to-md-core.ts` and `lib/fetch-core.ts`). No setting, CLI flag, environment override, new `lib/` module, or new dependency is added. Both extensions (`extensions/doc_to_md.ts`, `extensions/fetch.ts`) and the standalone CLI (`bin/pi-quiver.ts`) consume these cores unchanged.

### 1. Internal `unpdf-worker` launch selection (`lib/doc-to-md-core.ts`)

Add `UnpdfRuntime`, `UnpdfSpawnPlan`, `detectNodeSea(features?)`, `isNodeExecutableName(execPath)`, and `resolveUnpdfSpawn(workerPath, mode, runtime?)` alongside `resolveUnpdfWorker` in `lib/doc-to-md-core.ts`:

- `UnpdfRuntime`: `{ execPath?: string; versions?: Partial<NodeJS.ProcessVersions>; env?: NodeJS.ProcessEnv; features?: { sea?: boolean }; isSea?: boolean }` (defaults: `process.execPath`, `process.versions`, `process.env`, `process.features`, and `detectNodeSea(features)`).
- `UnpdfSpawnPlan`: `{ cmd: string; args: string[]; env?: NodeJS.ProcessEnv; cwd?: string; fallbackDiagnostic?: string }`.
- `detectNodeSea(features?)`: checks `Boolean(features?.sea)` first (matching Pi's `process.features.sea === true` signal), then attempts `process.getBuiltinModule?.("node:sea")?.isSea?.()` (or `createRequire(import.meta.url)("node:sea").isSea?.()`); returns `false` only when neither signal is true or the lookup throws.
- `isNodeExecutableName(execPath)`: checks the lowercased basename without `.exe` against `/^node(?:js)?(?:[.\-_]?\d.*)?$/` as positive evidence that `execPath` is a script-capable stock Node binary rather than a standalone host executable.
- `resolveUnpdfSpawn(workerPath, mode, runtime?)`: decides command, arguments, optional child environment, optional child working directory, and fallback diagnostic strictly from runtime capabilities and positive stock-Node evidence:
  1. **Bun host (`Boolean(versions.bun)`)** - covers Pi-Bolt (`pi-bin`), stock Bun standalone Pi, and plain `bun`: returns `{ cmd: execPath, args: [workerPath, mode], env: { ...env, BUN_BE_BUN: "1" }, cwd: dirname(workerPath) }`. `BUN_BE_BUN` is passed only to the `unpdf-worker` child via `runCapped`'s existing `env` option (`lib/doc-to-md-core.ts:97,110`); `process.env` is never mutated and `BUN_BE_BUN` never leaks to `uv`, `python`, `soffice`, or `gh` children. Setting `cwd` to the worker's own neutral directory isolates the Bun CLI child from a user project's `bunfig.toml` preloads and `.env` (stdin PDF `path` is already absolute via `resolve(o.path)` at `lib/doc-to-md-core.ts:619,830`).
  2. **Stock Node host (`Boolean(versions.node) && !versions.bun && !isSea && isNodeExecutableName(execPath)`)** - covers normal Node-hosted Pi and `dist/bin/pi-quiver.js`: returns `{ cmd: execPath, args: [workerPath, mode] }` with `env`, `cwd`, and `fallbackDiagnostic` omitted (`undefined`), identical to existing behavior.
  3. **Non-Bun standalone or unclassified host (`isSea === true`, or any non-Bun host lacking positive stock-Node evidence)**: returns `{ cmd: "node", args: [workerPath, mode], fallbackDiagnostic: "Compiled non-Bun standalone host requires a compatible node binary on PATH to run the unpdf worker" }`. No synchronous version probe or separate `PATH` scan runs ahead of `runCapped`; the single bounded `runCapped` launch owns executable resolution, timeout, and cancellation.

Extend `runCapped` (`lib/doc-to-md-core.ts:94-174`) with an optional `cwd?: string` option (forwarded to `spawn` only when set) and add `spawnErrorCode?: string` to `CappedResult`, captured from `(err as NodeJS.ErrnoException).code` in `child.on("error")`.

`runTierReal` calls `resolveUnpdfSpawn(workerPath, mode)` (accepting an optional test-seam worker path override defaulting to `unpdfWorkerPath()`) when `mode === "pdf-text" || (mode === "info" && backend.kind === "none")`, then executes `runCapped(plan.cmd, plan.args, { timeoutMs, capBytes, signal, stdin, env: plan.env, cwd: plan.cwd })`. When `plan.fallbackDiagnostic` is set and `r.spawnErrorCode === "ENOENT"`, `runTierReal` returns `{ ok: false, reason: plan.fallbackDiagnostic }` instead of a generic exit error.

Existing subprocess guarantees and timeout wiring stay unchanged: `runCapped` enforces `detached` process-group tree kill, `AbortSignal` cancellation, `maxOutputBytes` stdout capping, and `timeoutMs`; `convertDocument` passes `primaryTimeoutMs` to `pdf-text` and `inspectDocument` passes `fallbackTimeoutMs` to PDF `info` (preserving stock Node behavior per AC 4).

### 2. Shared HTML DOM construction and Bun `undici` guard (`lib/fetch-core.ts`, `lib/doc-to-md-core.ts`)

Add `withBunDomCompat<T>(fn: () => T, runtime?): T` and `createHtmlDom(html: string | Buffer, options?: ConstructorOptions, runtime?): JSDOM` to `lib/fetch-core.ts` (where `runtime?: { versions?: Partial<NodeJS.ProcessVersions>; loadUndici?: () => unknown }`):

- `withBunDomCompat(fn, runtime?)`:
  - On Node (`!versions.bun`): calls `fn()` immediately without loading `undici` or performing any work. Normal Node-hosted Pi and CLI execution is completely untouched.
  - On Bun (`Boolean(versions.bun)`): loads `undici` via `createRequire(import.meta.url)("undici")` (or `runtime.loadUndici`). If `undici?.interceptors` is an object and `typeof undici.interceptors.decompress !== "function"`, captures `Object.getOwnPropertyDescriptor(interceptors, "decompress")` (tracking whether an own property existed), assigns `interceptors.decompress = () => (dispatch: unknown) => dispatch`, invokes `fn()`, and in `finally` restores the prior own property descriptor via `Object.defineProperty` or deletes `interceptors.decompress` when it was absent. If `decompress` is already a function (future native Bun versions), leaves it untouched.
- `createHtmlDom(html: string | Buffer, options?: ConstructorOptions, runtime?): JSDOM`: runs only synchronous `new JSDOM(html, options)` inside `withBunDomCompat`, so the pass-through never persists on shared `undici.interceptors` after construction completes or throws.
- `htmlToMarkdown` (`lib/fetch-core.ts`) replaces `new JSDOM(html, { url })` with `createHtmlDom(html, { url })`.
- `prepareHtml` (`lib/doc-to-md-core.ts`) replaces `const { JSDOM } = await import("jsdom")` and `new JSDOM(source)` with `const { createHtmlDom } = await import("./fetch-core.ts")` and `createHtmlDom(source)` (preserving the `string | Buffer` legacy-charset sniffing path).

### 3. Host prerequisites and documentation

- `package.json`: retains `"engines": { "node": "^24.15.0 || >=26.0.0" }` unchanged for Node-hosted Pi and the standalone `pi-quiver` CLI, and updates its existing `description` metadata to state that Node-hosted Pi and the standalone CLI require Node `^24.15.0 || >=26.0.0` while runtime-loaded compiled standalone Bun Pi executables (such as Pi-Bolt) run without a separate `node` binary on `PATH`.
- `README.md`: updates the Install / Prerequisites prose to state runtime prerequisites by host - Node `^24.15.0 || >=26.0.0` for Node-hosted Pi and the standalone `pi-quiver` CLI, and runtime-loaded compiled standalone Bun Pi executables (such as Pi-Bolt via `pi install npm:pi-quiver`) without requiring a separate `node` binary on `PATH` - and corrects the dependency attribution (removing the inaccurate claim that `unpdf` 2 declares `^24.15.0 || >=26.0.0`).
- `doc/doc-to-md.md`: updates `## Child contract` to state that Bun-based compiled standalone hosts launch `unpdf-worker` via `process.execPath` with child-only `BUN_BE_BUN=1` and a neutral worker `cwd` (no `node` on `PATH` needed), and non-Bun compiled standalone or unclassified hosts launch PATH `node` via `runCapped` and report the explicit standalone-host diagnostic when `node` is absent.
- `CHANGELOG.md`: creates an `## Unreleased` section with a bullet ending with `(#56)`.

### 4. Exhaustive moving parts

- **Remove:** direct `await import("jsdom")` and `new JSDOM(source)` in `lib/doc-to-md-core.ts` (`prepareHtml`); direct `new JSDOM(html, { url })` in `lib/fetch-core.ts` (`htmlToMarkdown`).
- **Add:** `UnpdfRuntime`, `UnpdfSpawnPlan`, `detectNodeSea`, `isNodeExecutableName`, and `resolveUnpdfSpawn` in `lib/doc-to-md-core.ts`, plus `runCapped`'s `cwd` option and `CappedResult.spawnErrorCode`, wired into `runTierReal`; `withBunDomCompat` and `createHtmlDom` in `lib/fetch-core.ts`, imported by `prepareHtml` in `lib/doc-to-md-core.ts`; host-prerequisite summary in `package.json` `description`; unit, integration, and packed-CLI regression tests in `test/doc_to_md.test.ts`, `test/fetch-core.test.ts`, `test/unpdf-worker.test.ts`, and `test/packed-install.test.ts`; host prerequisite documentation in `README.md`, `doc/doc-to-md.md`, and `CHANGELOG.md`.

### 5. Local verification actions (no paid or external calls)

Verification runs locally with zero LLM API calls or paid actions:
- `env -u PI_CODING_AGENT_DIR npm run test:all` (full Node suite + typecheck + `check-agents-core`).
- `npm run build` and `test/packed-install.test.ts` (verifies `dist/bin/pi-quiver.js` and `dist/lib/unpdf-worker.js` outputs for fetch HTML, local HTML, PDF Markdown, and PDF `--info` against pre-change Node fixture expectations).
- Launcher discovery for installed `pi-bolt`: locate `pi-bolt` on `PATH` or `$HOME/.local/bin/pi-bolt`, resolve `realpathSync`, and use the sibling `pi-bin` (or `pi-bin.exe` on Windows).
- Live no-model extension-loading smoke check: start installed `pi` and `pi-bolt` normally (without `BUN_BE_BUN=1`) via `--mode rpc --no-session --no-extensions -e ./extensions/fetch.ts -e ./extensions/doc_to_md.ts -e <probe-extension>` where the probe extension asserts `fetch` and `doc_to_md` in `pi.getAllTools()` at `session_start`, fails on any loader error or missing registration, and calls `ctx.shutdown()`.
- Deterministic parity and no-Node / broken-Node verification using discovered `pi-bin` and `bun` when present: run in fresh processes with cleared `BUN_BE_BUN`, isolated `HOME`, `XDG_CACHE_HOME`, and `LOCALAPPDATA`, and `PATH=""` (plus a failing `node` stub case), asserting `tier === "unpdf"`, `info.backend === "none"`, and matching HTML engines before comparing outputs.
- Delivery evidence: the delivery record must report the named compiled-host test cases and live `pi` / `pi-bolt` smoke checks as executed (not skipped) against the installed binaries.

## Errors and edge cases

- **No `node` or incompatible `node` on `PATH` under Bun/Pi-Bolt:** `resolveUnpdfSpawn` ignores `PATH` whenever `process.versions.bun` is set and launches `process.execPath` with child-only `BUN_BE_BUN: "1"`, so a missing or old `node` on `PATH` has zero effect.
- **Inherited `BUN_BE_BUN` masking in tests:** Any test harness that enters a compiled Bun binary via `BUN_BE_BUN=1` must delete `BUN_BE_BUN` from `process.env` before invoking `runTierReal` / `convertDocument` / `inspectDocument`, proving the core itself injects child-only `BUN_BE_BUN=1`.
- **Child environment isolation:** `BUN_BE_BUN` is placed only on the `env` object passed to `runCapped` for `unpdf-worker`; `process.env` is untouched and non-`unpdf` children (`uv`, `python`, `soffice`, `gh`) never receive `BUN_BE_BUN`.
- **Bun worker project-config isolation:** Setting `cwd` to `dirname(workerPath)` only for the Bun worker branch keeps the Bun CLI child from loading a user project's `bunfig.toml` preloads or `.env` (which could pollute stdout JSON or fail before worker startup), while stdin PDF paths remain absolute (`resolve(o.path)`).
- **Non-Bun compiled or unclassified host without `node`:** Hosts with `detectNodeSea()` true (including `process.features.sea === true` when `node:sea` is unavailable) or without positive stock-Node evidence launch `"node"` through a single bounded `runCapped` call (never re-executing `process.execPath` and never running a synchronous preflight), mapping `spawnErrorCode === "ENOENT"` to the explicit standalone-host diagnostic.
- **Scoped Bun `undici` guard:** `withBunDomCompat` installs the pass-through `decompress` interceptor only around synchronous `new JSDOM(...)` and restores the previous property descriptor or deletes the property in `finally` (after both success and thrown errors). Unrelated extensions sharing Bun's built-in `undici` never see a mutated global object, native `decompress` in future Bun versions is left untouched, and neither caller enables JSDOM network resource fetching.
- **Local HTML encoding preservation:** `createHtmlDom` accepts `string | Buffer`, preserving `prepareHtml`'s UTF-8 fatal decode + JSDOM legacy-encoding sniffing fallback.
- **Prepack bundle compatibility:** `lib/fetch-core.ts` and `lib/doc-to-md-core.ts` use only Node built-in `node:module` (`createRequire`) and existing dependencies; no `@sinclair/typebox` import enters `lib/*`, preserving `test/layout.test.ts` and `--packages=external` bundling.

## Out of scope

- AOT-compiling `pi-quiver` into a Pi-Bolt binary via `pi-bolt compile` (only runtime-loaded extensions via `pi install` / `-e` are supported).
- Zero-Node `unpdf` worker execution on Node SEA or other non-Bun compiled standalone binaries (those require `node` on `PATH` or fail cleanly).
- Replacing `jsdom` or `unpdf`, changing `package.json`'s `engines.node` floor, or adding user-facing settings or CLI flags.
- Adding `oven-sh/setup-bun` to `.github/workflows/test.yml` (compiled-host integration tests run automatically whenever `pi-bolt` or `bun` is present and skip cleanly on Node-only runners).

## Tests

- AC 1 (`pdf-text` Markdown bundle and Python-less PDF `info: true` on compiled Bun host with isolated `HOME`/`XDG_CACHE_HOME`/`LOCALAPPDATA`, `PATH=""`, and a failing stub `node` on `PATH`, deleting inherited `BUN_BE_BUN` and asserting `tier === "unpdf"` and `info.backend === "none"`) - `test/unpdf-worker.test.ts` (real compiled Bun / `pi-bin` integration cases) and `test/doc_to_md.test.ts` (`resolveUnpdfSpawn` unit cases)
- AC 2 (deterministic host-neutral test child launched through the same `resolveUnpdfSpawn` + `runCapped` path stalling both `pdf-text` and `info` modes so `pdf-text` proves `primaryTimeoutMs` (`timeout after <ms>ms`), `info` proves `fallbackTimeoutMs` (`timeout after <ms>ms`), and mid-flight `AbortSignal` cancellation triggers after the child emits a readiness marker (`aborted`); real `unpdf-worker` proves `maxOutputBytes` capping (`output exceeded maxOutputBytes`) and successful extraction/`info` under both Node and `pi-bin`; `test/fixtures/stall-page-hook.mjs` `--import` retained only for Node-specific worker coverage) - `test/unpdf-worker.test.ts` and `test/doc_to_md.test.ts`
- AC 3 (`fetch` HTML extraction, `doc_to_md` local HTML conversion, and `doc_to_md` PDF `unpdf` extraction/`info` in fresh processes with isolated home/cache roots and `PATH=""`, asserting `tier === "unpdf"`, `info.backend === "none"`, and matching HTML engines before comparing outputs byte-for-byte against the Node baseline on `test/fixtures/html/page.html` and `test/fixtures/multipage.pdf`) - `test/unpdf-worker.test.ts` and `test/fetch-core.test.ts`
- AC 4 (stock Node-hosted core path and installed `dist/bin/pi-quiver.js` CLI exercising local-HTTP `fetch` HTML extraction, local HTML `doc-to-md`, PDF `doc-to-md`, and PDF `--info --json`, compared against concrete pre-change Node fixture expectations rather than only against post-change Bun) - `test/packed-install.test.ts`, `test/doc-to-md-cli.test.ts`, and `test/fetch-core.test.ts`
- AC 5 (`package.json` retains `engines.node` `^24.15.0 || >=26.0.0` and states host prerequisites in `description`; `README.md` documents prerequisites by host) - verified directly against `package.json` and `README.md`
- Live host loading & delivery evidence (no-model `--mode rpc --no-session --no-extensions` smoke check on installed `pi` and `pi-bolt` verifying actual `fetch` and `doc_to_md` tool registration with zero loader errors; delivery record reports named compiled-host cases and live host smoke checks executed, not skipped) - `test/unpdf-worker.test.ts` and delivery verification output
- Edge (child-only `BUN_BE_BUN` isolation - `process.env` unmutated and Python/`uv` args/env untouched) - `test/doc_to_md.test.ts`
- Edge (Bun worker neutral `cwd` isolation - real `pi-bin` worker launched from a temp project `cwd` holding a `bunfig.toml` with a stdout-polluting `preload` returns clean JSON) - `test/unpdf-worker.test.ts` and `test/doc_to_md.test.ts`
- Edge (stock Node host uses `execPath`; SEA via `process.features.sea === true` without usable `node:sea` module and unclassified non-Bun host where `execPath` is not `node` both return the `"node"` fallback plan with `fallbackDiagnostic`, and `runTierReal` maps `ENOENT` to `fallbackDiagnostic` without re-execing `process.execPath`) - `test/doc_to_md.test.ts`
- Edge (`withBunDomCompat` / `createHtmlDom` is a no-op on Node without loading `undici`, installs pass-through only for synchronous `new JSDOM(...)` and restores prior descriptor or absence in `finally` after both success and constructor throw, preserves existing native `decompress`, and preserves `Buffer` encoding sniffing) - `test/fetch-core.test.ts`
- Edge (end-to-end execution inside a real Node SEA Pi binary) - none: no Node SEA Pi binary exists in this environment; covered by `resolveUnpdfSpawn` and `runTierReal` `ENOENT` unit tests.

## Documentation impact

Evaluated against `documentation-impact.md` (`doc/fetch.md - Runtime dependencies` dropped as unchanged runtime-dependency prose):
- Feature / user-facing docs introduced: none
- Materially amended existing docs: `README.md` (Operations / host-specific prerequisites and corrected dependency engine attribution), `doc/doc-to-md.md` (Communication contracts / `## Child contract` worker launch on compiled hosts), `CHANGELOG.md` (release history `## Unreleased` entry for #56)
- Derived / memory docs invalidated: none
