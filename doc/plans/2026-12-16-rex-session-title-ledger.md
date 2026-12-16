# Ledger - loop engine
**Spec:** `doc/specs/2026-12-16-rex-session-title.md`
base: 7db214fdc0afb2028500d9e315d6c55af43cf03a
verification: env -u PI_CODING_AGENT_DIR npm run test:all
checks: commands
iterations: 1
allowance: 10
returned: seed | home | e5cf4edad6176a9e25bad4d5b3c629c87c9f0e70

| row | status | attempts | evidence |
|---|---|---|---|
| 1 | open | 0 | timeout -k 30 60 env -u PI_CODING_AGENT_DIR node --test test/session-name.test.ts; 98 passed, 15 failed; missing isRexActive and no Login title on auto-name; unregistered rexTab causes 13 notification mismatches |
| 2 | open | 0 | |
| 3 | open | 0 | |
| 4 | open | 0 | |
| 5 | open | 0 | |

## Decisions
row 0 done | seeded 1 rows, closed 0 on baseline | 1
