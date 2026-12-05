# stateVersion — stale whole-document saves are refused

`tournaments/{id}.stateVersion` is a counter. Every whole-document save
(`saveGameState()` in `full/scripts/admin.js` and `full/scripts/god-app.js`)
goes through `VersionedSave.save()` (`shared/scripts/versioned-save.js`): a
transaction reads the document, and if its `stateVersion` is not the one this
page last saw it throws `StaleStateError` (code `stale-state`) and writes
nothing. Otherwise it writes with `stateVersion + 1` and the page remembers
the new value, so back-to-back saves before the next snapshot still land.

A refused save shows "Another admin changed the tournament a moment ago. Your
last change was NOT saved; this page now shows the latest state." and
`saveGameState()` returns `false`. `phase-manager.js` checks that result in
`_advancePhaseInner`, `loopBack`, `setPhaseDirect` and `advanceSlot` and stops
before logging; `confirmResult()` rolls its local mutations back
(`rollbackConfirmResult`). The snapshot listener then brings the page in line.

Field-scoped transactional writes (points through `changeTeamPointsTx`, votes,
lobby ready, pending hex wins, challenges) do not touch the counter: they
re-read their own field inside a transaction and cannot clobber anyone, and
bumping on every vote would reject admin saves during voting for no gain.

Reproduced and guarded by `dev/tests/state-version-race.test.js` (two pages on
one store; before this change the stale page put the phase back and dropped
the heart income) and `dev/tests/versioned-save.test.js`.
