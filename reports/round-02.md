# Round 02 — 2026-12-03 14:40 UTC — first full round

Tier 1 (emulator). 196 passed, 8 failed across 11 scenarios.

| Scenario | Pass | Fail | Time | Exit |
|---|---|---|---|---|
| smoke | 5 | 0 | 6s | 0 |
| registration | 24 | 2 | 23s | 1 |
| full-flow | 0 | 1 | 0s | 1 |
| player-journey | 16 | 1 | 155s | 1 |
| admin-corrections | 22 | 0 | 146s | 0 |
| viewer | 17 | 2 | 139s | 1 |
| resilience | 12 | 1 | 208s | 1 |
| ten-players | 8 | 0 | 108s | 0 |
| spell-log | 53 | 0 | 109s | 0 |
| tablet-admin | 38 | 0 | 135s | 0 |
| tv-watchdog | 1 | 1 | 340s | 1 |

## Failures

### registration

- closeSharedLink sets expiresAt to the past: Thu Dec 10 2026 16:17:54 GMT+0200 (Itä-Euroopan normaaliaika)
- closed link shows "invite link has expired": got "Registration successful! Redirecting..."

Screenshots: BoardGame/dev/tests/screenshots/emulator/registration/ — log: reports/logs/registration.log

### full-flow

- Error: Could not find Chrome (ver. 145.0.7632.77). This can occur if either

Screenshots: BoardGame/dev/tests/screenshots/emulator/full-flow/ — log: reports/logs/full-flow.log

### player-journey

- chat sender shows a name, not an email: player02@e2e.test

Screenshots: BoardGame/dev/tests/screenshots/emulator/player-journey/ — log: reports/logs/player-journey.log

### viewer

- wrong id shows a visible not-found message: no not-found text among visible text (first 60: "16.25 | q-5r0 | q-5r1 | q-5r2 | q-5r3 | q-5r4 | q-5r5 | q-4r")
- bare view.html falls back to the cached tournament: #hfPhase ""

Screenshots: BoardGame/dev/tests/screenshots/emulator/viewer/ — log: reports/logs/viewer.log

### resilience

- admin write queued offline lands after reconnect (phase advanced): matches_in_progress -> matches_in_progress

Screenshots: BoardGame/dev/tests/screenshots/emulator/resilience/ — log: reports/logs/resilience.log

### tv-watchdog

- TV does not reload during a quiet 4-minute match: reloads=1 marker survived=false first reload at 230s

Screenshots: BoardGame/dev/tests/screenshots/emulator/tv-watchdog/ — log: reports/logs/tv-watchdog.log

## Verdicts

- registration/closeSharedLink sets expiresAt to the past — MINOR — flaky (test timing: the check reads the doc 800 ms after the close; the write landed later) — repro: run the scenario twice — fix on the test side: poll up to 10 s.
- registration/closed link shows "invite link has expired" — same cause as above (the sign-up ran before the close landed) — flaky.
- full-flow/Could not find Chrome — MINOR — real, test harness: `e2e-full-flow.js` launches puppeteer without the harness fallback to the installed Chrome; the bundled Chrome is not downloaded on this machine — fix on the test side.
- player-journey/chat sender shows a name, not an email — MINOR — real — repro: register a player (no Auth displayName, as login.html does), send a chat message from team.html: the sender label is the e-mail address — KI-12, now confirmed.
- viewer/wrong id shows a visible not-found message — MINOR — real — KI-04 — screenshot: BoardGame/dev/tests/screenshots/emulator/viewer/.
- viewer/bare view.html falls back to the cached tournament — MINOR — real — KI-05.
- resilience/admin write queued offline lands after reconnect — MAJOR — real (2 of 2 runs) — repro: admin offline, click End Round, back online, tournament doc keeps `matches_in_progress` for 20 s while the page shows the next phase — KI-02.
- tv-watchdog/TV does not reload during a quiet 4-minute match — CRITICAL — real (2 of 2 runs, reload at 225-240 s) — KI-01 — screenshots: BoardGame/dev/tests/screenshots/emulator/tv-watchdog/.

Net: 5 real app findings (1 CRITICAL, 1 MAJOR, 3 MINOR), 2 flaky test checks, 1 harness problem. Nothing new versus the scenario development runs except the chat e-mail confirmation.
