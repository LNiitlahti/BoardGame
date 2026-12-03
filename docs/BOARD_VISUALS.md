# Board visuals — current state and ideas

State as of commit 5239484 (2026-12-04, the night before the freeze). The owner's verdict on this state: the best the board has ever looked. Treat the numbers below as the reference; change them on purpose, not by accident.

## 1. What is on the board today

**Tiles (V2 art).** 169 painted top-down tiles under `shared/images/hexes/v2/<q><r>.webp`, drawn by `shared/scripts/board-renderer.js` with a bevel on every hex. Loaded on every page with a board (TV, admin, god, team, replay, rulebook). `hex-image-preloader.js` warms the cache.

**Hearts (new tonight).** Two layers per heart, both WebP with alpha, 512 px:

| | picture (stone ring + gem) | gem layer on top | size on the TV | ring opacity |
|---|---|---|---|---|
| Mountain heart (centre) | `mountain_heart_v4.webp` | `mountain_heart_v4_gem.webp` | 72 px | 50 % |
| Side hearts (six) | `side_heart_v4.webp` | `side_heart_v4_gem.webp` | 66 px | 35 % |

The gem layer is always solid. Numbers live in `board-renderer.js` lines 62-63 (sizes) and the `.heart-overlay-image.*` rules just below (opacity). The gem was cut out of the picture by colour (`gold hue` / `red hue`, centre only); if the pictures change, cut the gems again.

**Heart flicker.** Only the gem layer animates: `@keyframes pulse-heart-gem`, twelve uneven steps, brightness 100-160 %, glow radius 0-10 px in the heart's own colour (`--heart-glow`: gold on the centre, red on the sides). Three cycle lengths (5.9 / 6.4 / 6.9 s) with staggered starts so the seven hearts never flicker in step. The stone ring never moves. The same block exists in five stylesheets: `view.html`, `admin.css`, `god-modern.css`, `team-modern.css`, `replay.css`. Keep them identical.

**Contact shadow.** Every heart picture casts a 4 px shadow straight down (`drop-shadow(0 4px 4px rgba(0,0,0,.55))`), which is what makes the ring read as an object on the tile.

**Heart hex edge.** `effect-heart-glow`: a faint white inner edge on the heart hexes (0.25, down from 0.6 tonight).

**Team tint.** A claimed hex gets its team colour as a thin ring (`.board-hex.occupied::after`, radial mask leaves the centre 45 % of the tile art clear), colours `--t1-hex` … `--t5-hex`.

**Rooms.** `effect-rooms`: black-and-white "marching ants" dashed outline on room hexes (SVG in `.room-border`), room hexes raised to z-index 30 so the outline is never clipped by a neighbour.

**Atmosphere (TV only).** Fixed layers behind the frame: radial gradient, noise, two drifting fog layers, floating motes, slow "ghost" shapes, rising embers (`spawnEmber` every 150 ms), sparks. Their strength follows `--atmo-intensity`, `--atmo-fog-intensity`, `--atmo-base-intensity`, which the cinematic and the phase code can raise.

**Territory map (side panel).** Team rows breathe (`tmGlowPulse` 6 s, staggered), end caps pulse (`tmBeacon`), hatched segments drift (`tmStripeDrift`).

**Cinematic.** The WebGL "film" and the `cine*` keyframes (lava pulse, water breathe and sweep, magic pulse, spark twinkle, dust drift, landing flash, beat pulse, wash flash, text flicker) belong to the cinematic branch and run only during it.

## 2. Ideas, roughly in order of payoff per effort

Nothing below is scheduled. Code changes are frozen from Tue 2026-12-08 evening; art swaps are not code.

1. **Light direction on the heart shadow.** The V2 tiles are lit from the upper left; the shadow points straight down. Shift it to `drop-shadow(3px 5px 4px …)` so it agrees with the tiles. One number, five files.
2. **Sunk ring instead of placed ring.** A soft dark radial vignette baked into the seven heart tiles themselves (art, not code) so the ring looks set into the plaza.
3. **Capture moment.** When a hex changes team, a one-shot ring flash and a short scale bounce on that hex (the data already triggers a re-render; the hook is `updateDisplay`). Today a capture just appears.
4. **Claimed hex depth.** The team ring could carry a faint inner shadow so claimed tiles look pressed in, unclaimed ones flat.
5. **Heart income moment.** During Hex Scoring, make the hearts that paid out flare once in sequence (clockwise from the centre) instead of flickering as usual. Ties the visual to the rules.
6. **Gem reflection.** A second, very faint copy of the gem layer flipped and offset downward at 15 % opacity as a "reflection" on the stone. Pure CSS, cheap, subtle.
7. **Fog that reacts.** Raise `--atmo-fog-intensity` for the duration of a spell window and drop it on Board resolved, so the room feels the phase.
8. **Tilted board.** `dev/board-test2-3d.html` already tilts the whole board 55° in CSS perspective. A different look for the whole TV, with hex labels and overlays to re-position; a project, not a tweak.
9. **Per-tile life.** Two or three tiles with a looping animated layer (lava glow, water shimmer) from the cinematic keyframes, running at a fraction of the cinematic's intensity on the static board. Risk: busy.
10. **Score strip player marker.** The "★" after each player name is the match-wins counter from the frame layout; the owner dislikes star symbols. A small coin or the plain number would match the board better.

## 3. How to try an idea safely

Start the demo stack from `BoardGame/`: `node dev/tests/emulator/demo.js`, open the TV link it prints, hard-reload after every edit. The viewer scenario (`node dev/tests/emulator/run-emulator-suite.js --only=viewer`) proves the TV still works and leaves 1080p screenshots under `dev/tests/screenshots/emulator/viewer/`. Commit one look per commit so a bad direction is one revert.
