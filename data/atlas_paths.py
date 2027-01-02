"""Puts true buildings into the walking graph: lines from door to door over their real floors, their stairs and lifts, and the door of every room.

usage: python data/atlas_paths.py FOLDER PATHS OUT [ROOMS.csv] BUILDING...

FOLDER holds one file per building and links.json, PATHS is data/osm/paths.json. Neither FOLDER nor ROOMS nor OUT belongs in this repository. A room becomes
a place of its own, named by building and number, with its floor, whose entrances are the spots in front of its doors. For one in ROOMS whose door the atlas
does not know, `door` is false and the entrances are where its floor is reached.
"""
import csv
import heapq
import itertools
import json
import math
import sys
from pathlib import Path

import numpy as np
import shapely
from shapely.geometry import LineString, Point, Polygon
from shapely.ops import nearest_points, substring, unary_union

# Metres kept from walls, as people do who walk round a corner (ROUND in web/src/nav/inside.ts), and less where a floor is too narrow.
OFF = (0.42, 0.3, 0.15)
# Metres through something solid, half the wall a door stands in included, from which on a door is cut off.
CUT = 1.4
# Width of a flight of stairs where nobody knows it.
FLIGHT = 1.5
# Metres between a floor and a flight over it that leave room to walk: 2.1 m for the head and 0.3 m of ceiling.
HEAD = 2.4
# The steepest ramp for wheels, and how sure the atlas must be of a ramp, or of a link to another building.
STEEP, SURE = 1 / 12, 0.8
# A door of the public map is one of the building when it is this close and on the same height.
SAME = 4
# What a space can be. The first four are halls where visitors may walk through them.
HALLS = {"corridor", "gallery", "food", "bridge"}
USES = HALLS | {"hall", "stairs", "room", "front", "block", "lift", "parking", "washroom"}


def points(flat):
    return list(zip(flat[::2], flat[1::2]))


def floor_of(space, pillars, flights):
    """The floor one can walk on: inside the outline, not in its holes, pillars or flights of stairs."""
    shape = Polygon()
    for ring in space["rings"]:
        shape = shape.symmetric_difference(Polygon(points(ring)).buffer(0))
    return shape - unary_union([*pillars, *flights])


def called(building, space):
    """The name of a room, "SHED 10", from its place on a floor, "1.10"."""
    return f"{building} {space.split('.', 1)[1]}"


def parts_in(space, what):
    """Where steps or ramps lie in a hall: in their outline, under a line of some width or along an edge. Without any of these they take all of the hall there."""
    for p in space.get("parts", []):
        if p["what"] == what and "across" in p:
            yield LineString(p["across"]).buffer(0.3), p
        elif p["what"] == what and "rings" in p:
            yield floor_of(p, [], []), p
        elif p["what"] == what:
            yield LineString([p["line"][:2], p["line"][len(p["line"]) // 2:][:2]]).buffer(p.get("wide", 100) / 2, cap_style="flat").intersection(floor_of(space, [], [])), p


def sides(ramp, line):
    """The edges of a ramp that run along it. Nobody steps over them."""
    along = np.subtract(line[len(line) // 2:][:2], line[:2])
    for part in shapely.get_parts(ramp):
        for a, b in zip(part.exterior.coords, part.exterior.coords[1:]):
            if abs(np.subtract(b, a) @ along) > 0.7 * math.dist(a, b) * math.hypot(*along):
                yield LineString([a, b])


def climb(ramp):
    """How many metres a ramp rises, and over how many."""
    a, b = np.reshape(ramp["line"], (2, 3))
    return abs(b[2] - a[2]), math.dist(a[:2], b[:2])


def rolls(ramp):
    """Whether somebody on wheels can count on this ramp. The atlas rounds heights, so a centimetre more is no steeper."""
    rise, along = climb(ramp)
    return rise - 0.01 <= STEEP * along and ramp["sure"] >= SURE


def height(o, side):
    """The height of an opening on the side of one of its two spaces."""
    return o["y"] if side == o["joins"][0] else o.get("y_other", o["y"])


def shut(o):
    """Whether nobody walks through: a shut door, or a pane, a rail or a counter, which the atlas calls a line."""
    return o.get("closed") or o.get("shut") or o["kind"] == "line"


def even(o):
    """Whether the floor is equally high on both sides of an opening."""
    return abs(o["y"] - o.get("y_other", o["y"])) < 0.05


def middle(o):
    return tuple((p + q) / 2 for p, q in zip(o["a"], o["b"]))


def taken(stair, shaft, y):
    """Where nobody walks on a floor of this height: under and over the flights close to it, and all between their first and last step where they turn back in a shaft."""
    flights = [(np.array(f["line"][:2]), np.array(f["line"][3:5]), f.get("wide", FLIGHT)) for f in stair["flights"]
               if f["line"][2] - HEAD < y < f["line"][5] + HEAD]
    if not flights:
        return Polygon()
    out = unary_union([LineString([foot, head]).buffer(wide / 2, cap_style="flat") for foot, head, wide in flights]).convex_hull
    (foot, _, _), (_, head, _) = flights[0], flights[-1]
    up, on = (100 * (b - a) / math.dist(a, b) for a, b, _ in (flights[0], flights[-1]))
    if up @ on < 0:
        beyond, before = (LineString(ends).buffer(100, cap_style="flat") for ends in ((foot, foot + up), (head - on, head)))
        out = out.union(shaft.intersection(beyond).intersection(before))
    return out


def shortest(floor, spots, landings=None):
    """The shortest lines between all pairs of spots over a floor, as {(i, j): points}. Each spot may have its own part of the floor to land on."""
    # The last step mends a hole that the first one may leave outside the outline.
    inside = lambda off: floor.buffer(-off, join_style="mitre").simplify(0.05).buffer(0)
    free = inside(OFF[0])
    for near in OFF[1:]:
        # Closer to the walls only where the floor is too narrow: through a gap, or in a niche up to a door.
        closer = inside(near)
        strip = OFF[0] - near + 0.05
        # The limit is what a right angle needs. Sharper corners would reach far into the gap and leave its middle an island.
        narrow = closer.difference(free.buffer(strip, join_style="mitre", mitre_limit=1.5)).buffer(1.5 * strip + 0.05, join_style="mitre", mitre_limit=1.5)
        free = free.union(narrow.intersection(closer))
        # Two pointed corners leave a break too short to count as narrow.
        over = [LineString(nearest_points(a, b)) for a, b in itertools.combinations(shapely.get_parts(free), 2)]
        free = unary_union([free, *(l.buffer(0.05).intersection(closer) for l in over if l.length < 1 and closer.covers(l))])
    if free.is_empty:
        return {}
    lands = [free.intersection(part) for part in landings] if landings else [free] * len(spots)
    ends = [s if land.is_empty else nearest_points(land, Point(s))[0].coords[0] for s, land in zip(spots, lands)]
    # Something solid stands between a spot and the floor if it takes more than half a thick wall to get there.
    cut_off = {i for i, ends_of in enumerate(zip(spots, ends)) if lands[i].is_empty or LineString(ends_of).difference(floor).length > CUT}
    free = free.buffer(0.01)
    # A shortest line bends only at corners that stick into the floor.
    bends, arms = [], []
    for part in shapely.get_parts(free):
        part = shapely.geometry.polygon.orient(part)
        for ring in (part.exterior, *part.interiors):
            p = ring.coords[:-1]
            for a, b, c in zip(p[-1:] + p[:-1], p, p[1:] + p[:1]):
                if (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]) < 0:
                    bends.append(b), arms.append([np.subtract(q, b) / math.dist(q, b) for q in (a, c)])
    stops = ends + bends
    # It only touches such a corner, with both its walls on one side. That rules out most pairs before the slow look at the floor.
    i, j = np.triu_indices(len(stops), 1)
    along = np.subtract(np.array(stops)[j], np.array(stops)[i])
    along /= np.maximum(np.hypot(*along.T), 1e-9)[:, None]
    arms = np.array([[(0, 0), (0, 0)]] * len(ends) + arms)
    touches = np.full(len(i), True)
    for k in (i, j):
        sides = [along[:, 0] * arms[k, w, 1] - along[:, 1] * arms[k, w, 0] for w in (0, 1)]
        touches &= (np.minimum(*sides) > -0.02) | (np.maximum(*sides) < 0.02)
    pairs = list(zip(i[touches].tolist(), j[touches].tolist()))
    shapely.prepare(free)
    near = [[] for _ in stops]
    for (i, j), seen in zip(pairs, free.buffer(0.005).covers([LineString([stops[i], stops[j]]) for i, j in pairs])):
        if seen:
            metres = math.dist(stops[i], stops[j])
            near[i].append((j, metres)), near[j].append((i, metres))
    found = {}
    for start in range(len(spots)):
        best, came, queue = {start: 0}, {}, [(0, start)]
        while queue:
            metres, i = heapq.heappop(queue)
            for j, more in near[i] if metres == best[i] else ():
                if metres + more < best.get(j, math.inf) - 1e-9:
                    best[j], came[j] = metres + more, i
                    heapq.heappush(queue, (best[j], j))
        for end in range(start + 1, len(spots)):
            if end in best and not cut_off & {start, end}:
                way = [end]
                while way[-1] != start:
                    way.append(came[way[-1]])
                found[start, end] = [stops[i] for i in reversed(way)]
            elif math.dist(spots[start], spots[end]) < OFF[0]:
                # A door right at the head of steps, with no floor left between them.
                found[start, end] = [spots[start], spots[end]]
    return found


def listed(rows):
    """Building, number, floor and place of the rooms in a list, as far as it knows them."""
    for r in rows:
        floor = r["floor"].lstrip("0") or r["floor_guess"]
        yield r["building"], r["room"], "B1" if floor == "lower" else floor, (float(r["x"]), float(r["z"])) if r["x"] else None


def with_atlas(paths, atlas, links, rooms=()):
    """The walking graph with these buildings as the atlas has them, in place of their lines on the map."""
    for name, b in atlas.items():
        for s in b["spaces"]:
            if s["use"] not in USES:
                raise ValueError(f"{name} {s['id']}: nobody knows the use {s['use']!r}")
    # Stairs whose flights nobody knows are not built either.
    atlas = {name: {**b, "spaces": [{**s, "use": "hall"} if s["use"] in HALLS and s["public"] else s for s in b["spaces"]],
                    "stairs": [s for s in b["stairs"] if s.get("flights")]} for name, b in atlas.items()}
    nodes = [dict(n) for n in paths["nodes"]]
    edges = [e for e in paths["edges"] if e.get("in") not in atlas]
    places = dict(paths["places"])

    def node(x, z, y):
        nodes.append({"x": round(x, 2), "z": round(z, 2), "y": y})
        return len(nodes) - 1

    def join(a, b, line, **about):
        line = [tuple(round(v, 2) for v in p) for p in ((nodes[a]["x"], nodes[a]["z"]), *line, (nodes[b]["x"], nodes[b]["z"]))]
        line = [p for p, before in zip(line, [None, *line]) if p != before]
        metres = round(sum(map(math.dist, line, line[1:])), 1)
        edges.append({"a": a, "b": b, "m": metres, **about, **({"pts": [list(p) for p in line[1:-1]]} if len(line) > 2 else {})})

    def onward(name, other, door, y):
        """A node at a door to a house that the atlas has no spaces of. From there the line of the map leads on. None if it does not come by there."""
        theirs = {n for e in paths["edges"] if e.get("in") == other for n in (e["a"], e["b"])}
        near = []
        for e in paths["edges"]:
            a, b = nodes[e["a"]], nodes[e["b"]]
            line = LineString([(a["x"], a["z"]), *e.get("pts", []), (b["x"], b["z"])])
            low, high = sorted((a.get("y", y), b.get("y", y)))
            if e.get("in") == name and {e["a"], e["b"]} & theirs and line.distance(Point(door)) < SAME and low - 0.3 < y < high + 0.3:
                near.append((line.distance(Point(door)), line, e))
        if not near:
            return None
        at = node(*door, y)
        _, line, e = min(near, key=lambda n: n[0])
        along, about = line.project(Point(door)), {k: v for k, v in e.items() if k not in ("a", "b", "m", "pts")}
        if e["a"] in theirs:
            join(e["a"], at, substring(line, 0, along).coords, **about)
        else:
            join(at, e["b"], substring(line, along, line.length).coords, **about)
        return at

    def entrance(building, room, at, wall, out):
        """One more door of a room: the node before it, and a spot that lies straight out of it."""
        places.setdefault(called(building, room), {"entrances": [], "floor": next(s["floor"] for s in atlas[building]["spaces"] if s["id"] == room)})["entrances"].append(
            {"node": at, "kind": "inside", "wall": [round(v, 2) for v in wall], "facing": round(math.degrees(math.atan2(out[0] - wall[0], wall[1] - out[1]))) % 360})

    # A bridge to another building is a floor of its own, also where it runs into a hall without a door.
    bridges = {(name, s["id"]) for name, b in atlas.items() for s in b["spaces"] if "bridge" in (s.get("name") or "").lower() and any(f"{name}:{s['id']}" in (l["a"], l["b"]) for l in links)}
    merges = lambda name, o: o["kind"] == "open" and not any((name, j) in bridges for j in o["joins"])

    # Where one can come into a space or leave it: (building, space) -> [(node, spot, known to be free of steps, height)].
    spots = {}

    def spot(building, name, at, where, y, level=True):
        spots.setdefault((building, name), []).append((at, where, level, y))

    for name, b in atlas.items():
        halls = {s["id"]: s for s in b["spaces"] if s["use"] in ("hall", "stairs")}
        for o in b["openings"]:
            if shut(o) or o["kind"] == "front" or merges(name, o) or not halls.keys() >= set(o["joins"]) - {"outside"} or not even(o):
                continue
            m = middle(o)
            if "outside" in o["joins"]:
                # The map may draw a door some metres beside the one its path ends at.
                off = lambda d: min(math.dist(d["wall"], m), math.dist((nodes[d["node"]]["x"], nodes[d["node"]]["z"]), m))
                doors = [d for d in paths["places"][name]["entrances"] if off(d) < SAME and abs(nodes[d["node"]].get("y", o["y"]) - o["y"]) < 0.1]
                if not doors:
                    continue
                at = min(doors, key=off)["node"]
                nodes[at].setdefault("y", o["y"])
            else:
                at = node(*m, o["y"])
            for j in halls.keys() & o["joins"]:
                # Where the way of the map ends in the hall already, nobody goes back out to the door.
                here = nodes[at]["x"], nodes[at]["z"]
                spot(name, j, at, here if floor_of(halls[j], [], []).covers(Point(here)) else m, o["y"])
        for s in b["stairs"]:
            first, last = s["flights"][0]["line"], s["flights"][-1]["line"]
            ends = node(*first[:3]), node(*last[3:])
            spot(name, s["foot"], ends[0], tuple(first[:2]), first[2]), spot(name, s["top"], ends[1], tuple(last[3:5]), last[5])
            line = []
            for f in s["flights"]:
                foot, head = np.array(f["line"][:2]), np.array(f["line"][3:5])
                # Where the stairs turn back, out on the landing and round the end of the wall between the flights.
                if line and np.dot(ahead, head - foot) < 0:
                    line += [line[-1] + ahead, foot + ahead]
                ahead = OFF[0] * (head - foot) / math.dist(foot, head)
                line += [foot, head]
            join(*ends, line, kind="stairs", on="corridor", up=True, steps=[[f["line"][:2], f["line"][3:5]] for f in s["flights"]], **{"in": name})
        for lift in b["lifts"]:
            made = []
            for q in lift["stops"]:
                if q.get("space") and q.get("door") and lift["kind"] == "people":
                    m = middle({"a": q["door"][:2], "b": q["door"][2:]})
                    made.append(node(*m, q["y"]))
                    if q["space"] in halls:
                        spot(name, q["space"], made[-1], m, q["y"])
                    else:
                        entrance(name, q["space"], made[-1], m, (lift["x"], lift["z"]))
            for a, c in zip(made, made[1:]):
                edges.append({"a": a, "b": c, "m": 0, "kind": "indoor", "on": "elevator", "in": name})
    # Nodes at links that nobody is sure of, and the end of the map's line beyond one: what lies behind the door may be the guess.
    doubted = set()
    for l in links:
        ends = [tuple(l[end].split(":")) for end in "ab"]
        known, others = ([end for end in ends if (end[0] in atlas) == is_in] for is_in in (True, False))
        if not shut(l) and known:
            for way in l["ways"]:
                m = middle({"a": way[0], "b": way[-1]})
                at = onward(known[0][0], others[0][0], m, l["y"]) if others else node(*m, l["y"])
                if l["sure"] < SURE or l.get("unsolved"):
                    doubted |= {at}.union(*({e["a"], e["b"]} for e in edges if at in (e["a"], e["b"])))
                for building, j in known if at is not None else ():
                    spot(building, j, at, m, l["y"], l["stepfree"] is True)

    # A house that no link names is not in the atlas at all. From there the stairs, lifts and lines of the map stay as far as the first floor of ours.
    linked = {*atlas, *(l[end].split(":")[0] for l in links for end in "ab")}
    foreign = {n for e in paths["edges"] if e.get("in") and e["in"] not in linked for n in (e["a"], e["b"])}
    for name, b in atlas.items():
        near, came, kept = {}, {n: None for n in foreign}, []
        for e in paths["edges"]:
            if e.get("in") == name:
                near.setdefault(e["a"], []).append((e, e["b"])), near.setdefault(e["b"], []).append((e, e["a"]))
        todo = sorted(foreign & near.keys())
        for n in todo:
            here, y = (nodes[n]["x"], nodes[n]["z"]), paths["nodes"][n].get("y")
            hall = next((s["id"] for s in b["spaces"] if s["use"] == "hall" and y is not None and abs(s["y"] - y) < 0.1 and floor_of(s, [], []).covers(Point(here))), None)
            if not hall:
                for e, other in near[n]:
                    if other not in came:
                        came[other] = e, n
                        todo.append(other)
                continue
            spot(name, hall, n, here, y)
            while came[n]:
                e, n = came[n]
                if e not in kept:
                    kept.append(e)
        edges += kept

    def lay(name, floor, at_height, steps, ramps, doors, rooms, through, on="corridor"):
        """Lines over one floor from its doors to each other, if it may be walked through, and to the doors of its rooms."""
        fronts = {}
        _, every, known, heights = zip(*doors, *rooms)
        landings = [at_height(y) for y in heights]
        lines = list(shortest(floor, every, landings).items())
        unknown, barred = (unary_union([steps, *(shape for shape, p in ramps if p["sure"] < SURE or least and not rolls(p))]) for least in (False, True))
        # Who cannot use the steps and the steep ramps goes round them, where there is room. If there is none, a steep ramp is still no step.
        for closed in [barred] if unknown.equals(barred) else [barred, unknown]:
            free = {pair for pair, line in lines if not LineString(line).intersects(closed)}
            if len(free) < len({pair for pair, _ in lines}):
                round_ = shortest(floor - closed, every, landings)
                lines += [(pair, round_[pair]) for pair in dict.fromkeys(pair for pair, _ in lines) if pair not in free and pair in round_ and all(known[k] for k in pair)]
        for (i, j), line in lines:
            if not through and (i < len(doors)) == (j < len(doors)):
                continue
            ends = []
            for k, p in ((i, line[0]), (j, line[-1])):
                if k >= len(doors) and k not in fronts:
                    fronts[k] = node(*p, heights[k])
                ends.append(doors[k][0] if k < len(doors) else fronts[k])
            line = [d[1] for d in doors[i:i + 1]] + line + [d[1] for d in doors[j:j + 1]]
            flights = [[[round(v, 2) for v in f.coords[end]] for end in (0, -1)] for f in shapely.get_parts(LineString(line).intersection(steps)) if f.length]
            # Nobody knows how a line gets to another height if the ramps on it do not go so far.
            crossed = [p for shape, p in ramps if LineString(line).intersection(shape).length]
            sound = not LineString(line).intersection(unknown).length and abs(heights[i] - heights[j]) < sum(climb(p)[0] for p in crossed) + 0.05 and known[i] and known[j]
            steep = [round(100 * rise / along, 1) for rise, along in (climb(p) for p in crossed if not rolls(p))]
            wheels = {} if sound and not steep else {"noWheels": True, "ramp": max(steep)} if sound else {"noWheels": True}
            join(*ends, line, kind="indoor", on=on, **{"in": name}, **wheels, **({"steps": flights} if flights else {}))
        for k, at in fronts.items():
            room, wall, *_ = rooms[k - len(doors)]
            here = nodes[at]["x"], nodes[at]["z"]
            entrance(name, room, at, wall, here)
            if through:
                spot(name, room, at, here, heights[k])

    for name, b in atlas.items():
        space = {s["id"]: s for s in b["spaces"]}

        def over(members):
            """The floor of these spaces, what of it lies at a height, their steps, and their ramps."""
            steps, ramps = ([part for s in members for part in parts_in(space[s], what)] for what in ("steps", "ramp"))
            pillars = [Point(p["x"], p["z"]).buffer(p["radius"], quad_segs=2) if "radius" in p else Polygon(points(p["ring"])) for p in b.get("pillars", []) if p["floor"] == space[members[0]]["floor"]]
            # Nobody walks through a shut door or the front of a closed part, even where it stands a little way into the hall.
            pillars += [LineString(o.get("line") or [o["a"], o["b"]]).buffer(0.1) for o in b["openings"] if set(o["joins"]) & set(members)
                        and (shut(o) or any(j in space and space[j]["use"] == "front" for j in o["joins"]))]
            shaft = unary_union([floor_of(space[m], [], []) for m in members if space[m]["use"] == "stairs"])
            flights = [taken(s, shaft, space[s[end]]["y"]) for s in b["stairs"] for end in ("foot", "top") if s[end] in members]
            gaps = [(LineString(o.get("line") or [o["a"], o["b"]]), "y_other" in o) for o in open_ if o["joins"][0] in members]
            # The level parts, without the slivers that two outlines of the atlas leave between them.
            raised = [(floor_of(p, [], []), p["y"]) for s in members for p in space[s].get("parts", []) if "y" in p]
            others = unary_union([shape for shape, _ in raised + steps + ramps])
            level = raised + [((floor_of(space[s], [], []) - others).buffer(-0.15).buffer(0.15), space[s]["y"]) for s in members]
            slopes = [(shape, sorted(p["line"][2::3])) for shape, p in steps + ramps if len(p.get("line", [])) == 6 and None not in p["line"]]
            at_height = lambda y: unary_union([shape for shape, (low, high) in [*((shape, (h, h)) for shape, h in level), *slopes] if low - 0.3 < y < high + 0.3])
            # Where one side lies lower than the other, only the steps and ramps lead over the edge.
            drops = [a.buffer(0.1).intersection(b.buffer(0.1)) for (a, y), (b, z) in itertools.combinations(level, 2) if abs(y - z) > 0.05]
            edges = unary_union([*drops, *(gap for gap, drop in gaps if drop)]) - unary_union([shape for shape, _ in steps + ramps]).buffer(0.3)
            edges = unary_union([edges, *(side for shape, p in ramps for side in sides(shape, p["line"]))]).buffer(0.1)
            floor = unary_union([*(floor_of(space[s], pillars, flights) for s in members), *(gap.buffer(0.15, cap_style="flat") for gap, _ in gaps)]) - edges
            return floor, at_height, unary_union([shape for shape, _ in steps]), ramps

        def rooms_at(members):
            """Doors of rooms that open to these spaces."""
            return [(j, middle(o), even(o), height(o, next(k for k in o["joins"] if k != j))) for o in b["openings"] if set(o["joins"]) & set(members) and not shut(o)
                    for j in o["joins"] if j in space and space[j]["use"] == "room" and j not in members]

        # Halls that run into each other without a wall are one floor.
        group = {s: s for s, about in space.items() if about["use"] in ("hall", "stairs")}
        open_ = [o for o in b["openings"] if merges(name, o) and not shut(o) and all(j in group for j in o["joins"])]
        for o in open_:
            old, new = (group[j] for j in o["joins"])
            group = {s: new if g == old else g for s, g in group.items()}
        for g in sorted(set(group.values())):
            members = [s for s in group if group[s] == g]
            doors = [d for s in members for d in spots.get((name, s), [])]
            if doors:
                lay(name, *over(members), doors, rooms_at(members), True, "bridge" if (name, g) in bridges else "corridor")
        # Some rooms are only reached through another one, where visitors may walk.
        for s in [s for s in space if space[s]["public"] and called(name, s) in places]:
            inner = [r for r in rooms_at([s]) if called(name, r[0]) not in places]
            if inner:
                lay(name, *over([s]), [(d["node"], tuple(d["wall"]), True, nodes[d["node"]]["y"]) for d in places[called(name, s)]["entrances"]], inner, False)
    # The way to a room whose door nobody knows ends inside, as near to the room as its place is known.
    for name, number, floor, at in rooms:
        if name in atlas and f"{name} {number}" not in places:
            ends = {n: where for s in atlas[name]["spaces"] if s["use"] in ("hall", "room") and s["floor"] == floor for n, where, *_ in spots.get((name, s["id"]), []) if n >= len(paths["nodes"])}
            if at and ends:
                ends = dict([min(ends.items(), key=lambda end: math.dist(end[1], at))])
            entrances = [{"node": n, "kind": "inside", "wall": [round(v, 2) for v in where], "facing": 0} for n, where in ends.items()]
            places[f"{name} {number}"] = {"entrances": entrances or [{**d, "kind": "inside"} for d in places[name]["entrances"]], **({"floor": floor} if entrances else {}), "door": False}
    edges = [{**e, "byHand": True} if doubted & {e["a"], e["b"]} else e for e in edges]
    return {"nodes": nodes, "edges": edges, "places": places}


if __name__ == "__main__":
    folder, source, out, *names = sys.argv[1:]
    rooms = list(listed(csv.DictReader(Path(names.pop(0)).read_text().splitlines()))) if names[0].endswith(".csv") else []
    buildings = {n: json.loads((Path(folder) / f"{n}.json").read_text()) for n in names}
    made = with_atlas(json.loads(Path(source).read_text()), buildings, json.loads((Path(folder) / "links.json").read_text())["links"], rooms)
    Path(out).write_text(json.dumps(made, separators=(",", ":")))
    print(len(made["nodes"]), "nodes,", len(made["edges"]), "edges,", sum(" " in p for p in made["places"]), "rooms")
