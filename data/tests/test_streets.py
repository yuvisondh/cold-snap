"""Street things must stand clear of buildings, roads and walking routes."""
import functools
import json
import sys
from pathlib import Path

import numpy as np
import pytest
from shapely import STRtree, contains_xy, make_valid, prepare, union_all
from shapely.geometry import LineString, Point, Polygon, box

sys.path.insert(0, str(Path(__file__).parent.parent))
import fetch_streets  # noqa: E402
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


def test_nobody_parks_or_ploughs_on_sports_courts():
    courts = union_all([Polygon(t["points"]) for t in json.loads((DATA / "osm" / "street.json").read_text()) if t["kind"] == "leisure=pitch" and len(t["points"]) > 3])
    prepare(courts)
    for kind in ("stalls", "potholes", "heaps"):
        assert not [p for p in CITY[kind] if contains_xy(courts, *p[:2])], kind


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


def curb_pieces():
    """Every straight piece of a curb, with its share of the full height at both ends."""
    rows = [(c[i:i + 2], c[i + 3:i + 5], c[i + 2], c[i + 5]) for c in MAPPED["curbs"] for i in range(0, len(c) - 3, 3)]
    return [LineString([a, b]) for a, b, _, _ in rows if a != b], [(f, g) for a, b, f, g in rows if a != b]


def test_no_curb_stands_across_a_mapped_road():
    """Cars and wheelchairs roll through. Only aisles whose line cuts the corner of an island of lawn may meet a curb."""
    pieces, shares = curb_pieces()
    tree, clear, nodes, wrong = STRtree(pieces), area("clear"), PATHS["nodes"], []
    for e in PATHS["edges"]:
        if e["on"] not in ("road", "parking") or e["kind"] == "indoor" or e.get("layer"):
            continue
        a, b = nodes[e["a"]], nodes[e["b"]]
        points = [(a["x"], a["z"]), *map(tuple, e.get("pts", [])), (b["x"], b["z"])]
        for part in (LineString(pair) for pair in zip(points, points[1:]) if pair[0] != pair[1]):
            for i in tree.query(part, "crosses"):
                (ax, az), (bx, bz) = pieces[i].coords
                (px, pz), (qx, qz) = part.coords
                turn = abs((bx - ax) * (qz - pz) - (bz - az) * (qx - px)) / pieces[i].length / part.length
                spot = pieces[i].intersection(part)
                share = np.interp(pieces[i].project(spot), [0, pieces[i].length], shares[i])
                lawn = not all(contains_xy(clear, spot.x + s * (qx - px) / part.length, spot.y + s * (qz - pz) / part.length) for s in (-1, 1))
                if turn > 0.55 and share > 0.2 and not (e["on"] == "parking" and lawn):
                    wrong.append((round(spot.x, 1), round(spot.y, 1), e["on"]))
    assert not wrong, (len(wrong), wrong[:8])


def test_curbs_stand_beside_strips_of_lawn():
    """A strip of lawn between a road and a parking lot is no driveway."""
    pieces, shares = curb_pieces()
    i = STRtree(pieces).nearest(Point(-346.7, -203))
    assert pieces[i].distance(Point(-346.7, -203)) < 1 and min(shares[i]) == 1


def test_cut_outs_lie_inside_buildings(built):
    inside = area("inside")
    # Except for the halls of a few models that stand outside the City's outline.
    halls = union_all([lay_ground.before(d, -3.1, -0.2, d["width"] / 2 + 0.6) for d in lay_ground.public_doors()])
    assert built.buffer(0.2).contains(inside.difference(halls))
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
                     for e in PATHS["edges"] if e["kind"] != "indoor"])
    # In a deep winter a heap reaches 1.2 times its size.
    blocked = [h for h in CITY["heaps"] if len(walks.query(Point(h[:2]).buffer(h[2] * 1.2), "intersects"))]
    assert not blocked, blocked[:5]
    assert len(CITY["heaps"]) > 60


def test_walking_lines_beside_the_paving_have_a_trodden_track():
    """Where a line leaves the paving, feet wear a track through grass and snow."""
    nodes, steps = PATHS["nodes"], []
    for e in PATHS["edges"]:
        if e["kind"] == "outdoor" and e["on"] != "bridge":
            line = LineString([(nodes[e["a"]]["x"], nodes[e["a"]]["z"]), *e.get("pts", []), (nodes[e["b"]]["x"], nodes[e["b"]]["z"])])
            steps += [line.interpolate(at).coords[0] for at in np.arange(0.5, line.length, 2.0)]
    steps = np.array(steps)
    paving = area("clear").buffer(1)
    prepare(paving)
    off = steps[~contains_xy(paving, *steps.T)]
    worn = STRtree([LineString(list(zip(t[1::2], t[2::2]))).buffer(t[0] + 0.1) for t in MAPPED["trodden"]])
    lonely = [tuple(p.round(1)) for p in off if not len(worn.query(Point(p), "intersects"))]
    assert len(off) > 500
    assert not lonely, (len(lonely), lonely[:9])


def test_courts_drain_and_walks_have_manholes(road, built):
    clear, lanes, walls = area("clear"), road.buffer(0.3), built.buffer(0.5)
    for shape in (lanes, walls):
        prepare(shape)
    for name, least in (("drains", 30), ("manholes", 60)):
        off_road = [r for r in CITY[name] if not lanes.contains(Point(r[:2]))]
        assert len(off_road) > least, name
        wrong = [r for r in off_road if walls.contains(Point(r[:2])) or not clear.contains(Point(r[:2]).buffer(0.3))]
        assert not wrong, (name, wrong[:5])


def test_no_strip_of_lawn_is_too_narrow_to_mow():
    """Two surveys leave gaps between walks that belong together: 252 of them, 890 m2, before they were paved."""
    assert lay_ground.strips(lay_ground.kinds()).area < 40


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
                if max(rim[i] - r["f"][i], rim[i + 1] - r["f"][i + 1]) > 0.4:
                    out.append(LineString([(a[0] + dz * o, a[1] - dx * o), (b[0] + dz * o, b[1] - dx * o)]))
    return union_all(out)


def test_no_public_door_opens_onto_the_wall_of_a_ramp():
    walls = ramp_walls()
    assert walls.length > 150
    doors = [d for d in json.loads((DATA / "osm" / "openings.json").read_text()) if d["kind"] == "door"]
    met = [(d["place"], round(d["x"]), round(d["z"])) for d in doors
           if LineString([(d["x"] + d["ax"] * o, d["z"] + d["az"] * o) for o in (0.3, 4)]).intersects(walls)]
    assert not met, met


@functools.cache
def grid_points():
    """The City's heights with the lifted points."""
    meta = json.loads((DATA / "city" / "terrain.json").read_text())
    grid = np.fromfile(DATA / "city" / "terrain.bin", "<u2").reshape(meta["rows"], meta["cols"]) * meta["scale"] + meta["base"]
    for i, y in MAPPED["lift"]:
        grid.flat[i] = y
    return meta, grid


def ground_at(x, z):
    """Height of the bare ground as the page smooths it (web/src/streets/heights.ts), with the lifted points."""
    meta, grid = grid_points()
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
    # What is left are real slopes beside a wall. The lane between the Olympic Oval and Kinesiology B is one between walls.
    high = [h for h in high if not (-381 < h[0] < -369 and 56 < h[1] < 64)]
    # A pocket over the eastern court of Murray Fraser Hall. It lies under the paving of the plaza: nobody stands on the ground there.
    high = [h for h in high if not (107 < h[0] < 112 and 95 < h[1] < 100)]
    assert len(high) < 45, high
    assert high[0][2] < 0.9, high[:5]
    assert not [h for h in high if 62 < h[0] < 126 and 62 < h[1] < 132], high


def test_the_plaza_meets_the_west_door_of_professional_faculties():
    """Half a metre to 7 m out and as wide as the door the ground stays within a step below the floor."""
    door = next(d for d in lay_ground.public_doors() if d["place"] == "PF" and d["x"] < 100)
    out, side = (v.ravel() for v in np.meshgrid(np.arange(0.2, 7, 0.4), np.arange(-1.5, 1.6, 0.5)))
    ground = ground_at(door["x"] + door["ax"] * out - door["az"] * side, door["z"] + door["az"] * out + door["ax"] * side)
    assert ground.max() < door["y"] + 0.02 and ground.min() > door["y"] - 0.5
    assert ground[out < 1.5].min() > door["y"] - 0.2


def test_the_ground_stays_under_the_plaza_that_the_models_draw():
    """No lawn or paving looks through the plaza of Murray Fraser Hall and the terrace of Professional Faculties. On the walks
    over them the ground is less than half a metre lower, which is how the page knows that people walk on the floor there."""
    outline, floor = fetch_streets.plaza()
    x, z = (v.ravel() for v in np.meshgrid(np.arange(60, 130, 0.25), np.arange(60, 135, 0.25)))
    on = contains_xy(outline.buffer(-0.02), x, z)
    x, z = x[on], z[on]
    assert len(x) > 20000
    assert (ground_at(x, z) - floor(x, z)).max() < 0
    assert outline.buffer(-0.4).difference(area("inside")).area < 1
    for e in PATHS["edges"]:
        if e["kind"] != "outdoor":
            continue
        ends = [PATHS["nodes"][e[k]] for k in "ab"]
        line = LineString([(ends[0]["x"], ends[0]["z"]), *e.get("pts", []), (ends[1]["x"], ends[1]["z"])]).intersection(outline.buffer(-0.5))
        for q in (line.interpolate(m) for m in np.arange(0, line.length, 0.5)):
            below = floor(q.x, q.y) - ground_at(np.array(q.x), np.array(q.y))
            assert below < 0.48 or below > 2.5, (e["a"], e["b"], q, below)  # or else a storey below


def test_parked_cars_stand_on_even_ground():
    x, z, heading = np.array(CITY["stalls"]).T
    inner = (np.abs(x + 324) < 916) & (np.abs(z - 52) < 788)
    x, z, dx, dz = x[inner], z[inner], np.sin(np.radians(heading[inner])), -np.cos(np.radians(heading[inner]))
    wheels = [ground_at(x + dx * a - dz * b, z + dz * a + dx * b) for a in (-1.7, 1.7) for b in (-0.8, 0.8)]
    assert np.abs(wheels[0] - wheels[1] - wheels[2] + wheels[3]).max() < 0.3


def test_flights_end_on_ground_that_people_can_walk():
    """The ground runs on from the top and the foot of outdoor steps, not up or down a bank. The first metre behind a flight
    along the wall of the engineering blocks once climbed 76 %."""
    steep = []
    for s in MAPPED["steps"]:
        points = np.array(s["p"]).reshape(-1, 2)
        for end, before in ((points[0], points[1]), (points[-1], points[-2])):
            way = (end - before) / np.hypot(*(end - before))
            at = [end + way * k for k in (0.3, 1.3)]
            if any(LineString(np.reshape(r["p"], (-1, 2))).buffer(r["w"] / 2).contains(Point(at[0])) for r in MAPPED["ramps"]):
                continue  # The steps lead down to the floor of a sunken way.
            slope = float(ground_at(*at[1]) - ground_at(*at[0]))
            if abs(slope) > 0.4:
                steep.append((*end.round(1).tolist(), round(slope, 2)))
    assert not steep


def walk_lines(kind="outdoor", on=None):
    """Lines that people walk: from node to node."""
    for e in PATHS["edges"]:
        if e["kind"] == kind and on in (None, e["on"]):
            a, b = (PATHS["nodes"][e[k]] for k in "ab")
            yield LineString([(a["x"], a["z"]), *e.get("pts", []), (b["x"], b["z"])])


def test_steps_begin_beside_the_walk_that_passes_their_foot():
    """The map draws steps up to the middle of that walk: the first riser once stood there at 14 places, across every step-free route."""
    walks = list(walk_lines())
    tree = STRtree(walks)
    across = []
    for i, s in enumerate(MAPPED["steps"]):
        points = np.array(s["p"]).reshape(-1, 2)
        if ground_at(*points[0]) > ground_at(*points[-1]):
            points = points[::-1]
        if LineString(points).length < 3:
            continue  # Two short flights of the kinesiology complex fill all there is between two walks.
        way = (points[1] - points[0]) / np.hypot(*(points[1] - points[0]))
        for k in tree.query(Point(points[0]).buffer(0.9), predicate="intersects"):
            near = walks[k].intersection(Point(points[0]).buffer(0.9))
            if near.length < 0.5:
                continue
            a, b = np.array(near.coords[0]), np.array(near.coords[-1])
            if abs((b - a) @ way) / np.hypot(*(b - a)) < 0.7:
                across.append((i, *points[0].round(1).tolist()))
    assert not across


def test_the_bridge_between_the_ponds_is_even():
    """The survey has the water there: its slope was 20 %, and 16 % with the banks of the ponds."""
    water = union_all([Polygon(np.reshape(p["p"], (-1, 2))) for p in MAPPED["pools"]])
    spans = [line for line in walk_lines(on="bridge") if line.distance(water) < 3]
    assert len(spans) == 1
    x, z = np.array([spans[0].interpolate(s).coords[0] for s in np.arange(0, spans[0].length, 0.25)]).T
    y = ground_at(x, z)
    assert np.abs(y[8:] - y[:-8]).max() / 2 < 0.05


def test_the_ground_beside_the_plaza_of_murray_fraser_hall_comes_up_to_its_rim():
    """No step across the walks that lead onto it: 12 cm once, at (103, 122)."""
    outline, floor = fetch_streets.plaza()
    steps = []
    for line in walk_lines():
        cut = line.intersection(outline.boundary)
        for p in getattr(cut, "geoms", [cut] if not cut.is_empty else []):
            low = float(floor(p.x, p.y) - ground_at(np.array(p.x), np.array(p.y)))
            if 0.07 < low < 0.3:
                steps.append((round(p.x, 1), round(p.y, 1), round(low, 2)))
    assert not steps


def test_no_hump_stands_on_paving_where_the_survey_met_a_gate():
    """At (42, 158) a lift gate made a heap of 1.1 m on the flat square, and something like it two smaller ones elsewhere."""
    for x, z in ((42, 158), (-1034, 608), (58, -622)):
        around = [ground_at(np.array(x + dx), np.array(z + dz)) for dx, dz in ((-6, 0), (6, 0), (0, -6), (0, 6))]
        assert ground_at(np.array(x), np.array(z)) - max(around) < 0.1, (x, z)


def drawn_at(x, z):
    """Height of the ground with the floors of the ways cut into it, as `Ramps.depth` in web/src/streets/ramps.ts, run-outs left out."""
    y = float(ground_at(np.array(x), np.array(z)))
    for r in MAPPED["ramps"]:
        line = LineString(np.reshape(r["p"], (-1, 2)))
        s, half = line.project(Point(x, z)), r["w"] / 2
        if line.distance(Point(x, z)) > half or not 0 < s < line.length:
            continue
        stops = [line.project(Point(p)) for p in np.reshape(r["p"], (-1, 2))]
        f, left, right = (float(np.interp(s, stops, r[k])) for k in "flr")
        (px, pz), (dx, dz) = fetch_streets.along(line, s)
        t = ((x - px) * dz - (z - pz) * dx + half) / r["w"]
        side = lambda rim: f + (rim - f if rim - f < 0.4 else max(1.2 - 2 * (rim - f), 0))  # noqa: B023, E731
        y = min(y, side(right) + (side(left) - side(right)) * t)
    return y


def test_ways_open_on_one_side_run_level_into_the_ground_beside_them():
    """A wall on one side lifted the smoothed ground on the other by up to 0.34 m: a ridge along the open edge, and a crest of 1.3 m on
    the walk below the engineering blocks at (-184, -209)."""
    ridges, count = [], 0
    for i, r in enumerate(MAPPED["ramps"]):
        at = np.reshape(r["p"], (-1, 2))
        walls = [max(np.array(r[k]) - r["f"]) > 0.4 for k in "lr"]
        if all(walls) or "track" in r:
            continue
        count += 1
        side = 1 if walls[1] else -1
        for a, b in zip(at[1:-2], at[2:-1]):
            way = (b - a) / np.hypot(*(b - a))
            left = np.array([way[1], -way[0]]) * side
            for m in np.arange(0, np.hypot(*(b - a)), 1):
                y = [drawn_at(*(a + way * m + left * (r["w"] / 2 + o))) for o in (-2, -1, -0.1, 0.1, 1, 2)]
                hump = max(y[1:5]) - max(y[0], y[5])
                if hump > 0.12 or abs(y[3] - y[2]) > 0.08:
                    ridges.append((i, *(a + way * m).round(1).tolist(), round(hump, 2), round(y[3] - y[2], 2)))
    assert count > 8
    assert not ridges


def test_the_terrace_at_the_west_door_of_ccit_lies_as_the_city_measured_it():
    """From above the foot of its ramp to the door. The ground at that foot is levelled with the ramp."""
    meta, grid = grid_points()
    raw = np.fromfile(DATA / "city" / "terrain.bin", "<u2").reshape(grid.shape) * meta["scale"] + meta["base"]
    x, z = meta["x"] + meta["cell"] * np.arange(meta["cols"]), meta["z"] + meta["cell"] * np.arange(meta["rows"])
    place = np.ix_((z > -275) & (z < -265), (x > -339) & (x < -331))
    assert np.abs(grid - raw)[place].max() < 0.01


def test_people_can_walk_down_along_the_wall_beside_the_25_steps():
    """It begins in a bank. The way once began 1 m below it, and nobody got back up."""
    down = [drawn_at(-180.1, z) for z in np.arange(-201.5, -218, -0.25)]
    assert np.abs(np.diff(down)).max() < 0.25 * 1.11  # 48 degrees, the steepest a person gets up in web/src/player/walker.ts


def test_the_ground_climbs_to_public_doors_in_an_even_slope():
    """From a doorstep below the sill to the ground 6 m out, unless the land itself is steeper than 1:12. It once climbed 10 % in front of
    the south door of Science B, on the way of 160 step-free routes."""
    low = []
    for d in lay_ground.public_doors():
        at = lambda out: float(ground_at(np.array(d["x"] + d["ax"] * out), np.array(d["z"] + d["az"] * out)))  # noqa: B023, E731
        sill, far = d["y"] - 0.05, at(6)
        if 0 < sill - far < 0.5 and d["y"] - at(0.5) < 0.3:
            gap = max(sill + (far - sill) * out / 6 - at(out) for out in (0.5, 1, 1.5, 2))
            if gap > 0.06:
                low.append((d["place"], round(d["x"], 1), round(d["z"], 1), round(gap, 2)))
    assert not low


def test_the_ground_meets_the_sill_of_every_public_door():
    """No step of more than a stair's riser at the sill, and nothing steep in the first metre."""
    off = []
    for d in lay_ground.public_doors():
        for out in (0.1, 0.3, 1.0):
            by = float(ground_at(np.array(d["x"] + d["ax"] * out), np.array(d["z"] + d["az"] * out))) - d["y"]
            if abs(by) > 0.2:
                off.append((d["place"], d["id"], out, round(by, 2)))
    assert not off, off


def test_wheels_get_over_the_doorstep_of_every_public_door():
    """In the middle, just before its front edge. 5.5 cm is where web/src/nav begins to speak of a step: the ground is laid 5 cm under every sill."""
    high = []
    for d in lay_ground.public_doors():
        by = d["y"] - float(ground_at(np.array(d["x"] + d["ax"] * 0.62), np.array(d["z"] + d["az"] * 0.62)))
        if 0.055 <= by and d["id"] not in fetch_streets.WAITING:
            high.append((d["place"], d["id"], round(by * 100, 1)))
    assert not high


def test_no_ground_lies_over_the_doorstep_of_a_public_door():
    """Doorsteps are drawn at the sill, 0.6 m deep and 2.34 m wide. The one of Social Sciences was half sunk into the land."""
    over = []
    for d in lay_ground.public_doors():
        o, s = (v.ravel() for v in np.meshgrid([0.1, 0.35, 0.6], [-1.17, -0.6, 0, 0.6, 1.17]))
        by = ground_at(d["x"] + d["ax"] * o - d["az"] * s, d["z"] + d["az"] * o + d["ax"] * s).max() - d["y"]
        if by > 0:
            over.append((d["place"], round(d["x"], 1), round(d["z"], 1), round(float(by), 3)))
    assert not over


@pytest.mark.parametrize("slot", lay_ground.SLOTS)
def test_ground_is_drawn_in_slots_that_models_leave_open(slot):
    """The City has a building there. Beside a door of Engineering and before one of the Oval one saw a bright hole in the ground."""
    slot = Polygon(slot).buffer(-0.2)
    assert not area("inside").intersects(slot) and area("clear").intersection(slot).area > 0.9 * slot.area


def test_no_stub_of_a_curb_stands_before_a_door():
    fronts = [lay_ground.before(d, -0.1, 3, d["width"] / 2 + 0.9) for d in lay_ground.public_doors()]
    curbs = [LineString(list(zip(c[::3], c[1::3]))) for c in MAPPED["curbs"]]
    assert not [c.bounds for c in curbs if any(front.covers(c) for front in fronts)]


def test_open_leaves_hang_over_the_ground():
    """Their feet are 4 cm over the sill. At one door of MacEwan Student Centre the ground was higher where the left one ends."""
    over = []
    for d in lay_ground.public_doors():
        if not d.get("inwards"):
            o, s = (v.ravel() for v in np.meshgrid([0.7, 0.95, 1.25], [-1.25, -0.65, 0, 0.65, 1.25]))
            by = ground_at(d["x"] + d["ax"] * o - d["az"] * s, d["z"] + d["az"] * o + d["ax"] * s).max() - d["y"]
            if by > 0.025:
                over.append((d["place"], d["id"], round(d["x"], 1), round(d["z"], 1), round(float(by), 3)))
    assert not over, over


def test_doors_on_steep_land_have_a_landing():
    """The land before Administration and Science Theatres falls more than half a metre over the first 6 m."""
    for x, z in [(179.3, -3.05), (176.3, -171.87)]:
        d = min(lay_ground.public_doors(), key=lambda d: np.hypot(d["x"] - x, d["z"] - z))  # noqa: B023
        out = lambda o, s: ground_at(d["x"] + d["ax"] * o - d["az"] * s, d["z"] + d["az"] * o + d["ax"] * s) - d["y"]  # noqa: B023, E731
        for s in (-0.6, 0, 0.6):
            level = out(np.arange(0.1, 1.45, 0.1), s)
            fall = -np.diff(out(np.arange(1.5, 9.6, 0.5), s)) / 0.5
            assert np.ptp(level) < 0.05 and level.min() > -0.1 and fall.max() < 0.15, (d["place"], s, level.round(3), fall.round(3))


def test_the_ground_under_the_tracks_is_the_survey():
    meta = json.loads((DATA / "city" / "terrain.json").read_text())
    tracks = union_all([LineString(t["points"]) for t in json.loads((DATA / "osm" / "rail.json").read_text())["tracks"]]).buffer(7)
    at = np.array([i for i, _ in MAPPED["lift"]])
    x, z = meta["x"] + meta["cell"] * (at % meta["cols"]), meta["z"] + meta["cell"] * (at // meta["cols"])
    # At the end of the platform the ground between the tracks is lowered to the gravel. Rails do not follow it.
    lowered = (x > 452) & (x < 501) & (z > -174) & (z < -104)
    # Beside the cutting south of the station the land is level up to its walls, and the ground under the stones is a hole.
    lowered |= (x > 548) & (z > 14) & (z < 108)
    assert not contains_xy(tracks, x[~lowered], z[~lowered]).any()


def test_the_rim_of_the_height_grid_is_the_survey():
    """The land beyond the grid goes on from its outermost points."""
    meta = json.loads((DATA / "city" / "terrain.json").read_text())
    rim = [i for i, _ in MAPPED["lift"] if not (1 < i % meta["cols"] < meta["cols"] - 2 and 1 < i // meta["cols"] < meta["rows"] - 2)]
    assert not rim, len(rim)


def test_no_ground_is_drawn_behind_public_doors():
    pairs = lambda ring: np.array(ring).reshape(-1, 2)  # noqa: E731
    gone = union_all([Polygon(pairs(r[0]), [pairs(h) for h in r[1:]]).buffer(0) for r in CITY["inside"]])
    pieces = json.loads((DATA / "osm" / "indoor.json").read_text())["pieces"]
    floors = [(p["y"], Polygon(pairs(p["rings"][0]))) for p in pieces if "y" in p]
    for d in lay_ground.public_doors():
        for back in (0.4, 1.2, 1.8):  # Interiors' floors go at least this deep.
            assert contains_xy(gone, d["x"] - d["ax"] * back, d["z"] - d["az"] * back), (d["place"], d["x"], d["z"], back)
        between = any(abs(y - d["y"]) < 1.5 and f.contains(Point(d["x"] + d["ax"] * 1.2, d["z"] + d["az"] * 1.2)) for y, f in floors)  # From one building into the next.
        for out in (0.1, 0.3, 0.6):
            assert between or not contains_xy(gone, d["x"] + d["ax"] * out, d["z"] + d["az"] * out), (d["place"], d["x"], d["z"], out)


def test_no_ground_is_drawn_on_the_floors_of_rooms():
    """The rim of ground along the walls ends where a floor begins; before, 230 m2 of floor lay under it."""
    pairs = lambda ring: np.array(ring).reshape(-1, 2)  # noqa: E731
    gone = union_all([Polygon(pairs(r[0]), [pairs(h) for h in r[1:]]).buffer(0.1) for r in CITY["inside"]])
    solid = lay_ground.buildings().difference(lay_ground.outdoors()).buffer(-0.05)
    prepare(gone), prepare(solid)
    under = 0
    for p in json.loads((DATA / "osm" / "indoor.json").read_text())["pieces"]:
        if "slope" in p:
            continue
        floor = Polygon(pairs(p["rings"][0]), [pairs(h) for h in p["rings"][1:]]).buffer(0)
        x0, z0, x1, z1 = floor.bounds
        x, z = (v.ravel() for v in np.meshgrid(np.arange(x0, x1, 0.25), np.arange(z0, z1, 0.25)))
        at = contains_xy(floor, x, z) & contains_xy(solid, x, z) & ~contains_xy(gone, x, z)
        if at.any():
            above = ground_at(x[at], z[at]) - p["y"]
            under += ((above > 0.02) & (above < p["h"])).sum() / 16
    assert under < 4, under


def test_ground_above_a_hall_reaches_the_wall():
    """MacEwan Hall, where a tunnel leaves it under the lawn: one looked down into it between the lawn and the wall."""
    gone = area("inside")
    for x, z in ((-60.5, -103.0), (-60.0, -102.1), (-59.9, -101.7)):
        assert gone.distance(Point(x, z)) > 0.1, (x, z)
