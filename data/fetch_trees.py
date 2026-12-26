"""Where every tree, shrub and boulder stands -> data/city/trees.json, in world metres.

Real information, all from the City of Calgary: canopy outlines (Tree Canopy 2022) and single trees with
their species and trunk size on City land (Public Trees). The City does not list trees on university land,
so there each canopy outline is filled by Poisson disk sampling with room for each crown, and species follow
rules taken from how the campus looks: see `choose`. Shrub beds and boulders are placed by rule only.

Single trees from OpenStreetMap go to data/osm/trees.json, a separate file because of its licence.
"""
import json
import math
from pathlib import Path

import numpy as np
import requests
import shapely
from shapely import STRtree, make_valid, transform
from shapely.geometry import Polygon, shape

from geo import ORIGIN_E, ORIGIN_N, campus_lonlat_bounds, lonlat_to_grid

HERE = Path(__file__).parent
OUT = HERE / "city" / "trees.json"
OSM_OUT = HERE / "osm" / "trees.json"
CANOPY = "https://data.calgary.ca/resource/mn2n-4z98.json"
PUBLIC = "https://data.calgary.ca/resource/tfs4-3wwa.json"
OVERPASS = "https://overpass-api.de/api/interpreter"

# The drawn part of the world: CAMPUS in web/src/world/world.ts.
MIN_X, MAX_X, MIN_Z, MAX_Z = -1240, 592, -736, 840

KINDS = ["elm", "poplar", "aspen", "birch", "crabapple", "spruce", "bluespruce", "pine",
         "dogwood", "rose", "hedge", "juniper", "lilac", "reed", "boulder"]
GENUS = {"PICEA": "spruce", "PINUS": "pine", "LARIX": "pine", "POPULUS": "poplar", "SALIX": "poplar", "BETULA": "birch",
         "ALNUS": "birch", "MALUS": "crabapple", "PRUNUS": "crabapple", "CRATAEGUS": "crabapple", "SYRINGA": "crabapple",
         "SORBUS": "crabapple", "PYRUS": "crabapple"}
# Height for each metre of crown radius, and the widest crown.
FORM = {"elm": (2.5, 6.5), "poplar": (4.0, 5.0), "aspen": (4.3, 3.2), "birch": (3.6, 3.6), "crabapple": (2.05, 3.2),
        "spruce": (4.9, 3.9), "bluespruce": (4.5, 3.9), "pine": (4.0, 3.2)}
# Trunk radius for each metre of height.
STOUT = {"elm": 0.026, "poplar": 0.019, "aspen": 0.0115, "birch": 0.0125, "crabapple": 0.02, "spruce": 0.0135,
         "bluespruce": 0.0135, "pine": 0.0135}

# What stands around some buildings, by building code: (metres around it, likely kinds).
NEAR_PLACE = {
    "OL": (45, ["birch"]), "KA": (55, ["elm"]), "RU": (45, ["elm"]), "SH": (55, ["elm"]), "CD": (52, ["crabapple"]),
    "AD": (40, ["bluespruce", "spruce", "elm"]), "MS": (45, ["bluespruce", "aspen"]), "AB": (40, ["spruce", "elm"]),
    "ICT": (45, ["spruce", "birch"]), "MH": (50, ["bluespruce", "birch", "aspen"]), "TFDL": (45, ["elm", "aspen"]),
    "RT": (45, ["spruce", "elm", "pine"]), "SB": (45, ["elm", "spruce"]), "SA": (45, ["spruce", "elm"]),
    "CHC": (40, ["spruce", "aspen"]), "PF": (40, ["birch", "aspen"]), "EEEL": (50, ["aspen", "poplar"]),
    "TI": (35, ["spruce", "aspen"]), "MSC": (40, ["aspen", "spruce", "elm"]), "DC": (40, ["pine", "spruce"]),
}


def to_world(lon, lat):
    e, n = lonlat_to_grid(lon, lat)
    return e - ORIGIN_E, ORIGIN_N - n


def get(url, **params):
    response = requests.get(url, params={"$limit": 50000, **params}, timeout=100)
    response.raise_for_status()
    return response.json()


def inside(x, z):
    return MIN_X < x < MAX_X and MIN_Z < z < MAX_Z


def pieces(shapes, size=40):
    """The same shapes cut along a grid. Distances to small shapes are quick to find, to a whole road network not."""
    out = []
    for s in shapes:
        x0, z0, x1, z1 = s.bounds
        if max(x1 - x0, z1 - z0) <= size:
            out.append(s)
            continue
        for x in np.arange(x0, x1, size):
            strip = shapely.clip_by_rect(s, x, z0, x + size, z1)
            out += [shapely.clip_by_rect(strip, x, z, x + size, z + size) for z in np.arange(z0, z1, size)]
    return [s for s in out if not s.is_empty]


class Ground:
    """What is paved or built, for keeping plants off it."""

    def __init__(self):
        surfaces = json.loads((HERE / "city" / "surfaces.json").read_text())
        buildings = json.loads((HERE / "city" / "buildings.json").read_text())
        shapes = [make_valid(Polygon(s["rings"][0], s["rings"][1:])) for s in surfaces]
        self.paved = STRtree(pieces(shapes))
        self.walks = STRtree(pieces([p for s, p in zip(surfaces, shapes) if s["kind"] in ("path", "sidewalk")]))
        self.lots = [p for s, p in zip(surfaces, shapes) if s["kind"] == "paved" and p.area > 400]
        self.footprints = []
        for b in buildings:
            flat = [make_valid(Polygon([(x, z) for x, _, z in f])).buffer(0.05) for f in b["faces"]]
            self.footprints.append(shapely.union_all(flat))
        self.built = STRtree(pieces(self.footprints))

    @staticmethod
    def distance(tree, points, limit=30.0):
        """Metres from each point to the nearest shape, at most `limit`."""
        out = np.full(len(points), float(limit))
        if len(points):
            index, found = tree.query_nearest(points, max_distance=limit, return_distance=True, all_matches=False)
            out[index[0]] = found
        return out

    def open(self, points, paved=0.9, built=1.4):
        """Whether something can grow at each point."""
        return (self.distance(self.paved, points, 3) >= paved) & (self.distance(self.built, points, 3) >= built)


LATTICE = np.random.default_rng(7).random((16, 256, 256))


def noise(x, z, size, layer):
    """Smooth random value 0 to 1 that changes over about `size` metres. Makes kinds grow in groups."""
    u, v = x / size, z / size
    i, j = math.floor(u), math.floor(v)
    a, b = u - i, v - j
    a, b = a * a * (3 - 2 * a), b * b * (3 - 2 * b)
    grid = LATTICE[layer]
    top = grid[i & 255, j & 255] * (1 - a) + grid[(i + 1) & 255, j & 255] * a
    low = grid[i & 255, (j + 1) & 255] * (1 - a) + grid[(i + 1) & 255, (j + 1) & 255] * a
    return top * (1 - b) + low * b


def choose(x, z, room, area, wall, walk, places, random):
    """The kind of tree for a crown of this size here. `wall` and `walk` are metres to the nearest building and path."""
    for px, pz, reach, kinds in places:
        if math.hypot(x - px, z - pz) < reach and random.random() < 0.8:
            fitting = [k for k in kinds if FORM[k][1] >= room * 0.8] or ["elm"]
            return fitting[int(noise(x, z, 9, 3) * 0.999 * len(fitting))]
    group = noise(x, z, 22, 1)
    if room > 4.2:
        return "elm" if group < 0.62 or walk < 6 else "poplar"
    if wall < 9 and room < 3.6 and group < 0.62:
        return "bluespruce" if noise(x, z, 14, 2) < 0.4 else "spruce"
    if walk < 5 and room > 2.6:
        return "elm" if group < 0.6 else "poplar" if group < 0.75 else "bluespruce"
    if area > 700:
        return "aspen" if group < 0.36 else "spruce" if group < 0.6 else "poplar" if group < 0.72 else "pine"
    if room < 2:
        return "crabapple" if group < 0.42 else "aspen" if group < 0.6 else "spruce"
    if group < 0.5:
        return "bluespruce" if group < 0.33 else "spruce"
    return "aspen" if group < 0.62 else "birch" if group < 0.72 else "elm"


def tree(x, z, kind, crown, random, trunk=None):
    ratio, widest = FORM[kind]
    crown = min(crown, widest)
    # Narrow crowns belong to young trees, which are slimmer for their size.
    height = crown * ratio * random.uniform(0.85, 1.12) * (1.15 if crown < widest * 0.45 else 1)
    radius = trunk or height * STOUT[kind] * random.uniform(0.88, 1.15)
    radius = min(max(radius, 0.03), 0.55)
    return [round(float(v), n) for v, n in ((x, 2), (z, 2))] + [KINDS.index(kind), round(height, 1), round(float(crown), 2), round(radius, 3)]


def public_trees(ground, box, random):
    """Trees on City land with their real species and trunk."""
    west, south, east, north = box
    rows = get(PUBLIC, **{"$where": f"within_box(point,{north},{west},{south},{east})"})
    trees = []
    for row in sorted(rows, key=lambda r: r["wam_id"]):
        if row["asset_type"] != "TREE" or not row.get("genus"):
            continue
        x, z = to_world(*row["point"]["coordinates"])
        species = row.get("species") or ""
        kind = GENUS.get(row["genus"], "elm")
        if kind == "spruce" and species == "PUNGENS":
            kind = "bluespruce"
        if row["genus"] == "POPULUS" and species.startswith("TREMUL"):
            kind = "aspen"
        if not inside(x, z) or not ground.open(shapely.points([[x, z]]), paved=0.35, built=0.8)[0]:
            continue
        if any(math.hypot(x - t[0], z - t[1]) < 1.6 for t in trees):
            continue
        trunk = max(float(row.get("dbh_cm") or 12), 6) / 200
        height = min(max(trunk / STOUT[kind], 2.2), 21)
        trees.append(tree(x, z, kind, max(height / FORM[kind][0], 0.7), random, trunk))
    return trees


def fill_canopy(ground, known, box, places, random):
    """Poisson disk sampling inside every canopy outline: roomiest spot first, no crown crowding another."""
    west, south, east, north = box
    corners = f"{west} {south},{east} {south},{east} {north},{west} {north},{west} {south}"
    rows = get(CANOPY, **{"$select": "objectid,multipolygon", "$where": f"intersects(multipolygon,'POLYGON(({corners}))')",
                          "$order": "objectid"})
    trees = list(known)
    stood = np.zeros((60000, 3))  # x, z and crown of every tree so far
    stood[:len(known)] = [(t[0], t[1], t[4]) for t in known]
    for row in rows:
        outline = make_valid(transform(shape(row["multipolygon"]), to_world, interleaved=False))
        for part in getattr(outline, "geoms", [outline]):
            if not isinstance(part, Polygon) or part.area < 2.5:
                continue
            x0, z0, x1, z1 = part.bounds
            if x1 < MIN_X or x0 > MAX_X or z1 < MIN_Z or z0 > MAX_Z:
                continue
            step = 0.5 if part.area < 1500 else 0.8
            grid = np.stack(np.meshgrid(np.arange(x0, x1, step), np.arange(z0, z1, step)), -1).reshape(-1, 2)
            grid = grid + random.uniform(-step / 2, step / 2, grid.shape)
            points = shapely.points(grid)
            shapely.prepare(part)
            keep = shapely.contains(part, points)
            keep &= (grid[:, 0] > MIN_X) & (grid[:, 0] < MAX_X) & (grid[:, 1] > MIN_Z) & (grid[:, 1] < MAX_Z)
            grid, points = grid[keep], points[keep]
            keep = ground.open(points)
            grid, points = grid[keep], points[keep]
            if not len(grid):
                continue
            room = ground.distance(STRtree(pieces([part.boundary], 12)), points, 12)

            def crowd(x, z, crown):
                away = np.hypot(grid[:, 0] - x, grid[:, 1] - z)
                np.minimum(room, np.where(away < 1.6, 0, away - crown * 0.8), out=room)

            others = 0
            before = stood[:len(trees)]
            close = (before[:, 0] > x0 - 6) & (before[:, 0] < x1 + 6) & (before[:, 1] > z0 - 6) & (before[:, 1] < z1 + 6)
            for x, z, crown in before[close]:
                crowd(x, z, crown)
                others += part.contains(shapely.Point(x, z))
            wall = ground.distance(ground.built, points)
            walk = ground.distance(ground.walks, points)
            while (best := room.max()) >= (1.5 if others else 0.45):
                # Inside a wood any roomy point will do, which keeps rows from forming.
                limit = random.uniform(2.2, 4.8)
                i = int(random.choice(np.flatnonzero(room >= min(best * 0.93, limit))))
                crown = min(room[i] * 1.12 + 0.1, limit if best > limit else 6.5, wall[i] + 0.4)
                if not others and part.area < 60:
                    crown = max(crown, min(math.sqrt(part.area / math.pi), wall[i] + 0.4))
                x, z = grid[i]
                kind = choose(x, z, crown, part.area, wall[i], walk[i], places, random)
                trees.append(tree(x, z, kind, max(crown, 0.8), random))
                stood[len(trees) - 1] = x, z, trees[-1][4]
                crowd(x, z, trees[-1][4])
                others += 1
    return trees[len(known):]


def along(line, spacing, offset):
    """Points beside a closed outline."""
    distances = np.arange(spacing / 2, line.length, spacing)
    a, b = (shapely.get_coordinates(shapely.line_interpolate_point(line, distances + d)) for d in (-0.1, 0.1))
    step = b - a
    size = np.maximum(np.hypot(step[:, 0], step[:, 1]), 1e-6)
    x = (a[:, 0] + b[:, 0]) / 2 - step[:, 1] / size * offset
    z = (a[:, 1] + b[:, 1]) / 2 + step[:, 0] / size * offset
    return zip(distances.tolist(), x.tolist(), z.tolist())


# Height and half width of a grown plant.
SHRUBS = {"dogwood": (1.7, 0.95), "hedge": (1.1, 0.6), "juniper": (0.55, 1.0), "rose": (1.05, 0.75), "lilac": (2.3, 1.15),
          "reed": (1.35, 0.42), "boulder": (0.5, 0.5)}


def beds(ground, trunks, random):
    """Shrub beds against walls, hedges along car parks, thickets under trees, boulders between them."""
    plants = []

    def add(x, z, kind, scale=1.0):
        height, spread = SHRUBS[kind]
        plants.append((x, z, KINDS.index(kind), height * scale * random.uniform(0.75, 1.2), spread * scale * random.uniform(0.8, 1.2)))

    for footprint in ground.footprints:
        for part in getattr(footprint, "geoms", [footprint]):
            if part.geom_type != "Polygon" or part.area < 600:
                continue
            line = shapely.geometry.polygon.orient(part, -1).exterior.simplify(0.3)
            until, kind, planted = 0.0, None, 0.0
            for distance, x, z in along(line, 0.35, 1.15):
                if distance > until:
                    # One run of the same shrub, or a gap of open lawn.
                    until = distance + random.uniform(5, 16)
                    names = ["dogwood", "hedge", "juniper", "rose", "lilac", "reed"]
                    kind = str(random.choice(names, p=[0.27, 0.22, 0.16, 0.12, 0.13, 0.1])) if random.random() < 0.55 else None
                if kind and distance > planted:
                    planted = distance + SHRUBS[kind][1] * random.uniform(1.15, 1.6)
                    shift = random.uniform(-0.2, 0.35, 2)
                    add(x + shift[0], z + shift[1], kind)
                    if kind in ("dogwood", "rose", "juniper") and random.random() < 0.3:
                        away = random.uniform(-1.3, 1.3, 2)
                        add(x + away[0], z + away[1], "boulder", random.uniform(0.5, 1.2))
    for lot in ground.lots:
        for part in getattr(lot, "geoms", [lot]):
            if part.geom_type == "Polygon":
                for _, x, z in along(shapely.geometry.polygon.orient(part, -1).exterior, 0.8, 1.5):
                    if noise(x, z, 30, 7) > 0.74:
                        add(x, z, "hedge")
    for x, z, *_ in trunks:
        if noise(x, z, 26, 8) > 0.68:
            for _ in range(random.integers(0, 4)):
                angle, reach = random.uniform(0, math.tau), random.uniform(1, 2.6)
                kind = str(random.choice(["dogwood", "rose", "lilac"], p=[0.5, 0.35, 0.15]))
                add(x + math.cos(angle) * reach, z + math.sin(angle) * reach, kind, 0.9)
    for _ in range(1200):
        x, z = random.uniform(MIN_X, MAX_X), random.uniform(MIN_Z, MAX_Z)
        if noise(x, z, 18, 9) > 0.62:
            for _ in range(random.integers(1, 4)):
                add(*(random.normal(0, 0.9, 2) + (x, z)), "boulder", random.uniform(0.5, 1.7))

    fits = ground.open(shapely.points([p[:2] for p in plants]), paved=0.55, built=0.55)
    placed, cells = [], {}
    for x, z, *_ in trunks:
        cells.setdefault((int(x // 2), int(z // 2)), []).append((x, z, 0.55))
    for (x, z, kind, height, spread), fit in zip(plants, fits):
        i, j = int(x // 2), int(z // 2)
        near = [o for a in (-1, 0, 1) for b in (-1, 0, 1) for o in cells.get((i + a, j + b), ())]
        if not fit or not inside(x, z) or any(math.hypot(x - a, z - b) < spread * 0.62 + room for a, b, room in near):
            continue
        cells.setdefault((i, j), []).append((x, z, spread * 0.45))
        placed.append([round(float(x), 2), round(float(z), 2), kind, round(float(height), 2), round(float(spread), 2), 0])
    return placed


def osm_trees(box):
    west, south, east, north = box
    query = f'[out:json][timeout:30];node["natural"="tree"]({south},{west},{north},{east});out;'
    response = requests.post(OVERPASS, data={"data": query}, headers={"User-Agent": "campus-map-data"}, timeout=60)
    response.raise_for_status()
    leaf = {"broadleaved": 1, "needleleaved": 2}
    rows = []
    for node in response.json()["elements"]:
        x, z = to_world(node["lon"], node["lat"])
        if inside(x, z):
            rows.append([round(x, 2), round(z, 2), leaf.get(node["tags"].get("leaf_type"), 0)])
    return sorted(rows)


def write(path, head, rows):
    lines = ",\n".join(json.dumps(r, separators=(",", ":")) for r in rows)
    path.parent.mkdir(exist_ok=True)
    path.write_text(json.dumps(head)[:-1] + ', "rows": [\n' + lines + "\n]}\n")


# Thin birches between the HNSC letters and the mall. Official photos show them, no map does: positions are by eye.
BY_EYE = [[33.4, 4.6, KINDS.index("birch"), 7.6, 1.6, 0.075], [35.5, 6.1, KINDS.index("birch"), 8.3, 1.7, 0.08],
          [32.1, 7.4, KINDS.index("birch"), 6.9, 1.5, 0.07]]


def main():
    random = np.random.default_rng(1108)
    ground = Ground()
    box = campus_lonlat_bounds()
    spots = {p["id"]: (p["x"], p["z"]) for p in json.loads((HERE / "campus" / "places.json").read_text())}
    places = [(*spots[code], reach, kinds) for code, (reach, kinds) in NEAR_PLACE.items()]
    known = public_trees(ground, box, random)
    filled = fill_canopy(ground, known, box, places, random)
    plants = beds(ground, known + filled, random)
    write(OUT, {"kinds": KINDS, "columns": ["x", "z", "kind", "height", "spread", "trunk"]}, known + filled + plants + BY_EYE)
    print(f"{len(known)} known trees, {len(filled)} from canopy, {len(plants)} shrubs and rocks, {OUT.stat().st_size / 1e3:.0f} kB")
    mapped = osm_trees(box)
    write(OSM_OUT, {"licence": "ODbL 1.0, OpenStreetMap contributors", "columns": ["x", "z", "leaf"]}, mapped)
    print(f"{len(mapped)} trees from OpenStreetMap")


if __name__ == "__main__":
    main()
