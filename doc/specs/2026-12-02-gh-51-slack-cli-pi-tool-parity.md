# `pi-quiver slack` CLI: parity with the pi Slack tools (#51)

**Ticket:** [jjuraszek/pi-quiver#51](https://github.com/jjuraszek/pi-quiver/issues/51)
**Goal:** Every pi `slack_*` tool has a `pi-quiver slack` command (`update`, `delete`, `pin`, `upload`, `thread`, `search`, `download`, `cache-refresh` join `post`, `reply`, `dm`, `canvas`), every command that takes a channel, a person or message text accepts `#name` / `@name` and rewrites `@name` mentions as the pi tools do, and a test plus a documented rule keep the two surfaces from drifting apart.
**Amend-grant:** every later spec amendment in this flow (corrected facts, paths, verification lines, and scope, acceptance-criteria, or public-contract edits alike) applies without asking; only a redraw (changed problem statement, component added, removed, or re-bounded) still stops for you, and the grant never stands in for a spec approval.
**Engine:** loop

## Problem

`pi-quiver slack` covers four commands (`bin/pi-quiver.ts:25-103`): `post`, `reply`, `dm`, `canvas`. The pi extension registers nine tools (`extensions/slack.ts:308-631`): `slack_search`, `slack_thread`, `slack_download`, `slack_post`, `slack_update`, `slack_delete`, `slack_pin`, `slack_upload`, `slack_cache_refresh`. A session that only has the command line (Claude Code, CI, scripts) cannot edit, delete or pin a message it posted, attach a file, read a thread, search, or save an attachment, and it must find Slack IDs by hand: `--channel '#general'` exits 2 with `usage: --channel requires a raw channel ID`, and an `@alice` in text arrives as plain characters.

The ticket first asked for `update` and `delete` only. The maintainer widened it in this run to full parity, because closing the gap one follow-up ticket at a time only postpones known work, and added a requirement: parity is documented and enforced so a later change to either surface draws an agent's attention. The ticket body was repaired to the widened scope before design; the displaced two-command text is kept in a `Reporter note:` comment on the ticket and is provenance, not a requirement.

Framing: kept - the command line stays a thin adapter over the shared helpers; scope widened by the maintainer from two commands to full pi-tool parity. The scout's objection (a multi-line `update` turns the post-time headline check into a non-lifetime guarantee) yields no viable alternative: `chat.update` takes a channel and a `ts` only, so `update` cannot tell a top-level message from a thread reply, and the pi tool sends multi-line edits today.

Scope check: "the command line lacks what the pi tools do" is one missing capability the requester names as one thing, so the widened run stays one spec; no split.

### Checked claims (worktree at `24d0995`, 2026-12-02)

| # | Claim | Lookup | Result |
|---|---|---|---|
| 1 | `update`, `delete`, `pin`, `search` are unknown commands on 6.18.1 | ran `node bin/pi-quiver.ts slack <cmd> ...` | held: `usage: unknown Slack command: <cmd>`, exit 2 |
| 2 | `post --channel '#general'` and `dm --user @alice` are refused | ran both | held: `usage: --channel requires a raw channel ID` / `--user requires a raw user ID`, exit 2 |
| 3 | `updateMessage`, `deleteMessage` back the pi tools | `lib/slack-core.ts:911-931`, `extensions/slack.ts:499-553` | held |
| 4 | The command line is `parseSlack` and `runSlack` | `bin/pi-quiver.ts:65-107,216-340` | held |
| 5 | Edit and delete were left as follow-up by the first CLI design | `doc/specs/2026-10-19-gh-30-slack-cli.md:159-163` | held |
| 6 | `post --as user` enforces a one-line headline; `slack_update` sends multi-line text | `bin/pi-quiver.ts:247`, `lib/slack-core.ts:911-926` | held |
| 7 | `update` cannot enforce a headline rule without another read call | `updateMessage` inputs | held |
| 8 | `doc/slack.md` documents `--as`, `--token-from-env`, `--dry-run` for `reply` | `doc/slack.md:19-178`, `bin/pi-quiver.ts:270-286` | held; one credential path serves every command |
| 9 | Exit codes cover rejection (4), unknown outcome (5), permalink warning (0) | `slackFailureCode` (`bin/pi-quiver.ts:200-210`), `trackedApiCall` (`:258-262`), `withPermalink` (`lib/slack-core.ts:873-881`) | held with a gap: `chat.update`, `chat.delete`, `pins.add` are not in the mutation list at `bin/pi-quiver.ts:260`, so a transport failure of any would exit 4 today |
| 10 | An unexpected response from `chat.update` / `chat.delete` exits 5 | `requireResponseString(..., "ts")`, `deleteMessage`, `makeApiCall` (`lib/slack-core.ts:407-449`) | corrected: held for update (missing `ts`); `makeApiCall` rejects only `ok: false` (`lib/slack-core.ts:441-442`), so an HTTP 200 body without `ok` (for example `{}`) returns as success from `deleteMessage` and `pinMessage`; the CLI transport closes that (Design, "Transport boundary") |
| 11 | `edit_window_closed` is a known rejection | `ERROR_HINTS` (`lib/slack-core.ts:321-329`) | held |
| 12 | The scripted transport needs no live token | `test/slack-cli.test.ts:58-92` | held |
| 13 | `README.md` describes the Slack CLI | `README.md:74,371` | held: both name the four commands |
| 14 | `CHANGELOG.md` has `## Unreleased` | `grep -n -i unreleased CHANGELOG.md` | corrected: none exists (top entry `## v6.18.1 - 2026-12-01`); this change creates it, and `release.sh` requires it (`.agents/skills/release/SKILL.md:61`) |
| 15 | Installed help is checked per command | `test/packed-install.test.ts:33-44` | held: the matrix lists four commands and asserts `--no-unfurl` on every non-canvas line |
| 16 | Only the posting identity can edit or delete a message | `doc/slack.md:401-402` | held as a documented Slack constraint; live behavior not checked (below) |
| 17 | Text comes from named flags or files, never stdin | `test/slack-cli-safety.test.ts:62-96`; no stdin read in `bin/pi-quiver.ts` | held |
| 18 | Every missing tool has a pi-free helper | `searchMessages`, `readThread`, `downloadFile`, `updateMessage`, `deleteMessage`, `pinMessage`, `uploadFile` (`lib/slack-core.ts:619,758,997,911,928,933,1066`), `refreshCache` (`lib/slack-cache.ts:501`) | held: each command is an adapter |
| 19 | Read tools return gated multi-line text | `gateOutput` (`lib/slack-core.ts:514-536`): 32KB / 1000 lines, temp-file spill | held: `searchMessages` and `readThread` apply it to the rendered body themselves (`lib/slack-core.ts:636,829`); the formatters add the trailer after the gate |
| 20 | Name lookup needs the workspace ID | `resolveChannel` / `resolveMentions` (`lib/slack-cache.ts:132,326`), `teamIdFor` in `resolveCall` (`extensions/slack.ts:136-164`) | held: lookup adds an `auth.test` call and must not run under `--dry-run` |
| 21 | `slack_cache_refresh` only serves name lookup | `extensions/slack.ts:631-659` | held |
| 22 | The exact `search` / `thread` text is importable by the CLI | `searchResultText`, `threadResultText` at `extensions/slack.ts:211-221` | corrected: they live in the extension, which the CLI bundle cannot import; both are pure and move to `lib/` |
| 23 | The `cache-refresh` identity rule is importable by the CLI | `pickCacheRefreshIdentity` at `extensions/slack.ts:166-183` | corrected: same; pure, moves to `lib/` |
| 24 | `resolveCall` fits the CLI | `extensions/slack.ts:136-164` | corrected: it hard-codes `process.env` and `defaultApiCall`, ignores its `ctx` parameter, and calls `auth.test` on every call; the CLI needs an injected transport and a lazy call |
| 25 | Lookup helpers carry no pi type | `lib/slack-cache.ts:51-76,132-180,186,296,326,501` | held: `CacheCtx { apiCall, token, filePath, signal }`; `resolveMentions` never throws for an unresolvable name and returns `unresolved` plus `lookupError`; `resolveChannel` throws `name_not_found`, `resolveUser` throws `ambiguous_user` |
| 26 | The parser is a per-command flag table | `bin/pi-quiver.ts:65-103` | held: a local `const allowed` (`:69`), unreadable by a test until exported |
| 27 | The two surfaces already differ on purpose | `bin/pi-quiver.ts:247,288-310`; `channelLine` (`extensions/slack.ts:193-201`) | held: user headline rule on every CLI user post, bot two-call route, `key=value` result lines |
| 28 | Registered tools and parameters are enumerable in a test | `test/slack-config.test.ts:876-895` | held: a mock `registerTool` collects definitions; parameter names come from `parameters.properties` |
| 29 | The registration mock is importable | `test/slack-config.test.ts:888-898` | corrected: `makeMockApi` is private to that test file; the parity test defines its own |
| 30 | The predecessor spec carries a supersession banner | `doc/specs/2026-10-19-gh-30-slack-cli.md:3` | corrected: none at `24d0995`; the commit that adds this spec also adds it (a `Superseded by:` blockquote at line 3 pointing here); implementation keeps it and adds no second one |
| 31 | A 429 is the only retried case, so `delete` cannot run twice | `lib/slack-core.ts:429-436` | held |
| 32 | `resolveChannel` returns a raw channel ID without a call | `lib/slack-cache.ts:132-133` | held for the helper's own raw form, six or more characters (`/^[CDG][A-Z0-9]{5,}$/`, `/^[UW][A-Z0-9]{5,}$/`, module-private, `lib/slack-cache.ts:37-38`); the 6.18.1 parser accepted shorter IDs (`/^[CDG][A-Z0-9]+$/`, `/^U[A-Z0-9]+$/`, `bin/pi-quiver.ts:95-96`), which the helper treats as names (Design, runner step 1); a raw user ID or `@name` goes through `resolveUser` then `conversations.open` |
| 33 | Saving a looked-up name is best-effort | `atomicWrite` (`lib/slack-cache.ts:94-99`), `:161-164` | corrected: for a target lookup (`resolveChannel`, `resolveUser`) a write failure throws a plain `Error` after the lookup and before any send; on the CLI that is exit 1 with nothing sent. `resolveMentions` catches the same failure after recording the ID (`lib/slack-cache.ts:445-455`) and returns the rewritten text with `lookupError`. pi behaves the same; left unchanged (Out of scope) |
| 34 | `thread` and `search` text needs saved user names | `extensions/slack.ts:325,367` | held: both pass `userNames: cachedUserNames(filePath, teamId)`; `thread` with `raw` does not |
| 35 | `resolveCall` cross-checks the other identity's workspace | `extensions/slack.ts:136-164` | held: best-effort `assertSameTeam`, which resolves the other identity's credential |
| 36 | `invalid_permalink` and `invalid_file_ref` come from pure functions | `parsePermalink` (`lib/slack-core.ts:597`), `parseFileRef` (`:939-954`) | held: checkable before the credential lookup |
| 37 | `--dry-run` reports over-limit text as a usage error today | `bin/pi-quiver.ts:249-256` | held: exit 2 |
| 38 | `upload` filename defaults to the path's basename | `extensions/slack.ts:583-630` | held |
| 39 | A default byte-download transport exists | `defaultDownloadBytes` (`lib/slack-core.ts:464`) | held |
| 40 | A person-run live checklist exists | `doc/slack.md:738-760` | held: "Manual smoke checklist (not CI)" |
| 41 | The spec and docs indexes were consulted | spec index: two candidates; docs index: no rows (6 documents) | held: predecessor is `doc/specs/2026-10-19-gh-30-slack-cli.md`; `doc/specs/2026-08-29-gh-7-slack-extension.md` is prior art, not replaced |

Not checked:

- Live Slack behavior (message ownership, the edit window, real name lookups): no approved channel or live token in this run. The ticket requires the scripted transport only; the manual checklist covers the rest (Integration).
- The reporter's original message: not read in this run; the ticket's Context is taken as written.

Decisions adopted from the ticket (#51): a transport failure on a read command exits 4, on a mutation exits 5; `--dry-run` never looks a name up; an `@name` in text that cannot be resolved is sent as typed with a stderr warning and exit 0; a name in a target position that cannot be resolved exits 4 with nothing sent; blocks, an upload comment and canvas markdown are not rewritten; `search`, `thread`, `download` and `cache-refresh` take no `--as`.

## Acceptance criteria

Ticket #51, Acceptance Criteria, rows verbatim:

- [ ] `pi-quiver slack update --channel <id> --ts <ts>` replaces that message's content from one of `--text <t>` or `--text-file <path>`, from `--blocks-file <path>`, or from one text form plus `--blocks-file`: against the scripted transport in `test/slack-cli.test.ts` (no live token), exactly one `chat.update` call carries the channel, `ts` and only the content fields supplied, a permalink lookup follows, stdout is one line `ts=<ts> permalink=<url>`, and the exit code is 0. Multi-line text is accepted for both identities, as the pi tool `slack_update` accepts it; the one-line headline rule of `post --as user` does not apply.
  in-scope
- [ ] `pi-quiver slack delete --channel <id> --ts <ts>` removes that message: against the same transport, exactly one `chat.delete` call carries that channel and `ts`, stdout is one line `ts=<ts>` with no `permalink`, and the exit code is 0.
  in-scope
- [ ] `pi-quiver slack pin --channel <id> --ts <ts>` pins that message: against the same transport, exactly one `pins.add` call carries that channel and `ts`, a permalink lookup follows, stdout is one line `ts=<ts> permalink=<url>`, and the exit code is 0.
  in-scope
- [ ] `pi-quiver slack upload --channel <id> --path <path>` uploads that file as the pi tool `slack_upload` does, with optional `--filename`, `--title`, `--thread-ts` and `--initial-comment`: against the same transport, `files.getUploadURLExternal`, the byte upload and `files.completeUploadExternal` each run once with the file's bytes and the supplied fields, stdout is one line `file=<file id> permalink=<url>`, and the exit code is 0.
  in-scope
- [ ] `pi-quiver slack thread --channel <id> --ts <ts>` and `pi-quiver slack thread --permalink <url>` read that thread as the user: against the same transport, stdout is the text the pi tool `slack_thread` returns for the same `conversations.replies` responses (one line per message, the `complete:` trailer, `next_cursor:` on a capped read, and the temp-file spill with a preview once output passes 32KB or 1000 lines), and the exit code is 0. `--cursor <cursor>` resumes a capped read from a printed `next_cursor`, and `--raw` prints the JSON array of raw messages instead.
  in-scope
- [ ] `pi-quiver slack search --query <q>` searches as the user, with optional `--count <n>` (default 20, maximum 100) and `--page <n>`: against the same transport, exactly one `search.messages` call carries the query unchanged (channel and user names inside it are not rewritten to IDs), stdout is the text the pi tool `slack_search` returns for the same response, ending in the `total: <n> | page: <p> of <pages>` line, and the exit code is 0.
  in-scope
- [ ] `pi-quiver slack download --file <file id or link>` saves one attachment as the user, into a new temp directory or into `--dir <path>`: against the same transport, one `files.info` lookup and one byte fetch run, the file exists at the printed path with the fetched bytes, stdout is one line `file=<file id> size=<bytes> path=<absolute path>`, and the exit code is 0.
  in-scope
- [ ] `pi-quiver slack cache-refresh` rebuilds the saved name-to-ID file from a full `conversations.list` and `users.list` scan, with the user token when one is configured and the bot token otherwise, as the pi tool `slack_cache_refresh` does: against the same transport, the file at the configured `cachePath` afterwards holds every listed channel and every listed user Slack does not flag `deleted`, stdout is one line `channels=<n> users=<n> emails=<n>`, and the exit code is 0.
  in-scope
- [ ] Every `--channel` accepts `#name`, a raw channel ID, `@name` or a raw user ID, and `dm --user` accepts `@name` or a raw user ID, on the new commands and on `post`, `reply` and `dm` (`canvas` takes a canvas ID and has no name to look up); a name resolves to the ID the pi tools resolve it to, from the saved file first and otherwise from a live lookup with the acting identity's token whose hit is written back to the file. Against the same transport: `post --channel '#general'` with a saved file mapping `general` sends `chat.postMessage` to the mapped ID without a `conversations.list` call; with no saved entry a `conversations.list` scan precedes the send and the saved file holds the entry afterwards; a name that matches nothing exits 4 with `error=name_not_found`, an `@name` target that matches more than one person exits 4 with `error=ambiguous_user`, and a failed lookup for a target exits 4 with `error=<code>`, each with nothing sent. An invocation of `post`, `reply`, `dm` or `canvas` that was valid on 6.18.1 and whose text has no `@` makes exactly the Slack calls it made on 6.18.1.
  in-scope
- [ ] In the text that `post` (headline and detail), `reply`, `dm` and `update` send, an `@name` that matches exactly one workspace user is sent as that user's mention (`<@U...>`), `\@name` is sent as the literal `@name`, and `@here`, `@channel` and `@everyone` are sent as typed, as the pi tools `slack_post` and `slack_update` send them; an `@name` that matches no user or more than one, or whose lookup fails, is sent as typed, the exit code stays 0, and stderr carries a warning naming it. Blocks from `--blocks-file`, an upload comment and canvas markdown are not rewritten.
  in-scope
- [ ] Usage errors exit 2 before any credential lookup or transport call: `update` with none of `--text`, `--text-file`, `--blocks-file`; `update` with both `--text` and `--text-file`; an unreadable `--text-file`, `--blocks-file` or upload `--path`, or a `--blocks-file` that is not a JSON array; `update`, `delete` or `pin` without `--channel` or `--ts`; `upload` without `--channel` or `--path`; `thread` with neither `--permalink` nor both `--channel` and `--ts`; `search` without `--query`; `download` without `--file`; `delete` or `pin` with any content flag; `--as` on `search`, `thread`, `download` or `cache-refresh`, which pick their identity as the pi tools do. Text piped on stdin never substitutes for a missing content flag.
  in-scope
- [ ] `update`, `delete`, `pin` and `upload` accept `--as user|bot` (default `user`), and every new command accepts `--token-from-env` and `--dry-run` with the behavior `doc/slack.md` documents for `reply`: the token the transport receives comes from the same resolution as `reply` for both identities, a missing token exits 3 with nothing sent, and `--dry-run` exits 0 with empty stdout and no transport call. Under `--dry-run` no command looks a name up: on every command, the four shipped ones included, a `#name` or `@name` in an argument that accepts one and an `@name` in text pass validation without a Slack call.
  in-scope
- [ ] Failures and degraded results follow the documented exit codes on every new command: a Slack rejection (for example `edit_window_closed` on `update` or `already_pinned` on `pin`) exits 4 with `error=<code>` on stdout; `update` text over the 4000 UTF-16 code units the pi tool `slack_update` allows exits 4 with `error=text_too_long` and no `chat.update` call; a transport failure or unexpected response from `chat.update`, `chat.delete`, `pins.add` or any of the three upload steps exits 5 with empty stdout; a transport failure during `search`, `thread`, `download` or `cache-refresh` exits 4 with `error=transport`; `download` into a directory that cannot be used exits 4 with `error=invalid_dir`; a failed permalink lookup after a successful `update` or `pin` exits 0 with `ts=<ts>` only and a warning on stderr. The token never appears in stdout or stderr.
  in-scope
- [ ] `pi-quiver slack --help` lists every new command with its flags. The CLI section of `doc/slack.md` documents each: invocation forms, flag table rows, result lines, the rule that only the identity that posted a message can edit or delete it, and name lookup and mention rewriting in place of the paragraph that tells callers to use raw IDs. `README.md` names the new commands where it describes the Slack CLI, and `CHANGELOG.md` has an entry that calls out the changed handling of `@name` in the text of `post`, `reply` and `dm`.
  in-scope

## Legs

### Leg: jjuraszek/pi-quiver
branch: jacek/gh-51-slack-cli-update-delete
contract:
- create: git worktree add <home> -b <branch>
- destroy: git worktree remove <home> && git worktree prune
- home: .worktrees/<name>
- spec-dir: doc/specs
- plan-dir: doc/plans
- verification: none configured in the overrides file; `AGENTS.md` Testing names `env -u PI_CODING_AGENT_DIR npm run test:all`
Rules: AGENTS.md
Rules: AGENTS.core.md
Rules: README.md
Rules: CHANGELOG.md
Rules: doc/slack.md
Rules: doc/fetch.md
Rules: doc/doc-to-md.md
Rules: doc/provider-stall-watchdog.md
Rules: eval/elevator/README.md
Rules: .agents/skills/release/SKILL.md
Rules: .pi/gauntlet.md
scope: AC 1, AC 2, AC 3, AC 4, AC 5, AC 6, AC 7, AC 8, AC 9, AC 10, AC 11, AC 12, AC 13, AC 14
design: owns `bin/pi-quiver.ts`, `lib/slack-core.ts`, `lib/slack-cache.ts`, `extensions/slack.ts`, `test/slack-cli.test.ts`, `test/slack-cli-safety.test.ts`, `test/slack-parity.test.ts`, `test/slack-config.test.ts`, `test/slack-cache.test.ts`, `test/packed-install.test.ts`, `doc/slack.md`, `README.md`, `AGENTS.md`, `CHANGELOG.md`, and the banner in `doc/specs/2026-10-19-gh-30-slack-cli.md`; the observable outcomes are the fourteen rows above plus the parity guard in Design.

## Design

supersedes `doc/specs/2026-10-19-gh-30-slack-cli.md`, the raw-ID and text-sent-as-given clause of its "CLI contract" section and the "Out of scope" entries for update, delete, search, thread, pin, upload, cache refresh and name lookup. Its identity, token, dry-run, stdin, exit-code and no-plugin-skill decisions stay in force.

Approach chosen (of three): move the pieces both surfaces need into `lib/` and extend the existing parser and runner. Rejected: one operation table generating both surfaces (rewrites a working extension for a thin shared part, because result formats and the `post` rules differ on purpose); a CLI-private copy of the workspace step and output text (two copies is how the surfaces drift).

### Shared library

Four pieces leave `extensions/slack.ts` so both surfaces import one copy.

| Piece | New home | Contract |
|---|---|---|
| `searchResultText`, `threadResultText` | `lib/slack-core.ts` | moved unchanged; pure |
| `pickCacheRefreshIdentity(cfg, env, repoRoot)` | `lib/slack-core.ts` | moved unchanged; pure, network-free; `"user"` when `cfg.userTokenCommand` is set or a user token resolves, `"bot"` on `missing_token` |
| workspace step | `lib/slack-cache.ts` as `resolveWorkspace` | `resolveWorkspace({ token, apiCall, cfg, repoRoot, signal?, otherToken?, dirs? })` returns `{ teamId, filePath, cacheCtx }`: `teamIdFor(token, apiCall, signal)`, then, when `otherToken` is supplied and yields a token, a best-effort `assertSameTeam` against that token's workspace (a failure to resolve or authenticate the other token is ignored, a different workspace throws), then `cacheFilePath(cfg, repoRoot, teamId, dirs)` and `CacheCtx { apiCall, token, filePath, signal }`. `dirs` has the shape of `cacheFilePath`'s fourth parameter (`lib/slack-cache.ts:50-63`) and is forwarded unchanged, so a caller with an injected environment gets its default cache path from that environment, not from `process.env` |

`extensions/slack.ts` keeps `resolveCall` as a wrapper: it resolves the credential, calls `resolveWorkspace` with `defaultApiCall`, no `dirs` (today's default path) and an `otherToken` callback that carries today's rule (skip when the other identity is `user` and `cfg.userTokenCommand` is set; otherwise `resolveCredential` for the other identity), and builds `deps`. pi tool behavior is unchanged; `test/slack-config.test.ts` imports the three moved functions from `lib/slack-core.ts`.

`resolveMentions` (`lib/slack-cache.ts:326`) gains a no-lookup mode for a caller that has no `CacheCtx` because its workspace step failed. It runs the same candidate scan with no cache read and no Slack call: `\@name` loses its backslash, `@here` / `@channel` / `@everyone` stay as typed, and every other candidate stays as typed and is reported in `unresolved`. Callers that pass a context, the pi tools included, behave as today.

`lib/*` keeps its rule: no `@sinclair/typebox`, no pi import.

### Command line: parser

`bin/pi-quiver.ts` exports `SLACK_COMMANDS`, the per-command allowed-flag table that `parseSlack` reads (today the local `const allowed`). It holds each command's complete flag set, the common flags (`--as`, `--no-unfurl`, `--token-from-env`, `--dry-run`) included, and is the single list of commands and flags for the parser, the help text check and the parity test.

| Command | Flags (besides `--token-from-env`, `--dry-run`) | Required |
|---|---|---|
| `post`, `reply`, `dm`, `canvas` | unchanged; `--no-unfurl` stays on `post`, `reply`, `dm` only | unchanged |
| `update` | `--channel`, `--ts`, `--text`, `--text-file`, `--blocks-file`, `--as` | `--channel`, `--ts`, and at least one of the three content flags; `--text` and `--text-file` exclude each other |
| `delete` | `--channel`, `--ts`, `--as` | `--channel`, `--ts` |
| `pin` | `--channel`, `--ts`, `--as` | `--channel`, `--ts` |
| `upload` | `--channel`, `--path`, `--filename`, `--title`, `--thread-ts`, `--initial-comment`, `--as` | `--channel`, `--path` |
| `thread` | `--channel`, `--ts`, `--permalink`, `--cursor`, `--raw` | `--permalink`, or both `--channel` and `--ts`; when `--permalink` is present it is validated and used, and `--channel` / `--ts` are ignored and not resolved, as `readThread` and `slack_thread` do (`lib/slack-core.ts:764-768`, `extensions/slack.ts:364`) |
| `search` | `--query`, `--count`, `--page` | `--query`; `--count` and `--page` are integers; `--page` is at least 1, as the `slack_search` schema requires (`extensions/slack.ts:320`) |
| `download` | `--file`, `--dir` | `--file` |
| `cache-refresh` | none | none |

A flag outside a command's row is a usage error, which covers `delete` / `pin` with a content flag and `--as` on the four commands without it. The raw-ID regex checks on `--channel` and `dm --user` stop being parser refusals: the parser accepts any non-empty value. The two 6.18.1 patterns (`/^[CDG][A-Z0-9]+$/` for `--channel`, `/^U[A-Z0-9]+$/` for `dm --user`, `bin/pi-quiver.ts:95-96`) stay in `bin/pi-quiver.ts` as the runner's fast-path predicates (runner step 1); the shared helper's stricter private patterns do not decide what the runner treats as a raw ID. `SlackArgs.sub` widens to the twelve commands. `SLACK_HELP` gains one line per new command and shows `--channel <id|#name|@name>` and `--user <id|@name>`.

### Command line: runner

`runSlack` keeps its order: read files and run usage checks (exit 2), resolve the token (exit 3), return on `--dry-run`, then call Slack. `deps` gains `downloadBytes` (wired to `defaultDownloadBytes` at the entry point), and the entry point wires `deps.apiCall` to the CLI transport ("Transport boundary" below) instead of `defaultApiCall`.

Usage block additions, all before the token:

- `update`: an empty `--text` or empty text file is a usage error, as on `reply`; a blocks-only update omits the text flags. Under `--dry-run` the 4000-unit limit is checked on the typed text and reported as today's dry-run reports limits (exit 2). Without `--dry-run` the helper's check applies (exit 4, `error=text_too_long`, no `chat.update` call).
- `upload`: `--path` is resolved against the invocation cwd and read here as bytes, with no encoding, as `slack_upload` reads it (`extensions/slack.ts:599-603`); the runner's UTF-8 `read()` (`bin/pi-quiver.ts:232-235`) is not used for it. Unreadable is a usage error. `--filename` defaults to the basename of the resolved path.
- `thread`: `--permalink` is checked with `parsePermalink`. `download`: `--file` is parsed with `parseFileRef`, and the file ID it returns is what `downloadFile` receives; `--dir` is resolved against the invocation cwd before the helper call, as `slack_download` resolves it (`extensions/slack.ts:402`). Unparseable is a usage error.
- `search`: a `--page` below 1 is a usage error; `--count` keeps the helper's clamp.
- The "text must not be empty" check, today applied to every non-canvas command (`bin/pi-quiver.ts:248`), applies to `post`, `reply`, `dm` only.

Identity and token:

- `update`, `delete`, `pin`, `upload` use `--as` (default `user`) through the existing credential path.
- `search`, `thread`, `download` act as `user`.
- `cache-refresh` uses `pickCacheRefreshIdentity(cfg, env, repoRoot)`; with `--token-from-env` it uses the user env key when set, else the bot env key, else exits 3.
- The repo root (`discoverRepoRoot(deps.cwd)`) is available for both token sources; today it is computed only without `--token-from-env` (`bin/pi-quiver.ts:273`). Under `--token-from-env` it is computed only when the workspace step runs and feeds only the cache path: that path still reads no credential command, no `.env` file and no second token.

After the `--dry-run` return, four new steps:

1. Targets, fast path first. The runner keeps the two 6.18.1 patterns as its own predicates: `/^[CDG][A-Z0-9]+$/` for `--channel`, `/^U[A-Z0-9]+$/` for `dm --user`. A `--channel` value that matches is passed to Slack as typed on every command, with no resolver call. A `dm --user` value that matches opens the DM with one `conversations.open` call, as on 6.18.1, with no resolver call. Every other value (`#name`, `@name`, a bare name, a user ID in `--channel`, a `W...` user ID) needs the shared resolver: `resolveChannel` for `--channel`, `resolveUser` then `conversations.open` for `dm --user`. The fast path holds even when the text needs the workspace step for its mentions. `thread --permalink` has no target to resolve.
2. Workspace step, lazily. `resolveWorkspace` (transport = the tracked transport, no `otherToken`, `dirs` built from the platform and `deps.env`) runs only when (a) a target needs the shared resolver, (b) the command is `search`, `cache-refresh`, or `thread` without `--raw`, or (c) the text or detail of `post`, `reply`, `dm` or `update` contains `@`. Blocks, `--initial-comment` and canvas markdown never trigger it. No other invocation makes an `auth.test` call, and no resolver is called without the `cacheCtx` this step returns; with step 1 that keeps the 6.18.1 call-for-call row, short IDs such as `C1` and `U1` included. A failure of this step under (a) or (b) is fatal: exit 4, `error=<code>`, nothing sent. Under (c) alone it is not fatal: step 3 runs in no-lookup mode and the send proceeds.
3. Text. The text of `post` (headline and detail), `reply`, `dm` and `update` that contains `@` goes through `resolveMentions`; each unresolved name and any `lookupError` becomes one stderr warning line naming it, and the text is sent as returned. When the workspace step failed under (c) alone, the same text goes through the scanner's no-lookup mode (Shared library): `\@name` is sent as `@name`, every candidate is sent as typed, stderr carries one warning line per candidate name plus the workspace failure, and the exit code stays 0. Blocks, `--initial-comment` and canvas markdown are passed through untouched. What counts as a mention is whatever `resolveMentions` matches; the runner adds no matching rule.
4. One helper call per command, then the result:

| Command | Helper | stdout |
|---|---|---|
| `update` | `updateMessage` | `ts=<ts> permalink=<url>` (`ts=<ts>` only when the permalink lookup failed, with the helper's warning on stderr) |
| `delete` | `deleteMessage` | `ts=<ts>` |
| `pin` | `pinMessage` | `ts=<ts> permalink=<url>` (same degradation as `update`) |
| `upload` | `uploadFile` | `file=<file id> permalink=<url>` (`file=<file id>` only when the completed upload carries no permalink, with the helper's warning on stderr; exit 0) |
| `thread` | `readThread` with `userNames: cachedUserNames(filePath, teamId)` (no `userNames` with `--raw`) | `threadResultText(result, raw)`, printed as returned; no second `gateOutput` call |
| `search` | `searchMessages` with the same `userNames` | `searchResultText(result)`, printed as returned; no second `gateOutput` call |
| `download` | `downloadFile` with the parsed file ID and the resolved `--dir` | `file=<file id> size=<bytes> path=<absolute path>`, `path` encoded as below |
| `cache-refresh` | `refreshCache` | `channels=<n> users=<n> emails=<n>` |

The inline list of calls after which the outcome is unknown becomes one module constant, `SLACK_MUTATION_METHODS`: `chat.postMessage`, `canvases.edit`, `files.getUploadURLExternal`, `files.completeUploadExternal`, `chat.update`, `chat.delete`, `pins.add`. Lookup calls (`auth.test`, `conversations.list`, `users.list`, `conversations.open`, `files.info`, `conversations.replies`, `search.messages`) are not in it, so a failure there exits 4.

Read output. `searchMessages` and `readThread` gate the rendered body themselves, and the formatters append the trailer after that gate, as the pi tools print it; the runner adds no gate, so a body just inside the cap keeps its `total:` or `complete:` trailer. With `--raw`, stdout is the JSON array of raw messages while it fits the cap and the shared preview plus spill path once it passes 32KB or 1000 lines (the spill file holds the full array); this is the chosen reading of the `--raw` clause in the `thread` row.

`thread --raw` metadata. The pi tool returns `complete`, `next_cursor` and the throttle caveat of a raw read as structured content (`extensions/slack.ts:371-377`), a channel the command line lacks. `thread --raw` writes them to stderr: `complete: <true|false>`, `next_cursor: <cursor>` when the read stopped at a cap or a throttle and has a cursor to resume from, and the caveat line when set. A read that Slack throttles on its first request, with no `--cursor` given, has no cursor: it reports `complete: false` and the caveat without a `next_cursor` line, in the compact form as well, and the caller reruns the same command. stdout stays the formatter's output, and `--cursor` resumes from a reported `next_cursor`. This is a recorded intended difference.

`download` path. `path=` is the last field of the result line and runs to the end of the line; a consumer reads it to the end of the line and does not split on spaces. A path that contains a control character (a line break included) or starts with `"` is printed as a JSON string and decoded with `JSON.parse`; a `path=` value that starts with `"` is always that form. Every other absolute path is printed literally.

Transport boundary. The entry point wires `deps.apiCall` to an exported CLI transport built over `defaultApiCall`. It carries the rules below, which the pi tools do not get; `defaultApiCall` is unchanged, and pi behavior changes only through the two shared rules under List replies and Saved names.

- Acknowledgement: on the new commands, a parsed body without `ok: true` from `chat.update`, `chat.delete`, `pins.add`, `files.getUploadURLExternal` or `files.completeUploadExternal` is `SlackError("unexpected_response", ...)`, which on a tracked mutation exits 5 with empty stdout. An `ok: false` body stays the rejection it is today (exit 4, `error=<code>`), and so does `http_<status>`. The check sits here, where the HTTP body is read, because the transport injected into `runSlack` by tests returns scripted bodies. The four shipped commands keep today's handling of their calls.
- Body read: a response whose body fails to arrive after the headers is `SlackError("transport", ...)`: exit 4 with `error=transport` on a read or lookup call, exit 5 on a tracked mutation. A body that arrives but is not JSON keeps today's classification. So does a JSON `null` that none of these rules rejects: the shared transport raises its existing non-Slack error on it, and this spec adds no handling for that error. On a list call that error is raised before the list reader runs; every other parsed value on a list call reaches the list reader.
- Lookup replies: any body other than an `ok: false` rejection that comes from `auth.test` without a non-empty `team_id`, from `conversations.open` with an empty `channel.id` when a `--channel` user target opens a DM (`dm` rejects it in its own branch), or from `chat.getPermalink` without a non-empty `permalink` after `update` or `pin`, is `SlackError("unexpected_response", ...)`. The first two stop a target lookup (exit 4, `error=unexpected_response`, nothing sent); a workspace failure behind a mention-only text and a missing permalink keep their warning paths (exit 0).

List replies (both surfaces). Every `conversations.list` and `users.list` page read in `lib/slack-cache.ts` goes through one internal page reader, used by the live scans in `resolveChannel`, `resolveUser` and `resolveMentions` and by both scans in `refreshCache`. The reader throws `SlackError("unexpected_response", ...)` when the parsed body it receives has no list array (`channels` / `members`), a JSON scalar or array included, when a record lacks a non-empty string `name` or `id`, or when `response_metadata.next_cursor` is present and not a string. A `users.list` member with `deleted: true` is skipped unchecked, as the scans skip it. An omitted or empty cursor ends the scan; the repeated-cursor and page-count rules are unchanged. Consequences: a target lookup fails with nothing saved and nothing sent (command line: exit 4, `error=unexpected_response`; pi: the tool call fails with that code); a mention scan fails as any lookup does, so the text goes out as typed with the `lookupError` warning; `refreshCache` throws before its atomic write, so the saved file is unchanged. The rule lives in the shared reader, not in the CLI transport, because every consumer of a list reply is in that file and the pi tools read the same replies; the CLI transport carries no list-reply check. Without the rule such a reply saves or sends an `undefined` ID, or replaces the snapshot with an incomplete one, on both surfaces.

Saved names (both surfaces). A name is looked up in the saved file's `channels` and `users` dictionaries by own property only, and the dictionaries built for a snapshot or a merge have no prototype. A channel or user named like an object member (`constructor`, `__proto__`) is therefore saved and found as a name, and such a name with no saved entry falls through to the live lookup. Without this rule `@constructor` matches an inherited function and is sent as `<@undefined>` on both surfaces.

`runSlack` wraps `deps.downloadBytes`: a throw from that call that is not a `SlackError` becomes `SlackError("transport", ...)`, so a byte fetch that fails before a stream exists exits 4 with `error=transport` like one that fails mid-stream (`downloadFile` wraps only the latter, `lib/slack-core.ts:1032-1050`). No blanket catch relabels other non-Slack errors: a local I/O failure, such as an unwritable spill file or cache path, still exits 1.

The CLI does not cross-check the other identity's workspace as pi does: it acts as one identity per invocation, and `--token-from-env` must not trigger a second credential source. This is a recorded intended difference.

### Parity guard

- `AGENTS.md` Rules gains one bullet: every pi `slack_*` tool and tool parameter has a `pi-quiver slack` command and flag, or an intended difference recorded in the parity table in `doc/slack.md`; `test/slack-parity.test.ts` enforces it; a change to either surface updates the other, the table and the test's map in the same commit.
- `doc/slack.md` gains a "Parity with the pi tools" section: one table row per tool with its command and intended differences, plus a row for each command with no tool. Recorded differences at minimum: `post --as user` enforces the one-line headline on every user post; `slack_post` maps to three commands (`post`, `reply`, `dm`); `reply` has no `--blocks-file`, although `slack_post` with `thread_ts` accepts `blocks`; `unfurl_links` and `unfurl_media` map to the single false-only `--no-unfurl`; result lines are `key=value`; `cache-refresh` prints the counts line `channels=<n> users=<n> emails=<n>` without the email ratio and missing-scope hint the tool's text carries (`extensions/slack.ts:643-650`); `thread --raw` reports `complete`, `next_cursor` and the caveat on stderr; `download` prints `path=` as the last field with the encoding above; no other-identity workspace cross-check; `canvas` exists only on the command line. No flag is added to a shipped command to close a recorded difference.
- `test/slack-parity.test.ts` registers the tools through its own mock `registerTool`, reads each tool's parameter names from `parameters.properties`, and holds one map: tool -> command(s), and for each parameter, per mapped command, either a flag or a reason string. Several parameters may share one flag. Beside it, each command lists its command-line-only flags with a reason each (today `--text-file`, `--detail-file`, `--markdown-file`, `--token-from-env`, `--dry-run`, and every `canvas` flag). The test fails when:
  - the registered tool set and the map's tool keys differ, in either direction;
  - a tool's registered parameter set and its map entry's parameter keys differ, in either direction (a removed pi parameter leaves a stale entry);
  - a mapped command or flag is missing from `SLACK_COMMANDS`;
  - a command's complete flag set in `SLACK_COMMANDS`, common flags included, differs from its mapped flags plus its command-line-only flags (an added flag with no entry fails, and so does a command-line-only entry for a flag that no longer exists);
  - a `SLACK_COMMANDS` key maps to no tool and carries no command-line-only reason;
  - the doc section lacks a row naming a tool or a command.

### Documentation

`doc/slack.md` CLI section: invocation forms, flag table rows and result lines for the eight commands; the exit-code table rows for read-command failures; the rule that only the posting identity can edit or delete; name lookup and mention rewriting in place of the "use raw IDs" paragraph, including `\@name`, the `--dry-run` no-lookup rule, and that `#name` must be quoted in a shell; the parity section; the eight commands added to the manual smoke checklist. The text for the four shipped commands changes with them: the usage lines and the `--channel` / `--user` flag rows (name forms in place of "Required raw channel ID" and "Required raw user ID", `doc/slack.md:26-29,37,44`), the "all four" scope of `--as`, `--token-from-env` and `--dry-run` (`:47,49,50`), the migration line "using raw IDs" (`:711`), and the exit-code descriptions (`:135-142`: exit 1 covers an unwritable cache path during a target lookup, exit 4 the lookup and read failures, exit 5 the new mutations). The name lookup text states the DM identity constraint the tools' "DM targets" paragraph states (`:374-393`): a user target (`@name` or a user ID) opens the DM with the acting token, and a follow-up `update`, `delete` or `pin` must address that DM's `D...` under the same `--as`, because the same target under the other identity opens a different conversation. `README.md:74,371` name all twelve commands. `CHANGELOG.md` gains a `## Unreleased` section whose entry lists the commands and name lookup and calls out that `@name` in the text of `post`, `reply` and `dm` is now sent as a mention, with `\@name` as the escape, states that a malformed channel or user list reply fails with `unexpected_response` on the pi tools and the command line, and states that a channel or user named like an object member (`constructor`) is looked up as a name; it ends `(#51)`.

### Paid and external actions

None. Implementation and verification make no live Slack call and no model call; every test runs against the scripted transport. Approving this spec authorizes no paid or external action because none is named.

### Moving parts

Remove:
- from `extensions/slack.ts`: the bodies of `searchResultText`, `threadResultText`, `pickCacheRefreshIdentity`, and the workspace logic inside `resolveCall`
- from `bin/pi-quiver.ts`: the parser refusals built on the raw-ID regexes for `--channel` and `--user` (the patterns stay as the runner's fast-path predicates), the inline mutation-method array, the local `allowed` table, and the every-non-canvas-command scope of the empty-text check and of `--no-unfurl` acceptance: both narrow to `post`, `reply`, `dm`; the `--no-unfurl` flag itself stays
- from `doc/slack.md`: the paragraph stating there is no alias lookup, cache refresh or mention rewriting and that callers use raw IDs

Add:
- `lib/slack-core.ts`: exports `searchResultText`, `threadResultText`, `pickCacheRefreshIdentity`
- `lib/slack-cache.ts`: export `resolveWorkspace` (with `dirs`); the no-lookup mode of `resolveMentions`; the internal list-page reader and its use in the five list loops (List replies)
- `bin/pi-quiver.ts`: exports `SLACK_COMMANDS`, `SLACK_MUTATION_METHODS` and the CLI transport; eight parser entries; eight runner branches; the target fast path, lookup and mention steps; `downloadBytes` dep and its wrap; help lines
- `test/slack-parity.test.ts` (new); cases in `test/slack-cli.test.ts`, `test/slack-cli-safety.test.ts`, `test/slack-cache.test.ts`; the help matrix in `test/packed-install.test.ts`, whose `--no-unfurl` assertion (`:42`, today every non-canvas line) narrows to the `post`, `reply`, `dm` lines; repointed imports in `test/slack-config.test.ts`
- `AGENTS.md` Rules bullet; `doc/slack.md` sections above; `README.md` command list; `CHANGELOG.md` `## Unreleased`

Keep:
- the `Superseded by:` banner already at `doc/specs/2026-10-19-gh-30-slack-cli.md:3` (claim 30); no second banner is added

## Integration

- A person runs the extended manual smoke checklist in `doc/slack.md` against a real workspace before the release that carries this change.
  Covers what the scripted transport cannot: message ownership, the edit window, and real name lookups.

## Errors and edge cases

- Workspace step or lookup failure for a target (`--channel`, `dm --user`): exit 4, `error=<code>`, nothing sent; when a target and the text both need the step, the target failure decides. For a mention in text behind a raw target: a failed lookup (`lookupError`) sends what `resolveMentions` returns; a failed workspace step sends the output of the no-lookup scan (`\@alice @bob` goes out as `@alice @bob`), with a stderr warning naming each candidate; exit 0 in both cases.
- Workspace step failure on `search`, `thread` or `cache-refresh`: exit 4 with the failure's code (`error=transport` for a transport failure).
- Rewriting mentions can lengthen text. Limits that run before the token are checked on the typed text. On a route whose helper enforces a hard limit on the sent text (`update`; the `post` headline; bot `reply`; `dm`), that helper re-checks the rewritten text, and an overflow exits 4 with `error=text_too_long` and no mutation. A user reply and announcement detail keep the shipped upload route (`postMessage`, `lib/slack-core.ts:1427-1465`): rewritten text over the threshold is delivered as a threaded upload, and blocks handling is unchanged. No global length preflight is added.
- Text with an `@` that is not a mention still runs the workspace step; the send proceeds whatever the step or the lookup returns.
- A `--channel` value in the 6.18.1 raw form is sent as an ID, so a mistyped one is rejected by Slack (exit 4 with Slack's code, for example `channel_not_found`). Any other value is a name for the shared resolver, and a miss exits 4 with `error=name_not_found`.
- An unquoted `#name` is dropped by the shell as a comment; the command then exits 2 for a missing value.
- `search`: an out-of-range `--count` clamps to 1..100 as the helper does; a non-integer `--count` or `--page`, or a `--page` below 1, exits 2.
- `download`: `file_exists`, `file_too_large`, `file_not_downloadable`, `file_auth_redirect`, `write_failed` and `invalid_dir` exit 4 with that code; nothing is overwritten. On the command line `invalid_dir` means the destination itself cannot take a new file: it does not exist and cannot be created, is not a directory, or refuses file creation (permission denied or a read-only filesystem). A failure to store the bytes, a full disk or an exhausted quota included, is `write_failed` whether it surfaces when the file is created or while it is written, so one cause has one code. A byte-fetch throw that is not a `SlackError` is reported as `error=transport`, exit 4.
- `cache-refresh`: the saved file is replaced only after a complete scan (atomic write), so a failed run leaves the old file; `pagination_overflow` and a malformed list page (List replies) exit 4.
- A malformed list page (no list array, a record without a usable `name` or `id`, a `next_cursor` that is not a string) during a live target lookup exits 4 with `error=unexpected_response`, with no saved entry and nothing sent; during a mention scan the text is sent as typed with a warning, exit 0. The pi tools fail or warn the same way.
- `delete` and `pin` retry once on a 429 only; no other failure repeats the call.
- `upload`: a transport failure or a malformed acknowledgement at any of the three steps, the first included, exits 5 with empty stdout. An explicit Slack rejection (`ok: false`, for example `channel_not_found` from `files.completeUploadExternal`) or an `http_<status>` from the byte upload exits 4 with `error=<code>`. An acknowledged upload without a permalink exits 0 with `file=<file id>` and the helper's warning.
- `delete` and `pin`: an HTTP 200 body without `ok: true` is not a success; it exits 5 with empty stdout (Transport boundary).
- Under `--dry-run` every command stops after the token: no `auth.test`, no lookup, empty stdout, exit 0.
- Unchanged, both surfaces: when a looked-up target name cannot be saved (unwritable cache path), `resolveChannel` / `resolveUser` throw; the command exits 1 with nothing sent. A mention whose ID cannot be saved is different: `resolveMentions` catches the write failure, the rewritten text is sent, and its `lookupError` becomes a stderr warning; exit 0.

## Tests

All against the scripted transport; no live token.

- `update` sends one `chat.update` with only the supplied content fields, prints `ts=... permalink=...`, accepts multi-line text for both identities - `test/slack-cli.test.ts`, "update"
- `delete` sends one `chat.delete`, prints `ts=...` - `test/slack-cli.test.ts`, "delete"
- `pin` sends one `pins.add`, prints `ts=... permalink=...` - `test/slack-cli.test.ts`, "pin"
- `upload` runs the three upload steps once with the file bytes and supplied fields, prints `file=... permalink=...`; a file of non-text bytes reaches the upload transport byte for byte; a completed upload without a permalink prints `file=...` only with a warning and exit 0 - `test/slack-cli.test.ts`, "upload"
- `thread` prints `threadResultText` output for scripted `conversations.replies`, resumes with `--cursor`, prints JSON with `--raw`, spills past the gate; a body just inside the cap whose trailer would cross it prints whole with its `complete:` trailer; `--raw` prints the JSON array within the cap and the preview plus spill path over it; a capped `--raw` read writes `complete: false` and `next_cursor:` to stderr and resumes with `--cursor` - `test/slack-cli.test.ts`, "thread"
- `search` sends the query unchanged, prints `searchResultText` output ending in the `total:` line, including for a body just inside the cap - `test/slack-cli.test.ts`, "search"
- `download` runs `files.info` with the ID parsed from a file link and one byte fetch, writes the bytes, prints `file=... size=... path=...`; a relative `--dir` prints an absolute path; a path with a space prints literally and a path with a line break prints JSON-quoted on one line, and in both cases the decoded path opens the downloaded bytes - `test/slack-cli.test.ts`, "download"
- `cache-refresh` writes the saved file with every listed channel and non-deleted user, prints the counts, picks user then bot - `test/slack-cli.test.ts`, "cache-refresh"
- name lookup: saved hit sends without `conversations.list`; miss scans then saves; `name_not_found`, `ambiguous_user` and a failed lookup exit 4 with nothing sent; a 6.18.1-valid invocation without `@` makes the same calls - `test/slack-cli.test.ts`, "name lookup"
- raw-ID fast path: the existing short-ID wire fixtures (`C1`, `U1`, `D1`, `G1` in `test/slack-cli.test.ts`, `test/slack-cli-safety.test.ts` and `test/fixtures/slack-cli-harness.mjs`) keep their IDs and pass with no `auth.test`, `conversations.list` or `users.list` call when the text has no `@`; a user ID or `@name` in `--channel` goes through the resolver and `conversations.open` - `test/slack-cli.test.ts`, "name lookup"
- existing cases the new contract changes are updated, not deleted: the parser refusals of `--channel '#name'`, `c1`, `C` and `dm --user @name` (`test/slack-cli.test.ts:37,43,44,46`) become accepted parses, and the `dm ... --text "@literal"` wire case (`:106-116`) gains `auth.test`, a `users.list` scan and a stderr warning
- cache context: lookup and cache cases set `cachePath` to a per-test temp file; a case that asserts an `auth.test` call uses a synthetic token no earlier case used, because `teamIdFor` memoizes per token for the process (`lib/slack-cache.ts:65-74`); one case leaves `cachePath` unset and finds the saved file under the fixture's injected cache directory, with `--token-from-env` and without - `test/slack-cli.test.ts`, "name lookup"
- mention rewriting: one match becomes `<@U...>`, `\@name` stays literal, `@here` / `@channel` / `@everyone` stay, unresolved names warn and send, blocks / upload comment / canvas markdown untouched - `test/slack-cli.test.ts`, "mentions"
- mention-only workspace failure: `post --channel <raw id> --text '\@alice @bob'` with a failing `auth.test` sends `@alice @bob`, warns naming `@bob`, exits 0; the same failure with a `#name` target exits 4 with nothing sent - `test/slack-cli.test.ts`, "mentions"; the no-lookup scan itself - `test/slack-cache.test.ts`
- a mention whose ID cannot be saved is still sent rewritten with a warning - `test/slack-cli.test.ts`, "mentions"
- every usage error in the usage row exits 2 with zero credential and transport calls, including piped stdin on `update` - `test/slack-cli-safety.test.ts`, "new command usage errors"
- `--as`, `--token-from-env`, missing token (exit 3), `--dry-run` with names and mentions making no call - `test/slack-cli.test.ts`, "identity and dry-run"
- rejection exits 4 with `error=<code>`; `update` over 4000 units exits 4 with no `chat.update`; mutation transport failure exits 5 with empty stdout; read transport failure exits 4 with `error=transport`; `invalid_dir`; permalink degradation; token never in output - `test/slack-cli.test.ts`, "exit codes"; redaction in `test/slack-cli-safety.test.ts`
- transport boundary, through the exported CLI transport with a mocked `fetch` (real body handling, not a scripted result): HTTP 200 `{}` from `chat.delete` and `pins.add` exits 5 with empty stdout; `ok: false` stays exit 4 with `error=<code>`; an HTTP status error stays exit 4; a read whose body drops after the headers exits 4 with `error=transport` - `test/slack-cli.test.ts`, "exit codes"
- `upload` outcomes at the adapter: a rejection of `files.completeUploadExternal` exits 4 with `error=<code>`; a transport failure at `files.getUploadURLExternal` exits 5 with empty stdout - `test/slack-cli.test.ts`, "upload"
- help lists the eight commands with their flags, `--no-unfurl` on `post`, `reply`, `dm` only - `test/packed-install.test.ts` help matrix
- tool, parameter, command, flag and doc-table parity in both directions: an unmapped registered tool or parameter, a stale map entry, an unmapped command-line flag and a stale command-line-only entry each fail - `test/slack-parity.test.ts`
- moved functions keep their behavior - existing cases in `test/slack-config.test.ts`, imports repointed
- pi tools still resolve the workspace and cross-check the other identity - existing `resolveCall`-path cases in `test/slack-config.test.ts`
- `resolveWorkspace` with an injected transport: a second token that authenticates to a different workspace throws `team_mismatch`; a second token that fails to resolve or authenticate is ignored - `test/slack-cache.test.ts`
- rewritten text over the limit on a hard-limit route (`update`) exits 4 with no `chat.update` call - `test/slack-cli.test.ts`, "mentions"
- unparseable `--permalink` / `--file`, empty `update` text, non-integer `--count`, `--page` below 1 exit 2 - `test/slack-cli-safety.test.ts`, "new command usage errors"
- `download` never overwrites (`file_exists`); a non-Slack byte-fetch throw before a stream exists reports `error=transport`, exit 4 - `test/slack-cli.test.ts`, "download"
- a failed `cache-refresh` leaves the old file - `test/slack-cli.test.ts`, "cache-refresh"
- list-reply rule at the shared reader: each rule once (no list array, a record with a name and no ID, a `next_cursor` that is not a string, a deleted member without an ID skipped), and each of the five list loops rejects one malformed page with nothing written to the saved file - `test/slack-cache.test.ts`
- list-reply rule through the command line: `delete --channel '#general'` on `channels: [{name:"general"}]` exits 4 with `error=unexpected_response`, no saved entry and no `chat.delete`; `dm --user @alice` on `members: [{name:"alice",id:""}]` exits 4 with no saved entry and no `conversations.open`; `post --channel <raw id> --text '@alice'` on a member named `alice` without an ID sends `@alice` as typed with a warning, exit 0; a refresh page with `next_cursor: false` exits 4 and leaves a seeded file byte for byte - `test/slack-cli.test.ts`, "name lookup", "mentions", "cache-refresh"
- saved names: an object-member name (`constructor`) with no saved entry is not a hit in a populated saved file - `test/slack-cache.test.ts`
- unwritable cache path during a target lookup exits 1 - none: existing behavior of the shared helper, unchanged by this spec
- prose in `doc/slack.md`, `README.md`, `CHANGELOG.md` beyond the parity table rows - none: reviewed at conformance, not asserted

## Documentation impact

Materiality bar: `documentation-impact.md`.

- Feature / user-facing docs introduced: none
- Materially amended existing docs: `doc/slack.md` (communication contract: command forms, flags, result lines, exit codes, name lookup and mention rules, parity table; operations: smoke checklist); `README.md` (communication contract: the Slack command list); `AGENTS.md` (major convention: the parity rule and its enforcing test); `CHANGELOG.md` (communication contract: new `## Unreleased` entry with the changed `@name` handling)
- Derived / memory docs invalidated: `doc/specs/2026-10-19-gh-30-slack-cli.md` (superseded clauses; its `Superseded by:` banner already points here)

## Out of scope

- A Slack plugin skill for Claude Code; the command line stays the only Claude Code surface.
- Group direct messages, which the pi tools do not send either.
- Mention rewriting inside Block Kit blocks, an upload comment and canvas markdown.
- Any guard a consumer repository puts in front of the command line; the ticket leaves it to that repository.
- Making the save of a looked-up name best-effort in the shared helper (claim 33). It is an existing behavior on both surfaces and would change pi behavior; it needs its own ticket.
- Checking the saved file's `team_id` against the acting token's workspace before a name is read from it or merged into it. `resolveChannel`, `resolveUser` and `resolveMentions` trust the file at a fixed `cachePath` on both surfaces today (only `cachedUserNames` compares it, `lib/slack-cache.ts:299`); the check would change the shared helper or add a command-line-only refusal with a new error code, which the ticket does not ask for. It needs its own ticket.
- Changing the pi tools' own behavior or result text, except the two shared rules under Design: List replies and Saved names.

## Open questions

None.
