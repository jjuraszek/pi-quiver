# Ledger - loop engine
**Spec:** `doc/specs/2026-12-02-gh-51-slack-cli-pi-tool-parity.md`
base: e233470147b263cf311b773621ee0d6565b645a7
verification: env -u PI_CODING_AGENT_DIR npm run test:all
checks: commands
iterations: 2
allowance: 10
returned: 1 | home | dbc3dc39630e7df883e48bfb760f6195c3447b71

| row | status | attempts | evidence |
|---|---|---|---|
| 1 | done | 1 | timeout -k 30 120 node --test test/slack-cli.test.ts; 25 passed, 0 failed |
| 2 | done | 0 | timeout -k 30 120 node --test test/slack-cli.test.ts; 26 passed, 0 failed |
| 3 | done | 0 | timeout -k 30 120 node --test test/slack-cli.test.ts; 27 passed, 0 failed |
| 4 | done | 0 | timeout -k 30 120 node --test test/slack-cli.test.ts; 28 passed, 0 failed |
| 5 | open | 0 | |
| 6 | open | 0 | |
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
