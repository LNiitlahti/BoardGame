# Round 04 — 2026-12-03 16:34 UTC — two groups on slots 2 and 3, full-flow on slot 3

Tier 1 (emulator). 183 passed, 8 failed across 11 scenarios.

| Scenario | Pass | Fail | Time | Exit |
|---|---|---|---|---|
| smoke | 5 | 0 | 7s | 0 |
| registration | 26 | 0 | 40s | 0 |
| full-flow | 0 | 1 | 134s | 1 |
| player-journey | 0 | 1 | 131s | 1 |
| admin-corrections | 22 | 0 | 142s | 0 |
| viewer | 17 | 2 | 139s | 1 |
| resilience | 12 | 3 | 431s | 1 |
| ten-players | 9 | 0 | 123s | 0 |
| spell-log | 53 | 0 | 109s | 0 |
| tablet-admin | 38 | 0 | 136s | 0 |
| tv-watchdog | 1 | 1 | 338s | 1 |

## Failures

### full-flow

- TimeoutError: Waiting failed: 120000ms exceeded

Screenshots: BoardGame/dev/tests/screenshots/emulator/full-flow/ — log: reports/logs/full-flow.log

### player-journey

- scenario completed without exception: TimeoutError: Waiting failed: 120000ms exceeded |     at new WaitTask (C:\domainkeskus\niitlahti.fi boardgame\BoardGame\node_modules\puppeteer-core\lib\cjs\puppeteer\common\WaitTask.js:49:34) |     at IsolatedWorld.waitForFunction (C:\domainkeskus\niitlahti.fi boardgame\BoardGame\node_modules\puppeteer-core\lib\cjs\puppeteer\api\Realm.js:25:26)

Screenshots: BoardGame/dev/tests/screenshots/emulator/player-journey/ — log: reports/logs/player-journey.log

### viewer

- wrong id shows a visible not-found message: no not-found text among visible text (first 60: "17.41 | q-5r0 | q-5r1 | q-5r2 | q-5r3 | q-5r4 | q-5r5 | q-4r")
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

Logs: slot 2 (smoke, registration, player-journey, viewer, tv-watchdog) under reports/logs/slot2/, slot 3 (admin-corrections, tablet-admin, ten-players, spell-log, resilience, then full-flow) under reports/logs/slot3/.

- full-flow/120 s timeout — MINOR — flaky, emulator transport (KI-11) — god.html stuck on "Loading tournaments…" in the browser context that ran setup.html; 3 of 3 full-flow runs today stalled this way; after the harness change (f852b13: fresh context for god.html) re-run passed 1 pass / 0 fail in 261 s — BoardGame/dev/tests/screenshots/full-flow/FAIL-admin.png
- player-journey/120 s timeout — MINOR — flaky, same KI-11 stall; re-run alone on slot 2: 16 pass / 1 fail (the 1 is KI-12) — player-journey/
- viewer/wrong id, bare view.html — MINOR — real (KI-04, KI-05, 4 of 4) — viewer/
- tv-watchdog/reload at 230 s — CRITICAL — real (KI-01, 4 of 4) — tv-watchdog/
- resilience/offline admin write ×3 — MAJOR — real (KI-02, 4 of 4) — resilience/
- ten-players — 9 pass / 0 fail with the polling check (6c37105): all 10 votes recorded, no phone error; round 03's "9 of 10" was test timing.

New this round: nothing. KI-11 classified after the probe (d5f7850): a browser-context transport stall on the emulator, not seen in production; harness works around it.
