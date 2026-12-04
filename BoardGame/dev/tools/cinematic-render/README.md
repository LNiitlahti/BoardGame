# Cinematic renderer

Renders view.html's cinematic offline, frame by frame, into a smooth 1080p60
MP4 so the event laptop only has to play a video. Player names are NOT in the
video — view.html draws them live on top.

## Render (on the fast PC)

From `BoardGame/`:

    node dev/tools/cinematic-render/render.js --board=2            # full render
    node dev/tools/cinematic-render/render.js --board=2 --preview=20  # first 20 s, quick look

Needs ffmpeg on PATH and Google Chrome installed. A Chrome window opens and is driven automatically —
leave it alone (or add `--headless`). A full render takes ~15 minutes. Output: `full/video/cinematic.mp4` + `full/video/cinematic-meta.json`.

Useful flags:

- `--motion-blur=4` — 4 sub-frames averaged per frame (real motion blur;
  render takes ~4x longer). Use this for the final video.
- `--from=195 --to=210` — render only that stretch of the song (seconds),
  e.g. to review the break without a full render.
- `--script=classic|expansion` — which choreography for the CSS renderer
  (`--renderer=css`). Default for `--board=2` is `expansion` (the old 91-hex board breaks open and rings 6-7 erupt on
  the drop at 3:20.8; timings in `full/data/cinematic-scene-expansion.json`).

### Version 2 = the "film" (WebGL)

For `--board=2` the default renderer is now `--renderer=film`: a separate
WebGL page (`dev/cinematic-film/film.html`, Three.js) that films the board
as a short film — bevelled lit tiles with the full 763 px art, depth of
field, bloom, fog, light shafts, cuts, hero fly-overs, the six-corner
circuit, letterbox and colour grade. Same story and act times as the
expansion script. Needs `npm install` in `BoardGame/` (three is a
devDependency; package.json is gitignored, so on a fresh clone run
`npm install puppeteer three`).

    node dev/tools/cinematic-render/render.js --board=2 --motion-blur=6          # final (~20-25 min on an RTX 5080)
    node dev/tools/cinematic-render/render.js --board=2 --stills=85,121,228      # PNG stills -> full/video/stills/
    node dev/tools/cinematic-render/render.js --board=2 --from=195 --to=212      # a stretch

- `--size=4k` writes a 3840x2160 master to `full/video/cinematic-4k.mp4`
  (+ `cinematic-4k-meta.json`) for YouTube or sharing; the event pair
  (`cinematic.mp4`, 1080p) is untouched and view.html never plays the 4K
  file (it is 3-4x larger and the player's 30 s fetch would time out).
  Defaults to `--ss=1`: the page already renders 2160p internally for the
  1080p master, so the GPU cost is the same; x264 encoding is the slow part.
- `--ss=2` (default) renders at 3840x2160 and box-filters down to 1080p
  in the page (sharp art without Chrome's grainy shrink). `--ss=1` is faster.
- `--motion-blur=N` averages N sub-frames over a 180-degree shutter inside
  the page (never across a cut).
- Shots, look, lights and effects: `full/data/cinematic-scene-film.json`
  (shot times in seconds; `snap: true` puts a cut on the nearest drum beat).
- To look around by hand: serve `BoardGame/` and open
  `dev/cinematic-film/film.html` — a scrubber with one button per shot,
  a speed select (0.5x-4x) and one button per capture turn.

### The capture sequence (2026-12-04)

From 1:33 five teams (the live team colours, violet instead of black) hold
five corners of the old board and take one adjacent hex per turn, inward
until the eruption, then outward on the new rings; two of them reach a side
heart (Red at 3:55, Gold at 4:09). A held tile takes its team's hue, a banner
band and a glowing territory border like the live board; room tiles carry a
short extruded bone wall that turns half team colour when held. Everything
drains away from 4:28.5 so the final top-down frame is the empty board.
Who takes what is computed, not scripted: `full/scripts/cinematic/cine-capture-plan.js`
from the `capture` block of the scene JSON (teams, start corners, turn times,
heart assignments). Change a turn time or a heart turn there; the plan throws
if a heart cannot be reached on its turn.

After the video, view.html lands with `?cineEnded=1`: black, then a dissolve
to the live board over its first render (`cineEndFadeMs`, default 1800, and
`cineEndScale`, default 1.06, on the URL to tune it without a re-render).
- The old CSS capture is still there: `--renderer=css` (it was the only
  path before 2026-11-29).

`--board=1` renders the Legacy board instead (classic script). Only one video can be live at a
time; a tournament whose board doesn't match the video uses the live cinematic.

## Upload

Upload BOTH files to the web host as `full/video/cinematic.mp4` and
`full/video/cinematic-meta.json` (same folder level as `full/view.html`).
They are gitignored on purpose (too big for git).

## Is my uploaded video out of date?

    node dev/tools/cinematic-render/render.js --check

Exit 0 = up to date, 2 = stale (art, music, scene timings or cinematic code
changed since the render). Re-render and re-upload when stale.

## At the event

`view.html?tournamentId=...&cinematic=1` plays the video if it exists and
matches the tournament's board; otherwise the live cinematic runs exactly as
before. S or Esc skips.
