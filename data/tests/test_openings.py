"""The holes cut into building models for public doors, tried on small made-up fronts."""
import json
import sys
from collections import Counter
from pathlib import Path
from types import SimpleNamespace

import pytest

sys.path.insert(0, str(Path(__file__).parents[2] / "blender"))
openings = pytest.importorskip("kit.openings")
newell = openings.newell

# A door that looks south: across is x, out is z, and its sill is at 0.
DOOR = {"kind": "door", "x": 0, "y": 0, "z": 0, "ax": 0, "az": 1, "width": 2.4, "height": 2.5, "depth": 2.0}


def face(material, points):
    return (material, points, [(p[0], p[2]) for p in points], 0.0, 0.0, 0.5, None, False)


def box(material, x0, x1, y0, y1, z0, z1):
    a, b, c, d = (x0, z0), (x1, z0), (x1, z1), (x0, z1)
    up = lambda p, q: [(p[0], y0, p[1]), (q[0], y0, q[1]), (q[0], y1, q[1]), (p[0], y1, p[1])]
    level = lambda y, ring: [(x, y, z) for x, z in ring]
    sides = [up(d, c), up(c, b), up(b, a), up(a, d)]
    return [face(material, s) for s in (*sides, level(y1, (d, c, b, a)), level(y0, (a, b, c, d)))]


def front(top=6):
    return [face("glass#223344", [(-5, -1, 0), (5, -1, 0), (5, top, 0), (-5, top, 0)])]


@pytest.fixture
def cut(tmp_path, monkeypatch):
    def run(faces, change=openings.cut):
        file = tmp_path / "openings.json"
        file.write_text(json.dumps([DOOR]))
        monkeypatch.setattr(openings, "FILE", file)
        building = SimpleNamespace(faces=[[(-9, -9, -9), (9, 9, 9)]], mesh=SimpleNamespace(faces=faces), frames=Counter())
        doors = change(building)
        return building.mesh.faces, doors
    return run


def level(faces, x, z, up=True):
    """Heights of the level faces above or below a spot, highest first."""
    return sorted((f[1][0][1] for f in faces if (newell(f[1])[0][1] > 0.9 if up else newell(f[1])[0][1] < -0.9) and openings.inside([(p[0], p[2]) for p in f[1]], x, z)), reverse=True)


def test_helpers_face_outwards():
    faces = box("precast#aaaaaa", -1, 1, 0, 1, 0, 1)
    assert [round(newell(f[1])[0][k]) for f, k in zip(faces, (2, 0, 2, 0, 1, 1))] == [1, 1, -1, -1, 1, -1]


def test_a_step_that_stands_too_high_is_brought_down_to_the_sill(cut):
    faces, _ = cut(front() + box("precast#aaaaaa", -3, 3, -0.4, 0.08, 0, 1.4))
    for z in (0.1, 0.9, 1.3):
        assert level(faces, 0.1, z)[0] == pytest.approx(-0.005), z
        assert level(faces, 1.5, z)[0] == pytest.approx(0.08), z
    # The step has sides where it was cut, and nothing of it stands up in the way.
    sides = [f for f in faces for x in (-1.26, 1.26) if all(abs(p[0] - x) < 1e-6 for p in f[1])]
    assert sum(newell(f[1])[1] for f in sides) == pytest.approx(2 * 1.4 * 0.085, abs=1e-3)
    assert all(newell(f[1])[0][0] * f[1][0][0] < 0 for f in sides)
    assert not [f for f in faces if max(p[1] for p in f[1]) > 0 and min(abs(p[0]) for p in f[1]) < 1.19 and max(p[1] for p in f[1]) < 0.2 and abs(newell(f[1])[0][1]) < 0.1]


def test_a_low_step_and_a_threshold_do_not_share_a_plane_with_our_floor(cut):
    faces, _ = cut(front() + box("precast#aaaaaa", -2, 2, -0.4, -0.011, 0, 0.5) + box("metal#b4b6b6", -2, 2, -0.011, 0.013, 0, 0.1))
    assert level(faces, 0.1, 0.05) == [pytest.approx(-0.011)]
    faces, _ = cut(front() + box("precast#aaaaaa", -2, 2, -0.4, -0.001, 0, 0.5))
    assert level(faces, 0.1, 0.05) == [pytest.approx(-0.005)]


def test_the_middle_model_has_the_low_step_and_keeps_its_wall(cut):
    faces, _ = cut(front() + box("precast#aaaaaa", -3, 3, -0.4, 0.08, 0, 1.4), openings.lower)
    assert level(faces, 0.1, 0.9)[0] == pytest.approx(-0.005) and level(faces, 1.5, 0.9)[0] == pytest.approx(0.08)
    assert [f for f in faces if f[0].startswith("glass")] == front()


def test_nothing_hangs_before_the_frame_and_a_recess_keeps_its_ceiling(cut):
    # A recess 60 cm deep whose ceiling hangs at 2.22 m, under a wall that begins there.
    recess = [face("metal#4a4541", [(-3, 2.22, -0.6), (3, 2.22, -0.6), (3, 2.22, 0), (-3, 2.22, 0)])]
    wall = [face("brick#8a5a44", [(-5, 2.22, 0), (5, 2.22, 0), (5, 6, 0), (-5, 6, 0)])]
    glass = [face("glass#223344", [(-3, 0, -0.6), (3, 0, -0.6), (3, 2.22, -0.6), (-3, 2.22, -0.6)])]
    faces, doors = cut(recess + wall + glass)
    assert level(faces, 0.1, -0.3, up=False) == [pytest.approx(2.5)]
    assert level(faces, 1.5, -0.3, up=False) == [pytest.approx(2.22)]
    assert not [f for f in faces if any(abs(p[0]) < 1.19 and p[1] < 2.499 for p in f[1])]
    assert doors[0][2] == pytest.approx(0.606)
    # A band under the windows, 24 cm high and 10 cm thick, does not hang before the frame either.
    faces, _ = cut(front() + box("precast#aaaaaa", -5, 5, 2.14, 2.38, 0, 0.1))
    assert level(faces, 0.1, 0.05, up=False) == level(faces, 0.1, 0.05) == []


def test_a_canopy_over_the_door_stays(cut):
    canopy = box("metal#4a4541", -2, 2, 2.35, 2.6, 0, 1.5)
    faces, _ = cut(front() + canopy)
    assert level(faces, 0.1, 0.9, up=False) == [pytest.approx(2.35)]
    assert level(faces, 0.1, 0.9) == [pytest.approx(2.6)]


def test_a_roof_just_under_the_head_of_the_frame_stays_whole(cut):
    roof = [face("gravel#a2907a", [(-5, 2.49, 0), (5, 2.49, 0), (5, 2.49, -6), (-5, 2.49, -6)])]
    faces, _ = cut(front() + roof)
    assert level(faces, 0.1, -1) == [pytest.approx(2.49)]


def test_the_outer_wall_beside_a_door_at_a_corner_stays(cut):
    side = [face("glass#223344", [(1.05, 0, 0), (1.05, 0, -4), (1.05, 5, -4), (1.05, 5, 0)])]
    assert newell(side[0][1])[0][0] == 1
    faces, _ = cut(front() + side)
    assert side[0] in faces
    # A post in the way has four sides that face away, and goes.
    faces, _ = cut(front() + box("metal#4a4541", 0.9, 1.05, 0, 2.4, -0.1, 0.05))
    assert not [f for f in faces if f[0] == "metal#4a4541"]


def thin_corner():
    """A door beside a sharp corner: the wall behind it slants from 40 cm to 2.6 m inwards, and looks outdoors as well.
    A pane hangs 3 cm before that wall."""
    wall = lambda a, b: face("plastic#a81238", [(a[0], -1, a[1]), (b[0], -1, b[1]), (b[0], 6, b[1]), (a[0], 6, a[1])])
    outline = [(-9, 0), (1.6, 0), (-9, -9.8)]
    return [wall(a, b) for a, b in zip(outline, outline[1:] + outline[:1])] + [wall((0.56, -1.002), (-1.03, -2.472))]


def test_a_door_opens_no_wall_but_its_own(cut):
    before = thin_corner()
    assert [round(newell(f[1])[0][2], 1) for f in before] == [1, -0.7, 0, -0.7]
    faces, _ = cut(before)
    own, others = [[f for f in faces if (newell(f[1])[0][2] > 0.9) == front] for front in (True, False)]
    # Out of its own wall it takes the door with its frame, out of the others nothing.
    assert sum(newell(f[1])[1] for f in own) == pytest.approx(newell(before[0][1])[1] - 2.4 * 2.505, abs=0.01)
    assert all(f in others for f in before[1:])


def test_what_leans_against_a_house_or_stands_in_it_goes(cut):
    # A porch 1.5 m deep whose back leans against the house, and a counter behind the door.
    porch = box("glass#223344", -3, 3, -1, 3, -1.5, 0)
    house = box("brick#8a5a44", -9, 9, -1, 6, -9, -1.5)
    counter = box("wood#aa8866", -1, 1, 0, 1.1, -2.6, -2.2)
    faces, _ = cut(porch + house + counter)
    assert not [f for f in faces if min(p[1] for p in f[1]) < 1 and max(p[1] for p in f[1]) > 1.05 and max(p[2] for p in f[1]) < 0.1 and min(p[2] for p in f[1]) > -2.9
                and openings.inside([(p[0], p[1]) for p in f[1]], 0.1, 1.02)]


def test_the_frame_keeps_clear_of_bars_five_centimetres_thick(cut):
    _, doors = cut([face("glass#223344", [(-5, -1, -0.26), (5, -1, -0.26), (5, 6, -0.26), (-5, 6, -0.26)])])
    assert doors[0][:3] == [0, 0, 0.266]


def test_the_wall_reaches_the_frame_on_all_sides(cut):
    # A niche of 20 cm, narrower and lower than the hole, which takes the niche's own sides away.
    wall = [face("concrete#aaaaaa", p) for p in ([(-5, 0, 0), (-1, 0, 0), (-1, 5, 0), (-5, 5, 0)], [(1, 0, 0), (5, 0, 0), (5, 5, 0), (1, 5, 0)], [(-1, 2.4, 0), (1, 2.4, 0), (1, 5, 0), (-1, 5, 0)])]
    faces, doors = cut(wall + [face("metal#4a4541", [(-1, 0, -0.2), (1, 0, -0.2), (1, 2.4, -0.2), (-1, 2.4, -0.2)])])
    assert doors[0][2] == 0.206
    deep = 0.206 + 0.14  # To the back of the frame.
    for x in (-1.21, 1.21):
        sides = [f for f in faces if all(abs(p[0] - x) < 1e-6 for p in f[1])]
        assert sum(newell(f[1])[1] for f in sides) == pytest.approx(2.51 * deep, abs=0.02)
        assert max(p[1] for f in sides for p in f[1]) == pytest.approx(2.51)
        assert all(newell(f[1])[0][0] * x < 0 for f in sides)
    head = [f for f in faces if all(abs(p[1] - 2.51) < 1e-6 for p in f[1])]
    assert sum(newell(f[1])[1] for f in head) == pytest.approx(2.42 * deep, abs=0.01)
    assert sorted(round(p[0], 6) for f in head for p in f[1])[::len(head) * 4 - 1] == [-1.21, 1.21]
    assert all(newell(f[1])[0][1] < 0 for f in head)


def test_a_building_finds_the_doors_in_its_wall(tmp_path, monkeypatch):
    file = tmp_path / "openings.json"
    others = [{**DOOR, "x": 7}, {**DOOR, "z": 2}, {**DOOR, "az": -1}, {**DOOR, "kind": "passage"}]
    file.write_text(json.dumps([DOOR, *others]))
    monkeypatch.setattr(openings, "FILE", file)
    wall = SimpleNamespace(points=[(-2, 0), (5, 0)], normals=[(0, 1)], width=7, base=-1)
    assert openings.doors_on(wall) == [(2, 1)]


def test_a_wall_of_many_boards_is_cut_at_once(cut):
    boards = [face("wood#aa8866", [(-5, i / 20, 0), (5, i / 20, 0), (5, i / 20 + 0.05, 0), (-5, i / 20 + 0.05, 0)]) for i in range(-20, 120)]
    _, doors = cut(boards)
    assert doors[0][:2] == [0, 0]


def test_a_slanting_wall_reaches_a_frame_that_stands_before_it(cut):
    # From 40 cm behind the door's place on the left to 40 cm before it on the right, over the hole.
    faces, doors = cut([face("concrete#aaaaaa", [(-3.6, -1, -1.2), (3.6, -1, 1.2), (3.6, 5, 1.2), (-3.6, 5, -1.2)])])
    assert doors[0][2] == 0.006
    left = [f for f in faces if all(abs(p[0] + 1.21) < 1e-6 for p in f[1])]
    right = [f for f in faces if all(abs(p[0] - 1.21) < 1e-6 for p in f[1])]
    assert left and right and all(newell(f[1])[0][0] < 0 for f in left + right)
    assert min(p[2] for f in left for p in f[1]) == pytest.approx(-0.4) and max(p[2] for f in left for p in f[1]) >= -0.15
    assert max(p[2] for f in right for p in f[1]) == pytest.approx(0.4) and min(p[2] for f in right for p in f[1]) <= 0.05
