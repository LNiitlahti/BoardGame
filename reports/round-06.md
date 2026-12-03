# Round 06 — 2026-12-03 17:48 UTC — confirmation round after the Phase 4 fixes (7a870fd); three groups on slots 1, 2 and 3

Tier 1 (emulator). 213 passed, 0 failed across 11 scenarios.

| Scenario | Pass | Fail | Time | Exit |
|---|---|---|---|---|
| smoke | 5 | 0 | 6s | 0 |
| registration | 26 | 0 | 37s | 0 |
| full-flow | 1 | 0 | 258s | 0 |
| player-journey | 22 | 0 | 95s | 0 |
| admin-corrections | 22 | 0 | 89s | 0 |
| viewer | 19 | 0 | 109s | 0 |
| resilience | 16 | 0 | 201s | 0 |
| ten-players | 9 | 0 | 65s | 0 |
| spell-log | 53 | 0 | 63s | 0 |
| tablet-admin | 38 | 0 | 115s | 0 |
| tv-watchdog | 2 | 0 | 323s | 0 |

No failures.

Logs: slot 1 (smoke, registration, player-journey, viewer, tv-watchdog) under reports/logs/slot1/, slot 2 (admin-corrections, tablet-admin, ten-players, spell-log, resilience) under reports/logs/slot2/, slot 3 (full-flow) under reports/logs/slot3/.

Fixes confirmed this round (each check that failed in rounds 02–05 now passes):

- KI-01 TV reload on a quiet match — tv-watchdog 2/0 (b4ce02e)
- KI-02 offline phase click lost — resilience 16/0, the click is refused and one click after reconnect advances one phase (65b2746)
- KI-03 spell-log copy fire-and-forget — spell-log 53/0 (d0b1ade; 53/0 in 4 runs today)
- KI-04 wrong TV id, KI-05 bare view.html — viewer 19/0 (8401193, 54342b6)
- KI-12 chat sender e-mail — player-journey 22/0 (458d73e)
- KI-07 — closed as a test artefact (6eb22a3)
- KI-17 — fixed in code (7fd27c9), not testable here; Tue rehearsal

Not fixed: KI-18 (abandoned, see KI-19/KI-20 in docs/KNOWN_ISSUES.md, procedures only).

Harness note: the viewer's Setup / VP Scoring title checks failed 6 of 6 after the fixes. Not an app regression (reverting each app commit changed nothing): since f852b13 the admin page opens inside the emulator-only KI-11 stall of the setup.html context, whose write stream queues for about 40 s while reads answer. `openAdmin` now awaits one write before the walk (7a870fd); this run measured the stall at 28–39 s in three scenarios on slot 1 and under 15 ms elsewhere.

Verdict: all planned fixes confirmed; 213/0 is the first clean round. Code is frozen for fixes from here unless the Tue rehearsal on production shows something new.
