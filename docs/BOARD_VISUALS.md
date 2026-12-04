# Board visuals — current state and ideas

State as of commit bd58f80 (2026-12-04, four days before the freeze). The owner's verdict: happy with the board as it looks now. Treat the numbers below as the reference; change them on purpose, not by accident. The previous reference state was 5239484 (heart gems and candle flicker); everything in sections "Held hex", "Rooms", "Score strip" and the capture moment landed on 2026-12-04 with the owner watching the demo TV.

## 1. What is on the board today

**Tiles (V2 art).** 169 painted top-down tiles under `shared/images/hexes/v2/<q><r>.webp`, drawn by `shared/scripts/board-renderer.js` with a bevel on every hex. Loaded on every page with a board (TV, admin, god, team, replay, rulebook). `hex-image-preloader.js` warms the cache.

**Hearts (new tonight).** Two layers per heart, both WebP with alpha, 512 px:

| | picture (stone ring + gem) | gem layer on top | size on the TV | ring opacity |
|---|---|---|---|---|
| Mountain heart (centre) | `mountain_heart_v4.webp` | `mountain_heart_v4_gem.webp` | 72 px | 50 % |
| Side hearts (six) | `side_heart_v4.webp` | `side_heart_v4_gem.webp` | 66 px | 35 % |

The gem layer is always solid. Numbers live in `board-renderer.js` lines 62-63 (sizes) and the `.heart-overlay-image.*` rules just below (opacity). The gem was cut out of the picture by colour (`gold hue` / `red hue`, centre only); if the pictures change, cut the gems again.

**Heart flicker.** Only the gem layer animates: `@keyframes pulse-heart-gem`, twelve uneven steps, brightness 130-196 %, glow radius 6-16 px in the heart's own colour (`--heart-glow`: gold `rgba(255,200,90,.9)` on the centre, red `rgba(255,80,60,.85)` on the sides), so the gems are lit even at the bottom of the flicker. On Hex Scoring (`body[data-phase="scoring_hex"]`) each gem flares once instead, centre first then the sides (`heartFlare`, `--flare-delay`). Three cycle lengths (5.9 / 6.4 / 6.9 s) with staggered starts so the seven hearts never flicker in step. The stone ring never moves. The same block exists in five stylesheets: `view.html`, `admin.css`, `god-modern.css`, `team-modern.css`, `replay.css`. Keep them identical.

**Contact shadow.** Every heart picture casts a shadow down and to the right (`drop-shadow(3px 5px 4px rgba(0,0,0,.55))`), matching the upper-left light of the tiles. A faint flipped copy of each gem sits just below it as a reflection on the stone (`.heart-gem-reflection`, 18 %). The seven heart tiles themselves carry a baked dark vignette so the ring looks sunk into the plaza.

**Heart hex edge.** `effect-heart-glow`: a faint white inner edge on the heart hexes (0.25, down from 0.6 tonight).

**Held hex.** Three layers, no outline on the hex itself (so it can never be confused with a room):
- *Soft recolour.* `.board-hex.occupied::after` is a hex-shaped mask at 55 % in the team colour with `mix-blend-mode: color` and `filter: saturate(0.7)`: the tile keeps its own light and shadow but takes the team hue, so a blue-ice tile under red control is red, not purple. The art under a held hex is lifted 6 %.
- *Territory border.* One SVG (`.territory-layer`, z-index 32, above the room hexes) drawn by `board-renderer.js` `_renderTerritory()`: a 3.5 px team line on every edge of a held hex whose neighbour is not held by the same team, with a 9 px glow at 30 % just inside it (those are the TV's numbers at hexScale 1.5; the widths scale with `hexScale`, so the admin, god and team boards at scale 1 draw the same line on screen). One outline per connected territory, Civilization style. `document.body.dataset.territory` = `region` (default) / `ring` (all six edges) / `none`. The line colour is read from the page's own claimed-hex colour one frame after render.
- *Same look on every page.* The renderer sets `--team-N-alpha` on the board container from the tournament's team colours at full opacity (`_applyTeamColorVars`), so admin, god and team boards recolour, banner and tint rooms with the same colour the TV uses (view.html sets `--tN-hex` the same way). The pages' stylesheet defaults for `--team-N-alpha` (half-transparent) still apply outside the board. Checked by screenshot on 2026-12-04: view, admin, god Board tab, team desktop and phone.
- *Banner.* `.hex-bevel::after`, the team colour across the top third of the tile fading out by two thirds, 30 % opacity. Colour comes from `--hex-c`, set per team class in each stylesheet.

**Capture moment.** `_flashChangedHexes()` in the renderer compares the previous board with the new one: a hex that changed hands bounces once (`hexCapture`, 1.4 s) and gets a `.capture-flash` child, a solid fill in the new owner's colour that fades over 2.2 s into the held look. The old version toggled the outline mask, which cannot animate, and so jumped.

**Rooms.** `.room-border` on every room hex (`effect-rooms`), room hexes raised to z-index 30. The ring is a masked `::before` (one SVG hex drawn 16 % inside the edge, stroke 2.4 of 66, so it clears the territory line): bone `rgba(232,226,212,.96)` with a diagonal brushed-metal sheen; the dark hairline and shadow are a `filter` on the parent, because a filter on the masked element is cut away by its own mask. A held room's ring is `color-mix(team colour 50 %, white)`. The marching-ants look is gone.

**Score strip (TV).** No leader box. When a team's points or hex count changes its card flashes in the team colour and fades over 4 s (`fscActive`; `_teamsThatActed()` / `_applyTeamFlashes()` in `display-manager.js`, re-applied with a negative delay across re-renders so it never restarts). A trophy icon replaces the ★ after the player's win count. The phase is exposed as `body[data-phase]`.

**Atmosphere (TV only).** Fixed layers behind the frame: radial gradient and noise. The drifting fog layers, floating motes, slow "ghost" shapes, embers and sparks exist only during the opening cinematic (`CINE_MODE`, built by `scripts/cinematic/cine-atmosphere.js`); the live TV has none of them, so `--atmo-fog-intensity` has nothing to act on outside the cinematic.

**Territory map (side panel).** Team rows breathe (`tmGlowPulse` 6 s, staggered), end caps pulse (`tmBeacon`), hatched segments drift (`tmStripeDrift`).

**Cinematic.** The WebGL "film" and the `cine*` keyframes (lava pulse, water breathe and sweep, magic pulse, spark twinkle, dust drift, landing flash, beat pulse, wash flash, text flicker) belong to the cinematic branch and run only during it.

## 2. Ideas, roughly in order of payoff per effort

Nothing below is scheduled. Code changes are frozen from Tue 2026-12-08 evening; art swaps are not code.

1. **Light direction on the heart shadow.** Done 2026-12-04.
2. **Sunk ring instead of placed ring.** Done 2026-12-04 (vignette baked into the seven tiles, 1d925c7).
3. **Capture moment.** Done 2026-12-04 (bounce + fading fill).
4. **Claimed hex depth.** Superseded by the held-hex look (recolour + territory border + banner).
5. **Heart income moment.** Done 2026-12-04 (flare on Hex Scoring, centre first). It flares every heart, not only the ones that paid out.
6. **Gem reflection.** Done 2026-12-04.
7. **Fog that reacts.** Tried 2026-12-04 and dropped: the mist only exists in the cinematic, and the spell window is a full-screen slide that hides the board anyway. Would need a mist layer built for the live TV first.
8. **Tilted board.** `dev/board-test2-3d.html` already tilts the whole board 55° in CSS perspective. A different look for the whole TV, with hex labels and overlays to re-position; a project, not a tweak.
9. **Per-tile life.** Two or three tiles with a looping animated layer (lava glow, water shimmer) from the cinematic keyframes, running at a fraction of the cinematic's intensity on the static board. Risk: busy.
10. **Score strip player marker.** Done 2026-12-04 (trophy icon).
11. **Room emblem instead of a ring.** From the 2026-12-04 research: games mark special tiles with a badge or flag (Civ resources, Wesnoth villages), never a second outline; a white outline reads as "selected". A small door or key mark at the top point of the hex, team-coloured when held, would free the hex edge entirely.
12. **Mist on the live TV.** A fog layer like the cinematic's, built for the normal TV, so phase changes can be felt in the room. The cinematic's `cine-atmosphere.js` is the template.

## 3. How to try an idea safely

Start the demo stack from `BoardGame/`: `node dev/tests/emulator/demo.js`, open the TV link it prints in Chrome (the VS Code preview blocks the emulator connection), hard-reload after every edit. Fire board events from `http://localhost:8080/dev/effects-panel.html` (plain buttons: captures, steals, rooms, hearts, phases, points, reset) or from the CLI `E2E_EMULATOR=1 node dev/tests/emulator/fake-event.js capture q1r-2 3`; both find the newest `demo-*` tournament by themselves. The viewer scenario (`node dev/tests/emulator/run-emulator-suite.js --only=viewer`) proves the TV still works and leaves 1080p screenshots under `dev/tests/screenshots/emulator/viewer/`. Commit one look per commit so a bad direction is one revert.
