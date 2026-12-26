"""Plants stand in open ground, apart from each other, and inside the campus."""
import json
import sys
from pathlib import Path

import numpy as np
import shapely
from shapely import STRtree
from shapely.geometry import Polygon
from shapely.validation import make_valid

DATA = Path(__file__).parents[1]
sys.path.insert(0, str(DATA))
from fetch_trees import MAX_X, MAX_Z, MIN_X, MIN_Z, pieces  # noqa: E402

FILE = json.loads((DATA / "city/trees.json").read_text())
ROWS = np.array(FILE["rows"])
POINTS = shapely.points(ROWS[:, :2])
TREES = ROWS[:, 5] > 0


def inside(shapes):
    """How many plants stand inside any of the shapes."""
    return len(set(STRtree(pieces(shapes)).query(POINTS, predicate="within")[0]))


def test_columns():
    assert FILE["columns"] == ["x", "z", "kind", "height", "spread", "trunk"]
    assert ROWS[:, 2].min() >= 0 and ROWS[:, 2].max() < len(FILE["kinds"])
    assert ((ROWS[:, 0] >= MIN_X) & (ROWS[:, 0] <= MAX_X) & (ROWS[:, 1] >= MIN_Z) & (ROWS[:, 1] <= MAX_Z)).all()


def test_believable_sizes():
    trees = ROWS[TREES]
    assert 8000 < len(trees) < 20000
    assert trees[:, 3].min() > 1 and trees[:, 3].max() < 25
    assert trees[:, 5].max() <= 0.55


def test_no_plant_on_pavement():
    surfaces = json.loads((DATA / "city/surfaces.json").read_text())
    assert inside([make_valid(Polygon(s["rings"][0], s["rings"][1:])) for s in surfaces]) == 0


def test_no_plant_in_a_building():
    buildings = json.loads((DATA / "city/buildings.json").read_text())
    faces = [make_valid(Polygon([(x, z) for x, _, z in f])) for b in buildings for f in b["faces"]]
    assert inside([f for f in faces if f.area > 0.01]) == 0


def test_trunks_keep_apart():
    points = POINTS[TREES]
    tree = STRtree(points)
    a, b = tree.query(points, predicate="dwithin", distance=1.45)
    assert (a == b).all()


def test_letters_at_hnsc_stay_in_view():
    letters = shapely.LineString([(47, -6), (36.5, 0.5)])
    assert shapely.distance(POINTS, letters).min() > 1.5
