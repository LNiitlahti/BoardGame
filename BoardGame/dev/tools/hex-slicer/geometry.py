"""Hex geometry for cutting board art into per-hex tiles.

Mirrors the live board (shared/scripts/board-module.js + board-renderer.js):

* Hexes are laid out FLAT-TOP in a "native" frame: hex size 32 px, centre of
  (q, r) at (48 q, 32*sqrt(3) * (r + q/2)).
* board-renderer.js then rotates the whole board container +30 degrees, so on
  screen (and in the artwork) the hexes are POINTY-TOP.
* Each hex is a 66x58 box; its art sits on the ::before layer, inset 2 px, so
  the visible art box is 62x54 native px, clipped to a flat-top hexagon. The
  pages style it with `background-size: cover`, so a 62:54 tile fills it
  exactly with no stretching.

A tile is therefore the artwork around the hex's on-screen centre, rotated
-30 degrees back into the native frame, covering 62x54 native px.

Calibration (where the board sits in the source image) is two numbers plus a
point: the board centre in source px and `scale` = source px per native px.
"""
import math

HEX_SIZE = 32                    # native px, board-module.js
ROTATION_DEG = 30                # board-renderer.js ROTATION_DEG
ART_W, ART_H = 62, 54            # ::before box in native px (66x58 minus 2 px inset)
SQRT3 = math.sqrt(3)

BOARD_RADIUS = {'legacy': 5, 'v2': 7}


def coordinates(radius):
    """All (q, r) of a hexagon-shaped board, same order as board-layouts.js."""
    coords = []
    for q in range(-radius, radius + 1):
        for r in range(max(-radius, -q - radius), min(radius, -q + radius) + 1):
            coords.append((q, r))
    return coords


def coord_name(q, r):
    return f'q{q}r{r}'


def native_center(q, r):
    """Hex centre in the native (unrotated, flat-top) frame, relative to the board centre."""
    return (HEX_SIZE * 1.5 * q, HEX_SIZE * SQRT3 * (r + q / 2))


def rotate(x, y, degrees):
    """CSS rotate(): with y pointing down, positive turns clockwise."""
    a = math.radians(degrees)
    return (x * math.cos(a) - y * math.sin(a), x * math.sin(a) + y * math.cos(a))


def screen_offset(q, r):
    """Hex centre as drawn on screen (after the +30 deg board rotation), native px."""
    return rotate(*native_center(q, r), ROTATION_DEG)


def source_center(q, r, cal):
    """Hex centre in source-image px for a calibration dict {cx, cy, scale}."""
    sx, sy = screen_offset(q, r)
    return (cal['cx'] + cal['scale'] * sx, cal['cy'] + cal['scale'] * sy)


def tile_affine(q, r, cal, out_w, out_h):
    """PIL Image.AFFINE coefficients mapping tile px -> source px.

    Tile px (u, v) covers native offset ((u - W/2) * 62/W, (v - H/2) * 54/H)
    from the hex centre, in the unrotated frame; rotating it +30 deg gives its
    place on screen, i.e. in the artwork.
    """
    px, py = source_center(q, r, cal)
    k = cal['scale']
    a_rad = math.radians(ROTATION_DEG)
    cos, sin = math.cos(a_rad), math.sin(a_rad)
    sx, sy = ART_W / out_w, ART_H / out_h
    a, b = k * cos * sx, -k * sin * sy
    d, e = k * sin * sx, k * cos * sy
    c = px - a * out_w / 2 - b * out_h / 2
    f = py - d * out_w / 2 - e * out_h / 2
    return (a, b, c, d, e, f)


def art_hexagon(out_w, out_h):
    """The flat-top clip polygon the game applies to a tile, in tile px
    (board-renderer.js: polygon(25% 0, 75% 0, 100% 50%, 75% 100%, 25% 100%, 0 50%))."""
    w, h = out_w, out_h
    return [(0.25 * w, 0), (0.75 * w, 0), (w, 0.5 * h), (0.75 * w, h), (0.25 * w, h), (0, 0.5 * h)]


def screen_hexagon(cx, cy, size):
    """Corners of a pointy-top hexagon (how a hex looks on screen) around (cx, cy)."""
    return [(cx + size * math.cos(math.radians(60 * i - 90)),
             cy + size * math.sin(math.radians(60 * i - 90))) for i in range(6)]


def nearest_hex(dx, dy):
    """Inverse of screen_offset(): the (q, r) whose screen centre is nearest to
    the offset (dx, dy) in native px from the board centre (cube rounding)."""
    nx, ny = rotate(dx, dy, -ROTATION_DEG)
    qf = (2 / 3 * nx) / HEX_SIZE
    rf = (-1 / 3 * nx + SQRT3 / 3 * ny) / HEX_SIZE
    sf = -qf - rf
    q, r, s = round(qf), round(rf), round(sf)
    dq, dr, ds = abs(q - qf), abs(r - rf), abs(s - sf)
    if dq > dr and dq > ds:
        q = -r - s
    elif dr > ds:
        r = -q - s
    return (int(q), int(r))


def template_calibration(radius, width, height):
    """Board centred and sized the way the blank template draws it
    (slice_board.py --template; same rule as hex-slicer-core.js)."""
    max_x = max(abs(screen_offset(q, r)[0]) for q, r in coordinates(radius))
    return {'cx': width / 2, 'cy': height / 2, 'scale': width / (2 * (max_x + 2 * HEX_SIZE))}


def fit_calibration(centers, guess):
    """Least-squares board centre + scale from known hex centres in source px.

    centers: list of (x, y) of single-hex images found in the source.
    guess:   {cx, cy, scale} close enough that rounding finds the right hexes.
    Returns (calibration, matches, rms_px) where matches is [(q, r, x, y)].
    Iterates because a better centre/scale can re-assign a hex.
    """
    cal = dict(guess)
    matches = []
    for _ in range(5):
        matches = []
        for x, y in centers:
            q, r = nearest_hex((x - cal['cx']) / cal['scale'], (y - cal['cy']) / cal['scale'])
            matches.append((q, r, x, y))
        # Model: x = cx + k*ox, y = cy + k*oy  (ox, oy = screen_offset). Linear in cx, cy, k.
        n = len(matches)
        s_o2 = s_ox = s_oy = s_x = s_y = s_xo = 0.0
        for q, r, x, y in matches:
            ox, oy = screen_offset(q, r)
            s_o2 += ox * ox + oy * oy
            s_ox += ox
            s_oy += oy
            s_x += x
            s_y += y
            s_xo += x * ox + y * oy
        # Normal equations for [cx, cy, k].
        denom = n * s_o2 - s_ox * s_ox - s_oy * s_oy
        k = (n * s_xo - s_x * s_ox - s_y * s_oy) / denom
        cx = (s_x - k * s_ox) / n
        cy = (s_y - k * s_oy) / n
        new = {'cx': cx, 'cy': cy, 'scale': k}
        done = all(abs(new[key] - cal[key]) < 1e-9 for key in new)
        cal = new
        if done:
            break
    err2 = 0.0
    for q, r, x, y in matches:
        px, py = source_center(q, r, cal)
        err2 += (px - x) ** 2 + (py - y) ** 2
    rms = math.sqrt(err2 / max(1, len(matches)))
    return cal, matches, rms
