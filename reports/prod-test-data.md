# Production test data created by Tier 2 smoke runs

Written by `BoardGame/dev/tests/prod-smoke.js`. Each run appends one section below.

The standing e2e player accounts (PLAYER1..14 in `BoardGame/dev/tests/.env.e2e`) already exist in production and are re-used. No users and no referral codes are ever created by these runs.

Besides documents inside `tournaments/E2E-TEST-*`, the only other production write is the one god.html's own link action makes: `users/{uid}.assignedTournamentId` of the standing player accounts used.

**Nothing listed here may be deleted without the owner's say-so.** The two archived past tournaments must never be touched.

## 2026-12-07 - E2E-TEST-2026-12-07 - PASSED

- Run: 1 of 3 on 2026-12-07; finished 2026-12-07T17:03:20.848Z
- Estimate: ~45 writes, ~150 reads
- Paths touched (all additions, nothing deleted):
  - `tournaments/E2E-TEST-2026-12-07`
  - `tournaments/E2E-TEST-2026-12-07/eventLog`
  - `tournaments/E2E-TEST-2026-12-07/actionLog`
  - `tournaments/E2E-TEST-2026-12-07/matches`
  - `tournaments/E2E-TEST-2026-12-07/meta`
  - `tournaments/E2E-TEST-2026-12-07/onboarding`
- Player docs whose `assignedTournamentId` was changed by the god.html link (set to `E2E-TEST-2026-12-07`):
  - `users/Yqq7Fa6oMPVm4bVwrUf12Oas9Py2` (PLAYER1)
  - `users/wO4rAuInIQZGmbnC91FCx4t1ABy2` (PLAYER2)
  - `users/wJmUz7iu9JYdZQeI8P3dEgY0Hj42` (PLAYER3)
  - `users/uEgTRuGZ32MSzH4CPYpyrwc8ezc2` (PLAYER4)
  - `users/28bOfUUzVSh8LKAlW9Vd3TQRh3g2` (PLAYER5)
  - `users/9sbkJtRR5hQsogbhztu0OzvjURp1` (PLAYER6)
  - `users/Dd1r0SshSROmWw4dEMOXriOJyuN2` (PLAYER7)
  - `users/Dd9a3afxekfAbGCkYpPaU31mDxt1` (PLAYER8)
  - `users/0HpctS1C37MGo3i19gAImUXqAM73` (PLAYER9)
  - `users/bMqJpgBbHOc4LVkP5cvsgchjj292` (PLAYER10)
- Reminder: nothing here may be deleted without the owner's say-so.

## 2026-12-07 - E2E-TEST-2026-12-07-2 - rehearsal probe FAILED

- Run: 2 of 3 on 2026-12-07 (scratchpad rehearsal-live.js, scripted Tue rehearsal list); finished 2026-12-07T17:09:42.961Z
- Paths touched (all additions, nothing deleted):
  - `tournaments/E2E-TEST-2026-12-07-2`
  - `tournaments/E2E-TEST-2026-12-07-2/eventLog`
  - `tournaments/E2E-TEST-2026-12-07-2/actionLog`
  - `tournaments/E2E-TEST-2026-12-07-2/matches`
  - `tournaments/E2E-TEST-2026-12-07-2/meta`
  - `tournaments/E2E-TEST-2026-12-07-2/onboarding`
- Player docs whose `assignedTournamentId` was changed by the god.html link (set to `E2E-TEST-2026-12-07-2`):
  - `users/Yqq7Fa6oMPVm4bVwrUf12Oas9Py2` (PLAYER1)
  - `users/wO4rAuInIQZGmbnC91FCx4t1ABy2` (PLAYER2)
  - `users/wJmUz7iu9JYdZQeI8P3dEgY0Hj42` (PLAYER3)
  - `users/uEgTRuGZ32MSzH4CPYpyrwc8ezc2` (PLAYER4)
  - `users/28bOfUUzVSh8LKAlW9Vd3TQRh3g2` (PLAYER5)
  - `users/9sbkJtRR5hQsogbhztu0OzvjURp1` (PLAYER6)
  - `users/Dd1r0SshSROmWw4dEMOXriOJyuN2` (PLAYER7)
  - `users/Dd9a3afxekfAbGCkYpPaU31mDxt1` (PLAYER8)
  - `users/0HpctS1C37MGo3i19gAImUXqAM73` (PLAYER9)
  - `users/bMqJpgBbHOc4LVkP5cvsgchjj292` (PLAYER10)
- Reminder: nothing here may be deleted without the owner's say-so.

## 2026-12-07 - e2e-fullflow-1796663033437 - full-flow PASSED

- Run: BoardGame/dev/tests/e2e-full-flow.js with BASE_URL=https://boardgame.niitlahti.fi, --rounds=2 --teams=5; finished 2026-12-07 (2 rounds, 5 matches, undo, finish, winner on view.html). Not counted in the 3-per-day smoke cap (different script).
- Paths touched (all additions, nothing deleted):
  - `tournaments/e2e-fullflow-1796663033437`
  - `tournaments/e2e-fullflow-1796663033437/eventLog`
  - `tournaments/e2e-fullflow-1796663033437/actionLog`
  - `tournaments/e2e-fullflow-1796663033437/matches`
  - `tournaments/e2e-fullflow-1796663033437/meta`
  - `tournaments/e2e-fullflow-1796663033437/onboarding`
- Player docs whose `assignedTournamentId` was changed by the god.html link (set to `e2e-fullflow-1796663033437`, later overwritten by the rehearsal probe run):
  - `users/Yqq7Fa6oMPVm4bVwrUf12Oas9Py2` (PLAYER1)
  - `users/wO4rAuInIQZGmbnC91FCx4t1ABy2` (PLAYER2)
  - `users/wJmUz7iu9JYdZQeI8P3dEgY0Hj42` (PLAYER3)
  - `users/uEgTRuGZ32MSzH4CPYpyrwc8ezc2` (PLAYER4)
  - `users/28bOfUUzVSh8LKAlW9Vd3TQRh3g2` (PLAYER5)
  - `users/9sbkJtRR5hQsogbhztu0OzvjURp1` (PLAYER6)
  - `users/Dd1r0SshSROmWw4dEMOXriOJyuN2` (PLAYER7)
  - `users/Dd9a3afxekfAbGCkYpPaU31mDxt1` (PLAYER8)
  - `users/0HpctS1C37MGo3i19gAImUXqAM73` (PLAYER9)
  - `users/bMqJpgBbHOc4LVkP5cvsgchjj292` (PLAYER10)
- Reminder: nothing here may be deleted without the owner's say-so.

## 2026-12-07 - E2E-TEST-2026-12-07-2 - rehearsal probe FAILED

- Run: 2 of 3 on 2026-12-07 (scratchpad rehearsal-live.js, scripted Tue rehearsal list); finished 2026-12-07T17:11:17.127Z
- Paths touched (all additions, nothing deleted):
  - `tournaments/E2E-TEST-2026-12-07-2`
  - `tournaments/E2E-TEST-2026-12-07-2/eventLog`
  - `tournaments/E2E-TEST-2026-12-07-2/actionLog`
  - `tournaments/E2E-TEST-2026-12-07-2/matches`
  - `tournaments/E2E-TEST-2026-12-07-2/meta`
  - `tournaments/E2E-TEST-2026-12-07-2/onboarding`
- Player docs whose `assignedTournamentId` was changed by the god.html link (set to `E2E-TEST-2026-12-07-2`):
  - (resumed run: see the earlier section for this tournament)
- Reminder: nothing here may be deleted without the owner's say-so.

## 2026-12-07 - E2E-TEST-2026-12-07-2 - rehearsal probe FAILED

- Run: 2 of 3 on 2026-12-07 (scratchpad rehearsal-live.js, scripted Tue rehearsal list); finished 2026-12-07T17:13:23.954Z
- Paths touched (all additions, nothing deleted):
  - `tournaments/E2E-TEST-2026-12-07-2`
  - `tournaments/E2E-TEST-2026-12-07-2/eventLog`
  - `tournaments/E2E-TEST-2026-12-07-2/actionLog`
  - `tournaments/E2E-TEST-2026-12-07-2/matches`
  - `tournaments/E2E-TEST-2026-12-07-2/meta`
  - `tournaments/E2E-TEST-2026-12-07-2/onboarding`
- Player docs whose `assignedTournamentId` was changed by the god.html link (set to `E2E-TEST-2026-12-07-2`):
  - (resumed run: see the earlier section for this tournament)
- Reminder: nothing here may be deleted without the owner's say-so.

## 2026-12-07 - E2E-TEST-2026-12-07-2 - rehearsal probe FAILED

- Run: 2 of 3 on 2026-12-07 (scratchpad rehearsal-live.js, scripted Tue rehearsal list); finished 2026-12-07T17:14:37.021Z
- Paths touched (all additions, nothing deleted):
  - `tournaments/E2E-TEST-2026-12-07-2`
  - `tournaments/E2E-TEST-2026-12-07-2/eventLog`
  - `tournaments/E2E-TEST-2026-12-07-2/actionLog`
  - `tournaments/E2E-TEST-2026-12-07-2/matches`
  - `tournaments/E2E-TEST-2026-12-07-2/meta`
  - `tournaments/E2E-TEST-2026-12-07-2/onboarding`
- Player docs whose `assignedTournamentId` was changed by the god.html link (set to `E2E-TEST-2026-12-07-2`):
  - (resumed run: see the earlier section for this tournament)
- Reminder: nothing here may be deleted without the owner's say-so.

## 2026-12-07 - E2E-TEST-2026-12-07-2 - rehearsal probe FAILED

- Run: 2 of 3 on 2026-12-07 (scratchpad rehearsal-live.js, scripted Tue rehearsal list); finished 2026-12-07T17:15:40.028Z
- Paths touched (all additions, nothing deleted):
  - `tournaments/E2E-TEST-2026-12-07-2`
  - `tournaments/E2E-TEST-2026-12-07-2/eventLog`
  - `tournaments/E2E-TEST-2026-12-07-2/actionLog`
  - `tournaments/E2E-TEST-2026-12-07-2/matches`
  - `tournaments/E2E-TEST-2026-12-07-2/meta`
  - `tournaments/E2E-TEST-2026-12-07-2/onboarding`
- Player docs whose `assignedTournamentId` was changed by the god.html link (set to `E2E-TEST-2026-12-07-2`):
  - (resumed run: see the earlier section for this tournament)
- Reminder: nothing here may be deleted without the owner's say-so.

## 2026-12-07 - E2E-TEST-2026-12-07-2 - rehearsal probe FAILED

- Run: 2 of 3 on 2026-12-07 (scratchpad rehearsal-live.js, scripted Tue rehearsal list); finished 2026-12-07T17:20:20.185Z
- Paths touched (all additions, nothing deleted):
  - `tournaments/E2E-TEST-2026-12-07-2`
  - `tournaments/E2E-TEST-2026-12-07-2/eventLog`
  - `tournaments/E2E-TEST-2026-12-07-2/actionLog`
  - `tournaments/E2E-TEST-2026-12-07-2/matches`
  - `tournaments/E2E-TEST-2026-12-07-2/meta`
  - `tournaments/E2E-TEST-2026-12-07-2/onboarding`
- Player docs whose `assignedTournamentId` was changed by the god.html link (set to `E2E-TEST-2026-12-07-2`):
  - (resumed run: see the earlier section for this tournament)
- Reminder: nothing here may be deleted without the owner's say-so.

## 2026-12-07 - E2E-TEST-2026-12-07-2 - rehearsal probe PASSED

- Run: 2 of 3 on 2026-12-07 (scratchpad rehearsal-live.js, scripted Tue rehearsal list); finished 2026-12-07T17:24:22.106Z
- Paths touched (all additions, nothing deleted):
  - `tournaments/E2E-TEST-2026-12-07-2`
  - `tournaments/E2E-TEST-2026-12-07-2/eventLog`
  - `tournaments/E2E-TEST-2026-12-07-2/actionLog`
  - `tournaments/E2E-TEST-2026-12-07-2/matches`
  - `tournaments/E2E-TEST-2026-12-07-2/meta`
  - `tournaments/E2E-TEST-2026-12-07-2/onboarding`
- Player docs whose `assignedTournamentId` was changed by the god.html link (set to `E2E-TEST-2026-12-07-2`):
  - (resumed run: see the earlier section for this tournament)
- Reminder: nothing here may be deleted without the owner's say-so.

## 2026-12-07 - E2E-TEST-2026-12-07-3 - rehearsal PASSED

- Run: 3 of 3 on 2026-12-07 (dev/tests/prod-rehearsal.js); finished 2026-12-07T19:51:41.785Z
- Checks: 37 passed, 0 failed
- Paths touched (all additions, nothing deleted):
  - `tournaments/E2E-TEST-2026-12-07-3`
  - `tournaments/E2E-TEST-2026-12-07-3/eventLog`
  - `tournaments/E2E-TEST-2026-12-07-3/actionLog`
  - `tournaments/E2E-TEST-2026-12-07-3/matches`
  - `tournaments/E2E-TEST-2026-12-07-3/meta`
  - `tournaments/E2E-TEST-2026-12-07-3/onboarding`
- Player docs whose `assignedTournamentId` was changed by the god.html link (set to `E2E-TEST-2026-12-07-3`):
  - `users/Yqq7Fa6oMPVm4bVwrUf12Oas9Py2` (PLAYER1)
  - `users/wO4rAuInIQZGmbnC91FCx4t1ABy2` (PLAYER2)
  - `users/wJmUz7iu9JYdZQeI8P3dEgY0Hj42` (PLAYER3)
  - `users/uEgTRuGZ32MSzH4CPYpyrwc8ezc2` (PLAYER4)
  - `users/28bOfUUzVSh8LKAlW9Vd3TQRh3g2` (PLAYER5)
  - `users/9sbkJtRR5hQsogbhztu0OzvjURp1` (PLAYER6)
  - `users/Dd1r0SshSROmWw4dEMOXriOJyuN2` (PLAYER7)
  - `users/Dd9a3afxekfAbGCkYpPaU31mDxt1` (PLAYER8)
  - `users/0HpctS1C37MGo3i19gAImUXqAM73` (PLAYER9)
  - `users/bMqJpgBbHOc4LVkP5cvsgchjj292` (PLAYER10)
- Reminder: nothing here may be deleted without the owner's say-so.

## 2026-12-08 - E2E-TEST-2026-12-08-1 - rehearsal PASSED

- Run: 1 of 3 on 2026-12-08 (dev/tests/prod-rehearsal.js); finished 2026-12-08T16:28:40.636Z
- Checks: 38 passed, 0 failed
- Paths touched (all additions, nothing deleted):
  - `tournaments/E2E-TEST-2026-12-08-1`
  - `tournaments/E2E-TEST-2026-12-08-1/eventLog`
  - `tournaments/E2E-TEST-2026-12-08-1/actionLog`
  - `tournaments/E2E-TEST-2026-12-08-1/matches`
  - `tournaments/E2E-TEST-2026-12-08-1/meta`
  - `tournaments/E2E-TEST-2026-12-08-1/onboarding`
- Player docs whose `assignedTournamentId` was changed by the god.html link (set to `E2E-TEST-2026-12-08-1`):
  - `users/Yqq7Fa6oMPVm4bVwrUf12Oas9Py2` (PLAYER1)
  - `users/wO4rAuInIQZGmbnC91FCx4t1ABy2` (PLAYER2)
  - `users/wJmUz7iu9JYdZQeI8P3dEgY0Hj42` (PLAYER3)
  - `users/uEgTRuGZ32MSzH4CPYpyrwc8ezc2` (PLAYER4)
  - `users/28bOfUUzVSh8LKAlW9Vd3TQRh3g2` (PLAYER5)
  - `users/9sbkJtRR5hQsogbhztu0OzvjURp1` (PLAYER6)
  - `users/Dd1r0SshSROmWw4dEMOXriOJyuN2` (PLAYER7)
  - `users/Dd9a3afxekfAbGCkYpPaU31mDxt1` (PLAYER8)
  - `users/0HpctS1C37MGo3i19gAImUXqAM73` (PLAYER9)
  - `users/bMqJpgBbHOc4LVkP5cvsgchjj292` (PLAYER10)
- Reminder: nothing here may be deleted without the owner's say-so.

## 2026-12-08 - E2E-TEST-2026-12-08-2 - rehearsal PASSED

- Run: 2 of 3 on 2026-12-08 (dev/tests/prod-rehearsal.js); finished 2026-12-08T17:41:20.679Z
- Checks: 38 passed, 0 failed
- Paths touched (all additions, nothing deleted):
  - `tournaments/E2E-TEST-2026-12-08-2`
  - `tournaments/E2E-TEST-2026-12-08-2/eventLog`
  - `tournaments/E2E-TEST-2026-12-08-2/actionLog`
  - `tournaments/E2E-TEST-2026-12-08-2/matches`
  - `tournaments/E2E-TEST-2026-12-08-2/meta`
  - `tournaments/E2E-TEST-2026-12-08-2/onboarding`
- Player docs whose `assignedTournamentId` was changed by the god.html link (set to `E2E-TEST-2026-12-08-2`):
  - `users/Yqq7Fa6oMPVm4bVwrUf12Oas9Py2` (PLAYER1)
  - `users/wO4rAuInIQZGmbnC91FCx4t1ABy2` (PLAYER2)
  - `users/wJmUz7iu9JYdZQeI8P3dEgY0Hj42` (PLAYER3)
  - `users/uEgTRuGZ32MSzH4CPYpyrwc8ezc2` (PLAYER4)
  - `users/28bOfUUzVSh8LKAlW9Vd3TQRh3g2` (PLAYER5)
  - `users/9sbkJtRR5hQsogbhztu0OzvjURp1` (PLAYER6)
  - `users/Dd1r0SshSROmWw4dEMOXriOJyuN2` (PLAYER7)
  - `users/Dd9a3afxekfAbGCkYpPaU31mDxt1` (PLAYER8)
  - `users/0HpctS1C37MGo3i19gAImUXqAM73` (PLAYER9)
  - `users/bMqJpgBbHOc4LVkP5cvsgchjj292` (PLAYER10)
- Reminder: nothing here may be deleted without the owner's say-so.

## 2026-12-08 - E2E-TEST-2026-12-08-3 - rehearsal PASSED

- Run: 3 of 3 on 2026-12-08 (dev/tests/prod-rehearsal.js); finished 2026-12-08T20:17:49.510Z
- Checks: 38 passed, 0 failed
- Paths touched (all additions, nothing deleted):
  - `tournaments/E2E-TEST-2026-12-08-3`
  - `tournaments/E2E-TEST-2026-12-08-3/eventLog`
  - `tournaments/E2E-TEST-2026-12-08-3/actionLog`
  - `tournaments/E2E-TEST-2026-12-08-3/matches`
  - `tournaments/E2E-TEST-2026-12-08-3/meta`
  - `tournaments/E2E-TEST-2026-12-08-3/onboarding`
- Player docs whose `assignedTournamentId` was changed by the god.html link (set to `E2E-TEST-2026-12-08-3`):
  - `users/Yqq7Fa6oMPVm4bVwrUf12Oas9Py2` (PLAYER1)
  - `users/wO4rAuInIQZGmbnC91FCx4t1ABy2` (PLAYER2)
  - `users/wJmUz7iu9JYdZQeI8P3dEgY0Hj42` (PLAYER3)
  - `users/uEgTRuGZ32MSzH4CPYpyrwc8ezc2` (PLAYER4)
  - `users/28bOfUUzVSh8LKAlW9Vd3TQRh3g2` (PLAYER5)
  - `users/9sbkJtRR5hQsogbhztu0OzvjURp1` (PLAYER6)
  - `users/Dd1r0SshSROmWw4dEMOXriOJyuN2` (PLAYER7)
  - `users/Dd9a3afxekfAbGCkYpPaU31mDxt1` (PLAYER8)
  - `users/0HpctS1C37MGo3i19gAImUXqAM73` (PLAYER9)
  - `users/bMqJpgBbHOc4LVkP5cvsgchjj292` (PLAYER10)
- Reminder: nothing here may be deleted without the owner's say-so.
## Cleanup 2026-12-08 21:40 UTC (owner's order: "remove all but the actual and valid tournaments")

Deleted from production with `firebase firestore:delete --recursive` (document + every subcollection), 16 tournaments: E2E-TEST-2026-12-07, -07-2, -07-3, -08-1, -08-2, -08-3; e2e-fullflow-1786311548314, -1786312196229, -1795119271223, -1795119501331, -1796663033437; Sota Jatkuu mantest; betatest123; ssssssssssssssssssssssssssssssssss; testi23-10-2026; testihommia2026. Verified afterwards: the tournaments collection holds exactly "Sota Jatkuu 2026-2" and "sota-jatkuu" (both archived, untouched, action logs present); sample subcollections of three deleted ids are empty. The test player accounts (users/...) were NOT deleted; their assignedTournamentId now points at deleted tournaments, which home.html handles. Every tournament listed below this line is therefore gone.

