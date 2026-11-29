import math
import os
import sys

import pytest
from PIL import Image, ImageDraw

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import geometry as g  # noqa: E402
import slice_board  # noqa: E402


def test_board_sizes_match_board_layouts_js():
    assert len(g.coordinates(5)) == 91
    assert len(g.coordinates(7)) == 169
    assert len(set(g.coordinates(7))) == 169


def test_screen_orientation_matches_the_rotated_board():
    # Native q0r-7 is straight up; after the +30 deg (clockwise) board turn it
    # is up and to the right, i.e. the top-right corner of a pointy-top board.
    x, y = g.screen_offset(0, -7)
    assert x > 0 and y < 0
    assert math.degrees(math.atan2(y, x)) == pytest.approx(-60)
    # Neighbours are sqrt(3) * 32 apart on screen, like in the native frame.
    assert math.dist(g.screen_offset(0, 0), g.screen_offset(1, 0)) == pytest.approx(32 * math.sqrt(3))


def test_nearest_hex_inverts_screen_offset():
    for q, r in g.coordinates(7):
        x, y = g.screen_offset(q, r)
        assert g.nearest_hex(x + 5, y - 4) == (q, r)


def test_fit_calibration_recovers_a_known_board():
    truth = {'cx': 1234.5, 'cy': 987.25, 'scale': 7.3}
    centers = [g.source_center(q, r, truth) for q, r in g.coordinates(7)[::3]]
    cal, matches, rms = g.fit_calibration(centers, {'cx': 1200, 'cy': 1010, 'scale': 6.9})
    assert rms < 1e-6
    for key in truth:
        assert cal[key] == pytest.approx(truth[key])
    assert len(matches) == len(centers)


def test_tile_centre_maps_to_hex_centre_and_axes_are_rotated():
    cal = {'cx': 500, 'cy': 400, 'scale': 2}
    a, b, c, d, e, f = g.tile_affine(3, -2, cal, 62, 54)
    # Tile centre -> hex centre in the source.
    assert (a * 31 + b * 27 + c, d * 31 + e * 27 + f) == pytest.approx(g.source_center(3, -2, cal))
    # Tile +x (native +x) is turned +30 deg on screen.
    assert math.degrees(math.atan2(d, a)) == pytest.approx(30)
    assert math.hypot(a, d) == pytest.approx(2)  # 1 tile px = 1 native px here


def synthetic_board(radius, cal, size):
    """Every hex painted its own colour, drawn the way the artwork shows it."""
    img = Image.new('RGB', size, (0, 0, 0))
    d = ImageDraw.Draw(img)
    colours = {}
    for i, (q, r) in enumerate(g.coordinates(radius)):
        colour = (40 + (i * 37) % 200, 40 + (i * 91) % 200, 40 + (i * 53) % 200)
        colours[(q, r)] = colour
        x, y = g.source_center(q, r, cal)
        d.polygon(g.screen_hexagon(x, y, g.HEX_SIZE * cal['scale']), fill=colour)
    return img, colours


@pytest.mark.parametrize('board', ['legacy', 'v2'])
def test_every_tile_is_cut_from_its_own_hex(board):
    radius = g.BOARD_RADIUS[board]
    cal = {'cx': 900, 'cy': 800, 'scale': 2}
    src, colours = synthetic_board(radius, cal, (1800, 1600))
    w, h = 62, 54
    for (q, r), colour in colours.items():
        tile = slice_board.cut_tile(src, q, r, cal, w, h)
        # Inside the clip hexagon, well away from its edge, it is all this hex.
        for px, py in [(w / 2, h / 2), (w * 0.3, h * 0.5), (w * 0.7, h * 0.5),
                       (w * 0.4, h * 0.15), (w * 0.6, h * 0.85)]:
            got = tile.getpixel((int(px), int(py)))
            assert max(abs(a - b) for a, b in zip(got, colour)) <= 3, (q, r, px, py, got, colour)


def test_tile_aspect_matches_the_art_box():
    assert round(310 * g.ART_H / g.ART_W) == 270


def test_material_suggestions():
    assert slice_board.suggest_material(Image.new('RGB', (62, 54), (255, 90, 10))) == 'lava'
    assert slice_board.suggest_material(Image.new('RGB', (62, 54), (30, 190, 230))) == 'water'
    assert slice_board.suggest_material(Image.new('RGB', (62, 54), (150, 60, 220))) == 'magic'
    assert slice_board.suggest_material(Image.new('RGB', (62, 54), (120, 95, 70))) is None  # brown stone


def test_special_hexes_follow_board_layouts_rules():
    marks = slice_board.special_hexes('v2')
    assert [c for c, m in marks.items() if m == 'S'] == ['q0r-7', 'q7r-7', 'q7r0', 'q0r7', 'q-7r7', 'q-7r0']
    assert [c for c, m in marks.items() if m == 'H'] == ['q-6r3', 'q-3r-3', 'q3r-6', 'q6r-3', 'q3r3', 'q-3r6']


def test_template_then_slice_round_trip(tmp_path):
    path = str(tmp_path / 'template.png')
    slice_board.draw_template('legacy', path, 40)
    out = tmp_path / 'tiles'
    assert slice_board.main([path, '--board', 'legacy', '--calibration', path + '.calibration.json',
                             '--out', str(out), '--check-dir', str(tmp_path / 'check'),
                             '--width', '62']) == 0
    assert len(list(out.glob('*.webp'))) == 91
    assert (tmp_path / 'check' / 'preview.png').exists()


def test_template_calibration_matches_what_the_template_drew(tmp_path):
    import json
    path = str(tmp_path / 't.png')
    slice_board.draw_template('v2', path, 50)
    with open(path + '.calibration.json') as fh:
        drawn = json.load(fh)
    w, h = Image.open(path).size
    guessed = g.template_calibration(7, w, h)
    assert guessed['scale'] == pytest.approx(drawn['scale'], rel=1e-3)
    assert guessed['cx'] == pytest.approx(drawn['cx'], abs=0.5)
    assert guessed['cy'] == pytest.approx(drawn['cy'], abs=0.5)
