"""Leads the walking graph through the real doors.

OpenStreetMap draws a path straight to a building's middle; `build_interiors.py` then cuts the opening where the wall
is. Every outdoor line that ends indoors is bent here: straight through the middle of its door, and outside around the
corners of the building. Entrances get the spot of their modelled door, places indoors the height of their floor, and
lines over a modelled flight the spots where it begins and ends. Called by fetch_paths.py, so doors and rooms come from
the last run of build_interiors.py, and steps outdoors from that of fetch_streets.py.
"""
import heapq
import json
import math
from pathlib import Path

from build_interiors import Terrain
from shapely import LineString, Point, Polygon, STRtree, get_coordinates, make_valid
from shapely.ops import unary_union

HERE = Path(__file__).parent
STRAIGHT = 1.5  # metres in front of and behind a door that a line keeps to its middle
BESIDE = 0.6  # a line this close to the middle needs no change
CLEAR = 1.0  # room to walls on the way round, for a person and the camera behind
LEVEL = 1.4  # metres a floor may differ from the ground outside and still be on it
DETOUR = 15.0  # a longer way round means that the line does not belong to this door
SAME = 3.5  # metres between the spot on the map and the modelled door of one entrance
REACH = 9.0  # metres from a door to the place indoors where its path ends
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


def around(start, goal, solid):
    """Shortest line between two open places that keeps clear of a solid shape."""
    straight = LineString([start, goal])
    if not straight.crosses(solid) and not solid.contains(straight):
        return [start, goal]
    grown = solid.buffer(0.12, join_style="mitre").simplify(0.1)
    spots = [start, goal]
    for part in getattr(grown, "geoms", [grown]):
        spots += [p for p in part.exterior.coords[:-1] if math.dist(p, start) < 40]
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
    return outwards and all(beside(path.interpolate(at + step)) < BESIDE for step in (0.3, 0.6, 0.9))


def through_doors(paths, openings, indoor, buildings, ground):
    """Bends the outdoor edges of `paths` in place. Returns what was changed and what could not be."""
    nodes, edges = paths["nodes"], paths["edges"]
    rooms = Rooms(indoor, ground)
    prints = [unary_union([make_valid(Polygon([(x, z) for x, _, z in f])).buffer(0.02) for f in b["faces"]]) for b in buildings if "over" not in b]
    houses = STRtree(prints)
    doors = [o for o in openings if o["kind"] == "door"]
    changed, left = [], []
    for index, edge in enumerate(edges):
        # A plaza keeps the layer of its upper end; other lines with a layer are bridges.
        if edge["kind"] != "outdoor" or "in" in edge or (edge.get("layer") and edge["on"] != "plaza"):
            continue
        ends = [(nodes[edge[k]]["x"], nodes[edge[k]]["z"]) for k in "ab"]
        line = [ends[0], *map(tuple, edge.get("pts", [])), ends[1]]
        inside = [bool(rooms.near(*p, 0)) for p in ends]
        if inside[0] == inside[1]:
            # A line between two spots outside that goes through a wall of a room goes round the building.
            spot = None if inside[0] else rooms.cut(LineString(line))
            if spot:
                solid = unary_union([*(prints[i] for i in houses.query(spot.buffer(30))), *rooms.near(spot.x, spot.y, 30)])
                ways = around(*ends, solid.buffer(CLEAR, join_style="mitre").difference(unary_union([Point(p).buffer(CLEAR + 0.4) for p in ends])))
                old, length = edge["m"], round(sum(map(math.dist, ways, ways[1:])), 2) if ways else math.inf
                if length < old + DETOUR:
                    edge["pts"], edge["m"] = [[round(x, 2), round(z, 2)] for x, z in ways[1:-1]], length
                    changed.append((index, "round a building", (spot.x, spot.y), old, length))
            continue
        walk = line if inside[0] else line[::-1]  # from indoors to outdoors
        room = unary_union(rooms.near(*walk[0], 3))
        near = [d for d in doors if math.dist((d["x"], d["z"]), walk[0]) < REACH and room.distance(Point(d["x"] - d["ax"], d["z"] - d["az"])) < 0.1]
        if not near:
            left.append((index, walk[0]))
            continue
        # The door this line already uses, or else the nearest.
        path = LineString(walk)
        door = min(near, key=lambda d: path.distance(Point(d["x"], d["z"])) + 0.3 * math.dist((d["x"], d["z"]), walk[0]))
        middle, way = (door["x"], door["z"]), (door["ax"], door["az"])
        if straight(path, middle, way):
            continue
        out = (middle[0] + way[0] * STRAIGHT, middle[1] + way[1] * STRAIGHT)
        solid = unary_union([*(prints[i] for i in houses.query(Point(middle).buffer(30))), *rooms.near(*middle, 30)])
        porch = LineString([middle, (out[0] + way[0], out[1] + way[1])]).buffer(1.0, cap_style="flat")
        walls = solid.buffer(CLEAR, join_style="mitre").difference(porch)
        # A path under an overhang is no path through a wall: there only the rooms are in the way.
        ways = None
        for block in (walls, unary_union(rooms.near(*middle, 30)).buffer(CLEAR, join_style="mitre").difference(porch)):
            # Join the old line where it is well outside, at the latest at its far end.
            rest = next((walk[k:] for k in range(1, len(walk)) if block.distance(Point(walk[k])) > 0), walk[-1:])
            ways = ways or around(out, rest[0], block.difference(Point(rest[0]).buffer(CLEAR + 0.4)))
            if ways:
                break
        if ways is None:
            left.append((index, walk[0]))
            continue
        back = (middle[0] - way[0] * STRAIGHT, middle[1] - way[1] * STRAIGHT)
        depth = (middle[0] - walk[0][0]) * way[0] + (middle[1] - walk[0][1]) * way[1]
        new = [walk[0], *([back] if depth > STRAIGHT + 0.3 else []), middle, *ways, *rest[1:]]
        new = new if inside[0] else new[::-1]
        old, length = edge["m"], round(sum(map(math.dist, new, new[1:])), 2)
        if length > old + DETOUR:
            left.append((index, walk[0]))
            continue
        edge["pts"], edge["m"] = [[round(x, 2), round(z, 2)] for x, z in new[1:-1]], length
        changed.append((index, door["place"], (door["x"], door["z"]), old, edge["m"]))
    return changed, left


def real_doors(paths, openings):
    """Notes with each entrance where its modelled door stands, if that is not the spot on the City's wall. The door is
    the nearest to that spot or to the end of the path, because the City's wall can be far from a door in a recess.

    `wall` and `facing` stay as they are, because build_interiors.py finds its doors by them.
    """
    doors = [(o["x"], o["z"], round(math.degrees(math.atan2(o["ax"], -o["az"]))) % 360) for o in openings if o["kind"] == "door"]
    for place in paths["places"].values():
        for entrance in place["entrances"]:
            entrance.pop("door", None)
            node = paths["nodes"][entrance["node"]]
            near = lambda d: min(math.dist(d[:2], entrance["wall"]), math.dist(d[:2], (node["x"], node["z"])))
            x, z, way = door = min(doors, key=near)
            off = math.dist((x, z), entrance["wall"])
            if near(door) < SAME and (off > 0.3 or abs((way - entrance["facing"] + 180) % 360 - 180) > 10):
                entrance["door"] = [round(x, 2), round(z, 2), way]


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
    openings, indoor = load("osm/openings.json"), load("osm/indoor.json")
    changed, left = through_doors(paths, openings, indoor, load("city/buildings.json"), Terrain())
    real_doors(paths, openings)
    for node, y in indoor["nodes"]:
        paths["nodes"][node]["y"] = y
    for e in paths["edges"]:
        # The rooms leave out what is too cramped to build, such as a small lift in Science Theatres.
        if "in" in e and any("y" not in paths["nodes"][n] for n in (e["a"], e["b"])):
            e["shut"] = True
    # Ramps with a few steps in the map stand among the flights, but are drawn as ramps.
    stepped = note_steps(paths, indoor, [f for f in load("osm/streets.json")["steps"] if not f.get("ramp")])
    path.write_text(json.dumps(paths, separators=(",", ":")) + "\n")
    print(f"{len(changed)} lines led through their door, {len(left)} end in a room without one, {stepped} run over steps")
    return changed, left


if __name__ == "__main__":
    main()
