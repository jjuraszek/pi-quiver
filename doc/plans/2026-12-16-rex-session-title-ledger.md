# Ledger - loop engine
**Spec:** `doc/specs/2026-12-16-rex-session-title.md`
base: 7db214fdc0afb2028500d9e315d6c55af43cf03a
verification: env -u PI_CODING_AGENT_DIR npm run test:all
checks: commands
iterations: 3
allowance: 10
returned: 3 | home | 555a136ed0dfda2150625e2a999f682fe683603f

| row | status | attempts | evidence |
|---|---|---|---|
| 1 | done | 1 | timeout -k 30 60 env -u PI_CODING_AGENT_DIR node --test --test-reporter=dot test/session-name.test.ts; 0 failures; auto-name and turn wrote Login, revisit wrote #42, manual rename wrote Review login retry logic |
| 2 | done | 0 | timeout -k 30 60 env -u PI_CODING_AGENT_DIR node --test --test-reporter=dot test/session-name.test.ts; built-in rename wrote the short Rex title immediately with no extra Ghostty write; disabled hook left names and titles untouched |
| 3 | done | 1 | timeout -k 30 60 env -u PI_CODING_AGENT_DIR node --test --test-reporter=dot test/session-name.test.ts; 0 failures; deferred write restored #42 and turn_start recovered after a late host write; stale sessions, name drift, timer cancellation and eligibility checks passed |
| 4 | done | 0 | timeout -k 30 60 env -u PI_CODING_AGENT_DIR node --test --test-reporter=dot test/session-name.test.ts; manual command wrote #42 with automatic naming disabled; ineligible and unnamed cases made zero title calls |
| 5 | done | 0 | timeout -k 30 60 env -u PI_CODING_AGENT_DIR node --test --test-reporter=dot test/session-name.test.ts test/extension-config.test.ts; 0 failures; shorthand, layered fallback, registry and combined sinks passed |

## Decisions
row 0 done | seeded 1 rows, closed 0 on baseline | 1
row 1 done | Added a default-on Rex title sink for auto-naming, manual renames, revisits and turn re-assertion, and documented the setting. | Use titleSetter(ctx) and renameRexTab in extensions/session-name.ts to write the derived label after Pi updates its title.
row 5 done | Registered rexTab and verified its default, shorthand, layered fallback and independence from Ghostty and Herdr. | Use the combined-sink test in test/session-name.test.ts to exercise Rex alongside fake Herdr and captured Ghostty writes.
row 4 done | Verified manual naming when automation is off and zero title writes for unnamed, blank or ineligible sessions. | nothing new to build on
row 2 done | Updated Rex immediately after built-in renames without changing Ghostty write timing and reset cached labels on external clears. | Use the non-echo branch of session_info_changed in extensions/session-name.ts to cancel deferred startup writes before handling clears.
row 3 done | Restored short Rex titles after resume or reload with an unreferenced timer that checks the session and name and cancels on renames, clears, turns and session changes. | Use clearStartupTitleTimer in extensions/session-name.ts to cancel a pending title write.
