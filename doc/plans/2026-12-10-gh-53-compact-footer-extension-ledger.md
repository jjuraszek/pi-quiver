# Ledger - loop engine
**Spec:** `doc/specs/2026-12-10-gh-53-compact-footer-extension.md`
base: 4b5522a29e801668179186c058a8b4e0a79be3bd
verification: env -u PI_CODING_AGENT_DIR npm run test:all
checks: commands
iterations: 2
allowance: 10
returned: 1 | home | 5eda5917eae1f17f36589bfb2edaf9e458687693

| row | status | attempts | evidence |
|---|---|---|---|
| 1 | done | 1 | timeout -k 30 30 node --test test/compact-footer.test.ts; 5 passed; 0 failed |
| 2 | done | 0 | timeout -k 30 30 node --test test/compact-footer.test.ts; 5 passed; 0 failed |
| 3 | cut | 0 | deviates: render 2 core lines plus an optional 3rd line for shared extension statuses (matching stock Pi's 3-line structure), keeping working directory, worktree/branch, session name, context usage, model/thinking, and shared statuses visible |
| 4 | done | 0 | timeout -k 30 30 node --test test/compact-footer.test.ts; 5 passed; 0 failed |
| 5 | done | 0 | timeout -k 30 30 node --test test/compact-footer.test.ts; 5 passed; 0 failed |

## Decisions
row 0 done | seeded 1 rows, closed 0 on baseline | row 1
row 1 done | Added extensions/compact-footer.ts with quiver.compactFooter registration, default-off TUI footer replacement, and prefix-hidden context usage display. | Reuse renderCompactFooterLines, WorktreeTracker, and DEFAULT_CONFIG/coerce in extensions/compact-footer.ts.
row 2 done | Added showUsagePrefix opt-back session accounting, layer coercion validation, and disabled-footer restoration tests and docs. | Reuse computeUsagePrefixData and coerce from extensions/compact-footer.ts.
row 4 done | Verified 48- and 120-column width budgeting, worktree tracking, priority status preservation, and per-frame caching in test/compact-footer.test.ts. | Reuse inspectGitWorktree, listLinkedWorktrees, and renderCompactFooterLines from extensions/compact-footer.ts.
row 5 done | Verified non-TUI modes (print, json, rpc, undefined) leave the footer untouched and complete without error across all hooks and worktree events. | nothing new to build on
