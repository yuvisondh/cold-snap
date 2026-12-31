"""Paving, lawns and ponds newer than the City's survey -> data/osm/surfaces.json, in world metres.

The City mapped the ground before the courts around the student commons, Swann Mall and the Taylor
Quad were rebuilt. The outlines in data/osm/ground.json and the walks in data/osm/paths.json replace
it there. The file has the same shape as data/city/surfaces.json and is painted after it, so later
entries win; its extra kind "grass" removes old paving.

OpenStreetMap data is under the ODbL, see data/osm/LICENSE.md.
"""
import heapq
import json
import math
from pathlib import Path

import numpy as np
import shapely
from shapely import STRtree, make_valid, union_all
from shapely.geometry import LineString, Point, Polygon, box

HERE = Path(__file__).parent
OUT = HERE / "osm" / "surfaces.json"
# Walks without an outline are drawn this wide, and only where people really go.
WALK = 2.2
CORE = box(-560, -420, 420, 420)
# Open ground below storeys that stick out over a door, where the City's shapes have walls down to the
# ground: the two corners at the door, the two outer ones, and the level of the door's floor.
OVERHANGS = [
    ([(-171.9, -125.6), (-167.0, -116.9), (-175.7, -112.0), (-180.6, -120.7)], 4.78),  # Taylor Institute
    ([(-123.6, -141.5), (-128.6, -150.2), (-121.8, -154.1), (-116.9, -145.4)], 5.0),
    # Forecourts where the City's 2 m survey runs through the building: MacEwan centre, two courts of Murray Fraser Hall.
    ([(-212.3, -53.0), (-197.9, -61.3), (-200.9, -66.6), (-215.3, -58.3)], 4.66),
    ([(82.7, 117.1), (87.5, 117.3), (87.3, 121.4), (82.5, 121.3)], -2.52),
    ([(107.2, 103.9), (109.6, 101.2), (113.4, 104.7), (111.0, 107.4)], -2.5),
]
# Open ground that find_porches.py leaves out, because the gap that leads there is narrower than those people walk through.
SLOTS = [
    [(-225.2, -237.47), (-219.6, -237.47), (-219.6, -235.6), (-225.2, -235.6)],  # between Engineering and ICT, beside the south door
    [(-451.8, 304.3), (-450.3, 306.9), (-454.3, 309.1), (-455.7, 306.6)],  # behind the panes before the north door of the Olympic Oval
    [(-384.88, 292.02), (-382.83, 292.69), (-383.3, 294.11), (-385.7, 294.7)],  # behind the low walls on both sides of the east door of Kinesiology A
    [(-383.83, 288.47), (-382.12, 289.03), (-381.43, 288.52), (-381.72, 287.79), (-383.12, 286.29)],
]
HARD = ("road", "paved", "sidewalk", "concrete", "path")
STRIP = 0.9  # metres; the narrowest boulevard between a curb and a walk is wider


def read(path):
    return json.loads((HERE / path).read_text())


def shape(rings):
    return make_valid(Polygon(rings[0], rings[1:]))


def pieces(area, least=0.5):
    return [p for p in getattr(area, "geoms", [area]) if isinstance(p, Polygon) and p.area > least]


def outlines(area, least=0.5):
    return [[[[round(x, 2), round(z, 2)] for x, z in r.coords[:-1]] for r in (p.exterior, *p.interiors)] for p in pieces(area, least)]


def kinds(newest=None):
    """What lies on the ground, as a list of areas for each kind, with the newest survey on top."""
    layers = [{}, {}]
    for layer, surfaces in zip(layers, (read("city/surfaces.json"), newest or read("osm/surfaces.json"))):
        for s in surfaces:
            layer.setdefault(s["kind"], []).append(shape(s["rings"]))
    old, new = layers
    top = union_all([a for v in new.values() for a in v])
    shapely.prepare(top)
    # Only the few old shapes under the new ones have to be cut.
    cut = lambda a: pieces(a.difference(top), 0.05) if top.intersects(a) else pieces(a, 0)  # noqa: E731
    return {k: [p for a in old.get(k, []) for p in cut(a)] + new.get(k, []) for k in {**old, **new} if k != "grass"}


def buildings():
    faces = [Polygon([(x, z) for x, _, z in f]) for b in read("city/buildings.json") if "over" not in b for f in b["faces"] if len(f) > 2]
    return union_all([make_valid(f) for f in faces if f.area > 0.05]).buffer(0.05).buffer(-0.05)


def outdoors():
    """Ground inside the City's outlines that is open to the sky's side: porches, colonnades, below bridges."""
    path = HERE / "city" / "porches.json"
    rings = json.loads(path.read_text()) if path.exists() else []
    return union_all([make_valid(Polygon(r)) for r in [*rings, *[ring for ring, _ in OVERHANGS], *SLOTS]])


def public_doors():
    return [d for d in read("osm/openings.json") if d["kind"] == "door"]


def before(door, near, far, half):
    """A rectangle in front of a door, from `near` to `far` metres out and `half` to both sides."""
    x, z, ax, az = (door[k] for k in ("x", "z", "ax", "az"))
    return Polygon([(x + ax * o - az * s, z + az * o + ax * s) for o, s in ((near, -half), (far, -half), (far, half), (near, half))])


def way(start, goal, blocked, paved, reach):
    """Shortest walk from a point to an area, half a metre at a time and rather on paving, or None. Corners are cut where nothing is in the way."""
    n = int(reach * 4) + 1
    xs, zs = np.meshgrid(start[0] + (np.arange(n) - n // 2) / 2, start[1] + (np.arange(n) - n // 2) / 2)
    here = box(xs.min(), zs.min(), xs.max(), zs.max())
    shut = blocked.intersection(here).difference(Point(start).buffer(1.6))
    masks = []
    for area in (shut, goal.intersection(here), paved.intersection(here)):
        shapely.prepare(area)
        masks.append(shapely.contains_xy(area, xs, zs))
    wall, there, easy = masks
    first = (n // 2, n // 2)
    cost, came, queue = {first: 0.0}, {}, [(0.0, first)]
    while queue:
        so_far, at = heapq.heappop(queue)
        if so_far > cost[at]:
            continue
        if there[at]:
            line = [at]
            while line[-1] in came:
                line.append(came[line[-1]])
            turns = [q for p, q, r in zip(line, line[1:], line[2:]) if (q[0] - p[0], q[1] - p[1]) != (r[0] - q[0], r[1] - q[1])]
            points = [(float(xs[p]), float(zs[p])) for p in (first, *turns[::-1], at)]
            out = [points[0]]
            while out[-1] != points[-1]:
                left = points[points.index(out[-1]) + 1:]
                out.append(next((p for p in left[::-1] if not shut.intersects(LineString([out[-1], p]))), left[0]))
            return LineString(out) if len(out) > 1 else None
        for dj, di in ((1, 0), (-1, 0), (0, 1), (0, -1), (1, 1), (1, -1), (-1, 1), (-1, -1)):
            to = (at[0] + dj, at[1] + di)
            if not (0 <= to[0] < n and 0 <= to[1] < n) or wall[to]:
                continue
            total = so_far + math.hypot(dj, di) / 2 * (0.6 if easy[to] else 1)
            if total < cost.get(to, math.inf):
                cost[to], came[to] = total, at
                heapq.heappush(queue, (total, to))
    return None


def under_roofs(ground):
    """Paving of the open ground below roofs and bridges: at doors, where most of its rim is paved, and where a walk goes through."""
    hard = [p for k in HARD for p in ground.get(k, [])]
    tree = STRtree(hard)
    doors = union_all([Point(d["x"] + d["ax"], d["z"] + d["az"]).buffer(9) for d in public_doors()])
    known = union_all([Polygon(ring) for ring, _ in OVERHANGS])
    deep = buildings().buffer(-0.7)
    out = []
    for p in pieces(outdoors()):
        near = union_all([hard[i].intersection(box(*p.bounds).buffer(14)) for i in tree.query(p, "dwithin", 12)])
        rim = p.exterior.difference(deep)
        if p.intersects(known) or rim.intersection(near.buffer(0.8)).length > 0.5 * rim.length:
            out.append(p)
        else:
            # The City's paving stops at its outlines, on both sides of a bridge.
            out += [p.intersection(near.buffer(5.2).buffer(-5.2)).buffer(-0.6).buffer(0.6), p.intersection(doors)]
    return union_all(out).buffer(0.3, join_style="mitre")


def door_paving(ground):
    """Paving 2.5 m deep before every public door and a way 2 m wide to the nearest walk, wherever one of them is missing."""
    hard = union_all([p for k in HARD for p in ground.get(k, [])]).buffer(0.05).buffer(-0.05)
    built = buildings().difference(outdoors())
    trees = read("city/trees.json")
    tall = [k not in ("dogwood", "rose", "hedge", "juniper", "lilac", "reed", "boulder") for k in trees["kinds"]]
    stems = np.array([(x, z, trunk / 2 + 0.2) for x, z, kind, _, _, trunk in trees["rows"] if tall[kind]])
    trunks = union_all(shapely.buffer(shapely.points(stems[:, :2]), stems[:, 2], quad_segs=2))
    beds = union_all([shape(r) for r in read("osm/ground.json")["beds"]])
    fences = union_all([LineString(t["points"]).buffer(0.2) for t in read("osm/street.json") if t["kind"].startswith("barrier=") and len(t["points"]) > 1 and t["kind"] != "barrier=kerb"])
    shut = union_all([built, trunks, beds, fences, *ground.get("water", [])]).buffer(1.05, quad_segs=2)
    # The City's narrowest walks are 1.2 m wide.
    walks = max(pieces(hard.buffer(-0.6)), key=lambda p: p.area)
    out, lonely = [], []
    for door in public_doors():
        if built.contains(Point(door["x"] + door["ax"] * 1.6, door["z"] + door["az"] * 1.6)):
            continue  # Opens into the building next to it.
        apron = before(door, -0.1, 2.5, door["width"] / 2 + 0.6).difference(built)
        new = [apron] if apron.difference(hard).area > 0.03 * apron.area else []
        start = (door["x"] + door["ax"] * 1.6, door["z"] + door["az"] * 1.6)
        if walks.distance(Point(start)) > 0.5:
            walk = way(start, walks, shut, hard, 40) or way(start, walks, shut, hard, 120)
            if walk:
                new.append(walk.buffer(1.05, cap_style="round", join_style="round", quad_segs=4))
            else:
                lonely.append(door)
        out += new
    laid = union_all(out).buffer(0.3).buffer(-0.3).difference(built).difference(hard)
    # Slivers along old paving are gaps between two surveys, not walks.
    return union_all([p for p in pieces(laid, 0.2) if p.buffer(-0.05).area > 0.1]).buffer(0.03), lonely


def strips(ground):
    """Strips of lawn under 0.9 m wide between two pavings: gaps between two surveys, too narrow to mow. Beds stay."""
    hard = union_all([p for k in HARD if k != "road" for p in ground.get(k, [])])
    other = [*ground.get("road", []), *ground.get("water", []), *(shape(r) for r in read("osm/ground.json")["beds"])]
    gap = hard.buffer(STRIP / 2, join_style="mitre").buffer(-STRIP / 2, join_style="mitre").difference(hard).difference(union_all([buildings(), *other]))
    thin = union_all([p for p in pieces(gap, 0.3) if p.buffer(-0.06).area > 0.1])
    return thin.buffer(0.03, join_style="mitre").difference(union_all(other))  # over the edge of the walks, never over a curb


def tracks():
    return union_all([LineString(t["points"]) for t in read("osm/rail.json")["tracks"] if "service" not in t])


PAST_PLATFORM = box(440, -173, 500, -105)


def between_tracks():
    """Gravel from the end of the platform to where the two tracks meet the crossovers: a photo shows it beside the platform. Further on it is a guess."""
    return tracks().buffer(9).buffer(-9).intersection(PAST_PLATFORM)


def main():
    ground = read("osm/ground.json")
    city = {}
    for s in read("city/surfaces.json"):
        a = shape(s["rings"])
        if a.intersects(CORE):
            city.setdefault(s["kind"], []).append(a.intersection(CORE))
    old = {k: union_all(v) for k, v in city.items()}
    roads = old["road"].union(old["paved"])
    built = buildings().intersection(CORE)

    area = lambda name: union_all([shape(r) for r in ground[name]])  # noqa: E731
    ponds, planted = area("ponds"), union_all([area("lawns"), area("beds"), area("prairie")])
    pavers = union_all([shape(p["rings"]) for p in ground["pavers"]]).difference(roads)
    walks = area("walks").difference(roads)
    # The two surveys leave narrow gaps between paving and walls or curbs that are paving in reality.
    paved = pavers.union(walks)
    known = built.union(roads).union(old["sidewalk"])
    gaps = paved.union(known.intersection(paved.buffer(3))).buffer(0.7, join_style="mitre").buffer(-0.7, join_style="mitre")
    pavers = pavers.union(gaps.difference(known).difference(paved).difference(planted).difference(ponds).buffer(0.01))
    paved = pavers.union(walks)

    # Everything the new outlines cover, a little beyond their edge so that no thin rest of an old walk stays.
    new = paved.union(ponds).union(planted.intersection(paved.convex_hull)).buffer(0.8).buffer(-0.4).difference(roads).difference(old["sidewalk"].difference(paved.buffer(-0.3)).intersection(roads.buffer(2.5)))

    nodes = read("osm/paths.json")["nodes"]
    hard = union_all([old[k] for k in HARD]).difference(new).union(paved).union(built).union(ponds)
    parts = pieces(hard, 0)
    tree = STRtree(parts)
    missing = []
    for e in read("osm/paths.json")["edges"]:
        if e["kind"] != "outdoor" or e["on"] not in ("path", "plaza", "sidewalk") or e.get("layer") or e.get("up"):
            continue
        a, b = nodes[e["a"]], nodes[e["b"]]
        line = LineString([(a["x"], a["z"]), *e.get("pts", []), (b["x"], b["z"])])
        if not CORE.contains(line):
            continue
        for i in tree.query(line, predicate="intersects"):
            line = line.difference(parts[i])
        if line.length > 1.5:
            # Reaching a little into the paving at both ends leaves no notch there.
            missing.append(line.buffer(WALK / 2, cap_style="square"))
    lines = union_all(missing).difference(hard)
    lines = union_all([p for p in pieces(lines, 2) if p.buffer(-0.5).area > 1])

    out = [{"kind": "grass", "rings": r} for r in outlines(new)]
    out += [{"kind": "concrete", "pavers": True, "rings": r} for r in outlines(pavers.simplify(0.03))]
    out += [{"kind": "concrete", "rings": r} for r in outlines(walks.difference(pavers).simplify(0.03)) + outlines(lines.simplify(0.05))]
    out += [{"kind": "water", "rings": r} for r in outlines(ponds)]
    out += [{"kind": "gravel", "rings": r} for r in outlines(between_tracks())]
    out += [{"kind": "concrete", "rings": r} for r in outlines(under_roofs(kinds(out)).simplify(0.05))]
    doors, lonely = door_paving(kinds(out))
    out += [{"kind": "concrete", "rings": r} for r in outlines(doors.simplify(0.05), 0.2)]
    thin = strips(kinds(out))
    out += [{"kind": "concrete", "rings": r} for r in outlines(thin)]
    OUT.write_text(json.dumps(out, separators=(",", ":")) + "\n")
    print(f"thin strips {thin.area:.0f} m2 in {len(pieces(thin))} pieces")
    print(f"before doors {doors.area:.0f} m2 in {len(pieces(doors))} pieces; no way found from {[(d['place'], d['x'], d['z']) for d in lonely]}")
    print(f"{OUT.name}: {OUT.stat().st_size / 1e3:.0f} kB, pavers {pavers.area:.0f} m2, walks {walks.area:.0f} m2, {lines.area:.0f} m2 more in lines, ponds {ponds.area:.0f} m2")


if __name__ == "__main__":
    main()
