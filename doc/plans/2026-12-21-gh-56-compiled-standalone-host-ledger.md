# Ledger - loop engine
**Spec:** `doc/specs/2026-12-21-gh-56-compiled-standalone-host.md`
base: 01f242c6a3d06751451af2d30b2dda739f4bb6e2
verification: env -u PI_CODING_AGENT_DIR npm run test:all
checks: commands
iterations: 1
allowance: 10
returned: seed | home | dd891f3354d35ebd2a62cbb9eeaa6ff07429b321

| row | status | attempts | evidence |
|---|---|---|---|
| 1 | open | 0 | timeout -k 30 150 env -u PI_CODING_AGENT_DIR node --test test/unpdf-worker.test.ts; 6 passed, 4 failed, 0 skipped; pi-bin reentered Pi with empty PATH and broken node; bun loaded the project preload and returned invalid JSON in both cases |
| 2 | open | 0 | |
| 3 | open | 0 | |
| 4 | open | 0 | |
| 5 | open | 0 | |

## Decisions

row 0 done | seeded 1 rows, closed 0 on baseline | 1
