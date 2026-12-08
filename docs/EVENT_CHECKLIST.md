# Event checklist - LAN tournament Thu 10.12.2026

Site: https://boardgame.niitlahti.fi. Details for every admin step are in `docs/ADMIN_RUNBOOK.md`. Known problems: `docs/KNOWN_ISSUES.md`.

Hard rules for all days:

- Code freeze Tue 8.12 evening. After that no code change and no deploy.
- Thu 10.12 morning: read-only checks only.
- Never delete archived tournaments. Never delete anything by script in production.
- Spells stay physical. The Spells badge stays Off.
- Win At is 200.

## Sat 6.12 to Mon 7.12: first upload (owner decision 2026-12-05)

The server runs code from before the November changes, so the first upload is a full synchronize. Doing it before Tuesday means the Tue rehearsal runs on the real server with time left to fix, and Tuesday's upload is only the few files changed since.

- [x] Rollback bundle exists: `C:/domainkeskus/boardgame-backups/2026-12-05/rollback-main-d150692.zip` (the site tree as main stood on 2026-12-04, the last code that passed emulator rounds 02-07) with `README-ROLLBACK.txt` next to it. Rolling back = unzip, WinSCP synchronize local to remote with delete OFF, keep `shared/scripts/firebase.js`, `full/video/cinematic.mp4` and the `avatars/` pictures on the server.
- [x] The merged code is on `main` and pushed to GitHub (2026-12-05, commit `7df0b46`; same code as tag `known-good-2026-12-05`).
- [x] Uploaded 2026-12-05 evening by WinSCP script (saved site, local to remote, delete OFF) from a clean git export `boardgame-backups/2026-12-05/upload-main-7df0b46/` (540 files; see README-UPLOAD.txt). Original line, still the rule for any later full upload: WinSCP: synchronize local `BoardGame/` to the site root, direction local to remote, delete OFF. Skip `dev/`, `node_modules/`, `.env.e2e`, `firestore.rules`, `firestore.rules.temp`, `package.json`, `package-lock.json`, and since 2026-12-05 also `docs/` (4.3 MB, no page links it) and `shared/audio/Season #1 - Vuoren Perintö soundtrack/` (43 MB, no page links it): the account disk quota is 512 MB and was at 100 % on 2026-12-05 evening; see the Disk space line below. Do not touch `shared/scripts/firebase.js`, `full/video/cinematic.mp4`, `avatars/*` pictures.
- [x] Checked 2026-12-05: every new file answers 200 over HTTPS, `firebase.js` kept its 2025 date, a second sync pass had nothing left; login, view and rulebook load with Firebase initialised and no console errors (TV page: missing favicon.ico only). Check the new files arrived: `C:/domainkeskus/boardgame-backups/2026-12-05/upload-set-vs-main.txt` lists every file the merged code adds (A) or changes (M); every "A" line must exist on the server (shared/scripts/versioned-save.js, points-ledger.js, connectivity.js, team-name-colors.js, full/scripts/team-attention.js, spell-log.js, challenge-notices.js, the referral PDF files and vendor fonts).
- [ ] Open https://boardgame.niitlahti.fi/login.html in a private window (no errors), then `full/admin.html?tournamentId=<E2E tournament>` and `full/team.html` on the phone. One result confirm on the E2E tournament shows the toast with Undo and Place hex.
- [ ] Phone test from anywhere: the player pages (login, home, team, profile, rulebook) on your own phone over mobile data. Every screenshot of something wrong goes to the test director before Tuesday.

## Tue 8.12 (freeze day, evening)

Repository

- [ ] On the laptop, in the repository folder, run `git status` and `git log --oneline -5`. Nothing uncommitted that matters.
- [x] The cinematic video is on the server since 2026-12-05 evening: `full/video/cinematic.mp4` is a 1080p30 re-encode (76 MB, CRF 23, about 2.1 Mbps) of the 2026-12-04 15:05 film render, with `cinematic-meta.json` (fps 30, renderedAt 2026-12-05T21:26:40Z). The full 315 MB 1080p60 render did not fit: the account disk quota stopped the upload at 188 MB, so about 110 MB is free now; the venue TV is 30 fps anyway (owner 2026-12-05). Verified: both files answer 200 with byte ranges, and a headless open of view.html on the live site cached the video in 3 s. Re-encode and meta kept in `C:/domainkeskus/boardgame-backups/2026-12-05/`. Any later replacement needs a new renderedAt in the meta so cached TVs refresh. Without a file the TV plays the live WebGL cinematic.
- [ ] The Round 2 event-safety work (branch `fix/round2-2026-12`: versioned saves, result toast with Undo, points ledger, spell log bar with hex picked on the board, connectivity probe, your-turn popup, phone sweep) is merged into the branch you deploy from.
- [x] The branch you deploy from is `main`. Weekend upload commit: `7df0b46` (2026-12-05); go-live upload 2026-12-06 13:46 brought the server to `5a96b83`, then `5b393fd` (cinematic unmute on first click) (cinematic sizing fix, Bebas Neue overlay in the owner's chosen look, clickable setup steps, .htaccess; verified live at 1920x1080 and 1536x864). Tuesday: `git diff --name-only 5b393fd main -- BoardGame` lists what to upload. 2026-12-07 evening: main is `f1f14c3` (KI-21..24 fixes: three site files, `full/scripts/admin-improved-adapter.js`, `full/scripts/team-controls.js`, `full/view.html`); the export and the WinSCP put script are ready in `C:/domainkeskus/boardgame-backups/2026-12-07/` (`winscp-put-f1f14c3.txt`); UPLOADED 2026-12-07 19:42 UTC by that script (three files, each verified byte for byte against git over HTTPS, firebase.js untouched), so the server = main `f1f14c3`; Tuesday diffs: `git diff --name-only f1f14c3 main -- BoardGame`. After any upload run `BASE_URL=https://boardgame.niitlahti.fi node dev/tests/prod-rehearsal.js --yes` from BoardGame/ (one production run, every event path). Done 2026-12-07 evening on f1f14c3: 37/37 passed (E2E-TEST-2026-12-07-3). KI-25 (missing actionLog composite index, the result toast Undo silently falls back to "undo newest action"): `firestore.indexes.json` + `firebase.json` in the repo, deployed 2026-12-07 evening with `firebase deploy --only firestore:indexes` (indexes only, rules untouched), six indexes listed by `firebase firestore:indexes`. Tuesday evening 2026-12-08, after the owner's manual test on "Sota Jatkuu mantest": main is `5e62a11` (KI-26..29: `full/scripts/display-manager.js`, `full/scripts/team-controls.js`, `full/css/team-modern.css`), exported to `C:/domainkeskus/boardgame-backups/2026-12-08/upload-main-5e62a11/` and UPLOADED 2026-12-08 19:38 UTC by `winscp-put-5e62a11.txt` (three files verified byte for byte over HTTPS), so the server = main `5e62a11`; then KI-30 (TV dots only in the lobby) as main `db1b76c`, `full/scripts/display-manager.js` UPLOADED 2026-12-08 19:59 UTC by `winscp-put-db1b76c.txt` and verified, so the server = main `db1b76c`; then KI-31 (quiet automatic saves) as main `7b0cb57`: four files (`full/scripts/phase-manager.js`, `admin.js`, `god-app.js`, `admin-improved-adapter.js`) exported to `C:/domainkeskus/boardgame-backups/2026-12-08/upload-main-7b0cb57/` UPLOADED 2026-12-08 21:17 UTC by `winscp-put-7b0cb57.txt` on the owner's go, four files verified byte for byte, server = main `7b0cb57` (264 of 264 files); next diffs: `git diff --name-only 7b0cb57 main -- BoardGame`.
- [ ] Unit tests green. From the `BoardGame` folder:

```
npm run test:unit
```

- [ ] Emulator tier 1, one full round green except the accepted issues (see `docs/KNOWN_ISSUES.md`). Needs Java 21 and one emulator at a time:

```
node dev/tests/emulator/run-emulator-suite.js
```

- [ ] Open the new `reports/round-NN.md`. Every failure is either fixed or listed as accepted in KNOWN_ISSUES.

Deploy with WinSCP (FTP)

- [ ] Upload the contents of the `BoardGame/` folder to the site root on the server (after the weekend upload only the files changed since; `git diff --name-only <weekend commit> main -- BoardGame` lists them).
- [ ] Do NOT upload: `dev/tests/`, `dev/tools/`, `dev/cinematic-film/`, `dev/scripts/`, `node_modules/`, `.env.e2e`, `firestore.rules`, `firestore.rules.temp`, `package.json`, `package-lock.json`, `docs/`, `shared/audio/Season #1 - Vuoren Perintö soundtrack/`. The twelve files directly under `dev/` (dev-tools.html, dev-matchscheduler.html, board-test2.html, default-rooms.html and the other tool pages, 364 KB) DO belong on the server: admin.js, home.html and development-landing-page.html link to them (restored 2026-12-05 23:50 after the cleanup had removed them).
- [ ] Disk space: the cPanel account quota is 512 MB (cPanel front page, Disk Usage). It read 512.09 / 512 MB on 2026-12-05 evening after the cinematic upload, which breaks avatar uploads and any PHP write. The site is about 105 MB plus the 76 MB cinematic; the rest is other folders in `public_html` and mail. Before Tuesday: free at least 50 MB. Deleted on the server 2026-12-05 (all in git, nothing on the site links them): `boardgame/docs/` (4.3 MB), `boardgame/shared/audio/Season #1 - Vuoren Perintö soundtrack/` (43 MB) and the old `boardgame/dev/tests/`. The top-level `dev/*.html` tool pages stay on the server (the admin links to the match scheduler). Keep `boardgame/full/audio/cinematic-music.mp3` (the live WebGL cinematic plays it). Check with cPanel > Files > Disk Usage which other folder or mailbox is big.
- [ ] Keep on the server and do not overwrite or delete: `shared/scripts/firebase.js` (it is not in git) and `full/video/cinematic.mp4` plus `cinematic-meta.json` (uploaded by hand).
- [ ] Do not delete the uploaded avatar images on the server (the `avatars/` folder holds `upload.php` and the pictures). Upload only changed files.
- [ ] Prefer WinSCP "compare / synchronize" in one direction (local to remote) with delete turned OFF. (verify on Tue rehearsal what your WinSCP session does)
- [ ] Do not deploy cloud functions. They are already deployed.
- [ ] Open https://boardgame.niitlahti.fi in a private window. Login page loads, no errors.
- [ ] Open `https://boardgame.niitlahti.fi/full/view.html` and `https://boardgame.niitlahti.fi/full/admin.html` once. They load.

Production smoke test (adds data, deletes nothing)

- [ ] Dry run first. It prints the estimate and does nothing else. From `BoardGame/`:

```
node dev/tests/prod-smoke.js
```

- [ ] Real run (max 3 runs per day):

```
BASE_URL=https://boardgame.niitlahti.fi node dev/tests/prod-smoke.js --yes
```

- [ ] Run finished with success. Check `reports/prod-test-data.md`: it lists the tournament `E2E-TEST-<date>` and what was created.
- [ ] If the run failed: read the message, do not run again more than 3 times. Write the failure into `docs/KNOWN_ISSUES.md`.

Full rehearsal against production (use the E2E-TEST tournament, never the event tournament)

- [ ] Laptop: admin.html and god.html tabs. Phone: team.html. TV: view.html full screen with `?tournamentId=E2E-TEST-<date>`.
- [ ] Walk one full turn: Begin Tournament, VP Scoring, Hex Scoring, Hex 1, Spells 1/4 with the Spell Log (log two cards, remove one), Hex 2, Challenges (skip once, create one once), Board Check, Spells 4/4, Matches with Auto-Generate, Open Lobby, Force Ready, Start, Confirm Game Result, Mark Match Done, End Round.
- [ ] Try "Undo" on a result, "Correct points", "Set Phase" (needs god), "+ Match", "Games..." add and remove.
- [x] Round 2 live gate: done 2026-12-05 by script on the disposable `e2e-fullflow-1795119271223` (research/round2/live-gate.js and live-gate-confirm.js): stale save refused with the yellow toast and the right version saved, `points_changed` lines with reasons, `spell_used_manual` with the hex label, the result toast with "Undo" and "Place hex" and the undo of that result, `stateVersion` 0 → 1 on the first save. On Tue only a glance is needed: one result confirm on the E2E tournament shows the toast, and god.html Logs shows a `points_changed` line for it.
- [ ] Two-device check, optional (the refusal itself is proven): with admin.html open on the laptop, change anything in god.html on a second device, then click the primary on the laptop. Expected: the yellow "NOT saved" toast, the phase unchanged, the page showing the latest state. Then the click works the second time.
- [ ] Check a 3v3+2v2 game (AoE4 or SC2): "Start both", and what Match 2 does (open point in the runbook).
- [ ] Discord, the one thing the emulator cannot test: in god.html Discord tab open "Save setup" once more (the form must have saved the four Challenge channel pairs, not only Match 1/2), then create one challenge on the E2E tournament and open its lobby; the bot must pull the players. If it does not: the challenge channel pairs are not mapped. Then press each of the four "Move now — challenge 1" to "… 4" buttons once with a player in the waiting room: each must move the player to that challenge channel (KI-17 fixed in code, untested live).
- [ ] Rematch card: confirm a result, then press "Undo" at once, then confirm the result again. This is the event procedure for the Uusinta card (KI-18). Do not try undoing an older result: it wipes newer ones (KI-19).
- [ ] Phone test: your own account on team.html: ready and vote. Check a second tab on the laptop with the same account (open point in the runbook).
- [ ] On the phone, look at team.html "Upcoming Matches" and the recent events list: only your own team's matches, and you can tell at a glance which are played and which are next. Last event's complaint; the filter was fixed in Aug 2026, your eyes decide whether it is clear.
- [ ] Check what a challenge result does to points (open point in the runbook).
- [ ] Check what a heart capture and a tile removal need on the board (open point in the runbook).
- [ ] Time it once: finish the setup wizard, open god.html for the new tournament in the same tab. Under 10 s is normal. Then, in the admin.html tab the wizard opened, press the first phase button and watch the TV: the title must change within a few seconds. Longer than 10 s on either: tell the test director, KI-11 is then not emulator-only.
- [ ] Read the runbook for every "(verify on Tue rehearsal)" and fix the text by hand.
- [ ] Anything that fails with "permission denied" in production: write it down. The emulator ran with permissive rules, so only production shows it.

Firestore rules decision (owner only)

- [ ] Decide what rules are live on Thursday. The owner adjusts the live rules last, after the rehearsal passed. Do not change rules on Wed or Thu.
- [ ] If the live rules change, repeat a short production smoke or a mini rehearsal after the change.

## Wed 9.12

Clean up test data (by hand, owner only, never by a script)

- [ ] Open `reports/prod-test-data.md`. It lists exactly what the smoke runs created.
- [ ] In the Firebase console or god.html, delete only the tournaments named `tournaments/E2E-TEST-*`. Check the name letter by letter before each delete.
- [ ] Do not delete anything else. The standing e2e player accounts stay. The two archived past tournaments are never touched.
- [ ] Do not delete the real players' accounts or the referral codes.

Create the event tournament

- [ ] Setup wizard (`https://boardgame.niitlahti.fi/full/setup.html`). Follow runbook section 2.1.
- [ ] Tournament id is NEW, never used before. Id: ______________
- [ ] Win At is 200.
- [ ] 5 teams of exactly 2 players. Games in the order Juha wants (ask him again now).
- [ ] Rooms loaded ("Lataa Oletushuoneet" or "Lataa Paikallinen Oletus"). Spells list looked at.
- [ ] Press "Luo Turnaus". Write the admin link and the TV link with the id on the printout.
- [ ] Open admin.html: press "Initialize Flow" once. Do not press "Begin Tournament".

Invite link and QR

- [ ] home.html, God section, "Shared Link": max sign-ups 12, valid 7 days, label for example `LAN 10.12`. Create.
- [ ] Copy the code. Make the QR from this address (CODE = your code):

```
https://boardgame.niitlahti.fi/login.html?referralCode=CODE
```

- [ ] Print the QR, big, with the plain address under it.
- [ ] Test the QR with a phone: the register tab opens with the code filled. Register a throwaway player. It is fine to leave that account unassigned. Do not delete it. It uses 1 of the 12 sign-ups. That leaves 11 for 10 players.
- [ ] Check the registered throwaway player appears in god.html, tab "Teams", "Refresh Users List".
- [ ] Hand-out text for players: the QR, the direct team.html link, and "use your own e-mail and remember the password".

Link accounts and Discord

- [ ] If some players have already registered: link them in god.html, tab "Teams" ("Use NAME here"). The rest on Thursday as they arrive.
- [ ] Discord tab: guild id, waiting room, Match 1, Match 2, Challenge 1 to 4 (all four pairs), status channel. "Save setup", "Refresh channels", "Refresh members", "Confirm all suggestions". Kill switch Enable only on Thursday morning after the check, or now if you are sure.
- [ ] TV link with the id written down: ______________

Devices and backup

- [ ] Charge: laptop, phone, TV box or stick, spare power bank. Chargers packed.
- [ ] A managed daily backup exists in Google Cloud (check the date).
- [ ] Take a local read-only dump. From `BoardGame/`:

```
node dev/tests/backup-firestore-dump.js --out=C:/domainkeskus/boardgame-backups/2026-12-09
```

- [ ] Open `manifest.json` in the dump folder. It lists document counts and any denied paths.
- [ ] Do not commit the dump to the repository. It holds real personal data.

## Thu 10.12 morning (read-only checks, from about 9:00)

No code changes, no deploys, no new tournament.

- [ ] admin.html opens with the event link. The phase reads Pre-Game Setup (short name Setup), or the phase you planned. "Initialize Flow" has been pressed once. "Begin Tournament" is NOT pressed yet.
- [ ] god.html opens. Tab "Teams": all 10 accounts linked (Full Roster shows no placeholder). If someone is missing, link them when they register.
- [ ] view.html with the full id link is on the TV, full screen (F11). Five teams, zero points. Leave it open: the cinematic video downloads into the TV browser's cache in the background (bottom-right line "Cinematic: downloading to this screen..." disappears when done; it takes as long as the connection needs). Done before the players arrive, the cinematic start no longer depends on the venue connection.
- [ ] team.html opens on your phone, logged in as your player account, in your own team.
- [ ] Phase on the TV equals phase on admin.html.
- [ ] Win At badge on admin.html reads 200.
- [ ] Spells badge reads Off.
- [ ] Discord kill switch: Enabled, and "Player Links" all saved.
- [ ] Shared link: "View All" shows it open, count and limit as expected.
- [ ] Laptop on power. Wi-Fi works in the room. A phone hotspot is ready as a fallback.
- [ ] Spare admin login (second god account) written down and tested to log in.
- [ ] Physical spell cards, the board, tiles and pens are ready. The printed runbook is next to the laptop.
- [ ] Rulebook open on a phone for rules questions: https://boardgame.niitlahti.fi/rulebook.html

## During the event: every turn

- [ ] 1. Press the primary button only after reading the guidance line. Confirm windows: read them.
- [ ] 2. Tile actions: every owed tile placed on the board and checked on the TV (pills gone).
- [ ] 3. Spell windows: every cast logged by team and card name. Count the physical cards. Then "Continue".
- [ ] 4. Challenges: at most 2. Skip with "Continue - No Challenges" when nobody asks.
- [ ] 5. Results: say the winner out loud, press "Confirm Game Result". The toast that follows has "Undo" (that result only, 8 s) and "Place hex". Check the points on the TV, "Mark Match N Done".
- [ ] 5b. Rematch (Uusinta) card played on a result: press "Undo" immediately, before any other confirm or point change. Undo only reverts the newest action; if something was already done after it, use "Correct points" and remove the hex by hand (KI-18, KI-19). One person confirms results (KI-20).
- [ ] 6. Before "End Round": check the TV shows the same phase as admin.html. After a Wi-Fi drop a click is refused with an offline message; wait for "Firebase: connected" and click once more (KI-02 fixed). Reload the TV only if it is stuck.

Also every few turns:

- [ ] Check Discord moves happened. If not: "Move now" or by hand.
- [ ] Look at the clock. The event ends by time, most points wins.

## After the event

- [ ] Press the state button in the top strip of admin.html, choose "Finished", confirm. The TV shows the winner slide.
- [ ] Screenshot the winner slide and the final standings.
- [ ] Do not archive and do not delete anything the same day.
- [ ] Local dump (read-only), from `BoardGame/`:

```
node dev/tests/backup-firestore-dump.js --out=C:/domainkeskus/boardgame-backups/2026-12-10
```

- [ ] Write every bug and surprise in `docs/KNOWN_ISSUES.md`, with what you did about it.
- [ ] Decide what to fix before the next event (KI-19 undo by delta, KI-11 god.html load order).
