"""Ground outlines and everything people sit on, lean on and walk round -> three files, in world metres.

data/osm/ground.json     lawns, prairie, beds, paver courts, plain walks and ponds, newer than the City's surfaces
data/osm/dressing.json   things with a position in OpenStreetMap
data/city/dressing.json  things placed from a study of photographs, or by rule where nothing is known

OpenStreetMap data is under the ODbL, see data/osm/LICENSE.md.
"""
import json
import math
import random
import re
from pathlib import Path

import requests
import shapely
from shapely import STRtree, make_valid
from shapely.affinity import rotate
from shapely.geometry import LineString, MultiPoint, Point, Polygon, box
from shapely.ops import nearest_points, unary_union

import dressing_places as studied
from fetch_paths import SHIFT_X, SHIFT_Z, URL
from geo import ask_first, campus_lonlat_bounds, lonlat_to_world

HERE = Path(__file__).parent
RAW = HERE / "raw" / "dressing.json"
QUERY = """[out:json][timeout:50][bbox:{1},{0},{3},{2}];
(way[highway~"^(footway|path|pedestrian|steps|cycleway)$"];relation[highway=pedestrian];relation[landuse];
nwr[natural~"^(water|wetland|scrub)$"];nwr[landuse~"^(grass|meadow)$"];nwr[leisure~"^(garden|outdoor_seating)$"];
nwr[man_made~"^(bridge|ventilation_shaft|flagpole)$"];nwr[tourism~"^(artwork|information)$"];nwr[historic=memorial];nwr[barrier];
nwr[amenity~"^(bench|waste_basket|bicycle_parking|bicycle_repair_station|smoking_area|post_box)$"];
nwr[leisure=picnic_table];nwr[emergency=phone];);out body geom;"""

# Paved areas drawn after the City's survey: Swann Mall with the court by the student commons, Taylor Quad, the walk south of EEEL.
# The number is half the width below which a strip is a plain concrete walk instead of pavers.
PAVED = {18157471: 1.6, 18112239: 2.3, 18376160: 1.6}
# All bands of dark pavers run the same way, square to the long side of the library (aerial photo of 2011, photos of 2021 to 2025).
BANDS = {"along": 150.2, "band": 0.85, "gap": 0.9}
# Built after the City's survey: the study patio by the Dining Centre.
PATIOS = {1327647048}
# Lawns left to grow long.
PRAIRIE = {666661612, 666439763, 1323366083, 1323366084, 1323366085, 1323366086, 1323366087, 1323366088}


def elements():
    """OpenStreetMap elements around campus with their shapes. Cached in data/raw (not in git)."""
    if not RAW.exists():
        ask_first(URL)
        reply = requests.post(URL, data={"data": QUERY.format(*campus_lonlat_bounds())}, headers={"User-Agent": "campus-map/1.0"}, timeout=55)
        reply.raise_for_status()
        RAW.parent.mkdir(exist_ok=True)
        RAW.write_text(reply.text)
    return json.loads(RAW.read_text())["elements"]


def world(points):
    out = []
    for p in points:
        x, _, z = lonlat_to_world(p["lon"], p["lat"])
        out.append((round(x + SHIFT_X, 2), round(z + SHIFT_Z, 2)))
    return out


def area(points):
    return make_valid(Polygon(points)) if len(points) > 3 else Polygon()


def polygons(shape):
    return [p for p in getattr(shape, "geoms", [shape]) if isinstance(p, Polygon) and p.area > 0.5]


def rings(shape):
    """Every polygon as [outline, hole, ...], each a closed list of [x, z]."""
    return [[[[round(x, 2), round(z, 2)] for x, z in r.coords] for r in (p.exterior, *p.interiors)] for p in polygons(shape)]


def ground(parts):
    ways = {e["id"]: e for e in parts if e["type"] == "way"}
    shape = lambda key, *values: [(e["id"], area(world(e["geometry"]))) for e in ways.values()
                                  if e.get("tags", {}).get(key) in values and e["geometry"][0] == e["geometry"][-1] and e["tags"].get("indoor") != "yes"]
    beds, ponds, reeds = shape("leisure", "garden"), shape("natural", "water"), shape("natural", "wetland")
    beds += [(0, Point(x, z).buffer(r, 8)) for x, z, r in studied.ISLANDS]
    beds += [(0, area(r)) for c in studied.COURTS for r in c["beds"]]
    works = [rotate(box(x - w / 2, z - n / 2, x + w / 2, z + n / 2), h, (x, z)) for x, z, h, w, n in studied.IN_BEDS]
    planted = unary_union([s for _, s in beds]).difference(unary_union(works))
    lawns, pavers, walks = [], [], []
    for e in parts:
        if e["type"] != "relation" or e["id"] not in PAVED:
            continue
        lines = {role: [area(world(m["geometry"])) for m in e["members"] if m["role"] == role and "geometry" in m] for role in ("outer", "inner")}
        holes = unary_union(lines["inner"])
        paved = unary_union(lines["outer"]).difference(holes).difference(unary_union([Point(x, z).buffer(r, 8) for x, z, r in studied.ISLANDS]))
        half = PAVED[e["id"]]
        wide = paved.buffer(-half).buffer(half * 1.02, join_style="mitre").intersection(paved)
        pavers += [{"rings": r, **BANDS} for r in rings(wide)]
        walks += rings(paved.difference(wide.buffer(0.02)))
        water = unary_union([s for _, s in ponds])
        lawns += [p for p in polygons(holes.difference(planted).difference(water)) if p.area > 2]
    for c in studied.COURTS:
        green = [area(r) for r in c["lawns"]]
        walks += rings(area(c["paved"]).difference(unary_union(green)))
        lawns += green
    # The map itself says that this outline is rough; the photographs show a wide round one.
    pavers += [{"rings": r, **BANDS} for i in PATIOS for r in rings(area(world(ways[i]["geometry"])).buffer(1.4, 6))]
    prairie = unary_union([area(world(ways[i]["geometry"])) for i in PRAIRIE])
    mown = unary_union([p for p in lawns if p.intersection(prairie).area < p.area / 2])
    return {
        "source": "OpenStreetMap contributors, ODbL 1.0",
        "prairie": rings(prairie), "lawns": rings(mown), "beds": rings(planted), "reeds": rings(unary_union([s for _, s in reeds])),
        "ponds": rings(unary_union([s for _, s in ponds])), "pavers": pavers, "walks": walks,
    }


# ---------------------------------------------------------------- things

# The part people really walk around in; things placed by rule stay inside it.
CORE = box(-560, -420, 420, 420)
TALL = ("elm", "poplar", "aspen", "birch", "crabapple", "spruce", "bluespruce", "pine")
# Where the edge of an open leaf stands: metres out of the wall and to the side.
LEAF = 1.23, 1.17
# How wide and deep things are drawn in web/src/dressing/things.ts, in metres.
FRONT = {"bin": (0.6, 0.6), "grit": (0.95, 0.68), "planter": (1.1, 1.1), "tub": (1.1, 1.1), "ash": (0.36, 0.3), "shovel": (0.4, 0.2)}
SEATS = ("bench", "bench_back", "bench_concrete", "block_bench", "platform", "deck_bench")


def read(name):
    return json.loads((HERE / name).read_text())


def compass(dx, dz):
    return math.degrees(math.atan2(dx, -dz)) % 360


def merged(outlines):
    return unary_union([make_valid(Polygon(list(zip(r[0][::2], r[0][1::2])), [list(zip(h[::2], h[1::2])) for h in r[1:]])) for r in outlines])


class Site:
    """What is where already, and whether something more fits."""

    def __init__(self):
        city, mapped, paths = read("city/streets.json"), read("osm/streets.json"), read("osm/paths.json")
        ground = read("osm/ground.json")
        self.road, self.clear, self.built = merged(mapped["low"]).buffer(0.25), merged(mapped["clear"]), merged(city["built"])
        self.water = unary_union([make_valid(Polygon(r[0])) for r in ground["ponds"]])
        self.beds = unary_union([make_valid(Polygon(r[0], r[1:])) for r in ground["beds"]])
        for shape in (self.road, self.clear, self.built, self.water):
            shapely.prepare(shape)
        nodes = paths["nodes"]
        self.lines, self.walks = [], []
        for e in paths["edges"]:
            a, b = nodes[e["a"]], nodes[e["b"]]
            line = LineString([(a["x"], a["z"]), *e.get("pts", []), (b["x"], b["z"])])
            if e["kind"] == "indoor" or line.length < 0.2:
                continue
            self.lines.append(line)
            if e["kind"] == "outdoor" and e["on"] in ("path", "sidewalk", "plaza") and self.clear.contains(line.interpolate(0.5, normalized=True)):
                self.walks.append(line)
        self.tree = STRtree(self.lines)
        # Edges of walks in short pieces, so that only close ones are looked at.
        rims = [r for p in polygons(self.clear) for r in (p.exterior, *p.interiors)]
        self.edges = STRtree([LineString(r.coords[i:i + 8]) for r in rims for i in range(0, len(r.coords) - 1, 7)])
        self.entrances = {k: v["entrances"] for k, v in paths["places"].items() if v["entrances"]}
        trees = read("city/trees.json")
        tall = [k in TALL for k in trees["kinds"]]
        self.plants = STRtree([Point(x, z).buffer(trunk / 2 if tall[kind] else spread / 2, 2) for x, z, kind, _, spread, trunk in trees["rows"]])
        # Round places that are taken: x, z, radius.
        self.busy = [(h[0], h[1], 0.5) for h in city["hydrants"]] + [(l[0], l[1], 0.3) for l in (*city["lamps"], *mapped["lamps"])]
        self.busy += [(s[0], s[1], 0.2) for s in city["signs"]]
        self.busy += [(t["x"], t["z"], 1.6 if t["k"] == "shelter" else 1.1 if t["k"] == "utility" else 0.9) for t in mapped["things"] if t["k"] not in MINE]
        for s in mapped["steps"]:
            line = LineString(list(zip(s["p"][::2], s["p"][1::2])))
            self.busy += [(*line.interpolate(d * 0.8).coords[0], s["w"] / 2 + 0.4) for d in range(-1, int(line.length / 0.8) + 2)]
        # Nobody puts a bin in front of a door.
        for e in (e for rows in self.entrances.values() for e in rows):
            a = math.radians(e["facing"])
            self.busy += [(e["wall"][0] + math.sin(a) * d, e["wall"][1] - math.cos(a) * d, 1.0) for d in (0.6, 1.8, 3)]
        self.busy += studied.STUDIED
        self.leaves = MultiPoint([(d["x"] + d["ax"] * LEAF[0] - d["az"] * side, d["z"] + d["az"] * LEAF[0] + d["ax"] * side)
                                  for d in read("osm/openings.json") if d["kind"] == "door" and not d.get("inwards") for side in (-LEAF[1], LEAF[1])])
        self.out = []

    def free(self, x, z, r, way=0.85, walls=0.05):
        p = Point(x, z)
        if any(math.hypot(x - bx, z - bz) <= r + away for bx, bz, away in self.busy):
            return False
        if shapely.dwithin(self.road, p, r) or shapely.dwithin(self.water, p, r) or shapely.dwithin(self.built, p, r + walls):
            return False
        return not (len(self.tree.query(p, predicate="dwithin", distance=r + way)) or len(self.plants.query(p, predicate="dwithin", distance=r + 0.5)))

    def round_leaf(self, kind, x, z, r, heading, colour=None):
        """Whether people get round the edge of an open leaf beside this thing: a body is 0.56 m wide."""
        wide, deep = (0.56 * (4 if colour == "black" else 3), 0.6) if kind == "bins" else FRONT.get(kind, (2 * r, 2 * r))
        shape = rotate(box(x - wide / 2, z - deep / 2, x + wide / 2, z + deep / 2), heading, origin=(x, z))
        return shape.distance(self.leaves) >= 0.65

    def facing(self, x, z):
        p = Point(x, z)
        near = self.tree.query_nearest(p)
        q = nearest_points(p, self.lines[near[0]])[1]
        return compass(q.x - x, q.y - z)

    def put(self, kind, x, z, r, heading=None, tries=2.6, way=0.85, **extra):
        """The nearest free spot within `tries` metres, or None."""
        for step in range(int(tries / 0.4) + 1):
            for a in range(12 if step else 1):
                px, pz = x + step * 0.4 * math.cos(a * math.pi / 6), z + step * 0.4 * math.sin(a * math.pi / 6)
                if self.free(px, pz, r, way):
                    turned = self.facing(px, pz) if heading is None else heading
                    if not self.round_leaf(kind, px, pz, r, turned, extra.get("c")):
                        continue
                    self.busy.append((px, pz, r))
                    return self.add(kind, px, pz, turned, **extra)
        return None

    def add(self, kind, x, z, heading, **extra):
        thing = {"k": kind, "x": round(x, 2), "z": round(z, 2), "h": round(heading) % 360, **extra}
        self.out.append(thing)
        return thing

    def near(self, kinds, x, z, d):
        return sum(1 for t in self.out if t["k"] in kinds and math.dist((t["x"], t["z"]), (x, z)) < d)

    def reach(self, x, z, dx, dz, far=9):
        """Metres from a point on a walk to its edge."""
        ray = LineString([(x, z), (x + dx * far, z + dz * far)])
        hits = [ray.intersection(self.edges.geometries[i]) for i in self.edges.query(ray, predicate="intersects")]
        return min((Point(x, z).distance(h) for h in hits), default=far)


# Kinds this file places; streets.json holds the rest.
MINE = {"bench", "bench_back", "bench_concrete", "picnic", "bin", "bins", "rack", "planter", "notice", "flagpole", "bollard", "grit", "phone", "postbox", "hoarding", "cone", "barricade"}


def mapped_things(site, parts):
    """Everything with a position in OpenStreetMap."""
    for t in read("osm/street.json"):
        tags, (x, z), kind = t["tags"], t["points"][0], t["kind"]
        if tags.get("indoor") == "yes" or site.built.contains(Point(x, z)) and kind != "amenity=bicycle_parking":
            continue
        heading = float(tags["direction"]) if tags.get("direction", "").isdigit() else None
        if len(t["points"]) > 2:
            x, z = Polygon(t["points"]).centroid.coords[0]
        known = next(((made, more) for at, made, more in studied.KNOWN_AS if math.dist(at, (x, z)) < 0.6), None)
        if known and known[0] == "stone":
            more = dict(known[1])
            x, z = more.pop("at", (x, z))
            site.busy.append((x, z, 0.45))
            site.add("stone", x, z, dice(round(x), round(z)).randrange(360), **more)
        elif known:
            site.put(known[0], x, z, 0.95, heading, **known[1])
        elif kind == "amenity=bench":
            made = "bench_concrete" if tags.get("material") == "concrete" else "bench_back" if tags.get("backrest") == "yes" else "bench"
            site.put(made, x, z, 0.95, heading, c=dice(round(x), round(z)).choice(("warm", "grey")))
        elif kind == "amenity=waste_basket":
            mixed = "recycling" in tags.get("waste", "")
            site.put("bins" if mixed else "bin", x, z, 0.95 if mixed else 0.45, heading, **({"c": "blue"} if mixed else {}))
        elif kind == "amenity=bicycle_parking":
            number = int(tags["capacity"]) if tags.get("capacity", "").isdigit() else 10
            site.put("rack", x, z, 1.7, heading, tries=5, n=min(max(number // 2, 3), 9), c="black")
        elif kind == "leisure=picnic_table":
            site.put("picnic", x, z, 1.2, heading)
        elif kind == "barrier=bollard":
            # Bollards stand in the way on purpose, so only buildings block them.
            if not site.built.intersects(Point(x, z).buffer(0.3)):
                site.busy.append((x, z, 0.15))
                site.add("bollard", x, z, 0, c="yellow" if tags.get("material") == "concrete" else tags.get("colour", "slim"))
        elif kind == "man_made=flagpole":
            site.put("flagpole", x, z, 0.3, 90, c="canada" if tags.get("flag:colour", "red") == "red" else "alberta")
        elif kind == "amenity=post_box":
            site.put("postbox", x, z, 0.4, heading)
        elif kind == "emergency=phone":
            site.put("phone", x, z, 0.3, heading)
    # Round vents of the tunnels between buildings.
    for e in parts:
        if e.get("tags", {}).get("man_made") == "ventilation_shaft" and e["type"] == "way":
            shape = area(world(e["geometry"]))
            if shape.area < 1 or shape.area / shape.minimum_rotated_rectangle.area > 0.9:
                continue  # square ones belong to a building
            x, z = shape.centroid.coords[0]
            site.busy.append((x, z, math.sqrt(shape.area / math.pi)))
            site.add("vent", x, z, 0, n=round(2 * math.sqrt(shape.area / math.pi), 1), **({"c": "plates"} if shape.contains(Point(studied.RED_PLATES)) else {}))


def dice(*place):
    """Chance that depends on the place alone, so that a new walk or door somewhere moves nothing elsewhere."""
    return random.Random(repr(place))


def fit_racks(site):
    """Racks were placed by their middle. Slides one along itself, or takes hoops away, until all of it leaves walks and walls free."""
    for t in site.out:
        if t["k"] != "rack":
            continue
        a, gap = math.radians(t["h"]), 0.62 if t.get("c") == "coil" else 0.8
        tries = ((n, side * step * 0.4) for n in range(t["n"], 2, -1) for step in range(5) for side in ((1, -1) if step else (1,)))
        for n, slide in tries:
            x, z = t["x"] + slide * math.cos(a), t["z"] + slide * math.sin(a)
            half = (n - 1) * gap / 2 + 0.05
            whole = LineString([(x + o * math.cos(a), z + o * math.sin(a)) for o in (-half, half)]).buffer(0.4, cap_style="flat")
            if not len(site.tree.query(whole, predicate="dwithin", distance=0.45)) and not site.built.intersects(whole):
                if (n, slide) != (t["n"], 0):
                    print(f"rack at {t['x']}, {t['z']}: {t['n']} to {n} hoops, moved {slide:.1f} m")
                t.update(x=round(x, 2), z=round(z, 2), n=n)
                break


def at_doors(site):
    """Entrances: recycling, planters, a rack, a grit box, a shovel, an ash can."""
    for building, entrances in site.entrances.items():
        for n, e in enumerate(entrances[:4]):
            (x, z), a = e["wall"], math.radians(e["facing"])
            ox, oz = math.sin(a), -math.cos(a)  # out of the door
            sx, sz = -oz, ox  # to the side
            if not CORE.buffer(120).contains(Point(x, z)) or e["kind"] in ("emergency", "service", "staircase", "garage") or e.get("private"):
                continue
            luck = dice(building, n)
            side = luck.choice((1, -1))
            spot = lambda out, along: (x + ox * out + sx * along, z + oz * out + sz * along)
            colour = luck.choice(("black", "blue"))
            if n == 0:
                site.put("bins", *spot(1.1, side * 2.9), 1.2 if colour == "black" else 0.95, e["facing"], tries=2.8, c=colour)
            else:
                site.put("bin", *spot(1.1, side * 2.4), 0.4, e["facing"], tries=2)
            if building == "SB" or luck.random() < 0.45:
                for k in (1, -1):
                    # Science B has square cast tubs in the photographs.
                    site.put("tub" if building == "SB" else "planter", *spot(2, k * 3.6), 0.6, e["facing"], tries=1.2)
            if not site.near(("rack",), x, z, 34):
                site.put("rack", *spot(3.2, -side * 5.5), 1.7, e["facing"], tries=5, n=luck.randint(3, 6), c="black")
            if luck.random() < 0.5 and site.put("grit", *spot(0.9, -side * 2.6), 0.55, e["facing"], tries=1.6, s="winter"):
                site.put("shovel", *spot(0.35, -side * 3.6), 0.15, e["facing"], tries=0.8, s="winter")
            if luck.random() < 0.3:
                site.put("ash", *spot(4.5, side * 3.4), 0.15, e["facing"], tries=1.2)


def along_walks(site):
    """Benches and bins along the main walks, a low light where a walk is dark, and a few notice boards."""
    middle = lambda way: tuple(round(v) for v in way.interpolate(0.5, normalized=True).coords[0])
    for way in sorted(site.walks, key=lambda way: (middle(way), way.length)):
        if way.length < 12 or not CORE.contains(way):
            continue
        luck = dice(*middle(way))
        if way.coords[0] > way.coords[-1]:
            way = way.reverse()
        s = luck.uniform(4, 14)
        while s < way.length - 3:
            a, b = way.interpolate(s - 0.5), way.interpolate(s + 0.5)
            dx, dz = b.x - a.x, b.y - a.y
            side = luck.choice((1, -1))
            x, z = way.interpolate(s).coords[0]
            half = site.reach(x, z, -dz * side, dx * side)
            px, pz = x - dz * side * (half + 0.7), z + dx * side * (half + 0.7)
            if half < 8.5 and not site.near(SEATS, px, pz, 42):
                heading = compass(dz * side, -dx * side)
                if site.put(luck.choice(("bench", "bench_back", "bench_back")), px, pz, 0.95, heading, tries=0.8, c=luck.choice(("warm", "warm", "grey"))):
                    if not site.near(("bin", "bins"), px, pz, 30):
                        site.put("bin", px + dx * 1.7, pz + dz * 1.7, 0.4, heading, tries=0.8)
            s += 26
    for x, z in ((-20, 20), (-190, 60), (90, -90), (-95, -120), (-60, 180)):
        site.put("notice", x, z, 0.75, None, tries=16)


def frange(a, b, step):
    return [a + step * (i + 0.5) for i in range(max(int((b - a) / step), 1))]


def warm_half(site, parts):
    """What is only out between the winters: tables where the map has seats outside, and the red garden chairs."""
    for e in parts:
        luck = dice(e["id"])
        tags = e.get("tags", {})
        if tags.get("leisure") != "outdoor_seating" or tags.get("outdoor_seating") == "roof" or e["id"] in PATIOS:
            continue
        shape = Point(world([e])[0]).buffer(2.5) if e["type"] == "node" else area(world(e["geometry"])).buffer(-0.6)
        left, top, right, low = shape.bounds
        room = 5
        for x, z in ((x, z) for x in frange(left, right, 0.5) for z in frange(top, low, 0.5) if shape.contains(Point(x, z))):
            if room and site.put("cafe", x, z, 1.05, luck.uniform(0, 359), tries=0, way=0.45, n=luck.choice((2, 3, 3, 4)), s="warm"):
                room -= 1
    for x, z, count in studied.RED_CHAIRS:
        luck = dice(x, z)
        size = {2: 1.15, 3: 1.65, 4: 1.8}[count]
        ring = ((x + r * 0.5 * math.cos(a * math.pi / 8), z + r * 0.5 * math.sin(a * math.pi / 8)) for r in range(26) for a in range(16))
        at = next((p for p in ring if site.free(*p, size, 0.9) and not site.clear.intersects(Point(p).buffer(0.8))), None)
        if not at:
            print(f"no room for red chairs at {x}, {z}")
            continue
        site.busy.append((*at, size))
        walk = math.radians(site.facing(*at))
        out, side = (math.sin(walk), -math.cos(walk)), (math.cos(walk), math.sin(walk))
        # Two or three side by side, turned a little to each other; four face each other in pairs.
        if count < 4:
            spots = [(o, 0, -o * 14) for o in ((-0.55, 0.55) if count == 2 else (-1.1, 0, 1.1))]
        else:
            spots = [(o, d, turn) for d, turn in ((-0.95, 0), (0.95, 180)) for o in (-0.52, 0.52)]
        for o, d, turn in spots:
            o, d = o + luck.uniform(-0.06, 0.06), d + luck.uniform(-0.08, 0.08)
            site.add("red_chair", at[0] + side[0] * o + out[0] * d, at[1] + side[1] * o + out[1] * d, math.degrees(walk) + turn + luck.uniform(-9, 9), s="warm")
        if luck.random() < 0.4:
            o = size - 0.15
            site.add("bag", at[0] + side[0] * o - out[0] * 0.2, at[1] + side[1] * o - out[1] * 0.2, luck.uniform(0, 359), s="warm")


def digging(site):
    """One made-up utility dig on a lawn beside a walk: fence panels around it, cones and a barrier outside."""
    lawns = sorted(((x, z) for x in range(-330, 230, 6) for z in range(-270, 230, 6)), key=lambda p: math.dist(p, (-60, -60)))
    dig = next((p for p in lawns if site.free(*p, 7.5, 0.4) and not site.clear.intersects(Point(p).buffer(6.5))
                and len(site.tree.query(Point(p), predicate="dwithin", distance=14))), None)
    if not dig:
        return
    site.busy.append((*dig, 7.5))
    for dx, dz, h, count in ((0, -4.5, 0, 4), (0, 4.5, 180, 4), (-6, 0, 270, 3), (6, 0, 90, 3)):
        for i in range(count):
            o = (i - (count - 1) / 2) * 3
            site.add("hoarding", dig[0] + (o if dx == 0 else dx), dig[1] + (o if dz == 0 else dz), h)
    for dx, dz in ((-7, -2), (-7, 1), (-6.6, 3.8), (7, 0)):
        site.add("cone", dig[0] + dx, dig[1] + dz, 0)
    site.add("barricade", dig[0], dig[1] + 5.6, 180)


def raised(tags):
    """Whether the map puts something above the ground."""
    return any(float(n) > 0 for key in ("layer", "level") for n in re.findall(r"-?[\d.]+", tags.get(key, "")))


def fences():
    """Fences and rails that are lines on the map. Those on a deck or a storey belong to what carries them: the map has no height for them."""
    out = []
    for t in read("osm/street.json"):
        if t["kind"] == "barrier=fence" and len(t["points"]) > 1 and t["tags"].get("indoor") != "yes" and not raised(t["tags"]):
            kind = t["tags"].get("fence_type", "chain_link")
            for (x, z), style in studied.RESTYLED:
                if math.dist(t["points"][0], (x, z)) < 0.5:
                    kind = style
            out.append({"k": kind if kind in ("chain_link", "tall_link", "railing", "metal", "wire", "guard", "hand") else "chain_link", "p": flat(LineString(t["points"]).simplify(0.1).coords)})
    # People walk through a gate, unless it is locked, private or for emergencies.
    gates = unary_union([Point(t["points"][0]).buffer(0.8) for t in read("osm/street.json") if t["kind"] == "barrier=gate"
                         and t["tags"].get("access") not in ("private", "no") and "yes" not in (t["tags"].get("locked"), t["tags"].get("emergency"))])
    # What was measured by hand replaces the map's line beside it.
    by_hand = unary_union([LineString(p).buffer(2.5) for _, p, *_ in (*studied.RUNS, *studied.MAPPED_RUNS)])
    kept = []
    for run in out:
        line = LineString(list(zip(run["p"][::2], run["p"][1::2])))
        if not CORE.buffer(700).intersects(line):
            continue
        rest = line.difference(by_hand | gates)
        kept += [{**run, "p": flat(part.coords)} for part in getattr(rest, "geoms", [rest]) if part.length > 1.5]
    return kept


def rows(table):
    return [{"k": k, "x": x, "z": z, "h": h, **more} for k, x, z, h, _, more in table]


def lines(table):
    return [{"k": k, "p": flat(p), **more} for k, p, _, more in table]


def flat(points):
    return [round(v, 2) for p in points for v in p[:2]]


def write(path, data):
    path.write_text(json.dumps(data, separators=(",", ":")) + "\n")
    print(f"{path.name}: {path.stat().st_size / 1e3:.0f} kB, " + ", ".join(f"{k} {len(v)}" for k, v in data.items() if isinstance(v, list)))


def main():
    parts = elements()
    write(HERE / "osm" / "ground.json", ground(parts))
    site = Site()
    site.busy += [(x, z, 1.3) for _, x, z, *_ in (*studied.THINGS, *studied.MAPPED)]
    mapped_things(site, parts)
    at_doors(site)
    before = len(site.out)
    along_walks(site)
    # A bench that the map has in a garden is real. The ones added here stay out of the flowers.
    trampling = [t for t in site.out[before:] if site.beds.contains(Point(t["x"], t["z"]))
                 or any(math.dist((t["x"], t["z"]), (x, z)) < r for x, z, r in studied.SEEN_EMPTY)]
    digging(site)
    warm_half(site, parts)
    site.out = [t for t in site.out if t not in trampling]
    fit_racks(site)
    write(HERE / "osm" / "dressing.json", {
        "source": "OpenStreetMap contributors, ODbL 1.0",
        "things": [*rows(studied.MAPPED), *site.out], "runs": [*lines(studied.MAPPED_RUNS), *fences()],
    })
    write(HERE / "city" / "dressing.json", {
        "source": "Contains information licensed under the Open Government Licence - City of Calgary",
        "things": rows(studied.THINGS),
        "runs": lines(studied.RUNS),
        "stairs": [{"x": x, "z": z, **({"none": True} if c is None else {"c": c} if c else {}), **dict(zip(("mesh", "short"), more))} for x, z, c, *more in studied.STAIRS],
    })
    count = {}
    for t in site.out:
        count[t["k"]] = count.get(t["k"], 0) + 1
    print(count)


if __name__ == "__main__":
    main()
