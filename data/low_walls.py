"""Walls our models draw at the height of a person -> data/campus/fronts.json, so that nobody walks through one.

The City draws walls below roofs only, and where a storey sticks out its wall starts at the overhang: the glass and the
walls below are only in our own models. This file comes from those models alone (level 0), from no plan and no photograph.
For the City shapes named in it these walls count and the City's do not: those stand where our models are open or set back.
Run after `npm run models` and `node data/cut_models.mjs`, whenever a ground floor changes. With names of models behind
it, it does only those, into data/raw/fronts-some.json.

`walls`: City shape the wall belongs to, x1, z1, x2, z2 (outer side on the left hand from the first point to the second),
and the heights of its lower and upper edge. `shapes`: the model that stands for each City shape. `models`: a mark of each
model as it was when this file was made.
"""
import gzip
import json
import math
import sys
from pathlib import Path

import numpy as np
import shapely
import shapely.affinity
from shapely import STRtree, make_valid, union_all
from shapely.geometry import LineString, Polygon, box

import lay_ground
from fetch_streets import survey

HERE = Path(__file__).parent
OUT = HERE / "campus" / "fronts.json"
ABOUT = "Walls at the height of a person, made by data/low_walls.py from the building models alone: no plan, no photograph."
# A row stands at most this far behind a drawn face, where a shoulder would go into the glass, and at most this far
# before one: glass lies a little behind its frames.
BEHIND, BEFORE = 0.05, 0.12
# Nobody gets through a gap this wide, so a row runs on over it. Shorter rows than LEAST are left out.
GAP = 0.45
LEAST = 0.25
# Up to TALL above the ground a wall is a parapet with its own height. No row is higher than TOP above the ground.
TALL, TOP = 2.2, 3
# Half as wide as a person, for the ground that somebody can reach. What ends less than STEP above the ground stops nobody:
# people jump 0.46 m and step up 0.35 m, and snow lifts them. What starts more than HEAD above it is over their heads.
HALF, STEP, HEAD = 0.25, 1.1, 1.9
# The wall beside a door stays, this far from the door, also where the room behind is wider than the door.
BESIDE = 1.5
# So far an outer wall may stand inside the outline of its room.
EDGE = 0.45
# No body fits through between two rows as close as CRACK. Rows whose ends are so close meet at the corner, and what is
# still wider than SLIT and leads inside is closed.
CRACK, SLIT = 0.5, 0.3
# Where the ground of the page does not know a ledge that a model draws, people would walk down into it at its buried end.
LEDGES = [["1557609", 25.07, -265.33, 26.36, -265.33, 1.2, 4.5], ["1557609", 26.36, -265.33, 26.36, -262.5, 0.0, 4.5]]  # Earth Sciences, east side.
# City shapes that another part of the page draws and closes: they have no walls here.
ELSEWHERE = {"1371864": "STATION"}  # web/src/vehicles/station.ts


class Ground:
    """The lowest and the highest ground at points, as data/cut_models.mjs has them: the survey with its mended points, the
    floors of sunken ways, and the plaza over them."""

    def __init__(self):
        self.meta, self.grid = survey()
        streets = lay_ground.read("osm/streets.json")
        for i, y in streets["lift"]:
            self.grid.flat[i] = y
        self.ways = [(LineString(np.reshape(r["p"], (-1, 2))), r["w"] / 2, r["f"]) for r in streets["ramps"]]
        plaza = lay_ground.read("city/plaza.json")
        corners = np.reshape(plaza["v"], (-1, 3))[np.reshape(plaza["i"], (-1, 3))]
        flat = [Polygon(c[:, [0, 2]]) for c in corners]
        self.paved, self.heights = STRtree(flat), corners[:, :, 1].mean(1)

    def __call__(self, points):
        x, z = np.asarray(points, float).T
        u, v = (x - self.meta["x"]) / self.meta["cell"], (z - self.meta["z"]) / self.meta["cell"]
        c, r = np.floor(u).astype(int), np.floor(v).astype(int)
        fu, fv, g = u - c, v - r, self.grid
        low = (g[r, c] * (1 - fu) + g[r, c + 1] * fu) * (1 - fv) + (g[r + 1, c] * (1 - fu) + g[r + 1, c + 1] * fu) * fv
        spots = shapely.points(x, z)
        for line, half, floor in self.ways:
            on = shapely.distance(line, spots) <= half
            if on.any():
                stops = [line.project(shapely.Point(p)) for p in line.coords]
                low[on] = np.minimum(low[on], np.interp(shapely.line_locate_point(line, spots[on]), stops, floor))
        high = low.copy()
        for i, k in self.paved.query(spots, "intersects").T:
            low[i], high[i] = min(low[i], self.heights[k]), max(high[i], self.heights[k])
        return low, high

    def before(self, row):
        """The same for the ground where somebody stands before a wall, every metre along it."""
        m = math.hypot(row[2] - row[0], row[3] - row[1])
        d = (np.array(row[2:4]) - row[:2]) / m
        t = np.linspace(0, m, 2 + int(m))
        at = np.array(row[:2]) + t[:, None] * d
        both = [self(at + np.array([d[1], -d[0]]) * o) for o in (0.4, 1.2)]
        return t, np.minimum(both[0][0], both[1][0]), np.maximum(both[0][1], both[1][1])


def joined(faces, tall):
    """Few straight walls for many small faces: full walls first and the longest first, each with all that lies in its line."""
    a, b, low, high = faces[:, 0:2], faces[:, 2:4], faces[:, 4], faces[:, 5]
    length = np.linalg.norm(b - a, axis=1)
    way = (b - a) / length[:, None]
    todo = np.ones(len(faces), bool)
    out = []
    for i in np.lexsort((-length, ~tall)):
        if not todo[i]:
            continue
        d, n = way[i], np.array([way[i][1], -way[i][0]])
        off = np.stack([a @ n, b @ n]) - a[i] @ n
        along = np.sort(np.stack([a @ d, b @ d]), axis=0)

        def run(which):
            """From the first face to both sides, over small gaps."""
            order = which[along[0, which].argsort()]
            reach = np.maximum.accumulate(along[1, order])
            parts = np.r_[0, np.cumsum(along[0, order][1:] > reach[:-1] + GAP)]
            return order[parts == parts[np.flatnonzero(order == i)[0]]]

        same = run(np.flatnonzero(todo & (tall == tall[i]) & (way @ d > 0.95) & (np.abs(off) <= BEFORE).all(0)))
        # The row stands at the outermost face, all others lie a little behind it.
        line = off[:, same].max()
        own = run(same[off[:, same].min(0) >= line - BEFORE - 1e-9])
        lo, hi = along[0, own].min(), along[1, own].max()
        covered = todo & (off.min(0) >= line - BEFORE - 1e-9) & (off.max(0) <= line + BEHIND) & (along[0] >= lo - 0.01) & (along[1] <= hi + 0.01)
        covered[i] = True
        at = n * (a[i] @ n + line)
        out.append((*(d * lo + at), *(d * hi + at), low[covered].min(), high[covered].max()))
        todo &= ~covered
    return np.array(out)


def without(row, holes):
    """What is left of a row outside some holes in it: metres from its first point, and heights."""
    m = math.hypot(row[2] - row[0], row[3] - row[1])
    ends = sorted({0.0, m, *(min(max(t, 0.0), m) for hole in holes for t in hole[:2])})
    parts = []
    for lo, hi in zip(ends, ends[1:]):
        free = [(row[4], row[5])]
        for a, b, low, high in holes:
            if a <= (lo + hi) / 2 <= b:
                free = [part for foot, top in free for part in ((foot, min(top, low)), (max(foot, high), top)) if part[1] - part[0] > 0.02]
        for foot, top in free:
            before = next((p for p in parts if p[1] == lo and p[2:] == [foot, top]), None)
            if before:
                before[1] = hi
            else:
                parts.append([lo, hi, foot, top])
    d = (row[2:4] - row[:2]) / m
    return [np.array([*(row[:2] + d * lo), *(row[:2] + d * hi), foot, top]) for lo, hi, foot, top in parts if hi - lo >= LEAST]


def doorways(row, doors):
    """The openings of doors in a row. Nothing is kept above an outer door: at the sunken courts the City's survey lies above
    the door's floor, so the wall over the door would seem to stand in it."""
    p, q = row[:2], row[2:4]
    m = math.hypot(*(q - p))
    d = (q - p) / m
    n = np.array([d[1], -d[0]])
    out = []
    for door in doors:
        at, axis = np.array([door["x"], door["z"]]), np.array([door["ax"], door["az"]])
        square = axis @ n
        if abs(square) < 0.7:
            continue
        behind = ((at - p) @ n) / square
        # As blender/kit/openings.py cuts them: a passage half its depth to both sides of its place, a door far in.
        if -0.6 < behind < door["depth"] + 0.3 if door["kind"] == "door" else abs(behind) < door["depth"] / 2:
            t, half = (at - axis * behind - p) @ d, door["width"] / 2 / abs(square)
            top = math.inf if door["kind"] == "door" else door["y"] + door["height"] + 0.05
            out.append((t - half, t + half, door["y"] - 0.1, top))
    return out


def in_rooms(row, rooms, tree, doors):
    """Where a row stands inside a room, with more of a room before it. The wall beside a door is no such place, nor is an
    outer wall that stands a little inside the outline of its room."""
    line = LineString([row[:2], row[2:4]])
    d = (row[2:4] - row[:2]) / line.length
    out = []
    near = tree.query(line.buffer(1), "intersects")
    for k in near:
        outline, low, high = rooms[k]
        beside = [(a - BESIDE, b + BESIDE) for a, b, foot, top in doors if foot < high and top > low]
        level = union_all([rooms[i][0] for i in near if rooms[i][1] < high and rooms[i][2] > low])
        before = shapely.affinity.translate(level, -d[1] * EDGE, d[0] * EDGE)
        for part in shapely.get_parts(line.intersection(outline).intersection(before)):
            if part.length > 0.02:
                t = [line.project(shapely.Point(c)) for c in part.coords]
                stretch = [(min(t), max(t))]
                for a, b in beside:
                    stretch = [s for lo, hi in stretch for s in ((lo, min(hi, a)), (max(lo, b), hi)) if s[1] - s[0] > 0.02]
                out += [(*s, low, high) for s in stretch]
    return out


def hidden(rows, levels):
    """Which rows stand close behind another one that nobody gets past, or that is just as high."""
    a, b, foot, top = rows[:, 0:2], rows[:, 2:4], rows[:, 4], rows[:, 5]
    m = np.linalg.norm(b - a, axis=1)
    d = (b - a) / m[:, None]
    n = np.stack([d[:, 1], -d[:, 0]], 1)
    low, high = np.array([[v[1].min(), v[2].max()] for v in levels]).T
    gone = np.zeros(len(rows), bool)
    for i in np.argsort(m):
        middle, t = (a[i] + b[i]) / 2, d[i] * m[i] / 2
        off = np.einsum("ij,ij->i", middle - a, n)
        ends = np.stack([np.einsum("ij,ij->i", middle + e * t - a, d) for e in (-1, 1)])
        other = ~gone & (d @ d[i] > 0.97) & (off < 0.02) & (off > -0.35) & (ends.min(0) > -0.1) & (ends.max(0) < m + 0.1)
        other &= (foot <= np.maximum(foot[i], low[i]) + 0.3) & ((top >= top[i] - 0.05) | (top > high[i] + HEAD))
        other[i] = False
        gone[i] = other.any()
    return gone


def open_air(area, roofs):
    """The parts of an area with room to stand under the open sky. Strips between our walls and the City's roof edge are none."""
    return union_all([p for p in shapely.get_parts(area) if p.difference(roofs).buffer(-0.6).area > 1])


def cornered(rows):
    """Rows that nearly meet at a corner run on to the point where their lines cross."""
    line = np.array([r[1:5] for r in rows])
    ends = np.r_[line[:, :2], line[:, 2:]]
    n = len(rows)
    way = (line[:, 2:] - line[:, :2]) / np.linalg.norm(line[:, 2:] - line[:, :2], axis=1)[:, None]
    done = np.zeros(2 * n, bool)
    tree = STRtree(shapely.points(ends))
    pairs = tree.query(shapely.points(ends), "dwithin", CRACK)
    apart = np.linalg.norm(ends[pairs[0]] - ends[pairs[1]], axis=1)
    for i, j in pairs[:, np.argsort(apart)].T:
        a, b = i % n, j % n
        turn = way[a, 0] * way[b, 1] - way[a, 1] * way[b, 0]
        if i >= j or a == b or done[i] or done[j] or abs(turn) < 0.3 or min(rows[a][6], rows[b][6]) - max(rows[a][5], rows[b][5]) < 0.5:
            continue
        gap = ends[j] - ends[i]
        cross = ends[i] + way[a] * (gap[0] * way[b, 1] - gap[1] * way[b, 0]) / turn
        long = min((cross - ends[(k + n) % (2 * n)]) @ way[k % n] * (1 if k >= n else -1) for k in (i, j))
        if max(math.dist(cross, ends[i]), math.dist(cross, ends[j])) < CRACK and long > LEAST:
            ends[i] = ends[j] = cross
            done[i] = done[j] = True
    return [[r[0], *(round(float(v), 2) for v in (*ends[k], *ends[k + n])), *r[5:]] for k, r in enumerate(rows)]


def cracks(rows, ground, blocks, shut):
    """Short rows over the gaps through which a point, but no body, gets from the open into a hollow. `shut` are doors and rooms."""
    line = np.array([r[1:5] for r in rows])
    a, b, low, high = line[:, :2], line[:, 2:], *np.array([r[5:7] for r in rows]).T
    lines = shapely.linestrings(np.stack([a, b], 1))
    ends, own = np.r_[a, b], np.r_[np.arange(len(rows)), np.arange(len(rows))]
    level = ground(ends)[1]
    first = level[:len(rows)]
    holds = np.minimum(high - first, high - level[len(rows):]) > STEP
    tree, closed, roofs = STRtree(lines[holds]), STRtree(shut), lay_ground.buildings()
    held = np.flatnonzero(holds)
    found = {}
    for block in blocks:
        near, others = lines[held[tree.query(block, "intersects")]], shut[closed.query(block, "intersects")]
        reach = []
        for half in (HALF, SLIT / 2):
            free = block.difference(union_all(np.r_[shapely.buffer(near, half, quad_segs=2), shapely.buffer(others, SLIT / 2)]))
            reach.append(open_air(free, roofs))
        # Only where somebody could stand, not the slots within the walls.
        hollow = [p for p in shapely.get_parts(reach[1].difference(reach[0].buffer(HALF + 0.1)).intersection(roofs).buffer(-HALF)) if p.area > 0.5]
        if not hollow:
            continue
        inside = union_all(hollow).buffer(2 * HALF + 0.1)
        shapely.prepare(inside)
        for k in np.flatnonzero(holds[own] & shapely.contains_xy(inside, ends)):
            point = shapely.Point(ends[k])
            beside = [(point.distance(lines[j]), 1, j) for j in held[tree.query(point.buffer(CRACK), "intersects")] if j != own[k] and low[j] < level[k] + HEAD - 0.4]
            beside += [(point.distance(shut[j]), 0, j) for j in closed.query(point.buffer(CRACK), "intersects")]
            gap, wall, j = min(beside, default=(9, 0, 0))
            if SLIT <= gap < CRACK:
                over = [ends[k], np.array(shapely.shortest_line(point, lines[j] if wall else shut[j]).coords[1])][:: 1 if k >= len(rows) else -1]
                heights = (max(low[own[k]], low[j]), min(high[own[k]], high[j])) if wall else (low[own[k]], high[own[k]])
                if heights[1] > level[k] + STEP and heights[0] < level[k] + HEAD - 0.4:
                    found[k] = [rows[own[k]][0], *(round(float(v), 2) for v in np.r_[over[0], over[1]]), *heights]
    return [r for r in found.values() if r[1:3] != r[3:5]]


def main(only):
    ground = Ground()
    shapes = {b["id"]: b for b in lay_ground.read("city/buildings.json")}
    models = json.loads((HERE.parent / "web" / "public" / "models" / "index.json").read_text())
    drawn = json.loads((HERE / "raw" / "fronts.json").read_text())
    doors = lay_ground.read("osm/openings.json")
    rooms = []
    for piece in lay_ground.read("osm/indoor.json")["pieces"]:
        rings = [list(zip(r[::2], r[1::2])) for r in piece["rings"]]
        s = piece.get("slope")
        floors = (s[2], s[5]) if s else (piece["y"],) * 2
        rooms.append((make_valid(Polygon(rings[0], rings[1:])).buffer(0.01), min(floors), max(floors) + piece["h"]))
    tree = STRtree([r[0] for r in rooms])

    rows = []
    for model in models:
        faces = np.array(drawn[model["id"]]["faces"]).reshape(-1, 6)
        if not len(faces) or only and model["id"] not in only:
            continue
        d = faces[:, 2:4] - faces[:, 0:2]
        out = np.stack([d[:, 1], -d[:, 0]], 1) / np.linalg.norm(d, axis=1)[:, None]
        found = joined(faces, faces[:, 5] > ground((faces[:, 0:2] + faces[:, 2:4]) / 2 + out * 0.6)[1] + TALL)
        block = box(faces[:, [0, 2]].min(), faces[:, [1, 3]].min(), faces[:, [0, 2]].max(), faces[:, [1, 3]].max()).buffer(4)
        near = [d for d in doors if block.contains(shapely.Point(d["x"], d["z"]))]
        own = [union_all([LineString([(x, z) for x, _, z in [*f, f[0]]]) for f in shapes[s]["faces"]]) for s in model["shapes"]]
        first = len(rows)
        for row in found:
            open_doors = doorways(row, near)
            for part in without(row, [*open_doors, *in_rooms(row, rooms, tree, open_doors)]):
                middle = shapely.Point((part[:2] + part[2:4]) / 2)
                rows.append((model["shapes"][int(np.argmin([o.distance(middle) for o in own]))], part))
        print(f"{model['id']:14} {len(faces):6} faces, {len(found):5} in line, {len(rows) - first:5} without rooms, doors and pieces under {LEAST} m", flush=True)

    # Only what somebody can come to: ground that is reached from under the open sky without passing a wall or a door.
    lines = shapely.linestrings([[r[:2], r[2:4]] for _, r in rows])
    levels = [ground.before(r) for _, r in rows]
    stops = []
    for (_, r), (t, low, high) in zip(rows, levels):
        d = (r[2:4] - r[:2]) / t[-1]
        holds = (r[5] > high + STEP) & (r[4] < low + HEAD - 0.4)
        stops += [[r[:2] + d * t[i], r[:2] + d * t[i + 1]] for i in np.flatnonzero(holds[1:] & holds[:-1])]
    stops = shapely.linestrings(np.array(stops))
    walls = STRtree(stops)
    plugs = []
    for d in doors:
        low, high = (v[0] for v in ground([(d["x"] + d["ax"] * 0.5, d["z"] + d["az"] * 0.5)]))
        if d["y"] < high + STEP and d["y"] + d["height"] > low + STEP:
            plugs += [[(d["x"] - d["az"] * s - d["ax"] * o, d["z"] + d["ax"] * s - d["az"] * o) for s in (-d["width"] / 2 - 0.05, d["width"] / 2 + 0.05)] for o in (0, 0.3)]
    plugs = shapely.linestrings(plugs)
    closed = STRtree(plugs)
    roofs = lay_ground.buildings()
    out, blocks = [], []
    for model in models:
        mine = [i for i, (s, _) in enumerate(rows) if s in model["shapes"]]
        if not mine:
            continue
        block = box(*shapely.total_bounds(lines[mine])).buffer(3, join_style="mitre")
        blocks.append(block)
        solid = union_all(shapely.buffer(np.r_[stops[walls.query(block, "intersects")], plugs[closed.query(block, "intersects")]], HALF, quad_segs=2))
        reached = open_air(block.difference(solid), roofs).buffer(0.1)
        shapely.prepare(reached)
        kept = []
        for i in mine:
            shape, row = rows[i]
            m = math.hypot(*(row[2:4] - row[:2]))
            d = (row[2:4] - row[:2]) / m
            t = np.linspace(0, m, max(2, round(m / 0.1) + 1))
            hit = np.flatnonzero(shapely.contains_xy(reached, row[:2] + t[:, None] * d + np.array([d[1], -d[0]]) * (HALF + 0.05)))
            if not len(hit):
                continue
            low, high = max(row[4], levels[i][1].min() - 0.1), min(row[5], levels[i][2].max() + TOP)
            if high - low > 0.03 and low < levels[i][2].max() + HEAD:  # A rail is thin, and stops people all the same.
                kept.append(i)
                out.append([shape, *(round(float(v), 2) for v in row[:4]), math.floor(low * 10) / 10, math.ceil(high * 10) / 10])
        if kept:
            twice = hidden(np.array([w[1:] for w in out[-len(kept):]]), [levels[i] for i in kept])
            out[-len(kept):] = [w for w, t in zip(out[-len(kept):], twice) if not t]

    out += [r for r in LEDGES if any(r[0] in m["shapes"] for m in models if not only or m["id"] in only)]
    out = cornered(out)
    level = ground([r[0].representative_point().coords[0] for r in rooms])[1] + 1
    inside = [r[0] for r, y in zip(rooms, level) if r[1] < y < r[2]]
    added = cracks(out, ground, blocks, np.array([*plugs, *inside]))
    print(f"{len(added)} cracks closed")
    out += added
    whole = {
        "about": ABOUT,
        "models": {m["id"]: drawn[m["id"]]["mark"] for m in models},
        "shapes": {s: m["id"] for m in models for s in m["shapes"]} | ELSEWHERE,
        "walls": out,
    }
    text = json.dumps(whole, separators=(",", ":")) + "\n"
    print(f"{len(out)} rows, {sum(math.hypot(r[3] - r[1], r[4] - r[2]) for r in out):.0f} m, {len(text) / 1024:.0f} KB, {len(gzip.compress(text.encode())) / 1024:.0f} KB gzipped; {len(rows) - len(out)} more that nobody can come to or that stand behind another")
    (HERE / "raw" / "fronts-some.json" if only else OUT).write_text(text)


if __name__ == "__main__":
    main(sys.argv[1:])
