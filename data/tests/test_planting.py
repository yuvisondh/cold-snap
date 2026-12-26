"""Plants placed from photos stand in open ground, and nothing the City data guessed is left where photos show otherwise."""
import json
from pathlib import Path

import shapely
from shapely import STRtree
from shapely.geometry import LineString, Polygon
from shapely.validation import make_valid

DATA = Path(__file__).parents[1]
CITY = json.loads((DATA / "city/trees.json").read_text())
FILE = json.loads((DATA / "osm/planting.json").read_text())
GROUND = json.loads((DATA / "osm/ground.json").read_text())
ROWS = FILE["rows"]
GONE = set(FILE["gone"])
LEFT = [r for i, r in enumerate(CITY["rows"]) if i not in GONE]


def points(rows):
    return shapely.points([r[:2] for r in rows])


def inside(shapes, rows):
    """How many plants stand inside any of the shapes."""
    return len(set(STRtree(shapes).query(points(rows), predicate="within")[0]))


def areas(name):
    return [make_valid(Polygon(r[0], r[1:])) for r in GROUND[name]]


def test_rows_fit_the_city_file():
    assert FILE["columns"][:6] == CITY["columns"]
    assert all(0 <= r[2] < CITY["kinds"].index("boulder") for r in ROWS)
    assert FILE["gone"] == sorted(GONE) and FILE["gone"][-1] < len(CITY["rows"])


def test_none_in_a_building():
    buildings = json.loads((DATA / "city/buildings.json").read_text())
    faces = [make_valid(Polygon([(x, z) for x, _, z in f])) for b in buildings for f in b["faces"]]
    assert inside([f for f in faces if f.area > 0.01], ROWS) == 0


def test_none_on_the_new_walks():
    paved = areas("walks") + [make_valid(Polygon(p["rings"][0], p["rings"][1:])) for p in GROUND["pavers"]]
    assert inside(paved, LEFT) == 0
    assert inside(paved, ROWS) == 0


def test_no_spruce_left_on_the_prairie():
    needles = [CITY["kinds"].index(k) for k in ("spruce", "bluespruce", "pine")]
    assert inside(areas("prairie"), [r for r in LEFT if r[2] in needles]) == 0


def test_trunks_keep_apart():
    trunks = points([r for r in [*LEFT, *ROWS] if r[5] > 0])
    a, b = STRtree(trunks).query(trunks, predicate="dwithin", distance=1.4)
    assert (a == b).all()


def test_letters_at_hnsc_stay_in_view():
    letters = LineString([(47, -6), (36.5, 0.5)])
    for row, point in zip(ROWS, points(ROWS)):
        assert point.distance(letters) > (0.5 if row[3] < 0.5 else 1.5)


def test_hedges_are_clear():
    """The mapped hedges cross no building, and nothing else that grows low stands in them."""
    lines = [LineString(h) for h in FILE["hedges"]]
    assert len(lines) == 16
    buildings = json.loads((DATA / "city/buildings.json").read_text())
    faces = [make_valid(Polygon([(x, z) for x, _, z in f])) for b in buildings for f in b["faces"]]
    assert len(STRtree(faces).query([h.buffer(0.5) for h in lines], predicate="intersects")[0]) == 0
    assert inside([h.buffer(1.4) for h in lines], [r for r in LEFT if r[5] == 0]) == 0
