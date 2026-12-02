# Ledger - loop engine
**Spec:** `doc/specs/2026-12-02-gh-51-slack-cli-pi-tool-parity.md`
base: e233470147b263cf311b773621ee0d6565b645a7
verification: env -u PI_CODING_AGENT_DIR npm run test:all
checks: commands
iterations: 7
allowance: 10
returned: 13 | home | ecc4599c8d31975e2ad6b71c365d9d31d5e8bdc2

| row | status | attempts | evidence |
|---|---|---|---|
| 1 | done | 1 | timeout -k 30 120 node --test test/slack-cli.test.ts; 25 passed, 0 failed |
| 2 | done | 0 | timeout -k 30 120 node --test test/slack-cli.test.ts; 26 passed, 0 failed |
| 3 | done | 0 | timeout -k 30 120 node --test test/slack-cli.test.ts; 27 passed, 0 failed |
| 4 | done | 0 | timeout -k 30 120 node --test test/slack-cli.test.ts; 28 passed, 0 failed |
| 5 | done | 1 | timeout -k 30 120 node --test test/slack-cli.test.ts; 29 passed, 0 failed |
| 6 | done | 0 | timeout -k 30 120 node --test test/slack-cli.test.ts; 30 passed, 0 failed |
| 7 | done | 1 | timeout -k 30 120 node --test test/slack-cli.test.ts; 31 passed, 0 failed |
| 8 | done | 0 | timeout -k 30 120 node --test test/slack-cli.test.ts; 32 passed, 0 failed |
| 9 | done | 1 | timeout -k 30 120 node --test test/slack-cli.test.ts; 34 passed, 0 failed |
| 10 | done | 1 | timeout -k 30 120 node --test test/slack-cli.test.ts test/slack-cache.test.ts; 102 passed, 0 failed |
| 11 | done | 0 | timeout -k 30 120 node --test test/slack-cli-safety.test.ts; 35 passed, 0 failed |
| 12 | done | 0 | timeout -k 30 120 node --test test/slack-cli.test.ts; 34 passed, 0 failed |
| 13 | done | 1 | timeout -k 30 120 node --test test/slack-cli.test.ts; 38 passed, 0 failed |
| 14 | open | 0 | |

## Decisions

row 0 done | seeded 1 rows, closed 0 on baseline | row 1
row 1 done | Slack update edits text, blocks or both and prints the edited message permalink for either identity. | Extend SLACK_COMMANDS in bin/pi-quiver.ts to declare allowed flags for later commands.
row 2 done | Slack delete removes one message by channel and timestamp and prints only its timestamp. | Reuse the delete wire test in test/slack-cli.test.ts to check that no permalink lookup runs.
row 3 done | Slack pin pins one message by channel and timestamp and prints its permalink. | Use the pin wire test in test/slack-cli.test.ts as a fixture for permalink failure cases.
row 4 done | Slack upload sends the original file bytes with the supplied metadata and prints the file ID and available permalink. | Extend the upload cases in test/slack-cli.test.ts to exercise failures at each upload step.
row 5 done | Slack thread reads by permalink or coordinates, prints compact or raw messages and reports a cursor for capped reads. | Reuse resolveWorkspace in lib/slack-cache.ts for commands that need the acting workspace and cache path.
row 6 done | Slack search sends the original query with count and page options and prints the pi tool's result text. | Use searchResultText in lib/slack-core.ts for the shared total and page trailer.
row 7 done | Slack download saves attachment bytes by ID or link and prints the absolute path on one line. | Inject downloadBytes into runSlack to test byte fetches and transport errors without a Slack connection.
row 8 done | Slack cache-refresh scans channels and active users with the user credential or bot fallback and prints the counts. | Use pickCacheRefreshIdentity in lib/slack-core.ts for the same credential preference as the pi tool.
row 11 done | Verified that invalid flags, missing inputs and unreadable files fail before credentials or Slack calls and that piped text cannot supply update content. | Extend the new command usage cases in test/slack-cli-safety.test.ts to check future flag validation.
row 9 done | Slack commands resolve channel and user names with the acting token, reuse cached IDs and skip lookup for legacy raw targets. | Reuse the name lookup fixtures in test/slack-cli.test.ts for cache hits, misses and ambiguous users.
row 12 done | Verified that all twelve Slack commands validate credentials on dry-run without looking up names or sending requests. | Extend the dry-run matrix in test/slack-cli.test.ts for new commands or identity options.
row 10 done | Slack posts, replies, DMs and edits rewrite matching mentions and send unresolved names literally with a warning. | Pass undefined to resolveMentions in lib/slack-cache.ts to unescape text and report candidates without a workspace lookup.
row 13 done | New Slack mutations exit 5 without an acknowledgement, while rejections and interrupted reads exit 4. | Use cliApiCall in bin/pi-quiver.ts with a mocked fetch to check HTTP responses against the CLI exit codes.
