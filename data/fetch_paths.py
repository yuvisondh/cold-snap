"""OpenStreetMap paths, doors, stairs and indoor corridors -> data/osm/*.json, in world metres.

paths.json  one connected walking graph, with the entrances of every place
rail.json   C-Train tracks, the platform, and foot bridges and stairs around it
roads.json  roads for vehicles, in OpenStreetMap order, which is the one-way direction
doors.json  doors of the places that share one building shape, to tell their parts apart

Everything in data/osm/ is under the ODbL, see data/osm/LICENSE.md.
"""
import collections
import heapq
import itertools
import json
import math
from pathlib import Path

import numpy as np
import requests
from shapely import STRtree
from shapely.geometry import LineString, MultiPoint, Point, Polygon
from shapely.ops import nearest_points, polygonize, unary_union

import door_lines
import fetch_streets
from geo import CAMPUS, ask_first, campus_lonlat_bounds, grid_to_world, lonlat_to_world

HERE = Path(__file__).parent
RAW = HERE / "raw" / "osm.json"
OUT = HERE / "osm"
URL = "https://overpass-api.de/api/interpreter"
QUERY = """[out:json][timeout:50][bbox:{1},{0},{3},{2}];
(way[highway];relation[highway];way[railway];way[building];relation[building];node[entrance];
nwr[kerb];nwr[barrier];nwr["area:highway"];nwr[amenity~"^(bench|waste_basket|bicycle_parking|parking|parking_space|clock|post_box|fountain|vending_machine)$"];
nwr[man_made~"^(embankment|flagpole)$"];nwr[leisure~"^(picnic_table|pitch|track|playground)$"];nwr[tourism~"^(artwork|information)$"];
nwr[historic=memorial];nwr[emergency~"^(phone|fire_hydrant)$"];node[highway];);
(._;>;);out body;"""

# OpenStreetMap here was drawn over an aerial picture that sits 1.35 m off the City survey.
# Median over 65 buildings; it raises footpaths on City paving from 44% to 65% of their length.
SHIFT_X, SHIFT_Z = 1.30, 0.41

PATHS = {"footway", "path", "pedestrian", "steps", "corridor", "cycleway"}
QUIET_ROADS = {"service", "residential", "living_street", "unclassified", "track"}
ROADS = QUIET_ROADS | {
    f"{kind}{link}" for kind in ("motorway", "trunk", "primary", "secondary", "tertiary") for link in ("", "_link")
}
CLOSED = {"no", "private", "delivery"}
STATION_BUILDING = 197609299
# Mapped as steps with a ramp for wheelchairs, but drawn under 1:12 all along, which wheels.test.ts checks: north of CCIT, and to
# the door of Trailer B.
RAMPS = {270494998, 1326192784}
DOOR_ORDER = ("main", "yes", "secondary", "shop", "parking", "staircase", "inside", "service")

# OpenStreetMap names that differ from ours. The others match by name or by the City shape.
OSM_NAMES = {
    "Art Parkade": "AB",
    "University Theatre": "CHG",
    "Education Block": "EDC",
    "University of Calgary Physical Plant": "PP",
    "University of Calgary Child Development Centre": "CDC",
    "University of Calgary Heating Plant": "HP",
    "Information and Communications Technology (ICT) Building": "ICT",
    "Energy Environment Experiential Learning Building (EEEL)": "EEEL",
    "Kinesiology Block A": "KNA",
}


def fetch():
    """The raw Overpass reply, kept in data/raw/ so that rebuilding does not ask the server again."""
    if not RAW.exists():
        ask_first(URL)
        query = QUERY.format(*campus_lonlat_bounds())
        reply = requests.post(URL, data={"data": query}, headers={"User-Agent": "cold-snap-data/1.0"}, timeout=55)
        reply.raise_for_status()
        RAW.parent.mkdir(exist_ok=True)
        RAW.write_bytes(reply.content)
    return json.loads(RAW.read_text())


def footprint(building):
    """The ground plan of a City 3D shape."""
    faces = [Polygon([(x, z) for x, _, z in face]) for face in building["faces"]]
    return unary_union([f.buffer(0) for f in faces if f.area > 0.05])


def levels(tags):
    """[0.0, 0.5] from a level tag such as "0;0.5". Empty when it is missing."""
    try:
        return sorted(float(v) for v in tags.get("level", "").split(";"))
    except ValueError:
        return []


def closed(tags):
    return tags.get("foot") == "no" or (tags.get("access") in CLOSED and tags.get("foot") not in ("yes", "permissive", "designated"))


def is_indoor(tags):
    below = min(levels(tags), default=0) < 0 or tags.get("layer", "0").startswith("-")
    return tags.get("indoor") == "yes" or tags["highway"] == "corridor" or (below and "Tunnel" in tags.get("name", ""))


def describe(tags):
    """The parts of an edge that are the same along a whole way."""
    indoor, road = is_indoor(tags), tags["highway"]
    if indoor:
        on = "tunnel" if "Tunnel" in tags.get("name", "") else "bridge" if tags.get("bridge") else "corridor"
    elif tags.get("bridge") == "yes":
        on = "bridge"
    elif tags.get("footway") in ("crossing", "sidewalk"):
        on = tags["footway"]
    elif road in QUIET_ROADS:
        on = "parking" if tags.get("service") == "parking_aisle" else "road"
    else:
        on = "path"
    edge = {"kind": "stairs" if road == "steps" else "indoor" if indoor else "outdoor", "on": on}
    if indoor:
        edge["in"] = None
    if tags.get("name") and not indoor:
        edge["name"] = tags["name"]
    if road == "steps" and tags.get("incline") in ("up", "down"):
        edge["up"] = tags["incline"] == "up"
    if tags.get("incline", "").endswith("%") and tags["incline"] != "0%":
        edge["slope"] = float(tags["incline"].rstrip("%"))
    if tags.get("wheelchair") == "no":
        edge["noWheels"] = True
    if tags.get("layer", "0") != "0":
        edge["layer"] = int(tags["layer"])
    return edge


class Graph:
    """Nodes are positions with optional level and layer; edges join two of them."""

    def __init__(self):
        self.at, self.info, self.edges = {}, collections.defaultdict(dict), []

    def add(self, a, b, about, middle=()):
        line = [self.at[a], *middle, self.at[b]]
        metres = sum(math.dist(p, q) for p, q in itertools.pairwise(line))
        if a != b and (metres > 0 or about["on"] == "elevator"):
            self.edges.append({"a": a, "b": b, **about, "line": line, "m": metres})

    def neighbours(self):
        near = collections.defaultdict(list)
        for e in self.edges:
            near[e["a"]].append((e["b"], e["m"]))
            near[e["b"]].append((e["a"], e["m"]))
        return near

    def pieces(self):
        """Sets of connected nodes, largest first."""
        near, left, found = self.neighbours(), set(self.at), []
        while left:
            piece, todo = set(), [left.pop()]
            while todo:
                node = todo.pop()
                piece.add(node)
                new = {n for n, _ in near[node]} & left
                left -= new
                todo += new
            found.append(piece)
        return sorted(found, key=len, reverse=True)

    def split(self, edge, point, node):
        """Put a node on an edge, at the place nearest to `point`. Returns the node there."""
        line = LineString(edge["line"])
        along = line.project(Point(point))
        if along < 0.3 or along > line.length - 0.3:
            return edge["a"] if along < 0.3 else edge["b"]
        self.at[node] = line.interpolate(along).coords[0]
        lengths = np.cumsum([0, *(math.dist(p, q) for p, q in itertools.pairwise(edge["line"]))])
        about = {k: v for k, v in edge.items() if k not in ("a", "b", "line", "m")}
        inner = list(zip(edge["line"], lengths))[1:-1]
        self.edges = [e for e in self.edges if e is not edge]
        # A bend at this very place becomes the node. It would come twice, as a line without length.
        self.add(edge["a"], node, about, [p for p, d in inner if d < along - 0.01])
        self.add(node, edge["b"], about, [p for p, d in inner if d > along + 0.01])
        return node


def distances(near, start, limit=math.inf):
    """Walking distance to every node within the limit, and the node before each one."""
    best, back, queue = {start: 0}, {}, [(0, 0, start)]
    count = itertools.count(1)
    while queue:
        d, _, node = heapq.heappop(queue)
        for n, m in near[node]:
            if d + m < min(best.get(n, math.inf) - 1e-9, limit):
                best[n], back[n] = d + m, node
                heapq.heappush(queue, (d + m, next(count), n))
    return best, back


def ramp_walls():
    """Upright sides of the ways cut into the ground, with half a person's width around them."""
    out = []
    for r in fetch_streets.ramps(fetch_streets.terrain())[0]:
        line = zip(r["p"][::2], r["p"][1::2])
        parts = [LineString(part) for part in itertools.pairwise(line)]
        for rim, side in ((r["l"], -1), (r["r"], 1)):
            high = [y - floor > 0.35 for y, floor in zip(rim, r["f"])]
            out += [part.offset_curve(side * (r["w"] / 2 + 0.15)) for i, part in enumerate(parts) if high[i] or high[i + 1]]
    return unary_union(out).buffer(0.3)


def cross_plaza(graph, area, doors, walls, uprights, name, about):
    """Straight walking lines over an open area, between the places where paths and doors meet it."""
    hard = [w for w in walls if w.intersects(area)]
    room = area.buffer(0.4)
    room = room.difference(unary_union(hard).buffer(-0.6)) if hard else room
    corners = {p for g in getattr(area, "geoms", [area]) for r in (g.exterior, *g.interiors) for p in r.simplify(0.5).coords}
    spots = {node: graph.at[node] for node in doors}
    for i, p in enumerate(sorted(corners)):
        if min(math.dist(p, q) for q in spots.values()) > 1:
            spots[f"{name}:{i}"] = p
    sight = collections.defaultdict(list)
    for (a, p), (b, q) in itertools.combinations(spots.items(), 2):
        if room.covers(line := LineString([p, q])) and not line.intersects(uprights):
            sight[a].append((b, math.dist(p, q)))
            sight[b].append((a, math.dist(p, q)))

    ways = {node: distances(sight, node) for node in doors}
    pairs = sorted(((ways[a][0][b], i, a, b) for i, (a, b) in enumerate(itertools.combinations(doors, 2)) if b in ways[a][0]))
    kept, done = graph.neighbours(), set()
    for metres, _, a, b in pairs:
        # Skip a line when lines already there are nearly as short.
        if b in distances(kept, a, metres * 1.1 + 1)[0]:
            continue
        while b != a:
            c = ways[a][1][b]
            if frozenset((b, c)) not in done:
                done.add(frozenset((b, c)))
                graph.at.setdefault(b, spots[b])
                graph.at.setdefault(c, spots[c])
                graph.add(c, b, about)
                kept[b].append((c, math.dist(spots[b], spots[c])))
                kept[c].append((b, math.dist(spots[b], spots[c])))
            b = c


class Buildings:
    """Which place a point belongs to: the nearest OpenStreetMap outline or City shape, the first on a tie."""

    def __init__(self, places, city, outlines):
        self.places = {p["id"]: p for p in places}
        by_name = {p["name"]: p["id"] for p in places}
        self.shapes = []
        for name, polygon in outlines:
            place = OSM_NAMES.get(name) or by_name.get(name)
            if name == "Craigie Hall" or place:
                self.shapes.append((place, polygon))
        self.city = {p["id"]: unary_union([footprint(city[s]) for s in p["shapes"]]) for p in places}
        shared = collections.Counter(s for p in places for s in p["shapes"])
        self.shapes += [(p["id"], self.city[p["id"]]) for p in places if all(shared[s] == 1 for s in p["shapes"])]
        self.tree = STRtree([s for _, s in self.shapes])

    def place_at(self, xz, within=2.5):
        point = Point(xz)
        close = [(self.shapes[i][1].distance(point), i) for i in self.tree.query(point.buffer(within))]
        if not close or min(close)[0] > within:
            return None
        place = self.shapes[min(close)[1]][0]
        # Craigie Hall is one outline for four of our places; use the nearest block.
        return place or min(("CHC", "CHD", "CHE", "CHF"), key=lambda p: math.dist(xz, (self.places[p]["x"], self.places[p]["z"])))


def read(raw):
    """OpenStreetMap elements with positions in world metres, moved onto the City survey."""
    nodes = {e["id"]: e for e in raw["elements"] if e["type"] == "node"}
    ways = {e["id"]: e for e in raw["elements"] if e["type"] == "way"}
    relations = [e for e in raw["elements"] if e["type"] == "relation"]
    x, _, z = lonlat_to_world(np.array([n["lon"] for n in nodes.values()]), np.array([n["lat"] for n in nodes.values()]))
    at = {i: (float(a) + SHIFT_X, float(b) + SHIFT_Z) for i, a, b in zip(nodes, x, z)}
    return at, {i: n.get("tags", {}) for i, n in nodes.items()}, ways, relations


def ring_area(at, ways, relation):
    """A multipolygon relation as one shape."""
    def rings(role):
        lines = [LineString([at[n] for n in ways[m["ref"]]["nodes"]]) for m in relation["members"]
                 if m["type"] == "way" and m["role"] == role and m["ref"] in ways]
        return unary_union(list(polygonize(unary_union(lines))))
    return rings("outer").difference(rings("inner"))


def build_graph(at, tags, ways, relations, walls, enclosed):
    graph = Graph()
    x0, _, z1 = grid_to_world(CAMPUS["min_e"], CAMPUS["min_n"])
    x1, _, z0 = grid_to_world(CAMPUS["max_e"], CAMPUS["max_n"])
    inside = {n for n, (x, z) in at.items() if x0 <= x <= x1 and z0 <= z <= z1}
    # Nobody walks through locked gates, alarmed doors or doors that only open outwards.
    shut = {n for n, t in tags.items() if (t.keys() & {"door", "entrance", "barrier", "highway", "indoor"} and closed(t))
            or t.get("entrance") in ("emergency", "exit")}

    # Residents' doors: a walk may end there, but not lead through the building.
    keyed = {n for n in shut if tags[n].get("access") == "private" and tags[n].get("entrance") in DOOR_ORDER}

    areas, lines, uprights = [], [], ramp_walls()
    for way in ways.values():
        t = way.get("tags", {})
        if t.get("highway") not in PATHS | QUIET_ROADS or closed(t):
            continue
        if t.get("area") == "yes" and way["nodes"][0] == way["nodes"][-1]:
            areas.append((f"way{way['id']}", t, Polygon([at[n] for n in way["nodes"]]).buffer(0), way["nodes"]))
        else:
            lines.append(way)
    for relation in relations:
        t = relation.get("tags", {})
        if t.get("highway") in PATHS and not closed(t):
            rim = [n for m in relation["members"] if m["type"] == "way" and m["ref"] in ways for n in ways[m["ref"]]["nodes"]]
            areas.append((f"rel{relation['id']}", t, ring_area(at, ways, relation), rim))

    uses = collections.Counter(n for w in lines for n in w["nodes"])
    rims = {n for *_, rim in areas for n in rim}
    lifts = {n for n, t in tags.items() if t.get("highway") == "elevator"}
    # A raised curb stops wheels on the crossing that it belongs to, or else on every line that meets it. At a bus stop
    # the word means the edge of the platform, which people walk along.
    raised = {n for n, t in tags.items() if t.get("kerb") == "raised" and t.get("highway") != "bus_stop"}
    crossed = {n for w in lines if w["tags"].get("footway") == "crossing" for n in w["nodes"]}
    stops = rims | lifts | shut | {n for n, t in tags.items() if "entrance" in t} | {n for n, c in uses.items() if c > 1}
    for way in lines:
        ns, about, floor = way["nodes"], describe(way["tags"]), levels(way["tags"])
        if way["id"] in enclosed:
            about = by_hand(enclosed[way["id"]])
        if way["id"] in RAMPS:
            about = {k: v for k, v in about.items() if k != "up"} | {"kind": "outdoor"}
        curbs = raised if about["on"] == "crossing" else raised - crossed

        def node(n):
            """Elevators become one node per floor, so that changing floor costs time."""
            key = f"{n}@{floor[0] if floor else 0:g}" if n in lifts else n
            graph.at[key] = at[n]
            if len(floor) == 1:
                graph.info[key].setdefault("level", floor[0])
            graph.info[key].setdefault("layers", set()).add(about.get("layer", 0))
            return key

        start = 0
        for i in range(1, len(ns)):
            if i == len(ns) - 1 or ns[i] in stops:
                part = ns[start : i + 1]
                if not (shut - (keyed if "in" not in about else set())) & set(part) and inside.issuperset(part):
                    high = way["tags"].get("kerb") == "raised" or not curbs.isdisjoint(part)
                    graph.add(node(part[0]), node(part[-1]), about | ({"noWheels": True} if high else {}), [at[n] for n in part[1:-1]])
                start = i
    for lift in lifts:
        floors = sorted((k for k in graph.at if str(k).startswith(f"{lift}@")), key=lambda k: float(k.split("@")[1]))
        for a, b in itertools.pairwise(floors):
            graph.add(a, b, {"kind": "indoor", "on": "elevator", "in": None})
    for name, t, area, rim in areas:
        doors = sorted({n for n in rim if n in inside and n not in shut and (n in graph.at or "entrance" in tags[n])})
        if len(doors) > 1:
            for n in doors:
                graph.at.setdefault(n, at[n])
            cross_plaza(graph, area, doors, walls, uprights, name, describe(t) | {"on": "plaza"})
    return graph, shut - keyed, keyed


def by_hand(link):
    """What an edge says when we, not the map, know that it is indoors."""
    about = {"kind": "indoor", "on": link.get("on", "corridor"), "in": None, "byHand": True}
    return about | {k: link[k] for k in ("layer", "walk") if k in link}


def add_by_hand(graph, links):
    """Join listed indoor connections to the doors and corridors at their ends, or make a new node there."""
    for i, link in enumerate(links):
        ends = []
        for end in (link["points"][0], link["points"][-1]):
            near = [(graph.info[n].get("level", 0) != link.get("level", 0), math.dist(p, end), str(n), n)
                    for n, p in graph.at.items() if math.dist(p, end) < 1]
            node = min(near)[3] if near else f"hand{i}:{len(ends)}"
            graph.at.setdefault(node, tuple(end))
            ends.append(node)
        graph.add(*ends, by_hand(link), [tuple(p) for p in link["points"][1:-1]])


def link_to_path(graph, point, walls, reach):
    """The outdoor edge nearest to a door that can be reached in a straight line outside."""
    spot, options = Point(point), []
    for i, e in enumerate(graph.edges):
        line = LineString(e["line"])
        if e["kind"] == "outdoor" and "layer" not in e and line.distance(spot) < reach:
            options.append((line.distance(spot), i, e, nearest_points(line, spot)[0].coords[0]))
    for _, _, e, there in sorted(options, key=lambda o: o[:2]):
        direct = LineString([point, there])
        if sum(direct.intersection(w).length for w in walls if w.intersects(direct)) < 1.5:
            return e, there
    return None


def find_doors(graph, tags, at, shut, keyed, walls, places, buildings):
    """{place: {node: {kind, private?, guess?}}}. Joins doors the map leaves loose, and guesses one where it has none."""
    doors, linked, guessed = collections.defaultdict(dict), 0, []
    for n, t in sorted(tags.items()):
        place = "entrance" in t and n not in shut and buildings.place_at(at[n])
        if not place:
            continue
        if n not in graph.at:
            path = link_to_path(graph, at[n], walls, 25)
            if not path:
                continue
            linked += 1
            about, joint = {"kind": "outdoor", "on": "path", "guess": True}, graph.split(*path, f"door{n}")
            if math.dist(graph.at[joint], at[n]) > 0.3:
                graph.at[n] = at[n]
                graph.add(joint, n, about)
            else:
                n = joint
        doors[place][n] = {"kind": t["entrance"]} | ({"private": True} if t.get("access") == "private" else {})
    # An outdoor path that carries on indoors must pass a door, even if nobody mapped it.
    sides, ends = collections.defaultdict(set), collections.defaultdict(list)
    for e in graph.edges:
        for n in (e["a"], e["b"]):
            sides[n].add(e.get("in", "out"))
            ends[n].append(e["on"])
    for n, both in sides.items():
        if "out" in both and len(both) > 1 and "entrance" not in tags.get(n, {}):
            place = buildings.place_at(graph.at[n], 4)
            if place:
                doors[place][n] = {"kind": "yes"}
    for place in [p["id"] for p in places if not doors[p["id"]]]:
        wall = buildings.city[place].boundary
        within = [n for n, both in sides.items() if place in both and len(both) > 1]
        stubs = [n for n, on in ends.items() if on in (["path"], ["sidewalk"]) and wall.distance(Point(graph.at[n])) < 4]
        if within:
            # Reached only through its neighbours.
            doors[place] = {n: {"kind": "inside"} for n in within}
        elif stubs:
            # A footpath that ends at a wall almost always ends at a door.
            doors[place] = {n: {"kind": "yes", "guess": True} for n in stubs}
        else:
            # Doors face footpaths more often than roads.
            near = min((e for e in graph.edges if e["kind"] == "outdoor"),
                       key=lambda e: LineString(e["line"]).distance(wall) + (10 if e["on"] in ("road", "parking") else 0))
            on_wall, on_path = (p.coords[0] for p in nearest_points(wall, LineString(near["line"])))
            node = f"wall{place}"
            joint = graph.split(near, on_path, f"path{place}")
            if math.dist(graph.at[joint], on_wall) > 0.3:
                graph.at[node] = on_wall
                graph.add(joint, node, {"kind": "outdoor", "on": "path", "guess": True})
            else:
                node = joint
            doors[place][node] = {"kind": "yes", "guess": True}
        guessed.append(f"{place} ({'inside' if within else 'path end' if stubs else 'nearest wall'})")
    print(f"{linked} doors joined to the nearest path; no usable door in the map: {', '.join(guessed)}")
    return doors


def main():
    raw = fetch()
    at, tags, ways, relations = read(raw)
    places = json.loads((HERE / "campus" / "places.json").read_text())
    city = {b["id"]: b for b in json.loads((HERE / "city" / "buildings.json").read_text())}
    walls = [footprint(b) for b in city.values()]
    outlines = [(w["tags"].get("name"), Polygon([at[n] for n in w["nodes"]]).buffer(0)) for w in ways.values()
                if "building" in w.get("tags", {}) and w["nodes"][0] == w["nodes"][-1] and len(w["nodes"]) > 3]
    outlines += [(r["tags"].get("name"), ring_area(at, ways, r)) for r in relations if "building" in r.get("tags", {})]
    buildings = Buildings(places, city, outlines)

    known = json.loads((OUT / "links_by_hand.json").read_text())
    at |= {d["node"]: tuple(d["to"]) for d in known["doors"]}
    graph, shut, keyed = build_graph(at, tags, ways, relations, walls, {w["id"]: w for w in known["enclosedWays"]})
    add_by_hand(graph, known["links"])
    for row in known["noWheels"]:
        next(e for e in graph.edges if {e["a"], e["b"]} == set(row["nodes"]))["noWheels"] = True
    for row in known["bends"]:
        edge = next(e for e in graph.edges if [e["a"], e["b"]] == row["nodes"])
        edge["line"][1:-1] = row["points"]
        edge["m"] = LineString(edge["line"]).length
    for e in graph.edges:
        if "in" not in e and {e["a"], e["b"]} & {d["node"] for d in known["notBuilt"]}:
            e["shut"] = True

    joined, *loose = graph.pieces()
    lost = [e for e in graph.edges if e["a"] not in joined]
    graph.at = {n: p for n, p in graph.at.items() if n in joined}
    graph.edges = [e for e in graph.edges if e["a"] in joined]
    print(f"dropped {len(loose)} loose pieces, {sum(e['m'] for e in lost):.0f} m, "
          f"{sum(e['m'] for e in lost if 'in' in e):.0f} m of it indoors, largest {[len(p) for p in loose[:6]]} nodes")

    for e in graph.edges:
        if "in" in e:
            middle = LineString(e["line"]).interpolate(0.5, normalized=True).coords[0] if e["m"] else e["line"][0]
            e["in"] = buildings.place_at(middle)
    doors = find_doors(graph, tags, at, shut | {d["node"] for d in known["noEntry"]}, keyed, walls, places, buildings)
    station = Polygon([at[n] for n in ways[STATION_BUILDING]["nodes"]])
    doors["STATION"] = {n: {"kind": "main"} for n in ways[STATION_BUILDING]["nodes"] if n in graph.at}

    write_paths(raw, graph, doors, buildings, station)
    door_lines.main()
    write_doors(places)
    write_rail(at, ways)
    write_street(at, tags, ways)
    print(f"{len(graph.at)} nodes, {len(graph.edges)} edges {dict(collections.Counter(e['kind'] for e in graph.edges))}, "
          f"{sum(map(len, doors.values()))} entrances")


def write_paths(raw, graph, doors, buildings, station):
    number = {n: i for i, n in enumerate(graph.at)}
    nodes = []
    for n, (x, z) in graph.at.items():
        node = {"x": round(x, 2), "z": round(z, 2)}
        if "level" in graph.info[n]:
            node["level"] = graph.info[n]["level"]
        layer = min(graph.info[n].get("layers", {0}), key=abs)
        nodes.append(node | ({"layer": layer} if layer else {}))
    edges = []
    for e in graph.edges:
        edge = {"a": number[e["a"]], "b": number[e["b"]], "m": round(e["m"], 2)}
        edge |= {k: v for k, v in e.items() if k not in ("a", "b", "m", "line")}
        if len(e["line"]) > 2:
            edge["pts"] = [[round(x, 2), round(z, 2)] for x, z in e["line"][1:-1]]
        if "walk" in e:
            edge["m"] = round(LineString([e["line"][0], *e["walk"], e["line"][-1]]).length, 2)
        edges.append(edge)

    entries = {}
    for place, shape in (buildings.city | {"STATION": station}).items():
        found = []
        for n, about in doors[place].items():
            wall = nearest_points(shape.boundary, Point(graph.at[n]))[0]
            found.append({"node": number[n], **about, "wall": [round(wall.x, 2), round(wall.y, 2)], "facing": outwards(shape, wall)})
        entries[place] = {"entrances": sorted(found, key=lambda d: ("private" in d, DOOR_ORDER.index(d["kind"]), d["node"]))}
    about = {
        "source": "OpenStreetMap contributors, ODbL 1.0", "map": raw["osm3s"]["timestamp_osm_base"],
        "byHand": "edges with byHand come from the university's public list of indoor routes, not verified on site",
        "guess": "edges and entrances with guess join a door or wall to the nearest path; the map does not show them",
    }
    save("paths.json", {"about": about, "nodes": nodes, "edges": edges, "places": entries})


def write_doors(places):
    """The City draws Engineering with CCIT and ICT, and Craigie Hall, as one shape each: doors show whose part is whose."""
    paths = json.loads((OUT / "paths.json").read_text())
    uses = collections.Counter(s for p in places for s in p["shapes"])
    spots = {p["id"]: [paths["nodes"][d["node"]] for d in paths["places"][p["id"]]["entrances"]] for p in places if any(uses[s] > 1 for s in p["shapes"])}
    save("doors.json", {place: [[n["x"], n["z"]] for n in nodes] for place, nodes in spots.items()})


def outwards(shape, wall):
    """Compass degrees a person faces when leaving through this point of the wall."""
    turns = [math.radians(d) for d in range(0, 360, 5)]
    free = [a for a in turns if not shape.covers(Point(wall.x + math.sin(a), wall.y - math.cos(a)))]
    return round(math.degrees(math.atan2(sum(map(math.sin, free)), sum(map(math.cos, free))))) % 360


def save(name, data):
    (OUT / name).write_text(json.dumps(data, separators=(",", ":")) + "\n")


def outline(at, way):
    return [[round(x, 2), round(z, 2)] for x, z in (at[n] for n in way["nodes"])]


def write_rail(at, ways):
    def row(way, **more):
        """Only fields that say something."""
        return {"id": way["id"]} | {k: v for k, v in more.items() if v not in (None, False)} | {"points": outline(at, way)}

    rail, roads = {"tracks": [], "platforms": [], "bridges": [], "stairs": []}, []
    middle = Point(np.mean([at[n] for n in ways[STATION_BUILDING]["nodes"]], axis=0))
    for way in ways.values():
        t = way.get("tags", {})
        layer = int(t["layer"]) if t.get("layer", "0") != "0" else None
        if t.get("railway") == "light_rail":
            rail["tracks"].append(row(way, bridge="bridge" in t, layer=layer, service=t.get("service")))
        elif t.get("railway") == "platform":
            rail["platforms"].append({"id": way["id"], "ref": "6816 northbound, 8566 southbound", "ring": outline(at, way)[:-1]})
        elif t.get("highway") in PATHS and LineString(outline(at, way)).distance(middle) < 250:
            if t["highway"] == "steps":
                rail["stairs"].append(row(way, incline=t.get("incline"), count=t.get("step_count"), bridge="bridge" in t))
            elif t.get("bridge") == "yes":
                rail["bridges"].append(row(way, name=t.get("name"), width=t.get("width"), layer=layer))
        elif t.get("highway") in ROADS:
            lanes = int(t["lanes"]) if t.get("lanes", "").isdigit() else None
            roads.append(row(way, kind=t["highway"], oneway=t.get("oneway") == "yes", lanes=lanes, name=t.get("name"),
                             service=t.get("service"), bridge="bridge" in t, layer=layer))
    rail["building"] = {"id": STATION_BUILDING, "ring": outline(at, ways[STATION_BUILDING])[:-1]}
    save("rail.json", rail)
    save("roads.json", roads)


# What the streets module draws: {key: values}, where an empty set means any value.
STREET = {
    "highway": {"steps", "crossing", "bus_stop", "street_lamp"}, "footway": {"crossing"}, "kerb": set(), "barrier": set(),
    "area:highway": set(), "man_made": {"embankment", "flagpole"}, "tourism": {"artwork", "information"}, "historic": {"memorial"},
    "amenity": {"bench", "waste_basket", "bicycle_parking", "parking", "parking_space", "clock", "post_box", "fountain", "vending_machine"},
    "leisure": {"picnic_table", "pitch", "track", "playground"}, "emergency": {"phone", "fire_hydrant"},
}


def write_street(at, tags, ways):
    """Street things with their OpenStreetMap tags: one point for a node, a closed ring for an area."""
    found = []
    things = [(t, [[round(v, 2) for v in at[n]]]) for n, t in tags.items()] + [(w["tags"], outline(at, w)) for w in ways.values() if "tags" in w]
    for t, points in things:
        kind = next((f"{k}={t[k]}" for k, values in STREET.items() if k in t and (not values or t[k] in values)), None)
        if kind is None and t.get("surface") == "paving_stones" and len(points) > 3 and points[0] == points[-1]:
            kind = "surface=paving_stones"
        if kind:
            found.append({"kind": kind, "points": points, "tags": t})
    save("street.json", found)


if __name__ == "__main__":
    main()
