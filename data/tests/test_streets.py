"""Street things must stand clear of buildings, roads and walking routes."""
import json
from pathlib import Path

import pytest
from shapely import STRtree, make_valid, prepare, union_all
from shapely.geometry import LineString, Point, Polygon

DATA = Path(__file__).parent.parent
CITY = json.loads((DATA / "city" / "streets.json").read_text())
MAPPED = json.loads((DATA / "osm" / "streets.json").read_text())
PATHS = json.loads((DATA / "osm" / "paths.json").read_text())
# Clear space around the middle of each kind, metres.
RADIUS = {"rack": 0.5, "picnic": 0.75, "monolith": 0.3, "shelter": 0.6, "utility": 0.7, "planter": 0.5}


def area(name):
    shapes = []
    for rings in CITY[name]:
        outline, *holes = [list(zip(r[::2], r[1::2])) for r in rings]
        shapes.append(make_valid(Polygon(outline, holes)))
    whole = union_all(shapes)
    prepare(whole)
    return whole


@pytest.fixture(scope="module")
def road():
    return area("low")


@pytest.fixture(scope="module")
def built():
    return area("built")


@pytest.fixture(scope="module")
def routes():
    nodes = PATHS["nodes"]
    lines = []
    for e in PATHS["edges"]:
        if e["kind"] == "outdoor":
            a, b = nodes[e["a"]], nodes[e["b"]]
            lines.append(LineString([(a["x"], a["z"]), *e.get("pts", []), (b["x"], b["z"])]))
    return STRtree(lines)


THINGS = [t for t in MAPPED["things"] if t["k"] != "bollard"]


def test_things_stand_outside_buildings(built):
    inside = [t for t in THINGS if built.intersects(Point(t["x"], t["z"]).buffer(RADIUS.get(t["k"], 0.2)))]
    assert not inside, inside[:5]


def test_things_stand_off_roads(road):
    on_road = [t for t in THINGS if road.contains(Point(t["x"], t["z"]))]
    assert not on_road, on_road[:5]


def test_things_leave_routes_free(routes):
    blocking = [t for t in THINGS if len(routes.query(Point(t["x"], t["z"]), predicate="dwithin", distance=0.5))]
    assert not blocking, blocking[:5]


def test_lamps_stand_off_roads_and_buildings(road, built):
    lamps = [Point(l[:2]) for l in CITY["lamps"] + MAPPED["lamps"]]
    assert len(lamps) > 600
    # City poles are surveyed; a few stand on the edge of a surveyed surface.
    lanes = road.buffer(-0.5)
    prepare(lanes)
    assert sum(lanes.contains(p) for p in lamps) <= 0.02 * len(lamps)
    assert not [p for p in lamps if built.contains(p)]


def test_stalls_lie_on_asphalt(road, built):
    assert len(CITY["stalls"]) > 3000
    for x, z, _ in CITY["stalls"]:
        assert road.contains(Point(x, z)) and not built.contains(Point(x, z))


def test_stalls_are_parallel_and_evenly_spaced():
    points = [Point(x, z) for x, z, _ in CITY["stalls"]]
    tree = STRtree(points)
    left, right = tree.query(points, predicate="dwithin", distance=3)
    for i, j in zip(left, right):
        if i < j:
            assert (CITY["stalls"][i][2] - CITY["stalls"][j][2]) % 180 in (0, 180)
            assert abs(points[i].distance(points[j]) - 2.65) < 0.06


def test_no_stall_stands_on_a_lamp():
    stalls = STRtree([Point(x, z) for x, z, _ in CITY["stalls"]])
    assert not [l for l in CITY["lamps"] if len(stalls.query(Point(l[:2]), predicate="dwithin", distance=1.3))]


def test_curbs_drop_at_crossings():
    lowered = sum(1 for c in MAPPED["curbs"] if min(c[2::3]) < 0.2)
    assert len(MAPPED["curbs"]) > 400 and lowered > 100
    assert all(0 <= v <= 1 for c in MAPPED["curbs"] for v in c[2::3])


def test_cut_outs_lie_inside_buildings(built):
    inside = area("inside")
    assert built.buffer(0.2).contains(inside)
    assert 0.5 < inside.area / built.area < 0.98
