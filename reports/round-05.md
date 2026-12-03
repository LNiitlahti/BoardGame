# Round 05 — 2026-12-03 16:38 UTC — two groups on slots 2 and 0, full-flow on slot 1 with the fresh-context harness change

Tier 1 (emulator). 200 passed, 7 failed across 11 scenarios.

| Scenario | Pass | Fail | Time | Exit |
|---|---|---|---|---|
| smoke | 5 | 0 | 7s | 0 |
| registration | 26 | 0 | 41s | 0 |
| full-flow | 1 | 0 | 260s | 0 |
| player-journey | 16 | 1 | 133s | 1 |
| admin-corrections | 22 | 0 | 142s | 0 |
| viewer | 17 | 2 | 138s | 1 |
| resilience | 12 | 3 | 431s | 1 |
| ten-players | 9 | 0 | 91s | 0 |
| spell-log | 53 | 0 | 106s | 0 |
| tablet-admin | 38 | 0 | 134s | 0 |
| tv-watchdog | 1 | 1 | 336s | 1 |

## Failures

### player-journey

- chat sender shows a name, not an email: player02@e2e.test

Screenshots: BoardGame/dev/tests/screenshots/emulator/player-journey/ — log: reports/logs/player-journey.log

### viewer

- wrong id shows a visible not-found message: no not-found text among visible text (first 60: "17.58 | q-5r0 | q-5r1 | q-5r2 | q-5r3 | q-5r4 | q-5r5 | q-4r")
- bare view.html falls back to the cached tournament: #hfPhase ""

Screenshots: BoardGame/dev/tests/screenshots/emulator/viewer/ — log: reports/logs/viewer.log

### resilience

- admin write queued offline lands after reconnect (phase advanced): matches_in_progress -> matches_in_progress
- admin write queued offline lands in the doc within 90 s of reconnect: matches_in_progress -> matches_in_progress
- second admin offline write lands in the doc within 90 s of reconnect: scoring_vp -> scoring_vp

Screenshots: BoardGame/dev/tests/screenshots/emulator/resilience/ — log: reports/logs/resilience.log

### tv-watchdog

- TV does not reload during a quiet 4-minute match: reloads=1 marker survived=false first reload at 230s

Screenshots: BoardGame/dev/tests/screenshots/emulator/tv-watchdog/ — log: reports/logs/tv-watchdog.log

## Verdicts

Logs: slot 2 (smoke, registration, player-journey, viewer, tv-watchdog) under reports/logs/slot2/, slot 0 (admin-corrections, tablet-admin, ten-players, spell-log, resilience) under reports/logs/, slot 1 (full-flow) under reports/logs/slot1/.

- player-journey/chat sender e-mail — MINOR — real (KI-12, 5 of 5) — player-journey/
- viewer/wrong id, bare view.html — MINOR — real (KI-04, KI-05, 5 of 5) — viewer/
- tv-watchdog/reload at 230 s — CRITICAL — real (KI-01, 5 of 5) — tv-watchdog/
- resilience/offline admin write ×3 — MAJOR — real (KI-02, 5 of 5) — resilience/
- full-flow — 1 pass / 0 fail with the fresh-context change (f852b13); the KI-11 stall no longer blocks it.

New this round: nothing. Also this evening: the 60-minute TV soak passed (no reload, heap flat at 3.3 MB, no errors, one write per minute), and the team.html list checks added after the owner's last-event notes pass (19/1 with KI-12).

Stop condition met: rounds 04 and 05 found nothing new after round 03. The loop pauses here; the ranked list is docs/FIX_PLAN.md.
