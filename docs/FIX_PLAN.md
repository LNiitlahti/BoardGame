# Fix plan — Dec 2026 LAN (proposal, waits for "start fixing")

Written 2026-12-03 by the test director after rounds 02–05 on the emulator. Nothing here is applied until the owner writes "start fixing". Code freeze Tue 2026-12-08 evening. One Sonnet subagent per fix, smallest change, one commit per fix, full emulator round after each; revert if the round gets worse.

Ranking is by event risk divided by change size. Each item names the exact file and the scenario that proves the fix.

| # | Issue | Severity | Change | Proof |
|---|---|---|---|---|
| 1 | KI-01 TV reloads itself every ~225 s of quiet | CRITICAL | `full/view.html` ~2568-2590: reload only when the Firestore listener reports an error or `navigator.onLine` is false; otherwise just keep the amber dot. Fallback if that is too wide: raise `STALE_MS`/`RELOAD_MS` to 2 h. | `e2e-em-tv-watchdog.js` (quiet 4-minute match, reloads=0) + `tv-soak --minutes=60` |
| 2 | KI-02 admin phase click while offline is silently lost, next click skips a phase | MAJOR | `full/scripts/admin.js` ~6418: `saveGameState` returns `false` (or throws) when `window._isOffline`; `phase-manager.js` `_advancePhaseInner` (~509-642) restores `gs.currentPhase` and shows an error when `_save()` reports failure. Optional: re-save on the `online` event. | `e2e-em-resilience.js` offline probes 1 and 2 (doc phase unchanged, page phase unchanged, no skip after the repair click) |
| 3 | KI-03 spell-log entries copied to the action log fire-and-forget | MAJOR | `full/scripts/phase-manager.js` ~706-731: `await Promise.all(...)` of the `_logAction` calls (or one batch) before clearing `spellWindowLog`. | `e2e-em-spell-log.js` (43 of 43 names in the action log, 3 runs) |
| 4 | KI-12 phone chat shows the e-mail as sender | MINOR, visible to every player | `shared/scripts/chat-module.js:191`: fall back to the users doc `displayName`/`firstName` before `email`. | `e2e-em-player-journey.js` chat step |
| 5 | KI-04 wrong TV id shows an empty board | MINOR | `full/view.html` ~2089/2822: write "Tournament not found" into `#hfPhase` as well. | `e2e-em-viewer.js` wrong-id step |
| 6 | KI-05 bare `view.html` shows nothing | MINOR | `full/view.html` ~2595: cache the id it was opened with (`localStorage.currentTournamentId`). | `e2e-em-viewer.js` bare-URL step |
| 7 | KI-07 phone home.html team link not tappable | MINOR | mobile CSS of the home "Enter team" card; needs a look first. | `e2e-em-player-journey.js` step 2 |
| 8 | KI-18 no one-click revert of a non-last result (Rematch card) | MINOR, asked for by the owner after the last event | admin.html: "Revert this result" on a finished match card, calling the same by-match-id revert `god-app.js` `_revertMatchByGameId` uses (UndoManager path, already tested). | new check in `e2e-em-admin-corrections.js`: confirm two results, revert the first |
| 9 | KI-17 "Move now — challenge" sends the legacy key | MINOR | `full/scripts/discord-panel.js:653`: send `challenge1` (or one button per slot). | cannot be tested in the emulator; Tue rehearsal |

Not proposed for fixing before the event (accepted or emulator-only): KI-06 tie marker, KI-08 tablet scroll, KI-09/10 spell-window policing, KI-11 god.html first-load stall (see KNOWN_ISSUES; harness works around it), KI-14 seasons, KI-15 setup overwrite (procedure), KI-16 Win At 200 (procedure).

Order of work once started: 1, 2, 3 first (they can be done by three subagents in parallel, different files), then a full round; then 4–6 and 8 together, then a round; 7 and 9 only if time remains. Stop at the freeze whatever is left and record it in KNOWN_ISSUES with the event procedure.
