"""Cut a full gameboard artwork (PDF or image) into one tile per hex.

    python slice_board.py "pelilauta high definition.pdf" --board v2

Writes, into --out (default: shared/images/hexes/<board>/):
    q<q>r<r>.webp        one tile per hex, ready for the live board
and, into --check-dir (default: ./slicer-check/, gitignored):
    calibration.json     where the board was found in the source
    overlay.png          the source with the hex grid it used drawn on top
    preview.png          the tiles put back together the way the game draws them
    materials.json       suggested cinematic glow materials (lava/water/magic)

Look at overlay.png and preview.png before committing tiles.

Calibration: for a PDF in which each standalone hex is its own picture
(Inkscape/cairo exports do this), the grid is fitted to those pictures
automatically. An image is assumed to follow the --template layout (board
centred, sized to the width). Otherwise pass --center X Y --scale K (source
px; K = source px per native board px, i.e. hex size in source px / 32), or
--calibration FILE with the same keys (cx, cy, scale) as calibration.json.

--template FILE draws a blank, labelled guide for new artwork instead, plus
FILE.calibration.json. Art painted on it slices with no extra flags as long as
it is not cropped or stretched. The browser tool tools/hex-tile-slicer.html
does the same job with a drag-to-align view.
"""
import argparse
import json
import math
import os
import sys

from PIL import Image, ImageDraw, ImageFont

import geometry as g

HERE = os.path.dirname(os.path.abspath(__file__))
BOARDGAME = os.path.normpath(os.path.join(HERE, '..', '..', '..'))
HEX_ASPECT = math.sqrt(3) / 2     # width/height of a pointy-top hexagon picture


# --------------------------------------------------------------------- source

def load_source(path, dpi):
    """Returns (PIL RGB image, pdf_info or None). pdf_info has the page size and
    the bboxes (in px at `dpi`) of every picture placed on the page."""
    if not path.lower().endswith('.pdf'):
        return Image.open(path).convert('RGB'), None
    try:
        import fitz  # PyMuPDF
    except ImportError:
        sys.exit('PDF input needs PyMuPDF: pip install -r requirements.txt')
    doc = fitz.open(path)
    if doc.page_count != 1:
        print(f'note: {doc.page_count} pages, using the first')
    page = doc[0]
    zoom = dpi / 72
    pix = page.get_pixmap(matrix=fitz.Matrix(zoom, zoom), alpha=False)
    img = Image.frombytes('RGB', (pix.width, pix.height), pix.samples)
    boxes = [tuple(v * zoom for v in info['bbox']) for info in page.get_image_info()]
    return img, {'boxes': boxes, 'size': (pix.width, pix.height)}


def auto_calibrate(pdf_info):
    """Fit the grid to the PDF's standalone hex pictures."""
    singles = []
    for x0, y0, x1, y1 in pdf_info['boxes']:
        w, h = x1 - x0, y1 - y0
        if h > 0 and abs(w / h - HEX_ASPECT) < 0.02:
            singles.append(((x0 + x1) / 2, (y0 + y1) / 2, h))
    if len(singles) < 6:
        return None
    heights = sorted(h for _, _, h in singles)
    median_h = heights[len(heights) // 2]
    singles = [(x, y) for x, y, h in singles if abs(h / median_h - 1) < 0.06]
    w, h = pdf_info['size']
    guess = {'cx': w / 2, 'cy': h / 2, 'scale': median_h / (2 * g.HEX_SIZE)}
    cal, matches, rms = g.fit_calibration(singles, guess)
    # Drop stragglers (a hex picture with a glow/bleed that isn't centred) and refit.
    keep = [(x, y) for q, r, x, y in matches
            if math.dist(g.source_center(q, r, cal), (x, y)) < max(2.0, 3 * rms)]
    if len(keep) >= 6 and len(keep) < len(singles):
        cal, matches, rms = g.fit_calibration(keep, cal)
    return cal, matches, rms


# ---------------------------------------------------------------------- tiles

def cut_tile(src, q, r, cal, w, h, supersample=2):
    big = src.transform((w * supersample, h * supersample), Image.AFFINE,
                        g.tile_affine(q, r, cal, w * supersample, h * supersample),
                        resample=Image.BICUBIC)
    return big.resize((w, h), Image.LANCZOS)


# Share of a tile's pixels that must glow in a material's colour, and what
# counts as glowing. Lava needs bright saturated orange (brown mud and sepia
# stone share its hue), so it has strict colour limits but a low share.
MATERIAL_RULES = {
    'lava':  {'share': 0.04, 'hues': ((0, 40), (345, 360)), 'sat': 150, 'val': 120},
    'water': {'share': 0.12, 'hues': ((165, 215),), 'sat': 90, 'val': 80},
    'magic': {'share': 0.08, 'hues': ((245, 320),), 'sat': 60, 'val': 60},
}


def suggest_material(tile):
    """lava / water / magic / None from the tile's glowing pixels.
    A first pass for dev/hex-materials-editor.html, not a final answer."""
    raw = tile.resize((60, 52)).convert('HSV').tobytes()
    n = len(raw) // 3
    counts = dict.fromkeys(MATERIAL_RULES, 0)
    for i in range(0, len(raw), 3):
        deg, sat, val = raw[i] * 360 / 255, raw[i + 1], raw[i + 2]
        for name, rule in MATERIAL_RULES.items():
            if sat >= rule['sat'] and val >= rule['val'] and any(lo <= deg < hi for lo, hi in rule['hues']):
                counts[name] += 1
                break
    shares = {name: counts[name] / n / MATERIAL_RULES[name]['share'] for name in counts}
    best = max(shares, key=shares.get)
    return best if shares[best] >= 1 else None


# ------------------------------------------------------------- check images

def font(size):
    for name in ('arialbd.ttf', 'DejaVuSans-Bold.ttf', 'arial.ttf'):
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            pass
    return ImageFont.load_default()


def special_hexes(board):
    """{coord: label} for starts and hearts, same rules as board-layouts.js."""
    R = g.BOARD_RADIUS[board]
    k, h = R - 1, (R - 1) // 2
    marks = {'q0r0': 'MH'}
    for c in (f'q0r-{R}', f'q{R}r-{R}', f'q{R}r0', f'q0r{R}', f'q-{R}r{R}', f'q-{R}r0'):
        marks[c] = 'S'
    for c in (f'q{-k}r{h}', f'q{-h}r{-h}', f'q{h}r{-k}', f'q{k}r{-h}', f'q{h}r{h}', f'q{-h}r{k}'):
        marks[c] = 'H'
    return marks


def draw_overlay(src, board, cal, path, width=2400, matches=()):
    f = width / src.width
    img = src.resize((width, round(src.height * f)), Image.LANCZOS)
    d = ImageDraw.Draw(img)
    marks = special_hexes(board)
    size = g.HEX_SIZE * cal['scale'] * f
    fnt = font(max(9, round(size * 0.28)))
    for q, r in g.coordinates(g.BOARD_RADIUS[board]):
        x, y = (v * f for v in g.source_center(q, r, cal))
        name = g.coord_name(q, r)
        colour = (255, 60, 60) if name in marks else (0, 230, 255)
        d.polygon(g.screen_hexagon(x, y, size), outline=colour, width=2)
        d.text((x, y), (marks.get(name, '') + ' ' + name).strip(), fill=colour, font=fnt, anchor='mm')
    for _, _, x, y in matches:  # where the PDF's own hex pictures are
        d.ellipse((x * f - 3, y * f - 3, x * f + 3, y * f + 3), fill=(255, 220, 0))
    img.save(path)


def draw_preview(tiles, board, path, px_per_native=3):
    """Rebuild the board the way the game draws it: 62x54 art boxes clipped to
    a flat-top hexagon on a dark board, then the whole board turned +30 deg."""
    R = g.BOARD_RADIUS[board]
    half = (g.HEX_SIZE * 1.5 * R + 40) * px_per_native
    side = int(2 * half)
    board_img = Image.new('RGB', (side, side), (20, 20, 24))
    tw, th = round(g.ART_W * px_per_native), round(g.ART_H * px_per_native)
    mask = Image.new('L', (tw, th), 0)
    ImageDraw.Draw(mask).polygon(g.art_hexagon(tw, th), fill=255)
    for (q, r), tile in tiles.items():
        nx, ny = g.native_center(q, r)
        x = round(half + nx * px_per_native - tw / 2)
        y = round(half + ny * px_per_native - th / 2)
        board_img.paste(tile.resize((tw, th), Image.LANCZOS), (x, y), mask)
    # PIL rotates counter-clockwise for positive angles; CSS rotate(30deg) is clockwise.
    board_img.rotate(-g.ROTATION_DEG, resample=Image.BICUBIC, expand=True,
                     fillcolor=(20, 20, 24)).save(path)


def draw_template(board, path, hex_px):
    """Blank artwork guide: pointy-top hexes as they appear on screen, labelled."""
    R = g.BOARD_RADIUS[board]
    scale = hex_px / g.HEX_SIZE
    xs, ys = zip(*(g.screen_offset(q, r) for q, r in g.coordinates(R)))
    margin = 2 * hex_px
    w = int(2 * (max(map(abs, xs)) * scale + margin))
    h = int(2 * (max(map(abs, ys)) * scale + margin))
    cal = {'cx': w / 2, 'cy': h / 2, 'scale': scale}
    img = Image.new('RGBA', (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    marks = special_hexes(board)
    fnt = font(max(10, hex_px // 4))
    for q, r in g.coordinates(R):
        x, y = g.source_center(q, r, cal)
        name = g.coord_name(q, r)
        d.polygon(g.screen_hexagon(x, y, hex_px), outline=(0, 0, 0, 255), width=max(1, hex_px // 40))
        d.text((x, y), (marks.get(name, '') + ' ' + name).strip(), fill=(0, 0, 0, 255), font=fnt, anchor='mm')
    img.save(path)
    with open(path + '.calibration.json', 'w') as fh:
        json.dump(cal, fh, indent=2)
    print(f'template {w}x{h} -> {path}\ncalibration -> {path}.calibration.json')


# ------------------------------------------------------------------------ main

def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument('source', nargs='?', help='board artwork: .pdf, .png, .jpg, ...')
    p.add_argument('--board', choices=sorted(g.BOARD_RADIUS), default='v2')
    p.add_argument('--out', help='tile folder (default: shared/images/hexes/<board>/, legacy: coords/)')
    p.add_argument('--check-dir', default=os.path.join(HERE, 'slicer-check'))
    p.add_argument('--width', type=int, help='tile width px, height follows 62:54 '
                   '(default: full source resolution, e.g. 763 for a 500 dpi PDF render)')
    p.add_argument('--format', choices=['webp', 'png'], default='webp')
    p.add_argument('--quality', type=int, default=88, help='webp quality')
    p.add_argument('--dpi', type=int, default=500,
                   help='PDF render resolution (default 500: sharper cuts than the 300 dpi the art is stored at)')
    p.add_argument('--center', type=float, nargs=2, metavar=('X', 'Y'))
    p.add_argument('--scale', type=float, help='source px per native board px')
    p.add_argument('--calibration', help='JSON with cx, cy, scale (source px)')
    p.add_argument('--template', metavar='FILE', help='write a blank artwork guide instead of slicing')
    p.add_argument('--template-hex-px', type=int, default=120, help='hex size (centre to corner) in the template')
    args = p.parse_args(argv)

    if args.template:
        draw_template(args.board, args.template, args.template_hex_px)
        return 0
    if not args.source:
        p.error('source is required (or use --template)')

    src, pdf_info = load_source(args.source, args.dpi)
    print(f'source {src.width}x{src.height}')

    matches = ()
    if args.calibration:
        with open(args.calibration) as fh:
            cal = {k: float(v) for k, v in json.load(fh).items() if k in ('cx', 'cy', 'scale')}
    elif args.center and args.scale:
        cal = {'cx': args.center[0], 'cy': args.center[1], 'scale': args.scale}
    elif pdf_info:
        fitted = auto_calibrate(pdf_info)
        if not fitted:
            sys.exit('could not find standalone hex pictures in the PDF; pass --center and --scale')
        cal, matches, rms = fitted
        print(f'auto-calibrated from {len(matches)} hex pictures, rms error {rms:.2f} px')
    else:
        cal = g.template_calibration(g.BOARD_RADIUS[args.board], src.width, src.height)
        print('no calibration given: assuming the --template layout (check overlay.png)')
    print(f"board centre ({cal['cx']:.1f}, {cal['cy']:.1f}) px, scale {cal['scale']:.4f} px/native px")

    radius = g.BOARD_RADIUS[args.board]
    coords = g.coordinates(radius)
    for q, r in coords:  # every tile must lie inside the source
        x, y = g.source_center(q, r, cal)
        reach = g.HEX_SIZE * cal['scale']
        if not (reach <= x <= src.width - reach and reach <= y <= src.height - reach):
            sys.exit(f'{g.coord_name(q, r)} falls outside the source image: wrong --board or calibration?')

    default_dir = 'coords' if args.board == 'legacy' else args.board
    out = args.out or os.path.join(BOARDGAME, 'shared', 'images', 'hexes', default_dir)
    os.makedirs(out, exist_ok=True)
    os.makedirs(args.check_dir, exist_ok=True)

    # Default: one tile px per source px, so nothing in the source is thrown away.
    w = args.width or round(g.ART_W * cal['scale'])
    h = round(w * g.ART_H / g.ART_W)
    tiles, materials = {}, {}
    for q, r in coords:
        tile = cut_tile(src, q, r, cal, w, h)
        tiles[(q, r)] = tile
        name = g.coord_name(q, r)
        if args.format == 'webp':
            tile.save(os.path.join(out, f'{name}.webp'), 'WEBP', quality=args.quality, method=6)
        else:
            tile.save(os.path.join(out, f'{name}.png'), optimize=True)
        m = suggest_material(tile)
        if m:
            materials[name] = m
    print(f'{len(tiles)} tiles {w}x{h} .{args.format} -> {out}')

    with open(os.path.join(args.check_dir, 'calibration.json'), 'w') as fh:
        json.dump({**cal, 'source': os.path.basename(args.source), 'dpi': args.dpi, 'board': args.board}, fh, indent=2)
    with open(os.path.join(args.check_dir, 'materials.json'), 'w') as fh:
        json.dump(dict(sorted(materials.items())), fh, indent=4)
    draw_overlay(src, args.board, cal, os.path.join(args.check_dir, 'overlay.png'), matches=matches)
    draw_preview(tiles, args.board, os.path.join(args.check_dir, 'preview.png'))
    print(f'check images -> {args.check_dir} (overlay.png, preview.png, materials.json)')
    return 0


if __name__ == '__main__':
    sys.exit(main())
