# Ledger - loop engine
**Spec:** `doc/specs/2026-12-02-gh-51-slack-cli-pi-tool-parity.md`
base: e233470147b263cf311b773621ee0d6565b645a7
verification: env -u PI_CODING_AGENT_DIR npm run test:all
checks: commands
iterations: 3
allowance: 10
returned: 5 | home | 1891b5cf8eacc8d806599a843f1511dd32ce9beb

| row | status | attempts | evidence |
|---|---|---|---|
| 1 | done | 1 | timeout -k 30 120 node --test test/slack-cli.test.ts; 25 passed, 0 failed |
| 2 | done | 0 | timeout -k 30 120 node --test test/slack-cli.test.ts; 26 passed, 0 failed |
| 3 | done | 0 | timeout -k 30 120 node --test test/slack-cli.test.ts; 27 passed, 0 failed |
| 4 | done | 0 | timeout -k 30 120 node --test test/slack-cli.test.ts; 28 passed, 0 failed |
| 5 | done | 1 | timeout -k 30 120 node --test test/slack-cli.test.ts; 29 passed, 0 failed |
| 6 | done | 0 | timeout -k 30 120 node --test test/slack-cli.test.ts; 30 passed, 0 failed |
| 7 | open | 0 | |
| 8 | open | 0 | |
| 9 | open | 0 | |
| 10 | open | 0 | |
| 11 | open | 0 | |
| 12 | open | 0 | |
| 13 | open | 0 | |
| 14 | open | 0 | |

## Decisions

row 0 done | seeded 1 rows, closed 0 on baseline | row 1
row 1 done | Slack update edits text, blocks or both and prints the edited message permalink for either identity. | Extend SLACK_COMMANDS in bin/pi-quiver.ts to declare allowed flags for later commands.
row 2 done | Slack delete removes one message by channel and timestamp and prints only its timestamp. | Reuse the delete wire test in test/slack-cli.test.ts to check that no permalink lookup runs.
row 3 done | Slack pin pins one message by channel and timestamp and prints its permalink. | Use the pin wire test in test/slack-cli.test.ts as a fixture for permalink failure cases.
row 4 done | Slack upload sends the original file bytes with the supplied metadata and prints the file ID and available permalink. | Extend the upload cases in test/slack-cli.test.ts to exercise failures at each upload step.
row 5 done | Slack thread reads by permalink or coordinates, prints compact or raw messages and reports a cursor for capped reads. | Reuse resolveWorkspace in lib/slack-cache.ts for commands that need the acting workspace and cache path.
row 6 done | Slack search sends the original query with count and page options and prints the pi tool's result text. | Use searchResultText in lib/slack-core.ts for the shared total and page trailer.
