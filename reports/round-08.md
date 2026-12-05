# Round 08 — 2026-12-05 19:21 UTC

Tier 1 (emulator). 185 passed, 7 failed across 11 scenarios.

| Scenario | Pass | Fail | Time | Exit |
|---|---|---|---|---|
| smoke | 5 | 0 | 6s | 0 |
| registration | 26 | 0 | 36s | 0 |
| full-flow | 1 | 0 | 255s | 0 |
| player-journey | 0 | 1 | 19s | 1 |
| admin-corrections | 19 | 3 | 113s | 1 |
| viewer | 19 | 0 | 85s | 0 |
| resilience | 16 | 0 | 202s | 0 |
| ten-players | 9 | 0 | 63s | 0 |
| spell-log | 50 | 3 | 62s | 1 |
| tablet-admin | 38 | 0 | 122s | 0 |
| tv-watchdog | 2 | 0 | 325s | 0 |

## Failures

### player-journey

- scenario completed without exception: TimeoutError: Waiting failed: 15000ms exceeded |     at new WaitTask (C:\domainkeskus\niitlahti.fi boardgame\BoardGame\node_modules\puppeteer-core\lib\cjs\puppeteer\common\WaitTask.js:49:34) |     at IsolatedWorld.waitForFunction (C:\domainkeskus\niitlahti.fi boardgame\BoardGame\node_modules\puppeteer-core\lib\cjs\puppeteer\api\Realm.js:25:26)

Screenshots: BoardGame/dev/tests/screenshots/emulator/player-journey/ — log: reports/logs/player-journey.log

### admin-corrections

- both admins agree on points after the result race: td={"1":{"name":"Tiimi 1","points":0,"gamesWon":0},"2":{"name":"Tiimi 2","points":0,"gamesWon":0},"3":{"name":"Tiimi 3","points":0,"gamesWon":0},"4":{"name":"Tiimi 4","points":0,"gamesWon":0},"5":{"name":"Tiimi 5","points":0,"gamesWon":0}} admin2={"1":{"name":"Tiimi 1","points":0,"gamesWon":0},"2":{"name":"Tiimi 2","points":0,"gamesWon":0},"3":{"name":"Tiimi 3","points":1,"gamesWon":1},"4":{"name":"Tiimi 4","points":1,"gamesWon":1},"5":{"name":"Tiimi 5","points":0,"gamesWon":0}}
- admin points match the document after the race: td local state differs from doc
- action log gained entries for the corrections: manual adjustment entries 0 -> 0 (expected +4)

Screenshots: BoardGame/dev/tests/screenshots/emulator/admin-corrections/ — log: reports/logs/admin-corrections.log

### spell-log

- W1: 11 spell_used_manual action-log docs for spell_window_1: got 12 (total 12)
- W1: action-log spell names equal the logged names: missing=[] extra=[]
- all 43 spells logged exactly once: count=44 unique=43

Screenshots: BoardGame/dev/tests/screenshots/emulator/spell-log/ — log: reports/logs/spell-log.log

## Verdicts

Filled in by hand after re-running the failed scenarios: `- scenario/check — CRITICAL|MAJOR|MINOR — real|flaky — repro — screenshot`.

First emulator round on the Round 1 + Round 2 branch (`fix/round2-2026-12`). Re-runs in reports/dev/ (2026-12-05, slots 1 and 2).

- admin-corrections / both admins agree on points after the result race, admin points match the document — MAJOR — real — two admins confirm the same match at the same moment: the loser's versioned save is refused (correct), but `rollbackConfirmResult` then restored the pre-click copies over the winner's state that the snapshot listener had already applied, so the losing page showed stale points until a reload. Fixed: the rollback keeps the server state when `stateVersion` moved since the click (unit test dev/tests/admin-confirm-rollback.test.js, 3 cases). Re-run 22/0.
- admin-corrections / action log gained entries for the corrections — harness — the scenario counted `points_awarded` with reason "manual adjustment"; since Round 2 a correction is a `points_changed` line with source `correction`. Scenario updated.
- spell-log / W1 11 docs, names equal, all 43 once — harness — the W1 step removes and re-adds an entry; since Round 2 entries are written at once and a removed one stays marked `undone: true`. Scenario now ignores undone docs and checks that the removed entry is marked undone. Re-run 54/0.
- player-journey / scenario completed without exception (15 s timeout at setup) — flaky — the KI-11 class stall of the setup context; the re-run got past it and found the next item.
- player-journey / home.html My Team card has a visible Team Details button — harness — Round 1 (f7b60a9) renamed the button to "Go to my team" (`#goToMyTeamBtn`). Scenario updated; re-run in reports/dev/.
