# BoardGame feature inventory (FEATURES.md)

Written 2026-12-03 for the LAN event on Thu 2026-12-10. Code freeze Tue 2026-12-08 evening.
Code audited: branch `feat/film-cinematic` at 31c1726, which is `main` (55a7e27, tag `known-good-2026-12-03`) plus the film-cinematic files only. No application code was changed to produce this document.

## How to read this document

Every user-facing function has one row: Feature, Screen, Code (file:line), Status, Evidence, Notes. Paths are relative to `BoardGame/` unless stated. "T/" or "dev/tests/" is `BoardGame/dev/tests/`.

| Status | Meaning |
|---|---|
| READY | Implemented and covered by a named automated test (unit `*.test.js` or Puppeteer `e2e-*.js`). |
| CAVEAT | Works as far as the code shows, with a named limit. "No automated test" counts as a limit. |
| BROKEN | Concrete evidence in code or in the bug docs that it does not work, or a UI path that cannot complete. |
| HIDE | Unfinished, dead, developer-only or stale UI that must not be shown to players or the admin at the event. |
| UNVERIFIED | Could not be determined from code and tests alone. To be settled by a live test in Phase 2. |

Statuses come from reading the code and the tests, not from running the app. Four surface inventories were written by separate reviewers and spot-checked against the code (dead team-rename modal, chat sender name, dev-page redirect, star glyphs, setup overwrite, dead home buttons, generator team limit, Discord challenge alias, TV watchdog, spell tap handling: all confirmed). The unit suite ran green (699/699 after restoring the moved `q4r1.webp` tile). One claim was settled with backup data instead of code: the live `spellCards` collection holds exactly the 43 ids in `data/spells.json`, no stale draft cards.

Counts of status rows (feature rows, not individual spells for the spell table):

| Surface | READY | CAVEAT | BROKEN | HIDE | UNVERIFIED |
|---|---|---|---|---|---|
| Player on phone | 15 | 52 | 0 | 2 | 0 |
| Admin on tablet + god page | 32 | 64 | 4 | 7 | 0 |
| Viewer / TV / hex map | 18 | 38 | 2 | 6 | 6 |
| Spell system (features + 43 spells) | 3 | 33 | 22 | 8 | 0 |

## Top findings for the event, most important first

Items marked (verify) are code-level inferences that Phase 2 will confirm or clear in the emulator.

1. **Phone spell casting is blocked by the hold-to-reveal handler.** A tap on a card first reveals it (touchstart), the release sets a one-shot suppression flag, and the click that would start the cast is swallowed (`full/scripts/team-controls.js:604-630`, `:903-905`). Pass and "skip spells" still work because they are buttons. Reproduced by a reviewer with extracted code, not yet in the real page (verify). Only matters if spells are played digitally on phones.
2. **Most spell effects cannot be resolved through admin.html.** Of the effect types that need an admin "Process" click, admin.html's dialog handles only `extra_placement` (`full/scripts/spell-process-ui.js:62`); the rest require god.html, and 18 cards need inputs (hexes, counts, team pairs) that the phone never collects. Per-spell table in Part 4: READY 0, CAVEAT 18, BROKEN 18, HIDE 7. The physical-card mode (Spells badge Off, admin logs casts by name) is READY and tested. Decision needed: digital or physical spells at this event.
3. **The TV display reloads itself after 225 s without a change to the tournament document** (verify). `full/view.html:2568-2590`: no snapshot for 45 s marks the connection stale, 180 s later `location.reload()`. The timestamp only moves when the tournament doc changes (`view.html:2804`), and nothing writes it periodically, so a long quiet match would flash and reload the TV about every four minutes. Added 2026-08-05, mid-way through the last event.
4. **One admin who is also a player.** Nothing stops the admin's own player from being scheduled, but lobby ready-check and result votes for that player live on team.html, so the admin needs a second tab or must use Force Ready / admin confirm. admin.html mounts chat without a team, so the admin's own team chat is not on admin.html (UNVERIFIED whether a second team.html tab on the same account works).
5. **Auto-generate needs exactly 5 teams of exactly 2 players** (`shared/scripts/smart-match-generator.js:284-289`). If one player drops, Auto-Generate and "Queue next" fail with an error, and "All teams have players" blocks Begin Tournament. Manual "+ Match" works with any players. Games can be added or removed late (new game goes last in rotation) but there is no reorder control; order changes mean building matches by hand.
6. **Tournament id reuse silently overwrites the old tournament.** setup.html creates with `batch.set` and no existence check (`full/setup.html:1523`). The event tournament id must be new.
7. **Wrong or missing tournament id on the TV shows an empty board with no message.** "Tournament Not Found" is written to a header element that the frame layout hides (`full/view.html:2089`, `:2822`). A bare `view.html` falls back to the last tournament id cached in that browser (`view.html:2595`).
8. **Chat on phones shows email addresses as sender names** (verify). `shared/scripts/chat-module.js:191` uses `displayName || email`, and no code anywhere sets the Auth displayName at registration. The TV overlay maps uid to roster name, so only the phone panel is affected.
9. **Registration is entirely untested.** The register form, the `?referralCode=` URL prefill (`login.html:234-241`), shared invite links with max uses and expiry, and every rejection message have no test; the harness bypasses registration on purpose. QR-code URL answer: yes, `login.html?referralCode=CODE` prefills the field and opens the register tab, and home.html builds exactly that URL (`full/home.html:1820-1823`).
10. **Dead or misleading admin buttons on home.html.** "View Logs" goes to a god.html tab that does not exist and "Confirm Results" to an anchor that does not exist (`full/home.html:1654`, `:1722`). "Enter" and "Manage Game" send a god-role user to god.html, not the guided admin.html flow.
11. **Known and accepted: seasons are permission-denied in production** (god Seasons tab, home season panel, season-stats.html). Owner decision; keep them out of event navigation.
12. **Rulebook spell chapter is stale.** It documents the old 15-card deck; 9 of those cards no longer exist and 36 shipped cards are missing (`rulebook.html:1784-1866`). No "ultimate" rule exists anywhere in rulebook, docs, data or code; the word appears only as flavour text in SPELL_REFERENCE.md. Owner to clarify what was meant.
13. **Discord "Move now — challenge" on a fresh setup resolves no channel.** The panel saves only `challenge1..4` while the button sends the legacy `challenge` key (`full/scripts/discord-panel.js:210-217`, `:653`). Automatic pulls on lobby open use the slot keys and are unaffected. admin.html has no view of Discord command results; only god.html's Discord tab shows them.
14. **Star glyphs still exist** despite the no-star rule: `full/home.html:1451` (Set as primary) and `full/scripts/display-manager.js:2455` and `:1078` (per-player wins on the TV score strip and classic layout). Resolved 2026-12-05: a scan of every html/js/css file outside dev/ and vendor/ finds no star or heart glyph; the TV and team standings use a trophy icon for match wins, home's button says "Primary".
15. **Cinematic video** (243 MB `full/video/cinematic.mp4`, gitignored, uploaded by hand) is fetched whole with a 30 s abort (`full/scripts/cinematic/cine-video.js:14-34`); on a slow link it silently falls back to the live WebGL cinematic, which is predicted at about 20 fps on the event laptop and never measured.
16. **Avatar upload endpoint has no authentication** (`avatars/upload.php:30-34`): any client can overwrite any user's avatar by uid. Low event impact.
17. **Finnish and English are mixed** on setup.html (Finnish headings and alerts inside an English flow), spell names (Finnish on the cast overlay, English in the sidebar), default team names "Tiimi N", and the TV clock locale. Not bugs, but confusing for first-time users.

## Round 2 additions, 2026-12-05 (branch `fix/round2-2026-12`)

Verified on the mock Firebase (`dev/tests/mock-firebase.js`), unit suite 795 tests, no emulator round yet; the Tue rehearsal has a one-pass live gate for them (docs/EVENT_CHECKLIST.md).

1. **Versioned saves.** `tournaments/{id}.stateVersion` is checked in a transaction on every whole-document save from admin.html, god.html and the phase manager (`shared/scripts/versioned-save.js`, docs/architecture/state-version.md). A stale save throws, nothing is written, the admin sees "Your last change was NOT saved" and the page shows the latest state. A missing field counts as 0 and the first save writes 1.
2. **Connectivity probe** (`shared/scripts/connectivity.js`): admin probes the server every 20 s, team every 60 s; the "Connection lost" banner shows on real failures only; a confirm is refused while offline, locked while saving, rolled back when the save is rejected or takes over 10 s; team vote, ready and challenge are refused while offline.
3. **Points ledger** (`shared/scripts/points-ledger.js`): every write to `team.points` logs `points_changed` {teamId, delta, before, after, reason, source match/income/spell/correction/undo, ref}; mirrors of already-logged actions carry `undoable:false`; replay applies the ledger; `plate_removed` carries its cause from the three Clear buttons.
4. **Result toast**: after a confirm, 8 s with "Undo" for that result (by history entry id, never some newer action) and "Place hex". Matchups are told with player names in team colours; team names are always in their team colour in every text sink (`shared/scripts/team-name-colors.js`).
5. **Spell log bar** on admin.html: two rows (who cast, then captioned fields), typed card name by default, target team, "Pick hex on board" with a gold ring and an "Is this the right hex?" prompt, points to the caster or the target, each entry logged at once as `spell_used_manual` and reversible from its row.
6. **Your-turn attention on team.html** (`full/scripts/team-attention.js`): popup that stays until dismissed for spell turn, lobby, live match, challenge and result; tab title prefix "YOUR TURN"; opt-in silent browser notification when the tab is hidden; challenges explained in place and the challenger picks the game.
7. **Phone sweep**: the mobile audit (`dev/tests/e2e-mobile-audit.js`, 16 pages at 360/390/820 and 844 sideways) fails on scroll lock, white canvas, iOS focus zoom, missing viewport meta and an unreachable bottom; the auth pages scroll and sit on a dark canvas; "Log out" is in the phone menu with a confirmation; 44px targets across the player pages.

## HIDE list (do not show at the event)

- `index.html` fallback to `development-landing-page.html` for an account with no profile doc (`index.html:86`, `:114`).
- team.html Edit Team Name modal: nothing opens it (`full/team.html:294-306`).
- home.html: "View Logs", "Confirm Results", "Dev Tools & Sitemap", the unused `deleteTournamentConfirm`, the season panel.
- admin.html: legacy "Next Round" button (visible only before Initialize Flow), "Match scheduler ↗" (opens a dev page).
- god.html: Board-tab Undo/Redo/Valid placements (legacy turn tools), Activity Log tab (its own tooltip says unmaintained), Seasons tab.
- view-onboarding-layout.html: on-screen "Complete" and "Reset" dev buttons (`:786-810`); view-onboarding.html is an orphan page.
- view.html classic layout, match timers and Recent Results panel (hidden in the frame layout anyway).
- statistics.js `exportStatistics()` (no caller), `shared/scripts/theme-toggle.js` (loaded by nothing).
- tools/upload-spells.html and tools/spell-generator.html: no role gate in the page, they write or wipe the shared spell cards.
- Spells: `sarja3-k6` (marked outdated in SPELLS.md but still dealt) and the six reminder-only cards listed in Part 4.
- Python replay-video renderer (Legacy board only).

## What the existing tests do and do not cover (summary)

- `e2e-full-flow.js` drives setup → linking → 2 rounds on admin.html → undo (points only) → finish → winner on the TV. It screenshots the TV at every phase but asserts only the hex-scoring total and the winner. It never registers a user, never casts a spell, never uses breaks, challenges, edit match, mass import, broadcast, Discord, backups or god.html users.
- Offline mobile audit and board-touch tests check layout and gestures on a mock backend, no clicks on real flows.
- Spell engine handlers are well tested in isolation (18 files), but every test supplies the inputs that the phone and the admin UI do not.
- No test covers: registration or referral codes, the TV watchdog, a multi-hour TV run, the anonymous spectator path, two admins acting at once with different edits, player-side spell casting, the admin-also-player scenario, the match-queue / statistics pages beyond layout.

The four parts below are the full per-surface inventories, including a "First-time user confusion" list per screen.

---


# Part 1: Player on a phone
Paths relative to BoardGame/ (full/ = BoardGame/full/). Tests are in dev/tests/. "mobile-audit" = e2e-mobile-audit.js: layout-only check (page not wider than device, elements not off the right edge, long tasks) at 360/390/820 px against mock Firebase. It does not exercise any click handlers.

Test-coverage facts used below:
- Real login form is driven by e2e-harness.js `login()` (l.64-74), used by every live e2e script. It runs at desktop 1920x1080, not phone size.
- Register form submit (referral code, shared invite) has NO test. e2e-harness.js:85-87 says registration is deliberately bypassed. e2e-readme-shots.js only screenshots the login page.
- Spell casting on team.html has no test. TODO.md:143: "[ ] Player-side spell casting UI (team.html) — only the admin-side 'Begin Spells' trigger was tested".
- `logDrink`, `saveTeamName`, `endSpellTurn`, `selectSpellToCast`, `setReadyStatus` click, the navbar status dial, profile.html actions and onboarding.js checklists have no click-level test (grep of dev/tests found none). Only drink-counter.test.js (pure math) and the e2e files named below touch them.

## 1. login.html (and index.html)

| Feature | Screen | Code | Status | Evidence | Notes |
|---|---|---|---|---|---|
| Sign in (email + password) | login.html | login.html:314-358, form 43-72 | READY | e2e-harness.js `login()` types #loginEmail/#loginPassword, clicks #loginBtn, waits for /index.html | Tested at desktop viewport only. mobile-audit covers phone layout of the login page. |
| Login error messages (disabled, wrong password, invalid-credential, invalid email) | login.html | login.html:337-356 | CAVEAT | No test. Messages are English. | Error banner auto-hides after 5 s (l.589-593), so a slow reader can miss it. |
| Show/hide password eye (register form only) | login.html | login.html:145,162,360-368 | CAVEAT | No test | Login password field has no eye toggle, only the register fields do. |
| Forgot password -> reset email | login.html | login.html:66,191-217,510-553,569-580 | READY | e2e-password-reset.js (stubs sendPasswordResetEmail; asserts link, email prefill, generic message, too-many-requests, back link) | The test does NOT prove mail delivery (test header says so). Real delivery needs one manual send. Typed login email is carried into the reset form (l.572-575). |
| Register tab with referral code | login.html | login.html:81-188,370-508 | CAVEAT | No test (e2e-harness.js:85-87 bypasses it) | Checks: all fields filled, emails match, password >= 6, passwords match. Referral code must be an existing doc, unused. Registration writes user doc plus marks code used. |
| ?referralCode=CODE URL param: prefill and jump to register tab | login.html | login.html:234-241 | CAVEAT | No test. e2e-readme-shots.js:3 mentions a referralCode link only in a comment. | Works only if the code is passed exactly (doc id, case-sensitive). |
| Shared invite link (type 'shared': many players, expiry, max uses) | login.html | login.html:414-423 (check), 462-472 (useCount increment) | CAVEAT | No test (grep for `type: 'shared'`/useCount in dev/tests: nothing) | Errors: "This invite link has expired" / "is full". The use-count increment failure is swallowed (l.469-471) so a full link can be over-used by a race. Created in home.html:1771 (god only). |
| Registration error messages (code invalid/used, email in use, weak password) | login.html | login.html:497-506 | CAVEAT | No test | "Invalid referral code", "This referral code has already been used" come from thrown Errors (l.411,425). |
| Connection-failure banner after 10 s ("Could not connect...") | login.html | login.html:243-261 | CAVEAT | No test | Stays visible permanently (good). Forms stay disabled until firebase-ready (l.276-278). |
| Auto-redirect if already signed in | login.html | login.html:281-293 | CAVEAT | Indirectly via harness login | Shows "Login successful! Redirecting..." then index.html after 1 s. |
| index.html router: not logged in -> login.html; logged in -> full/home.html | index.html | index.html:63-90,126-160 | CAVEAT | Harness login waits for /index.html (e2e-harness.js:70-73), then later pages load. | Router role detection (l.126-147) only feeds sessionStorage 'userRole'. Everyone goes to full/home.html (l.159). |
| Account with no users/{uid} doc, or profile read error -> development-landing-page.html (dev sitemap) | index.html | index.html:79-90,108-115 | HIDE | Code: l.86 and l.114 redirect to `development-landing-page.html` | A player whose profile read fails lands on the developer sitemap page. |

## 2. full/home.html (player view only)

| Feature | Screen | Code | Status | Evidence | Notes |
|---|---|---|---|---|---|
| Header: avatar, "Welcome Back, <name>", role badge PLAYER, Settings button | home.html | home.html:782-792,1044-1085 | CAVEAT | mobile-audit (layout) | Role section chosen from sessionStorage userRole set by index.html (home.html:1137-1170). Settings goes to profile.html. |
| Team-added banner "You've been added to <team> in <tournament>! Start onboarding" + Start Onboarding + x | home.html | home.html:771-777,1088-1135 | READY | e2e-team-added-banner.js (shows in 'setup', hides after leaving setup, x only hides for the page view) | Test runs on live Firestore with the fixture e2e-navbar-secondary. Dismissal is not persisted, banner returns on refresh (by design, l.1074-1086). |
| One-time notice bar (e.g. "You are not assigned to a team yet...") | home.html | home.html:754-768; set at team-controls.js:78 | CAVEAT | No test | |
| Tournament cards: name, status chip, "N teams . Round R . Your team: X" | home.html | home.html:1398-1471 | CAVEAT | mobile-audit (layout); e2e-navbar-primary-switch.js loads the cards | Shows ALL tournaments in the DB, newest 6 (l.1361-1396), not only the player's. Status chip shows raw word (setup/playing/finished). |
| "Enter" button on a card | home.html | home.html:1462,1586-1612 | CAVEAT | e2e-navbar-primary-switch.js (indirect) | Player with team in that tournament -> team.html?tournamentId&teamId. Player with no team there -> view.html (spectator). Button label is only "Enter" for both cases. |
| "Set as primary" / "Primary" button | home.html | home.html:1445-1453,1537-1580 | READY | e2e-navbar-primary-switch.js clicks the real button and checks navbar My Team link, Firestore pointer and cached ids | Button text uses star glyphs (see confusion list). Success toast: "<name> is now your primary tournament". |
| Player Dashboard cards: team name + points, Games Won, Available Cards, Next Match | home.html | home.html:912-947,1222-1254 | CAVEAT | mobile-audit (layout) | "Next Match" card text "No matches scheduled" is hard-coded; no JS ever updates #playerNextMatch (grep: only l.942). |
| Team Details / View Cards buttons | home.html | home.html:1672-1678 | CAVEAT | No test | Both just open team.html (no params; team.html redirects using the user doc). "View Cards" does not scroll to cards. |
| View Schedule button | home.html | home.html:1680-1686 | CAVEAT | No test | Opens match-queue.html in a NEW TAB (window.open). match-queue.html is described as "Designed to be opened from admin" (match-queue.html:10); loads without an auth check. Only works if an active tournament is cached. |
| User Dashboard (no assigned role) with View Profile / Contact Admin | home.html | home.html:951-966,1688-1690 | CAVEAT | No test | Shown if sessionStorage role is not 'player'. "Contact Admin" only shows a toast, no contact info. |
| Resources buttons: Rulebook, Statistics, Season Stats, Onboarding | home.html | home.html:967-976,1625-1640 | CAVEAT | mobile-audit (layout) | Onboarding button shows toast "You're not assigned to a tournament yet..." when no assignment. This is the only in-app link to the rulebook. |
| Season overview panel (progress bar, chips) | home.html | home.html:796-801,1256-1359 | CAVEAT | No test | Hidden when no season. |
| Tournament chat (floating button) mounted for assigned player | home.html | home.html:1241-1248 | see Chat row in section 3 | | |

## 3. full/team.html + scripts/team-controls.js (player's team page)

| Feature | Screen | Code | Status | Evidence | Notes |
|---|---|---|---|---|---|
| Auth/membership gate and redirects | team.html | team-controls.js:35-153 | CAVEAT | e2e-tournament-param-unify.js (param handling), mobile-audit | No params -> looks up user doc -> redirect; no assignment -> home with notice (l.78-80). Failures use blocking alert(): "You must be logged in", "Tournament not found", "Team not found in tournament", "You are not a member of this team" (l.44,110,135,145). |
| Score strip: all teams ranked, your team highlighted, per-player win count | team.html | team-controls.js:264-307, team.html:44-46 | CAVEAT | standings-points.test.js (points math), e2e-vote-toast-position.js (renders it), mobile-audit (layout) | Three unlabeled numbers per team (green wins, team-colour hex points, white total). Player win count is shown next to a star glyph. |
| Phase banner: phase name, round, what to do, "Action needed" tag | team.html | team-controls.js:309-455, team.html:49 | CAVEAT | e2e-vote-toast-position.js loads page; display-manager-spell-window.test.js is for the TV, not this | Plain text per phase from PHASE_GUIDE (l.314-331). Unknown phase names fall back to the raw key. No test asserts banner text. |
| Board with pinch-zoom, pan, double-tap zoom, "Reset zoom" | team.html | board-zoom.js:21-216, team-controls.js:1355-1380 | READY | board-zoom.test.js (clampPan/zoomAt math); e2e-board-touch.js (real CDP touch pinch, drag pan, reset, double-tap) | Active only at <= 900 px (board-zoom.js:7). Zoom range 1x-4x. |
| Tap a hex -> "Held by" info sheet | team.html | team-controls.js:1398-1429, board-zoom.js:201-216 | READY | e2e-board-touch.js ("tap a hex -> details sheet") | Sheet shows hex type, coordinate, owner, heart income. |
| Board (Legacy / Version 2) rendering | team.html | team-controls.js:1355-1396 | READY | board-layouts.test.js, board-renderer-fit.test.js, board-module-layouts.test.js, render-signature.test.js | Board art itself is covered by another inventory. |
| Teammates list with YOU tag | team.html | team-controls.js:463-540 | CAVEAT | e2e-asymmetric-teams.js (loads page) | Teammate EMAIL is displayed under the teammate's name (l.519 `player.email && !isYou`). |
| Game Lobby ready button (teammate row), also "confirm on behalf of teammate" | team.html | team-controls.js:463-515,2554-2606 | READY | e2e-ready-check.js; e2e-team-match-panel-merge.js | Only Game Lobby is player-clickable. Discord tick is set by the bot (l.2554-2559). Clicking for yourself shows no toast (only the button flips to a tick). Clicking for a teammate shows toast "Confirmed game lobby for <name>". |
| Discord channel + "Game Lobby Side A/B" badges | team.html | team-controls.js:223-236,525-538 | READY | e2e-team-match-panel-merge.js asserts real game/opponent/Discord info | Discord name shows only when god configured Discord Setup channel names (l.223-236); otherwise the badge is silently absent. |
| "Your Next Match" panel (game image, both sides' players, YOU tag, Discord), waiting footer, per-team readiness | team.html | team-controls.js:2328-2552, team.html:118-140 | READY | e2e-team-match-panel-merge.js; e2e-ready-check.js; team-controls-active-slot.test.js | Panel appears only in slot sub-phases 'setup' or 'lobby' (l.2343-2352). |
| Current Match / Upcoming Matches (max 5) / Recent Events (last 10) only for own team | team.html | team-controls.js:1466-1548,1685-1719,1807-1876 | CAVEAT | EVENT_BUG_REPORTS.md:22-28 "Status: Fixed, not yet verified live" | No dedicated test found in dev/tests. |
| Result voting: pick winning side, Submit Vote, progress list, 90% consensus | team.html | team-controls.js:1980-2247, team.html:86-106 | CAVEAT | e2e-vote-toast-position.js clicks a vote option + #submitVoteBtn and checks the toast position | Consensus/transaction logic is not asserted. Needs 90% of ALL players in the match to agree, so with 10 players all but 1 must agree (l.2151-2157). No draw option (l.2036 comment). Voting section only for matches with status 'ongoing'. |
| Challenge button (heart-hex dispute) + confirm modal + hex picker | team.html | team-controls.js:2672-3002, team.html:168-173,237-256 | READY | e2e-team-challenge-button.js | Panel only during 'challenges' phase. Disabled button + explanation when nothing eligible. Queued match defaults to first active game (l.2927-2931); TD must edit it. |
| Team rename (Edit Team Name modal, saveTeamName) | team.html | team.html:217-235,294-306; team-controls.js:2249-2327 | HIDE | No element calls it: grep shows `openEditTeamNameModal` is only defined (team.html:294), nothing in HTML or JS calls it, and the handler reads `#teamNameDisplay` (team.html:297) which exists nowhere | Modal and save code exist but there is no button that opens it. Dead UI for players. No test. |
| Drink counter (Soft drink / Beer buttons, your total) | team.html | team-controls.js:3047-3112, team.html:149-152 | CAVEAT | drink-counter.test.js (pure totals only); no click test | TODO.md:261-263: needs Firestore rules redeploy for `drinkCounts`; docs state rules deploy skipped. If rules deny, error toast "Could not log that drink: ..." (l.3109). No undo for a mistaken tap. Each tap gives no toast on success; the number just increments. |
| Spell Cards sidebar (hold to reveal art, tap for detail modal) | team.html | team-controls.js:592-760 | CAVEAT | No test. TODO.md:143 | Section hidden unless spellsActive (l.675-679). UI only; spell logic is in the other inventory. |
| Spell phase overlay (your turn, pick card, confirm, target pick, Pass, "We will skip spells this time" checkbox) | team.html | team-controls.js:762-1010,1130-1340, team.html:54-73 | CAVEAT | TODO.md:143 states player-side spell casting UI is untested | UI exists. Overlay is a full-screen `.lobby-overlay` during every spell_window phase (l.2357-2362). Spell logic: see the spell inventory. |
| Active Conditions list (spell effects on your team) | team.html | team-controls.js:1090-1121 | CAVEAT | No test | Hidden when none. |
| Tournament + team chat (floating button, panel, tabs "Tournament" / "My Team") | team.html, home.html | shared/scripts/chat-module.js:1-367, mounted team-controls.js:114-118, home.html:1241-1248 | CAVEAT | chat-overlay.test.js and e2e-view-chat-overlay.js cover the TV overlay, not the phone panel; e2e-vote-toast-position.js checks the chat button does not overlap the toast. TODO.md:255-259 "real end-to-end check ... still needs a human at a real event". | SENDER NAME BUG RISK: chat-module.js:191 uses `currentUser.displayName || currentUser.email`. grep finds no `updateProfile` call anywhere, and login.html's registration (l.431-459) never sets the Auth displayName, so the sender name stored with every message will be the player's EMAIL. The phone panel prints `m.senderName` (l.340). The TV overlay maps uid -> roster name (chat-overlay.js:66-78) so only the phone panel leaks. Failed send uses alert() (l.213). No unread badge on the floating button, only on the tab dot (l.311-318). |
| Toast/status line (#statusMessage) | team.html | team-controls.js:3004-3021 | READY | e2e-vote-toast-position.js | Auto-hides after 5 s. |
| Mobile single-column layout | team.html | css/team-modern.css:1840-1990, mobile.css | READY | e2e-mobile-audit.js (page 'team' at 360/390/820) | Layout only. |
| Team colour theme | team.html | team.html:308-325 | CAVEAT | No test | |

## 4. full/profile.html (Profile Settings)

| Feature | Screen | Code | Status | Evidence | Notes |
|---|---|---|---|---|---|
| Profile header (avatar, email, role badge, Back to Home) | profile.html | profile.html:612-627,794-853 | CAVEAT | mobile-audit (layout) | |
| Avatar upload: pick image, crop circle (drag, pinch/zoom slider), Save -> PHP | profile.html | profile.html:593-609,872-1019,1033-1135 | CAVEAT | mobile-audit (layout only). No upload test. | Posts to `avatars/upload.php` (exists, tracked in git: avatars/upload.php). The PHP endpoint checks only that `uid` looks like an id, there is no auth check (upload.php:30-34), so anyone can overwrite any avatar. Needs a PHP host; fails with an error toast under Live Server (profile.html:1073-1077). Client limit 10 MB, server limit 500 KB (client sends 200x200 JPEG so OK). Overlay text "Change" is only visible on hover (profile.html:617), unclear on a phone. |
| Display name edit | profile.html | profile.html:648-696,1449-1475 | CAVEAT | No test | The "Edit" button only focuses the input (l.1541-1543). Changing it updates users/{uid} only; roster/team-page names come from the tournament player registry and are not updated here. Toast on success. |
| Full name edit (first/last) | profile.html | profile.html:656-696,1477-1499 | CAVEAT | No test | Same "Edit" = focus only. Empty values are accepted. |
| Change password | profile.html | profile.html:700-710,1501-1537 | CAVEAT | No test | Needs password >= 6 and match; confirm() dialog; after success logs out after 2 s. Error for requires-recent-login says to log out and in again. |
| My Tournament Participation + View button | profile.html | profile.html:718-748,1439-1472 | CAVEAT | No test | Reads ALL tournaments (l.1155). View opens view.html spectator page. |
| Personal Match Stats (matches, wins, losses, win rate, per game) | profile.html | profile.html:752-756,1234-1310 | CAVEAT | No test | Section hidden when 0 matches. |
| Platform IDs editor (Save Changes, "Saved!") in profile | profile.html | profile.html:631-643,1333-1437 | CAVEAT | No test | Appears only for the player's tournament with status 'playing' (l.1196-1198). |

## 5. full/onboarding.html, onboarding-status.html, scripts/onboarding.js

| Feature | Screen | Code | Status | Evidence | Notes |
|---|---|---|---|---|---|
| Player onboarding page (header, progress ring %, Back to Home) | onboarding.html | onboarding.html:57-140, onboarding.js:34-170,797-866 | CAVEAT | e2e-full-flow.js:494-497 opens it and screenshots; mobile-audit (layout) | Needs `?tournamentId=&player=`. Errors shown as "No tournament ID specified. Use ?tournamentId=xxx", "Invalid player link. Check the URL sent to you." (onboarding.js:51-59). |
| Secret gate (ACCESS DENIED unless secret in URL or logged-in owner) | onboarding.js | onboarding.js:250-282 | CAVEAT | No test | Logged-in linked account bypasses the secret (l.255-267). Otherwise message "ACCESS DENIED - Invalid or missing secret in URL". |
| Step 1: platform IDs (save on change + "Save All") | onboarding.html | onboarding.js:639-676,1175-1240 | CAVEAT | No test | Toast "All platform IDs saved!" / "Failed to save. Please try again." Carries IDs across tournaments for the linked account (l.195-248). Single-field save gives no success toast (only row style). |
| Step 2: add friends checklist with copyable platform IDs | onboarding.html | onboarding.js:678-750,509-525,1243-1257 | CAVEAT | No test | Failed save is console-only (l.610-612). Copy gives "Copied!" inline text; failure silent (l.1262-1264). |
| Step 3: test games checklist + "How to Play" video links | onboarding.html | onboarding.js:752-795,526-541 | CAVEAT | No test | Tutorial links hard-coded for the current game set (l.735-745). cs2/cod show a joke line ("Mouse1 to shoot."). Links open YouTube in new tab. |
| Header status icon row (6 statuses) + "mini panel" popup button | onboarding.html | onboarding.html:70-78, onboarding.js:1117-1160 | CAVEAT | No test | Icon-only buttons; names only in `title` (hover). Mini panel uses window.open with width/height (l.1153-1159), on a phone it opens as a full new tab. |
| onboarding-status.html mini status panel (6 buttons, exclusive, error flash) | onboarding-status.html | onboarding-status.html:90-171 | CAVEAT | No test | Icon-only. On save failure the button gets a red border for 1.5 s (l.156-168), no text. "Link invalid or expired" error text (l.123-127). |
| Admin view of onboarding (summary grid, secret, copy links) | onboarding.html | onboarding.js:868-1100 | not player surface | n/a | `?view=true`. Listed only so it is not mistaken for a player feature. |

## 6. shared/scripts/navbar.js

| Feature | Screen | Code | Status | Evidence | Notes |
|---|---|---|---|---|---|
| Nav links for a player: Home, My Team | all pages | navbar.js:19-37,129-146,183-210 | READY | e2e-navbar-primary-switch.js (My Team link target), e2e-tournament-param-unify.js | Only two links. No Rulebook/Profile/Statistics link; Profile is reached by tapping the user name (l.293). |
| My Team link carries tournamentId and teamId | all pages | navbar.js:158-181 | READY | e2e-navbar-primary-switch.js | |
| Tournament label (read-only for players) | all pages | navbar.js:246-268 | CAVEAT | No test | Shows "No tournament" if nothing cached. Players cannot switch from the navbar (canSwitch is admin only, l.247). |
| "Change status" dial (Eating, Smoke break, Bathroom, Sleeping, Need attention, Question; Clear status) | all pages for players with tournament + player id | navbar.js:40-73,214-246,487-678 | CAVEAT | No test (grep `navStatus` / `Change status` in dev/tests: none) | Shown only when user doc has assignedTournamentId AND assignedPlayerId (l.228). Write failure rolls back silently with console error only (l.608-611). Re-tapping the selected status clears it (l.656-662, not obvious). |
| Mobile hamburger (toggleNavbarMobile) | all pages | navbar.js:299-305,886-891, css/navbar.css:821-914 | CAVEAT | mobile-audit checks page width (e2e-mobile-audit.js:17-19 mentions the hamburger being hidden by page widening); no click test on the toggle | Button has no text or aria-label (three empty spans). |
| User name -> profile, "Exit" logout | all pages | navbar.js:293-294,846-866 | CAVEAT | No test | Logout failure uses alert(). Button text "Exit" (not "Log out"). |
| Role badge, connection dot | all pages | navbar.js:288-291,795-799 | CAVEAT | No test | Connection dot has only a tooltip. |

## 7. rulebook.html

| Feature | Screen | Code | Status | Evidence | Notes |
|---|---|---|---|---|---|
| Rulebook reachable and usable on phone (TOC drawer button "Contents") | rulebook.html | rulebook.html:920-973,2464-2470, media query l.519,809 | CAVEAT | e2e-mobile-audit.js loads it as anonymous at 360/390/820 (layout only) | Reachable by URL and from home.html Resources button (home.html:971). No link in the navbar or on team.html. Does not need login. Loads navbar.js and firebase-loader.js (l.53-54). |

## First-time user confusion (per screen)

### login.html
- login.html:66 "Forgot password?" is an `<a>` with no href (only onclick); no pointer/keyboard affordance guaranteed. Same for l.76, 186, 215 toggle links.
- login.html:169-176 "Referral Code" field: no explanation of where to get it; shared invite links are called "referral code" in the UI but "invite link" in errors (l.419-422).
- login.html:83 / 193 etc. all English; the site audience is Finnish (no mix, but no Finnish either).
- login.html:589-593 error banner disappears after 5 s.
- login.html:69,179 buttons start disabled with no visible reason until Firebase loads (the "Connecting..." line l.243 explains it, and is hidden by showRegister/showLogin via hideStatus l.559,567).
- login.html:497 an invalid referral code shows the raw text "Invalid referral code" (no hint to ask the organiser).
- Login password field has no show-password eye (register has).

### index.html
- index.html:18-19 spinner with text "Authenticating..." then "Loading..." only; no error page if Firebase never loads (login.html has the 10 s banner, index.html does not).
- index.html:86,114 dead-end to development-landing-page.html (developer sitemap) for accounts with no profile doc.

### home.html (player)
- home.html:785 heading "Welcome Back, <name>" shows "..." until the profile loads; role line shows "Connecting...".
- home.html:1449-1450 "Set as primary" / "Primary" use ☆/★ glyphs; the owner dislikes star symbols (memory: no star/heart symbols in BoardGame). Button meaning ("primary tournament") is not explained on the page.
- home.html:1462 "Enter" is the only label for both "go to my team page" and "spectate".
- home.html:1403-1405 empty state "No tournaments found" has no explanation.
- home.html:942 "Next Match" shows "No matches scheduled" permanently (never updated).
- home.html:936-937 "Available Cards" and "View Cards" button just opens team.html (no scroll to cards).
- home.html:1680-1686 "View Schedule" opens a new tab to an admin-oriented page; no feedback if it fails.
- home.html:1688-1690 "Contact Admin" shows a toast with no contact details.
- home.html:1445 button width on 390 px: card has Enter + Primary buttons in one row (mobile-audit would flag overflow beyond the screen but not wrapping).
- Status chip words are raw ("setup", "playing", "finished", home.html:1459).

### team.html
- team.html:44 / team-controls.js:264-307 score strip: three coloured numbers per team with no legend (wins, hex points, total); the star glyph (l.286) next to each player's number is unexplained and is a star symbol.
- team.html:155 "Spell Cards (0)" heading; cards show a card back and need press-and-hold to reveal art (attachHoldToReveal, team-controls.js:613-641); nothing on the page says so.
- team-controls.js:497-505 Discord headphone icon and Lobby button: Discord icon has only a `title` tooltip (not visible on touch); the "Lobby" button label does not say "confirm you are in the lobby".
- team-controls.js:2554-2606 clicking Lobby for yourself gives no toast; the button only changes to a tick. Clicking for a teammate confirms on their behalf with no confirm dialog.
- team.html:124-126 footer "Waiting for admin to open the lobby..." gives no ETA and no instruction.
- team.html:120 subtitle text changes with phase (team-controls.js:2386-2388); acceptable.
- team-controls.js:2036 / 2112 voting: the "Submit Vote" button is unlabeled about who the vote counts for; after voting the player cannot change the vote (l.2000-2013). With 10 players needing 90% (l.2151), one wrong vote blocks auto-submit and the screen only says "Need 90% agreement to auto-submit" (l.2218).
- team.html:149-152 "Drinks" section: buttons "Soft drink" / "Beer" with counts and "Your total"; no explanation what it is for, no undo, no success feedback.
- team.html:218-235 team rename modal exists but nothing opens it (dead, see HIDE row).
- team.html:195-205 "Current Match" / "Upcoming Matches" / "Recent Events" are in the right column; on a phone they are below the board (single column), far from the match panel.
- team.html:145,157,171,195,203,210: empty states say "Loading teammates...", "No spell cards available", "Loading...", "No active match. Waiting for next game...", "No upcoming matches scheduled", "No recent events"; none say whether the page is broken or just empty.
- team-controls.js:2465 "No matches assigned this round. Relax!" is the only humorous/informal text; fine.
- Blocking alert() popups on bad link (team-controls.js:44,110,135,145) then redirect to the index.
- team-controls.js:2906-2910 / team.html:241,252 Challenge confirm text says "queues a dispute match ... for the tournament director to run"; button "Submit Challenge" fine. Heading shows ⚔ glyph.
- Spell overlay (team.html:54-73) takes the whole screen during every spell window; the only way out is Pass or casting (l.2357-2362). "Pass (No Spell)" label is clear; target-picker modals are built inline with fixed 450 px max width and 90% width (fits 390).
- Chat floating button (chat-module.js:240) is a speech-bubble emoji with no label except `title`; chat panel is 320 px wide (l.265); sender names are probably emails (see chat row).
- Finnish/English mix: spell names come from spell definitions (Finnish `name` with English `nameEn`, team-controls.js:699-702, 866-868); "Täytä sopimus" appears in code comments only.

### profile.html
- profile.html:617 avatar "Change" overlay only on hover (hidden on phones; tap target is the whole avatar, `title="Click to change avatar"` is not visible on touch).
- profile.html:653,659 "Edit" buttons only move focus to an input lower on the page; no visible change on a phone if the input is off-screen.
- profile.html:706-708 password fields: confirm() dialog warns about being logged out; fine, but no show-password eye.
- profile.html:744 "My Tournament Participation" lists all tournaments the player is in; empty state "You're not participating in any tournaments yet."
- Display name change does not change what teammates see on team.html (registry name); no explanation.
- profile.html:626 button "Back to Home" is the only way back besides navbar.

### onboarding.html / onboarding-status.html
- onboarding.html:70-77 status buttons are icon-only; names are only in `title`.
- onboarding.html:78 "Open mini panel" button opens a new tab on phones (window.open features ignored).
- onboarding.js:51-59 error cards use developer wording ("Use ?tournamentId=xxx").
- onboarding.js:1225-1236 "Save All" plus per-field auto-save on change: two ways to save, only Save All gives a toast.
- onboarding.js:610-612 and 509-541 failed checkbox saves are silent.
- onboarding.html:109 footer text "Complete all tasks above (n/m)" then "All Ready!"; "Back to Home" link only.
- onboarding.js:735-745 "How to Play" links are English and YouTube only.
- onboarding-status.html:103-108 six icon-only buttons, no text labels at all; only a "My Status" caption.
- onboarding-status.html:123 error "Link invalid or expired — reopen this from the onboarding page."

### navbar (all pages)
- navbar.js:232 label "Change status" then replaced by the status name; the dial has six icon spokes, names only on hover/caption; re-selecting clears (not obvious).
- navbar.js:294 logout button is labelled "Exit".
- navbar.js:299-303 hamburger is three empty spans with no aria-label.
- navbar.js:289 connection dot is unlabeled (tooltip only).
- Player nav has only Home and My Team (navbar.js:25-31); Rulebook only on home.html Resources.

### rulebook.html
- rulebook.html:973 "Contents" button opens the TOC drawer on phones; the rulebook is long (2513 lines) with no back-to-top control found in the grep of `toc`/`script` (not verified).

## Findings summary (for the caller)
- BROKEN: none found with concrete failure evidence in the three bug docs for this surface. (EVENT_BUG_REPORTS.md items on team.html are "Fixed, not yet verified live".)
- HIDE: team rename UI (dead), index.html dev-landing-page fallback.
- Highest-risk CAVEATs: chat sender name = email (chat-module.js:191, no updateProfile anywhere); registration + shared invite link untested; avatar PHP endpoint has no auth (upload.php:30-34); drink counter depends on a Firestore rules deploy that was skipped (TODO.md:261-263); spell casting UI untested (TODO.md:143); voting 90% rule needs 9 of 10 players.

Tests found for this surface: e2e-harness.js (login), e2e-password-reset.js, e2e-team-added-banner.js, e2e-navbar-primary-switch.js, e2e-tournament-param-unify.js, e2e-board-touch.js, board-zoom.test.js, e2e-team-challenge-button.js, e2e-ready-check.js, e2e-team-match-panel-merge.js, team-controls-active-slot.test.js, e2e-vote-toast-position.js, e2e-asymmetric-teams.js, standings-points.test.js, drink-counter.test.js, chat-overlay.test.js (TV overlay only), e2e-view-chat-overlay.js (TV overlay only), board-layouts.test.js, board-renderer-fit.test.js, board-module-layouts.test.js, render-signature.test.js, e2e-mobile-audit.js (layout only), e2e-full-flow.js (screenshots only), e2e-readme-shots.js (screenshot only)

---

# Part 2: Admin on a tablet and the god page
Paths relative to `BoardGame/`. Test dir = `dev/tests/` (abbrev `T/`). "mobile-audit" = `T/e2e-mobile-audit.js` (offline mock Firebase, 360/390/820 px, layout/overflow/tap-size warnings only; covers admin, god, setup, home).
Status key: READY = implemented + test named. CAVEAT = works with a named limit (includes "no automated test" when nothing else is wrong). BROKEN = evidence of failure. HIDE = unfinished/dead/dev-only.

## 0. Cross-cutting facts that matter for the event

- Role gate: admin.js:373-382 / god-app.js:1696-1702 require `isGod || isAdmin`. `role = isGod ? 'god' : 'admin'`. `restrict-access.js` (used by setup.html) only checks "logged in", not role; the real gate is Firestore rule `tournaments create: isAdmin()` (firestore.rules:107). Which rules file is deployed is UNVERIFIED (TOURNAMENT_FLOW_BUG_TRACKER.md "### 8", checklist item unticked).
- Where each thing lives: guided flow, matches, queue, games, challenges, undo = admin.html only. Discord setup/kill switch/move-now, backups restore, users, seasons, spells distribution, display override = god.html only (admin.html loads `backup-manager.js` + `discord-commands.js` but has no Discord panel or backup UI: admin.html:996-999, grep of `discord-panel` hits only god.html:846).
- home.html "Enter" sends `god` role to god.html and `admin` role to admin.html (home.html:1580-1620). A user with isGod who clicks Enter does NOT land on the flow page. The setup wizard redirects to admin.html (setup.html:1527).
- Wizard-created tournaments have no `currentPhase`. admin.html shows "Not initialized / Initialize Flow" (admin-improved-adapter.js:2001-2025) before anything else works. Then "Begin Tournament" (adapter :1388).
- Auto-generator: `SmartMatchGenerator._generateFromCurrentState` returns error when `teams.length < 5` (shared/scripts/smart-match-generator.js:284-289; message says "Need exactly 5 teams"; BalanceOptimizer built as `new BalanceOptimizer(5,2)` :19-20; behaviour with >5 teams UNVERIFIED). Each team must have exactly 2 players. Game rotation = `selectedGames` order, 3 repeats per game (initializeGameRotation, smart-match-generator.js:~60-75); only `3v3+2v2` is special-cased, every other format (incl. custom 3v3 / 1v1) is generated as 5v5 (`_generateFromCurrentState` :300-305). Rotation position is rebuilt from the live queue on every generate (`generateNext` :272-275; `T/smart-match-generator-rebuild.test.js`).
- god.html match creation is dead code by design: god.html has no `matchQueue`, `matchDialog`, `challengeSetupModal`, `gameManagerModal`, `editMatchModal`, `massImportModal`, `autoMatchModal` ids (grep count 0 each); wiring remains at god-app.js:1388-1423. TODO.md ("match-creation-manager.js ... confirmed orphaned/dead code"). `T/e2e-asymmetric-teams.js` documents `confirmAutoMatch()` throws on god.html.
- Admin = player on a team: nothing in admin code excludes the admin's own players from matches. Admin's own readiness/vote happens on team.html (separate page/tab); `Force Ready` (adapter :2505) bypasses it. Admin.html mounts chat with no teamId ("Admins aren't on a team", admin.js:~552), so team chat for the admin's own team is not on admin.html (UNVERIFIED whether a second tab on team.html works for the same account; `e2e-multitab-freeze.js` covers god/admin multi-tab freeze only).
- Concurrent writers: `saveGameState` = whole-doc `set(..., {merge:true})` (admin.js:6411-6435). Atomic transactions exist for points +/-, pending hex waive/clear, games add/remove, rooms toggle (`T/admin-atomic-array-writes.test.js`). Two devices doing different edits at once is untested (TOURNAMENT_FLOW_BUG_TRACKER.md "Still untested", checklist line 58 unticked).

### Editing games / matches / schedule after setup (what exists)
| Need | Control | Code | Notes |
|---|---|---|---|
| Add game (catalog) | Queue "⋯" > Games… > From Catalog | admin.js:1705, 1852 | `arrayUnion` atomic. Appended to END of rotation. Test: admin-atomic-array-writes.test.js |
| Add custom game | Games… > Custom Game | admin.js:1895 | Format choices 5v5 / 3v3+2v2 / 3v3 / 1v1; 3v3 and 1v1 still generated as 5v5. No test |
| Remove game | Games… > Remove | admin.js:1957 | confirm if matches queued; keeps gameDefinitions. Test: admin-atomic-array-writes.test.js |
| Reorder games / change rotation order | NONE | | No reorder control. Only remove + re-add (goes last). Rotation also rebuilt from queue so manual matches shift it |
| Build any match by hand (any game in `selectedGames`, any players, uneven sides allowed, 3+ sides) | "+ Match" > match dialog | match-dialog.js; admin.js:2727; dropdown admin.js:822 | Blocking only: empty side or no game. Uneven sides = warning only (match-dialog.js:46-54) |
| Auto-fill next balanced | match dialog "⚡ Auto-fill", "⚡ Queue next", slot card "⚡ Auto-Generate" | match-dialog.js:131, 215, 236 | 5 teams x 2 only. "Queue next" shows an Undo toast |
| Edit queued match (game, round, slot, players, sides) | gear icon on queue row; live-match gear | admin.js:4262, 4525; adapter :3289 | Not available on ongoing queue rows (admin.js:5037 `!isOngoing`), but live cards offer it. Hidden in Board layout mode (admin-shell.css:133-135) |
| Reorder / play next / delete queue entry | drag, tap-arm, arrow-up icon, X icon | admin.js:5186, 5210, 5257 | X has confirm(). No test |
| Retag match to other round/slot | Edit Match: Round + Slot | admin.html:618-628; admin.js:4238 | "Controls which round & match slot this entry gates" |
| Import schedule from JSON | Queue "⋯" > Import… | admin.js:3621-4079 | Validates, preview, tagged batch (adapter :721). e2e-ready-check/slot-tagging reference confirmMassImport |
| Clear queue | Queue "⋯" > Clear queue… | admin.js:4153-4235 | Keeps completed + live; optional "future rounds". No test |
| Insert break now / queue break | "⏸ Break", queue "⋯" > Piss/Cigarette/Food/Sleep | adapter :2421; admin.js:2785 | Two different break concepts |
| Skip a spell window / challenges | primary button "Continue", "Continue — No Challenges" | adapter :1560-1600, 2186 | |
| Jump to any phase | god only: "⋯ More > Set Phase" | adapter :1735-1750, 2452-2484 | `setPhaseDirect` test: phase-manager-advance-guard.test.js |
| Change win target | "Win At" badge | adapter :2852-2905 | Works without flow init |
| Dev "Match scheduler ↗" | Queue "⋯" | admin.js:6808 opens ../dev/dev-matchscheduler.html | HIDE (dev tool) |

## 1. setup.html (tournament creation wizard, `full/setup.html`)

| Feature | Screen | Code | Status | Evidence | Notes |
|---|---|---|---|---|---|
| Step 1 pick games (full catalog, toggle cards) | setup step 1 | setup.html:917-950 | READY | T/e2e-full-flow.js ch2 (clicks 3 `.game-card`) | Order of clicking = rotation order (`selectedGames.push`, :942-948) but UI never says so |
| Add custom game (name only) | step 1 | setup.html:951-981 | CAVEAT | none | No format choice (defaults to 5v5 in generator); random emoji; Finnish alerts |
| Remove custom game (x) | step 1 | setup.html:982 | CAVEAT | none | Only custom games |
| Step 2 add/remove teams, name teams + 2 players | step 2 | setup.html:991-1062, validate :1370-1390 | READY | e2e-full-flow.js ch2 (`addTeam`,`updateTeam`) | Needs >=3 teams, all names filled. Not limited to 5, but auto-generator needs 5 (flow-script warns) |
| Link an existing account to a slot at setup (picker, unlink) | step 2 | setup.html:1064-1115 | CAVEAT | `T/user-picker.test.js` (helper only) | UI itself not driven by any e2e (full-flow links later via god.html). Admin can link self here |
| Step 3 board version select (Version 2 169 hex default / Legacy 91) | step 3 | setup.html:754-760, 1138-1160 | CAVEAT | `T/board-layouts.test.js` (layout registry) | Switching clears rooms after confirm(). No e2e picks the other version |
| Step 3 mark room hexes by clicking board | step 3 | setup.html:1161-1215 | CAVEAT | none for the wizard board | Rooms give a spell card on plate placement |
| "Lataa Oletushuoneet" (Firestore shared default) | step 3 | setup.html:1232 | CAVEAT | `T/default-rooms.test.js`, `T/e2e-load-default-rooms.js` (god path) | One shared doc per board version; full-flow deliberately avoids it (TODO.md "unreliable") |
| Load local default rooms | step 3 | setup.html:1253 | READY | e2e-full-flow.js ch2 `loadLocalDefaultRoomsSetup`; default-rooms.test.js | |
| Save current rooms as shared default | step 3 | setup.html:1273 | CAVEAT | default-rooms.test.js (doc helpers) | Overwrites a global doc after confirm showing previous saver |
| Clear rooms | step 3 | setup.html:1216 | CAVEAT | none | |
| Step 4 spell cards review | step 4 | setup.html:1303-1350 | CAVEAT | e2e-full-flow.js screenshot only | Read-only list, no selection; "Ottelua" count on step 5 is always 0 (`matches` never filled, :1428-1436) |
| Step 5 tournament id + win condition + Create | step 5 | setup.html:1437-1543 | CAVEAT | e2e-full-flow.js ch2 `uploadTournament` | `batch.set` (no merge, no exists-check, :1523): re-using an existing id overwrites that tournament. No id format validation (spaces, "/" would error). Schedule from `MatchScheduler.exportForFirebase` saved as `schedule`; no reader found in full/scripts or shared/scripts (grep `.schedule`) |
| Redirect to admin.html after create | step 5 | setup.html:1527 | READY | e2e-full-flow.js waits for admin.html URL | alert() success in Finnish |

First-time user confusion (setup.html)
- Mixed language: headings/alerts Finnish ("Valitse Pelit", "Turnaus luotu onnistuneesti!", :681, 1529) vs English ("Tournament Setup" :647, "Link an existing user" :732, "Linked" :1023, picker alert :1094).
- Step 5 shows "Ottelua 0" (:820) and "Loitsua N" with no explanation; `matches` never populated.
- Turnaus ID placeholder "esim. lan-2025-talvi" (:831): nothing says it must be unique or that it overwrites.
- Win condition input min 10 max 200 default 50 (:836); no hint about meaning.
- Link-user picker overlay (:729-740) closes only with tiny "x" (inline, ~18px, no min size) or after picking; no backdrop dismiss; fixed width 340px.
- Step navigation "Edellinen/Seuraava" (:849-854) Finnish; step circles not clickable.
- Error messages are Finnish single-line (:690, 722) hidden until Next pressed.
- Room board hex clicks on 820px: relies on board-renderer; mobile-audit covers setup layout only.

## 2. admin.html: guided flow (command bar, phases)

| Feature | Screen | Code | Status | Evidence | Notes |
|---|---|---|---|---|---|
| Load tournament from URL/cache, live snapshot | admin | admin.js:527-654 | READY | T/e2e-full-flow.js, T/resolve-tournament-id.test.js, T/e2e-tournament-param-unify.js | |
| Initialize Flow button | admin command bar | adapter :2001-2025, 2334 | READY | e2e-full-flow.js main (`initializePhaseSystem`) | label vague |
| Phase walk with ONE primary button per phase (Begin Tournament, Continue, Award Points, Board Verified, End Round...) | command bar `#flowPrimaryBtn` | adapter :1379-1640, 1693 | READY | e2e-full-flow.js `walkToPhase`/`clickPrimary` (2 rounds); `T/phase-manager-advance-guard.test.js` | Order: scoring_vp, scoring_hex, hex_placement_1, spell_1, hex_placement_2, challenges, spell_2, challenge_game, spell_3, board_resolved, spell_4, matches_in_progress, round_advance (phase-manager.js:37-53) |
| Flow confirm modal (Begin / Skip challenges / End Round / Force Ready / Mark Done anyway) | modal `#flowConfirmModal` | adapter :2045-2110; admin.html:940-955 | READY | e2e-full-flow.js `resolveFlowConfirm` | Cancel + x work; no backdrop/Esc dismiss |
| VP scoring phase (review) | flow | adapter :1388-1395 | CAVEAT | e2e-full-flow.js passes through | Informational only, no UI to correct VPs except team "Correct points…" |
| Hex scoring: points preview + "Award Points" | flow | adapter :2110-2185 (`confirmScoringHexAdvance`), admin.js:6235 | READY | `T/heart-income.test.js`, `T/standings-points.test.js`, e2e-full-flow.js ch8 asserts payouts bounded | |
| Hex placement phases: board click opens team picker, pending-hex banner, "earned vs spell claim" confirm, "Wrong team?" confirm | board + modal `#teamPickerModal` | admin.js:2042, 2146; adapter :3097-3200; admin.js:6566 banner | READY | `T/e2e-pending-hex-persistence.js`, `T/e2e-hex-placement-gate.js`, e2e-full-flow.js `placePendingHexes` | Pending list persisted to Firestore (survives refresh). Banner has no dismiss by design |
| Waive hex placement | action item / confirm | adapter :2434; admin.js:5283 | CAVEAT | `admin-atomic-array-writes.test.js` (waivePendingHexWin write) | UI path untested; irreversible per its own modal text |
| Spell windows 1-4: Spell Log toggle, Loop back, digital spell turns auto-start, Skip turn / End spell phase | flow | adapter :1803-1862, 2522-2530 | READY | `T/phase-manager-spell-autostart.test.js`, `T/phase-manager-spell-log-finalize.test.js` | Spells badge default "Off" = physical spells; admin logs each cast by hand |
| Challenges phase: "⚔ Challenge" shortcut, skip with "Continue — No Challenges" | flow | adapter :1560-1600, 1738-1745, 2186-2215 | CAVEAT | none for skip path | |
| Challenge games: up to 4 slots, cards with setup/lobby/playing/done, per-slot primary | right column `#challengeSlotCards` | adapter :1121-1283 | READY | `T/phase-manager-challenge-slots.test.js`, `phase-manager-challenge-lobby.test.js` | 5th challenge blocked with warning (admin.js:3195-3210). EVENT_BUG_REPORTS.md "### [ ] Challenge matches can't run concurrently..." still unticked though status notes say implemented |
| Board check ("Board Verified") | flow | adapter :1635 | CAVEAT | passes through in e2e | no logic |
| Matches phase: two slot cards, each setup > Open Lobby > Force Ready/auto > Start > confirm > Mark Done | right column `#matchSlotCards` | adapter :858-985, 1020-1120 | READY | e2e-full-flow.js `runMatchSlot`, `T/e2e-round-advance.js`, `T/phase-manager-slot-*.test.js`, `T/e2e-slot-tagging-sanity.js` | Slots with shared players block each other (phase-manager-slot-conflicts.test.js). "Set Target" picks which slot new matches join |
| Auto-generate on slot card | slot card button | adapter :871; match-dialog.js:236 | CAVEAT | e2e-full-flow.js (5 teams) | requires exactly 5 teams x2 (see section 0) |
| 3v3+2v2 pair: "Start both" | slot card | adapter :935-950 | READY | `T/e2e-asymmetric-teams.js` | |
| Lobby ready check (Discord move by the bot; players tap "Lobby" on team.html only when the Lobby check setting is on, default off) | slot lobby | adapter :912-925 | CAVEAT | `T/e2e-ready-check.js` (found must-ready population bug then, later fixed per `T/phase-manager-lobby-reset.test.js` modern shape) | After lobby, no way to retro-confirm readiness (e2e-ready-check.js part 3) |
| Force Ready (per slot) | slot card | adapter :912-925, 2505 | READY | `phase-manager-slot-conflicts.test.js` ("force still opens the lobby") | confirm modal says no un-ready |
| Start match / group start with out-of-flow warnings | slot card | adapter :2631-2810 | CAVEAT | `T/e2e-next-up-availability.js` (selection only) | |
| "Mark Match N Done" incl. "Not everyone played" warning | slot card | adapter :958-985 | READY | e2e-full-flow.js; phase-manager-slot-requirements.test.js | |
| Per-slot Force Advance | slot card | adapter :1114, 2389 | READY | `T/e2e-force-advance-parity.js` | native `confirm()` |
| Global Force Advance with consequence note | "⋯ More" > Force Advance | adapter :2358-2383, 2412; phase modal admin.html:754-775 | READY | e2e-force-advance-parity.js | Hidden in setup/break/end |
| "Next phase" (non-advance phases) | "⋯ More" | adapter :1717-1725 | CAVEAT | none | only shown when primary isn't advance |
| Break (manual) / End Break / auto-break interval + settings modal | "⏸ Break", badge, modal | adapter :2421-2431, 2485-2504; phase-manager.js:838, 928 | CAVEAT | `phase-manager-advance-guard.test.js` (counter), `phase-manager-spell-log-finalize.test.js` (`_autoInsertBreak`) | Manual insert/End Break UI untested. Round-skip bug #0 listed FIXED (TOURNAMENT_FLOW_BUG_TRACKER.md "### 0") |
| Undo Last Action (confirm modal) | "↶ Undo" in command bar | adapter :143-161; undo-manager.js:8-18; admin.html:777-795 | CAVEAT | e2e-full-flow.js ch7 (points only); `T/god-app-revert-match.test.js` (UndoManager engine, god wiring); `T/undo-manager-spell-*.test.js` | Undoable: plate placed/removed, result confirmed, match started/removed, points, result corrected, match edited, spell effects. NOT undoable: phase changes, breaks, queue clear, hex waive. Looks back only 15 log entries, picks the newest undoable one (can't pick an older one). TOURNAMENT_FLOW_BUG_TRACKER.md "### 4" says admin has NO undo: STALE (code since added) |
| Confirm match result (quick confirm modal, player-vote highlights, Team X Wins) | live card "Confirm Game Result" | admin.js:5452-5640; adapter :3203-3290 | READY | e2e-full-flow.js, e2e-asymmetric-teams.js, `T/admin-html-structure.test.js` | Result correction on admin = Undo then re-confirm (no "Correct result" modal; that exists on god only, god.html:644) |
| Move live match back to queue | live card rewind icon | adapter :3343 | CAVEAT | none | slot sub-phase after revert UNVERIFIED |
| Edit live match (gear on live card) | live card | adapter :3289; admin.js:4262 | CAVEAT | none | |
| Round end -> advance (auto) | `round_advance` | adapter :2246-2252 | READY | e2e-full-flow.js, phase-manager-advance-guard.test.js | |
| Auto backup at each round start | background | adapter :289-312; backup-manager.js:82 | CAVEAT | none (no BackupManager test) | Restore only from god.html Backups |
| Finish tournament | "state" button (shows e.g. "playing") > Finished | admin.js:706-735; adapter :2429 | CAVEAT | e2e-full-flow.js ch8 (calls `endTournamentViaPhase()` directly, not the button) ; `T/tournament-end-detection.test.js` | Confirm() "cannot be undone". Archive option appears only after finished (admin.js:681) |
| Archive / un-archive (god only) | state modal | admin.js:670-760 | CAVEAT | no test; checklist lines 13-14 unticked | client-side guard + rules (`update: ... status != 'archived'`) |
| Broadcast message to view screens | "📢" toggle bar | adapter :1862, 2538 | CAVEAT | none (checklist line 24 unticked) | 200-char; "Clear" separate |
| Win condition edit | "Win At" badge modal | adapter :2852-2905 | CAVEAT | tournament-end-detection.test.js (view logic) | |
| Spells on/off toggle | "Spells" badge modal | adapter :2942-2985 | CAVEAT | none | |
| Log spell cast / Spell history / Process pending spell | "⋯ More" | adapter :3017-3085; admin.js:964; spell-process-ui.js | CAVEAT | `T/spell-process-fields.test.js`, `T/action-logger-spell-used-manual.test.js` | |
| Set Phase (god-only recovery) | "⋯ More" (god only) | adapter :1735-1750, 2452 | CAVEAT | phase-manager-advance-guard.test.js (`setPhaseDirect`) | Only shown if role === 'god' |

First-time user confusion (admin flow)
- "Initialize Flow" (adapter :2020) and "Not initialized": nothing says it is mandatory or one-time.
- State button shows raw state text "setup"/"playing" with no label (admin.html:179); easily mistaken for a status badge, actually opens the finish/archive modal.
- Two kinds of "break" (flow "⏸ Break" admin.html:116 vs queue "Piss/Cigarette/Food/Sleep" admin.html:283) with no explanation of difference.
- "Force Advance" lives under "⋯ More > Corrections" (admin.html:127-129) next to "Next phase" which is hidden most of the time; "Next phase" is disabled with no reason text (admin.html:130).
- Primary button text is a label only ("---" initial, admin.html:117); disabled "Waiting for placements…"/"Spells 2/5…" gives no hint of what unblocks.
- On <=900px (820px tablet) the sticky bottom bar (admin-mobile-bar.js) mirrors only ONE primary: flow button, else the first enabled slot-card button (:28-34). With both slots active the bar presses Match 1's button; Match 2's must be tapped on its card.
- Icon-only buttons: live-card gear and rewind (adapter :1073-1075) and queue gear/arrow-up/X (admin.js:5037-5039) have only `title` tooltips (no hover on touch).
- Slot card header target button relabelled 2026-12-04 to "Next match here" (tick = current slot); it still decides which slot new matches join.
- Board vs Match layout mode flips automatically per phase (admin-layout.js:11-24) and HIDES queue edit/play-next/delete buttons in Board mode (admin-shell.css:133-135); the `⇄ Board` toggle (admin.html:144) is an unlabeled arrow. A last-minute queue edit during hex/spell phases requires toggling to Match mode first.
- Hex-pick banners say "Cancel (Esc)" (admin.html:254, 259): no Esc on a tablet, button is the only way.
- Modals not closable by backdrop/Esc: stateChangeModal, gameManagerModal, massImportModal, spellProcessModal, challengeSetupModal, editMatchModal (not in `modalDismissMap`, admin.js:6846-6858); they have Cancel/Close buttons so not trapped. `.phase-modal` x buttons are inline text buttons 1.5rem with no min-size (admin.html:758, 781, 801, 830, 858, 883, 910, 944); mobile.css:65-72 raises only `.btn/.btn-small/.btn-icon` to 44px.
- Player Manager modal hint reads "Players are managed locally - no login required for them." (admin.html:400): stale and misleading (accounts are linked on god.html).
- Game Manager hint says "Enable/disable games" (admin.html:684) but only Add/Remove exist.
- Challenge setup labels team dropdowns "Dispute 1:" / "Dispute 2 (optional):" under "Side A/B" (admin.html:517-546): the fields are teams, not disputes; step text "Up to 2 disputes can be resolved in one match" vs separate "Bundle Multiple Disputes…" button (admin.html:565).
- Sub-44px risk: `.btn-small` is 10px font (admin.css:1262-1275) but gets 44px min-height via mobile.css at small widths; mobile-audit warns instead of failing on tap-target size.
- Empty states: "No matches in queue" (admin.html:299), "Load a tournament to see teams" (admin.html:233) are fine; "Current task" card is hidden when empty so pending-hex banner location (left column) is easy to miss on one-column tablet layout.
- Native `confirm()`/`alert()` used for remove from queue (admin.js:5258), force slot (adapter :2406), state change (admin.js:716): not styled, look different from flow modals.

## 3. admin.html: teams, roster, board, queue, challenges, screens

| Feature | Screen | Code | Status | Evidence | Notes |
|---|---|---|---|---|---|
| Teams list, team details modal | left column | admin.js:934-1020 | READY | e2e-full-flow.js ch7 clicks `.team-row` | |
| "Correct points…" (-, number input, +) | team details modal | admin.js:1000-1105 | READY | e2e-full-flow.js ch7; admin-atomic (transaction) | +/- via transaction and logged; typed value uses whole-doc save `setTeamPoints` (admin.js:1085) = race-prone with 2 devices |
| Edit roster (add/remove player, rename team, color) | Player Manager modal | admin.js:1106-1440 | CAVEAT | none | logs player_added/removed (admin.js:1246, 1310). Teams capped at 2 players |
| Seating order drag/reset | Screens menu > Seating order… | admin.js:1541-1700 | CAVEAT | none | |
| Board click: assign team to hex / clear / toggle room | board | admin.js:2042-2146, 2313 | READY | e2e-hex-placement-gate.js (assign, clear); admin-atomic (toggleRoomHex) | |
| Board effects (Map/Glow/Pulse/Rooms/Hearts) | "◐ Board effects" | admin.js:474-516 | CAVEAT | none | display toggles only |
| Create match (builder dialog: tap/drag teams/players to sides, +/- Side) | "+ Match" | match-dialog.js; admin.js:2468-2727 | READY | e2e-slot-tagging-sanity.js, e2e-full-flow.js (add via dialog) | |
| Create challenge step 1 (players) + step 2 (disputes, contested hex, "Pick on Board") | "⚔ Challenge" | admin.js:2851-3345; match-dialog.js:179-190 | READY | `T/e2e-team-challenge-button.js` (team-side, same entry shape), `T/phase-manager-challenge-slots.test.js`; admin-side modal not driven by any e2e | |
| Bundle multiple disputes into one challenge game | challenge step 2 | admin.js:3348-3545; shared/scripts/challenge-bundle.js | READY | `T/challenge-bundle.test.js` | admin.html only; odd-cycle disputes rejected |
| Mass import / Clear queue / Games manager | Queue "⋯" | see section 0 | CAVEAT | see section 0 | |
| Queue list with drag reorder and tap-select | right column | admin.js:4894-5200 | CAVEAT | `admin-html-structure.test.js` (structure only) | |
| Screens menu: View (spectator), Stats, Onboarding, Onboarding TV, Match list, Seating | "Screens ▾" | admin.html:134-141; admin.js:6768-6830 | CAVEAT | none | opens new windows; `window.open(..., 'width=1920,height=1080')` for View |
| Refresh button | stats strip | admin.html:180 | CAVEAT | none | reloads tournament |
| Top stats strip: Round, Games, Hearts, Hexes, Win At, Pace, Spells, Lobby check | admin | admin.html:178-217 | READY | e2e-full-flow.js reads state | Lobby check = `gameState.lobbyConfirmRequired`, default OFF (Discord move alone makes a player ready); also in god.html edit-tournament modal; `T/phase-manager-lobby-confirm.test.js` |
| Legacy "Next Round" button | stats strip | admin.html:211; adapter :2230 | HIDE | adapter hides it once phase system initialized | Only visible before init; dead path |
| Mobile bottom action bar | <=900px | admin-mobile-bar.js | CAVEAT | mobile-audit (admin @820) only checks layout | mirrors one primary action |
| Board/Match layout auto-switch + manual toggle (key `M`) | shell | admin-layout.js | READY | `T/admin-layout-mode.test.js` | |
| Discord pull on lobby open / return on result confirm | automatic | phase-manager.js:1468; admin.js:5883; discord-commands.js | CAVEAT | `functions/test/command-handler.test.js`, `discord-move-planner.test.js` (outside dev/tests); `T/discord-link-matcher.test.js` | Fire-and-forget; fails silently by design. Admin.html has no visibility into command result (only god.html Discord tab Activity) |
| Admin action logger (audit log) | background | action-logger.js | CAVEAT | `T/action-logger-spell-used-manual.test.js` | viewing log/export only on god.html |

## 4. god.html (superadmin page)

Tabs (god.html:40-61): Tournaments, Teams visible to admin; Board, Users, Discord, Spells, Activity Log, Seasons are `data-role="god"` (hidden for non-god by `applyRoleTabRestrictions`, god.html:~932; also guarded in `switchGodTab`).

| Feature | Screen | Code | Status | Evidence | Notes |
|---|---|---|---|---|---|
| Tournament list: search, status filter, counts | Tournaments tab | god-app.js:367-452 | CAVEAT | none (e2e-cleanup-orphaned-season-tournaments only) | |
| Change status of any tournament (setup/playing/finished/archived) | list button + modal | god-app.js:700-805; god.html:690-715 | CAVEAT | none | Archive only from finished; unarchive god-only |
| Edit tournament name / win condition | list "Edit" | god-app.js:806-868 | CAVEAT | none | |
| Duplicate tournament | list "Duplicate" | god-app.js:869-904 | CAVEAT | none | Clone keeps teams (points/gamesWon NOT reset), players uid links, gameQueue (`matchQueue:[]` resets a legacy field, not `gameQueue`), pointsHistory; copied doc keeps old `tournamentId` field (admin.js strips it on save). Treat as unreliable |
| Delete tournament (confirm + type name) | list "Delete" | god-app.js:905-947 | CAVEAT | none | No block on archived status (project rule: never delete archived tournaments). Rules: delete = god only; button also visible to admin |
| Backups: create manual, list, restore, download local JSON, import local JSON, "Save to Firebase", "Recalculate Stats" | Tournaments tab panel | god.html:150-165; backup-manager.js:36-171; god-app.js:1210-1266 | CAVEAT | none | restore/import use confirm(); import auto-creates a pre-import backup. "Save to Firebase" pushes current local state (overwrite risk if tab stale) |
| Per-tournament "Backups" jump | list | god-app.js:948-973 | CAVEAT | none | reloads page |
| Broadcast + Display override (Auto/Break/Matches/Results/Board/Standings/Winner) | phase bar | god.html:66-96; god-app.js:1470-1526 | CAVEAT | `T/tournament-end-detection.test.js` (view side) | Only place to force TV screen; admin.html lacks display override |
| Board tab: board, Save/Load Default Rooms, Undo/Redo (turn-based), Valid Placements, Action History | Board (god) | god.html:183-215; god-app.js:1362-1368, 1587-1597 | CAVEAT | `default-rooms.test.js`, `T/e2e-load-default-rooms.js` (Load Default Rooms) | Undo/Redo/Valid placements are legacy turn-based board tools (`currentTurnInfoBoard` "No active turn"): HIDE for event |
| Teams tab: Available Users, select user, Fill/Swap slot ("Use X here"), "Assign" new slot, Unassign slot, edit team name, roster overview | Teams | user-management.js:465-1400; god.html:222-258 | READY | `T/e2e-full-flow.js` ch3, `T/e2e-use-here-fill-slot.js`, `T/e2e-swap-pending-rewrite.js`, `T/player-utils-lifecycle.test.js`, `T/user-assignment.test.js` | swap burns uid in that tournament registry (E2E_HARNESS gotcha); swap rewrites pending/ongoing queue entries, never completed |
| Spells tab: load definitions, upload (opens tools page), init draw piles, distribute to team / random, clear | Spells (god) | god.html:263-356; spell-engine.js | CAVEAT | `T/spell-engine-*.test.js` (engine) | Tooltip says "all 15 spell cards" (god.html:281); data/spells.json has 43. No `spellCards`/`config`/`seasons` rule blocks in firestore.rules (grep): works only if permissive ruleset is deployed (UNVERIFIED) |
| Activity Log tab + exports (Action Log JSON/CSV, Tournament JSON, Match History CSV, Replay) | Activity Log (god) | god.html:407-417; action-export.js | CAVEAT | none | Tab button itself titled "Not actively maintained — may be removed" (god.html:58): HIDE |
| Users tab: list/search/filter, Create User (Cloud Function), Edit (role/display/enabled), Disable/Enable (CF), Delete (CF, type-name + confirm), Send password reset email | Users (god) | user-management.js:13-460; functions/index.js:100-102; functions/lib/user-admin.js | CAVEAT | server logic `functions/test/user-admin.test.js` (create/disable/delete incl. last-god and self guards; outside dev/tests); client UI untested; `T/e2e-create-players.js` creates accounts via signup not this UI | Edit writes role flags directly to users doc (user-management.js:296-306), not via CF. Reset mail deliverability unverified (e2e-password-reset.js stubs it) |
| Discord tab: kill switch (enable confirm), Setup (guild id, waiting room, Match 1/2 sides, Challenge 1-4 sides, status text channel), Refresh channels, member links with auto-suggest + Save / Confirm all suggestions, Activity table, "Move now" 1 / 2 / challenge | Discord (god) | discord-panel.js:121-687; god.html:520-535 | CAVEAT | `T/discord-link-matcher.test.js`; `functions/test/discord-move-planner.test.js`, `command-handler.test.js`, `discord-rest.test.js` | Panel is god.html only. "Move now — challenge" sends slot `challenge` (discord-panel.js:653,671); saveSetup writes only `challenge1..4` (:208-215) and planner's legacy alias works only if a `challenge` pair already exists (discord-move-planner.js:64-80, regex `^challenge[1-4]$`): on a fresh config this move resolves no channel. No button for challenge 2-4. Kill switch default off after fresh setup (discord-panel.js:198-205) |
| Seasons: create/edit/delete season, add/remove tournament | Seasons (god) | season-manager.js:32-400 | BROKEN | TODO.md:133-139 "season-manager.js season list remain permission-denied in production ... `seasons/{id}` has NO rule block ... user has explicitly said to skip the rules deploy" | Known and accepted by owner; HIDE at event |
| Load Default Rooms (admin and god) | Board tab | admin.js:2378; god-app.js:1368 | READY | `T/e2e-load-default-rooms.js`, `default-rooms.test.js` | one global doc per board version |
| Match creation / queue / challenge / game manager wiring | none (no DOM) | god-app.js:1371-1423 | HIDE | god.html has none of the DOM; dead by design (TODO.md "orphaned/dead code", E2E_HARNESS.md god-has-no-tagging) | |
| Correct Match Result, Award Round Points, Undo modals | god.html modals | god.html:622-690 | CAVEAT | `T/god-app-revert-match.test.js` | Correct-result is reachable only via god match history UI which has no panel (`filterAllMatches` wired, no `allMatches` DOM verified: UNVERIFIED) |
| Tournament state control for active tournament | Active bar | god.html:106 | CAVEAT | none | same raw state text button |

First-time user confusion (god.html)
- Naming: home.html "View Logs" goes to `god.html?tab=history` (home.html:1653) but no history tab/panel exists, so it silently lands on Tournaments. "Confirm Results" goes to `god.html#confirm` (home.html:1720): no such anchor/UI, same result. Both are dead buttons.
- Tab label text: "Activity Log" tab flagged "Not actively maintained" in its tooltip (god.html:58).
- Role confusion: admin (non-god) sees Delete/status buttons on every tournament card (god-app.js:385-415) but delete is rules god-only; the failure is a generic "Error deleting tournament".
- Tooltip numbers stale: "Load all 15 spell cards" (god.html:281).
- Mixed Finnish/English: none noticed in god.html (English); Discord setup field placeholders use real-looking IDs "1520510940724854925" (discord-panel.js:161) which could be pasted as-is.
- Users table has 7 columns and inline row buttons (user-management.js:114-160) - fixed `grid-template-columns: minmax(0,1fr) 200px 150px` (god.html:~470) filter row; mobile-audit warns only. 820px usability UNVERIFIED visually.
- god.html `x` close buttons are inline 1.5rem text buttons (god.html:579, 610, 623, 645, 672, 692, 724, 737).
- Delete flow uses two native dialogs (confirm + prompt) with tournament name typed exactly; duplicate uses `prompt()` (god-app.js:874).
- Several tab panels (Board, Spells, Activity Log) show "No active turn" / legacy controls with no explanation of when they apply.
- Empty states: Users "Loading users..." (god.html:~512) never changes text if load fails; Discord shows "Select a tournament on the Tournaments tab first." (god.html:524) - fine.

## 5. home.html: admin/god parts

| Feature | Screen | Code | Status | Evidence | Notes |
|---|---|---|---|---|---|
| Role sections (God / Admin dashboards) | home | home.html:815-935, 1159 | CAVEAT | mobile-audit (home as player) | god sections visible by role |
| Generate single referral code (copies bare CODE, not URL) | God > Referral Codes | home.html:1753-1760, 1833-1851 | CAVEAT | none (E2E harness helpers only mention referral) | clipboard gets code only, while other flows copy full URL (`buildReferralUrl` :1820) |
| Bulk generate (one per name, pre-labeled; or N blank, max 100) | modal | home.html:702-723, 1871-1960 | CAVEAT | none | status text in modal; copies list of "Name: URL" |
| Shared invite link (label, max sign-ups 1-200, valid days 1-60), auto-copy URL, fallback prompt() | modal | home.html:725-755, 1771-1785, 1962-2012 | CAVEAT | none; enforcement in `firestore.rules` isSharedCodeClaim (:284-290), `login.html` | Link URL = `${host}/login.html?referralCode=` (home.html:1820-1824) |
| Close shared link early | codes list | home.html:~2014-2028 | CAVEAT | none | confirm(); sets expiry to now |
| View all codes (used/unused/shared state), Copy URL, Copy all unused | modal | home.html:2030-2264 | CAVEAT | none | list needs god (rules list: isGod) |
| Referral stats card (total/used/available) | God dashboard | home.html:1198-1210 | CAVEAT | none | |
| Tournament cards: Enter, Set as primary | home | home.html:1440-1535, 1538-1580 | READY | `T/e2e-navbar-primary-switch.js`, `T/e2e-team-added-banner.js` | Enter routes by role (see section 0) |
| Manage Teams (prompt with numbered list) | God/Admin | home.html:1657-1714 | CAVEAT | none | native `prompt()` asking to type a number; goes to god.html |
| Manage Users / Manage Tournaments / Manage Spells | God | home.html:1645-1655, 1716 | CAVEAT | none | link into god.html tabs |
| New Game | God | home.html:819 (`goToPage('setup.html')`) | READY | e2e-full-flow.js uses setup page | |
| Manage Game / Pending Matches > Confirm Results (admin card) | Admin dashboard | home.html:884-905, 1720 | BROKEN | `confirmResults()` redirects to `god.html#confirm`, no such target (grep of god.html: no `#confirm` id/anchor) | "Manage Game" goes to god.html, not the admin.html flow |
| View Logs (God system status) | God | home.html:1653 | BROKEN | targets `god.html?tab=history`, no `historyPanel` in god.html (grep) | lands on Tournaments |
| Delete tournament from home | n/a | home.html:1473-1530 | HIDE | `deleteTournamentConfirm` defined and exported but no button calls it (grep) | dead code |
| Season Overview panel + "View full season statistics" | home | home.html:795-805, 1256-1360 | BROKEN | TODO.md:133-139 seasons collection permission-denied in production (panel hidden when read fails) | accepted by owner |
| Dev Tools & Sitemap | God | home.html:~870 | HIDE | dev pages | |

First-time user confusion (home.html admin parts)
- Single "Generate Code" copies a bare code while "Shared Link" copies a URL: users paste the wrong thing.
- Bulk modal label "Blank codes (if names left empty):" (home.html:714) is tied to the textarea above; unclear that either names OR count are used.
- "Manage Teams" opens a native prompt listing numbers (home.html:1698-1708): easy to mistype; Cancel returns silently.
- Admin dashboard button names ("Manage Game", "Confirm Results") do not say they leave to god.html; "Confirm Results" does nothing useful.
- Mixed language: all English on these parts; modal textarea placeholder contains Finnish sample names (home.html:709).

## 6. tools/ (admin-only tooling)

| Feature | Screen | Code | Status | Evidence | Notes |
|---|---|---|---|---|---|
| upload-spells.html: load `data/spells.json` (43 spells), upload each to `spellCards/{id}` with `set`, "Clear All Spells" deletes whole collection | tools/upload-spells.html | tools/upload-spells.html:84-189 (clearFirebaseSpells ~:175) | HIDE | none | No auth/role check in the page (relies on Firestore rules); one confirm() before wiping the collection; uses emoji heading; no spells.json vs live-collection diff; do not show at event |
| spell-generator.html: author/edit spell cards, preview, demo board simulation, Save to Firebase / Delete / Export / Import JSON | tools/spell-generator.html | tools/spell-generator.html:739-748, 1259-1975 | HIDE | none | Writes/deletes `spellCards` directly (`saveToFirebase`, `deleteFromFirebase` :1943-1972); no role gate in page; an accidental Save/Delete changes spell definitions for every tournament. Linked from nothing player-facing; safe only for the organizer pre-event |

## 7. What e2e-full-flow.js covers / does not

Covers (T/e2e-full-flow.js, real production Firebase, `--teams=5`): setup wizard steps 1-5 (3 games, 5 teams of 2, local default rooms, create, redirect); god.html Teams tab linking real accounts via `selectUserForAssignment` + `replacePlayerWithUser` (function calls, not button clicks); player pages; admin "Initialize Flow"; full phase walk via `#flowPrimaryBtn` for N rounds; Auto-Generate -> match dialog "Add to queue" -> Open Lobby -> forced ready/auto -> start -> confirm result per slot; pending-hex placement with the earned-placement confirm; round-2 hex gating; team details "Correct points…" + Undo Last Action modal (points only); finish via `endTournamentViaPhase()`; view.html winner and standings/heart-income assertions.
Does NOT cover: board version choice (v1), custom games, setup-time account linking, break (manual/auto/queue), challenges (admin modal, bundle, slots), spell logging/casting, Waive hex, Force Advance (other script), edit match / revert to queue / mass import / clear queue / games manager, state modal (archive), broadcast, display override, Discord (any), backups, user management, seasons, referral codes, tools pages, mobile bar clicks.

## 8. Event-specific risks (admin who is also a player; 10 players, 5 teams)

- Matches phase with one admin account: lobby ready and result votes for the admin's own player must be done from team.html; otherwise use Force Ready / admin confirm.
- Auto-generate OK for exactly 5x2; if a player drops, a roster of 9 breaks Auto-Generate and "Queue next" (error message only) and "All teams have players" blocks Begin Tournament (phase-manager.js:1513-1518). Manual "+ Match" still works with any players.
- Games changed minutes before: use Games… (add/remove only, new game goes last); to change order remove and re-add, or build matches by hand with "+ Match".
- Discord moves: configure on god.html only; `Move now` buttons for match 1, 2 and a (possibly non-functional) challenge button; kill switch starts disabled.
- Seasons panel and home "View Logs"/"Confirm Results" should be hidden or ignored.

Tests found for this surface: T/e2e-full-flow.js, T/e2e-force-advance-parity.js, T/e2e-pending-hex-persistence.js, T/e2e-hex-placement-gate.js, T/e2e-round-advance.js, T/e2e-next-up-availability.js, T/e2e-slot-tagging-sanity.js, T/e2e-asymmetric-teams.js, T/e2e-ready-check.js, T/e2e-team-challenge-button.js, T/e2e-swap-pending-rewrite.js, T/e2e-use-here-fill-slot.js, T/e2e-multitab-freeze.js, T/e2e-load-default-rooms.js, T/e2e-navbar-primary-switch.js, T/e2e-team-added-banner.js, T/e2e-tournament-param-unify.js, T/e2e-mobile-audit.js, T/e2e-password-reset.js (login page only), T/admin-html-structure.test.js, T/admin-layout-mode.test.js, T/admin-atomic-array-writes.test.js, T/phase-manager-advance-guard.test.js, T/phase-manager-challenge-lobby.test.js, T/phase-manager-challenge-slots.test.js, T/phase-manager-lobby-reset.test.js, T/phase-manager-slot-conflicts.test.js, T/phase-manager-slot-match-details.test.js, T/phase-manager-slot-requirements.test.js, T/phase-manager-spell-autostart.test.js, T/phase-manager-spell-log-finalize.test.js, T/challenge-bundle.test.js, T/match-slot-tags.test.js, T/smart-match-generator-rebuild.test.js, T/god-app-revert-match.test.js, T/undo-manager-spell-board-effect.test.js, T/undo-manager-spell-placement-effects.test.js, T/action-logger-spell-used-manual.test.js, T/default-rooms.test.js, T/board-layouts.test.js, T/user-picker.test.js, T/user-assignment.test.js, T/player-utils-lifecycle.test.js, T/discord-link-matcher.test.js, T/heart-income.test.js, T/standings-points.test.js, T/tournament-end-detection.test.js, T/resolve-tournament-id.test.js, T/spell-process-fields.test.js, T/spell-engine-*.test.js (engine only); outside dev/tests: functions/test/user-admin.test.js, command-handler.test.js, discord-move-planner.test.js, discord-rest.test.js.

---

# Part 3: Spectator / TV views and the hex map
Paths relative to `BoardGame/` unless stated. Viewer code on branch feat/film-cinematic is identical to main (branch adds only render tools / film dev files; `git diff main --stat`).
Test dir = `dev/tests/`. "unit" = node:test `*.test.js` (pure functions, no real DOM). "e2e-view-*" scripts drive view.html via `window.__devPreviewSnapshot` (view.html:2984; mock data, no Firestore).

Status key: READY = implemented + named test; CAVEAT = works with a named limit; BROKEN = concrete evidence; HIDE = should not be visible at an event; UNVERIFIED = could not determine.

Global facts
- view.html default layout is "frame" (view.html:75-82); `?layout=classic` = old layout. In frame layout these classic blocks are `display:none` (view.html:2088-2116): `.dual-arena` (live match cards + elapsed timers), `.results-panel`, `.territory-map`, `.status-strip`, `#hexPhaseOverlay`, `#phaseBanner`, `#activeConditionsBanner`, old header title/stats (`.h-left`, `.h-stats`). Their renderers still run (display-manager.js:166-262) but are invisible.
- No e2e test uses `?layout=classic`; the classic path is only touched by unit tests (no `document` => `_frame=false`, display-manager.js:160).
- e2e-view-* and unit tests never touch real Firestore; `e2e-full-flow.js` is the only test with a real tournament + view tab.

## 1. view.html (TV display)

| Feature | Screen | Code | Status | Evidence | Notes |
|---|---|---|---|---|---|
| Frame layout shell: header (round, phase title, "who acts now" sentence, clock, status dot), stage, rail, score strip | view.html | view.html:2088-2163, 2362-2384; display-manager.js:2351-2368 | CAVEAT | unit `display-manager-frame.test.js` (scene map, now-line, up-next model, broadcast timing: pure fns only); `e2e-view-dual-slot-layout.js` (name font >=36 px, lone slot expands) | Tournament name is NOT shown in the frame header when the phase has a title (display-manager.js:2358: `FRAME_PHASE_TITLES[phase] \|\| data.name`); `.h-title` is hidden (view.html:2089). |
| Scale-to-fit 1920x1080 | view.html | view.html:2492-2499 | CAVEAT | none | Body transform scale = min(w/1920, h/1080); letterboxed if not 16:9. |
| Tournament id resolution | view.html | view.html:2591-2596; shared/scripts/resolve-tournament-id.js | READY | unit `resolve-tournament-id.test.js`; `e2e-tournament-param-unify.js` (legacy `?tournament=` ignored, redirect to home.html) | Order: `?tournamentId=` then sessionStorage/localStorage `currentTournamentId`. `E2E_HARNESS.md` says "view.html has no fallback", but code passes `cached:` (view.html:2595): a bare view.html on a browser that last used another tournament silently shows THAT one. |
| No id -> redirect to home.html | view.html | view.html:3101-3106 | CAVEAT | `e2e-tournament-param-unify.js` asserts the redirect | Sets `homeNotice`, navigates away; an unattended TV ends on home/login. |
| Anonymous auth, no login | view.html | shared/scripts/firebase-loader.js:162-186 | CAVEAT | `e2e-full-flow.js:1082-1087` opens view.html in the TD's logged-in browser, not anonymous | Anon sign-in only if no persisted session. If it fails, `firebase-ready` still fires (loader:179-181) and listeners fail with permission-denied -> red dot. Anonymous-only path never run by a test. |
| Main tournament listener (all live data) | view.html | view.html:2789-2829 | READY | `e2e-full-flow.js` (view tab open all flow; hex-scoring + winner asserts); `e2e-multitab-freeze.js` (view as one of 4 tabs) | See Q2. Diff guard skips re-render if only `onboarding`/`smartMatchState` changed (view.html:2778-2786; local copy of the signature, `render-signature.test.js` tests the shared twin). |
| Connection dot + watchdog (amber after 45 s no snapshot, reload after 3 min bad) | view.html | view.html:2530-2590 | CAVEAT | none | See Q1 (reload loop on quiet doc). Dot is 7x7 px (view.html:659-662). DisplayManager repaints it green on every update (display-manager.js:223-224) regardless of `connectionState`; the eventLog listener calls `updateDisplay()` (view.html:2860), so dot can show green while state is stale/error. |
| Result-log listener (feeds Recent/Latest Results) | view.html | view.html:2833-2868 | CAVEAT | none (`__devSetResultLog` bypasses it) | eventLog orderBy timestamp desc limit 30, keeps only `game_win`/`match_complete`. Rule: read for any authenticated user (firestore.rules:137-139). |
| Player status icons (eating/smoking/wc/sleeping/alert/question) in score strip | view.html | view.html:2882-2955; display-manager.js:2455-2459 | CAVEAT | none (`__devSetOnboarding` hook exists, no test calls it) | Icons only, no text. |
| Phase pre_game_setup | view.html | display-manager.js:108-109, 2245 | CAVEAT | unit `display-manager-frame.test.js:128` (text); `e2e-full-flow.js` screenshots view per phase (e2e-full-flow.js:754-765, screenshots only) | No slide: board + empty Up next ("No upcoming matches", 2399) + zero scores; looks idle/blank. TODO.md:150-154: banner states "still need a human eyeball". |
| Phase scoring_vp, round_advance | view.html | display-manager.js:42-50, 2104-2160 | CAVEAT | screenshot only | Stage shows "Latest Results" = last 4 matches (2110) or "No Results Yet" (2112); NOT a points table, though header says "Scoring - Victory points". |
| Phase scoring_hex (Hex Scoring side box: +pts per team) | view.html | display-manager.js:1864-1910, 2370-2389 | READY | unit `heart-income.test.js`, `standings-points.test.js`; `e2e-full-flow.js:957-976` asserts view `.dm-hex-score-pts` total == admin preview (skipped if null) | Empty states "No matches played this round - heart income pays nothing" / "No heart hexes controlled this round". |
| Phase hex_placement_1/2 (pending placement queue, "Up Next" badge) | view.html | display-manager.js:1912-1952, 2262-2268 | CAVEAT | unit `display-manager-frame.test.js:69,82` (now-line only); `e2e-hex-placement-gate.js`, `e2e-pending-hex-persistence.js` test data, not the view | Queue-row HTML untested. |
| Phase spell_window_1-4 full-screen takeover (all teams + spell names cast this window) | view.html | display-manager.js:332-356, 1485-1520 | READY | unit `display-manager-spell-window.test.js` (cast collection, render, escaping, empty teams, override, mode precedence) | Title "Spells Window"; frame header "Spell window N". Rows blank until admin logs spells. |
| Phase challenges | view.html | display-manager.js:80-82 (no slide), 2245 | CAVEAT | screenshot only | Board + "Teams may challenge heart hexes"; board looks unchanged. |
| Phase challenge_game (Challenger/Defending cards, disputed hex type, lobby/ready) | view.html | display-manager.js:1971-2092, 2288-2298 | CAVEAT | unit `display-manager-frame.test.js:118` (now-line); `e2e-team-challenge-button.js` (side ordering the view relies on) | Slide appears only once an ongoing challenge match exists; HTML untested. |
| Phase board_resolved | view.html | display-manager.js:62-65 (board_focus), 2250 | CAVEAT | screenshot only | "Board resolved: admin is checking" = admin jargon. |
| Phase matches_in_progress dual-slot panels (Match 1/2: Setup/Lobby/Live/Done, ready dots for game lobby + Discord, winner column) | view.html | display-manager.js:1537-1727 | READY | unit `display-manager-dual-slot-layout.test.js`, `display-manager-slot-requirements.test.js`; `e2e-view-dual-slot-layout.js` (names >=36 px, lone active slot expands) | Names 38 px normal, 52 px focus (view.html:1830,1881). Dots + gamepad/headphones icons have no legend. |
| Phase break (full-screen "On Break", Most Drinks top 5) | view.html | display-manager.js:1427-1460; shared/scripts/drink-counter.js:73-92 | READY | unit `drink-counter.test.js`; `e2e-view-drink-leaderboard.js` (ranked in team colours; renders nothing with no drinks) | Leaderboard absent until someone logs a drink (by design). |
| Phase tournament_end / winner celebration (trophy, champion, standings, confetti) | view.html | display-manager.js:1756-1812, 1321-1346 | READY | unit `tournament-end-detection.test.js` (derived celebration when a team >= winCondition; un-ends if target raised; override wins); `e2e-full-flow.js:997-1026` asserts `.dm-winner-name`/`.dm-winner-points` vs admin | Triggers when ANY team >= `winCondition` in any phase (1330-1336). Tie: first in sorted array wins, no tie display (1763). Confetti (40 nodes) re-spawned on every snapshot into a replaced container (1783-1785): animation restarts, no accumulation. Missing `.dm-winner-name` is only a WARN in e2e (1026). |
| Ongoing-match fallback slide | view.html | display-manager.js:1337-1344 | CAVEAT | none | Any `ongoing` non-break match in a phase without slide forces matches_in_progress. |
| God display override (force a slide) | view.html | display-manager.js:1321-1324; god-app.js:1497-1502 | READY | unit `tournament-end-detection.test.js:55`, `display-manager-spell-window.test.js:139` | Only route to the "Standings" slide (1729). |
| Up next rail (<=4 matches, break rows, "Spell windows" divider, "+N more queued") | view.html | display-manager.js:2316-2341, 2393-2431 | READY | unit `display-manager-frame.test.js:153-192` (model only) | HTML build untested. |
| Score strip (team, total, "N wins - M hearts", players, per-player wins) | view.html | display-manager.js:2435-2474 | CAVEAT | unit `standings-points.test.js` (total = `points`, no double count) | Per-player wins rendered as star+N (display-manager.js:2455); classic uses `★` (1078): star glyph conflicts with the project no-star rule. |
| Broadcast message (10 s big band then docked strip) | view.html | display-manager.js:1232-1280, 2476-2520 | CAVEAT | unit `display-manager-frame.test.js:194-215` (dock delay only). TOURNAMENT_READINESS_CHECKLIST.md A2: "[ ] Broadcast message ... shows up correctly on the TV" is UNTICKED | DOM animation never tested on a real screen. Band 64/48/36 px (view.html:1511, 2325-2326). |
| Active spell effects list | view.html | display-manager.js:1283-1318, 2370-2389 | CAVEAT | none | Frame: in rail side box, 22 px (view.html:2243). |
| Scoring ceremony overlay | view.html | display-manager.js:2168-2189; scripts/scoring-ceremony.js:307; god-app.js:1057-1075 | UNVERIFIED | no test references ceremony rendering | Only god.html panel found that controls it; could not determine if admin.html can start it. |
| Chat overlay (read-only toasts bottom-left, team colour, 9 s, max 3) | view.html | scripts/chat-overlay.js:98-259; view.html:3109-3120 | READY | unit `chat-overlay.test.js`; `e2e-view-chat-overlay.js` | TODO.md:256-259: real message team.html -> live view.html "still needs a human at a real event". First snapshot suppressed so reload does not replay history. Sender 24 px / text 30 px. |
| Hex board on view (V2 169 / Legacy 91, ownership ring, hearts, rooms) | view.html | view.html:2611-2678, 1131-1229 | READY | unit `board-layouts.test.js`, `board-module-layouts.test.js` | See section 8. |
| Match elapsed timers, Recent Results panel with time-ago | view.html | view.html:2754-2766; display-manager.js:898-1060 | HIDE (frame) / CAVEAT (classic) | none | Inside `display:none` blocks in frame layout. Classic time-ago refreshes only on a snapshot (914-922). |
| Classic layout `?layout=classic` | view.html | view.html:75-82; display-manager.js:571-897, 1062-1107 | HIDE | no e2e; unit only | Fallback; uses star glyph. |
| Cinematic `?cinematic=1`: pre-rendered `full/video/cinematic.mp4` + live names, fallback to live DOM cinematic | view.html | view.html:84-120; scripts/cinematic/cine-video.js:12-136; cine-video-meta.js:12-19; cinematic-controller.js:725-757 | CAVEAT | `e2e-cinematic-video-playback.js` (matching video plays with names and hands off; V1 tournament + V2 video -> live; no video -> live); unit `cine-video-meta.test.js`, other `cine-*.test.js`; `e2e-cinematic-render.js` | Limits: (a) `full/video/` is gitignored (BoardGame/.gitignore:248): must be uploaded by hand; TODO.md:10-15 "re-render, merge, upload, test on the event laptop" open. (b) Entire 243 MB mp4 fetched into a blob with a 30 s abort (cine-video.js:14,23-34): needs ~65 Mbit/s or it silently falls back to live. (c) Live cinematic on 169 hexes predicted ~20 fps on Iris Xe, never measured (TODO.md:325-342). (d) Autoplay with sound may be blocked: retried muted (cine-video.js:25-30). (e) `isUsable` checks only version, boardVersion, durations (cine-video-meta.js:12-19), not video age. (f) S/Esc skips. |
| Cinematic entry | view-onboarding-layout.html | view-onboarding-layout.html:1408-1415 | CAVEAT | e2e opens `view.html?cinematic=1` directly | Only auto-entered when all players finish onboarding; reload of plain view.html never plays it; reduced-motion disables it (view.html:89-91). |
| Dev hooks `__devPreviewSnapshot`, `__devSetResultLog`, `__devSetOnboarding`, `__devPushChatMessage` | view.html | view.html:2984-3014 | CAVEAT | used by e2e-view-* | Inert in production. |
| Ember particles | view.html | view.html:3131-3160 | CAVEAT | none | Capped at 120 nodes, each removed after 26 s. |

### Q1 - does view.html keep working for many hours unattended?
- Timers (single, never re-created): clock 1 s (view.html:3093), match timers 1 s (3094), watchdog 10 s (2575), embers 150 ms (3159). Only embers add nodes: capped at 120 (3134-3139), removed after 26 s (3153).
- Listeners: exactly 4 Firestore listeners, created once at `firebase-ready` (tournament doc 2800, eventLog limit 30 at 2851, onboarding doc 2889, chat limit 10 at chat-overlay.js:200-205). Result-log listener unsubscribes before resubscribing (2839-2842). All unsubscribed on `beforeunload` (3122-3127).
- DOM: slides/strip/rail replaced via `innerHTML`, not appended; result cards trimmed to 6 (display-manager.js:947-952); chat toasts removed (chat-overlay.js:140-146); board rebuilt (`innerHTML=''`, board-renderer.js:392) only when board/rooms signature changed (display-manager.js:198-206). No evidence of accumulation.
- Reconnect: Firestore SDK auto-reconnects listeners. Persistence is deliberately OFF (firebase-loader.js:49-100): no offline cache; a reload while offline shows nothing. Anonymous token refresh is SDK-managed.
- Watchdog (view.html:2568-2590): no snapshot for 45 s -> amber; bad for 180 s -> `location.reload()` (skipped during cinematic). `lastSnapshotAt` is updated only by the tournament-doc callback (2802), which fires only on doc change; no periodic write found (grep admin.js, admin-improved-adapter.js, phase-manager.js, god-app.js: no heartbeat/setInterval writes). INFERENCE, not run: any 225 s without an admin write (e.g. a long match) turns the dot amber then hard-reloads, repeating every ~4 minutes while quiet; each reload re-reads about 42 docs (1+30+1+10) and flashes the TV. Same loop for a wrong id (state 'error').
- No test covers the watchdog or a multi-hour run.

### Q2 - does view.html reflect every admin action live?
- No polling for data. Four real-time listeners: `tournaments/{id}` (phase, queue, teams, points, board, rooms, heartHexControl, pendingHexWins, lobbyReady, activeEffects, broadcastMessage, displayOverride, ceremonyState, drinkCounts, spell logs, winCondition, boardVersion) view.html:2800; `tournaments/{id}/eventLog` (results) 2851; `tournaments/{id}/onboarding/state` (status icons) 2889; `tournaments/{id}/chatTournament` (chat) chat-overlay.js:200.
- Re-render skipped only when all top-level fields except `onboarding`, `smartMatchState` are identical (view.html:2778-2786, 2808-2813).
- Not live: elapsed timers (1 s timer from `startedAt`, invisible in frame layout); classic time-ago labels refresh only on snapshots.
- Results slides depend on `eventLog` entries; admin tile undo deletes only the tile_capture event (admin.js:6518-6547). Whether a Rematch revert removes the `game_win` event from the Results slide: UNVERIFIED.
- E2E: `e2e-full-flow.js` screenshots the view at every phase (captureView, 754-765: screenshots, not assertions). Only asserts: hex-scoring preview total == admin total (957-976) and winner name/points at the end (997-1026).
- Docs: TOURNAMENT_READINESS_CHECKLIST.md A4 ticks "Assign team to hex ... reflects live on view.html/TV instantly"; B3 ticks "Board/view/TV screens reflect team assignments and scores live, tested from a second physical device"; TOURNAMENT_FLOW_BUG_TRACKER.md:112 "real-time sync ... public view.html board confirmed with no manual refresh needed".

### Q3 - tournament doc missing or id wrong
- No id: redirect to home.html (view.html:3101-3106).
- Wrong id / missing doc: snapshot `exists=false` -> `setConnectionState('error')` and `#hTitle` = "Tournament Not Found" (view.html:2819-2822). In the default frame layout `#hTitle` is inside `.h-left`, `display:none` (view.html:2089, 2363-2366), so the message is NOT visible. TV shows an empty frame: blank header text, an empty LEGACY 91-hex board (initBoard renders `{}` with the default Legacy layout, view.html:2611-2623; `BoardLayouts.sync` only runs with data), empty rail and score strip, and a 7 px red dot. After 180 s the watchdog reloads and repeats.
- Listener error / permission denied: red dot only (2825-2827), console.error.
- No test covers either case (`e2e-tournament-param-unify.js` covers only the no-id redirect).

### First-time viewer confusion - view.html (frame layout)
- Blank/idle phases: pre_game_setup, challenges, board_resolved have no takeover slide (display-manager.js:44-49, 63-65, 80-82): board + Up next only; "No upcoming matches" (2399).
- Scoring phases: header "Scoring - Victory points" (display-manager.js:109) but stage = "Latest Results"/"No Results Yet" (2110-2112), no points table.
- Tournament name not visible in frame header while a phase is active (2358; view.html:2089).
- Jargon: "hearts" in "N wins - M hearts" (2452); "Hex placement"; "Board resolved: admin is checking" (2250); divider "Spell windows" (2403); "Spells Window" (1516) vs "Spell window N" (112-115); "Up Next" badge (1946) vs "Next" (2428).
- Unlabeled symbols: star+N per-player wins (2455); green/red dots with gamepad/headphones icons (1566-1585); status icons beside names; dashed room borders on hexes (effect-rooms forced on, view.html:2706-2708); pulsing heart overlays.
- Finnish/English mix: UI English; default team names Finnish "Tiimi N" (full/setup.html:997); clock `fi-FI` (view.html:2720); cinematic title "Sota Jatkuu" (full/data/cinematic-scene.json:35).
- Looks like an error but is normal: amber dot after 45 s quiet; reload flash about every 4 min of quiet (Q1); "Waiting..." rows / "No match queued yet" (1702) before a lobby exists; empty drink board on break; silent chat overlay; slide "Complete" with no names when completed entries are not slot-tagged (1696).
- Too small for 1080p at a few metres: status dot 7 px (view.html:659); score-strip player names 18 px and split text 17 px (2312, 2302); `.un-meta` and `.un-vs` 18 px (2263, 2271); hex breakdown 18 px (2231); `.fs-dim` 17 px (2247); results-slide names 22 px and winner label 15 px (2211, 2215); `un-badge` 15 px (2265); minor dual-slot names 26 px (1893). Classic: `.a-team` 10 px, `.r-badge` 10 px, `.r-time` 11 px, `.tm-scale-num` 8 px (768, 951, 938, 1052).
- Legibility of the 169-hex board at TV distance: UNVERIFIED (scale math at board-renderer.js:208-221, cap 2.2; no measurement).

## 2. match-queue.html

| Feature | Screen | Code | Status | Evidence | Notes |
|---|---|---|---|---|---|
| Queue list (ongoing first, pending, break rows, LIVE/CHALLENGE badges, logos, players in team colour) | match-queue.html | match-queue.html:385-500 | CAVEAT | `e2e-mobile-audit.js:52` (layout at 360/390/820 px, offline mock) | NOT a live TV display: single `.get()` (402-407), no `onSnapshot`, no refresh control; stale after load. Opened from admin (admin.js:4096) and home (home.html:1735). |
| Export PDF | match-queue.html | match-queue.html:557-770; shared/scripts/pdf-generator.js | UNVERIFIED | none; TODO.md:318-321 lists PDF for both board versions as manual "needs real Firebase" | Failure path calls `showToast`, but toast.js is not loaded here (script list 374-383): error only in console. |
| No id / missing doc | match-queue.html | 394-397, 408-411 | CAVEAT | `e2e-tournament-param-unify.js` (id param only) | Visible messages "No tournament ID provided. Open this page from the admin." / "Tournament not found." |
First-time confusion: subtitle "Loading..." (match-queue.html:358) until load; "TBD" when no sides (480); break emoji fallback (439).

## 3. view-onboarding.html and view-onboarding-layout.html

| Feature | Screen | Code | Status | Evidence | Notes |
|---|---|---|---|---|---|
| Room seating layout: players on two walls, per-player friends/games progress dots, status emoji, overall % and "N/M Ready" | view-onboarding-layout.html | view-onboarding-layout.html:955-1390 | CAVEAT | `e2e-readme-shots.js:45-49` screenshots only; `e2e-tournament-param-unify.js` (id param) | Opened from admin (admin.js:6825). `seatingOrder` honoured only if its length equals player count (1030-1040), else team order. |
| Auto "Onboarding Complete" then redirect to `view.html?tournamentId=..&cinematic=1` | view-onboarding-layout.html | 1391-1416 | CAVEAT | none | Fires when every player is 100%; reset if someone drops (1418). One un-ticked player blocks it. |
| Dev buttons "Complete" / "Reset" visible on screen | view-onboarding-layout.html | 786-810, 858-861 | HIDE | code | `#devControls` has no hide logic; clicking Complete triggers the handoff to view.html. |
| Grid display (team grid, player cards, games footer) | view-onboarding.html | view-onboarding.html:594-1028 | HIDE | no test; no `href`/`window.open` to it anywhere (admin.js:6817 comment names it but opens the layout page at 6825) | Orphan alternative page. |
| Listeners | both | layout:955-990; grid:642-677 | CAVEAT | none | Tournament doc + `onboarding/state` doc; unsubscribed on unload. No watchdog, no reload, dot only. |
| Stuck loading | both | layout:992-998 | CAVEAT | none | `tryRender` needs both gameState AND onboardingState; if `onboarding/state` is absent and `gameState.onboarding` absent, "Loading onboarding data..." shows forever (layout:827-831). Missing tournament: "Tournament not found: <id>" (layout:974-975). No id: "No tournament ID specified" (grid:615-618). |
First-time confusion: endless "Loading onboarding data..." for a tournament with no onboarding doc; "0/10 Ready" placeholder (layout:857); 11 px dev buttons; status emoji (eating/smoking/wc/sleeping/alert/question, layout:900) unlabeled; "Door" label.

## 4. statistics.html + statistics.js (+ stats-manager.js)

| Feature | Screen | Code | Status | Evidence | Notes |
|---|---|---|---|---|---|
| Load tournament (5 min cache; Refresh with 30 s cooldown) | statistics.html | statistics.js:30-31, 75-176 | CAVEAT | `e2e-mobile-audit.js:49` (layout); `e2e-full-flow.js:1032-1036` screenshot `statistics-final` only | Single `.get()`, not live. Doc missing: overlay hides and page stays on `--` placeholders with no message (statistics.js:109-113). |
| Overview: standings, summary, streaks, points-over-rounds chart (Chart.js) | statistics.html | statistics.js:346-640 | UNVERIFIED | no test | Correctness vs admin standings not asserted. |
| Leaderboards (Most Wins, Win Rate, Most Games, Best Streak), Players, Match History filters, Head-to-Head, Game Analysis | statistics.html | statistics.js:640-1830 | UNVERIFIED | no test (no unit test for `calculateAllPlayerStats`, 1135) | Pure client computation over `gameHistory`. |
| Drinks tab | statistics.html | statistics.js:1922-1966; drink-counter.js:98-130 | READY (calc only) | unit `drink-counter.test.js` | Table render untested; names unescaped in innerHTML. |
| Export PDF | statistics.html | statistics.html:89; shared/scripts/pdf-generator.js:222 | UNVERIFIED | none; TODO.md:318-321 | |
| JSON export `exportStatistics()` | statistics.js | statistics.js:1827 | HIDE (dead) | grep over *.html/*.js: no caller | No button. |
| stats-manager.js | god.html only | scripts/stats-manager.js (god.html:852) | n/a | `standings-points.test.js` | Admin-side point awarding, not a viewer feature. |
Confusion: blank `--` page when id/doc missing (statistics.js:109). `shared/scripts/theme-toggle.js` is referenced by no page (dead).

## 5. season-stats.html + season-stats.js

| Feature | Screen | Code | Status | Evidence | Notes |
|---|---|---|---|---|---|
| Season selector, combined standings, summary, insights, per-tournament breakdown, leaderboards, best teammates | season-stats.html | season-stats.js:95-190 | BROKEN | TODO.md:134-141: "season-stats.html ... and the pre-existing season-manager.js season list remain permission-denied in production: the `seasons/{id}` collection has NO rule block at all in `firestore.rules` (default-deny) ... the user has explicitly said to skip the rules deploy indefinitely". docs/architecture/firestore-rules.md:155-160 "KNOWN GAP, NOT YET FIXED ... every read/write hits Firestore's default-deny". `grep seasons firestore.rules` finds nothing. | Failure is silent: list-load errors only `console.error` (season-stats.js:111-113, 130-132); page sits on "Select a season to view ..." placeholders (season-stats.html:100-160); a selected id toasts "Error loading season" (190). Linked from home.html:1352-1357. Keep out of event navigation. Layout only covered by `e2e-mobile-audit.js:50` (mock store, not rules). |

## 6. replay.html + replay-engine.js + replay-video

| Feature | Screen | Code | Status | Evidence | Notes |
|---|---|---|---|---|---|
| Replay viewer: timeline, play/pause/step/seek, 1/2/5/10x, round jump, action feed, standings, keyboard | replay.html | replay.html:117-141, 387-680; scripts/replay-engine.js | CAVEAT | unit `tournament-end-detection.test.js:83-190` (state reconstruction for win condition/override/status only); `e2e-mobile-audit.js:55` (layout) | Needs admin login: `backups` read is `isAdmin()` (firestore.rules:208-210), `meta` likewise (196-198). Not a spectator page. Playback/seek correctness untested. |
| Board matches tournament version, replayed team colours | replay.html | replay.html:343-349, 308-370, 478-490 | CAVEAT | `board-layouts.test.js` covers `sync` | Applied after load. |
| Summary modal, Export JSON/CSV/Markdown | replay.html | replay.html:681-731; summary-generator.js, action-export.js | CAVEAT | unit `summary-generator-spell-counts.test.js` (spell counts only) | |
| Export Video Data (bundle for Python tool) | replay.html | replay.html:733-752 | CAVEAT | none | |
| Export Video (in-browser getDisplayMedia + MediaRecorder, webm) | replay.html | replay.html:804-1030 | CAVEAT | none | Needs screen-share permission and a human; unsupported/cancel paths show text. End-to-end UNVERIFIED. |
| Python replay-video renderer | dev/tools/replay-video | hexmath.py:30-57; config.json | BROKEN (V2) | TODO.md:300-303: "hexmath.py/draw.py hardcode the Legacy board (range(-5,6), Legacy heart list). A Version 2 tournament's replay video would skip the outer two rings and put hearts in the Legacy spots." TODO.md:398-401: "needs fixing to render at a higher frame rate". | pytest suite in `dev/tools/replay-video/tests/` (14 files) assumes Legacy; outside `dev/tests`. Not for event use. |
Confusion: "Export Video" and "Export Video Data" adjacent (replay.html:141-142).

## 7. Toast / theme toggle

| Feature | Screen | Code | Status | Evidence | Notes |
|---|---|---|---|---|---|
| `showToast`, connection banner, `btnLoading` | statistics, season-stats, admin, god, onboarding | shared/scripts/toast.js:1-188 | READY | `e2e-vote-toast-position.js` (toast vs score strip/FAB); god.html toasts asserted by many e2e (E2E_HARNESS.md:964) | NOT loaded by view.html, match-queue, replay, view-onboarding*. |
| `theme-toggle.js` dark/light | none | shared/scripts/theme-toggle.js | HIDE (dead) | grep `theme-toggle` across *.html/*.js: no reference | Never loaded. |

## 8. Hex board engine (viewer side)

| Feature | Screen | Code | Status | Evidence | Notes |
|---|---|---|---|---|---|
| Layout registry: Legacy 91 (radius 5) / Version 2 169 (radius 7); missing/garbage `boardVersion` -> Legacy | all board pages | shared/scripts/board-layouts.js:48-100 | READY | unit `board-layouts.test.js:13-76`, `board-module-layouts.test.js` | View syncs on each render (view.html:2628-2640). Before data arrives the board is Legacy (2611-2623). |
| Tile art: V2 `shared/images/hexes/v2/<coord>.webp` (169 files, 19 MB), Legacy `hexes/coords/*.png` (91 files, 3.6 MB) | all board pages | board-layouts.js:121-145; view.html:2681-2700 | READY | unit `board-layouts.test.js:98-135` (every hex has its file, nothing extra); counts verified on disk | |
| Image preloader | view.html and others | shared/scripts/hex-image-preloader.js:12-32 | CAVEAT | none | Warms only the 91 LEGACY png tiles + 2 heart images; V2 webp tiles are not preloaded and its comment ("outer rings use a placeholder") is stale. V2 first paint fetches 169 files cold. TODO.md:28-33: V2 tiles downscale grainy; 256 px set not built. |
| Hex rendering (flat-top, labels, bevel, room borders, heart overlays) | all | shared/scripts/board-renderer.js:390-515 | CAVEAT | unit `board-renderer-fit.test.js` (fit math only) | Full rebuild of 169 divs per board/rooms change (392). |
| Team-owned hexes: team-1..5 ring via `::after` and `--tN-hex` vars | view.html | view.html:1138-1160; display-manager.js:497-515; view.html:2645-2662 | CAVEAT | `e2e-full-flow.js` screenshots; no colour assertion | CSS only for teams 1-5. Colours from `team.color`. |
| Pending-hex visual | view.html | none | UNVERIFIED | grep "pending" in board-renderer.js: nothing | No on-board pending marker; pending placements only as text queue (display-manager.js:1912-1952). |
| Heart hexes: mountain heart q0r0 + 6 side hearts (ring 6 on V2), glow + pulse | view.html | view.html:1167-1196; board-renderer.js:472-515; board-layouts.js:38-47 | READY | unit `board-layouts.test.js:26-57` (positions) | Infinite 7.2 s CSS pulse (view.html:1174-1176). |
| Effects toggles | view.html | view.html:2703-2716 | CAVEAT | none | All four effects hard-on; no toggle UI on the TV. |
| Room hexes (dashed marching border) | view.html | board-renderer.js:424-431; view.html:1207-1241; board-module.js:93-110 | CAVEAT | unit `board-module-layouts.test.js:90`, `default-rooms.test.js` | Hearts, starts, off-board rooms dropped with console.warn. |
| Heart income (calculateHeartIncome) | view.html | shared/scripts/board-module.js:179-330 | READY | unit `heart-income.test.js`, `standings-points.test.js`; e2e-full-flow:957-976 | |
| Board zoom (pinch/pan) | not on viewer pages | shared/scripts/board-zoom.js | n/a | unit `board-zoom.test.js`; `e2e-board-touch.js` | Loaded only by admin.html and team.html. |
| Skip rebuild if board/rooms unchanged | view.html | display-manager.js:198-206; shared/scripts/render-signature.js:34-39 | READY | unit `render-signature.test.js` | |

## Discrepancies noticed
- `dev/tests/E2E_HARNESS.md` documents none of: `e2e-view-chat-overlay.js`, `e2e-view-drink-leaderboard.js`, `e2e-view-dual-slot-layout.js`, `e2e-cinematic-video-playback.js`, `e2e-cinematic-render.js`, `e2e-readme-shots.js` (grep found no entry); it also says view.html has no tournament-id fallback, contradicted by view.html:2595.
- TOURNAMENT_READINESS_CHECKLIST.md:102 says all `*.test.js` cover only cinematic/replay/music; unit tests now exist for display-manager, chat-overlay, drink-counter, board layouts, heart income.

Tests found for this surface: display-manager-frame.test.js, display-manager-spell-window.test.js, display-manager-dual-slot-layout.test.js, display-manager-slot-requirements.test.js, tournament-end-detection.test.js, standings-points.test.js, heart-income.test.js, chat-overlay.test.js, drink-counter.test.js, board-layouts.test.js, board-module-layouts.test.js, board-renderer-fit.test.js, board-layouts-script-tags.test.js, render-signature.test.js, resolve-tournament-id.test.js, board-zoom.test.js, cine-video-meta.test.js (+ other cine-*.test.js, film-script.test.js, cinematic-source-hash.test.js), summary-generator-spell-counts.test.js, default-rooms.test.js, e2e-full-flow.js, e2e-view-dual-slot-layout.js, e2e-view-chat-overlay.js, e2e-view-drink-leaderboard.js, e2e-cinematic-video-playback.js, e2e-cinematic-render.js, e2e-tournament-param-unify.js, e2e-mobile-audit.js (layout only: statistics, season-stats, match-queue, replay), e2e-multitab-freeze.js, e2e-vote-toast-position.js, e2e-readme-shots.js (screenshots), e2e-team-challenge-button.js, e2e-hex-placement-gate.js, e2e-pending-hex-persistence.js; Python: dev/tools/replay-video/tests/*.py

---

# Part 4: Spell / card system
Scope: BoardGame/ (paths below relative to BoardGame/ unless prefixed `repo:`). Read-only audit; nothing in the repo was modified. All spell test files pass when run (`node --test`, 0 failures). No live Firestore was read.

## 0. Headline findings (read first)

| # | Finding | Evidence |
|---|---|---|
| H1 | **Phone cannot cast by tapping a card.** Every press on a `.card-flip` card adds `revealed` (mousedown/touchstart); every release sets `_suppressNextCardClick = true`; the native click that follows is then swallowed by `selectSpellToCast`. A plain tap/click therefore never reaches the cast flow. Reproduced: I extracted the real lines `team-controls.js:583-630` into a page with a stand-in onclick and drove it with Chrome (puppeteer): mouse click -> 0 casts, second click -> 0, touch tap -> 0. | `full/scripts/team-controls.js:586-630` (reveal/unreveal), `:903-905` (`_consumeCardClickSuppression()` early return). Spec said "a plain tap is unaffected": `repo:docs/superpowers/specs/2026-08-11-team-spell-card-reveal-and-skip-design.md:41-54`. No test covers this. Pass/pre-skip still work (they are buttons). |
| H2 | **Most cards cannot be resolved through any shipped admin UI.** Casting on the phone only writes a `spellHistory` entry. Cards whose effect type is in `PROCESSABLE_EFFECT_TYPES` need an admin "Process" click, and Process needs `targetData` (hexes, counts, team pairs...) that the phone never collects. admin.html's Process modal only handles `extra_placement` (anything else renders "isn't wired into the admin.html Process modal yet. Use god.html..."). god.html's Process calls the engine directly with whatever the phone stored. The repo's own docs admit this. | `full/scripts/spell-process-ui.js:62-66`; `full/scripts/god-app.js:1616`; `full/scripts/spell-engine.js:26-33`; `repo:docs/SPELLS.md` ("a real admin can't drive any of these cards end-to-end through god.html's UI yet"). |
| H3 | **Rulebook is stale: it documents the old 15-card draft deck.** 9 of its 15 cards no longer exist; 36 shipped cards (and Rematch) are not in it. Its own line "Card text below matches the definitions the system actually uses" is false. Also `rulebook.html:22` says "15 spell definitions", `:955/:1851/:1862` "All 15 Spells". | `rulebook.html:1784,1796,1850-1866`; removed ids in commit 068c36a. |
| H4 | **No "ultimate" rule exists anywhere** (see section 2). | grep across repo. |
| H5 | **Spells default OFF and need 3 manual god.html/admin steps** (upload cards, Initialize Draw Piles, toggle on). Setup wizard never sets `spellsActive`. | section 3 and 4. |
| H6 | e2e never casts a spell: `e2e-full-flow.js` only screenshots setup step 4 ("review only", line 371-372) and clicks the generic primary button through the spell windows with spells off (no `spellsActive`/`spellPiles` string in any e2e script). Phone casting UI (`castSpellViaFirestore`, targets, confirmation) has zero automated tests. | `dev/tests/e2e-full-flow.js:115,371`; grep of `dev/tests/e2e-*.js`. |

Legend for the per-spell table. Status rule used: READY = engine implemented AND tested AND reachable end-to-end from phone+admin UI; CAVEAT = works with a named limit; BROKEN = code and card text disagree, or a UI path provably cannot complete; HIDE = engine only records/reminds (no enforcement) AND the app cannot supply its input, so it does nothing in play. "Engine tested" = a node test exercises the handler via `executeSpellEffect` (not via the phone path).
Codes: **B0** = H1 (phone tap blocked, applies to all digital casts; statuses below assume it is fixed). **P1** = admin cannot supply required `targetData` (no form; modal gated to extra_placement, `spell-process-ui.js:62`). **E0** = enforcement hook not wired anywhere (`isHexLocked`, `isHeartLocked`, `hasForcedRemovalObligation`, `_hasEvasion`, `_findEvasionHex` have no callers outside spell-engine.js; confirmed by grep of full/ and shared/). **D1** = admin.html Process cannot run it (modal gate), only god.html (role god) can.

## 1. Per-spell table (43 spells in data/spells.json)

Engine line refs are `full/scripts/spell-engine.js` unless prefixed. Phone-side builder for informational effects is `full/scripts/team-controls.js:1024-1090` (`_buildActiveEffect`). "Card" = `repo:docs/SPELLS.md` transcription (physical deck, source of truth per SPELLS.md "Resolved decisions"). Rulebook column: "none" = not in rulebook.html.

| id | name | type / timing (when castable) | effect as implemented (file:line) | effect as written (rulebook / SPELLS.md) | Status | Evidence |
|---|---|---|---|---|---|---|
| get-away | Irti minusta / Get Away From Me | pre-game; any own spell-window turn | `destroy_adjacent` via Process: `_handleDestroyAdjacent` :704-738 destroys every opponent tile touching any caster tile at the moment Process is clicked; shield-aware; `condition: team_wins` in JSON is read nowhere (grep `team_wins` = only the JSON) | Rulebook §8 + card 5.3: if your team wins the next game, touching opponent tiles are destroyed after the game | CAVEAT | Works on god.html Process (needs no input), D1 on admin.html. "If you win" is admin judgment: no hook ties it to a match result. Tests: spell-engine-sarja5 (shield vs destroy_adjacent), undo-manager-spell-board-effect (6 tests) |
| elf-protection | Haltiasuoja / Elf Protection | defensive, post-game | `shield`: phone creates the effect directly (no Process) team-controls.js:1050-1052 text, :1090 expiry round+1; `_isShielded` :696 blocks destroy paths only (:704, :982, :1284, `_placeTilesAt` :904, forced_removal :1600, temporary_capture :1545) | Rulebook: all your tiles protected until end of next match. Card 5.2: no negative effects may target you until end of next match | CAVEAT | Only tile-destruction paths honour it; ban/silence/lock cards still land. Cast on own turn in a window, so "after a lost match" timing is not enforced. Tests: spell-engine-sarja5 (5 shield tests), named-cards:98. Phone path untested |
| all-according-plan | Kaikki on minun suunnitelmaani | tactical, anytime | `copy_spell` :1408-1432 needs `targetData.spellId`; phone for targetType `opponent-card` shows `_pickTargetTeam` (team-controls.js:1226-1229) which returns only `{targetTeamId}` | Card 5.1: pick an opponent's used card, play it as your own | BROKEN | Code: `if (!copiedSpellId) return {error:'No spell selected to copy'}` (:1409-1410). P1 + D1. No UI to choose which used card. Engine tested with spellId passed directly (sarja5 tests copy_spell x5) |
| echo-silence | Hiljaisuuden kaiku / Echo of Silence | debuff, pre-game | `silence` informational effect from phone: text "<player> cannot speak or use mic next match" team-controls.js:1043-1046; expiry round+1 | Card 5.4 / rulebook: chosen player may not speak during next game | CAVEAT | Pure reminder; no test of `silence` anywhere (grep). Targeted team's own phone does not show it (key mismatch, see F-table "Active effects") |
| betting-depths | Vedonlyöntiä syvyyksissä / Betting from the Depths | bet, pre-game | `_handleBet` :1940-2015 needs `targetData.correctCount` (+ `coords`, `selfDestroyCoords`) | Card 6.7: 3 predictions, +1 tile +1 VP each correct, all wrong = destroy 2 own tiles. Rulebook: three predictions (SPELLS.md "2 predictions" is a miscount; JSON says 3) | BROKEN | P1: phone sends `{}` (targetType self) -> `correctCount must be an integer 0-3` (:1946). Engine tested: spell-engine-sarja6 (4 bet tests) |
| rift-knowledge | Syvän tiedon kuilu / Rift of Deep Knowledge | counter, reactive | `counter` :1084 -> phone-built effect with `usesRemaining:1` (team-controls.js:1078-1083), expiry null | Card 6.6: choose opponent team; when they draw a card you may look and block the draw | CAVEAT | Reminder only: `drawSpell` :224 never consults counters; nothing decrements `usesRemaining`; null expiry = permanent TV/phone banner until god.html Remove. Cannot be cast reactively (phone only offers casting on own window turn). Test: sarja6:193 (dispatch) |
| rematch | Rematch | reversal, post-game | `_handleRematch` :2021-2058 delegates to `revertMatchByGameId` (god-app.js:174/617 -> UndoManager). Phone picker `_pickTargetMatch` team-controls.js:1181 | Card 6.9: replay earlier match, effects persist, old result voided. Not in rulebook | CAVEAT | Works on god.html only: admin.html builds SpellEngine without `revertMatchByGameId` (admin-improved-adapter.js:262-272) and modal unsupported (D1). Tests: spell-engine-rematch (16 tests incl. full revert, idempotence, retry) |
| sarja1-k1 | Vuori Puhuu / The Mountain Speaks | replay, anytime | `_handleReplayUsedPile` :2064-2110 re-runs each used-pile spell with `{}` | Card 1.1: immediately replay all spells in used pile | CAVEAT | `replayed.push(spellId)` is unconditional (:2097-2098): sub-effects that fail for missing input (heart_lock, random_mass_removal, force_redraw, reposition...) are still reported "replayed". Re-casts Glock 17 with a fresh 10 charges, ban with no target. Tests: sarja1:221-294 |
| sarja1-k2 | harkittu agressio / Calculated Aggression | aggressive, placement | `destroy_adjacent` :704: destroys opponent tiles next to ALL caster tiles; places nothing; no "may" | Rulebook: "Place one tile. If it ends up adjacent to any opponent tiles, you may remove those tiles." Card 1.2: place one tile, destroy all adjacent opponent tiles | BROKEN | Code vs rulebook disagree (blast radius = whole team footprint, not the new tile). The test encodes the code behaviour: sarja1:113-130. Also D1 |
| sarja1-k3 | Juho Puhuu / Juho Speaks | debuff, pre-game | `reminder` via phone; player picker `_pickTargetPlayer`; phone text is generic "<team> cast <card>" (no player name; engine builder `_buildDisplayText` has the name branch :2217 but is not used on the phone path) | Card 1.3: chosen player plays next match with disruptive headset noise | CAVEAT | Real-world effect, informational only. Tests: sarja1:156,171 (engine path) |
| sarja1-k4 | Sabotaasia / Sabotage | debuff, pre-game | `ban` from phone: team picker + free-text "What is banned?" team-controls.js:1282-1316; text :1038-1041 | Card 1.4: opponent team may not use a named character/weapon/race next game | CAVEAT | Informational. Test sarja1:138 (engine path); phone path untested. Victim phone does not show it (key mismatch) |
| sarja1-k5 | Kiven Muisti / Memory of Stone | event-modifier, persistent | `modifier` double_draw: `_checkDoubleDraw` :268-282 requires `e.category === 'modifier'` | Card 1.5: next spell-deck draw, draw one extra | BROKEN | Phone builds category `'buff'` for modifiers: `category: ['ban','silence','reminder'].includes(effectType) ? 'condition' : 'buff'` (team-controls.js:1069) and expiry round+1 (:1063) vs engine round+2 (:2346). So a phone-cast Memory of Stone never doubles a draw. Test sarja1:184-215 passes only because it casts through `executeSpellEffect` |
| sarja2-k1 | Glock 17 | aggressive, persistent | `charged_removal` Process :961-975 starts a 10-charge effect; each use is `useChargedRemoval` :982-1023 via admin.html Active Effects "Spend charge" (spell-process-ui.js:143) | Card 2.1: 10 ammo, spend one to remove an adjacent opponent tile | BROKEN | No single page does both halves: admin.html Process modal refuses charged_removal (spell-process-ui.js:62); god.html Process works but its "Spend charge" button calls `spendChargedRemoval`, which is defined only in spell-process-ui.js (not loaded by god.html). Engine tested: sarja2 (8 tests), charged-removal-expiry, undo-manager-spell-board-effect |
| sarja2-k2 | Sattuma puuttuu peliin / Chance Intervenes | event-modifier, anytime | `reminder` | Card 2.2: replace a choice with a random one | CAVEAT | Reminder; no random generator in app. Test sarja2:180 |
| sarja2-k3 | huomaamatta ohi / Slip By Unnoticed | placement, persistent | `reminder`, `uses:2` in JSON not tracked; expiry defaults to round+1 (:2331-2360) | Card 2.3: on placing a tile roll d6, place 1-6 hexes from nearest own tile; 2 uses | CAVEAT | No d6, no placement-range rule, use counter not decremented; disappears after next round despite "2 uses". Test sarja2:180 (reminder only) |
| sarja2-k4 | Taikuuden nälkä / Hunger for Magic | placement, anytime | `extra_placement` amount 2 :788-846; admin.html modal picks hexes via `getValidHexesForField` :871-882 | Card 2.4: discard one spell from hand, place two tiles | CAVEAT | Works on admin.html (the one wired type). Modal never collects `discardSpellId`, so the discard cost is not applied from UI (:822-830). Picker = `canPlaceAt` hexes (empty + adjacent to own tiles). Tests: sarja2:197,216,228 |
| sarja2-k5 | Katalyyttiavain / Catalyst Key | placement, anytime | `extra_placement` amount 6, `destroy_occupied`, `requiresMountainHeart` :796-807; precondition via real `getHexType` | Card 2.5: only while holding Mountain's Heart; 1 turn; tiles on any free hex; place 6 destroying opponent tile beneath | BROKEN | Admin picker (:871-882) filters with `BoardManager.canPlaceAt` (board-module.js:180-197: not occupied + adjacent to own), so occupied and non-adjacent hexes can never be picked: the card's whole point (destroy beneath, anywhere) is unreachable via UI. Engine tested with hand-fed coords: sarja2:262-330 (fake boardManager in valid-hexes test) |
| sarja3-k1 | Jäljitys / Tracking | placement, anytime | `extra_placement` amount 2, `must_touch_opponent`, `requiresTouchingOpponentTile` :809-820 | Card 3.1: if your tile touches another team's, place two tiles adjacent to that team's tiles | CAVEAT | Engine enforces opp-adjacency but the picker also requires adjacency to own tiles (narrower than card). Tests: sarja3:66,76 |
| sarja3-k2 | Tiedä vihollisesi / Know Your Enemy | debuff, anytime | `reminder` | Card 3.2: demand opponent roles/positions/races | CAVEAT | Informational. Test sarja3:93 |
| sarja3-k3 | Parempi reitti / A Better Route | placement, anytime | `reposition` :1029-1078 needs `targetData.moves` (up to 5) | Card 3.3: re-place up to 5 own tiles | BROKEN | P1: fields declared (`spell-process-fields.js:20-22`) but modal gated (`spell-process-ui.js:62`). Engine tested: sarja3:107-157, undo-manager-spell-placement-effects |
| sarja3-k4 | Taitava vastaisku / Skillful Counter | counter, reactive | `counter` :1084; `usesRemaining` | Card 3.4: prevent an opponent's played spell from resolving | CAVEAT | Reminder only: no hook in cast/process cancels an opponent's cast; never consumed; null expiry (permanent banner). Reactive timing impossible from phone. Tests: sarja3:173-195 |
| sarja3-k5 | Kysy yrteiltä / Ask the Herbs | instant, anytime | `reveal_hands` :1115-1130 snapshots all hands into `activeEffects[].revealedData` | Card 3.5: look at every team's hand | BROKEN | Nothing renders `revealedData` (grep: only spell-engine.js writes it). Caster learns nothing in the UI. Tests: sarja3:210,225 |
| sarja3-k6 | Kaikki alkoi kivestä / It All Started With a Stone | trigger, reactive | `first_heart_roll` :1143-1195: Process rolls d6; 3 and 6 mutate state, 1/2/4/5 only a note | Card 3.6 header in SPELLS.md: "THIS SPELL IS OUTDATED AND REMOVED!" | HIDE | Still in spells.json and in every dealt deck. No hook for "first side-heart capture"; admin fires it at will. Tests: sarja3:240-298 |
| sarja4-k1 | Ylimielistä tietoa / Arrogant Knowledge | pre-game | `conditional_bonus` :1205-1247 needs `conditionMet` (+coords) | Card 4.1: if best/second-best in winning team next game, 2 tiles + 2 points | BROKEN | P1: fields declared (`spell-process-fields.js:23-30`) but modal gated, so no one can attest. Tests: sarja4:69-95 |
| sarja4-k2 | Älä tule lähemmäs / Don't Come Any Closer | defensive, anytime | `placement_lockout` :1255-1262 stores `lockedHexes` | Card 4.2: pick 3 empty hexes next to your tiles; no placement there for 2 turns | HIDE | Via UI no coords arrive, so `lockedHexes=[]` and `success:true`. E0: `isHexLocked` :1264 has no caller; board placement ignores it. Tests: sarja4:110,122 |
| sarja4-k3 | Epävakaa loitsu / Unstable Spell | aggressive, anytime | `random_mass_removal` :1284-1345 needs `teamOrder` + `coords` | Card 4.3: d6, remove 3 tiles from team N (1-5) or 2 from every other team on 6 | BROKEN | P1. Engine tested: sarja4:135-190 |
| sarja4-k4 | Mielen siirto / Mind Transfer | debuff, pre-game | `reminder` | Card 4.4: two players swap seats next match | CAVEAT | Informational. Test sarja4:191 |
| sarja4-k5 | Magian keskittymä / Magical Focus | rare-treasure, anytime | `conditional_card_grab` :1358-1400 needs `succeeded` + `picks` | Card 4.5: capture Mountain Heart and hold 2 turns -> take 6 spell cards from any team | BROKEN | P1; the hold-2-turns trial is admin attestation only. Tests: sarja4:204-260, undo (spell_cards_taken) |
| sarja5-k5 | Muinaiset puolustusmekanismit / Ancient Defense Mechanisms | instant, after-placement | `fill_adjacent_to_heart` :1438-1465 needs `heartCoord` | Card 5.5: right after capturing a heart, fill all adjacent hexes | BROKEN | P1: targetType `board` -> phone sends `{}` -> `No heart hex specified`. Tests: sarja5:226-253 |
| sarja6-k1 | Nyt pelataan Spellbreak / Now We're Playing Spellbreak | event-modifier, anytime | `reminder`, `uses:2` untracked, expiry round+1 | Card 6.1: next game is Spellbreak, overrides other game-selection events; 2 uses | CAVEAT | Reminder only; "2 uses" lapses after a round. Test sarja6:78 |
| sarja6-k2 | Lukossa / Locked | debuff, anytime | `heart_lock` :1473-1482 needs `heartCoord`; `isHeartLocked` :1484 | Card 6.2: Mountain Heart locked 2 turns: no challenge/capture/VP | HIDE | Phone sends `{}` for targetType `center` -> `No heart hex specified`; E0: no challenge flow, capture or heart-income code calls `isHeartLocked`. Tests: sarja6:94-121 |
| sarja6-k3 | Samat senssit / Same Sensitivity | debuff, pre-game | `reminder` | Card 6.3: chosen players use mouse settings you specify | CAVEAT | Informational. Test sarja6:78 |
| sarja6-k4 | Vaihtoon / Substitution | debuff, anytime | `force_redraw` :1502-1535 needs `{teamId, spellId}`; phone sends `{targetTeamId}` | Card 6.4: pick a card; owner draws new, shuffles chosen into draw pile | BROKEN | P1 + key mismatch. Engine tested: sarja6:134-190 (incl. undo restore) |
| sarja6-k5 | Me halutaan pelata omia pelejä / We Want to Play Our Own Games | event-modifier, anytime | `reminder` | Card 6.5: choose next game and team composition | CAVEAT | Informational. Test sarja6:78 |
| sarja6-k8 | Perus poisto / Basic Removal | aggressive, anytime | `charged_removal` 2 charges, `requiresAdjacency:false` :961-1023 | Card 6.8: remove a tile, 2 uses | BROKEN | Same split as Glock 17 (Process only on god.html, Spend only on admin.html). Tests: sarja6:256-292 |
| named-n1 | Katso kuinka se kuolee / Watch It Die | debuff, anytime | `forced_removal_condition` :1600-1650: tracks obligation; `applyForcedRemoval` | Card N.1: for 2 turns the chosen team removes one own tile after each game lost | HIDE | Phone's `{targetTeamId}` is enough for Process (works on god.html). E0: `hasForcedRemovalObligation` has no caller; `applyForcedRemoval` has no UI. Tests: named-cards:72-105 |
| named-n2 | Vettähän se vain oli / It Was Only Water | tactical, anytime | `marked_relocation_charge` :1657-1740; mark/resolve are engine methods only | Card N.2: 2 uses, mark tiles; on a game-win tile removal marked tiles move/destroy | HIDE | No UI for `markTileForRelocation`/`resolveMarkedRelocation`; no trigger hook; expiry defaults round+1. Tests: named-cards:108-160 |
| named-n3 | Epävakaa todellisuus / Unstable Reality | aggressive, anytime | `temporary_capture` :1545-1590 needs 2 `coords`; removal after 2 rounds via `removeCoordsOnExpiry` (:2363-2400) | Card N.3: take 2 touching opponent tiles; removed from game after 2 turns | BROKEN | P1 (no coords UI). Engine, expiry and undo tested: named-cards:165-211, undo-manager-spell-placement-effects |
| named-n4 | Rintama vaihtuu / The Front Shifts | placement, anytime | `reposition` amount 3 + `requiresConnectedFormation` | Card N.4: move (and rotate) 3 connected own tiles anywhere free | BROKEN | P1 (same as sarja3-k3). Tests: named-cards:213-257 |
| named-n5 | Rinnalla loppuun asti / Together to the End | tactical, anytime | `piggyback_condition` :1744-1780 needs `targetTeamId` | Card N.5: for 2 turns, when the chosen team places tiles you place as many | HIDE | targetType `board` -> phone sends `{}` -> `No target team specified`; `grantPiggybackPlacement` has no UI/hook. Tests: named-cards:259-280 |
| named-n6 | Vaistonvarainen väistö / Instinctive Dodge | defensive, reactive | `evasion_condition` :1784-1786 records a buff; `_findEvasionHex` :1806 | Card N.6: for 3 turns a tile that would be removed moves to a free hex instead | HIDE | E0: no destroy path calls `_hasEvasion`/`_findEvasionHex` (SPELLS.md follow-up 2 says the same). Reactive timing impossible from phone. Tests: named-cards:282-310 (helpers only) |
| named-n7 | Tuhoa suunnitelmat / Destroy the Plans | tactical, anytime | `blind_card_swap` :1840-1895 needs `teamAId`,`teamBId` | Card N.7: two teams swap a card blind, plus your own swap; cards return after use or 2 turns | BROKEN | P1; "cards return" clause not implemented. Tests: named-cards:319-366 |
| named-n8 | Priimus / Primus | permanent-buff, anytime | `win_streak_bonus` :1902-1930 needs `streakLevel` 2/3 + coords | Card N.8: from 2nd consecutive win +1 tile, from 3rd +2; ends at first loss | BROKEN | P1; no streak tracking at all (admin attests). Tests: named-cards:369-395 |

Counts: READY 0, CAVEAT 18, BROKEN 18, HIDE 7, UNVERIFIED 0 (total 43). HIDE ids: sarja3-k6, sarja4-k2, sarja6-k2, named-n1, named-n2, named-n5, named-n6. Reasons no card is READY: B0 blocks every digital cast; and every card that needs the admin has P1/D1/E0.

Handler code with no card in the 43-set (dead): `multiplier`, `streak_bonus`, `permanent_buff`, `challenge`, `bonus_points` (spell-engine.js:612-626, :743). `team-controls.js:2672` `_hasCompleteContractException` looks for spellId `complete-contract`, which was removed from spells.json (commit 068c36a), so that exception can never fire.

## 2. The "ultimate" rule

- Rulebook: **no such rule.** `grep -i ultimate` in rulebook.html, KAMPANJAOPAS.md, LORE.md, README.md, all full/ and shared/ code and data/spells.json: zero hits.
- `repo:docs/SPELLS.md:58-59`: "No card in the deck uses 'ultimate'/one-time/game-ending language (checked for 'lopullinen', 'viimeinen', 'kertaalleen', 'ultimate'...) — if you had a specific 'ultimate rule' in mind, it isn't in this deck as transcribed."
- Only occurrences: `docs/guides/SPELL_REFERENCE.md:314` ("Ultimate counter spell, one-time use", flavor for Rift of Deep Knowledge) and `:398` ("Rift of Knowledge - Ultimate control", power ranking). Not a rule.
- Code: nothing implements an ultimate. Closest mechanics: rarity tag `rare` (no behaviour), `counter` cards with `usesRemaining` (never consumed), Catalyst Key flagged "Highest-power card" in SPELLS.md.
- Status: **UNVERIFIED that an "ultimate" rule is intended**; as a rule: does not exist (HIDE/nothing to ship). Needs the owner to say what it is.

## 3. Spell-system features

Status codes as above. "Phone" = team.html + `full/scripts/team-controls.js`.

| Feature | Implementation (file:line) | Rulebook / docs | Status | Evidence |
|---|---|---|---|---|
| Card data and upload | `data/spells.json` (43) -> `tools/upload-spells.html:105-155` writes `spellCards/{id}` with `.set()` | SETUP_GUIDE.md:168-173 says "all 15 spells" | CAVEAT | Upload never deletes: the 9 draft cards removed in 068c36a (sabotage, double-glow, domination-triple, complete-contract, mountain-purification, calculated-aggression, double-bid, victory-strike, knowledge-deep) stay in Firestore and get dealt (art-less) until the admin uses the page's "delete ALL" (`:162-176`) then re-uploads. Live collection state UNVERIFIED (not read, cost) |
| Card editor | `tools/spell-generator.html:1935-1960` `set(...,{merge:true})` straight into `spellCards` | none | HIDE | Authoring tool; edits Firestore only (spells.json drifts); tournaments cache defs (below). Not for event day |
| Cached definitions | `initializeSpellPiles` copies defs into `gameState.spellDefinitions` only if empty (:196-201); `loadSpellDefinitions` overwrites (:114-131) | none | CAVEAT | Re-uploading cards after piles exist does not change a running tournament unless god.html "Load Spell Definitions" is pressed |
| Distribution to teams | god.html Spells tab (role god): "Initialize Draw Piles" (`god.html:289`, `spell-engine.js:168-215`) gives each team a shuffled copy of ALL defs and a hand of 3; also manual add (:298-335), random N each (:418-460), remove/clear (:337-415) | Rulebook §8: own pile with all spells, hand of 3 | CAVEAT | Works; no confirmation and overwrites all hands/piles on every click (:168-210); log `spell_piles_initialized` not undoable. Not available on admin.html. Untested: no test calls `initializeSpellPiles`. Rulebook says 15 cards per pile, code deals every definition (43, or more with stale docs) |
| Draw on room hex | `admin.js:2243-2251` and `god-app.js:270-283` call `drawSpell(teamId)` when a tile lands on a room hex; recycle used pile when empty `spell-engine.js:224-262` | Rulebook: +1 card per room hex, used pile reshuffled | CAVEAT | Works; draw (`spell_drawn_from_pile`) is not in `UNDOABLE_TYPES` (undo-manager.js:8-16), so undoing a placement keeps the card. Recycle path not directly tested (drawSpell tested in sarja1/sarja6 with ample piles) |
| Spell windows in phase flow | Phases `spell_window_1..4` (phase-manager.js:42-49), loop-backs :155-158, requirements :1546-1563 (blocks advance while `spellPhase.isActive` and not all teams done), admin skip/end buttons `spell-engine.js:2859-2890` | Rulebook §6 four windows | READY | Test: phase-manager-spell-autostart (3), phase-manager-spell-log-finalize (7); e2e walks through windows with spells off |
| Spell auto-start | `phase-manager.js:624-632` calls `_onSpellPhaseEntered` only if `gs.spellsActive === true`; wired in admin-improved-adapter.js:286 and god-app.js:204; `beginSpellPhase` :468-505 builds reverse-standings order, auto-completes when nobody holds cards | Rulebook "last place acts first", "empty window skipped" | READY | phase-manager-spell-autostart (3). Turn-order sort itself has no direct test (UNVERIFIED by test; code is a plain ascending-points sort :483-486, ties keep team array order) |
| Turn handling / one spell per turn | Phone cast adds team to `spellPhase.teamsCompleted` (team-controls.js:958-961); admin `checkTurnAdvancement` :577-590 | Rulebook: max one spell per turn | CAVEAT | Enforced client-side only (Firestore rules allow any signed-in player to write these fields, firestore.rules:121-130). No test |
| Casting from the phone | `selectSpellToCast` team-controls.js:903-921 -> confirmation :1171-1195 -> target pickers :1215-1340 -> `castSpellViaFirestore` :925-973 (Firestore `update` of hand, usedPile, teamsCompleted, spellHistory, activeEffects; all allowed by rules) | none for UI | **BROKEN** | B0/H1 (tap swallowed). Pass button and pre-skip checkbox do work (:977-1021). No tests |
| Hold-to-reveal | `attachHoldToReveal` team-controls.js:604-630, card back shown by default :685-700, :876 | none | CAVEAT | Reveal works; it is exactly what breaks tapping. No on-screen hint it exists |
| Casting timing checks | none: card `timing` (pre-game, post-game, reactive, after-placement) is never checked; `requiresTarget` types :1133-1137 | Rulebook "Cast:" lines | CAVEAT | Any card can be cast in any window on own turn; reactive cards (counters, Instinctive Dodge, Elf Protection "after a loss") cannot be played reactively |
| Admin casting on behalf of a team | No digital cast-for-team. Options: Spell Log bar (names, `gameState.spellWindowLog`, admin-improved-adapter.js:1878-1932, 2307-2331), "Log spell cast" modal (`spell_cast` action, :3041-3070, admin.html:124), god.html manual "Add spell to hand" | none | CAVEAT | If a phone dies the admin cannot cast from the team's digital hand; manual log records name only and applies no effect (stated in modal text admin.html:914) |
| Admin Process of a cast | `processPendingSpellCast` spell-engine.js:2117-2137; buttons `renderSpellHistory` :2764-2812; admin.html modal `spell-process-ui.js:29-120` | SPELLS.md follow-up 1 | **BROKEN** (for 25 effect types) | H2/P1/D1. Only extra_placement has a form. Failure is shown only as a toast: history shows "Failed:" only when `processed` is true (:2805-2808) but a failed attempt sets `processed:false` (:2125-2127) |
| Spell history / log | `spellHistory[]` from phone (team-controls.js:940-948); `spell_used_manual` finalised at window exit (phase-manager.js:706-731); action logger/summary counts both | none | CAVEAT | Finalize and counts tested (phase-manager-spell-log-finalize 7, action-logger-spell-used-manual 2, summary-generator-spell-counts 4). The history and active-effects panels are rendered only at init and after Process/Remove (admin-improved-adapter.js:274-275; spell-engine.js:2131,2426; no call in `updateDisplay`, admin.js:766-818 or god-app.js:1015-1035), so a fresh phone cast does not appear until reload or another action. UNVERIFIED in browser |
| Phone-cast does not hit action log | `castSpellViaFirestore` writes no actionLog entry | none | CAVEAT | Casts show in Spell History but not in Undo/Activity log; cannot be undone (see Undo row) |
| Active effects and expiry | `_createActiveEffect` :2143-2165, `_calculateExpiry` :2331-2360, `expireConditions` :2363-2405 called at `scoring_vp` (phase-manager.js:619-622; wired admin-improved-adapter.js:303, god-app.js:205) | none | CAVEAT | Tested for charged_removal (never expires), heart_lock (2 rounds), temporary_capture (tile removal on expiry). "Turns" on cards are treated as rounds (`duration` -> rounds :2352-2354): "2 turns" cast in round 3 stays through round 5. Effects with expiry `null` (counters, permanent_buff, streak_bonus, charged_removal) persist until removed |
| Remove an active effect | `removeActiveEffect` :2413-2430; button rendered by `renderActiveEffectsAdmin` :2846 | none | **BROKEN** on admin.html | `window.removeActiveEffect` is defined only in god-app.js:1613; admin.html's Remove button throws ReferenceError (grep: no other definition). Works on god.html |
| Effects on scoring / hex placement | Tile mutations done by handlers via `_placeTilesAt` :904, destroy paths; shield :696; undo types `spell_board_effect`, `spell_tiles_placed`, etc. (undo-manager.js:8-16, :221-250) | none | CAVEAT | Board/point mutations are undoable and tested (undo-manager-spell-board-effect 6, undo-manager-spell-placement-effects 10). No spell influences normal placement validation or heart income: `isHexLocked`, `isHeartLocked`, `hasForcedRemovalObligation`, `_hasEvasion` unused (E0), so lockout/lock/dodge/forced-removal cards are reminders |
| Undo of a cast | Process mutations: via "Undo Last Action" for the 10 spell action types; the cast itself (hand/usedPile/history/effect) has no undo; god.html can re-add the card by hand | none | CAVEAT | A mis-tapped cast (after H1 is fixed) permanently consumes the card; Process marks `processed:true` and undoing the board effect leaves the history entry and active effect in place |
| Spell window on the TV | `display-manager.js:43-53` takeover slide `_renderSpellWindowSlide` :1485-1520; banner :1202-1211; casts collected :332-358; active effects banner :1285-1316 | none | CAVEAT | Tested (display-manager-spell-window, 19). Shows all teams in array order with spell names as casts happen; never shows whose turn it is even in digital mode (tests assert "no turn order", written for physical play); a team that passes stays "waiting". Effects with null expiry stay on the banner |
| Enable/disable per tournament | Spells badge + modal admin.html:206-208, :878-899 -> `saveSpellsActive` admin-improved-adapter.js:2955-2970; god.html edit-tournament checkbox god-app.js:825; phone gating team-controls.js:355,663,779 | admin.html modal text | CAVEAT | Default Off: `setup.html` never writes `spellsActive` (grep) and step 4 is a read-only list (:785-800, 1303-1350); `spellCards: ids` is saved at :1501 but nothing reads it. Off = phones hide the hand and show a full-screen overlay (see section 4); On with no piles = empty hands and instantly skipped windows |
| Physical-card mode | Spell Log bar auto-opens once per window when Off (admin-improved-adapter.js:1831-1834); entries flushed at window end | none | READY | Tests: phase-manager-spell-log-finalize, action-logger-spell-used-manual, summary-generator-spell-counts, display-manager-spell-window |
| Rulebook accuracy | rulebook.html §8 (1779-2300) | n/a | **BROKEN** | H3. Texts of Get Away, Elf Protection, Betting, All According, Rift in rulebook still match JSON; Calculated Aggression text differs from code (table row sarja1-k2) |

## 4. First-time-user confusion

Phone (team.html / team-controls.js)
- No hint anywhere that cards are face-down and must be held to peek; only the card back shows (team-controls.js:685-700 sidebar, :876-881 overlay). grep for "hold"/"press" in team.html and team-controls.js UI strings: none.
- Tapping a card does nothing (H1) and gives no feedback (:603-617, :903-905).
- Full-screen overlay `#spellPhaseOverlay` (position fixed, z-index 1000, css/team-modern.css:1367-1376) appears for the whole of every spell window even when Spells is Off, with the line "Spell phase — resolved by the tournament admin." (team-controls.js:779-784) and no close button (team.html:53-73). Not seen live (UNVERIFIED), but code gives no way to dismiss it.
- After casting, only a toast "Cast <Finnish name>!" (:969). For the 25 Process-gated types no active effect is created until the admin processes, so the card vanishes from the hand and nothing says "waiting for admin" (:1030-1033 only builds effects for informational types).
- Target picker asks "Select Target Team" for cards that mean "pick a card" (opponent-card: All According, Substitution, Destroy the Plans) (:1226-1229, :1238-1272). No explanation.
- Language mix: sidebar card uses English name first (:687), cast overlay card and confirmation dialog use the Finnish name (:860, :1173) with English description (:1174), history/TV use Finnish `def.name` (:944); confirmation shows raw tokens like "pre-game • common" (:1177); modals "Select Target Team"/"What is banned?" English; step-4 setup page Finnish (below).
- Ban/Silence victim never sees it on their own phone: pickers store `targetTeamId` (:1330, :1297) but `renderActiveConditions` reads `eff.target?.teamId` (:1098, :1108), so the "red = on us" branch is dead; only the caster sees the effect. TV does show it.
- The "We will skip spells this time" checkbox appears only while another team is choosing (:1009-1021, :838), easy to miss; label gives no scope (applies to this window only).
- Cancel buttons in the target modals remove the DOM without resolving the promise (:1238-1272, `onclick="this.closest('div[style]').parentElement.remove()"`): harmless but the flow just stops silently.

Admin (admin.html / god.html)
- Badge label "Spells" + value "Off" (admin.html:206-208): no indication that Off is the default for every tournament, that piles must first be initialised on god.html (role god), and that flipping On without piles yields empty hands (team-controls.js:679) and auto-skipped windows (spell-engine.js:471-484).
- god.html tooltips stale: "Load all 15 spell cards" (god.html:282); "Initialize Draw Piles" has no confirm and wipes hands (god.html:289).
- admin.html has no Spells tab, so setup (initialise, distribute) must go to god.html; admin.html's Process modal tells the user "Use god.html's spell UI as the emergency override" (spell-process-ui.js:62-66).
- Three overlapping logging tools with similar names: "Spell Log" bar, "Log spell cast" (⋯ More), "Spell history" (admin.html:124-126, :158-168); only the history one shows digital casts; none of the logging ones applies an effect.
- Process buttons show jargon labels ("Process (start charge counter)", "Process (roll d6)") (spell-engine.js:35-61); failures are toast-only (:2125-2131).
- Active effects "Remove" is a dead button on admin.html (spell-engine.js:2846).
- Setup step 4 is Finnish ("Loitsukortit", "Tarkista turnauksen saatavilla olevat loitsukortit", fallback "Nimetön Loitsu", "Ei kuvausta saatavilla"; setup.html:785-795, 1345-1347) inside an English admin flow, and it neither enables nor disables spells.
- Spell Log chip button uses an emoji label "📜 Spell Log" (admin-improved-adapter.js:1855).

TV (view.html / display-manager.js)
- Banner "SPELL WINDOW" and title "Spells Window" never say whose turn it is (display-manager.js:1202-1211, :1485-1520); in digital mode players will look for the order and it is only on phones.
- Teams are listed in array order, not turn order; a team that passed shows "waiting" forever (note empty unless a cast exists; :1490-1505).
- Spell names appear in Finnish (`spellName` from def.name) and nothing shows the target or outcome.
- The active-effects banner (:1285-1316) shows every non-expired effect, including internal ones ("X rolled 4 on ...") and counters with no expiry that never leave.
- Casts are matched to the window by comparing the phone's ISO timestamp to the admin's `currentPhase.startedAt` (:338-341): a phone clock behind the admin PC would hide casts. UNVERIFIED.

## 5. Notes on tests / docs reliability

- Engine tests use `executeSpellEffect(id, team, hand-built targetData)`, i.e. they validate the handler, not the phone-to-Process path; four of the BROKEN rows (sarja1-k5, all-according-plan, betting-depths, force_redraw) pass their tests precisely because the test supplies what the phone does not.
- `repo:docs/SPELLS.md` claims "All 43 unique physical cards are now implemented and tested. 488/488 tests pass" and later in the same file admits no admin input UI exists; the first statement is true for the engine only.
- `dev/tests/E2E_HARNESS.md` has no spell-casting scenario (only mentions the spell overlay as a DOM element and the removed "Täytä sopimus" card).

Tests found for this surface: BoardGame/dev/tests/spell-engine-sarja1.test.js, spell-engine-sarja2.test.js, spell-engine-sarja3.test.js, spell-engine-sarja4.test.js, spell-engine-sarja5.test.js, spell-engine-sarja6.test.js, spell-engine-named-cards.test.js, spell-engine-rematch.test.js, spell-engine-charged-removal-expiry.test.js, spell-engine-valid-hexes.test.js, spell-process-fields.test.js, phase-manager-spell-autostart.test.js, phase-manager-spell-log-finalize.test.js, display-manager-spell-window.test.js, action-logger-spell-used-manual.test.js, undo-manager-spell-board-effect.test.js, undo-manager-spell-placement-effects.test.js, summary-generator-spell-counts.test.js (all 18 run green); e2e-full-flow.js (spells only screenshotted/passed through, nothing asserted); E2E_HARNESS.md read. Ad hoc repro of H1 (not in repo): C:\Users\Lassi\AppData\Local\Temp\claude\s\785410821135\scratchpad\holdtest\run.js

---
