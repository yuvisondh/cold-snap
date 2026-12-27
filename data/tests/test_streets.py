"""Street things must stand clear of buildings, roads and walking routes."""
import json
import sys
from pathlib import Path

import numpy as np
import pytest
from shapely import STRtree, contains_xy, make_valid, prepare, union_all
from shapely.geometry import LineString, Point, Polygon, box

sys.path.insert(0, str(Path(__file__).parent.parent))
import lay_ground  # noqa: E402

DATA = Path(__file__).parent.parent
CITY = json.loads((DATA / "city" / "streets.json").read_text())
MAPPED = json.loads((DATA / "osm" / "streets.json").read_text())
PATHS = json.loads((DATA / "osm" / "paths.json").read_text())
# Clear space around the middle of each kind, metres.
RADIUS = {"rack": 0.5, "picnic": 0.75, "monolith": 0.3, "shelter": 0.6, "utility": 0.7, "planter": 0.5}


def area(name):
    shapes = []
    for rings in CITY.get(name) or MAPPED[name]:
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


def test_walks_are_paved():
    """Where the map has a walk in the middle of campus, the ground is paved, not lawn."""
    clear, built = area("clear"), area("built")
    core = box(-300, -300, 250, 300)
    prepare(core)
    length = bare = 0
    for e in PATHS["edges"]:
        if e["kind"] != "outdoor" or e["on"] not in ("path", "plaza") or e.get("layer") or e.get("up"):
            continue
        a, b = PATHS["nodes"][e["a"]], PATHS["nodes"][e["b"]]
        line = LineString([(a["x"], a["z"]), *e.get("pts", []), (b["x"], b["z"])])
        if core.contains(line):
            spots = [line.interpolate(s) for s in range(int(line.length) + 1)]
            length += len(spots)
            bare += sum(not clear.contains(p) and not built.contains(p) for p in spots)
    assert length > 5000 and bare < 0.03 * length, (bare, length)


def test_ponds_lie_below_their_banks_and_stay_free():
    terrain = json.loads((DATA / "city" / "terrain.json").read_text())
    measured = np.fromfile(DATA / "city" / "terrain.bin", "<u2").reshape(terrain["rows"], terrain["cols"]) * terrain["scale"] + terrain["base"]
    lift = {i: y for i, y in MAPPED["lift"]}
    assert len(MAPPED["pools"]) == 2
    for pool in MAPPED["pools"]:
        ring = Polygon(list(zip(pool["p"][::2], pool["p"][1::2])))
        for i, y in lift.items():
            row, col = divmod(i, terrain["cols"])
            spot = Point(terrain["x"] + col * terrain["cell"], terrain["z"] + row * terrain["cell"])
            if ring.distance(spot) < 2:
                assert pool["y"] + 0.25 < y <= measured[row - 4 : row + 5, col - 4 : col + 5].max()
        assert not [t for t in THINGS if ring.buffer(0.3).contains(Point(t["x"], t["z"]))]
        assert not [l for l in MAPPED["lamps"] if ring.buffer(0.3).contains(Point(l[:2]))]


def test_snow_heaps_leave_every_walk_free():
    nodes = PATHS["nodes"]
    walks = STRtree([LineString([(nodes[e["a"]]["x"], nodes[e["a"]]["z"]), *e.get("pts", []), (nodes[e["b"]]["x"], nodes[e["b"]]["z"])])
                     for e in PATHS["edges"] if e["kind"] != "indoor" and e["on"] not in ("road", "parking")])
    # In a deep winter a heap reaches 1.2 times its size.
    blocked = [h for h in CITY["heaps"] if len(walks.query(Point(h[:2]).buffer(h[2] * 1.2), "intersects"))]
    assert not blocked, blocked[:5]
    assert len(CITY["heaps"]) > 80


def test_courts_drain_and_walks_have_manholes(road, built):
    clear, lanes, walls = area("clear"), road.buffer(0.3), built.buffer(0.5)
    for shape in (lanes, walls):
        prepare(shape)
    for name, least in (("drains", 30), ("manholes", 60)):
        off_road = [r for r in CITY[name] if not lanes.contains(Point(r[:2]))]
        assert len(off_road) > least, name
        wrong = [r for r in off_road if walls.contains(Point(r[:2])) or not clear.contains(Point(r[:2]).buffer(0.3))]
        assert not wrong, (name, wrong[:5])


def test_every_public_door_stands_on_paving_joined_to_the_walks(built):
    """2.5 m deep and 0.6 m wider than the frame on each side, with a way to the walks of the campus, which are 1.2 m wide or more."""
    clear = area("clear")
    outdoors = built.difference(lay_ground.outdoors())
    prepare(outdoors)
    walks = max(clear.buffer(-0.58).geoms, key=lambda g: g.area)
    short, lonely, count = [], [], 0
    for d in lay_ground.public_doors():
        out = Point(d["x"] + d["ax"] * 1.6, d["z"] + d["az"] * 1.6)
        if outdoors.contains(out):
            continue  # A door between two joined buildings.
        count += 1
        apron = lay_ground.before(d, 0.05, 2.5, d["width"] / 2 + 0.6).difference(outdoors)
        name = (d["place"], d["x"], d["z"])
        if apron.intersection(clear).area < 0.95 * apron.area:
            short.append((*name, round(apron.intersection(clear).area / apron.area, 2)))
        if walks.distance(out) > 0.6:
            lonely.append((*name, round(walks.distance(out), 1)))
    assert count > 110
    assert not short, short
    assert not lonely, lonely


def ramp_walls():
    """Upright sides of all ramps. Left of a way going along (dx, dz) is (dz, -dx)."""
    out = []
    for r in MAPPED["ramps"]:
        at = list(zip(r["p"][::2], r["p"][1::2]))
        for i, (a, b) in enumerate(zip(at, at[1:])):
            long = Point(a).distance(Point(b))
            dx, dz = (b[0] - a[0]) / long, (b[1] - a[1]) / long
            for rim, o in ((r["l"], r["w"] / 2 + 0.15), (r["r"], -r["w"] / 2 - 0.15)):
                if max(rim[i] - r["f"][i], rim[i + 1] - r["f"][i + 1]) > 0.35:
                    out.append(LineString([(a[0] + dz * o, a[1] - dx * o), (b[0] + dz * o, b[1] - dx * o)]))
    return union_all(out)


def test_no_public_door_opens_onto_the_wall_of_a_ramp():
    walls = ramp_walls()
    assert walls.length > 150
    doors = [d for d in json.loads((DATA / "osm" / "openings.json").read_text()) if d["kind"] == "door"]
    met = [(d["place"], round(d["x"]), round(d["z"])) for d in doors
           if LineString([(d["x"] + d["ax"] * o, d["z"] + d["az"] * o) for o in (0.3, 4)]).intersects(walls)]
    assert not met, met


def ground_at(x, z):
    """Height of the bare ground as the page smooths it (web/src/streets/heights.ts), with the lifted points."""
    meta = json.loads((DATA / "city" / "terrain.json").read_text())
    grid = np.fromfile(DATA / "city" / "terrain.bin", "<u2").reshape(meta["rows"], meta["cols"]) * meta["scale"] + meta["base"]
    for i, y in MAPPED["lift"]:
        grid.flat[i] = y
    u, v = (x - meta["x"]) / meta["cell"], (z - meta["z"]) / meta["cell"]
    c, r = np.floor(u).astype(int), np.floor(v).astype(int)
    part = lambda t: [(1 - t) ** 3 / 6, (3 * t**3 - 6 * t * t + 4) / 6, (-3 * t**3 + 3 * t * t + 3 * t + 1) / 6, t**3 / 6]  # noqa: E731
    across, down = part(u - c), part(v - r)
    return sum(down[j] * across[i] * grid[r + j - 1, c + i - 1] for i in range(4) for j in range(4))


def test_paving_does_not_climb_walls(built):
    """The survey runs through walls and bends the ground at them. Paving 1.5 m from a wall may lie 0.3 m below its foot at most."""
    clear, outdoors = area("clear"), built.difference(lay_ground.outdoors())
    steps = union_all([LineString(list(zip(s["p"][::2], s["p"][1::2]))).buffer(s["w"] / 2 + 0.5) for s in MAPPED["steps"]])
    for shape in (outdoors, steps):
        prepare(shape)
    spots = []
    for p in lay_ground.pieces(outdoors, 1):
        for ring in (p.exterior, *p.interiors):
            s = np.arange(0.5, ring.length, 1.0)
            a, q, b = (np.array([ring.interpolate(v + o).coords[0] for v in s]).reshape(-1, 2) for o in (-0.2, 0, 0.2))
            n = np.stack([(b - a)[:, 1], (a - b)[:, 0]], 1) / np.maximum(np.hypot(*(b - a).T), 0.01)[:, None]
            spots += [np.hstack([q + n * k * o for o in (0.15, 0.8, 1.5)]) for k in (1, -1)]
    spots = np.vstack(spots)
    spots = spots[(np.abs(spots[:, 0] + 325) < 915) & (np.abs(spots[:, 1] - 51) < 789)]
    foot, half, far = spots[:, :2], spots[:, 2:4], spots[:, 4:]
    keep = ~contains_xy(outdoors, *foot.T) & ~contains_xy(outdoors, *far.T) & contains_xy(clear, *half.T) & contains_xy(clear, *far.T) & ~contains_xy(steps, *foot.T)
    foot, far = foot[keep], far[keep]
    assert len(foot) > 8000
    rise = ground_at(*foot.T) - ground_at(*far.T)
    high = [(*np.round(foot[i]).astype(int).tolist(), round(float(rise[i]), 2)) for i in np.argsort(-rise) if rise[i] > 0.3]
    # What is left are real slopes beside a wall, and the loading ramp of MacEwan Hall around (-375, 59).
    assert len(high) < 45, high
    assert rise.max() < 0.9, high[:5]
    assert not [h for h in high if 62 < h[0] < 126 and 62 < h[1] < 132], high
