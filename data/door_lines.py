"""Leads the walking graph through the real doors.

OpenStreetMap draws a path straight to a building's middle; `build_interiors.py` then cuts the opening where the wall
is. Every outdoor line that ends indoors is bent here: straight through the middle of its door, and outside around the
corners of the building and the open leaves of the door. No outdoor line goes through a wall that is drawn: it goes round, stops in front of a closed
door, or is shut. Entrances get the spot of their modelled door, places indoors the height of their floor, and
lines over a modelled flight the spots where it begins and ends. Called by fetch_paths.py, so doors and rooms come from
the last run of build_interiors.py, and steps outdoors from that of fetch_streets.py.
"""
import collections
import heapq
import json
import math
from pathlib import Path

from build_interiors import Terrain, ends_of, is_wall
from shapely import LineString, Point, Polygon, STRtree, get_coordinates, make_valid
from shapely.ops import nearest_points, unary_union

HERE = Path(__file__).parent
STRAIGHT = 1.5  # metres in front of and behind a door that a line keeps to its middle
OUT = 1.75  # metres that a line keeps to the middle of a door outside: its leaves swing out and stand open on both sides
LEAF, SWING, ROOM = 1.143, 1.45, 0.29  # metres from the middle of a door to an open leaf, how far that reaches out, and the room to it that a line leaves
DOORWAY = 0.35  # metres from the middle of a door at which a place is in it
BESIDE = 0.6  # a line this close to the middle needs no change
CLEAR = 1.0  # room to walls on the way round, for a person and the camera behind
LEVEL = 1.4  # metres a floor may differ from the ground outside and still be on it
DETOUR = 15.0  # a longer way round means that the line does not belong to this door
SAME = 3.5  # metres between the spot on the map and the modelled door of one entrance
REACH = 9.0  # metres from a door to the place indoors where its path ends
LOW, HIGH = 0.6, 2.0  # metres above the ground: lower walls are stepped over, higher ones walked under. As in nav/outside.ts
BODY = 0.45  # room to a wall that the middle of a person needs at least
ASIDE = 2.5  # metres that a corner of the map is moved at most to get out of a building
NEARBY = 6.0, 12.0  # metres before and behind a wall where a long straight line turns off and comes back, the second where that is too close
STUB = 6.0  # metres that a path may lie behind the closed door where it ends
HOOK = 0.25  # metres beside itself at which a line that turns back still runs along itself
CLIMB = 0.2  # share of a flight that a line must cover to climb it, and not only touch its end from the side


def load(name):
    return json.loads((HERE / name).read_text())


class Rooms:
    """Rooms and corridors at street level, seen from above. Bridges and basements are in nobody's way."""

    def __init__(self, indoor, ground):
        self.ground = ground
        self.shapes = [make_valid(Polygon(list(zip(p["rings"][0][::2], p["rings"][0][1::2])))) for p in indoor["pieces"]]
        self.levels = [[p["y"]] if "y" in p else [p["slope"][2], p["slope"][5]] for p in indoor["pieces"]]
        self.tree = STRtree(self.shapes)
        self.walls = [LineString([w[1:3], w[3:5]]) for w in indoor["walls"] if w[5] < 2]  # not openings and steps
        self.borders = STRtree(self.walls)

    def near(self, x, z, reach):
        """Those within some metres whose floor is about as high as the ground here."""
        level = self.ground(x, z)
        here = Point(x, z)
        found = self.tree.query(here.buffer(reach), predicate="intersects") if reach else self.tree.query(here, predicate="within")
        return [self.shapes[i] for i in found if min(self.levels[i]) - LEVEL < level < max(self.levels[i]) + LEVEL]

    def cut(self, line):
        """A spot where a line goes through one of their walls, or None."""
        spots = (line.intersection(self.walls[i]).centroid for i in self.borders.query(line, predicate="crosses"))
        return next((p for p in spots if self.near(p.x, p.y, 0.05)), None)


class Walls:
    """Walls in the way of people outdoors, seen from above: those of the building models, and the City's where there is no model."""

    def __init__(self, fronts, openings, buildings, ground):
        rows = [((x1, z1), (x2, z2), low, high) for _, x1, z1, x2, z2, low, high in fronts["walls"]]
        rows += [(*ends_of(f), min(p[1] for p in f), max(p[1] for p in f)) for b in buildings
                 if "over" not in b and b["id"] not in fronts["shapes"] for f in b["faces"] if is_wall(f)]
        # The City's buildings go on past the last heights, where they take those at the rim.
        m = ground.meta
        rim = [(m[k], m[k] + (m[n] - 1) * m["cell"] - 0.01) for k, n in (("x", "cols"), ("z", "rows"))]
        level = lambda a, b: ground(*(min(max((p + q) / 2, low), high) for p, q, (low, high) in zip(a, b, rim)))
        self.lines = [LineString([a, b]) for a, b, low, high in rows if a != b and high > level(a, b) + LOW and low < level(a, b) + HIGH]
        self.tree = STRtree(self.lines)
        # What the walls shut in and the City calls a building is solid, also where a gap of 2 m or less is left between
        # two walls. A yard is not, and neither is the ground under an overhang.
        doors = [LineString([(o["x"] - s * o["az"] * o["width"] / 2, o["z"] + s * o["ax"] * o["width"] / 2) for s in (1, -1)]) for o in openings]
        ringed = unary_union([w.buffer(1) for w in [*self.lines, *doors]])
        yards = unary_union([Polygon(r).buffer(0.95) for part in getattr(ringed, "geoms", [ringed]) for r in part.interiors])
        built = unary_union([make_valid(Polygon([(x, z) for x, _, z in f])).buffer(0.02) for b in buildings if "over" not in b for f in b["faces"]])
        self.inside = [p for p in getattr(yards.intersection(built), "geoms", []) if p.area > 0.1]
        self.blocks = STRtree(self.inside)
        # The open leaves of the doors are in the way too, but for those that open inwards. They have their room round them already.
        hinges = [(o["x"] + o["az"] * s, o["z"] - o["ax"] * s, o) for o in openings if o["kind"] == "door" and not o.get("inwards") for s in (LEAF, -LEAF)]
        self.leaves = [LineString([(x, z), (x + o["ax"] * SWING, z + o["az"] * SWING)]).buffer(ROOM, cap_style="flat") for x, z, o in hinges]
        self.swings = STRtree(self.leaves)

    def hits(self, line):
        """How far along a line it meets walls and open doors."""
        met = [*(self.lines[i] for i in self.tree.query(line, predicate="intersects")), *(self.leaves[i] for i in self.swings.query(line, predicate="intersects"))]
        spots = (line.intersection(thing) for thing in met)
        return sorted(line.project(Point(p)) for s in spots for p in get_coordinates(s))

    def near(self, point):
        """Metres to the nearest wall."""
        return self.lines[self.tree.nearest(point)].distance(point)

    def ajar(self, place):
        """The open doors around a place, with the room that a person needs."""
        return unary_union([self.leaves[i].buffer(BODY - ROOM) for i in self.swings.query(place, predicate="intersects")])

    def solid(self, place, clear):
        """The buildings around a place, with some room before their walls."""
        near = [self.lines[i].buffer(clear) for i in self.tree.query(place, predicate="intersects")]
        return unary_union([*near, *(self.inside[i] for i in self.blocks.query(place, predicate="intersects"))])


def around(start, goal, solid):
    """Shortest line between two open places that keeps clear of a solid shape."""
    reach = max(40, math.dist(start, goal) + 15)
    straight = LineString([start, goal])
    if not straight.crosses(solid) and not solid.contains(straight):
        return [start, goal]
    grown = solid.buffer(0.12, join_style="mitre").simplify(0.1)
    spots = [start, goal]
    for part in getattr(grown, "geoms", [grown]):
        spots += [p for p in part.exterior.coords[:-1] if math.dist(p, start) < reach]
    free = lambda a, b: not LineString([a, b]).crosses(solid) and not solid.contains(LineString([a, b]))
    best, came, queue = {0: 0.0}, {}, [(0.0, 0)]
    while queue:
        cost, i = heapq.heappop(queue)
        if i == 1:
            line = [1]
            while line[-1]:
                line.append(came[line[-1]])
            return [spots[k] for k in line[::-1]]
        if cost > best[i]:
            continue
        for j in range(1, len(spots)):
            total = cost + math.dist(spots[i], spots[j])
            if total < best.get(j, math.inf) and j != i and free(spots[i], spots[j]):
                best[j], came[j] = total, i
                heapq.heappush(queue, (total, j))
    return None


def straight(path, middle, way):
    """Whether a line already goes out through the middle of a door, and leaves it without brushing its sides."""
    at = path.project(Point(middle))
    if path.distance(Point(middle)) >= BESIDE:
        return False
    beside = lambda p: abs((p.y - middle[1]) * way[0] - (p.x - middle[0]) * way[1])
    ahead = path.interpolate(at + 0.9)
    outwards = (ahead.x - middle[0]) * way[0] + (ahead.y - middle[1]) * way[1] > 0
    return outwards and all(beside(path.interpolate(at + step)) < BESIDE for step in (0.3, 0.6, 0.9)) and beside(path.interpolate(at + SWING)) < LEAF - ROOM


def through_doors(paths, openings, indoor, drawn, ground):
    """Bends the outdoor edges of `paths` in place. Returns what was changed and what could not be."""
    nodes, edges = paths["nodes"], paths["edges"]
    rooms = Rooms(indoor, ground)
    doors = [o for o in openings if o["kind"] == "door"]
    changed, left = [], []
    # Whoever stands in a doorway goes out through it, also where the floor of the room ends a step behind.
    sill = unary_union([Point(d["x"], d["z"]).buffer(DOORWAY) for d in doors])
    for index, edge in enumerate(edges):
        # A plaza keeps the layer of its upper end; other lines with a layer are bridges.
        if edge["kind"] != "outdoor" or "in" in edge or (edge.get("layer") and edge["on"] != "plaza"):
            continue
        ends = [(nodes[edge[k]]["x"], nodes[edge[k]]["z"]) for k in "ab"]
        line = [ends[0], *map(tuple, edge.get("pts", [])), ends[1]]
        inside = [bool(rooms.near(*p, 0)) or sill.contains(Point(p)) for p in ends]
        if inside[0] == inside[1]:
            # A line between two spots outside that goes through a wall of a room goes round the building.
            spot = None if inside[0] else rooms.cut(LineString(line))
            if spot:
                solid = unary_union([drawn.solid(spot.buffer(30), 0.02), *rooms.near(spot.x, spot.y, 30)])
                solid = solid.buffer(CLEAR, join_style="mitre").difference(unary_union([Point(p).buffer(CLEAR + 0.4) for p in ends]))
                ways = around(*ends, unary_union([solid, drawn.ajar(spot.buffer(30))]))
                old, length = edge["m"], round(sum(map(math.dist, ways, ways[1:])), 2) if ways else math.inf
                if length < old + DETOUR:
                    edge["pts"], edge["m"] = [[round(x, 2), round(z, 2)] for x, z in ways[1:-1]], length
                    changed.append((index, "round a building", (spot.x, spot.y), old, length))
            continue
        walk = line if inside[0] else line[::-1]  # from indoors to outdoors
        room = unary_union(rooms.near(*walk[0], 3))
        near = [d for d in doors if math.dist((d["x"], d["z"]), walk[0]) < DOORWAY] or [d for d in doors if math.dist((d["x"], d["z"]), walk[0]) < REACH and room.distance(Point(d["x"] - d["ax"], d["z"] - d["az"])) < 0.1]
        if not near:
            left.append((index, walk[0]))
            continue
        # The door this line already uses, or else the nearest.
        path = LineString(walk)
        door = min(near, key=lambda d: path.distance(Point(d["x"], d["z"])) + 0.3 * math.dist((d["x"], d["z"]), walk[0]))
        middle, way = (door["x"], door["z"]), (door["ax"], door["az"])
        if straight(path, middle, way):
            continue
        out = (middle[0] + way[0] * OUT, middle[1] + way[1] * OUT)
        solid = unary_union([drawn.solid(Point(middle).buffer(30), 0.02), *rooms.near(*middle, 30)])
        ajar = drawn.ajar(Point(middle).buffer(30))
        porch = LineString([middle, (out[0] + way[0], out[1] + way[1])]).buffer(1.0, cap_style="flat")
        walls = solid.buffer(CLEAR, join_style="mitre").difference(porch)
        # A path under an overhang is no path through a wall: there only the rooms are in the way.
        ways = None
        for block in (walls, unary_union(rooms.near(*middle, 30)).buffer(CLEAR, join_style="mitre").difference(porch)):
            # Join the old line where it is well outside, at the latest at its far end.
            rest = next((walk[k:] for k in range(1, len(walk)) if block.union(ajar).distance(Point(walk[k])) > 0), walk[-1:])
            ways = ways or around(out, rest[0], block.difference(Point(rest[0]).buffer(CLEAR + 0.4)).union(ajar.difference(Point(rest[0]).buffer(BODY))))
            if ways:
                break
        if ways is None:
            left.append((index, walk[0]))
            continue
        back = (middle[0] - way[0] * STRAIGHT, middle[1] - way[1] * STRAIGHT)
        depth = (middle[0] - walk[0][0]) * way[0] + (middle[1] - walk[0][1]) * way[1]
        new = [walk[0], *([back] if depth > STRAIGHT + 0.3 else []), *([middle] if math.dist(walk[0], middle) > DOORWAY else []), *ways, *rest[1:]]
        new = new if inside[0] else new[::-1]
        old, length = edge["m"], round(sum(map(math.dist, new, new[1:])), 2)
        if length > old + DETOUR:
            left.append((index, walk[0]))
            continue
        edge["pts"], edge["m"] = [[round(x, 2), round(z, 2)] for x, z in new[1:-1]], length
        changed.append((index, door["place"], (door["x"], door["z"]), old, edge["m"]))
    return changed, left


def without_hooks(line):
    """The line without bends where it runs on past the next one and straight back: nobody walks up to a door and back to pass it."""
    line = [tuple(p) for p in line]
    k = 1
    while k < len(line) - 1:
        a, b, c = line[k - 1:k + 2]
        there, back = math.dist(a, b), math.dist(b, c)
        turn = ((b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1])) / (there * back or 1)
        end, along = (c, [a, b]) if back < there else (a, [b, c])
        if turn < -0.96 and LineString(along).distance(Point(end)) < HOOK:
            del line[k]
            k = max(k - 1, 1)
        else:
            k += 1
    return line


def led_round(line, hits, walls, nearby, beside):
    """A line that meets walls at some metres along it, led round them, or None. Its bends nearer to a wall than `beside` go."""
    path = LineString(line)
    bends = [(p, path.project(Point(p))) for p in line[1:-1] if walls.near(Point(p)) > beside]
    # From the last bend before the wall to the first one behind it, or from nearer by where that is far.
    before = [line[0], *(p for p, d in bends if d <= hits[0])]
    behind = [*(p for p, d in bends if d >= hits[-1]), line[-1]]
    if hits[0] - path.project(Point(before[-1])) > 2 * nearby:
        before.append(path.interpolate(hits[0] - nearby).coords[0])
    if path.project(Point(behind[0])) - hits[-1] > 2 * nearby:
        behind.insert(0, path.interpolate(hits[-1] + nearby).coords[0])
    ends = (before[-1], behind[0])
    place = LineString(ends).buffer(40)
    # Whoever starts beside a wall steps away from it, but never through it.
    core = unary_union([walls.solid(place, 0.3), walls.ajar(place)]).difference(unary_union([Point(p).buffer(0.31) for p in ends]))
    for clear in (CLEAR, 0.7, BODY):
        open_ends = unary_union([Point(p).buffer(clear + 0.4) for p in ends])
        way = around(*ends, unary_union([walls.solid(place, clear).difference(open_ends), core]))
        if way:
            new = [*before[:-1], *way, *behind[1:]]
            return None if walls.hits(LineString(new)) else new
    return None


def round_walls(paths, walls, rooms):
    """Leads the outdoor edges of `paths` round the drawn walls, in place. Returns what was moved, bent and shut."""
    nodes, edges = paths["nodes"], paths["edges"]
    spot = lambda n: (nodes[n]["x"], nodes[n]["z"])
    line_of = lambda e: [spot(e["a"]), *map(tuple, e.get("pts", [])), spot(e["b"])]
    # Bridges pass over walls. A plaza keeps the layer of its upper end.
    outdoors = [e for e in edges if "in" not in e and not e.get("shut") and (not e.get("layer") or e["on"] == "plaza")]
    entrances = {d["node"] for p in paths["places"].values() for d in p["entrances"]}
    indoors = {n for e in edges if "in" in e for n in (e["a"], e["b"])}
    lines = {}
    for e in outdoors:
        for n in (e["a"], e["b"]):
            lines.setdefault(n, []).append(e)
    moved, bent, shut = [], [], []

    def move(n, x, z):
        moved.append((n, spot(n), (round(x, 2), round(z, 2))))
        nodes[n]["x"], nodes[n]["z"] = moved[-1][2]

    # The steps outdoors are drawn from end to end of their line, so those ends stay.
    flights = {n for e in outdoors if e["kind"] == "stairs" for n in (e["a"], e["b"])}
    free = [n for n in lines if n not in indoors | flights and not rooms.near(*spot(n), 0)]
    for n in free:
        here = Point(spot(n))
        near = here.buffer(ASIDE)
        if n not in entrances and walls.solid(near, BODY - 0.1).contains(here):
            others = [Point(spot(o)).buffer(BESIDE) for e in lines[n] for o in (e["a"], e["b"]) if o != n]
            open_ground = near.difference(unary_union([walls.solid(near, BODY + 0.1), *others]))
            room = [part for part in getattr(open_ground, "geoms", [open_ground]) if part.area > 0.1]
            if room:
                move(n, *nearest_points(unary_union(room), here)[0].coords[0])
    for n in free:
        # A closed door, or one that only the map has: the path ends in front of it, and not in the wall or behind it.
        if len(lines[n]) > 1:
            continue
        e = lines[n][0]
        walk = LineString(line_of(e) if e["b"] == n else line_of(e)[::-1])
        hits = walls.hits(walk)
        if hits and hits[0] > 0.35 and walk.length - hits[0] < STUB:
            at = hits[0] - 0.05
            while at > 0.35 and walls.near(walk.interpolate(at)) < BODY:
                at -= 0.05
            if n not in entrances and walls.near(walk.interpolate(at)) < BODY - 0.1:
                continue
            keep = [p for p in walk.coords[1:-1] if walk.project(Point(p)) < at - 0.1]
            end = walk.interpolate(at)
            move(n, end.x, end.y)
            e["pts"] = [[x, z] for x, z in (keep if e["b"] == n else keep[::-1])]

    for e in outdoors:
        old, drawn = e["m"], line_of(e)
        line = without_hooks(drawn)
        hooked = len(line) < len(drawn)
        path = LineString(line)
        hits = walls.hits(path)
        if hits:
            # Bends right beside a wall would only be hooks in the new line. They are kept where there is no way without them.
            ways = (led_round(line, hits, walls, nearby, beside) for nearby in NEARBY for beside in (CLEAR, 0))
            new = next((way for way in ways if way and LineString(way).length < old + DETOUR), None)
            spot_there = path.interpolate(hits[0]).coords[0]
            if new:
                line = new
                bent.append((edges.index(e), spot_there, old, round(LineString(new).length, 2)))
            else:
                e["shut"] = True
                shut.append((edges.index(e), spot_there, old))
        if len(line) > 2:
            e["pts"] = [[round(x, 2), round(z, 2)] for x, z in line[1:-1]]
        else:
            e.pop("pts", None)
        if hits or hooked or {e["a"], e["b"]} & {n for n, *_ in moved}:
            e["m"] = round(LineString(line).length, 2)
    return moved, bent, shut


def cut_off(paths):
    """Shuts what nobody can reach any more. Returns the edges."""
    near, seen, pieces = collections.defaultdict(list), set(), []
    for e in paths["edges"]:
        if not e.get("shut"):
            near[e["a"]].append(e["b"])
            near[e["b"]].append(e["a"])
    for start in near:
        if start not in seen:
            piece, todo = {start}, [start]
            while todo:
                new = set(near[todo.pop()]) - piece
                piece |= new
                todo += new
            seen |= piece
            pieces.append(piece)
    whole = max(pieces, key=len)
    lost = [e for e in paths["edges"] if not e.get("shut") and e["a"] not in whole]
    for e in lost:
        e["shut"] = True
    return lost


def to_doors(paths, openings, rooms):
    """Moves the end of a path to the modelled door of its entrance, where it ends beside that door and in no room: the map
    has it at the corner or in the middle of the building. So does the end that we guessed on the City's wall. An entrance
    where a leaf of its door stands open moves to the middle of the door. Returns the nodes."""
    doors, found = [o for o in openings if o["kind"] == "door"], []
    joined = collections.Counter(n for e in paths["edges"] for n in (e["a"], e["b"]))
    for place in paths["places"].values():
        for entrance in place["entrances"]:
            node = paths["nodes"][entrance["node"]]
            here = (node["x"], node["z"])
            door = min(doors, key=lambda d: math.dist((d["x"], d["z"]), entrance["wall"]))
            if math.dist((door["x"], door["z"]), entrance["wall"]) >= SAME:
                continue
            ahead = (here[0] - door["x"]) * door["ax"] + (here[1] - door["z"]) * door["az"]
            beside = abs((here[0] - door["x"]) * door["az"] - (here[1] - door["z"]) * door["ax"])
            if (joined[entrance["node"]] == 1 or entrance.get("guess")) and not rooms.near(*here, 0):
                ahead = -STRAIGHT
            elif not (0 <= ahead < SWING and abs(beside - LEAF) < ROOM):
                continue
            node["x"], node["z"] = round(door["x"] + door["ax"] * ahead, 2), round(door["z"] + door["az"] * ahead, 2)
            for edge in paths["edges"]:
                if entrance["node"] in (edge["a"], edge["b"]):
                    a, b = paths["nodes"][edge["a"]], paths["nodes"][edge["b"]]
                    edge["m"] = round(LineString([(a["x"], a["z"]), *edge.get("walk", edge.get("pts", [])), (b["x"], b["z"])]).length, 2)
            found.append(entrance["node"])
    return found


def real_doors(paths, openings):
    """Notes with each entrance where its modelled door stands, if that is not the spot on the City's wall. The door is
    the nearest to that spot or to the end of the path, because the City's wall can be far from a door in a recess.
    One without a modelled door is `closed`: a way leads there only where the place has no other.

    `wall` and `facing` stay as they are, because build_interiors.py finds its doors by them.
    """
    doors = [(o["x"], o["z"], round(math.degrees(math.atan2(o["ax"], -o["az"]))) % 360) for o in openings if o["kind"] == "door"]
    for place in paths["places"].values():
        for entrance in place["entrances"]:
            entrance.pop("door", None)
            entrance.pop("closed", None)
            node = paths["nodes"][entrance["node"]]
            near = lambda d: min(math.dist(d[:2], entrance["wall"]), math.dist(d[:2], (node["x"], node["z"])))
            x, z, way = door = min(doors, key=near)
            off = math.dist((x, z), entrance["wall"])
            if near(door) < SAME and (off > 0.3 or abs((way - entrance["facing"] + 180) % 360 - 180) > 10):
                entrance["door"] = [round(x, 2), round(z, 2), way]
            if near(door) >= SAME and entrance["kind"] != "inside":
                entrance["closed"] = True


def note_steps(paths, indoor, flights):
    """Notes where a modelled flight begins and ends on a line that the map does not call stairs, so that directions can
    name it: `steps`, two spots for each. Outdoors those are straight lines over a plaza with steps in it, closed to wheels here."""
    nodes, found = paths["nodes"], 0
    pieces = [p for p in indoor["pieces"] if p["kind"] == "stairs"]
    rooms = [make_valid(Polygon(list(zip(p["rings"][0][::2], p["rings"][0][1::2])))) for p in pieces]
    axes = [LineString(list(zip(f["p"][::2], f["p"][1::2]))) for f in flights]
    ways = [axis.buffer(f["w"] / 2, cap_style="flat") for axis, f in zip(axes, flights)]
    indoors, outdoors = STRtree(rooms), STRtree(ways)
    for edge in paths["edges"]:
        edge.pop("steps", None)
        if edge["kind"] == "stairs" or edge["on"] == "elevator":
            continue
        a, b = nodes[edge["a"]], nodes[edge["b"]]
        line = LineString([(a["x"], a["z"]), *map(tuple, edge.get("walk", edge.get("pts", []))), (b["x"], b["z"])])
        on = []
        floors = [n["y"] for n in (a, b) if "y" in n] or [-math.inf, math.inf]
        for i in indoors.query(line, predicate="intersects"):
            low, high = sorted(pieces[i]["slope"][2::3])
            part = line.intersection(rooms[i])
            # A flight one storey away is not on this line.
            if low < max(floors) + 0.3 and high > min(floors) - 0.3 and part.length > 0.4:
                on.append(part)
        # Bridges pass over flights; a plaza keeps the layer of its upper end.
        for i in outdoors.query(line, predicate="intersects") if not edge.get("layer") or edge["on"] == "plaza" else []:
            part = line.intersection(ways[i])
            along = [axes[i].project(Point(p)) for p in get_coordinates(part)]
            if max(along) - min(along) > CLIMB * axes[i].length:
                on.append(part)
                edge["noWheels"] = True
        spans = []
        for low, high in sorted((min(along), max(along)) for along in ([line.project(Point(p)) for p in get_coordinates(part)] for part in on)):
            # The rooms have a flight in slices.
            if spans and low < spans[-1][1] + 0.1:
                spans[-1][1] = max(high, spans[-1][1])
            else:
                spans.append([low, high])
        if spans:
            edge["steps"] = [[[round(v, 2) for v in line.interpolate(d).coords[0]] for d in span] for span in spans]
            found += 1
    return found


def main():
    path = HERE / "osm" / "paths.json"
    paths = json.loads(path.read_text())
    openings, indoor, buildings, ground = load("osm/openings.json"), load("osm/indoor.json"), load("city/buildings.json"), Terrain()
    rooms = Rooms(indoor, ground)
    walls = Walls(load("campus/fronts.json"), openings, buildings, ground)
    to_doors(paths, openings, rooms)
    changed, left = through_doors(paths, openings, indoor, walls, ground)
    moved, bent, shut = round_walls(paths, walls, rooms)
    real_doors(paths, openings)
    for node, y in indoor["nodes"]:
        paths["nodes"][node]["y"] = y
    for e in paths["edges"]:
        # The rooms leave out what is too cramped to build, such as a small lift in Science Theatres.
        if "in" in e and any("y" not in paths["nodes"][n] for n in (e["a"], e["b"])):
            e["shut"] = True
    lost = cut_off(paths)
    # Ramps with a few steps in the map stand among the flights, but are drawn as ramps.
    stepped = note_steps(paths, indoor, [f for f in load("osm/streets.json")["steps"] if not f.get("ramp")])
    path.write_text(json.dumps(paths, separators=(",", ":")) + "\n")
    print(f"{len(changed)} lines led through their door, {len(left)} end in a room without one, {stepped} run over steps")
    print(f"walls: {len(moved)} corners of the map moved out of buildings, {len(bent)} lines led round, {len(shut)} shut for want of a way round, {len(lost)} cut off by that")
    return changed, left


if __name__ == "__main__":
    main()
