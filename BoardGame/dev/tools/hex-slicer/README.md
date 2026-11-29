# Hex slicer

Cuts a full gameboard artwork (PDF or image) into one tile per hex for the
live board. The browser page `tools/hex-tile-slicer.html` does the same job
with a drag-to-align view; both share the same geometry (this folder's
`geometry.py` and `tools/hex-slicer-core.js`, tested against each other).

## Use

```
pip install -r requirements.txt
python slice_board.py "pelilauta high definition.pdf"            # Version 2 -> shared/images/hexes/v2/
python slice_board.py legacy-board.png --board legacy            # Legacy    -> shared/images/hexes/coords/
python slice_board.py --board v2 --template blank-v2.png         # blank guide for new art
```

Then look at `slicer-check/overlay.png` (the grid it used, over the source)
and `slicer-check/preview.png` (the tiles put back together the way the game
draws them) before committing the tiles. `slicer-check/materials.json` holds
suggested cinematic glow materials; paste them under `boards.<board>` in
`shared/data/hex-materials.json` and tune them in `dev/hex-materials-editor.html`.

Artwork is drawn the way the board looks on screen: pointy-top hexes, the
board's corners (starting locations) left and right.

## Calibration

- **PDF from Inkscape/cairo:** every standalone hex is its own picture in
  the PDF; the grid is fitted to them automatically (rms error is printed).
- **Image painted on the blank template:** found automatically, as long as
  it was not cropped or stretched.
- **Anything else:** `--center X Y --scale K` in source px (K = hex size in
  source px / 32), or `--calibration calibration.json` saved by either tool.

## Geometry in one paragraph

The game lays hexes out flat-top (size 32 px, centre of (q, r) at
`(48q, 32*sqrt(3)*(r + q/2))`) and turns the whole board +30 deg, so they
look pointy-top. Each hex shows its art in a 62x54 px box (the 66x58 hex
minus a 2 px border) with `background-size: cover`. So a tile is the
artwork around the hex's on-screen centre, turned -30 deg, covering 62x54
board px. Default: the PDF rendered at 500 dpi (the art is stored at 300 dpi;
rendering higher makes the -30 deg cut a little sharper, nothing above ~400-500
adds anything) and one tile px per source px: 763x665 WebP, ~105 KB each,
~19 MB for the 169-hex board. `--width` makes smaller tiles.

## Tests

```
python -m pytest tests          # this folder
node --test ../../tests/hex-slicer-core.test.js
```
