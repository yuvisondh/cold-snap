"""Indoor lines of the walking graph + City shapes -> data/osm/indoor.json and openings.json.

An illustration of the connected corridors, not a floor plan: widths, rooms, windows and most heights are our own.
Doors stand at ground height, bridges at the height of the City shape, and everything between is made as flat as the
graph's stairs and floors allow.

indoor.json    pieces: floor areas {place, kind, rings, y or slope, h}; walls: [piece, x1, z1, x2, z2, kind];
               doors, lifts; signs; nodes: [index in paths.json, floor height]. See web/src/interiors/plan.ts for the exact shape.
openings.json  holes the buildings need in their walls, as boxes.
"""
import functools
import heapq
import json
import math
from pathlib import Path

import numpy as np
from shapely import STRtree, clip_by_rect, difference, intersection, set_precision
from shapely.affinity import translate
from shapely.geometry import LineString, MultiPoint, Point, Polygon
from shapely.geometry.polygon import orient
from shapely.ops import linemerge, nearest_points, substring, unary_union

HERE = Path(__file__).parent
STOREY = 4.2
"""Metres between two whole floors joined by an elevator."""
CLIMB, STEEP = 0.6, 0.68
"""Usual and largest rise per metre of stairs: 31 and 34 degrees."""
RAMP = 1 / 12
INNER = 0.3
"""How far rooms usually stay behind the outline of their building."""
WIDE, STAIR, DOOR = 1.8, 1.1, 1.25
"""Half the width of a corridor, of stairs and of a public door."""
CORE = 0.75
"""Room each walking line keeps to both sides, whatever else wants to be there."""
CLEAR = 4.1
"""Air between a road and a bridge over it."""
SKIN = 0.22
"""From the inside of a wall to its outside, where no building stands around a passage."""
PORCH = 0.6
"""How far the indoor floor reaches out of a public door."""
DOORWAY = 2.4
"""Level floor behind a public door, from its place on the map."""
PUBLIC = {"main", "yes", "secondary", "shop", "parking"}
"""Kinds of door that lead visitors into a building."""
HIGH, SLAB = 2.8, 0.15
TUNNEL = 2.35  # Least height of a tunnel. It keeps its roof under the lawn, by going deeper if it must.
"""Usual height of a corridor, and the least thickness of a floor."""
SUNK = [((-301.06, 207.38), (-296.63, 192.13), -2.81)]
"""Where a tunnel has too little ground above it, here under the walkway beside Dining Centre: its line and a guessed floor height."""
RAMPS = [
    # Science B: the crossing by the south-east door. That door is lower, so it keeps a few steps.
    (2.02, -146.46, 2.58), (11.06, -146.53, 2.15), (14.58, -146.32, 2.15), (18.4, -145.1, 2.15), (19.8, -142.51, 2.15), (25.2, -132.6, 1.54),
    # Social Sciences, from the Science Theatres side up to the lifts
    (124.8, -151.8, 1.71), (126.1, -149.3, 1.71), (127.0, -147.6, 1.71), (125.9, -147.3, 1.71), (130.7, -150.9, 1.71), (130.1, -147.2, 1.71),
    (129.14, -142.0, 1.92), (135.79, -141.3, 2.19), (138.3, -142.8, 2.19),
    # Murray Fraser Hall, the half floor behind the west door
    (34.75, 80.57, 1.16), (37.3, 79.1, 1.16), (36.3, 83.7, 1.16), (42.8, 72.7, 1.16), (38.0, 80.5, 1.16),
]
"""Floor heights (x, z, height) that spread a climb over several corridors. The map shows no steps there, so each part
has to be a ramp of 1:12 at most. Corners stay level: ramps of different heights would leave a ledge where they meet."""
DEEP = {"MFH": 0.8}
"""How far rooms stay behind the outline of a building whose windows are set back deeper than the usual 0.3 m."""
DEEP_LOBBIES = {"MH": 0.75}
"""The same for the small entrance halls behind doors that no mapped corridor reaches."""
FRONTS = {(-162.996, -66.591): (5.5, 0.3), (-171.085, -218.514): (2.4, 0.2), (-59.31, 224.38): (2.4, 0.35), (-309.15, 267.78): (2.4, 0.42),
          (-256.05, -281.75): (2, 0.2), (16.94, -148.96): (1.4, 0.1)}
"""Half the width, to both sides of a door, over which the rooms keep behind its front, and how far behind it they end. Elsewhere it is 0.1 m.
At the first door the ground floor stands back under the storey above it, beside the second the glass runs at a slant, and above the next two
the front stands further in than the frame of the door. Before the last two a corridor goes on beside the door."""


def front_of(wall):
    return next((f for spot, f in FRONTS.items() if math.dist(spot, wall) < 0.3), (WIDE + 0.6, 0.1))


FACES = [
    # Aurora Hall and the link of Engineering, solid walls beside a door
    ("AU", -0.14, (-370.96, 313.47), (-371.78, 310.08), 0.3), ("ENG", 3.11, (-227.2, -235.56), (-220.9, -235.56), 0.36),
    # The glass of Education, of the library and of Craigie Hall
    ("EDT", -0.16, (225.24, 86.3), (230.3, 95.27), 0.31), ("TFDL", 1.36, (-31.99, 44.55), (-26.4, 57.96), 0.45),
    ("CHC", 0.63, (11.1, 128.45), (17.03, 125.09), 0.33), ("CHC", 4.29, (11.1, 128.45), (17.03, 125.09), 0.33),
    ("CHC", 4.29, (17.95, 125.08), (19.55, 124.17), 0.33),
    # Science Theatres: the map leads this corridor a metre through the wall, where no door is
    ("ST", -1.46, (145.7, -223.37), (149.14, -224.45), 0.4),
    # The round stair tower of Kinesiology A, where the hall would go on through the wall
    ("KNA", 0.72, (-282.87, 171.96), (-283.79, 175.2), 0.3), ("KNA", 0.72, (-283.79, 175.2), (-285.54, 176.06), 0.3),
]
"""Walls of building models that stand further in than the City's outline: place, floor, the wall with the open air to its left
for somebody who walks along it, and how far behind it the rooms end."""
NARROW = [
    # Kinesiology A: the round stair tower at the east end, between its wall and the lift
    ("KNA", [(-287.5, 170.64), (-287.1, 170.45), (-286.42, 170.4), (-284.43, 171.04), (-283.73, 172.06), (-284.3, 174.11), (-285.09, 174.81)], 0.75),
]
"""Flights and landings with less room than usual: place, their walking line, half their width."""
LOW_ROOFS = [("MFH", (32.5, 68.2), -1.77, 2.55), ("MFH", (34.3, 69.8), -1.86, 2.55), ("MFH", (34.3, 71.6), -1.86, 2.55), ("MT", (32.2, 66.5), -1.77, 2.55)]
"""Corridors under a paved walk that lies lower than a usual ceiling: place, a spot in it, floor height, ceiling height."""
LOW_LOBBIES = {"PP": 2.5}
"""Height of such a hall under a roof of the building model that lies lower than a usual ceiling."""
SAME = 0.25
"""Floors closer than this in height are one room."""


class Terrain:
    def __init__(self):
        self.meta = json.loads((HERE / "city" / "terrain.json").read_text())
        grid = np.fromfile(HERE / "city" / "terrain.bin", dtype="<u2").reshape(self.meta["rows"], self.meta["cols"])
        self.grid = grid * self.meta["scale"] + self.meta["base"]

    def __call__(self, x, z):
        col, row = (x - self.meta["x"]) / self.meta["cell"], (z - self.meta["z"]) / self.meta["cell"]
        c, r = math.floor(col), math.floor(row)
        u, v = col - c, row - r
        g = self.grid
        return float((g[r, c] * (1 - u) + g[r, c + 1] * u) * (1 - v) + (g[r + 1, c] * (1 - u) + g[r + 1, c + 1] * u) * v)


# --- City shapes ---------------------------------------------------------------------------------------------------

def is_wall(face):
    return max(p[1] for p in face) - min(p[1] for p in face) > 1.5 and Polygon([(x, z) for x, _, z in face]).area < 0.3


def footprint(building):
    faces = [Polygon([(x, z) for x, _, z in face]).buffer(0) for face in building["faces"]]
    return unary_union([f for f in faces if f.area > 0.05])


def flat_faces(buildings):
    return [(Polygon([(x, z) for x, _, z in face]).buffer(0), sum(p[1] for p in face) / len(face)) for b in buildings for face in b["faces"] if not is_wall(face)]


def headroom(piece, roofs):
    """The least height from a floor to the top of the City shape over it, or None in the open."""
    spots = [Point(c) for c in piece.shape.buffer(-0.1).exterior.coords]
    over = [(s, [y for shape, y in roofs if shape.contains(s)]) for s in spots]
    return min((max(ys) - piece.y(s.x, s.y) for s, ys in over if ys), default=None)


def deck_floor(roofs, line):
    """Floor of an enclosed bridge: just above the underside of the City shape that spans it, or None."""
    a, b = max(zip(line, line[1:]), key=lambda s: math.dist(*s))
    middle = Point((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
    heights = sorted(y for shape, y in roofs if shape.contains(middle))
    return heights[0] + 0.35 if len(heights) > 1 else None


def road_floor(graph, roofs, line, ground):
    """Floor of a bridge that no City shape covers: high enough for a bus on the road below, or None without a road."""
    way = LineString(line)
    if any(shape.contains(way.interpolate(0.5, normalized=True)) for shape, _ in roofs):
        return None
    spot = lambda n: (graph["nodes"][n]["x"], graph["nodes"][n]["z"])
    roads = [LineString([spot(e["a"]), *e.get("pts", []), spot(e["b"])]) for e in graph["edges"] if e["on"] == "road" and "in" not in e]
    under = [ground(p.x, p.y) for p in (r.intersection(way).representative_point() for r in roads if r.crosses(way))]
    return max(under) + CLEAR + 0.35 if under else None


# --- The graph, as straight pieces ---------------------------------------------------------------------------------

def straighten(graph):
    """Indoor nodes [x, z, level] and straight edges, with a node at every bend."""
    nodes = [[n["x"], n["z"], n.get("level")] for n in graph["nodes"]]
    edges = []
    for e in graph["edges"]:
        if "in" not in e:
            continue
        chain = [e["a"]]
        for x, z in e.get("pts", []):
            nodes.append([x, z, None])
            chain.append(len(nodes) - 1)
        chain.append(e["b"])
        rise = (graph["nodes"][e["b"]].get("level") or 0) - (graph["nodes"][e["a"]].get("level") or 0)
        kind = "lift" if e["on"] == "elevator" else "stairs" if e["kind"] == "stairs" else e["on"]
        # Long flights that end on the floor they began on go up and down again, or the map is wrong.
        way = 0 if e["m"] > 8 and not rise else 1 if e.get("up") or rise > 0 else -1 if e.get("up") is False or rise < 0 else 0
        for a, b in zip(chain, chain[1:]):
            m = math.dist(nodes[a][:2], nodes[b][:2])
            if m > 0.02 or kind == "lift":
                edges.append({"a": a, "b": b, "m": m, "kind": kind, "place": e["in"], "way": way, "rise": rise, "hand": bool(e.get("byHand"))})
    return nodes, edges


def solve_heights(nodes, edges, start, fixed, gaps):
    """Floor height of every node: exact where fixed, elsewhere as few level changes as possible.

    gaps: [(weights by node, least difference)] keep crossing corridors a storey apart, or level when it is 0.
    """
    ids = sorted({n for e in edges for n in (e["a"], e["b"])})
    at = {n: i for i, n in enumerate(ids)}
    y = np.array([fixed.get(n, start[n]) for n in ids])
    for _ in range(40):
        A = np.zeros((len(ids), len(ids)))
        b = np.zeros(len(ids))

        def pull(row, value, weight):
            for i, u in row:
                b[i] += weight * u * value
                for j, v in row:
                    A[i, j] += weight * u * v

        for e in edges:
            i, j = at[e["a"]], at[e["b"]]
            row, change = ((i, -1), (j, 1)), abs(y[j] - y[i])
            if e["kind"] == "lift":
                pull(row, STOREY * e["rise"], 1.5)
            elif e["kind"] == "stairs":
                pull(row, e["way"] * CLIMB * e["m"], 1.5 + 3000 * max(change / (STEEP * e["m"]) - 1, 0))
            else:
                room = max(e["m"] - 2 * WIDE, 0.15) * CLIMB
                pull(row, 0, (1 + 3 / room + 40 * max(change / room - 0.7, 0)) / (change + 0.02))
        for row, least in gaps:
            row = [(at[n], v) for n, v in row.items()]
            now = sum(y[i] * v for i, v in row)
            if now < least or least == 0:
                pull(row, least, 40)
        for n, v in fixed.items():
            if n in at:
                pull(((at[n], 1),), v, 1e5)
        A[np.diag_indices(len(ids))] += 1e-7
        y = np.linalg.solve(A, b + 1e-7 * y)
    return {n: float(y[at[n]]) for n in ids}


def crossings(nodes, edges, y):
    """Corridors that pass over each other with too little room between them."""
    lines = [LineString([nodes[e["a"]][:2], nodes[e["b"]][:2]]) if e["m"] > 0.1 else None for e in edges]
    index = [i for i, l in enumerate(lines) if l is not None]
    cores = [lines[i].buffer(CORE, cap_style="flat") for i in index]
    tree = STRtree(cores)
    found = []
    for k, i in enumerate(index):
        for m in tree.query(cores[k]):
            j = index[m]
            a, b = edges[i], edges[j]
            if j <= i or {a["a"], a["b"]} & {b["a"], b["b"]}:
                continue
            both = cores[k].intersection(cores[m])
            if both.area < 0.05:
                continue
            spot = both.centroid
            row = {}
            for e, l, sign in ((a, lines[i], 1), (b, lines[j], -1)):
                t = l.project(spot, normalized=True)
                row[e["a"]] = row.get(e["a"], 0) + sign * (1 - t)
                row[e["b"]] = row.get(e["b"], 0) + sign * t
            gap = sum(y[n] * v for n, v in row.items())
            if SAME < abs(gap) < HIGH + SLAB:
                found.append((row if gap > 0 else {n: -v for n, v in row.items()}, abs(gap), i, j, spot))
    return found


# Too cramped to build as mapped: the half-level stop of one Science Theatres elevator.
SKIP_LIFTS = [(124, -148)]


def door_line(node, door):
    """From a door's node through its spot on the City wall to a step outside, and the way out."""
    a = math.radians(door["facing"])
    out = (math.sin(a), -math.cos(a))
    wx, wz = door["wall"]
    points = [tuple(node[:2]), (wx, wz), (wx + out[0] * PORCH, wz + out[1] * PORCH)]
    # A node on or outside the wall adds nothing but a kink.
    if (node[0] - wx) * out[0] + (node[1] - wz) * out[1] > -0.3:
        points[0] = (wx - out[0] * 1.5, wz - out[1] * 1.5)
    return points, out


def doorstep(node, door):
    """The spot that gives a door its height. Doors behind the City's wall keep the height of the ground before that wall."""
    return door.get("doorstep") or door_line(node, door)[0][-1]


MOVED = [
    ("HNSC", (52.13, -12.78), (50.99, -16.52), 105.2),
    ("TI", (-174.67, -123.99), (-169.4, -121.2), 240.4),
    # No photo shows this one. The building model has its east doors here.
    ("EEEL", (38.9, -338.07), (37.4, -333.25), 90),
    # Here it fills one strip of windows in the building model.
    ("SA", (107.29, -126.33), (106.46, -125.89), 152),
    # The library wall under the bridge.
    ("TFDL", (-33.3, 41.34), (-33.28, 41.34), 67),
    # Under their porches.
    ("GL", (-501.24, 262.92), (-499.3, 262.9), 180),
    ("OL", (-450.2, 304.91), (-453.1, 305.06), 150),
    # Mapped on a corner, where half the door would hang in the air.
    ("CD", (-541.84, 217.05), (-542.2, 217.45), 135),
    # A guess, before and after: no map, plan or picture shows this door. On the sharp corner of the building there is no room behind it, 2 m further along the same front there is.
    ("AU", (-370.63, 310.69), (-368.88, 311.665), 32),
    # The porch that the mapped path runs into. The building model has its doors in the porch's south side.
    ("CD", (-584.51, 224.44), (-587.5, 226.85), 180),
    # Under the covered south corner, where the map has the entrance.
    ("MTH", (313.77, 170.79), (311.62, 166.89), 241),
    # Guessed on a corner. The building models have their doors here.
    ("GR", (-787.85, -145.92), (-790.4, -145.9), 180),
    ("PP", (-983.33, 341.67), (-980.9, 341.7), 180),
    ("MF", (-976.85, 181.38), (-978.9, 181.3), 180),
]
"""Doors that stand elsewhere than on the map's wall: place, spot on the map, real spot, compass direction out."""

SHUT = {"STATION", "SW20", "SW68"}
"""The station is an open platform, and nobody but electricians goes into the two switch stations."""

NO_DOOR = [("MSC", (-132.48, -44.91)), ("MSC", (-131.76, -43.65))]
"""Entrances whose nearest wall is the wrong one: place and the wall's spot. These two lie under the overhang south-east of
the Student Centre, 19 and 9 m away. Their nearest wall is the one to MacEwan Hall, with a floor on one side only."""

INWARDS = [(168.54, -73.23), (267.88, -256.54), (243.18, -180.56), (-330.31, -269.96), (-208.48, -164.96), (-171.09, -218.51), (-177.25, -233.16),
           (-101.0, -239.45), (-33.21, -99.5), (-97.54, 158.01), (-93.57, 164.15), (-32.52, -119.1), (128.59, -137.26), (176.3, -171.87), (-980.9, 341.7)]
"""Doors that open into the building, because a step, a post, a lamp or a wall stands in the way of their leaves outside.
All others open outwards. web/src/interiors/sweep.test.ts tries every leaf."""

WIDEST = [(229.19, 96.39, 80), (109.04, 103.47, 80), (152.28, 52.34, 80), (243.18, -180.56, 80), (-330.31, -269.96, 80), (-33.31, -99.47, 80)]
"""Doors whose leaves turn less than 90 degrees: x, z, degrees. A wall runs out from the front or into the room beside them, and whoever
stands between it and a leaf at 90 degrees cannot get out."""

SET_BACK = [
    # Engineering, CCIT and ICT
    (-171.76, -217.22, 1.27, 0.72), (-331.17, -269.96, 0.86, 0), (-102.41, -239.95, 1.43, 0.45),
    # Social Sciences, Science Theatres, Taylor Institute, Science B, Earth Sciences
    # The first is the south-east door of Social Sciences. Source of its place: OpenStreetMap.
    (180.38, -118.2, 0.64, 0), (128.14, -136.27, 1.08, 0.14), (158.13, -101.58, 0.55, 0), (163.55, -151.95, 0.57, 0), (-130.81, -148.9, 0.23, 0),
    (-31.87, -118.89, 0.68, 0), (10.44, -135.83, 0.87, 0), (-16.97, -260.86, 1.45, 0),
    # MacEwan Hall and Student Centre
    (-32.91, -99.6, 0.42, 0), (-91.22, -52.3, 0.1, 0), (-172.79, 10.52, 0.1, 0), (-163.4, -67.35, 0.86, 0), (-188.57, 16.95, 0.82, 0),
    # The library, Hunter Student Commons, Kinesiology, Olympic Oval
    (-65.12, 54.78, 1.88, 0), (12.52, 15.52, 1.18, 0), (28.72, -35.15, 0.34, 0), (-12.35, -11.77, 0.35, 0), (-227.34, 64.72, 1.01, 0),
    (-401.35, 53.18, -0.37, -0.2), (-387.07, 77.4, -0.29, 0),
    # Craigie Hall
    (-17.48, 147.65, 0.43, 0), (25.76, 143.37, 0.44, 0), (15.74, 125.85, 0.4, 0), (-83, 145.29, 0.44, 0), (-56.65, 171.05, 0.55, 0),
    (-118.96, 91.39, 0.41, 0), (-8.84, 163.27, 0.24, 0),
    # Education, Professional Faculties, Murray Fraser Hall, Scurfield Hall
    (153.93, 131.7, 0.5, 0), (200.64, 25, 0.6, 0), (152.11, 52.16, 0.25, 0), (25.17, 86.03, 0.54, 0), (108.93, 103.37, -0.15, 0), (86.03, 118.4, 0.2, 0),
    (267.91, 77.7, 0.76, 0), (322.11, 85.46, 0.79, 0), (329.53, 81.23, 0.8, 0),
    # International House, childcare, Rundle Hall
    (-234.07, 192.63, 0.35, 0), (-382.05, 291.47, 2.62, 0), (-264.92, 323.17, -0.23, 0),
    # Science B and A, the other blocks of Engineering, Mathematics, the Health Centre
    (-9.91, -178.78, 0.4, 0), (-62.18, -146.38, 0.6, 0), (-9.67, -202.87, 0.4, 0), (106.46, -125.89, 0.3, 0), (48.07, -92.64, 0.1, 0),
    (-145.31, -304.89, -0.1, 0), (-243.5, -237.2, -0.2, 0), (91.92, -247.37, 0.1, 0), (-8.7, 26.46, 0.2, 0),
    # Art Building, Administration, Child Care, Dining Centre, Heating Plant, Physical Plant
    (-7.42, 282.15, 0.2, 0), (179.66, -3.23, 0.4, 0), (108.04, -36.25, 0.3, 0), (139.67, 19.47, 0.4, 0), (153.57, -58.34, 0.1, 0), (335.14, -43.85, 0.2, 0),
    (-1000.3, 376.58, 0.1, 0), (-1005.61, 379.2, 0.1, 0), (-318.13, 201.53, 0.1, 0), (-648.73, 341.09, 0.4, 0), (-980.9, 341.7, 0.1, 0),
    # Residences and Varsity Courts
    (-370.63, 310.69, -0.1, 0), (-488.07, 344.57, 0.1, 0), (-154.84, 148.83, 0.4, 0), (-93.57, 164.15, 0.3, 0), (-248.34, 319.28, -0.2, 0),
    (-822.83, -248.61, 0.1, 0), (-815.11, -268.425, 0.1, 0), (-823.209, -309.31, 0.1, 0), (-826.852, -296.99, 0.1, 0), (-837.72, -327.927, 0.1, 0),
]
"""Doors whose wall in the finished building model stands behind the City's wall line, or before it (below 0), as measured
there: spot on the City wall, metres behind it, and metres to the right as seen from outside."""

FORECOURTS = {(-200.23, -60.54): 4.7, (-209.96, -54.98): 4.7, (86.03, 118.4): -2.42, (109.12, 103.54): -2.4}
"""Doors on forecourts that streets levels, and how high those lie: before the Student Centre in the north-west, and the
courts of Murray Fraser Hall. The City's ground slopes there."""


def door_ground(node, door, ground):
    wall = door_line(node, door)[0][-2]
    return next((y for spot, y in FORECOURTS.items() if math.dist(spot, wall) < 1), None) or ground(*doorstep(node, door)) + 0.05


@functools.cache
def city_walls():
    """Each upright City face from above, and the height of its top."""
    buildings = json.loads((HERE / "city" / "buildings.json").read_text())
    return [(LineString(ends_of(f)), max(p[1] for p in f)) for b in buildings for f in b["faces"] if is_wall(f)]


@functools.cache
def overhangs():
    """Open ground under storeys that stick out, as the finished building models show it (data/find_porches.py)."""
    return unary_union([Polygon(ring).buffer(0) for ring in json.loads((HERE / "city" / "porches.json").read_text())])


def off_corner(door):
    """Moves a guessed door from the corner of its building onto the longer wall there, because half of it would hang in the air."""
    spot, a = tuple(door["wall"]), math.radians(door["facing"])
    walls = [(w.length, end, other) for w, _ in city_walls() if w.length > 3 and w.distance(Point(spot)) < 0.1
             for end, other in (w.coords[:], w.coords[::-1]) if math.dist(end, spot) < 1.3]
    if not walls:
        return door
    length, end, other = max(walls)
    ux, uz = (other[0] - end[0]) / length, (other[1] - end[1]) / length
    side = 1 if uz * math.sin(a) + ux * math.cos(a) > 0 else -1
    return {**door, "wall": list(along(end, other, min(2, length / 2))), "facing": math.degrees(math.atan2(uz * side, ux * side))}


def open_doors(graph, nodes, closed=False):
    """(place, door) for every door a visitor can use. Doors in the middle of a corridor are only marks on the map.
    With `closed` also those of NO_DOOR: the corridors behind them still lie at the height of the ground there."""
    indoors, outdoors = {}, set()
    for e in graph["edges"]:
        if "in" not in e:
            outdoors |= {e["a"], e["b"]}
        elif e["on"] != "elevator":
            line = [nodes[e["a"]][:2], *e.get("pts", []), nodes[e["b"]][:2]]
            indoors.setdefault(e["a"], []).append(line[1])
            indoors.setdefault(e["b"], []).append(line[-2])
    out = []
    for place, p in graph["places"].items():
        for d in p["entrances"] if place not in SHUT else []:
            if not closed and any(name == place and math.dist(d["wall"], spot) < 0.1 for name, spot in NO_DOOR):
                continue
            if d.get("private") or not (d["node"] in outdoors if d["node"] in indoors else d["kind"] in PUBLIC):
                continue
            known = [(real, facing) for name, spot, real, facing in MOVED if name == place and math.dist(d["wall"], spot) < 0.1]
            if known:
                d = {**d, "wall": list(known[0][0]), "facing": known[0][1]}
            elif d.get("guess"):
                d = off_corner(d)
            (x, z), (wx, wz), (_, way) = nodes[d["node"]][:2], d["wall"], door_line(nodes[d["node"]], d)
            if d["node"] in indoors and (x - wx) * way[0] + (z - wz) * way[1] > 1.5:
                ways = [((x - a) / math.dist((x, z), (a, b)), (z - b) / math.dist((x, z), (a, b))) for a, b in indoors[d["node"]]]
                ox, oz = sum(w[0] for w in ways), sum(w[1] for w in ways)
                if math.hypot(ox, oz) > 0.5 and (ox * way[0] + oz * way[1]) / math.hypot(ox, oz) < 0.7:
                    # The hall passes its recorded wall sideways: the door stands where the hall ends, on the wall next to that.
                    m = math.hypot(ox, oz)
                    end = LineString([(x - ox / m * 2, z - oz / m * 2), (x + ox / m * 2.5, z + oz / m * 2.5)])
                    hits = [end.interpolate(end.project(h.representative_point())) for h in (end.intersection(w) for w, _ in city_walls()) if not h.is_empty]
                    spot = min(hits, key=lambda h: math.dist((h.x, h.y), (x, z)), default=Point(x, z))
                    d = {**d, "wall": [spot.x, spot.y], "facing": math.degrees(math.atan2(ox, -oz))}
            (*_, step), (ax, az) = door_line(nodes[d["node"]], d)
            for px, pz, back, right in SET_BACK:
                if math.dist(d["wall"], (px, pz)) < 0.1:
                    d = {**d, "wall": [px - ax * back + az * right, pz - az * back - ax * right], "doorstep": step}
            out.append((place, d))
    return out


def path_doors(graph, nodes, edges, y, ground, land):
    """Where a mapped outdoor path runs through a corridor at street level, both walls get a door.
    Where one starts at a building's door and a link corridor passes in front, that corridor gets one."""
    out = []
    for f in graph["edges"]:
        for n, o in ((f["a"], f["b"]), (f["b"], f["a"])) if "in" not in f and not f.get("layer") else ():
            for e in edges if n in y else ():
                if n not in (e["a"], e["b"]) or e["kind"] == "lift" or f["m"] < 4:
                    continue
                a, b, c = nodes[n][:2], nodes[e["b"] if e["a"] == n else e["a"]][:2], nodes[o][:2]
                m, r = math.dist(a, b), math.dist(a, c)
                if m < 4 or land.contains(Point(along(a, b, m / 2))) or abs(y[n] - ground(*a)) > 0.6:
                    continue
                d, w = ((c[0] - a[0]) / r, (c[1] - a[1]) / r), ((b[1] - a[1]) / m, -(b[0] - a[0]) / m)
                lean = d[0] * w[0] + d[1] * w[1]
                if abs(lean) > 0.5:
                    side = math.copysign(1, lean)
                    s = WIDE / abs(lean)
                    out.append((e["place"], tuple(a), (a[0] + d[0] * s, a[1] + d[1] * s), (w[0] * side, w[1] * side), round(y[n], 2)))
    paths = [[nodes[e["a"]][:2], *e.get("pts", []), nodes[e["b"]][:2]] for e in graph["edges"] if "in" not in e and not e.get("layer")]
    paths = [(LineString([a, b]), a, b) for line in paths for a, b in zip(line, line[1:]) if math.dist(a, b) > 0.1]
    tree = STRtree([p[0] for p in paths])
    for e in edges:
        a, b = nodes[e["a"]][:2], nodes[e["b"]][:2]
        if e["kind"] in ("lift", "stairs") or math.dist(a, b) < 6:
            continue
        inside = LineString([along(a, b, 3), along(a, b, math.dist(a, b) - 3)])
        for i in tree.query(inside):
            line, p, q = paths[i]
            spot = inside.intersection(line)
            if spot.is_empty:
                continue
            m = math.dist(a, b)
            height = y[e["a"]] + (y[e["b"]] - y[e["a"]]) * (math.dist(a, (spot.x, spot.y)) > m / 2)
            if abs(height - ground(spot.x, spot.y)) > 0.6:
                continue
            n = ((b[1] - a[1]) / m, -(b[0] - a[0]) / m)
            d = ((q[0] - p[0]) / math.dist(p, q), (q[1] - p[1]) / math.dist(p, q))
            lean = d[0] * n[0] + d[1] * n[1]
            for side in (1, -1):
                s = side * WIDE / lean
                out.append((e["place"], (spot.x, spot.y), (spot.x + d[0] * s, spot.y + d[1] * s), (n[0] * side, n[1] * side), round(height, 2)))
    return out


def heights(graph, buildings, ground):
    """Nodes [x, z, level], straight edges and the floor height of each node."""
    nodes, edges = straighten(graph)
    for x, z in SKIP_LIFTS:
        stop = {n for e in edges if e["kind"] == "lift" and math.dist(nodes[e["a"]][:2], (x, z)) < 2 for n in (e["a"], e["b"])}
        edges = [e for e in edges if not {e["a"], e["b"]} & stop]
    roofs = flat_faces(buildings)
    prints = unary_union([footprint(b) for b in buildings])
    ids = {n for e in edges for n in (e["a"], e["b"])}
    outside = {n for e in graph["edges"] if "in" not in e for n in (e["a"], e["b"])}
    start = {n: ground(*nodes[n][:2]) + 0.05 for n in ids}
    fixed = {n: start[n] for n in ids & outside}
    for _, door in open_doors(graph, nodes, closed=True):
        if door["node"] in fixed:
            fixed[door["node"]] = door_ground(nodes[door["node"]], door, ground)
    # Bends were added in the same order as the edges, so a bridge finds its own nodes again.
    extra = len(graph["nodes"])
    for e in graph["edges"]:
        if "in" not in e:
            continue
        chain = [e["a"], *range(extra, extra + len(e.get("pts", []))), e["b"]]
        extra += len(chain) - 2
        line = [tuple(nodes[n][:2]) for n in chain]
        middle = LineString(line).interpolate(0.5, normalized=True)
        hung = next((b["over"] for b in buildings if "over" in b and footprint(b).contains(middle)), None)
        deck = (hung or deck_floor(roofs, line) or road_floor(graph, roofs, line, ground)) if e["on"] == "bridge" else None
        for n in chain if deck else []:
            # Where the ground comes up to the deck, the bridge has already landed.
            if deck - start[n] > 2.5:
                fixed[n] = deck
            elif n in fixed and nodes[n][2]:
                del fixed[n]
    gaps = []
    for e in edges:
        lawn = lowest(LineString([nodes[e["a"]][:2], nodes[e["b"]][:2]]).buffer(WIDE), prints, ground) if e["kind"] == "tunnel" and e["m"] > 0.1 else None
        gaps += [({e[k]: -1}, TUNNEL + SLAB - lawn) for k in "ab" if lawn is not None]
    for _ in range(8):
        y = solve_heights(nodes, edges, start, fixed, gaps)
        found = crossings(nodes, edges, y)
        if not found:
            break
        gaps += [(row, HIGH + SLAB + 0.1 if gap > 1.5 else 0) for row, gap, *_ in found]
    y = level_out(edges, y)
    # Lowered last, so that the corridors that lead there ramp down and every other floor stays where it is.
    for a, b, depth in SUNK:
        y |= {n: depth for n in y if abs(y[n] - depth) < 1 and LineString([a, b]).distance(Point(nodes[n][:2])) < 2 * WIDE}
    for x, z, height in RAMPS:
        y |= {n: height for n in y if abs(y[n] - height) < 1 and math.dist(nodes[n][:2], (x, z)) < 0.1}
    return nodes, edges, y


def lowest(area, prints, ground):
    """The lowest open ground on an area, or None where buildings cover it."""
    open_part = area.difference(prints.buffer(0.3))
    x0, z0, x1, z1 = open_part.bounds if open_part.area > 2 else (0, 0, -1, -1)
    spots = [(x / 2, z / 2) for x in range(math.floor(x0 * 2), math.ceil(x1 * 2) + 1) for z in range(math.floor(z0 * 2), math.ceil(z1 * 2) + 1)]
    return min((ground(*p) for p in spots if open_part.intersects(Point(p))), default=None)


def level_out(edges, y):
    """Makes floors level that differ by less than a hand's width, so nobody trips over leftovers of the solution."""
    group = {n: [n] for n in y}
    for e in sorted((e for e in edges if e["kind"] != "lift"), key=lambda e: abs(y[e["a"]] - y[e["b"]])):
        a, b = group[e["a"]], group[e["b"]]
        if a is b:
            continue
        heights = [y[n] for n in a + b]
        if max(heights) - min(heights) < 0.14:
            a += b
            for n in b:
                group[n] = a
    return {n: round(sum(y[m] for m in g) / len(g), 2) for n, g in group.items()}


# --- Floor pieces --------------------------------------------------------------------------------------------------

class Piece:
    """A floor area: flat at y0, or a slope from (ax, az, y0) to (bx, bz, y1)."""

    def __init__(self, place, kind, shape, y0, y1=None, line=None, core=None, h=HIGH):
        self.place, self.kind, self.shape, self.y0, self.y1, self.line, self.h = place, kind, shape, y0, y1, line, h
        self.core = core

    def y(self, x, z):
        if self.y1 is None:
            return self.y0
        (ax, az), (bx, bz) = self.line
        dx, dz = bx - ax, bz - az
        t = min(max(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz), 0), 1)
        return self.y0 + (self.y1 - self.y0) * t

    def clashes(self, other, area):
        """Whether two pieces want the same air over an area they share."""
        spots = [p for part in parts(area) for p in part.exterior.coords]
        return any(a < b + other.h + SLAB and b < a + self.h + SLAB for a, b in ((self.y(*p), other.y(*p)) for p in spots))


def parts(shape, least=0.0):
    return [g for g in getattr(shape, "geoms", [shape]) if g.geom_type == "Polygon" and g.area > least]


def along(a, b, s):
    m = math.dist(a, b)
    return (a[0] + (b[0] - a[0]) * s / m, a[1] + (b[1] - a[1]) * s / m)


def strip(points, half):
    return LineString(points).buffer(half, cap_style="flat", join_style="mitre", mitre_limit=2.5)


def lay_floors(graph, nodes, edges, y, inner, deep, through):
    """All floor pieces. Pieces never overlap where people could be in both."""
    near = {}
    for e in edges:
        if e["kind"] != "lift":
            for n in (e["a"], e["b"]):
                near.setdefault(n, []).append(e)
    doors = open_doors(graph, nodes)
    leads_out = {d["node"] for _, d in doors}

    def half(e):
        for place, line, wide in NARROW:
            if e["place"] == place and all(LineString(line).distance(Point(nodes[n][:2])) < 0.05 for n in (e["a"], e["b"])):
                return wide
        if e["kind"] == "stairs":
            return WIDE if e["m"] < 1.5 else STAIR
        dead = any(len(near[n]) == 1 and n not in leads_out for n in (e["a"], e["b"]))
        return 1.2 if dead and e["m"] < 6 else 1.5 if e["kind"] in ("bridge", "tunnel") else WIDE

    slopes, level = [], {}

    def flat(place, height, points, width):
        level.setdefault((place, round(height, 2)), []).append((strip(points, width), LineString(points)))

    reach = {}
    for k, e in enumerate(edges):
        if e["kind"] == "lift":
            continue
        a, b, w = nodes[e["a"]][:2], nodes[e["b"]][:2], half(e)
        rise = y[e["b"]] - y[e["a"]]
        # Corridors that end in a room go on a little, so that the mapped end is not inside the wall.
        for n, here, other in ((e["a"], a, b), (e["b"], b, a)):
            if len(near[n]) == 1 and n not in leads_out:
                flat(e["place"], y[n], [along(other, here, e["m"] - 0.3), along(other, here, e["m"] + 0.7)], max(w, 1.2))
        if abs(rise) < 0.03:
            flat(e["place"], y[e["a"]], [a, b], w)
            reach[k] = (e["m"], e["m"])
            continue
        stub = 0.05 if e["kind"] == "stairs" else min(WIDE + 0.1, e["m"] * 0.25)
        room = e["m"] - 2 * stub
        run = min(abs(rise) / 0.05, room) if abs(rise) / room <= RAMP else min(abs(rise) / CLIMB, room)
        if abs(rise) / run > STEEP:
            run = min(abs(rise) / STEEP, e["m"] - 0.1)
        s0 = (e["m"] - run) / 2
        # A door needs level floor to swing over, so steps keep away from it.
        if e["a"] in leads_out:
            s0 = max(s0, min(DOORWAY, e["m"] - run - stub))
        if e["b"] in leads_out:
            s0 = min(s0, max(e["m"] - run - DOORWAY, stub))
        s1 = s0 + run
        p0, p1 = along(a, b, s0), along(a, b, s1)
        steps = abs(rise) / run > RAMP * 1.05
        count = max(1, math.ceil(abs(rise) / 0.8))
        for i in range(count):
            q0, q1 = along(a, b, s0 + run * i / count), along(a, b, s0 + run * (i + 1) / count)
            slopes.append(Piece(e["place"], "stairs" if steps else "ramp", strip([q0, q1], w), y[e["a"]], y[e["b"]], (p0, p1), LineString([q0, q1])))
        flat(e["place"], y[e["a"]], [a, p0], w)
        flat(e["place"], y[e["b"]], [p1, b], w)
        reach[k] = (s0, e["m"] - s1)

    # Corners: every pair of corridors that meet gets a mitred joint as wide as the narrower one.
    number = {id(e): k for k, e in enumerate(edges)}
    for n, meeting in near.items():
        for i, e in enumerate(meeting):
            for f in meeting[:i]:
                ends = []
                for g in (e, f):
                    other = nodes[g["b"] if g["a"] == n else g["a"]][:2]
                    length = min(WIDE + 0.1, reach[number[id(g)]][0 if g["a"] == n else 1])
                    ends.append(along(nodes[n][:2], other, length) if length > 0.01 else None)
                if None not in ends:
                    flat(e["place"], y[n], [ends[0], nodes[n][:2], ends[1]], min(half(e), half(f)))

    beyond = []
    for place, d in doors:
        n = d["node"]
        if n not in y:
            continue
        points, out = door_line(nodes[n], d)
        flat(place, y[n], points, DOOR)
        if points[0] == tuple(nodes[n][:2]):
            # A corner where the corridor turns towards its door.
            for e in near[n]:
                flat(place, y[n], [along(points[0], nodes[e["b"] if e["a"] == n else e["a"]][:2], min(WIDE + 0.1, e["m"])), *points], DOOR)
        wall, porch = points[1:]
        past = lambda p: (p[0] - wall[0]) * out[0] + (p[1] - wall[1]) * out[1]
        # Level floor as wide as the door, or whoever walks in beside the middle meets the wall of a corridor that leads off aslant.
        # It ends where steps or a ramp begin.
        inwards = lambda m: (wall[0] - out[0] * m, wall[1] - out[1] * m)
        steps = [s.shape.intersection(strip([inwards(DOORWAY), inwards(0.3)], DOOR)) for s in slopes]
        doorway = [inwards(min([DOORWAY, *(-past(c) for s in steps for part in parts(s, 0.01) for c in part.exterior.coords)])), inwards(0.3)]
        floor = unary_union([shape for (_, height), items in level.items() if abs(height - y[n]) < 0.02 for shape, _ in items])
        if math.dist(*doorway) > 0.5 and inner.buffer(0.1).contains(LineString(doorway)) and strip(doorway, DOOR).difference(floor).area > 0.05:
            flat(place, y[n], doorway, DOOR)
        # Nothing but the doorstep reaches past the wall, unless a corridor goes on there.
        outwards = lambda m: (wall[0] + out[0] * m, wall[1] + out[1] * m)
        far = max(past(nodes[n]), 0) + 2.2
        front = strip([wall, outwards(far)], WIDE + 0.6)
        # A tunnel or a bridge that crosses the front on another floor does not count.
        lines = [(e, nodes[e["a"]][:2], nodes[e["b"]][:2]) for e in edges if e["kind"] != "lift" and min(y[e["a"]], y[e["b"]]) - 2 < y[n] < max(y[e["a"]], y[e["b"]]) + 2]
        goes_on = any(max(past(a), past(b)) > past(nodes[n]) + 0.3 if n in (e["a"], e["b"]) else front.intersects(LineString([a, b])) for e, a, b in lines)
        if not goes_on or any(math.dist(spot, wall) < 0.3 for spot in FRONTS):
            # The glass of the building model stands up to 6 cm behind the door's place, and no wall of ours may end before it.
            wide, back = front_of(wall)
            beyond.append((y[n], strip([inwards(back), outwards(0.6 if goes_on else far)], wide), strip([inwards(0.6), wall], DOOR)))
    # The way through a door is as wide as the door, and belongs to the floor of its own height.
    sills = [strip([wall, (wall[0] - out[0] * 0.6, wall[1] - out[1] * 0.6)], DOOR) for (_, wall, _), out in (door_line(nodes[d["node"]], d) for _, d in doors)]
    steps = unary_union([*sills, *(strip(door_line(nodes[d["node"]], d)[0], DOOR) for _, d in doors)])
    beyond = [(height, front.difference(steps), front.union(doorway)) for height, front, doorway in beyond]
    ways = [(place, height, [spot, wall, (wall[0] + out[0] * PORCH, wall[1] + out[1] * PORCH)]) for place, spot, wall, out, height in through]
    for place, height, points in ways:
        flat(place, height, points, DOOR)

    flats = []
    for (place, height), items in level.items():
        shape = set_precision(unary_union([s for s, _ in items]).buffer(0.01, join_style="mitre").buffer(-0.01, join_style="mitre"), 0.001)
        lines = unary_union([l for _, l in items])
        # Small blocks between corridors become part of an open hall.
        for part in parts(shape, 0.05):
            part = Polygon(part.exterior, [r for r in part.interiors if Polygon(r).area > 60])
            flats.append(Piece(place, "floor", part, height, core=lines.intersection(part.buffer(0.05))))
    pieces = slopes + sorted(flats, key=lambda p: -p.shape.area)

    # Rooms stay inside the walls of their building, except around the walking lines themselves.
    porches = [strip(points, DOOR) for points in [door_line(nodes[d["node"]], d)[0] for _, d in doors] + [w[2] for w in ways]]
    porches += sills
    tree = STRtree(porches)
    for p in pieces:
        x0, z0, x1, z1 = p.shape.bounds
        room = [clip_by_rect(deep.get(p.place, inner), x0 - 1, z0 - 1, x1 + 1, z1 + 1), p.core.buffer(CORE + 0.2, cap_style="square"), *(porches[i] for i in tree.query(p.shape))]
        fronts = [own if abs(height - p.y0) < 0.1 else other for height, own, other in beyond if p.y1 is None and abs(height - p.y0) < 0.6]
        fronts = [f for f in fronts if f.intersects(p.shape)]
        p.shape = p.shape.intersection(unary_union(room)).difference(unary_union(fronts))
        for front in fronts:
            # A corridor a little wider than the cut would leave a sliver with a wall beside the door.
            whole = unary_union(parts(p.shape))
            beside = unary_union(parts(intersection(whole, front.envelope.buffer(1, join_style="mitre"), grid_size=0.001)))
            thin = difference(beside, beside.buffer(-0.3).buffer(0.31, join_style="mitre"), grid_size=0.001)
            for sliver in [t for t in parts(thin, 0.01) if t.distance(front) < 0.01 and t.area < 0.6]:
                p.shape = whole = difference(whole, sliver.buffer(0.002, join_style="mitre"), grid_size=0.001)
                print(f"{p.place}: a sliver of {sliver.area:.2f} square metres beside the door at {sliver.centroid.x:.1f}, {sliver.centroid.y:.1f} taken away")
    return apart(pieces)


def end_at_walls(pieces, open_ground, ground):
    """Takes open ground out of the rooms that stand on it."""
    for p in pieces:
        beyond = p.shape.intersection(open_ground)
        if beyond.area > 2 and abs(max(p.y0, p.y1 or p.y0) - ground(beyond.centroid.x, beyond.centroid.y)) < 2.2:
            p.shape = max(parts(p.shape.difference(open_ground)), key=lambda g: g.area)
    return pieces


def end_at_faces(pieces, steps):
    """Takes away what would stand before the walls of FACES. Doorsteps, given with their heights, stay."""
    for p in pieces:
        for place, floor, a, b, back in FACES:
            if p.place != place or p.y1 is not None or abs(p.y0 - floor) > 0.1:
                continue
            m = math.dist(a, b)
            nx, nz = (b[1] - a[1]) / m, (a[0] - b[0]) / m
            before = strip([(q[0] + nx * (1.5 - back), q[1] + nz * (1.5 - back)) for q in (a, b)], 1.5)
            kept = unary_union([step for height, step in steps if abs(height - floor) < 0.1])
            p.shape = max(parts(p.shape.difference(before.difference(kept))), key=lambda g: g.area)
    return pieces


def apart(pieces):
    """Takes shared areas away from the later piece, but never the middle of anybody's walking line."""
    tree = STRtree([p.shape for p in pieces])
    first = [p.shape for p in pieces]
    for j, b in enumerate(pieces):
        for i in sorted(tree.query(first[j])):
            a = pieces[i]
            if i >= j:
                continue
            shared = a.shape.intersection(b.shape)
            if shared.area < 1e-4 or not a.clashes(b, shared):
                continue
            if a.core is not None and b.core is not None:
                keep = b.core.buffer(CORE, cap_style="flat").difference(a.core.buffer(CORE, cap_style="flat"))
                if not keep.is_valid:  # the first strip can come back as a hole outside the second
                    keep = keep.buffer(0)
                a.shape = a.shape.difference(keep.intersection(shared))
            b.shape = b.shape.difference(a.shape)
    out = []
    for p in pieces:
        for part in parts(set_precision(p.shape, 0.001), 0.01):
            out.append(Piece(p.place, p.kind, part, p.y0, p.y1, p.line, p.core, p.h))
    return out


HALLS = [
    # place, use, middle x and z, length, depth, degrees from east towards north, ceiling height
    ("MSC", "food", -157, -15, 32, 17, 28, 5.2),
    ("TFDL", "library", -43.5, 60.9, 34, 26, 23, 4.4),
    ("ICT", "atrium", -84, -259, 30, 13, 0, 7.5),
    ("ES", "museum", 4.5, -238.5, 18, 11, 0, 4.4),
    ("ST", "foyer", 129, -188, 32, 16, 0, 3.3),
    ("AD", "atrium", 133.5, -40.4, 30, 13, 28, 7),
    ("OO", "ice", -449, 95.4, 60, 150, 28, 13),
]
"""Open rooms beside the mapped corridors. Their size and place are made up; only that they exist is known."""
USES = {"MSC": "lounge", "MH": "lounge", "HNSC": "study", "TFDL": "library", "ICT": "atrium", "SA": "study"}


GAPS = {"food": 2.7, "library": 3.1, "study": 3.1, "lounge": 3.4, "museum": 3.6}
"""Metres between the middles of tables, chairs or cases in a hall."""


def furnish(hall, lines):
    """Where things can stand in a hall without being in anybody's way, and which way they are turned."""
    if hall.use == "ice":
        return {}
    ring = list(hall.shape.minimum_rotated_rectangle.exterior.coords)
    (ax, az), (bx, bz) = max(zip(ring, ring[1:]), key=lambda s: math.dist(*s))
    m = math.dist((ax, az), (bx, bz))
    ux, uz = (bx - ax) / m, (bz - az) / m
    ways = unary_union([LineString([a, b]) for a, b, low, high in lines if low < hall.y0 + 2 and high > hall.y0 - 1]).buffer(1.6)
    free = hall.shape.buffer(-1.5).difference(ways)
    gap = GAPS.get(hall.use, 5)
    middle = hall.shape.minimum_rotated_rectangle.centroid
    n = math.ceil(m / gap / 2) + 1
    spots = [(middle.x + (i * ux - k * uz) * gap, middle.y + (i * uz + k * ux) * gap) for i in range(-n, n + 1) for k in range(-n, n + 1)]
    return {"way": [ux, uz], "spots": [c for x, z in spots if free.contains(Point(x, z)) for c in (x, z)]}


def open_halls(pieces, inner, lifts):
    """Adds the rooms of HALLS and turns the wide parts of level floors into rooms with a higher ceiling."""
    halls = []
    holes = [o for o in json.loads((HERE / "osm" / "links_by_hand.json").read_text())["walls"] if "width" in o]
    for place, use, x, z, w, d, turn, h in HALLS:
        a = math.radians(turn)
        u, v = (math.cos(a) / 2, -math.sin(a) / 2), (math.sin(a) / 2, math.cos(a) / 2)
        shape = Polygon([(x + u[0] * w * s + v[0] * d * t, z + u[1] * w * s + v[1] * d * t) for s, t in ((-1, -1), (1, -1), (1, 1), (-1, 1))])
        shape = shape.intersection(inner)
        # Where a hall goes on through a hole in its own wall, it is no wider than the hole.
        for o in holes:
            if o["model"] == place and (o["x"] - x) * o["ax"] + (o["z"] - z) * o["az"] > 0 and shape.contains(Point(o["x"] + o["ax"], o["z"] + o["az"])):
                beyond = [(o["x"] + o["ax"] * s, o["z"] + o["az"] * s) for s in (-0.3, 6)]
                shape = shape.difference(strip(beyond, 6).difference(strip(beyond, o["width"] / 2 - 0.05)))
        floors = [p for p in pieces if p.y1 is None and p.shape.intersects(shape)]
        if not floors:
            raise ValueError(f"The {use} hall of {place} touches no corridor")
        level = min(p.y0 for p in floors if p.shape.intersection(shape).area > 8)
        halls.append(Piece(place, "hall", shape, level, h=h))
        halls[-1].use = use
    for p in list(pieces):
        wide = p.shape.buffer(-3.2, join_style="mitre").buffer(3.2, join_style="mitre", mitre_limit=2) if p.y1 is None and p.kind == "floor" else None
        for part in parts(wide, 90) if wide else []:
            # The model of HNSC closes its ground floor with a slab 3.34 m over this floor.
            halls.append(Piece(p.place, "hall", part.intersection(p.shape), p.y0, h=3.3 if p.place == "HNSC" else 4.2))
            halls[-1].use = USES.get(p.place, "lobby")
    # A lift in the middle of a wide room keeps its shaft: a block behind the doors.
    for s in lifts:
        shaft = strip([(s["x"] - s["ax"] * m, s["z"] - s["az"] * m) for m in (0.7, 2.7)], 1.15)
        for stop in s["stops"]:
            level = [p for p in pieces + halls if p.y1 is None and abs(p.y0 - stop) < 0.02 and p.shape.intersects(shaft)]
            free = unary_union([p.shape for p in level]).difference(unary_union([p.core.buffer(CORE, cap_style="flat") for p in level if p.core is not None]))
            if free.intersection(shaft).area > 0.99 * shaft.area:
                for p in level:
                    p.shape = p.shape.difference(shaft)
    out = list(pieces)
    for hall in halls:
        for p in out:
            shared = p.shape.intersection(hall.shape)
            if shared.area < 1e-4 or not hall.clashes(p, shared):
                continue
            under = p.y1 is None and p.y0 > hall.y0 + HIGH + SLAB
            if under:
                hall.h = min(hall.h, p.y0 - hall.y0 - SLAB)
            elif p.y1 is None and abs(p.y0 - hall.y0) < 0.02 and p.kind != "hall":
                # Hairline scraps along the hall's edge become part of the hall.
                left = p.shape.difference(hall.shape)
                p.shape = left.buffer(-0.05, join_style="mitre").buffer(0.05, join_style="mitre").intersection(left)
                hall.shape = unary_union([hall.shape, left.difference(p.shape)]).buffer(0.002, join_style="mitre").buffer(-0.002, join_style="mitre")
            else:
                hall.shape = hall.shape.difference(p.shape.buffer(0.15, join_style="mitre") if p.kind != "hall" else p.shape)
        hall.shape = max(parts(hall.shape), key=lambda g: g.area)
        out.append(hall)
    done = []
    for p in out:
        for part in parts(set_precision(p.shape, 0.001), 0.01):
            done.append(Piece(p.place, p.kind, part, p.y0, p.y1, p.line, p.core, p.h))
            done[-1].use = getattr(p, "use", None)
    # Hairline scraps join the floor beside them.
    for scrap in [p for p in done if p.shape.buffer(-0.05).is_empty]:
        done.remove(scrap)
        beside = max(done, key=lambda p: p.shape.intersection(scrap.shape.buffer(0.01)).area if p.y1 == scrap.y1 is None and abs(p.y0 - scrap.y0) < 0.02 else 0)
        beside.shape = set_precision(max(parts(unary_union([beside.shape, scrap.shape.buffer(0.002, join_style="mitre")])), key=lambda g: g.area), 0.001)
    # A hole the size of a hand between two shapes would stand in the way as a splinter of wall.
    for p in done:
        kept = [ring for ring in p.shape.interiors if Polygon(ring).area > 0.1]
        if len(kept) < len(p.shape.interiors):
            p.shape = set_precision(Polygon(p.shape.exterior, kept), 0.001)
    return done


def a_few_steps(p):
    return p.kind == "stairs" and abs(p.y1 - p.y0) < 0.6


def without_trenches(pieces):
    """Where the floor beyond one end of a few steps is the one they came from, those steps lead nowhere and would lie in it as a trench."""
    for flight in filter(a_few_steps, pieces):
        for (a, b), came in ((flight.line, flight.y0), (flight.line[::-1], flight.y1)):
            m = math.dist(a, b)
            ux, uz = (b[0] - a[0]) / m, (b[1] - a[1]) / m
            across = LineString([(b[0] + 0.06 * ux - 9 * uz, b[1] + 0.06 * uz + 9 * ux), (b[0] + 0.06 * ux + 9 * uz, b[1] + 0.06 * uz - 9 * ux)])
            beyond = across.intersection(flight.shape.buffer(0.1, join_style="mitre"))
            for floor in [p for p in pieces if p.y1 is None and abs(p.y0 - came) < 0.02 and p.shape.intersection(beyond).length > 0.1]:
                same = floor.shape.intersection(beyond)
                back = unary_union([unary_union([g, translate(g, -(m + 0.3) * ux, -(m + 0.3) * uz)]).convex_hull for g in getattr(same, "geoms", [same])])
                kept = max(parts(flight.shape.difference(back)), key=lambda g: g.area)
                trench = flight.shape.difference(kept).buffer(0.002, join_style="mitre")
                flight.shape = set_precision(kept, 0.001)
                floor.shape = set_precision(max(parts(unary_union([floor.shape, trench])), key=lambda g: g.area), 0.001)
    return pieces


def signs(graph, nodes, edges, y, pieces):
    """Direction signs: at every place where corridors meet, what lies that way. [arrow, place] per line.
    The back is for people who walk away from there."""
    near = {}
    for k, e in enumerate(edges):
        cost = e["m"] + (40 if e["kind"] == "lift" else 0)
        near.setdefault(e["a"], []).append((e["b"], cost, e["kind"]))
        near.setdefault(e["b"], []).append((e["a"], cost, e["kind"]))
    home = {}
    for e in edges:
        for n in (e["a"], e["b"]):
            home.setdefault(n, set()).add(e["place"])
    far = {}
    for place in {p for s in home.values() for p in s if p}:
        best = {n: 0 for n, s in home.items() if place in s}
        queue = [(0, n) for n in best]
        while queue:
            m, n = heapq.heappop(queue)
            if m > best[n]:
                continue
            for o, cost, _ in near[n]:
                if m + cost < min(best.get(o, math.inf), 420):
                    best[o] = m + cost
                    heapq.heappush(queue, (m + cost, o))
        far[place] = best
    out, taken = [], []
    for n in sorted(near, key=lambda n: (-len(near[n]), n)):
        spot = (*nodes[n][:2], y[n])
        ways = [w for w in near[n] if w[2] != "lift"]
        if len(ways) < 3 or any(math.dist(spot, t) < 16 for t in taken):
            continue
        ahead = []
        for o, cost, kind in ways:
            found = sorted((best[o] + cost, p) for p, best in far.items() if n in best and o in best and p not in home[n] and best[o] + cost < best[n] + 0.01)
            ahead.append([p for _, p in found[:2]])
        if not any(ahead):
            continue
        taken.append(spot)
        for i, (o, cost, kind) in enumerate(ways):
            m = math.dist(nodes[n][:2], nodes[o][:2])
            if m < 5 or kind == "stairs":
                continue
            ox, oz = (nodes[o][0] - nodes[n][0]) / m, (nodes[o][1] - nodes[n][1]) / m
            lines = []
            for j, (q, _, k) in enumerate(ways):
                if j == i:
                    continue
                r = math.dist(nodes[n][:2], nodes[q][:2])
                dx, dz = (nodes[q][0] - nodes[n][0]) / r, (nodes[q][1] - nodes[n][1]) / r
                turn = math.degrees(math.atan2(-ox * dz + oz * dx, -ox * dx - oz * dz))
                arrow = "up" if abs(turn) < 40 else "right" if turn > 0 else "left"
                lines += [[arrow, p] for p in ahead[j]]
            if lines:
                s = min(2.6, m / 2)
                back = ahead[i] or [p for p in home[o] if p]
                out.append({"x": spot[0] + ox * s, "y": y[n], "z": spot[1] + oz * s, "ax": ox, "az": oz, "lines": sorted(lines, key=lambda l: ("left", "up", "right").index(l[0]))[:4], "back": [["up", p] for p in sorted(back)[:2]]})
    return out


def hang_lamps(pieces, lines):
    """Ceiling lamps down the middle of level corridors, as x, z and the way they are turned, for each piece."""
    tree = STRtree([p.shape for p in pieces])
    out, taken = {}, []
    for a, b, low, high in sorted(lines, key=lambda l: -math.dist(l[0], l[1])):
        m = math.dist(a, b)
        count = max(1, round(m / 3.66))
        for k in range(count):
            x, z = along(a, b, m * (k + 0.5) / count)
            for i in tree.query(Point(x, z)):
                p = pieces[i]
                if p.kind not in ("floor", "lobby") or not low - 0.05 <= p.y0 <= high + 0.05 or not p.shape.buffer(-0.35).contains(Point(x, z)):
                    continue
                if all(math.dist((x, z), t[:2]) > 2.6 or abs(t[2] - p.y0) > 1 for t in taken):
                    taken.append((x, z, p.y0))
                    out.setdefault(int(i), []).extend([x, z, (b[0] - a[0]) / m, (b[1] - a[1]) / m])
    for i, p in enumerate(pieces):
        if p.kind == "lobby" and i not in out:
            c = p.shape.centroid
            out[i] = [c.x, c.y, 1, 0]
    return out


def along_run(flight, a, b):
    """Whether an edge runs up beside the steps, not across them."""
    (ax, az), (bx, bz) = flight.line
    return abs((bx - ax) * (b[0] - a[0]) + (bz - az) * (b[1] - a[1])) > 0.9 * math.dist(*flight.line) * math.dist(a, b)


def raise_walls(pieces, land, doors):
    """[piece, x1, z1, x2, z2, kind]: 0 wall inside a building, 1 wall to the outside, 2 a step between two floors,
    4 the wall above a lower ceiling next door. Only the floor reaches out of a public door."""
    tree = STRtree([p.shape for p in pieces])
    ends = [LineString([(d["x"] + d["ax"] * PORCH + d["az"] * s, d["z"] + d["az"] * PORCH - d["ax"] * s) for s in (-2, 2)]).buffer(0.02) for d in doors]
    porches = [strip([(d["x"], d["z"]), (d["x"] + d["ax"] * PORCH, d["z"] + d["az"] * PORCH)], DOOR + 0.05) for d in doors]
    open_air = STRtree(porches)
    few = [p for p in pieces if a_few_steps(p)]
    walls = []
    for i, p in enumerate(pieces):
        rest = p.shape.boundary
        for d in open_air.query(p.shape):
            if abs(p.y(doors[d]["x"], doors[d]["z"]) - doors[d]["y"]) < 0.1:
                rest = rest.difference(ends[d]).difference(porches[d])
        for j in sorted(tree.query(p.shape.buffer(0.02))):
            q = pieces[j]
            if j == i:
                continue
            joining = [f for f in few if f.shape.distance(p.shape) < 0.03 and f.shape.distance(q.shape) < 0.03 and {round(f.y0, 2), round(f.y1, 2)} == {round(p.y0, 2), round(q.y0, 2)}] if p.y1 is None and q.y1 is None and abs(p.y0 - q.y0) > 0.03 else []
            shared = rest.intersection(q.shape.buffer(0.012, join_style="mitre"))
            for line in lines_of(shared):
                for a, b in zip(line.coords, line.coords[1:]):
                    if faces_in(p, a, b):
                        a, b = b, a
                    # Beside a few steps stands a wall, however little the floor next to them lies higher or lower. Longer flights are open there for their first steps.
                    side = any(f.shape.distance(LineString([a, b])) < 0.6 for f in joining) or any(f in few and o.y1 is None and along_run(f, a, b) for f, o in ((p, q), (q, p)))
                    count = max(1, math.ceil(math.dist(a, b) / 0.3)) if p.y1 is not None or q.y1 is not None else 1
                    for k in range(count):
                        u = [a[0] + (b[0] - a[0]) * k / count, a[1] + (b[1] - a[1]) * k / count]
                        v = [a[0] + (b[0] - a[0]) * (k + 1) / count, a[1] + (b[1] - a[1]) * (k + 1) / count]
                        low, high = q.y(*u) - p.y(*u), q.y(*v) - p.y(*v)
                        if max(abs(low), abs(high)) > (0.03 if side else SAME + 0.1):
                            continue
                        rest = rest.difference(LineString([u, v]).buffer(0.006, cap_style="flat"))
                        if max(low, high) > 0.01:
                            walls.append([i, *u, *v, 2])
                        if p.h - q.h - min(low, high) > 0.01:
                            walls.append([i, *u, *v, 4])
        for line in lines_of(rest):
            for a, b in zip(line.coords, line.coords[1:]):
                m = math.dist(a, b)
                if m < 0.015:
                    continue
                x, z = (a[0] + b[0]) / 2, (a[1] + b[1]) / 2
                if faces_in(p, a, b):
                    a, b = b, a
                nx, nz = (b[1] - a[1]) / m, -(b[0] - a[0]) / m
                # In front of a wall that stands on open ground is that ground.
                outside = not land.contains(Point(x + nx * 1.2, z + nz * 1.2)) or overhangs().contains(Point(x + nx * 0.5, z + nz * 0.5)) and p.shape.distance(overhangs()) < 0.35
                walls.append([i, *a, *b, int(outside)])
    return close_corners(walls, pieces, doors)


def close_corners(walls, pieces, doors):
    """Lets walls that end within 3 cm of each other meet in one point, or daylight shows through the joint."""
    vertices = [MultiPoint([c for r in (p.shape.exterior, *p.shape.interiors) for c in r.coords]) for p in pieces]
    corners = {}

    def corner(i, x, z):
        y, column, row = pieces[i].y(x, z), math.floor(x), math.floor(z)
        around = [c for a in (-1, 0, 1) for b in (-1, 0, 1) for c in corners.get((column + a, row + b), [])]
        near = [c for c in around if math.dist(c[:2], (x, z)) < 0.03 and abs(c[2] - y) < 0.5]
        if near:
            return min(near, key=lambda c: math.dist(c[:2], (x, z)))[:2]
        own = nearest_points(vertices[i], Point(x, z))[0]
        if math.dist((own.x, own.y), (x, z)) < 0.02:
            x, z = own.x, own.y
        corners.setdefault((column, row), []).append((x, z, y))
        return x, z

    met = [[w[0], *corner(w[0], *w[1:3]), *corner(w[0], *w[3:5]), w[5]] for w in walls]
    met = [w for w in met if math.dist(w[1:3], w[3:5]) > 0.001]
    # Where two floors touch at a slant, a stretch of wall can be missing between two ends. Only at public doors a wall ends for good.
    for here, there in ((3, 1), (1, 3)):
        upright = [w for w in met if w[5] < 2]
        lines, spots = (STRtree([LineString([w[1:3], w[3:5]]) if whole else Point(w[there:there + 2]) for w in upright]) for whole in (True, False))
        level = lambda k, x, z: abs(pieces[upright[k][0]].y(x, z) - pieces[w[0]].y(x, z)) < 1.5
        for n, w in enumerate(upright):
            end = tuple(w[here:here + 2])
            joined = any(k != n and level(k, *end) for k in lines.query(Point(end).buffer(0.002), predicate="intersects"))
            if joined or any(math.dist((d["x"], d["z"]), end) < 2 for d in doors):
                continue
            near = [upright[k][there:there + 2] for k in spots.query(Point(end).buffer(1.5), predicate="intersects") if k != n and level(k, *end)]
            if near:
                other = min(near, key=lambda q: math.dist(q, end))
                met.append([w[0], *(end + tuple(other) if here == 3 else tuple(other) + end), w[5]])
    return met


def faces_in(p, a, b):
    """Whether the left side of the line from a to b, seen on the map, lies inside the piece."""
    m = math.dist(a, b) or 1
    x, z = (a[0] + b[0]) / 2 + (b[1] - a[1]) / m * 0.02, (a[1] + b[1]) / 2 - (b[0] - a[0]) / m * 0.02
    return p.shape.contains(Point(x, z))


def lines_of(shape):
    if shape.is_empty:
        return []
    if shape.geom_type == "LineString":
        return [shape]
    lines = [g for g in getattr(shape, "geoms", []) if g.geom_type in ("LineString", "LinearRing")]
    merged = linemerge(lines) if len(lines) > 1 else lines[0] if lines else None
    return [] if merged is None else [g.simplify(0.004) for g in getattr(merged, "geoms", [merged])]


# --- Doors, lifts and holes in the City walls ----------------------------------------------------------------------

def lobbies(graph, nodes, y, ground, inner):
    """A small entrance hall behind every public door that no mapped corridor reaches."""
    halls, floor = [], {}
    for place, d in open_doors(graph, nodes):
        if d["node"] in y:
            continue
        (_, wall, porch), out = door_line(nodes[d["node"]], d)
        height = round(ground(*(d.get("doorstep") or porch)) + 0.05, 2)
        tops = [top for w, top in city_walls() if w.distance(Point(wall)) < 0.3]
        if tops and max(tops) < height + 2.2:
            continue
        back = (wall[0] - out[0] * 6, wall[1] - out[1] * 6)
        neck = strip([(wall[0] - out[0] * 2, wall[1] - out[1] * 2), porch], DOOR)
        within = inner.buffer(INNER - DEEP_LOBBIES.get(place, INNER), join_style="mitre")
        shape = unary_union([neck, strip([back, (wall[0] - out[0] * 1.5, wall[1] - out[1] * 1.5)], 3).intersection(within)])
        shape = max(parts(shape), key=lambda g: g.area)
        halls.append(Piece(place, "lobby", shape, height, core=LineString([back, porch]).intersection(shape), h=LOW_LOBBIES.get(place, HIGH)))
        floor[d["node"]] = height
    return halls, floor


def list_doors(graph, nodes, floor, ground):
    doors = []
    for place, d in open_doors(graph, nodes):
        if d["node"] not in floor:
            continue
        (_, wall, _), out = door_line(nodes[d["node"]], d)
        # A bridge end is no door to the street below it.
        if abs(floor[d["node"]] - door_ground(nodes[d["node"]], d, ground)) > 0.5:
            continue
        doors.append({"place": place, "kind": d["kind"], "x": wall[0], "y": floor[d["node"]], "z": wall[1], "ax": out[0], "az": out[1],
                      **({"inwards": True} if any(math.dist(wall, spot) < 0.6 for spot in INWARDS) else {}),
                      **next(({"widest": degrees} for x, z, degrees in WIDEST if math.dist(wall, (x, z)) < 0.6), {}),
                      **({"back": front_of(wall)[1]} if front_of(wall)[1] > 0.1 else {})})
    return doors


def list_lifts(nodes, edges, y):
    """Lift shafts: where, which way the doors look, and the floors they stop at."""
    shafts = []
    for e in edges:
        if e["kind"] != "lift":
            continue
        shaft = next((s for s in shafts if s["nodes"] & {e["a"], e["b"]}), None)
        if not shaft:
            shafts.append(shaft := {"place": e["place"], "nodes": set()})
        shaft["nodes"] |= {e["a"], e["b"]}
    out = []
    for s in shafts:
        x, z, _ = nodes[next(iter(s["nodes"]))]
        ways = [(nodes[o][0] - x, nodes[o][1] - z) for e in edges if e["kind"] != "lift" for n, o in ((e["a"], e["b"]), (e["b"], e["a"])) if n in s["nodes"]]
        dx, dz = max(ways, key=lambda w: math.hypot(*w)) if ways else (0, 1)
        m = math.hypot(dx, dz)
        out.append({"place": s["place"], "x": x, "z": z, "ax": dx / m, "az": dz / m, "stops": sorted({y[n] for n in s["nodes"]})})
    return out


def list_passages(buildings, pieces):
    """Where a corridor goes through a City wall that is not a public door: joints between buildings, bridge ends."""
    walls = [(b["id"], LineString([lo, hi]), min(p[1] for p in f), max(p[1] for p in f))
             for b in buildings for f in b["faces"] if is_wall(f)
             for lo, hi in [ends_of(f)]]
    bottom = {b["id"]: min(p[1] for f in b["faces"] for p in f) for b in buildings}
    tree = STRtree([w[1] for w in walls])
    out = []
    for p in pieces:
        for i in sorted(tree.query(p.shape)) if p.kind != "lobby" else []:
            name, line, low, high = walls[i]
            shared = line.intersection(p.shape)
            if p.core is None or not p.core.intersects(line.buffer(0.05)) or shared.length < 0.8:
                continue
            for part in (piece for whole in lines_of(shared) for piece in gaps(whole, p.core)):
                spot = part.interpolate(0.5, normalized=True)
                height = p.y(spot.x, spot.y)
                if part.length < 0.8 or low > height + 2.5 or high < height + 0.4:
                    continue
                (ax, az), (bx, bz) = part.coords[0], part.coords[-1]
                m = math.hypot(bx - ax, bz - az)
                spare = {"x": spot.x, "y": height, "z": spot.y, "ax": (bz - az) / m, "az": -(bx - ax) / m, "width": part.length + 0.1}
                if not any(math.dist((o["x"], o["y"], o["z"]), (spot.x, height, spot.y)) < 0.4 or same_way(o, spare) for o in out):
                    room = min(q.h for q in pieces if q.shape.distance(spot) < 1 and abs(q.y(spot.x, spot.y) - height) < 0.5)
                    # The kit leaves out holes that start more than 1.5 m under a building. Nothing stands down there anyway.
                    # It keeps the lowest 3 cm of what it cuts, so the hole starts a little under the floor.
                    foot = max(height - 0.04, bottom[name] - 1.4)
                    out.append({"place": p.place, **spare, "y": foot, "height": (room if room < HIGH else HIGH) + 0.1 + height - foot})
    return out


def list_hidden(pieces):
    """Walls inside the building models that stand across a corridor (`walls` in links_by_hand.json, found by
    web/src/interiors/models.test.ts). The hole is as wide and as high as the corridor,
    unless the row says otherwise."""
    out = []
    for w in json.loads((HERE / "osm" / "links_by_hand.json").read_text())["walls"]:
        spot = Point(w["x"], w["z"])
        level = [p for p in pieces if p.shape.distance(spot) < 1 and abs(p.y(spot.x, spot.y) - w["y"]) < 0.5]
        across = LineString([(spot.x + w["az"] * s, spot.y - w["ax"] * s) for s in (-20, 20)])
        chord = min(lines_of(across.intersection(unary_union([p.shape.buffer(0.02) for p in level]))), key=lambda g: g.distance(spot))
        middle = spot if "width" in w else chord.interpolate(0.5, normalized=True)
        # along a ramp the hole starts at the lower end and reaches the ceiling of the upper one
        ends = [(spot.x + w["az"] * s, spot.y - w["ax"] * s) for s in (-w["width"] / 2, w["width"] / 2)] if "width" in w else [(spot.x, spot.y)]
        y = min(p.y(*e) for p in level for e in ends) - 0.04
        rise = max(p.y(*e) for p in level for e in ends) - 0.04 - y
        hole = {"place": level[0].place, "x": middle.x, "y": y, "z": middle.y, "ax": w["ax"], "az": w["az"],
                "width": w.get("width", chord.length), "height": w.get("height", max(p.h for p in level) + 0.1) + rise, "depth": w["depth"]}
        # The kit keeps level faces more than 2.1 m over the foot of a hole. `up` lifts the foot, so that one of them goes too.
        hole["y"] += w.get("up", 0)
        hole["height"] -= w.get("up", 0)
        if not any(same_way(o, hole) for o in out):
            out.append(hole)
    return out


def same_way(a, b):
    """Two buildings' walls back to back, or one wall in two pieces: a single hole is enough."""
    apart = math.dist((a["x"], a["y"], a["z"]), (b["x"], b["y"], b["z"]))
    return apart < 0.9 and abs(a["ax"] * b["ax"] + a["az"] * b["az"]) > 0.97 and a["width"] > b["width"] - 0.2


def gaps(part, core):
    """The stretches of a wall that a corridor needs open: never wider than the corridor, also where it runs along the wall."""
    if part.length <= 2 * WIDE:
        return [part]
    spots = []
    for g in getattr(core.intersection(part), "geoms", [core.intersection(part)]):
        if g.geom_type == "Point":
            at = min(max(part.project(g), WIDE), part.length - WIDE)
            if not spots or min(abs(at - s) for s in spots) > WIDE:
                spots.append(at)
    return [substring(part, at - WIDE, at + WIDE) for at in spots]


def ends_of(face):
    points = [(x, z) for x, _, z in face]
    return max(((a, b) for a in points for b in points), key=lambda s: math.dist(*s))


def tidy(value):
    if isinstance(value, float):
        return round(value, 3)
    if isinstance(value, dict):
        return {k: tidy(v) for k, v in value.items()}
    return [tidy(v) for v in value] if isinstance(value, (list, tuple)) else value


def frame_spots(part, a, b, ways):
    """Where a bridge can stand on the ground: about every 9 m along its long side a-b, a column on either side of it, clear
    of roads and paths. A path may run between the two columns."""
    m = math.dist(a, b)
    ux, uz = (b[0] - a[0]) / m, (b[1] - a[1]) / m
    free = {}
    for s in range(2, int(m) - 1):
        x, z = a[0] + ux * s, a[1] + uz * s
        across = part.intersection(LineString([(x - uz * 6, z + ux * 6), (x + uz * 6, z - ux * 6)]))
        half, middle = across.length / 2 + 0.3, across.centroid
        feet = [Point(middle.x - uz * o, middle.y + ux * o) for o in (-half, half)]
        if all(way.distance(foot) > room for way, room in ways for foot in feet):
            free[s] = [middle.x, middle.y, ux, uz, half]
    count, chosen = int(m / 9), []
    for k in range(1, count + 1):
        apart = [t for t in free if all(abs(t - c) > 6 for c in chosen)]
        if apart:
            chosen.append(min(apart, key=lambda t: abs(t - m * k / (count + 1))))
    return [c for s in sorted(chosen) for c in free[s]]


def uncovered(graph, pieces, land, inner, ground):
    """Passages above the ground that no City building covers, so nobody else draws their outside. Tunnels have none.
    Each has the outline of its outer walls and the edges of it that end inside a building."""
    spot = lambda n: (graph["nodes"][n]["x"], graph["nodes"][n]["z"])
    ways = [(LineString([spot(e["a"]), *e.get("pts", []), spot(e["b"])]), 4.8 if e["on"] == "road" else 1.3) for e in graph["edges"] if "in" not in e]
    levels = {}
    for p in pieces:
        if p.y1 is None and not land.covers(p.shape):
            levels.setdefault((round(p.y0, 2), p.h), []).append(p.shape)
    out = []
    for (y, h), shapes in levels.items():
        floor = unary_union(shapes).buffer(0.5, join_style="mitre").buffer(-0.5, join_style="mitre")
        body = floor.buffer(SKIN, join_style="mitre").difference(inner)
        for part in getattr(body, "geoms", [body]):
            middle = part.representative_point()
            if part.difference(land).area < 12 or y < ground(middle.x, middle.y) - 1:
                continue
            ring = orient(part.simplify(0.25)).exterior.coords[:-1]
            ends = [k for k, (a, b) in enumerate(zip(ring, ring[1:] + ring[:1])) if land.covers(Point((a[0] + b[0]) / 2, (a[1] + b[1]) / 2))]
            free = [(a, b) for k, (a, b) in enumerate(zip(ring, ring[1:] + ring[:1])) if k not in ends]
            out.append({"y": y, "h": h, "ring": [c for q in ring for c in q], "ends": ends, "frames": frame_spots(part, *max(free, key=lambda s: math.dist(*s)), ways)})
    return out


def list_connectors(pieces):
    """Outsides for corridors that cross an open slot between two buildings (`connectors` in links_by_hand.json)."""
    out = []
    for c in json.loads((HERE / "osm" / "links_by_hand.json").read_text())["connectors"]:
        one, other = c["between"]
        slot = Polygon([*one, *reversed(other)])
        spot = slot.centroid
        level = [p for p in pieces if p.shape.intersects(slot) and abs(p.y(spot.x, spot.y) - c["y"]) < 0.6]
        rooms = unary_union([p.shape for p in level])
        body = max(parts(rooms.buffer(SKIN, join_style="mitre").intersection(slot)), key=lambda g: g.area)
        ring = orient(body.simplify(0.02)).exterior.coords[:-1]
        middles = [Point((a[0] + b[0]) / 2, (a[1] + b[1]) / 2) for a, b in zip(ring, ring[1:] + ring[:1])]
        beyond = [Point(m.x + (b[1] - a[1]) / math.dist(a, b), m.y - (b[0] - a[0]) / math.dist(a, b)) for m, a, b in zip(middles, ring, ring[1:] + ring[:1])]
        # Open towards the two buildings, and where the corridor goes on beside the slot.
        ends = [k for k, m in enumerate(middles) if min(LineString(w).distance(m) for w in (one, other)) < 0.02 or rooms.contains(beyond[k])]
        out.append({"y": max(p.y(spot.x, spot.y) for p in level), "h": min(HIGH, *(p.h for p in level)), "ring": [v for q in ring for v in q], "ends": ends, "frames": [],
                    "wall": int(c["wall"][1:], 16)})
    return out


def build(graph, buildings, ground):
    nodes, edges, y = heights(graph, buildings, ground)
    land = unary_union([footprint(b) for b in buildings]).buffer(0.3, join_style="mitre").buffer(-0.3, join_style="mitre")
    inner = land.buffer(-INNER, join_style="mitre")
    halls, extra = lobbies(graph, nodes, y, ground, inner)
    through = path_doors(graph, nodes, edges, y, ground, land)
    deep = {place: land.buffer(-d, join_style="mitre") for place, d in DEEP.items()}
    pieces = lay_floors(graph, nodes, edges, y, inner, deep, through) + halls
    # Below a hanging bridge nothing but the doorsteps of its buildings reaches out.
    steps = unary_union([strip(door_line(nodes[d["node"]], d)[0], DOOR) for _, d in open_doors(graph, nodes)])
    for area, deck in [(footprint(b).buffer(0.25, join_style="mitre").difference(steps), b["over"]) for b in buildings if "over" in b]:
        for p in pieces:
            if max(p.y0, p.y1 or p.y0) < deck - 2 and p.shape.intersects(area):
                p.shape = max(parts(p.shape.difference(area)), key=lambda g: g.area)
    # Rooms on the ground end at the real wall, which may stand behind the City's outline.
    porches = overhangs()
    fronts = [strip([wall, (wall[0] + 2 * out[0], wall[1] + 2 * out[1])], DOOR + 1) for (_, wall, _), out in (door_line(nodes[d["node"]], d) for _, d in open_doors(graph, nodes))]
    open_ground = unary_union([porches.buffer(0.3, join_style="mitre"), *(f for f in fronts if f.intersects(porches))]).difference(steps)
    own = [({**y, **extra}[d["node"]], strip(door_line(nodes[d["node"]], d)[0], DOOR)) for _, d in open_doors(graph, nodes) if d["node"] in {**y, **extra}]
    pieces = apart(end_at_faces(end_at_walls(pieces, open_ground, ground), own))
    for p in pieces:
        lawn = lowest(p.shape, land, ground) if p.kind in ("floor", "ramp") and any(e["kind"] == "tunnel" and p.shape.intersects(LineString([nodes[e["a"]][:2], nodes[e["b"]][:2]])) for e in edges) else None
        upper = p.y0 if p.y1 is None else max(p.y0, p.y1)
        if lawn is not None and lawn > upper + 1:
            p.h = round(min(p.h, lawn - upper - SLAB), 2)
    # The ceiling of a bridge stays under its roof, where that leaves a room to walk in.
    roofs = flat_faces(buildings)
    for p in pieces:
        if any(e["kind"] == "bridge" and p.shape.intersects(LineString([nodes[e["a"]][:2], nodes[e["b"]][:2]])) for e in edges):
            room = headroom(p, roofs)
            if room and 2.4 + SLAB <= room < p.h:
                p.h = round(20 * (room - SLAB)) / 20
    for place, spot, floor, high in LOW_ROOFS:
        for p in pieces:
            if p.place == place and abs(p.y0 - floor) < 0.1 and p.shape.distance(Point(spot)) < 0.1:
                p.h = min(p.h, high)
    for a, b, _ in SUNK:
        below = strip([a, b], 2 * WIDE)
        roof = min(ground(*along(a, b, m / 2)) for m in range(int(2 * math.dist(a, b)) + 1)) - SLAB
        for p in [p for p in pieces if p.y1 is None and p.y0 < roof - 2 and p.shape.intersects(below)]:
            pieces.append(Piece(p.place, p.kind, p.shape.intersection(below), p.y0, core=p.core, h=round(roof - p.y0, 2)))
            p.shape = p.shape.difference(below)
    doors = list_doors(graph, nodes, {**y, **extra}, ground)
    doors += [{"place": place, "kind": "yes", "x": x, "y": height, "z": z, "ax": ax, "az": az} for place, _, (x, z), (ax, az), height in through]
    # A small entrance hall that something higher up cut away has no use, and neither has its door.
    doors = [d for d in doors if any(p.y1 is None and abs(p.y0 - d["y"]) < 0.1 and p.shape.buffer(0.05).covers(LineString([(d["x"], d["z"]), (d["x"] - d["ax"], d["z"] - d["az"])])) for p in pieces)]
    pieces = [p for p in pieces if p.kind != "lobby" or any(p.shape.distance(Point(d["x"], d["z"])) < 0.1 for d in doors)]
    # A wall next to a public door is that door's hole, not a second one.
    passages = [o for o in list_passages(buildings, pieces) if all(math.dist((o["x"], o["z"]), (d["x"], d["z"])) > 2.6 or abs(o["y"] - d["y"]) > 2 for d in doors)]
    pieces = without_trenches(end_at_faces(end_at_walls(open_halls(pieces, inner, list_lifts(nodes, edges, y)), open_ground, ground), own))
    for p in pieces:
        if p.use:  # Leaves out slivers of a few centimetres, whose walls would face the wrong way.
            p.shape = max(parts(p.shape.buffer(-0.02, join_style="mitre").buffer(0.02, join_style="mitre").intersection(p.shape)), key=lambda g: g.area)
    lines = [(nodes[e["a"]][:2], nodes[e["b"]][:2], min(y[e["a"]], y[e["b"]]), max(y[e["a"]], y[e["b"]])) for e in edges if e["kind"] != "lift"]
    lamps = hang_lamps(pieces, lines)
    plan = {
        "pieces": [
            {"place": p.place, "kind": p.kind, "h": p.h, "rings": [[c for x, z in r.coords[:-1] for c in (x, z)] for r in (p.shape.exterior, *p.shape.interiors)],
             **({"use": p.use, **furnish(p, lines)} if p.use else {}),
             **({"lamps": lamps[i]} if i in lamps else {}),
             **({"y": p.y0} if p.y1 is None else {"slope": [*p.line[0], p.y0, *p.line[1], p.y1]})}
            for i, p in enumerate(pieces)],
        "walls": raise_walls(pieces, land, doors),
        "doors": doors,
        "outsides": uncovered(graph, pieces, land, inner, ground) + list_connectors(pieces),
        "lifts": list_lifts(nodes, edges, y),
        "signs": signs(graph, nodes, edges, y, pieces),
        "nodes": [[n, h] for n, h in y.items() if n < len(graph["nodes"])],
    }
    holes = [{"kind": "door", **{k: d[k] for k in ("place", "x", "y", "z", "ax", "az", "inwards") if k in d}, "width": 2 * DOOR - 0.1, "height": 2.5, "depth": 2.0} for d in doors]
    holes += [{"kind": "passage", **o, "depth": 2.0} for o in passages]
    holes += [{"kind": "passage", **o} for o in list_hidden(pieces)]
    openings = [{"id": i, **o} for i, o in enumerate(holes)]
    return tidy(plan), tidy(openings), (nodes, edges, y, pieces, land)


def main():
    graph = json.loads((HERE / "osm" / "paths.json").read_text())
    buildings = json.loads((HERE / "city" / "buildings.json").read_text())
    plan, openings, _ = build(graph, buildings, Terrain())
    rows = ",\n".join(f'"{k}": [\n' + ",\n".join(json.dumps(v, separators=(",", ":")) for v in plan[k]) + "\n]" for k in plan)
    (HERE / "osm" / "indoor.json").write_text("{\n" + rows + "\n}\n")
    (HERE / "osm" / "openings.json").write_text("[\n" + ",\n".join(json.dumps(o, separators=(",", ":")) for o in openings) + "\n]\n")
    print(f"{len(plan['pieces'])} floors, {len(plan['walls'])} walls, {len(plan['doors'])} doors, {len(plan['lifts'])} lifts, {len(openings)} openings")


if __name__ == "__main__":
    main()
