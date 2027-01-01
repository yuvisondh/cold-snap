"""Street layout and street furniture -> data/city/streets.json, in world metres.

Built from City of Calgary open data (surfaces, street centrelines, streetlight poles, hydrants,
signs, signals, crosswalks, park seating) plus placement rules where no data exists. Everything that
follows OpenStreetMap shapes (newer paving, ponds, steps, walks) goes to data/osm/streets.json.

Everything random uses a fixed seed, so the same inputs always give the same campus.
"""
import json
import math
import random
from pathlib import Path

import numpy as np
import requests
import shapely
import shapely.affinity
import shapely.ops
from shapely import STRtree, make_valid
from shapely.geometry import LineString, MultiLineString, Point, Polygon, box
from shapely.ops import linemerge

import lay_ground
from geo import ask_first, campus_lonlat_bounds, lonlat_to_world

HERE = Path(__file__).parent
OUT = HERE / "city" / "streets.json"
RAW = HERE / "raw" / "streets"

# The part people really walk around in; furniture placed by rule stays inside it.
CORE = box(-560, -420, 420, 420)
WORLD = box(-1246, -742, 598, 846)
# 32 Avenue NW crosses Crowchild Trail on a bridge that the vehicles module draws. The ground there is the
# cutting below, so it gets no curbs, paint or street things.
DECK = shapely.union_all([LineString([(218.2, -530.8), (277.2, -595.0)]), LineString([(267.4, -603.4), (210.0, -541.5)])]).buffer(9, cap_style="flat")
# Strips other modules build on: the free-standing letters in front of HNSC.
RESERVED = [LineString([(45, -5), (35, 1)])]
# Path lamps on the mall and in the court by the letters, and a guidepost, that no survey lists: placed from two photographs
# each, which agree to about 1 m. The last lamp is seen in one only and may be 2 m off.
SEEN_LAMPS = [(74.8, 35.8), (63.2, 17.4), (67.8, -6.8), (88.0, 32.0), (48.7, -0.2), (51.5, 7.1), (34.4, 7.6)]
SEEN_GUIDE = (81.4, 37.3)
# Compass direction of the rows of pavers in all courts; drains line up with them.
BANDS = 60
# Raised walks the City counts as part of a building: middle line from the low end, width, height of the high end.
# This one leads from Swann Mall up to the terrace of the Professional Faculties building. The door leads from the
# lower court under it: x, z, floor, width and height as in data/osm/openings.json.
DECKS = [{"p": [81.75, 45.7, 97.25, 72.7], "w": 8.6, "y": 1.42, "doors": [[92.87, 73.46, -2.12, 2.4, 2.5]]}]
GUTTER = 0.28  # concrete pan between asphalt and curb face
CURB = 0.15  # curb width and height

random.seed(51)


# ---------------------------------------------------------------- reading

def city(dataset, geo=None):
    """All rows of a City dataset near campus. Cached in data/raw (not in git)."""
    cached = RAW / f"{dataset}.json"
    if cached.exists():
        return json.loads(cached.read_text())
    url = f"https://data.calgary.ca/resource/{dataset}.json"
    ask_first(url)
    west, south, east, north = campus_lonlat_bounds()
    where = (
        f"within_box({geo},{north},{west},{south},{east})"
        if geo
        else f"latitude between '{south}' and '{north}' and longitude between '{east}' and '{west}'"
    )
    reply = requests.get(url, params={"$where": where, "$limit": 9000}, timeout=50)
    reply.raise_for_status()
    RAW.mkdir(parents=True, exist_ok=True)
    cached.write_text(reply.text)
    return reply.json()


def spot(row, geo=None):
    lon, lat = row[geo]["coordinates"] if geo else (float(row["longitude"]), float(row["latitude"]))
    x, _, z = lonlat_to_world(lon, lat)
    return x, z


def osm(name):
    path = HERE / "osm" / name
    return json.loads(path.read_text()) if path.exists() else None


def footprints():
    """(every building outline, the part of them that stands on the ground, well inside the walls)."""
    height = terrain()
    shapes, feet = [], []
    for b in json.loads((HERE / "city" / "buildings.json").read_text()):
        if "over" in b:
            continue  # A bridge: people walk below it.
        faces = [Polygon([(x, z) for x, _, z in f]) for f in b["faces"] if len(f) > 2]
        faces = [make_valid(f) for f in faces if f.area > 0.05]
        if faces:
            shapes.append(shapely.union_all(faces).buffer(0.05).buffer(-0.05))
        for f in b["faces"]:
            low = min(p[1] for p in f)
            foot = [(x, z) for x, y, z in f if y < low + 0.6]
            if len(foot) > 1 and max(p[1] for p in f) - low > 0.5 and low < height(*foot[0]) + 2.2:
                feet.append(LineString([foot[0], foot[-1]]))
    walls = shapely.union_all(shapes)
    # Walls that reach the ground enclose what stands on it. Bridges and overhangs people walk under have none.
    base = shapely.union_all(shapely.buffer(feet, 0.4, cap_style="square"))
    enclosed = shapely.union_all([Polygon(r.exterior) for r in polygons(base)]).buffer(-0.4, join_style="mitre")
    # Rounded buildings are drawn from pieces whose walls do not quite meet; most of their outline is enough.
    tree = STRtree(feet)
    standing = []
    for s in shapes:
        near = shapely.union_all(shapely.buffer([feet[i] for i in tree.query(s, predicate="dwithin", distance=1.5)], 1.5))
        if s.boundary.intersection(near).length > 0.7 * s.boundary.length:
            standing.append(s)
    grounded = shapely.union_all([enclosed, *standing])
    well_inside = walls.intersection(grounded).difference(lay_ground.outdoors()).buffer(-0.5, join_style="mitre")
    floors, sills = rooms(height)
    return walls, shapely.union_all([well_inside, floors, plaza()[0].buffer(-0.35)]).difference(sills)


def plaza():
    """Floor that the models of Murray Fraser Hall and Professional Faculties draw over the lower storey: outline, and height at points."""
    floor = json.loads((HERE / "city" / "plaza.json").read_text())
    faces = np.array(floor["v"]).reshape(-1, 3)[np.array(floor["i"]).reshape(-1, 3)]
    (ax, ay, az), (bx, by, bz), (cx, cy, cz) = (faces[:, k].T for k in range(3))
    area = (ax - cx) * (bz - cz) - (az - cz) * (bx - cx)
    flat = np.abs(area) > 1e-6  # The others are upright: walls and railings.

    def height(x, z):
        x, z = np.asarray(x, float)[..., None], np.asarray(z, float)[..., None]
        with np.errstate(divide="ignore", invalid="ignore"):
            s = ((x - cx) * (bz - cz) - (z - cz) * (bx - cx)) / area
            t = ((ax - cx) * (z - cz) - (az - cz) * (x - cx)) / area
        on = flat & (s > -1e-6) & (t > -1e-6) & (s + t < 1 + 1e-6)
        return np.where(on, s * ay + t * by + (1 - s - t) * cy, -np.inf).max(-1)

    return shapely.union_all([Polygon(f[:, [0, 2]]) for f in faces[flat]]), height


def under_plaza(lift):
    """Grid points below that floor stay 8 cm under it, so that no ground looks through the paving along its rim."""
    meta, grid = survey()
    now = grid.copy()
    for i, y in lift:
        now.flat[i] = y
    outline, floor = plaza()
    x, z = (v.ravel() for v in np.meshgrid(meta["x"] + meta["cell"] * np.arange(meta["cols"]), meta["z"] + meta["cell"] * np.arange(meta["rows"])))
    under = np.flatnonzero(shapely.contains_xy(outline, x, z))
    return [[int(i), round(float(y), 3)] for i, y in zip(under, floor(x[under], z[under]) - 0.08) if y < now.flat[i]]


def rooms(height):
    """Floors the ground would show on: rooms up to the wall itself, and the first metres behind every public door, because
    some models stand outside the City's outline. And the sills: a hall's floor reaches 0.6 m out of its door, but there the
    ground goes on."""
    solid = lay_ground.buildings().difference(lay_ground.outdoors())
    out, floors, sills = [], [], []
    for p in json.loads((HERE / "osm" / "indoor.json").read_text())["pieces"]:
        shell, *holes = [list(zip(r[::2], r[1::2])) for r in p["rings"]]
        low, top = (p["y"], p["y"]) if "y" in p else sorted((p["slope"][2], p["slope"][5]))
        floor = Polygon(shell, holes).buffer(0.15)  # Into the wall, so that no ground shows along the skirting.
        floors.append((low, floor))
        if any(low - 0.15 < height(x, z) < top + p["h"] for x, z in shell):
            # Where the lawn lies above the ceiling it goes on up to the wall, or one looks down into the hall beside it.
            x0, z0, x1, z1 = floor.bounds
            squares = [(x, z) for x in range(math.floor(x0), math.ceil(x1)) for z in range(math.floor(z0), math.ceil(z1))]
            lawn = shapely.union_all([box(x, z, x + 1, z + 1) for x, z in squares if height(x + 0.5, z + 0.5) > top + p["h"] + 0.1])
            out.append(floor.intersection(solid).difference(lawn))
    for d in lay_ground.public_doors():
        behind = lay_ground.before(d, -3, -0.3, d["width"] / 2 + 0.5)
        level = [f for y, f in floors if abs(y - d["y"]) < 1.5]
        out.append(shapely.union_all([f for f in level if f.intersects(behind)]).intersection(behind))
        if not opens_on(d, level):
            sills.append(lay_ground.before(d, 0, 0.7, d["width"] / 2 + 0.1))
    return shapely.union_all(out), shapely.union_all(sills)


def opens_on(door, floors):
    """Whether a door leads from one building straight into the next."""
    ahead = Point(door["x"] + door["ax"] * 1.2, door["z"] + door["az"] * 1.2)
    return any(f.contains(ahead) for f in floors)


def points_in(meta, area):
    """Index and place of every grid point in the box around an area."""
    x0, z0, x1, z1 = area.bounds
    for c in range(math.ceil((x0 - meta["x"]) / meta["cell"]), int((x1 - meta["x"]) / meta["cell"]) + 1):
        for r in range(math.ceil((z0 - meta["z"]) / meta["cell"]), int((z1 - meta["z"]) / meta["cell"]) + 1):
            yield r * meta["cols"] + c, Point(meta["x"] + c * meta["cell"], meta["z"] + r * meta["cell"])


def beside_plaza(lift):
    """Grid points beside that floor, where its rim stands up to a step above the ground: raised so that walks run on without
    one, by as much at the rim as is missing there and by nothing 6 m out."""
    meta, grid, ground = smoothed(lift)
    outline, floor = plaza()
    built = lay_ground.buildings()
    out = []
    for i, p in points_in(meta, outline.buffer(6)):
        away = outline.distance(p)
        if not 0 < away < 6 or built.contains(p):
            continue
        rim = shapely.ops.nearest_points(outline, p)[0]
        on = [rim.x + (rim.x - p.x) / away * 0.1, rim.y + (rim.y - p.y) / away * 0.1]
        low = float(floor(*on)) - ground(*on)
        if 0.03 < low < 0.2:
            y = float(grid.flat[i])
            out.append([i, round(min(y + low * (1 - away / 6), max(y, float(floor(*on)) - 0.03)), 3)])
    return out


def survey():
    """The City's 2 m heights: where the grid lies, and world metres."""
    meta = json.loads((HERE / "city" / "terrain.json").read_text())
    return meta, np.fromfile(HERE / "city" / "terrain.bin", "<u2").reshape(meta["rows"], meta["cols"]) * meta["scale"] + meta["base"]


def terrain(lift=()):
    """Ground height in world metres at x, z, with some points lifted."""
    meta, grid = survey()
    for i, y in lift:
        grid.flat[i] = y

    def height(x, z):
        c, r = round((x - meta["x"]) / meta["cell"]), round((z - meta["z"]) / meta["cell"])
        return grid[min(max(r, 0), meta["rows"] - 1), min(max(c, 0), meta["cols"] - 1)]

    return height


# ---------------------------------------------------------------- small helpers

# West bank of the western pool: lawn. The survey shows no wall there, it slopes down to the water within 4 m.
SLOPING = box(-139, 64, -129, 78)


def pools(ponds, height):
    """Ponds as outline and water level, and grid points to lift: the City's 2 m heights slope into the water, real banks are walls."""
    meta = json.loads((HERE / "city" / "terrain.json").read_text())
    out, lift = [], []
    for group in polygons(shapely.union_all(ponds).buffer(3)):
        inside = [p for p in ponds if group.contains(p)]
        water = shapely.union_all(inside)
        x0, z0, x1, z1 = group.buffer(4).bounds
        spots = [(c, r) for c in range(round((x0 - meta["x"]) / meta["cell"]), round((x1 - meta["x"]) / meta["cell"]) + 1)
                 for r in range(round((z0 - meta["z"]) / meta["cell"]), round((z1 - meta["z"]) / meta["cell"]) + 1)]
        at = {s: Point(meta["x"] + s[0] * meta["cell"], meta["z"] + s[1] * meta["cell"]) for s in spots}
        level = min(height(p.x, p.y) for p in at.values() if water.contains(p))
        # Points clear of the water give the height of the bank; the others take the mean of what is near.
        bank = [(p.x, p.y, height(p.x, p.y)) for p in at.values() if water.distance(p) > 2.2]
        for (c, r), p in at.items():
            if water.distance(p) <= 2.2:
                near = [(h, ((x - p.x) ** 2 + (z - p.y) ** 2) ** -1.5) for x, z, h in bank]
                y = sum(h * w for h, w in near) / sum(w for _, w in near)
                if SLOPING.contains(p):
                    y = min(y, level + (0.3 if water.contains(p) else 0.5 + 0.35 * water.distance(p)))
                lift.append([r * meta["cols"] + c, round(float(y), 3)])
        out += [{"p": flat(p.exterior.coords[:-1]), "y": round(float(level), 2)} for p in inside]
    return out, lift


def over_ponds(ponds, paths, height):
    """Grid points under a bridge between ponds: straight from bank to bank. The survey measured the water beside it."""
    meta, _ = survey()
    water, ends, lift = shapely.union_all(ponds), paths["nodes"], []
    for e in paths["edges"]:
        if e.get("on") != "bridge" or e["kind"] != "outdoor":
            continue
        line = LineString([(ends[e["a"]]["x"], ends[e["a"]]["z"]), *e.get("pts", []), (ends[e["b"]]["x"], ends[e["b"]]["z"])])
        if line.distance(water) > 3:
            continue
        banks = [height(*(np.array(a) + (np.array(a) - b) / math.dist(a, b) * 2)) for a, b in (line.coords[:2], line.coords[:-3:-1])]
        lift += [[i, round(float(np.interp(line.project(p), [0, line.length], banks)), 3)]
                 for i, p in points_in(meta, line.buffer(3)) if line.distance(p) < 3]
    return lift


# Sunken courts of Murray Fraser Hall: their doors were set to the open ground, so the rule below holds at them too.
COURTS = [box(76, 112, 96, 132), box(104, 98, 126, 120), box(62, 62, 98, 84)]
LEVELS = [
    # Landing between the two flights of nine steps down to the southern court.
    (Polygon([(88.6, 128.4), (90.3, 126.9), (92.2, 128.2), (90.6, 129.7)]).buffer(0.9), -1.15),
    # Behind the west door of CCIT, whose sill lies at 5.67. The survey falls to 4.5 there, the terrace outside lies at 6.0.
    (box(-331, -273, -327, -267), 5.63),
    # Foot of the wall below the terrace of Professional Faculties. The survey mixes the court (-2.4) with the terrace (1.4) there.
    (box(99, 69, 109, 73), -2.35),
    # Lawn where the wall round its north corner meets the building. The survey mixes it with the terrace (3.1).
    (box(201, 33, 209, 37), -0.55),
    # Below the topmost of the 25 steps, so that the ground reaches the height of the terrace at their top.
    (box(-179, -221, -175, -219), 7.45),
]
APART = 0.3  # metres
DECKED = 2.2  # metres around a walk over a deck
# 25 steps along the wall of the engineering blocks: the survey shows them climb from 3.2 to 7.6, up to the terrace at their top.
FLIGHT = box(-180.5, -227, -175, -217)


def levels():
    meta, grid = survey()
    x, z = np.meshgrid(meta["x"] + meta["cell"] * np.arange(meta["cols"]), meta["z"] + meta["cell"] * np.arange(meta["rows"]))
    out = [[int(i), y] for place, y in LEVELS for i in np.flatnonzero(shapely.contains_xy(place, x, z))]
    # Between the tracks, from the end of the platform on, a photo shows gravel as high as the stones under the rails.
    # Rails do not follow these points.
    tracks = lay_ground.tracks()
    for i in np.flatnonzero(shapely.contains_xy(lay_ground.between_tracks().buffer(2.5).intersection(lay_ground.PAST_PLATFORM), x, z)):
        rail = shapely.ops.nearest_points(tracks, Point(x.flat[i], z.flat[i]))[0]
        c, r = round((rail.x - meta["x"]) / meta["cell"]), round((rail.y - meta["z"]) / meta["cell"])
        out.append([int(i), round(float(np.median(grid[r - 1:r + 2, c - 1:c + 2])) - 0.19, 2)])
    return out


def behind_walls(paths):
    """The survey runs through buildings, so points behind a wall bend the ground in front of it. No ground is drawn there:
    where they are APART from the open ground in front, they take its height. Five places stay as they were measured: the rim
    of the grid, ground at public doors, roofs and decks that people walk over, because walkers ask for the height there, the
    tracks, which run through the outline of the station, and FLIGHT."""
    meta, grid = survey()
    built = lay_ground.buildings().difference(lay_ground.outdoors())
    decks = shapely.union_all([w.intersection(built) for w in outdoor_walks(paths) if w.intersects(built)]).buffer(DECKED)
    tracks = shapely.union_all([LineString(t["points"]) for t in json.loads((HERE / "osm" / "rail.json").read_text())["tracks"]]).buffer(8)
    x, z = np.meshgrid(meta["x"] + meta["cell"] * np.arange(meta["cols"]), meta["z"] + meta["cell"] * np.arange(meta["rows"]))
    doors = shapely.union_all([Point(d["x"], d["z"]).buffer(4) for d in lay_ground.public_doors()]).difference(shapely.union_all(COURTS))
    hidden = shapely.contains_xy(built.buffer(1), x, z)
    total, share = np.zeros(grid.shape), np.zeros(grid.shape)
    for i in range(-2, 3):
        for j in range(-2, 3):
            if i or j:
                w = np.roll(~hidden, (i, j), (0, 1)) * math.hypot(i, j) ** -3
                share += w
                total += w * np.roll(grid, (i, j), (0, 1))
    level = np.where(share > 0, total / np.maximum(share, 1e-9), grid)
    level[~hidden | shapely.contains_xy(shapely.union_all([doors, FLIGHT, decks, tracks]), x, z)] = np.nan
    level[:2] = level[-2:] = level[:, :2] = level[:, -2:] = np.nan  # `roll` wraps around, and the land beyond goes on from these points.
    lift = {int(i): round(float(level.flat[i]), 3) for i in np.flatnonzero(np.abs(level - grid) > APART)}
    return [[i, y] for i, y in lift.items()] + levels()


def strays(paving):
    """Grid points on paving where the survey met something that is not the ground, such as the gate at (42, 158): up to four
    together, more than 0.3 m above everything 4 m around them, with paving on all sides. They take that lower height."""
    meta, grid = survey()
    x, z = np.meshgrid(meta["x"] + meta["cell"] * np.arange(meta["cols"]), meta["z"] + meta["cell"] * np.arange(meta["rows"]))
    over = lambda g, pick, n: pick([np.roll(g, (i, j), (0, 1)) for i in range(-n, n + 1) for j in range(-n, n + 1)], axis=0)  # noqa: E731
    low = over(over(grid, np.min, 2), np.max, 2)  # An even slope comes out of this as it was.
    bare = over(shapely.contains_xy(paving, x, z) & ~shapely.contains_xy(lay_ground.buildings().buffer(1.5), x, z), np.min, 1)
    high = {(int(r), int(c)) for r, c in np.argwhere(grid - low > 0.12)}
    out = []
    while high:
        group, look = [], [high.pop()]
        while look:
            r, c = look.pop()
            group.append((r, c))
            near = {(r + i, c + j) for i in (-1, 0, 1) for j in (-1, 0, 1)} & high
            high -= near
            look += near
        if len(group) <= 4 and all(bare[q] for q in group) and max(grid[q] - low[q] for q in group) > 0.3:
            out += [[r * meta["cols"] + c, round(float(low[r, c]), 3)] for r, c in group]
    return out


def beside_slopes(steps, lift):
    """The ground beside a ramp that climbs a bank lies no higher than the ramp: the survey's 2 m mix it with its walls. What the
    survey shows more than half a metre above it is land, and stays."""
    meta, grid, ground = smoothed(lift)
    out = []
    for s in steps:
        line = LineString(list(zip(s["p"][::2], s["p"][1::2])))
        ends = [float(ground(*line.coords[k])) for k in (0, -1)]
        if "ramp" not in s or max(ends) - min(ends) < 0.3:
            continue
        for i, p in points_in(meta, line.buffer(s["w"] / 2 + 2)):
            at = line.project(p)
            most = ends[0] + (ends[1] - ends[0]) * at / line.length - 0.05
            if line.distance(p) < s["w"] / 2 + 2 and 0.5 < at < line.length - 3 and most < grid.flat[i] < most + 0.5:
                out.append([i, round(most, 3)])
    return out


def outdoor_walks(paths):
    ends = paths["nodes"]
    return [LineString([(ends[e["a"]]["x"], ends[e["a"]]["z"]), *e.get("pts", []), (ends[e["b"]]["x"], ends[e["b"]]["z"])])
            for e in paths["edges"] if e["kind"] == "outdoor"]


def shares(meta, x, z):
    """Which grid points carry the smoothed ground at x, z, and by how much, as `Heights.base` in web/src/streets/heights.ts."""
    u, v = (np.asarray(x) - meta["x"]) / meta["cell"], (np.asarray(z) - meta["z"]) / meta["cell"]
    c, r = np.floor(u).astype(int), np.floor(v).astype(int)
    part = lambda t: [(1 - t) ** 3 / 6, (3 * t**3 - 6 * t * t + 4) / 6, (-3 * t**3 + 3 * t * t + 3 * t + 1) / 6, t**3 / 6]  # noqa: E731
    return [(part(v - r)[j] * part(u - c)[i], (r + j - 1) * meta["cols"] + c + i - 1) for i in range(4) for j in range(4)]


def smoothed(lift):
    """The City's heights with some points lifted, and the ground between them as the page draws it."""
    meta, grid = survey()
    for i, y in lift:
        grid.flat[i] = y
    return meta, grid, lambda x, z: sum(w * grid.flat[at] for w, at in shares(meta, x, z))


def below_terrace(lift, paths):
    """The west door of Professional Faculties lies 0.35 m above the round plaza, and people walk over a terrace 3.6 m higher
    close behind its wall. Grid points around it are solved so that the smoothed ground slopes up to the door and stays a
    quarter of a metre below the terrace, which the model draws (least squares, both within about 0.1 m)."""
    meta, raw = survey()
    grid = raw.copy()
    for i, y in lift:
        grid.flat[i] = y
    built = lay_ground.buildings().difference(lay_ground.outdoors())
    bridge = LineString([DECKS[0]["p"][:2], DECKS[0]["p"][-2:]]).buffer(DECKS[0]["w"] / 2, cap_style="flat")  # has its own height
    terrace = shapely.union_all([w.intersection(built) for w in outdoor_walks(paths) if w.intersects(built)]).buffer(0.8).intersection(built).difference(bridge)
    door = next(d for d in lay_ground.public_doors() if d["place"] == "PF" and d["x"] < 100)
    x, z = (v.ravel() for v in np.meshgrid(np.arange(80, 104, 0.4), np.arange(68, 86, 0.4)))
    out = (x - door["x"]) * door["ax"] + (z - door["z"]) * door["az"]
    side = np.abs((z - door["z"]) * door["ax"] - (x - door["x"]) * door["az"])
    above = shapely.contains_xy(terrace, x, z)
    use = above | (~shapely.contains_xy(built, x, z) & (out > 0) & ((x - door["x"]) * -door["az"] + (z - door["z"]) * door["ax"] < 4))
    x, z, out, side, above = x[use], z[use], out[use], side[use], above[use]
    share = shares(meta, x, z)
    goal = np.where(above, sum(w * raw.flat[at] for w, at in share) - 0.25, door["y"] - 0.05 - 0.3 * np.clip(out / 7, 0, 1))
    points = np.unique(np.concatenate([at for _, at in share]))
    sums = np.zeros((len(x), len(points)))
    for w, at in share:
        np.add.at(sums, (np.arange(len(x)), np.searchsorted(points, at)), w)
    heavy = np.where(~above & (out < 2.5) & (side < 2.2), 2, 1)
    now = grid.flat[points]
    change = np.linalg.lstsq(np.vstack([sums * heavy[:, None], 0.1 * np.eye(len(points))]), np.concatenate([(goal - sums @ now) * heavy, np.zeros(len(points))]), rcond=None)[0]
    return [[int(i), round(float(y), 3)] for i, y, by in zip(points, now + change, change) if abs(by) > 0.02]


def doorsteps(height):
    """Grid points to lift below overhangs: level with the door, then sloping out to the ground in front."""
    meta = json.loads((HERE / "city" / "terrain.json").read_text())
    lift = []
    for ring, floor in lay_ground.OVERHANGS:
        a, b, c, d = np.array(ring)
        out = (c + d - a - b) / 2
        long = np.hypot(*out)
        out /= long
        front = np.mean([height(*(p + out * 2)) for p in (c, (c + d) / 2, d)])
        near = Polygon(ring).buffer(2)
        x0, z0, x1, z1 = near.bounds
        for col in range(int((x0 - meta["x"]) / meta["cell"]), int((x1 - meta["x"]) / meta["cell"]) + 2):
            for row in range(int((z0 - meta["z"]) / meta["cell"]), int((z1 - meta["z"]) / meta["cell"]) + 2):
                p = np.array([meta["x"] + col * meta["cell"], meta["z"] + row * meta["cell"]])
                if near.contains(Point(p)):
                    t = min(max(np.dot(p - a, out) / long, 0), 1)
                    lift.append([row * meta["cols"] + col, round(float((floor - 0.01) * (1 - t) + front * t), 3)])
    return lift


SILL = 0.05  # metres: the doorstep every entrance has
STEP = [v.ravel() for v in np.meshgrid([0.05, 0.25, 0.45, 0.7], [-1.3, -0.65, 0, 0.65, 1.3])]  # metres out and aside: under a drawn doorstep
UNDER = 0.03, 0.12  # metres below the sill between which the ground lies there
SWING = [v.ravel() for v in np.meshgrid([0.95, 1.25], [-1.25, -0.65, 0, 0.65, 1.25])]  # and under the leaves, whose feet hang 4 cm over the sill
LEAF = 0.02  # metres over the sill that the ground reaches there at most
LANDING, RUN = 1.5, 10  # metres deep, before a door on steep land, as wide as the door with its frame, and metres of slope below it


def to_sills(lift):
    """Grid points around public doors, solved so that the ground is no lower than an even slope from the sill to where it lies 6 m
    out, where there is more than a doorstep in front, nowhere over the doorstep and nowhere in the way of a leaf (least squares). Where the land is steeper
    there is a level landing, and the slope begins below it. Points behind the wall, where no ground shows, move most."""
    meta, grid, ground = smoothed(lift)
    built = lay_ground.buildings().difference(lay_ground.outdoors())
    drawn = built.union(plaza()[0])  # Models draw the floor in front of doors between two buildings and on that plaza.
    flights = shapely.union_all([LineString(t["points"]) for t in osm("street.json") or [] if t["kind"] == "highway=steps" and len(t["points"]) > 1])
    out = []
    for d in lay_ground.public_doors():
        spot = lambda o, s: (d["x"] + d["ax"] * o - d["az"] * s, d["z"] + d["az"] * o + d["ax"] * s)  # noqa: B023, E731
        low = d["y"] - ground(*spot(0.1, 0))
        far = min(ground(*spot(6, 0)), d["y"] - SILL)
        under = d["y"] - ground(*spot(*STEP))
        bare = not drawn.contains(Point(spot(1.2, 0)))
        steep = d["y"] - SILL - far > 6 / 12
        lands = bare and steep and UNDER[1] < under.max() < 0.5 and flights.distance(Point(spot(LANDING, 0))) > LANDING
        rises = lands or bare and not steep and SILL + 0.02 < low < 0.3
        swing = SWING if not d.get("inwards") and not lands else [[], []]
        levels = lands or bool(under.min() < UNDER[0] - 0.015 or len(swing[0]) and (d["y"] - ground(*spot(*swing))).min() < -LEAF)
        if not rises and not levels:
            continue
        begins, runs, highest, deepest = (LANDING, RUN, UNDER[0], SILL + 0.01) if lands else (0, 6, *UNDER)
        if lands:
            far = ground(*spot(begins + runs, 0))
        flat = [np.concatenate([v, more.ravel()]) for v, more in zip(STEP, np.meshgrid([0.95, 1.2, LANDING], np.unique(STEP[1])))] if lands else [np.concatenate(v) for v in zip(STEP, swing)]
        o, s = (v.ravel() for v in np.meshgrid(np.arange(0.1, begins + runs + 2.2, 0.5), np.linspace(-0.5, 0.5, 5) * (d["width"] + 1)))
        step = np.arange(len(o) + len(flat[0])) >= len(o)
        o, s = np.concatenate([o, flat[0]]), np.concatenate([s, flat[1]])
        leaf = np.arange(len(o)) >= len(o) - len(swing[0])
        highest, deepest = np.where(leaf, -LEAF, highest), np.where(leaf, 9, deepest)
        x, z = spot(o, s)
        share = shares(meta, x, z)
        points = np.unique(np.concatenate([at for _, at in share]))
        sums = np.zeros((len(x), len(points)))
        for w, at in share:
            np.add.at(sums, (np.arange(len(x)), np.searchsorted(points, at)), w)
        px, pz = meta["x"] + meta["cell"] * (points % meta["cols"]), meta["z"] + meta["cell"] * (points // meta["cols"])
        stiff = np.where(shapely.contains_xy(built, px, pz), 0.1, 0.35)
        now = grid.flat[points]
        slope = d["y"] - SILL + (far - d["y"] + SILL) * np.maximum(o - begins, 0) / runs
        goal = np.where((o < begins + runs) & rises, np.maximum(slope - sums @ now, 0), 0)
        heavy = np.where(step, 0, 3 if lands else 1 if rises else np.where(o < 2.2, 0.3, 1))
        change, pull = np.zeros(len(points)), np.zeros(len(points))
        most = np.maximum(now, d["y"] - 0.03) - now
        for _ in range(30 if lands else 12 if levels else 1):
            if levels:  # Whatever lies too high or too low under the doorstep pulls, until nothing changes any more.
                at = sums @ (now + change) - d["y"]
                high, deep = step & (at > -highest - 0.001), step & (at < -deepest + 0.001) & (abs(s) < (2 if lands else 1))
                goal[step] = (d["y"] - np.where(deep, deepest, highest) - sums @ now)[step]
                heavy[step] = np.where(high | deep, 9 if lands else 3, 0)[step]
            if lands:  # No point rises over the sill, so those that would are held there and the others do more.
                held = change > most
                stiff, pull = np.where(held, 99, stiff), np.where(held, most, pull)
            was, change = change, np.linalg.lstsq(np.vstack([sums * heavy[:, None], np.diag(stiff)]), np.concatenate([goal * heavy, pull * stiff]), rcond=None)[0]
            if abs(change - was).max() < 0.001:
                break
        out += [[int(i), round(float(min(y + by, max(y, d["y"] - 0.03))), 3)] for i, y, by in zip(points, now, change) if (abs(by) if levels else by) > 0.01]
    return out


MET = 0.052, 0.2  # metres from a sill down to the ground before its doorstep between which that is raised
FRONT = [v.ravel() for v in np.meshgrid([0.05, 0.25, 0.45, 0.62, 0.8, 1.0], [-1.3, -0.65, 0, 0.65, 1.3])]  # metres out and aside
BEYOND = [v.ravel() for v in np.meshgrid(np.arange(1.5, 6.1, 0.5), np.linspace(-1.7, 1.7, 5))]


WAITING = {8, 36, 40, 117}  # doors whose ground stays as it is for now, by their number in data/osm/openings.json: Biological Sciences, Engineering B and E, Science Theatres


def to_doorsteps(lift):
    """Grid points around public doors, moved so that the ground meets the front of the doorstep 5 cm below the sill, where wheels
    have to climb it. An even slope to the door, as `to_sills` lays it, leaves up to 10 cm there. The land beyond moves as little as it can (least squares)."""
    meta, grid, ground = smoothed(lift)
    out = []
    for d in lay_ground.public_doors():
        spot = lambda o, s: (d["x"] + d["ax"] * o - d["az"] * s, d["z"] + d["az"] * o + d["ax"] * s)  # noqa: B023, E731
        if d["id"] in WAITING or not MET[0] < d["y"] - ground(*spot(0.62, 0)) < MET[1]:
            continue
        o, s = (np.concatenate(v) for v in zip(FRONT, BEYOND))
        near = np.arange(len(o)) < len(FRONT[0])
        share = shares(meta, *spot(o, s))
        points = np.unique(np.concatenate([at for _, at in share]))
        sums = np.zeros((len(o), len(points)))
        for w, at in share:
            np.add.at(sums, (np.arange(len(o)), np.searchsorted(points, at)), w)
        now = grid.flat[points]
        lies, change = sums @ now - d["y"], np.zeros(len(points))
        for _ in range(25):  # Whatever lies too low or too high pulls, until nothing changes any more.
            at = lies + sums @ change
            low = near & (abs(s) < 0.7) & (o > 0.4) & (at < -SILL - 0.0005)
            high = near & (o < 0.7) & (at > -UNDER[0] - 0.001)
            leaf = near & (o > 0.7) & (at > LEAF - 0.002) & (not d.get("inwards"))
            goal = np.select([low, high, leaf], [-SILL, -UNDER[0] - 0.001, LEAF - 0.002]) - lies
            heavy = np.select([low, high | leaf], [4, 6])
            pull = np.where(heavy > 0, heavy, 0.25)
            was, change = change, np.linalg.lstsq(np.vstack([sums * pull[:, None], 0.12 * np.eye(len(points))]),
                                                  np.concatenate([np.where(heavy > 0, goal, 0) * pull, np.zeros(len(points))]), rcond=None)[0]
            if abs(change - was).max() < 0.0005:
                break
        out += [[int(i), round(float(y + by), 3)] for i, y, by in zip(points, now, change) if abs(by) > 0.004]
    return out


# Roads and courts cut into the ground between upright walls. The City's 2 m heights turn those walls into slopes.
# Middle line (deep end last), width between the walls, and what is at the deep end.
RAMPS = [
    # Service road below the lawn north of MacEwan Student Centre. OpenStreetMap way 95030940 (layer -1) goes on below
    # ground exactly at the deep end. Guess: the look of the roller door.
    ([(-263, -101.9), (-220.9, -101.9)], 7.0, "portal"),
    # Lane between the Olympic Oval and Kinesiology B: the City's ground falls 3.9 m down to the foot of the link between the two.
    # Guess: a roller door there, 0.9 m before that point, because the wall of the link stands in between.
    ([(-358.5, 92.0), (-376.46, 59.49)], 5.4, "door"),
    # Sunken way between Craigie Hall and Murray Fraser Hall. City's ground only.
    ([(40.2, 150.0), (29.0, 130.0), (17.8, 110.0)], 4.0, "open"),
    # Road below the parking of the kinesiology complex. City's ground only.
    ([(-151.5, 303.0), (-127.8, 289.8)], 6.0, "building"),
    # Lawn below the walk to Social Sciences. City's ground only.
    ([(134.7, 33.8), (143.25, 48.35)], 5.0, "building"),
    # Court of the engineering blocks. City's ground, and a railing on OpenStreetMap along its edge.
    ([(-214.4, -228.3), (-221.0, -228.3)], 4.0, "building"),
    # Yard west of the Olympic Oval. City's ground, and the retaining wall on OpenStreetMap.
    ([(-527.1, 129.4), (-516.6, 148.9)], 6.0, "building"),
    # Crowchild Trail below the road to the station. City's ground only.
    ([(454.2, -257.0), (482.7, -195.0)], 5.0, "open"),
    # Lawn round the north corner of the terrace of Professional Faculties, from the foot of the stairs on. City's ground,
    # and the retaining wall on OpenStreetMap, whose line this one follows 1.6 m further out.
    ([(207.0, 12.1), (209.2, 13.9), (210.9, 16.0), (212.2, 18.3), (213.0, 20.3), (213.2, 23.0), (212.6, 25.7), (211.6, 28.9), (210.1, 31.2), (207.6, 34.0)], 2.6, "building"),
    # Yard south of Science Theatres: the City's ground drops by 1 m along the building. Guess: a loading dock with an upright edge.
    ([(57.0, -204.4), (89.1, -204.4)], 2.6, "building"),
    # Yard east of Science Theatres, 4 m below the walk. City's ground only.
    ([(142.2, -231.0), (142.2, -213.4)], 2.6, "building"),
    # West edge of the terrace at the top of the 25 steps, up to 4 m above the lawn. City's ground only. From the third point on
    # it runs beside the steps, whose own side wall holds them.
    ([(-180.9, -207.5), (-180.9, -218.5), (-180.9, -218.6), (-180.9, -226.2)], 2.6, "steps"),
    # The railway south of the station runs up to 4.5 m below the land, between upright sides in the City's ground. The walls
    # themselves are in web/src/vehicles. Guess: railings on them, and the mouth of a tunnel at the edge of the map.
    ([(558.1, 21.1), (580.4, 66.4), (595.6, 97.2)], 10.0, "track"),
]


SUNK = shapely.union_all([LineString(p).buffer(w / 2 + 0.8, cap_style="flat") for p, w, _ in RAMPS])  # no curbs: walls stand there


BESIDE = 2.0  # metres: how far a wall made of 2 m heights lifts the smoothed ground on the open side of a way


def mitres(points):
    """At every point of a line the way to its left, lengthened at bends so that a line drawn that far beside it keeps its distance
    (as `Line.spot` in web/src/streets/lines.ts)."""
    go = np.diff(points, axis=0)
    left = np.stack([go[:, 1], -go[:, 0]], axis=1) / np.hypot(*go.T)[:, None]
    both = np.vstack([left[:1], left]) + np.vstack([left, left[-1:]])
    both /= np.hypot(*both.T)[:, None]
    return both / np.maximum((both * np.vstack([left, left[-1:]])).sum(axis=1), 0.5)[:, None]


def ramps(height):
    """Floor of every ramp and the ground beside it, one row of numbers every few metres, and the grid points to level."""
    meta = json.loads((HERE / "city" / "terrain.json").read_text())
    out, lift, beside = [], [], []
    natural = smoothed([])[2]
    for line, w, end in RAMPS:
        line = LineString(line)
        n = max(round(line.length / 4), 1)
        stops = sorted({round(s, 3) for s in [line.length * i / n for i in range(n + 1)] + [line.project(Point(p)) for p in line.coords]})
        rows = []
        steps_from = line.project(Point(line.coords[2])) - 0.01 if end == "steps" else math.inf
        for s in stops:
            (x, z), (dx, dz) = along(line, s)
            left = np.array([dz, -dx])
            at = lambda off, k=0.0: height(x + left[0] * off + dx * k, z + left[1] * off + dz * k)  # noqa: E731, B023
            back = 0 if s < line.length - 1.5 or end in ("open", "steps", "track") else -2.5  # The last points may already hold the wall behind.
            floor = float(np.median([at(o, k + back) for o in (-0.7, 0, 0.7) for k in (-0.8, 0.8)]))
            if end not in ("open", "steps") and s == stops[-1] and floor - rows[-1][2] > (s - stops[-2]) / 4:
                floor = rows[-1][2]  # The survey climbs the wall there.
            sides = [float(np.median([at(e * (w / 2 + o), k + back) for o in (2.4, 3.2) for k in (-1, 0, 1)])) for e in (1, -1)]
            if min(sides) - floor < 0.4 < max(sides) - floor:
                # One wall only: the survey smears it over the middle of a narrow way, so the floor is what lies 2.5 to 3.5 m from it.
                # Where the way begins, it has to meet the ground as it is.
                e = 1 if sides[0] < sides[1] else -1
                floor = min(floor, float(np.median([at(e * (o - w / 2), k + back) for o in (2.5, 3, 3.5) for k in (-0.8, 0.8)])) if s else natural(x, z))
            if end == "track":
                floor -= 0.6  # Hidden under the stones.
            if s > steps_from:
                sides[1] = floor
            rows.append((x, z, floor, *(max(v, floor) for v in sides)))
            if end == "steps":  # This wall begins in a bank about as steep as this, and people walk down along it.
                rows[-1] = (x, z, max(floor, natural(*(np.array(line.coords[0]) - left * w / 2)) - 0.45 * s), *rows[-1][3:])
        high = np.array([[v - r[2] > 0.4 for v in r[3:]] for r in rows])
        open_side = 0 if end == "track" or high.any(axis=0).all() else (1 if high[:, 1].any() else -1)
        rows = [[round(float(v), 2) for v in r] for r in rows]
        out.append({"p": [v for r in rows for v in r[:2]], "w": w, "f": [r[2] for r in rows], "l": [r[3] for r in rows], "r": [r[4] for r in rows], "end": end in ("portal", "door"), **({"house": True} if end == "door" else {}), **({"track": True} if end == "track" else {})})
        near = line.buffer(w / 2 + 2.3, cap_style="flat" if end in ("open", "steps", "track") else "square")
        x0, z0, x1, z1 = near.bounds
        for c in range(math.ceil((x0 - meta["x"]) / meta["cell"]), int((x1 - meta["x"]) / meta["cell"]) + 1):
            for r in range(math.ceil((z0 - meta["z"]) / meta["cell"]), int((z1 - meta["z"]) / meta["cell"]) + 1):
                p = Point(meta["x"] + c * meta["cell"], meta["z"] + r * meta["cell"])
                s = line.project(p)
                if not near.contains(p) or s < 0.01 or c > meta["cols"] - 3:  # The rim of the grid stays for the land beyond.
                    continue
                (x, z), (dx, dz) = along(line, s)
                t = min(max(0.5 - ((p.x - x) * dz - (p.y - z) * dx) / w, 0), 1)
                if s > steps_from and t == 1:  # under the steps
                    continue
                a, b = (float(np.interp(s, stops, [v[i] for v in rows])) for i in (3, 4))
                open_end = min(s, line.length - s if end == "open" else s)
                k = min(open_end / 3, 1)  # Open ends run out into the ground as it is.
                y = (a * (1 - t) + b * t) * k + float(height(p.x, p.y)) * (1 - k)
                if open_side and t == (1 - open_side) / 2:
                    y = min(y, float(height(p.x, p.y)))
                lift.append([r * meta["cols"] + c, round(y, 3)])
        if open_side:
            beside.append((out[-1], open_side, back))
    # The smoothed ground rises to a wall over more than its way, so a way that is open on one side takes in what lies beside it.
    ground = smoothed(lift)[2]
    for row, side, back in beside:
        points = np.reshape(row["p"], (-1, 2))
        over = mitres(points) * side
        row["p"] = flat(points + over * BESIDE / 2)
        edge = points + over * (row["w"] / 2 + BESIDE)
        edge[-1] += (edge[-1] - edge[-2]) / np.hypot(*(edge[-1] - edge[-2])) * back
        row["l" if side > 0 else "r"] = [round(float(ground(x, z)), 2) for x, z in edge]
        row["w"] += BESIDE
    return out, lift


def polygons(g):
    return [p for p in getattr(g, "geoms", [g]) if isinstance(p, Polygon) and p.area > 0.3]


def lines(g):
    parts = [p for p in getattr(g, "geoms", [g]) if isinstance(p, LineString) and p.length > 0.01]
    if not parts:
        return []
    merged = linemerge(MultiLineString(parts)) if len(parts) > 1 else parts[0]
    return list(getattr(merged, "geoms", [merged]))


def flat(points, digits=2):
    return [round(float(v), digits) for p in points for v in p]


def rings(area):
    return [[flat(r.coords[:-1]) for r in (p.exterior, *p.interiors)] for p in polygons(area)]


def along(line, s):
    """Point, unit direction."""
    s = min(max(s, 0), line.length)
    a, b = line.interpolate(max(s - 0.3, 0)), line.interpolate(min(s + 0.3, line.length))
    p = line.interpolate(s)
    d = math.hypot(b.x - a.x, b.y - a.y) or 1
    return (p.x, p.y), ((b.x - a.x) / d, (b.y - a.y) / d)


def compass(dx, dz):
    """Compass degrees of a direction on the map (z points south)."""
    return round(math.degrees(math.atan2(dx, -dz)) % 360, 1)


def oriented(x, z, dx, dz, length, width):
    """Rectangle centred on x, z, `length` along the direction."""
    a, b = (dx * length / 2, dz * length / 2), (-dz * width / 2, dx * width / 2)
    return Polygon([(x + a[0] + b[0], z + a[1] + b[1]), (x + a[0] - b[0], z + a[1] - b[1]),
                    (x - a[0] - b[0], z - a[1] - b[1]), (x - a[0] + b[0], z - a[1] + b[1])])


# ---------------------------------------------------------------- road level and curbs

def road_level(kinds, keep_flat):
    """(area at road level, curb face lines). Curbs stand where the City surveyed 'curb gutter sidewalk'."""
    low = shapely.union_all(kinds["road"] + kinds["paved"]).buffer(0.04).buffer(-0.04)
    thin = [p for p in kinds["concrete"] if 2 * p.area / p.length < 0.9 and p.distance(low) < 0.3 and not p.intersects(keep_flat)]
    walk = shapely.union_all(kinds["sidewalk"] + thin).buffer(0.03)
    high = WORLD.difference(low)
    islands = walk.intersection(high.difference(high.buffer(-0.4).buffer(0.42)))
    gutter = low.buffer(GUTTER).intersection(walk.difference(islands))
    area = low.union(gutter).buffer(0.03).buffer(-0.06).buffer(0.03).simplify(0.03)
    area = shapely.union_all([p for p in polygons(area) if p.area > 6])
    raw = area.boundary.intersection(walk.buffer(0.02)).intersection(WORLD.buffer(-1)).difference(DECK).difference(SUNK)
    curbs = []
    fronts = [lay_ground.before(d, -0.1, 3, d["width"] / 2 + 0.9) for d in lay_ground.public_doors()]
    for line in lines(raw):
        # A stub that lies wholly before a door is a rest between two surveys. Its gutter was a step of 15 cm at the Physical Plant.
        if line.length < 1.2 or any(front.covers(line) for front in fronts):
            continue
        # High ground on the left when walking along the line (z points south).
        (x, z), (dx, dz) = along(line, line.length / 2)
        if area.contains(Point(x + dz * 0.06, z - dx * 0.06)):
            line = LineString(line.coords[::-1])
        curbs.append(line)
    return area, curbs


PROBE = np.arange(0.05, 4.55, 0.15)  # metres behind a curb


def mouths(curb, area, clear):
    """Stretches (from, to) of a curb line with road level again within 4.5 m behind it and nothing but paving between: driveways,
    but also walks along a parking lot. A curb before a strip of lawn stands."""
    count = int(curb.length / 0.5) + 1
    spots = [along(curb, i * 0.5) for i in range(count)]
    p, d = (np.array([spot[k] for spot in spots]) for k in (0, 1))
    x, z = p[:, :1] + d[:, 1:] * PROBE, p[:, 1:] - d[:, :1] * PROBE
    low, paved = shapely.contains_xy(area, x, z) & (PROBE > 0.7), shapely.contains_xy(clear, x, z)
    out, run = [], None
    for i in range(count + 1):
        hit = i < count and low[i].any() and (~paved[i, :low[i].argmax()]).sum() <= 0.15 * low[i].argmax() + 0.7
        if hit and run is None:
            run = i * 0.5
        elif not hit and run is not None:
            out.append((run, min(i * 0.5, curb.length)))
            run = None
    return out


def road_mouth(curb, s, line, edge, runs, area, soft):
    """The stretch that a mapped road opens in a curb where it crosses it at `s`, or None: a line that only runs along the curb, or
    an aisle whose line cuts the corner of an island."""
    p = curb.interpolate(s)
    (_, (cx, cz)), (_, (dx, dz)) = along(curb, s), along(line, line.project(p))
    turn = abs(dx * cz - dz * cx)
    if turn < 0.5:
        return None
    for a, b in runs:
        if a - 0.5 <= s <= b + 0.5:
            return max(a, s - MOUTH), min(b, s + MOUTH)
    if edge["on"] == "parking":
        side = 1 if dz * cx < dx * cz else -1
        out = np.arange(0.1, 20, 0.2)
        x, z = p.x + dx * side * out, p.y + dz * side * out
        on = shapely.contains_xy(area, x, z)
        gap = int(on.argmax()) if on.any() else len(out)
        if gap * 0.2 < 6 and shapely.contains_xy(soft, x[:gap], z[:gap]).mean() < 0.5:
            return None
    half = (4 if edge.get("name") else 3) / turn  # metres, a guess: streets and lanes the City's survey does not have
    return s - half, s + half


MOUTH = 9  # metres to each side of a road's middle line, at most


def lowered(curb, area, clear, soft, crossings, roads):
    """Stretches (from, to) of a curb line that drop to road level: driveways, mouths of mapped roads and pedestrian ramps."""
    runs = mouths(curb, area, clear)
    spans = [run for run in runs if run[1] - run[0] <= 14]
    tree, ways = roads
    for i in tree.query(curb):
        g = ways[i][0].intersection(curb)
        for p in getattr(g, "geoms", [g]):
            span = isinstance(p, Point) and road_mouth(curb, curb.project(p), *ways[i], runs, area, soft)
            if span:
                spans.append(span)
    for c in crossings.query(curb):
        g = crossings.geometries[c].intersection(curb)
        for p in getattr(g, "geoms", [g]):
            if isinstance(p, Point):
                s = curb.project(p)
                spans.append((s - 0.8, s + 0.8))
    spans.sort()
    merged = []
    for a, b in spans:
        if merged and a <= merged[-1][1] + 2.2:
            merged[-1][1] = max(b, merged[-1][1])
        else:
            merged.append([a, b])
    return merged


FLARE = 0.9


def curb_profile(curb, spans):
    """Curb line as x, z, share of full height."""
    def share(s):
        value = 1.0
        for a, b in spans:
            gap = a - s if s < a else s - b if s > b else 0
            value = min(value, gap / FLARE)
        return min(max(value, 0), 1)

    at = [0.0]
    for a, b in zip(curb.coords, curb.coords[1:]):
        at.append(at[-1] + math.dist(a, b))
    marks = {round(s, 3) for s in at} | {
        round(s, 3) for a, b in spans for s in (a - FLARE, a, b, b + FLARE) if 0 < s < curb.length
    }
    out = []
    for s in sorted(marks):
        if out and s - out[-1][0] < 0.04 and s != round(at[-1], 3):
            continue
        p = curb.interpolate(s)
        out.append((s, p.x, p.y, share(s)))
    return [round(v, 2) for _, x, z, f in out for v in (x, z, f)]


# ---------------------------------------------------------------- streets

def streets(area):
    """Street centrelines with their width to each side."""
    result = []
    edge = Edge(area)
    shapely.prepare(area)
    for row in city("4dx8-rtm5", "line"):
        if row.get("ctp_class") in (None, "PedestrianBridge", "Lanes (Alleys)"):
            continue
        for coords in row["line"]["coordinates"]:
            line = LineString([lonlat_to_world(*c)[::2] for c in coords]).intersection(WORLD.buffer(-3))
            for part in lines(line):
                if part.length < 12:
                    continue
                samples = []
                for s in np.linspace(part.length * 0.25, part.length * 0.75, 5):
                    (x, z), (dx, dz) = along(part, s)
                    if not area.contains(Point(x, z)):
                        continue
                    side = [reach(edge, x, z, -dz * k, dx * k) for k in (1, -1)]
                    samples.append(side)
                if len(samples) < 3:
                    continue
                right, left = np.median(samples, axis=0)
                result.append({"line": part, "name": row.get("full_name", ""), "type": row["ctp_class"], "one_way": row.get("one_way") == "FT",
                               "right": right, "left": left})
    return result


class Edge:
    """The outline of an area, cut into short pieces so distances to it are quick."""

    def __init__(self, area):
        parts = [r.coords for p in polygons(area) for r in (p.exterior, *p.interiors)]
        self.tree = STRtree([LineString(pair) for c in parts for pair in zip(c, list(c)[1:])])


def reach(edge, x, z, dx, dz, far=16):
    """Distance from a point to an outline in one direction, at most `far`."""
    ray = LineString([(x, z), (x + dx * far, z + dz * far)])
    here = Point(x, z)
    hits = edge.tree.geometries[edge.tree.query(ray, predicate="intersects")]
    return min((here.distance(h.intersection(ray)) for h in hits), default=far)


def road_paint(roads, area, tarmac, signs, signals, footways, mapped):
    """Lane lines, crossings, stop bars and arrows."""
    edge = Edge(area)
    ends = {}
    for r in roads:
        for s in (0, r["line"].length):
            p = r["line"].interpolate(s)
            ends.setdefault((round(p.x), round(p.y)), []).append(r)
    stop_signs = STRtree([Point(s["x"], s["z"]) for s in signs if s["kind"] == "stop"])
    lights = STRtree([Point(p) for p in signals])
    marks = {"yellow": [], "yellow2": [], "dash": [], "cross": [], "bar": [], "arrow": []}
    crossings = []
    inside = area.intersection(tarmac).buffer(-0.6)  # no lane lines inside parking lots
    for r in roads:
        line, right, left = r["line"], r["right"], r["left"]
        width = right + left
        trim = []
        for end, s in enumerate((0, line.length)):
            p = line.interpolate(s)
            legs = len(ends[(round(p.x), round(p.y))])
            # The throat: where the road first has its normal width.
            throat = 0.0
            if legs > 2:
                throat = 6.0
                while throat < min(line.length * 0.4, 26):
                    (x, z), (dx, dz) = along(line, throat if end == 0 else line.length - throat)
                    wide = reach(edge, x, z, -dz, dx) + reach(edge, x, z, dz, -dx)
                    if wide < width * 1.18 + 0.5:
                        break
                    throat += 1
            trim.append(throat)
            if throat and line.length > throat + 14:
                q, (dx, dz) = along(line, throat + 1.6 if end == 0 else line.length - throat - 1.6)
                inward = (dx, dz) if end == 0 else (-dx, -dz)  # away from the junction
                lit = len(lights.query(p.buffer(26))) > 0
                stop = len(stop_signs.query(Point(q).buffer(9))) > 0
                r_side, l_side = reach(edge, *q, -dz, dx), reach(edge, *q, dz, -dx)
                if r_side + l_side > 28:
                    continue
                if lit:
                    crossings.append((q, (-dz, dx), r_side, l_side, "lines"))
                if (lit or stop) and not (r["one_way"] and end == 0):
                    back = throat + (4.6 if lit else 1.2)
                    b, _ = along(line, back if end == 0 else line.length - back)
                    # Traffic drives on the right: bar covers the side of cars coming towards the junction.
                    travel = (-inward[0], -inward[1])
                    side = (-travel[1], travel[0])
                    room = reach(edge, *b, *side)
                    other = reach(edge, *b, -side[0], -side[1])
                    a, c = (-other + 0.4 if r["one_way"] else 0.25), room - 0.45
                    if c > a + 1:
                        marks["bar"].append(flat([(b[0] + side[0] * a, b[1] + side[1] * a), (b[0] + side[0] * c, b[1] + side[1] * c)]))
                        if lit:
                            lanes = max(1, round((c - a) / 3.6))
                            for k in range(lanes):
                                across = a + (c - a) * (k + 0.5) / lanes
                                t = (b[0] - travel[0] * 7 + side[0] * across, b[1] - travel[1] * 7 + side[1] * across)
                                shape = 0 if lanes == 1 else 1 if k == 0 else 2 if k == lanes - 1 else 0
                                if area.contains(oriented(*t, *travel, 4, 1.2)):
                                    marks["arrow"].append([*flat([t]), compass(*travel), shape])
        a, b = trim[0] + (6 if trim[0] else 0), line.length - trim[1] - (6 if trim[1] else 0)
        if b - a < 8:
            continue
        body = shapely.ops.substring(line, a, b).simplify(0.05)
        big = r["type"] in ("Arterial Street", "Skeletal Road", "Parkway", "Urban Boulevard")
        if r["one_way"]:
            lanes = int(width // 3.4)
            for k in range(1, lanes):
                add_line(marks["dash"], body, right - width * k / lanes, inside)
        elif width > 6.2 and (big or r["type"] == "Collector" or width > 9.5 or CORE.contains(body)):
            middle = (right - left) / 2
            add_line(marks["yellow2" if width > 13 else "yellow"], body, middle, inside)
            for sign in (1, -1):
                lanes = int((width / 2) // 3.4)
                for k in range(1, min(lanes, 3)):
                    add_line(marks["dash"], body, middle + sign * width / 2 * k / lanes, inside)
    # Crossings on mapped footways that cross a street, plus signalled junction legs.
    style = {}
    for t in mapped:
        tags = t["tags"]
        look = tags.get("crossing:markings", "no" if tags.get("crossing") == "unmarked" else "lines")
        style[tuple(t["points"][0])] = "" if look == "no" else "ladder" if "ladder" in look or "zebra" in look else "lines"
    nodes = STRtree([Point(p) for p in style]) if style else None
    looks = list(style.values())
    tree = STRtree([r["line"] for r in roads])
    for way in footways:
        for i in tree.query(way):
            road = roads[i]
            hit = way.intersection(road["line"])
            for p in getattr(hit, "geoms", [hit]):
                if not isinstance(p, Point) or road["type"] == "Skeletal Road":
                    continue
                _, (wx, wz) = along(way, way.project(p))
                _, (dx, dz) = along(road["line"], road["line"].project(p))
                if abs(wx * dx + wz * dz) > 0.6:
                    continue
                q = (p.x, p.y)
                near = nodes.query(p, predicate="dwithin", distance=4) if nodes is not None else []
                if len(near) and looks[near[0]]:
                    crossings.insert(0, (q, (wx, wz), reach(edge, *q, wx, wz), reach(edge, *q, -wx, -wz), looks[near[0]]))
    placed = []
    for q, (dx, dz), ahead, behind, look in crossings:
        if ahead + behind > 26 or ahead + behind < 3.5 or not area.contains(Point(q)):
            continue
        if any(math.dist(q, p) < 7 for p in placed):
            continue
        placed.append(q)
        a = (q[0] - dx * (behind - 0.35), q[1] - dz * (behind - 0.35))
        b = (q[0] + dx * (ahead - 0.35), q[1] + dz * (ahead - 0.35))
        marks["cross"].append([*flat([a, b]), int(look == "ladder")])
    return marks


def add_line(out, body, offset, inside):
    """`offset` metres to the right of the way the line runs."""
    shifted = body.offset_curve(-offset) if abs(offset) > 0.05 else body
    for part in lines(shifted.intersection(inside)):
        if part.length > 4:
            out.append(flat(part.simplify(0.05).coords))


# ---------------------------------------------------------------- parking

STALL = (5.4, 2.65)
AISLES = (6.0, 6.6, 7.2)
# Not for cars although the City's class is "paved": the running track south-east of campus, two groups of tennis courts and a
# basketball court. Middle and how far a lot's own middle may lie from it.
SPORTS = [(455, 590, 90), (-581, 146, 20), (374, 443, 20), (-242, 837, 10)]


def for_cars(lot):
    return all(lot.centroid.distance(Point(x, z)) > r for x, z, r in SPORTS)


def parking(kinds, blocked, sports=False):
    """Stalls as x, z, compass degrees, or those that sports courts would get. All stalls of a lot are parallel, in rows on both
    sides of straight aisles."""
    stalls = []
    for paved in polygons(shapely.union_all(kinds["paved"]).buffer(0.05)):
        if paved.area < 420 or for_cars(paved) == sports:
            continue
        # Lots that only touch through a driveway each have their own direction.
        cores = polygons(paved.buffer(-4.5))
        for core in cores:
            lot = core.buffer(4.6).intersection(paved)
            for other in cores:
                if other is not core:
                    lot = lot.difference(other.buffer(4.6))
            for part in polygons(lot):
                if part.area > 420:
                    stalls += lay(part, part.buffer(-0.25).difference(blocked), paved.buffer(0.6))
    return stalls


def on_even_ground(stalls, height):
    """Without the few stalls across a bank or a dip, where a parked car would have a wheel in the air."""
    def at(x, z):
        return np.mean([height(x + a, z + b) for a in (-0.8, 0, 0.8) for b in (-0.8, 0, 0.8)])

    def twist(x, z, heading):
        dx, dz = math.sin(math.radians(heading)), -math.cos(math.radians(heading))
        return abs(sum(sign * at(x + dx * a - dz * b, z + dz * a + dx * b) for a, b, sign in ((-1.7, -0.8, 1), (-1.7, 0.8, -1), (1.7, -0.8, -1), (1.7, 0.8, 1))))

    return [s for s in stalls if twist(*s) < 0.25]


def lay(lot, inner, apron):
    """The best layout along one of the lot's three main directions: many stalls in few, long rows."""
    weight = {}
    for ring in (lot.exterior, *lot.interiors):
        coords = list(LineString(ring.coords).simplify(0.35).coords)
        for a, b in zip(coords, coords[1:]):
            angle = round(math.degrees(math.atan2(b[1] - a[1], b[0] - a[0])) % 90, 1) % 90
            weight[angle] = weight.get(angle, 0) + math.dist(a, b) ** 1.5
    apart = lambda a, b: min(abs(a - b), 90 - abs(a - b))
    score = {a: sum(w for b, w in weight.items() if apart(a, b) < 2) for a in weight}
    angles = []
    for angle in sorted(score, key=score.get, reverse=True):
        if all(apart(angle, a) > 5 for a in angles):
            angles.append(angle)
    best, most = [], 0
    for angle in angles[:3]:
        for turn in (angle, angle + 90):
            flat_inner, flat_apron = (shapely.affinity.rotate(g, -turn, origin=(0, 0)) for g in (inner, apron))
            if flat_inner.is_empty:
                continue
            shapely.prepare(flat_inner)
            shapely.prepare(flat_apron)
            x0, y0, x1, y1 = flat_inner.bounds
            for aisle in AISLES:
                module = 2 * STALL[0] + aisle
                for shift in np.arange(0, module, 1.2):
                    middles = np.arange(y0 - module + shift, y1 + module, module)
                    for phase in (0, 1.3):
                        xs = np.arange(x0 + phase + STALL[1] / 2, x1, STALL[1])
                        rows = [(y, side) for y in middles for side in (-1, 1)]
                        cx = np.tile(xs, len(rows))
                        middle = np.repeat([y for y, _ in rows], len(xs))
                        side = np.repeat([s for _, s in rows], len(xs))
                        cy = middle + side * (aisle + STALL[0]) / 2
                        half = STALL[1] / 2 - 0.04
                        ok = shapely.contains(flat_inner, shapely.box(cx - half, cy - STALL[0] / 2, cx + half, cy + STALL[0] / 2))
                        front = shapely.box(cx - half, middle - aisle / 2, cx + half, middle + aisle / 2)
                        ok[ok] = shapely.contains(flat_apron, front[ok])
                        # Short leftovers look like mistakes.
                        count = 0
                        for row in ok.reshape(len(rows), -1):
                            edges = np.flatnonzero(np.diff([0, *row.astype(int), 0]))
                            for start, end in zip(edges[::2], edges[1::2]):
                                if end - start < 4:
                                    row[start:end] = False
                                else:
                                    count += end - start - 4
                        if count > most:
                            most = count
                            sin, cos = math.sin(math.radians(turn)), math.cos(math.radians(turn))
                            best = [(x * cos - y * sin, x * sin + y * cos, compass(-s * sin, s * cos))
                                    for x, y, s in zip(cx[ok], cy[ok], side[ok])]
    return best


# ---------------------------------------------------------------- lamps, signs, furniture

def lamps(area, built):
    """x, z, compass degrees of the arm, height, kind (davit | path | straight)."""
    out, middle = [], area.buffer(-1.5)
    for row in city("vt3t-jpfj"):
        x, z = spot(row)
        name = row.get("pl_ty_resolved", "")
        if not WORLD.contains(Point(x, z)) or "Underpass" in name or built.contains(Point(x, z)):
            continue
        kind = "path" if "University" in name else "davit" if "Davit" in name else "straight"
        height = float(name.split(" - ")[1].split("m")[0]) if " - " in name and name.split(" - ")[1][:1].isdigit() else 9
        arm = 2.5 if kind == "davit" else 0
        if arm:
            # Arms reach over the road.
            near = shapely.ops.nearest_points(Point(x, z), middle)[1]
            if near.distance(Point(x, z)) > 14:
                kind, arm = "straight", 0
            heading = compass(near.x - x, near.y - z)
        else:
            heading = 0
        out.append({"x": x, "z": z, "heading": heading, "height": height, "kind": kind, "green": row.get("pl_clr_cd") == "GREEN"})
    return out


SIGNS = {"Stop": "stop", "Yield": "yield", "Speed": "speed", "Pedestrian": "walk", "Street Name": "name",
         "Timed Parking": "parking", "Parking Restrictions": "noparking", "Residential Parking": "parking",
         "Warning": "warning", "Regulatory": "rule", "Bicycle / Pathway": "bike"}
FACING = {"N": 0, "NE": 45, "E": 90, "SE": 135, "S": 180, "SW": 225, "W": 270, "NW": 315}


def road_signs(area):
    """One entry per blade; blades on one post share x and z and stack through `up`."""
    posts, out = {}, []
    for row in city("u6ce-yibw", "point"):
        kind = SIGNS.get(row.get("blade_type"))
        if not kind or row.get("sta_cd") != "A" or row.get("sgn_sta_cd") != "A" or row.get("supporttype") not in ("Signpole", None):
            continue
        x, z = spot(row, "point")
        if WORLD.contains(Point(x, z)) and not area.contains(Point(x, z)):
            posts.setdefault((round(x, 1), round(z, 1)), []).append((kind, row.get("facing_cd", "N").split("/")[0]))
    order = ["name", "stop", "yield", "warning", "walk", "speed", "rule", "bike", "noparking", "parking"]
    for (x, z), blades in posts.items():
        blades.sort(key=lambda b: order.index(b[0]))
        for up, (kind, facing) in enumerate(blades[:3]):
            out.append({"x": x, "z": z, "heading": FACING.get(facing, 0), "kind": kind, "up": up})
    return out


def signal_posts(centres, bars, area, built):
    """Traffic lights: x, z, compass degrees they face, arm length.

    The City gives one point per junction. The poles stand where Calgary puts them: on the far right
    corner as seen from each stop bar, with an arm over the lanes.
    """
    out = []
    for centre in centres:
        for bar in bars:
            # Bars run from the middle of the road to the right-hand curb.
            a, b = bar[:2], bar[-2:]
            wide = math.dist(a, b)
            if wide < 2 or math.dist(((a[0] + b[0]) / 2, (a[1] + b[1]) / 2), centre) > 38:
                continue
            rx, rz = (b[0] - a[0]) / wide, (b[1] - a[1]) / wide
            tx, tz = rz, -rx
            if (centre[0] - a[0]) * tx + (centre[1] - a[1]) * tz < 0:
                continue
            crossed = False
            for d in np.arange(5, 60, 0.5):
                p = Point(b[0] + rx * 0.5 + tx * d, b[1] + rz * 0.5 + tz * d)
                if area.contains(p):
                    crossed = crossed or p.distance(area.boundary) > 2
                    continue
                if not crossed or p.distance(area) < 0.9 or built.distance(p) < 0.6:
                    continue
                if all(math.dist((p.x, p.y), o[:2]) > 1.5 for o in out):
                    out.append([*flat([(p.x, p.y)]), compass(-tx, -tz), round(min(max(wide - 0.5, 3.5), 9), 1)])
                break
    return out


def street_name(roads, sign):
    """The street a name blade belongs to: close by, and running along the blade."""
    a = math.radians(sign["heading"])
    here, best = Point(sign["x"], sign["z"]), (1e9, "")
    for r in roads:
        away = r["line"].distance(here)
        if away < 45 and r["name"]:
            _, (dx, dz) = along(r["line"], r["line"].project(here))
            best = min(best, (away + 60 * abs(dx * math.sin(a) - dz * math.cos(a)), r["name"]))
    return best[1]


def drains(curbs, area):
    """Storm drains at low points of the gutter, x, z, compass degrees along the curb."""
    height = terrain()
    out = []
    for curb in curbs:
        if curb.length < 30:
            continue
        s = np.arange(6, curb.length - 6, 3)
        h = np.array([height(*curb.interpolate(v).coords[0]) for v in s])
        last = -40
        for i, v in enumerate(s):
            if h[i] <= h[max(0, i - 7): i + 8].min() and v - last > 36:
                (x, z), (dx, dz) = along(curb, v)
                spot_ = (x - dz * 0.2, z + dx * 0.2)
                if area.contains(Point(spot_)):
                    out.append([*flat([spot_]), compass(dx, dz)])
                    last = v
    return out


def street_details(roads, area, kinds, stalls):
    """Manholes and potholes, placed by rule with a fixed seed."""
    manholes, potholes = [], []
    for r in roads:
        s = random.uniform(8, 40)
        while s < r["line"].length - 6:
            (x, z), (dx, dz) = along(r["line"], s)
            side = random.uniform(-1.4, 1.4)
            manholes.append([*flat([(x - dz * side, z + dx * side)]), round(random.random(), 2)])
            s += random.uniform(45, 95)
        for _ in range(int(r["line"].length / 110)):
            s, side = random.uniform(5, r["line"].length - 5), random.uniform(-r["left"] + 1.2, r["right"] - 1.2)
            (x, z), (dx, dz) = along(r["line"], s)
            potholes.append([*flat([(x - dz * side, z + dx * side)]), round(random.uniform(0.22, 0.55), 2)])
    for lot in polygons(shapely.union_all(kinds["paved"])):
        x0, z0, x1, z1 = lot.bounds
        for _ in range(int(lot.area / 840)):
            x, z = random.uniform(x0, x1), random.uniform(z0, z1)
            size = round(random.uniform(0.2, 0.5), 2) if lot.buffer(-1).contains(Point(x, z)) else 0
            if size and for_cars(lot):
                potholes.append([*flat([(x, z)]), size])
    return [m for m in manholes if not DECK.contains(Point(m[:2]))], potholes


def walk_details(foot, clear, area, built, steps):
    """Drains at the low points of courts and manholes in walks, placed by rule with a fixed seed of their own."""
    chance = random.Random(41)
    height = terrain()
    blocked = shapely.union_all([built.buffer(1.2), area.buffer(0.8), *[LineString(list(zip(s["p"][::2], s["p"][1::2]))).buffer(s["w"] / 2 + 1) for s in steps]])
    courts = clear.difference(blocked)
    wells = []
    for court in polygons(courts.buffer(-2.6)):
        x0, z0, x1, z1 = court.bounds
        spots = [(height(x, z), x, z) for x in np.arange(x0, x1, 2) for z in np.arange(z0, z1, 2) if shapely.contains_xy(court, x, z)]
        for _, x, z in sorted(spots):
            if all(math.dist((x, z), w[:2]) > 24 for w in wells):
                wells.append([*flat([(x, z)]), BANDS])
    covers = []
    shapely.prepare(courts)
    for walk in foot:
        s = chance.uniform(0, 110)
        while s < walk.length:
            (x, z), (dx, dz) = along(walk, s)
            side = chance.uniform(-0.7, 0.7)
            p = Point(x - dz * side, z + dx * side)
            if courts.contains(p.buffer(0.5)) and all(math.dist(p.coords[0], c[:2]) > 30 for c in covers) and all(math.dist(p.coords[0], w[:2]) > 2 for w in wells):
                covers.append([*flat([p.coords[0]]), round(chance.random(), 2)])
            s += chance.uniform(60, 130)
    return wells, covers


def turned(number):
    """Every heap is turned another way, in radians."""
    return round(number * 2.4 % math.tau, 3)


def snow_heaps(kinds, area, stalls, unreal, lines):
    """Where ploughs leave their loads: convex corners and edges of parking lots, but never on a walking line. x, z, radius, turn.
    Also how many there would be if sports courts were parking lots too, with their `unreal` stalls: these heaps are counted but left
    out, so that no other heap is turned because of them."""
    walks = STRtree(lines)
    cars = STRtree([Point(x, z) for x, z, _ in stalls + unreal])
    out, count = [], 0
    for lot in polygons(shapely.union_all(kinds["paved"]).buffer(0.1).simplify(0.5)):
        if lot.area < 700 or lot.centroid.distance(Point(455, 590)) < 90:
            continue
        ploughed = for_cars(lot)
        coords = list(lot.exterior.coords)[:-1]
        for a, b, c in zip(coords[-1:] + coords[:-1], coords, coords[1:] + coords[:1]):
            if math.dist(a, b) < 9 or math.dist(b, c) < 9:
                continue
            u = ((a[0] - b[0]) / math.dist(a, b) + (c[0] - b[0]) / math.dist(b, c)) / 2
            v = ((a[1] - b[1]) / math.dist(a, b) + (c[1] - b[1]) / math.dist(b, c)) / 2
            radius = random.uniform(1.6, 3.4)
            p = Point(b[0] + u * radius * 1.3, b[1] + v * radius * 1.3)
            if lot.contains(p.buffer(radius * 0.6)) and not len(cars.query(p.buffer(radius + 2.4))) and not len(walks.query(p.buffer(radius * 1.25 + 0.5), "intersects")):
                if ploughed:
                    out.append([*flat([p.coords[0]]), round(radius, 1), turned(count)])
                count += 1
    return out, count


def corner_heaps(clear, lines, free, first):
    """Shovels turn at the corners of lawns and leave their load there: x, z, radius, turn."""
    chance = random.Random(8)
    walks = STRtree(lines)
    out = []
    for ring in [r for p in polygons(clear.simplify(0.3)) for r in (p.exterior, *p.interiors)]:
        coords = np.array(ring.coords)[:-1]
        for a, b, c in zip(np.roll(coords, 1, 0), coords, np.roll(coords, -1, 0)):
            if min(math.dist(a, b), math.dist(b, c)) < 3:
                continue
            u, v = (a - b) / math.dist(a, b), (c - b) / math.dist(b, c)
            narrow = math.acos(max(min(float(u @ v), 1), -1)) / 2
            if not math.radians(20) < narrow < math.radians(62):
                continue
            radius = chance.uniform(0.9, 1.4)
            x, z = b + (u + v) / np.linalg.norm(u + v) * (radius * 0.8 + 0.1) / math.sin(narrow)
            spot = Point(x, z)
            if (chance.random() < 0.75 and clear.distance(spot) > radius * 0.7 and all(math.dist((x, z), h[:2]) > 9 for h in out)
                    and not len(walks.query(spot, "dwithin", distance=radius * 1.25 + 0.3)) and free(x, z, radius * 0.8)):
                out.append([round(float(x), 2), round(float(z), 2), round(radius, 2), turned(first + len(out))])
    return out


def trodden(walks, clear):
    """Where walking lines leave the paving, feet wear a track: half its width, then its points. The first one is the place
    where visits start (`player` in web/src/world/world.ts), so that no bank of snow stands between the visitor and the camera."""
    out = [[4.5, 116.0, 2.0, 124.0, -2.0]]
    paving = clear.buffer(0.2)
    shapely.prepare(paving)
    for w, e in walks:
        if e["kind"] == "outdoor" and e["on"] != "bridge" and w.length > 0.6:
            at = np.linspace(0, w.length, int(w.length / 0.3) + 2)
            off = ~shapely.contains_xy(paving, *shapely.get_coordinates(shapely.line_interpolate_point(w, at)).T)
            turns = np.flatnonzero(np.diff(np.concatenate([[0], off, [0]])))
            for a, b in zip(turns[::2], turns[1::2] - 1):
                if at[b] - at[a] > 0.6:
                    out.append([0.5, *flat(shapely.ops.substring(w, at[a], at[b]).simplify(0.1).coords, 1)])
    return out


# ---------------------------------------------------------------- people-scale furniture

def plants():
    """Trunks of trees and the whole width of bushes, from data/city/trees.json when it is there."""
    path = HERE / "city" / "trees.json"
    if not path.exists():
        return None
    trees = json.loads(path.read_text())
    tall = [k in ("elm", "poplar", "aspen", "birch", "crabapple", "spruce", "bluespruce", "pine") for k in trees["kinds"]]
    return STRtree([Point(x, z).buffer(trunk / 2 if tall[kind] else spread / 2, 2) for x, z, kind, _, spread, trunk in trees["rows"]])


def furniture(area, clear, built, taken, edges, places, things, roads, stalls):
    """Bus stops, name signs, guide posts and ground boxes. OpenStreetMap positions first, then rules.
    Seats, bins, racks, flags and the like are in data/fetch_dressing.py.

    Every item: kind, x, z, compass degrees it faces, and optional size or text.
    """
    out = []
    shapely.prepare(clear)
    shapely.prepare(built)
    paths = STRtree(edges)
    trunks = plants()
    busy = list(taken)
    road = area.buffer(0.25)
    shapely.prepare(road)

    def free(x, z, r, way=0.85):
        p = Point(x, z)
        disc = p.buffer(r)
        if not CORE.buffer(900).contains(p) or road.intersects(disc) or built.intersects(p.buffer(r + 0.05)):
            return False
        if len(paths.query(p, predicate="dwithin", distance=r + way)):
            return False
        if trunks is not None and len(trunks.query(p, predicate="dwithin", distance=r + 0.6)):
            return False
        return all(math.dist((x, z), b[:2]) > r + b[2] for b in busy)

    def facing(x, z):
        i = paths.query_nearest(Point(x, z))
        if not len(i):
            return 0
        q = shapely.ops.nearest_points(Point(x, z), edges[i[0]])[1]
        return compass(q.x - x, q.y - z)

    def put(kind, x, z, r, heading=None, tries=2.6, way=0.85, **extra):
        """Nearest free spot within `tries` metres, or nothing."""
        for d in np.arange(0, tries + 0.01, 0.4):
            for a in range(1 if d == 0 else 12):
                px, pz = x + d * math.cos(a * math.pi / 6), z + d * math.sin(a * math.pi / 6)
                if free(px, pz, r, way):
                    busy.append((px, pz, r))
                    out.append({"k": kind, "x": round(px, 2), "z": round(pz, 2),
                                "h": round(facing(px, pz) if heading is None else heading) % 360, **extra})
                    return True
        return False

    # What the map already knows.
    for t in things:
        tags, (x, z) = t["tags"], t["points"][0]
        if tags.get("indoor") == "yes" or built.contains(Point(x, z)):
            continue
        heading = float(tags["direction"]) if tags.get("direction", "").isdigit() else None
        if len(t["points"]) > 2:
            x, z = (float(v) for v in Polygon(t["points"]).centroid.coords[0])
        kind = t["kind"]
        if kind == "tourism=information" and tags.get("information") in ("guidepost", "map", "board"):
            put("map" if tags["information"] != "guidepost" else "guide", x, z, 0.5, heading, tries=4, t=tags.get("destination", tags.get("name", "")))
        elif kind == "highway=bus_stop":
            i = STRtree([r["line"] for r in roads]).query_nearest(Point(x, z))[0]
            q = shapely.ops.nearest_points(Point(x, z), roads[i]["line"])[1]
            toward = compass(q.x - x, q.y - z)
            away = math.dist((x, z), (q.x, q.y)) or 1
            ux, uz = (x - q.x) / away, (z - q.y) / away
            put("busstop", x, z, 0.15, toward, tries=3, way=0.5, t=tags.get("ref", ""))
            if tags.get("shelter") == "yes":
                put("shelter", x + ux * 2.2 - uz * 3, z + uz * 2.2 + ux * 3, 1.5, toward, tries=5, way=0.4)

    # A name sign beside each main entrance.
    for place, (label, entrances) in places.items():
        for e in entrances[:1]:
            (x, z), a = e["wall"], math.radians(e["facing"])
            ox, oz = math.sin(a), -math.cos(a)  # out of the door
            sx, sz = -oz, ox  # to the side
            if not CORE.buffer(120).contains(Point(x, z)) or e["kind"] in ("emergency", "service", "staircase", "garage"):
                continue
            side = random.choice((1, -1))
            for d in (7, 5.5, 9, 11):
                if put("monolith", x + ox * d + sx * side * 4.4, z + oz * d + sz * side * 4.4, 0.85, None, tries=4.5, way=1.1, t=label, c=place):
                    break
    # Ground boxes for power and water beside roads.
    for r in roads:
        if CORE.contains(r["line"]) and r["line"].length > 60 and random.random() < 0.6:
            (x, z), (dx, dz) = along(r["line"], r["line"].length * random.uniform(0.3, 0.7))
            side = random.choice((1, -1))
            gap = (r["right"] if side > 0 else r["left"]) + 3.4
            put("utility", x - dz * side * gap, z + dx * side * gap, 1.1, compass(dz * side, -dx * side), tries=4, way=1.2)
    return out, free


def path_lamps(known, edges, clear, free_test, mapped):
    """Path lamps: those seen in photographs, OpenStreetMap positions, then every 27 m along the main walks where none is known."""
    out, spots = [], [(l["x"], l["z"]) for l in known]
    kerb = Edge(clear)

    def add(x, z, height, heading=0, kind="path"):
        spots.append((x, z))
        out.append({"x": round(x, 2), "z": round(z, 2), "heading": heading, "height": height, "kind": kind, "green": False})

    for x, z in SEEN_LAMPS:
        add(x, z, 4.5)
    for t in mapped:
        x, z = t["points"][0]
        if min((math.dist((x, z), s) for s in spots), default=99) > 8:
            tags = t["tags"]
            height = float(tags["height"]) if tags.get("height", "").replace(".", "").isdigit() else 4.5
            if free_test(x, z, 0.1, 0.3):
                add(x, z, max(height, 3.5))
    for way in edges:
        if way.length < 10 or not CORE.contains(way):
            continue
        s = 5.0
        while s < way.length - 2:
            (x, z), (dx, dz) = along(way, s)
            for side in (1, -1):
                half = reach(kerb, x, z, -dz * side, dx * side, 9)
                px, pz = x - dz * side * (half + 0.55), z + dx * side * (half + 0.55)
                if half < 8.5 and min((math.dist((px, pz), q) for q in spots), default=99) > 25 and free_test(px, pz, 0.12, 0.6):
                    add(px, pz, 4.5)
                    break
            s += 4
    return out


WALK = 1.0  # metres: half the width of a common walk


def stairs(things, rail, clear, built, paths, ground):
    """Outdoor steps: ends (first point is the lower one when the map says so), width, riser count if known. The map draws them
    up to the middle of the walk that passes their foot; here they begin beside it."""
    kerb = Edge(clear)
    ends = {}
    for e in paths["edges"]:
        if e["kind"] == "outdoor":
            a, b = ([paths["nodes"][e[k]][v] for v in "xz"] for k in "ab")
            for here, to in ((a, [*e.get("pts", []), b][0]), (b, [a, *e.get("pts", [])][-1])):
                ends.setdefault(tuple(here), []).append(np.arctan2(to[1] - here[1], to[0] - here[0]))
    station = [LineString(s["points"]) for s in rail["stairs"]] if rail else []
    # The map also draws a flight up to the middle of the landing in front of a door. Here it ends where that begins.
    landings = shapely.union_all([Polygon([(d["x"] + d["ax"] * o - d["az"] * a, d["z"] + d["az"] * o + d["ax"] * a) for o, a in
                                           ((-1, -1.5), (LANDING, -1.5), (LANDING, 1.5), (-1, 1.5))]) for d in lay_ground.public_doors()])
    out = []
    for t in things:
        tags = t["tags"]
        if t["kind"] != "highway=steps" or tags.get("indoor") == "yes" or tags.get("tunnel") or len(t["points"]) < 2:
            continue
        line = LineString(t["points"])
        if line.length < 0.7 or not WORLD.contains(line) or any(s.distance(line) < 0.5 for s in station):
            continue
        if line.intersection(built).length > line.length * 0.5:
            continue
        up = ground(*line.coords[0]) <= ground(*line.coords[-1])
        (x, z), (dx, dz) = along(line, 0 if up else line.length)
        met = [t for (a, b), turns in ends.items() if math.hypot(a - x, b - z) < 0.1 for t in turns]
        if line.length > 3 and any(abs(math.cos(t) * dx + math.sin(t) * dz) < 0.7 for t in met):
            line = shapely.ops.substring(line, *((WALK, line.length) if up else (0, line.length - WALK)))
        if any(landings.contains(Point(end)) for end in (line.coords[0], line.coords[-1])):
            line = max(shapely.get_parts(line.difference(landings)), key=lambda l: l.length)
        (x, z), (dx, dz) = along(line, line.length / 2)
        width = float(tags["width"]) if tags.get("width", "").replace(".", "").isdigit() else 0
        if not width:
            right, left = reach(kerb, x, z, -dz, dx, 6), reach(kerb, x, z, dz, -dx, 6)
            width = min(max(right + left, 1.8), 7) if clear.contains(Point(x, z)) and max(right, left) < 6 else 2.4
            # Keep the steps centred between the edges of the walk they belong to.
            if clear.contains(Point(x, z)) and max(right, left) < 6:
                shift = (right - left) / 2
                line = shapely.affinity.translate(line, -dz * shift, dx * shift)
        points = list(line.coords)
        if tags.get("incline") == "down":
            points.reverse()
        out.append({"p": flat(points), "w": round(width, 2), "n": int(tags.get("step_count", 0) or 0), "rail": tags.get("handrail") != "no"})
        if tags.get("ramp:wheelchair") == "yes" and not out[-1]["n"]:
            out[-1]["ramp"] = True  # Mapped as steps, but wheelchairs roll here.
    flights = shapely.union_all([LineString(list(zip(s["p"][::2], s["p"][1::2]))).buffer(s["w"] / 2 + 0.25, cap_style="flat") for s in out if "ramp" not in s])
    for s in out:
        if "ramp" in s:  # It ends beside the steps it leads around.
            s["p"] = flat(max(shapely.get_parts(LineString(list(zip(s["p"][::2], s["p"][1::2]))).difference(flights)), key=lambda l: l.length).coords)
    return out


def main():
    kinds = lay_ground.kinds()
    built, inside = footprints()
    things = osm("street.json") or []
    rail = osm("rail.json")
    paths = osm("paths.json")
    tracks = shapely.union_all([LineString(t["points"]) for t in rail["tracks"]]) if rail else Point(9e5, 0)

    area, curbs = road_level(kinds, tracks.buffer(14))
    clear = shapely.union_all([p for k in ("road", "paved", "sidewalk", "concrete", "path") for p in kinds[k]]).buffer(0.06).buffer(-0.06)
    shapely.prepare(clear)

    ponds, lift = pools(kinds.get("water", []), terrain())
    lift += strays(clear)
    lift += behind_walls(paths)
    lift += doorsteps(terrain(lift))
    lift += over_ponds(kinds.get("water", []), paths, terrain())
    lift += below_terrace(lift, paths)
    sunk, level = ramps(terrain())
    lift += level
    lift += beside_plaza(lift)
    lift += under_plaza(lift)
    lift += to_sills(lift)
    lift += to_doorsteps(lift)
    lift += levels()
    steps = stairs(things, rail, clear, built, paths, smoothed(lift)[2])
    lift += beside_slopes(steps, lift)
    lift += levels()
    nodes = paths["nodes"] if paths else []
    walks, crossing_ways = [], []
    for e in paths["edges"] if paths else []:
        if e["kind"] == "indoor":
            continue
        a, b = nodes[e["a"]], nodes[e["b"]]
        line = LineString([(a["x"], a["z"]), *e.get("pts", []), (b["x"], b["z"])])
        if line.length > 0.2:
            walks.append((line, e))
    route_lines = [w for w, _ in walks]
    foot = [w for w, e in walks if e["on"] not in ("road", "parking")]

    shapely.prepare(area)
    ramp_tree = STRtree(foot)
    driven = [(w, e) for w, e in walks if e["on"] in ("road", "parking") and not e.get("layer")]
    soft = clear.union(shapely.union_all(kinds["gravel"]))  # back lanes are gravel
    shapely.prepare(soft)
    drive_tree = STRtree([w for w, _ in driven])
    profiles = [curb_profile(c, lowered(c, area, clear, soft, ramp_tree, (drive_tree, driven))) for c in curbs]

    signs = road_signs(area)
    signals = [spot(r, "point") for r in city("qr97-4jvx", "point") if r.get("int_type", "").startswith("Traffic signal")]
    roads = streets(area)
    paint = road_paint(roads, area, shapely.union_all(kinds["road"]).buffer(0.5).difference(DECK), signs, signals, foot, [t for t in things if t["kind"] == "highway=crossing"])
    cross = paint.pop("cross")
    hydrants = [[*flat([spot(r, "point")]), round(float(r.get("rotation") or 0))]
                for d in ("5qgc-b482", "h4dj-4jg8") for r in city(d, "point")]
    hydrants = [h for h in hydrants if WORLD.contains(Point(h[:2])) and not area.contains(Point(h[:2])) and not built.contains(Point(h[:2]))]
    known = [l for l in lamps(area, built) if not DECK.contains(Point(l["x"], l["z"]))]

    crossings = shapely.union_all([LineString([c[:2], c[2:4]]) for c in cross] or [Point(9e5, 0)])
    posts = shapely.union_all([Point(p["x"], p["z"]) for p in (*known, *signs)]).buffer(0.5)
    taboo = shapely.union_all([built.buffer(0.6), crossings.buffer(3), posts])
    stalls, unreal = (on_even_ground(parking(kinds, taboo, sports), terrain(lift)) for sports in (False, True))
    manholes, potholes = street_details(roads, area, kinds, stalls)
    wells, covers = walk_details(foot, clear, area, built, steps)

    taken = [(h[0], h[1], 0.5) for h in hydrants] + [(l["x"], l["z"], 0.3) for l in known] + [(s["x"], s["z"], 0.2) for s in signs]
    for s in steps:
        line = LineString(list(zip(s["p"][::2], s["p"][1::2])))
        taken += [(*line.interpolate(d).coords[0], s["w"] / 2 + 0.4) for d in np.arange(-0.5, line.length + 1, 0.8)]
    for p, w, _ in RAMPS:
        line = LineString(p)
        taken += [(*line.interpolate(d).coords[0], w / 2 + 0.8) for d in np.arange(0, line.length + 1, 1.5)]
    for strip in RESERVED:
        taken += [(*strip.interpolate(d).coords[0], 1.6) for d in np.arange(0, strip.length + 1, 0.8)]
    names = {p["id"]: p["name"] for p in json.loads((HERE / "campus" / "places.json").read_text())}
    places = {k: (names.get(k, k), v["entrances"]) for k, v in (paths["places"] if paths else {}).items() if v["entrances"]}
    taken += [(x, z, 1) for x, z in (*SEEN_LAMPS, SEEN_GUIDE)]
    ground_taken = shapely.union_all([built, *[p.buffer(0.6) for p in kinds.get("water", [])]])
    items, free = furniture(area, clear, ground_taken, taken, route_lines, places, things, roads, stalls)
    walkable = [w for w, e in walks if e["kind"] == "outdoor" and e["on"] in ("path", "sidewalk", "plaza") and clear.contains(w.interpolate(0.5, normalized=True))]
    items.append({"k": "guide", "x": SEEN_GUIDE[0], "z": SEEN_GUIDE[1], "h": 60, "t": ""})
    extra = path_lamps(known, walkable, clear, free, [t for t in things if t["kind"] == "highway=street_lamp"])

    ploughed, count = snow_heaps(kinds, area, stalls, unreal, route_lines)
    turns = corner_heaps(clear, route_lines, free, count)

    walls = [LineString(t["points"]).simplify(0.1).difference(SUNK) for t in things  # ramps bring their own walls
             if t["kind"] in ("barrier=retaining_wall", "barrier=wall", "barrier=jersey_barrier") and tags_outdoor(t) and WORLD.contains(LineString(t["points"]))]
    walls = [{"p": flat(l.coords), "k": "wall"} for w in walls for l in getattr(w, "geoms", [w]) if l.length > 1]

    credit = "Contains information licensed under the Open Government Licence - City of Calgary"
    write(OUT, {
        "source": credit,
        "built": rings(built.simplify(0.1)), "inside": rings(inside.buffer(-0.4).buffer(0.4).simplify(0.1)),
        "paint": paint, "stalls": [[round(x, 2), round(z, 2), h] for x, z, h in stalls],
        "lamps": [pack_lamp(l) for l in known], "hydrants": hydrants,
        "signs": [[round(s["x"], 2), round(s["z"], 2), s["heading"], s["kind"], s["up"], *([street_name(roads, s)] if s["kind"] == "name" else [])] for s in signs],
        "signals": signal_posts(signals, paint["bar"], area, built), "drains": drains(curbs, area) + wells,
        "manholes": [m for m in manholes + covers if clear.contains(Point(m[:2]).buffer(0.35))], "potholes": potholes, "heaps": ploughed,
    })
    write(HERE / "osm" / "streets.json", {
        "source": f"OpenStreetMap contributors, ODbL 1.0. {credit}",
        "low": rings(area), "clear": rings(clear.simplify(0.05)), "pools": ponds, "decks": DECKS, "lift": [list(p) for p in dict(map(tuple, lift)).items()],
        "curbs": profiles, "crossings": cross, "steps": steps, "walls": walls, "ramps": sunk, "gravel": rings(lay_ground.between_tracks()),
        "lamps": [pack_lamp(l) for l in extra], "things": items, "heaps": turns, "trodden": trodden(walks, clear),
    })
    kinds_count = {}
    for i in items:
        kinds_count[i["k"]] = kinds_count.get(i["k"], 0) + 1
    print(f"{len(curbs)} curbs {sum(c.length for c in curbs) / 1000:.0f} km, {len(stalls)} stalls, {len(known)}+{len(extra)} lamps, "
          f"{len(signs)} signs, {len(steps)} steps, {len(potholes)} potholes, {len(turns)} heaps at corners of lawns, "
          f"{len(cross)} crossings, paint { {k: len(v) for k, v in paint.items()} }, {kinds_count}")


def tags_outdoor(t):
    return len(t["points"]) > 1 and t["tags"].get("indoor") != "yes"


def pack_lamp(lamp):
    return [round(lamp["x"], 2), round(lamp["z"], 2), round(lamp["heading"]), lamp["height"], lamp["kind"], int(lamp["green"])]


def write(path, data):
    path.parent.mkdir(exist_ok=True)
    path.write_text(json.dumps(data, separators=(",", ":")) + "\n")
    print(f"{path.name}: {path.stat().st_size / 1e6:.2f} MB, " + ", ".join(f"{k} {len(json.dumps(v)) // 1000}k" for k, v in data.items()))


if __name__ == "__main__":
    main()
