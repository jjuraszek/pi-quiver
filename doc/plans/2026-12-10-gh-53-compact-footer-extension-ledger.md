# Ledger - loop engine
**Spec:** `doc/specs/2026-12-10-gh-53-compact-footer-extension.md`
base: 4b5522a29e801668179186c058a8b4e0a79be3bd
verification: env -u PI_CODING_AGENT_DIR npm run test:all
checks: commands
iterations: 1
allowance: 10
returned: seed | home | 2a0ccb341861313dbedff207d37c6af425014e0f

| row | status | attempts | evidence |
|---|---|---|---|
| 1 | open | 0 | timeout -k 30 30 node --test test/compact-footer.test.ts; 0 passed; 1 failed; ERR_MODULE_NOT_FOUND for extensions/compact-footer.ts |
| 2 | open | 0 | |
| 3 | cut | 0 | deviates: render 2 core lines plus an optional 3rd line for shared extension statuses (matching stock Pi's 3-line structure), keeping working directory, worktree/branch, session name, context usage, model/thinking, and shared statuses visible |
| 4 | open | 0 | |
| 5 | open | 0 | |

## Decisions
row 0 done | seeded 1 rows, closed 0 on baseline | row 1
