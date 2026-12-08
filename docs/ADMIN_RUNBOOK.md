# Admin runbook - LAN tournament Thu 10.12.2026

For: the one admin, who also plays. Event starts 12:00 at https://boardgame.niitlahti.fi

Read this once on Wednesday, print it, keep it next to the laptop on Thursday. The dated to-do lists are in `docs/EVENT_CHECKLIST.md`. Known problems are in `docs/KNOWN_ISSUES.md` (ids like KI-02).

Where a button or label could not be checked in the source, the text says "(verify on Tue rehearsal)". Do that check during the rehearsal and fix this page by hand.

## The rules you enforce (short)

- A turn: 2 cycle matches, tile actions, spell window 1, match 2 tile actions, spell window 2, heart challenges (max 2 per turn), end.
- A full-team win gives +1 VP and one board action. The action is one of: place a tile next to your own tiles (or on a free start hex), remove a tile, or capture a free adjacent heart.
- Heart income per match: side heart +1, mountain +2.
- A challenge match gives no VP and no income. It only moves a heart.
- Spells are physical cards. The app only keeps a log of the names you type in.
- The LAN ends by time. Most points wins. The app must not end it early, so Win At is 200.

## 1. Day-of overview

### Accounts

- Your admin login must be a god account. Set Phase, the Discord panel, backups and the TV display override exist only for god.
- Keep a spare admin login (second god account) written down in case the first one is locked out.

### Links to open

Replace `TOURNAMENT_ID` with the id you create in the setup wizard. Write the real id on the printout.

```
https://boardgame.niitlahti.fi/full/admin.html?tournamentId=TOURNAMENT_ID
https://boardgame.niitlahti.fi/full/god.html
https://boardgame.niitlahti.fi/full/view.html?tournamentId=TOURNAMENT_ID
https://boardgame.niitlahti.fi/full/team.html
https://boardgame.niitlahti.fi/full/home.html
```

| Screen | Device | What it is for |
|---|---|---|
| admin.html | Admin laptop, main tab | The whole turn: guided flow, match slots, board clicks, undo, spell log. You live here. |
| god.html | Admin laptop, second tab | Linking accounts to team slots, replacing a player, Discord setup and "Move now", TV display override. Not used during normal turns. |
| view.html | TV browser, full screen (F11) | What the room sees. Always open it with the full link including `?tournamentId=` (KI-04, KI-05). Do not touch it during the event. |
| team.html | Your phone (logged in as your player account) | Your own team: ready check and result vote. Players use their own phones. |
| home.html | Rarely | God section: referral codes and the shared invite link. |

Keep only one admin.html tab open. Do not open the same tournament in several admin tabs.

Ignore these, they are unfinished: Seasons (denied in production, KI-14), home.html "View Logs" and "Confirm Results" (dead buttons), "Dev Tools & Sitemap", Activity Log tab, "Match scheduler" in the queue menu, the tools/ pages (they can wipe the spell cards).

### What the two screens call the phases

The big phase name and the timeline use these names. The timeline uses the short names.

| Short name (timeline) | Long name | What happens |
|---|---|---|
| Setup | Pre-Game Setup | Before "Begin Tournament". |
| VP Scoring | Scoring: Victory Points | Review only. VPs were already given when results were confirmed. |
| Hex Scoring | Scoring: Hex | Heart income is paid. Button "Award Points". |
| Hex 1 | Hex Placement - Game 1 | Winners of match 1 place their tile. |
| Spells 1/4 | Spell Window 1 | Physical cards cast at the table. |
| Hex 2 | Hex Placement - Game 2 | Winners of match 2 place their tile. |
| Challenges | Challenges Issued | Teams may challenge a heart. Optional. |
| Spells 2/4 | Spell Window 2 | Only appears when a challenge is queued. |
| Challenge Game | Challenge Game | The challenge matches. |
| Spells 3/4 | Spell Window 3 | Only when challenges were played. |
| Board Check | Board Resolved | Check that the board matches the table. |
| Spells 4/4 | Spell Window 4 | Reactions after the board check. |
| Matches | Matches In Progress | The two match slots. |
| Round End | Round Advance | Automatic. Starts the next round. |
| Break | Break | Pause. |
| Finished | Tournament End | Winner slide on the TV. |

Important: the order inside one round is VP Scoring, Hex Scoring, Hex 1, Spells 1/4, Hex 2, Challenges, Board Check, Spells 4/4, Matches, Round End. The hex placements in a round belong to the matches of the round before. In a normal round with no challenge you will see only "Spells 1/4" and "Spells 4/4" (KI-10). That matches the two spell windows of the rules.

## 2. Before the players arrive

### 2.1 Create the tournament (setup wizard)

Open https://boardgame.niitlahti.fi/full/setup.html. The wizard is partly in Finnish. The five steps are Pelit, Tiimit, Huoneet, Loitsut, Käynnistä.

1. Pelit (games). Click the game cards in the order you want them played. The order you click is the rotation order, but the screen does not say so. Pick: Age of Empires IV, Call of Duty, Counter-Strike 2, StarCraft II, Predecessor, in the order Juha wants. AoE4 and SC2 are already 3v3+2v2 in the catalog, the others 5v5. Press "Seuraava".
2. Tiimit (teams). Press "Lisää Tiimi" until there are 5 teams. Give each team a name and 2 player names. Teams must have exactly 2 players or Auto-generate refuses. You may link accounts here with the "Link an existing user" picker, or later in god.html (section 2.2). Press "Seuraava".
3. Huoneet (rooms). Board "Versio 2 - 169 hexaa" is the default, leave it. Press "Lataa Oletushuoneet". If the badge "N huonetta merkitty" shows 0 or the layout looks wrong, press "Lataa Paikallinen Oletus" instead. Do not press "Tallenna Oletukseksi" (it overwrites the shared default for everyone). Recommended: 10-15 rooms. Press "Seuraava".
4. Loitsut (spells). This is a read-only list of cards. Look at it, nothing to choose. Spells stay physical. Press "Seuraava".
5. Käynnistä. Fill in:
   - Turnaus ID: a NEW id that was never used, for example `lan-2026-12-10`. Never reuse an id. The wizard overwrites an existing tournament without warning (KI-15).
   - Voittoehto (Pisteet): type **200**. This is the Win At value. If it stays at 50, the TV jumps to the winner celebration when any team reaches 50 (KI-16). The field maximum is 200.
   - The "Ottelua 0" box is always 0. Ignore it.
6. Press "Luo Turnaus". The browser goes to admin.html. Copy the address from the address bar into your notes. That is your `TOURNAMENT_ID` link.

If you made a mistake in Win At later: admin.html top strip, badge "Win At", change it there.

### 2.2 Link the 10 accounts to the 10 slots (god.html, Teams tab)

Players must have registered first (section 3). Players who have not registered cannot be linked.

1. Open god.html, tab "Tournaments", load your tournament (the one you just created).
2. Open tab "Teams". Left side "Available Users", right side "Team Rosters".
3. Press "Refresh Users List". Type a name or e-mail in the search box if the list is long.
4. Click a user on the left, then click "Use NAME here" on a slot on the right. Repeat for all 10 slots, including your own account in your own slot.
5. Check the "Full Roster" panel below. All 10 slots show a real account, none show a placeholder.

Notes:
- The same account cannot be linked twice in one tournament ("User is already assigned in this tournament").
- god.html can be slow on first load (KI-11). Wait up to a minute before assuming it is broken.

### 2.3 Discord channel mapping (god.html, Discord tab)

The Discord settings belong to the tournament, so do this again for the new tournament. Cloud functions and the bot are already deployed. Do not redeploy.

1. Tab "Discord". Fill "Guild (server) ID" and "Waiting Room".
2. Fill the voice channels: "Match 1 - side A/B", "Match 2 - side A/B", and "Challenge 1 - side A/B" to "Challenge 4 - side A/B". Fill all four challenge pairs even if you expect few challenges (FEATURES finding 13).
3. Optional: "Status channel" (a text channel, not a voice channel) so the bot reports each move.
4. Press "Save setup", then "Refresh channels".
5. Under "Player Links" press "Refresh members". The panel suggests which Discord member is which player. Press "Confirm all suggestions" and fix wrong ones one by one with "Save".
6. At the top the kill switch says "Automatic moves are DISABLED" after a fresh setup. Press "Enable" and confirm. It stays disabled until you do this.

### 2.4 Initialize the flow (admin.html)

1. Open admin.html with the tournament link.
2. The flow panel says "Not initialized". Press "Initialize Flow". Do this once. It is mandatory.
3. The phase becomes Pre-Game Setup (Setup). Do NOT press "Begin Tournament" until the players are in the room and ready.
4. "Begin Tournament" stays grey until the setup requirements are met (every team has players, rooms marked). The list of requirements is shown under the guidance text.

### 2.5 Open the TV

On the TV browser open the full view.html link with the id. Press F11. The score strip should show 5 teams with 0 points. Check that the phase title on the TV matches the phase on your screen.

Click once anywhere on the page after it has loaded. Browsers only allow sound on a page that has been touched, and the cinematic starts by itself: without that click it plays muted, with a small "Muted by the browser: click or press any key for sound" line bottom right, and the first click or key press on the TV turns the sound on. To make this go away for good on the TV machine, start Chrome from a shortcut with the flag `--autoplay-policy=no-user-gesture-required`. `?volume=0-100` on the TV link sets the cinematic's volume (full by default).

Leave that page open for a few minutes: it downloads the cinematic video into the TV browser's own cache in the background (a small line "Cinematic: downloading to this screen..." shows bottom right while it runs and disappears when done). From then on the cinematic starts from the cache, whatever the venue connection does. The cache belongs to that browser on that machine: if you swap the TV laptop or clear the browser, open view.html again a few minutes before the start. A new video uploaded to the server replaces the cached one on the next open.

## 3. Registration

### 3.1 Create the shared invite link

1. home.html (you must be god). In the God section, card "Referral Codes", press "Shared Link".
2. Label: for example `LAN 10.12`.
3. Max sign-ups: **12** (10 players plus 2 spare). The form default is 20, change it.
4. Valid for (days): **7**.
5. Press "Create Link". The link is copied automatically. If the copy fails, a box shows the link, copy it by hand.
6. "View All" lists all codes with their use counts. A code can be closed early there (it asks to confirm).

Do not use "Generate Code" for the group. It copies only a bare code, not the link.

### 3.2 The URL for the QR code

The link has this shape. CODE is the code that the app created.

```
https://boardgame.niitlahti.fi/login.html?referralCode=CODE
```

Make the QR from exactly this address. When a player scans it, the login page opens on the register tab with the code already filled in (verify on Tue rehearsal with a real phone).

### 3.3 What the player sees

The register form asks: first name, last name, e-mail, confirm e-mail, password, confirm password, and the referral code (already filled). After "Register" the page says "Registration successful! Redirecting..." and goes to the front page. The new player has no team yet. You link them in god.html (section 2.2). Players who register after you have linked everyone are not in any team until you link them.

Hand players the direct team.html link as well (QR). On a phone the "Go to my team" button on home.html also opens it.

On team.html the player gets a popup that stays until dismissed whenever it is their turn: a spell turn, a lobby to join, a live match, a challenge, a recorded result. The tab title starts with "YOUR TURN" meanwhile. "Turn on alerts for your turn" lets the phone show a silent browser notification when the tab is hidden; it is optional and nothing makes a sound. Challenges are explained on the page itself and the challenger picks the game. "Log out" is in the phone menu and asks for confirmation, so a stray tap does not sign anyone out.

### 3.4 Error messages and what to do

| Message the player sees | Meaning | What you do |
|---|---|---|
| Please fill in all fields | A field is empty. | Player fills the field. |
| Email addresses do not match | The two e-mail fields differ. | Retype. |
| Password must be at least 6 characters | Too short. | Use 6 or more characters. |
| Password is too weak. Use at least 6 characters. | Same, from the server. | Use a longer password. |
| Passwords do not match | The two password fields differ. | Retype. |
| Invalid referral code | The code is wrong or was typed by hand with a mistake. | Scan the QR again, or copy the code from "View All". |
| This invite link has expired | Older than 7 days, or you closed it. | Create a new shared link, make a new QR. |
| This invite link is full | 12 sign-ups used. | Check "View All" for the count. If a real player is locked out, create a new link with a few uses. Do not edit data by hand. |
| An account with this email already exists. | The e-mail was registered before. | The player logs in instead (tab "Login"). If the password is lost, use "Forgot password?" on the login page. |
| Registration failed. Please try again. | Something else (network). | Reload the page and try once more. If it repeats, create the account for them in god.html, tab "Users", "Create User". |

If a player says "I registered but cannot see my team": you have not linked them yet, or they are logged in with a different e-mail. Check the "Available Users" list in god.html.

## 4. Running a turn with the guided flow

You use one big button in the command bar (the primary button). Its text changes per phase. The line of text next to it tells you what to do. Small pills under the text show what blocks you (orange pills for hex placements owed, "Vote: ..." for a match where players voted).

Some buttons open a confirm window ("Begin Tournament?", "Skip Challenges?", "End Round N?", "Force Ready"). Read it and press the confirm button. The confirm windows have no Esc and no click-outside. Use "Cancel" or the x.

If the laptop lost Wi-Fi, a click is refused with "You are offline: nothing was changed". Nothing moved, on the server or on your screen. Wait for "Firebase: connected" and click once more (section 8). The page checks the server itself every 20 s, so the red "Connection lost" banner means a real outage, not a browser guess.

If another device saved the tournament between your click and your save (god.html on another laptop, a second admin tab), the click is refused with a yellow toast: "Another admin changed the tournament a moment ago. Your last change was NOT saved; this page now shows the latest state." Nothing of yours was written. Read the phase the page shows now, then click once more if it is still needed. While a result save is in flight its confirm button is locked; if the save fails or takes over 10 s the page rolls back to what the server holds.

### Round 1 start

- Setup: press "Begin Tournament" and confirm "Begin". Round 1 starts.
- VP Scoring and Hex Scoring in round 1 are empty ("First round"). Press "Continue" through them.

### VP Scoring

Review only. Button "Continue". Fix a wrong score with "Correct points" (section 5), not here.

### Hex Scoring

The text shows the heart income of this round. Button "Award Points". A preview opens. Check it, confirm. Points are paid once per round. If no heart is held, the button is "Continue".

### Hex 1 and Hex 2 (tile actions)

The text names the teams that owe a tile. The primary button says "Waiting for placements..." and is grey. This is the gate. It opens only when every owed tile is placed.

1. Click the hex on the board where the team wants its tile.
2. A picker "Assign Hex" opens. Click the team.
3. If the team owes a tile, a question appears: "Earned Placement, or Spell Claim?". Press "This Is Their Earned Placement - Assign" for a normal win tile. Press "Spell / Admin Claim - Assign, Keep Credit" only when a spell or a ruling put the tile there and the team still owes its win tile.
4. If another team owes a tile, "Wrong Team?" appears. Check who you clicked. Press "Assign Anyway" only if intended.
5. The pill disappears. When all are placed the button becomes "Continue".

For "remove a tile" and "capture a heart": click the hex on the board. The picker lets you assign a team or clear the hex (verify on Tue rehearsal how a heart capture is best done).

If a team cannot or will not place (absent, declined): press the small x on its orange pill and confirm "Waive". This cannot be undone by the flow. The tile can still be placed by hand later.

The Rooms: placing a tile on a room hex draws a spell card for the team in the app. You hand out physical cards, so ignore the app message "Team drew spell".

### Spell windows (physical cards)

1. When a window opens, the "Spell Log" bar opens by itself. It has two rows: who cast it (one chip per team), then the fields, each with a caption.
2. For each cast: click the team chip, type the card name as printed on the card in "Spell - type the name on the card", then press "+ Log spell" (Enter in the name box works too). The other fields are optional:
   - "Target team" when the card hits another team.
   - "Pick hex on board" when the card touches a hex: click the hex on the board (it gets a gold ring), then answer "Yes, this hex" or "Pick again". Nobody types hex coordinates, ever.
   - "Points" with "to the caster" or "to the target" when the card moves points. The points are applied at once and written to the ledger with the spell as the reason.
3. Each logged spell goes to the action log at once (the TV shows it during the window). A wrong entry: press the x on its row; that reverses its points too.
4. When the table is done, press "Continue". The bar closes by itself.
5. If the bar is closed, the "Spell Log" button next to the primary button opens it. "Log spell cast" in the "More" menu is another way.
6. The app does not stop a third spell for a team (KI-09). You count the physical cards. The physical cards are the truth.

Never press "Spells" badge to On. Never use "Start spells" (it is for digital spells). The Spells badge stays Off.

### Challenges

Rule: at most 2 challenges per turn. The app allows more (up to 4 slots), so you stop it.

1. Phase "Challenges". If nobody challenges: press "Continue - No Challenges" and confirm "Skip - No Challenges". The flow jumps to Board Check.
2. If a team challenges: press the "Challenge" button (swords icon) on the phase screen, or the "⚔ Challenge" button in the queue panel (both open the same dialog). Step 1: pick the players of the two sides. Step 2: pick the team(s) and the heart hex ("Pick on Board"). Create it. The labels "Dispute 1" and "Side A/B" are confusing, they are just teams (FEATURES).
3. Press "Continue". Phase "Challenge Game" shows up to 4 challenge cards. Each has its own button: Open Lobby, Force Ready, Start, Confirm Game Result.
4. When all challenge cards are done press "Continue". Spells 3/4 follows, then Board Check.
5. After the result of a challenge, check the scoreboard. A challenge gives no VP and no income. If the team got a point, press "Correct points" -1 (verify on Tue rehearsal). Move the heart on the board by hand if the app did not.

### Board Check

Look at the real board and the TV together. Fix differences with board clicks. Press "Board Verified".

### Spells 4/4

Same as any spell window. Press "Continue".

### Matches (the two slots)

Two cards appear: Match 1 and Match 2. Each card goes through the same steps:

1. Setup: no match yet. Press "Auto-Generate" on the card. It builds a balanced match for 5 teams of 2. Or press "+ Match" to build one by hand (section 5).
2. "Open Lobby": players see the match on team.html, Discord moves them (section 7). The card then waits for everyone to be ready. It moves on by itself when all are ready. By default "ready" means the Discord move has happened; players press nothing. If you want players to also confirm the game lobby on their phones, press the "Lobby check" badge in the top strip and turn it on (you can turn it on or off at any time, even mid-round; the badge sits next to "Win At" and "Spells", and god.html's edit-tournament window has the same switch). If someone cannot get ready, press "Force Ready" and confirm.
3. "Start": starts the match. For AoE4 and SC2 the card offers "Start both" (3v3 plus 2v2 together).
4. The match is live. When the game ends, press "Confirm Game Result" on the live card. Press "A Wins" or "B Wins" (the sides are named A, B, ...). Or press the quick buttons "A Wins" / "B Wins" on the live card itself. Players may vote on their phones first. A "Vote: ..." pill shows. Your click is the final answer.
5. After the result the card says "All results confirmed". Press "Mark Match N Done". If not everyone played, a window "Not Everyone Has Played" asks you; press "Mark Done Anyway" only if intended.
6. Both cards done: the primary button becomes "End Round". Press it and confirm. There is no way back. It is the end of the round.

Notes:
- With 5v5 games all 10 players are in one match, so Match 2 waits until Match 1 is done ("same players are in it"). With AoE4 and SC2 the pair of matches fills the round. How the second card behaves for a pair (verify on Tue rehearsal).
- On a tablet or small laptop the slot card may be below the fold. Scroll.
- The bottom bar on small screens presses only Match 1's button. Press Match 2's button on its own card.
- The small grey "Stuck? Force advance..." link at the bottom of a card skips the requirements of that card. Use it only when a card is stuck. It asks for confirmation.
- "Next match here" in a card header marks the slot that receives the next auto-generated or hand-built match. The tick shows which slot is current.

### Round End

Automatic. A backup is saved at each round start. The next round starts at VP Scoring.

### Breaks

Press "Break" in the command bar to pause. The primary button becomes "End Break". The break returns to the phase where you left. The queue also has break entries (food, cigarette) that are a different thing.

## 5. Corrections

### 5.1 A wrong match result

Right after "Confirm Game Result" a toast stays for 8 seconds: "Result confirmed: Match #N: <players> win. +1 to <team>." with two buttons. "Undo" takes back exactly that result (not whatever is newest). "Place hex" jumps to the board for the tile the winner is owed. The fastest correction is "Undo" in that toast.

After the toast is gone:

1. Press "Undo" in the command bar.
2. A window shows which action it will undo. Read it. It looks back up to 15 actions and takes the newest one that can be undone. It can skip newer actions that cannot be undone.
3. If it is the result, confirm. Points, games won and the pending tile credit go back. The match is live again.
4. Confirm the correct result.

What Undo cannot undo: phase changes, breaks, queue clear, waived tiles. To go back in a phase use Set Phase.

Undo only the newest action. Never try to take back an older result while newer results exist: the undo restores a snapshot and wipes every newer result (KI-19). For anything older, use "Correct points" and fix the board by hand.

### 5.2 Wrong points

1. In the team list on the left click the team row.
2. Open "Correct points...".
3. Use - and + (each change is logged and can be undone), or type a number in the box.
4. Prefer - and +. The typed number overwrites the whole tournament document and can clash with another device.

Every change to a team's points (match, income, spell, correction, undo) is one `points_changed` line in the action log with before, after and the reason, so a dispute at the table can be settled from the log (god.html, Logs). The replay page uses the same lines.

### 5.3 The flow skipped or landed in the wrong phase

Use "More", then "Set Phase" (god only). Choose the phase, the round number, and the state of Match 1 and Match 2 (slots). Confirm.

- Use it when the flow went past a spell window, or after a mistake that Undo cannot reach.
- It does not undo points or tiles. Fix those separately.
- Check the TV shows the same phase afterwards.
- "More", "Force Advance" skips the requirements of the current phase. Use it only when the primary button cannot be pressed for a reason you have checked.

### 5.4 Games and matches changed at the last minute

Juha may change games or order. Do this:

- Add a game: the queue "..." menu, "Games...", "From Catalog". The new game goes to the END of the rotation.
- Remove a game: "Games...", "Remove". It asks for confirmation if matches are queued.
- Change the order: there is no reorder control. Remove the game and add it again (goes last), or build the matches by hand.
- Build a match by hand: "+ Match". Pick the game, move teams or players to sides (use "+ Side" for a third side), set round and slot if asked, add to the queue. Uneven sides only give a warning. An empty side or no game blocks it.
- Edit a queued match: the gear icon on its row. Edit a live match: the gear on the live card. The move-back icon on the live card puts a live match back in the queue.
- Delete or reorder queue entries: the x icon (asks to confirm), drag, or the arrow-up icon ("play next"). These icons only show in Match layout. In Board layout press the arrow button (key M) to switch.
- Clear queue: queue "..." menu, "Clear queue...". Keeps completed and live matches.
- Auto-generate needs exactly 5 teams with exactly 2 players each. If a player drops and a roster has 1 player, "Auto-Generate" fails and "All teams have players" can block Begin Tournament. Build by hand with "+ Match".
- Games 3v3 and 1v1 added as custom games are still generated as 5v5.

### 5.5 Replacing a player who drops

1. The replacement registers (section 3) if needed.
2. god.html, tab "Teams". "Refresh Users List". Click the replacement.
3. Click "Use NAME here" on the slot of the player who left. Confirm the swap window. Completed games stay on the old player's record. Queued and live matches get the new player.
4. The old account cannot be linked again in this tournament.
5. Reload admin.html and check the roster.

## 6. You are also a player

- Link your own account to your own slot (section 2.2).
- Put your phone on https://boardgame.niitlahti.fi/full/team.html logged in as your player account. Use it for the result votes of your team (and the lobby ready check, if you turned "Lobby check" on).
- A second tab on the laptop with the same account might work, but is not tested (verify on Tue rehearsal). Use the phone.
- admin.html does not show your team chat.
- If you are busy with admin work: press "Force Ready" on the slot card instead of readying yourself.
- Who confirms results: you, on admin.html. A result vote on the phone is only a hint. Players of the match should say the winner out loud before you press.
- When your team plays, you cannot play and confirm at the same time. Agree with the players before the event who says the winner out loud, then press the result when you are back at the laptop.

## 7. Discord

- With the kill switch Enabled, players are moved automatically when a lobby opens and are sent back when a result is confirmed. This is silent. admin.html shows no sign of it.
- Where to look: god.html, tab "Discord", table "Activity". The optional status channel in Discord also shows reports.
- Buttons in the Activity section: "Move now - match 1", "Move now - match 2", "Move now - challenge". Use them if the automatic move did not happen.
- A player who walks into the right channel BY HAND does not turn green: nothing watches Discord, only a successful bot move sets the flag. When the lobby opens the bot retries a player who is not in any voice channel for about two minutes (1, 2, 4, 8, 16, 32, 57 s), so anyone who joins voice inside that window is moved and goes green. After that window press "Move now" for the slot (moving a player who is already in the right channel still counts as a move), or "Force all ready" in the lobby panel.
- "Move now - challenge" may find no channel (FEATURES finding 13). If so, move people by hand. The automatic pull for challenges uses the Challenge 1-4 channels you mapped and is not affected.
- If a move does not happen: ask the players to join the right voice channel by hand. This never blocks the game. Do not stop the flow for Discord.
- A player who is not linked to a Discord member (section 2.3) is never moved. Check the Player Links list when someone says "I was not moved".
- If the bot misbehaves badly: press "Disable" on the kill switch. Nothing else changes.

## 8. If something goes wrong

Reload is safe on admin.html, view.html, team.html and god.html. The state lives on the server. After a reload on admin.html check the phase on the TV matches.

| Symptom | What to do |
|---|---|
| TV shows "Tournament not found" | Wrong tournament id in the link (KI-04). Open the exact view.html link with `?tournamentId=`. A bare view.html reopens the last tournament that TV showed (KI-05). |
| TV reloads by itself | Fixed before the event (KI-01): a quiet match no longer reloads the TV. The TV reloads only after 3 minutes of failed contact with the server; then the laptop or the TV has lost the network. Check the Wi-Fi. |
| TV shows an old phase | Reload the TV page. If it is still wrong, check your admin screen with a reload, see the next row. |
| Admin screen and TV disagree | Reload admin.html. Look at the phase it shows. That is what the server holds (the TV follows the server). Redo the last click if it is gone. |
| Admin laptop lost Wi-Fi | Clicks are refused while offline ("You are offline: nothing was changed", KI-02 fixed). Reconnect, wait for "Firebase: connected", check the phase on the TV, then click once more. The red "Connection lost" banner comes from a server probe every 20 s, so it means a real outage. |
| Yellow toast "Another admin changed the tournament a moment ago. Your last change was NOT saved" | Two devices saved at the same moment and yours lost. Nothing of yours was written. Look at the phase and points the page shows now (it reloaded the latest state), then redo the click if it is still needed. Only one person clicks on admin.html. |
| A confirm button stays locked, then the page snaps back | The save did not get an answer within 10 s and was rolled back. Check the Wi-Fi, wait for "Firebase: connected", click once more. |
| A player cannot see the match | They must be on team.html, logged in, and linked to a slot (god.html Teams). Ask them to reload. Check the match really contains them (edit match with the gear). Give them the direct team.html link. |
| A player cannot register | Section 3.4. If the link is full or expired, make a new link. As a last resort create the account in god.html, tab "Users". |
| Chat shows an odd sender name | Fixed (KI-12): the label is the roster name. If a name still looks wrong, the player is not linked to a team slot (god.html Teams). |
| A result was confirmed twice or wrong | Press "Undo" once, check the window, confirm. Check points on the team rows. Two clicks at once record only one result, but if two admins clicked at the same moment do not use Undo for that match: check the points and use "Correct points" (KI-20). |
| Auto-generate refuses | It needs 5 teams with exactly 2 players each. Build the match by hand with "+ Match". |
| Primary button grey "Waiting for placements..." | A team owes a tile. Place it, or waive it with the x on its pill. |
| Primary button grey "Spells N/M..." | A digital spell turn is running. Spells should be Off. Use "More", "Force Advance" if it persists. |
| Discord silent | Section 7. Move players by hand. |
| Spell log entry missing in the action log | Fixed before the event (KI-03). If it still happens: ignore, physical cards are the truth. |
| Wrong tournament id | Open admin.html, view.html with the right id from your notes. Never create the tournament again. |
| Everything on admin.html is odd after many clicks | Reload. If still odd, use "Set Phase" to the phase it should be in. |
| Cinematic video does not play | The app falls back to a live animation after 30 seconds. Wait. Next time: open view.html on that TV a few minutes earlier so the video is in the browser cache (section 2.5). |
| Cinematic plays without sound | The browser blocked sound because nobody had clicked the page since it loaded (a refresh counts as a fresh page). Click anywhere on the TV or press any key: the sound comes on. Before the event, click the TV page once after opening it (section 2.5), or start Chrome with `--autoplay-policy=no-user-gesture-required`. |

### Do NOT

- Never reuse a tournament id. Never create a second tournament during the event.
- Never delete anything in Firestore, god.html or the console during the event. That includes the two archived past tournaments, at any time.
- Never switch the Spells badge to On.
- Never press "Tallenna Oletukseksi" or "Save current rooms as default".
- Never use the pages in tools/ (they can wipe the spell cards).
- Never use the Board tab Undo/Redo in god.html (old turn tools).
- Do not click "Restore" or "Import" in the god.html Backups panel unless you have decided to roll back on purpose.
- Do not press "End Round" or "Finished" by habit. They have no way back.
- Do not have two people click on admin.html at the same time.

## 9. End of the event

1. Decide the end by the clock. Make sure the last match results are confirmed.
2. Press the state button in the top strip of admin.html. It shows plain text such as `playing`. In the window choose "Finished". Confirm the question "End the tournament?". This goes through the flow. It cannot be undone. (The flow's "Finished" phase is the same as Tournament End.)
3. The TV shows the winner slide. Take screenshots of it and of the standings. If two teams are tied, the TV shows one name only (KI-06); decide the tie by the rules.
4. Do NOT press "Archive" at the event. Archive can be done later, only by you.
5. Save a copy: Backups are already taken daily. For a local copy run this on the laptop, from the BoardGame folder. It only reads.

```
node dev/tests/backup-firestore-dump.js --out=C:/domainkeskus/boardgame-backups/2026-12-10
```

6. In god.html, tab "Tournaments", you may also use the backup panel "Create manual backup" and "Download local JSON" (verify on Tue rehearsal that it is visible to you).
7. Write every problem you saw in `docs/KNOWN_ISSUES.md` the next day.
