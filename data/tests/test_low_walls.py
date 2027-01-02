"""The walls that stop somebody are the ones the models draw."""
import gzip
import hashlib
import json
import math
import sys
from pathlib import Path

import numpy as np
import pytest
from shapely import box, union_all
from shapely.geometry import LineString

ROOT = Path(__file__).parents[2]
sys.path.insert(0, str(ROOT / "data"))
from low_walls import BEFORE, HALF, STEP, Ground, doorways  # noqa: E402

FRONTS = json.loads((ROOT / "data/campus/fronts.json").read_text())
MODELS = ROOT / "web/public/models"
WALLS = FRONTS["walls"]


@pytest.mark.skipif(not (MODELS / "index.json").exists(), reason="models are built on each machine")
def test_made_from_the_models_of_today():
    models = json.loads((MODELS / "index.json").read_text())
    assert FRONTS["shapes"] == {s: m["id"] for m in models for s in m["shapes"]} | {"1371864": "STATION"}
    now = {m["id"]: hashlib.sha256(gzip.decompress((MODELS / f"{m['id']}-0.glb.gz").read_bytes())).hexdigest()[:8] for m in models}
    changed = [k for k in now if FRONTS["models"].get(k) != now[k]]
    assert not changed, "run node data/cut_models.mjs and data/low_walls.py"


def test_walls_are_whole():
    for shape, x1, z1, x2, z2, low, high in WALLS:
        assert shape in FRONTS["shapes"]
        assert 0.1 < math.hypot(x2 - x1, z2 - z1) < 200
        assert 0.02 < high - low < 12


def test_every_door_is_open():
    """Nobody meets one of these walls on the way through the middle of a door."""
    a, b = np.array([w[1:3] for w in WALLS]), np.array([w[3:5] for w in WALLS])
    low, high = np.array([w[5:7] for w in WALLS]).T
    shut = []
    for d in json.loads((ROOT / "data/osm/openings.json").read_text()):
        at, axis = np.array([d["x"], d["z"]]), np.array([d["ax"], d["az"]])
        p, q = at + axis * 0.5, at - axis * 0.5
        for side in (-0.4, 0, 0.4):
            shift = np.array([-axis[1], axis[0]]) * side
            cross = lambda u, v, w: (v[..., 0] - u[..., 0]) * (w[..., 1] - u[..., 1]) - (v[..., 1] - u[..., 1]) * (w[..., 0] - u[..., 0])
            s, t = np.broadcast_to(p + shift, a.shape), np.broadcast_to(q + shift, a.shape)
            met = (cross(s, t, a) * cross(s, t, b) < 0) & (cross(a, b, s) * cross(a, b, t) < 0) & (low < d["y"] + 1.5) & (high > d["y"] + 0.5)
            shut += [(d["id"], d["place"], WALLS[k]) for k in np.flatnonzero(met)]
    assert not shut


@pytest.mark.skipif(not (ROOT / "data/raw/fronts.json").exists(), reason="made by data/cut_models.mjs")
def test_no_wall_is_lost_behind_a_low_step():
    """People get over what ends less than a metre above the ground, so the glass behind it has to be there too."""
    ground_at = Ground()
    a, b = np.array([w[1:3] for w in WALLS]), np.array([w[3:5] for w in WALLS])
    drawn = {k: np.array(m["faces"]) for k, m in json.loads((ROOT / "data/raw/fronts.json").read_text()).items()}
    openings = json.loads((ROOT / "data/osm/openings.json").read_text())
    lost = []
    for (shape, *_, low, high), p, q in zip(WALLS, a, b):
        middle, d = (p + q) / 2, (q - p) / np.linalg.norm(q - p)
        n = np.array([d[1], -d[0]])
        ground = ground_at([middle + n * 0.6])[1][0]
        if high > ground + STEP or np.linalg.norm(q - p) < 1:
            continue
        near = [d for d in openings if math.hypot(d["x"] - middle[0], d["z"] - middle[1]) < 8]
        half = np.linalg.norm(q - p) / 2
        if any(u0 < half < u1 and foot < ground + 1 < top for u0, u1, foot, top in doorways(np.array([*p, *q]), near)):
            continue  # The sill of an opening.
        # Full walls of the model within 0.6 m behind the middle of the step.
        f = drawn[FRONTS["shapes"][shape]]
        u = (f[:, 0:2] - middle) @ d, (f[:, 2:4] - middle) @ d
        back = (f[:, 0:2] - middle) @ n
        full = f[(np.minimum(*u) < 0) & (np.maximum(*u) > 0) & (back < 0) & (back > -0.6) & (f[:, 5] > ground + 1.6) & (f[:, 4] < ground + 0.8)]
        inward = LineString([middle, middle - n * 0.7])
        around = [w for w in WALLS if w[6] > ground + 1.6 and abs(w[1] + w[3] - 2 * middle[0]) < abs(w[1] - w[3]) + 3 and abs(w[2] + w[4] - 2 * middle[1]) < abs(w[2] - w[4]) + 3]
        if len(full) and not any(inward.distance(LineString([w[1:3], w[3:5]])) < 0.15 for w in around):
            lost.append((FRONTS["shapes"][shape], *middle.round(1), round(high - ground, 2)))
    assert not lost


@pytest.mark.skipif(not (ROOT / "data/raw/fronts.json").exists(), reason="made by data/cut_models.mjs")
def test_no_low_row_where_the_model_draws_a_high_wall():
    """Where the model's wall is whole from the foot up, its row may not end at the height of a step."""
    drawn = {k: np.array(m["faces"]) for k, m in json.loads((ROOT / "data/raw/fronts.json").read_text()).items()}
    rows = np.array([w[1:] for w in WALLS])

    def on_line(lines, p, d, off):
        """What lies within `off` of the line through p, as stretches along it, a metre wide."""
        u, v = lines[:, 0:2] - p, lines[:, 2:4] - p
        n = np.array([d[1], -d[0]])
        near = (np.abs(u @ n) <= off) & (np.abs(v @ n) <= off) & (np.abs(u @ d - v @ d) > 0.01)
        return union_all([box(min(a, b), 0, max(a, b), 1) for a, b in zip(u[near] @ d, v[near] @ d)])

    lost = []
    for shape, *line, low, high in WALLS:
        if high - low > STEP or FRONTS["shapes"][shape] not in drawn:
            continue
        p, q = np.array(line[:2]), np.array(line[2:])
        m = np.linalg.norm(q - p)
        f = drawn[FRONTS["shapes"][shape]]
        whole = on_line(f[(f[:, 5] - f[:, 4] > 2.5) & (f[:, 4] < high + 0.3) & (f[:, 5] > high + 1)], p, (q - p) / m, BEFORE)
        kept = on_line(rows[(rows[:, 5] - rows[:, 4] > STEP) & (rows[:, 5] > high + 0.5) & (rows[:, 4] < high + 0.5)], p, (q - p) / m, 0.5)
        bare = whole.intersection(box(0, 0, m, 1)).difference(kept)
        widest = max((g.area for g in getattr(bare, "geoms", [bare])), default=0)
        if widest > 2 * HALF:
            lost.append((FRONTS["shapes"][shape], *line, low, high, round(widest, 1)))
    assert not lost
