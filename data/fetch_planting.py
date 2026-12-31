"""What really grows in the places we have photos of -> data/osm/planting.json, in world metres.

Beds, lawns, reeds and ponds are the OpenStreetMap outlines in data/osm/ground.json, so this file is under the ODbL
too. What grows in them is read from photos by eye: thickets of young aspens by the student commons and in the tall
grass of Swann Mall, aspens on the bank below the MacKimmie bridge, old elms and no spruces on the prairie. It corrects
data/city/trees.json, which fills the City's canopy outlines by rule:

gone     rows of data/city/trees.json that are not there: on paving, on the lines people walk, in front of doors, in decks and under
         canopies of the building models, or where photos show something else
rounds   x, z and radius of rounds of bark under trees that stand in a lawn
hedges   lines of clipped hedge as mapped; the map gives no height, so the site draws them 1 m high
rows     plants to add, in the same columns; reeds have a seventh number, the metres they stand below the bank

    python data/fetch_planting.py [folder of building models, web/public/models if none is named]
"""
import json
import math
import subprocess
import sys
from pathlib import Path

import numpy as np
import shapely
from shapely import STRtree
from shapely.geometry import LineString, Point, Polygon, box
from shapely.ops import unary_union

from fetch_trees import KINDS as CITY_KINDS

# The site adds two kinds after the City's: the clipped hedge, and the willow. See `plantCampus` in web/src/nature/place.ts.
KINDS = [*CITY_KINDS, "clipped", "willow"]

HERE = Path(__file__).parent
OUT = HERE / "osm" / "planting.json"

# Points inside the outlines that photos tell something about.
COMMONS_LAWN, LETTER_BED, BANK = Point(43, 12), Point(33, -1), Point(82, 58)
LETTERS = LineString([(47, -6), (36.5, 0.5)])
MAIN_WALK = LineString([(107, -36), (57, -16)])
ENGINEERING_LAWN = box(-222, -236, -140, -150)
LIBRARY_QUAD = box(-150, 0, -60, 78)
# A spruce in the paved lower court of engineering, older than the court. Photos show the glass cube behind it.
NOT_THERE = [Point(-199.84, -217.9)]
# The foot of MacKimmie Tower: since the rebuild there are steps, lawn and a path, and none of the shrubs the City still lists.
TOWER_STEPS = LineString([(30.5, 30), (34.5, 36), (41, 47)])
# South-east plaza of the student centre: a planted island, a hedge along the lawn, and the trees right of the walk.
ISLAND = Point(-156.5, 20.4)
WILLOW_HEDGE = [LineString([(-170.3, 35), (-170.3, 30.2)]), LineString([(-170.5, 27), (-171.5, 21.5)])]
# Open sky and the bare round tower in the photo, where the City's canopy gave three blue spruces and one spruce.
PLAZA_VIEW = box(-175, 17, -168, 26.5)
WALK_SIDE = Point(-151.18, 9.98)
# Thickets of young aspens, each in a round of bark: x, z, stems, height. The first two stand on the lawn before the red
# letters. The others are read from one photo of the mall. Its camera was worked out from the flagpole, the signpost, the
# lamps and the corner of the student commons, to about two metres. Distances come from the line where each meets the ground.
THICKETS = [
    (46, 6.5, 10, 7), (52.3, 9.6, 14, 7),
    (68.4, 38, 10, 4.2), (67.4, 34.9, 12, 4.2), (64.6, 31.6, 10, 4), (60.6, 22.6, 9, 4.2),
    (78.4, 26, 13, 5.3), (75.7, 22.7, 8, 4.8), (67.2, 8.1, 9, 3.8), (85.4, 40.4, 5, 3.4),
]
# Single trees in the same photo, most of them where the City mapped a crown: kind, x, z, height, spread.
MALL_TREES = [("elm", 43.47, 14.71, 13, 6), ("elm", 69.48, -7.12, 13, 4), ("poplar", 64.8, -2.6, 9.7, 2.4), ("crabapple", 72.3, -8.6, 5.3, 1.9)]
# Low silvery shrubs with juniper before them, along the glass at the library's west corner.
LIBRARY_GLASS = LineString([(-104.6, 22.5), (-95.8, 43.6), (-72, 48.4)])
# Murray Fraser Hall: a clipped hedge under the windows of the round court, and young aspens by the path up to the tower.
COURT_HEDGE = LineString([(68.6, 73.5), (70.5, 74.7), (74, 76.2)])
TOWER_PATH = LineString([(47.5, 64.6), (57, 59.6)])
# Metres from the bank down to the water of the library pool.
POOL_DEPTH = 0.8

SHRUB = KINDS.index("dogwood")
NEEDLES = [KINDS.index(k) for k in ("spruce", "bluespruce", "pine")]


def area(rings):
    return shapely.make_valid(Polygon(rings[0], rings[1:]))


def scatter(shape, apart, random):
    """Poisson disk sampling by throwing darts: points at least `apart` metres from each other."""
    kept = np.empty((0, 2))
    if shape.is_empty:
        return kept
    x0, z0, x1, z1 = shape.bounds
    shapely.prepare(shape)
    for _ in range(int((x1 - x0) * (z1 - z0) / apart**2 * 12)):
        p = random.uniform((x0, z0), (x1, z1))
        if (len(kept) == 0 or np.hypot(*(kept - p).T).min() >= apart) and shape.contains(Point(p)):
            kept = np.vstack([kept, p])
    return kept


def plant(kind, x, z, height, spread, trunk=0.0, *below):
    return [round(float(x), 2), round(float(z), 2), KINDS.index(kind), round(float(height), 2), round(float(spread), 2), round(float(trunk), 3), *below]


def low_shrub(kind, x, z, random):
    low, high, spread = {"dogwood": (0.8, 1.2, 0.6), "rose": (0.6, 0.9, 0.55), "juniper": (0.35, 0.5, 0.7)}[kind]
    return plant(kind, x, z, random.uniform(low, high), spread)


def ragged(bed, reeds):
    """A bed of tall grass as it grows: higher and lower in drifts of a few metres, with gaps, and thinner towards its edge."""
    random = np.random.default_rng(1969)
    kept = []
    for row in reeds:
        x, z = row[:2]
        drift = 0.5 + (math.sin(x * 1.1 + z * 0.6) + math.sin(z * 1.4 - x * 0.7 + 2)) / 4
        inner = min(bed.exterior.distance(Point(x, z)) / 1.2, 1)
        gap = math.sin(x * 2.1 - z * 1.3) * math.sin(z * 1.7 + x * 0.9) > 0.5
        if not gap and random.random() < 0.45 + 0.35 * inner + 0.35 * drift:
            kept.append([*row[:3], round(row[3] * (0.68 + 0.2 * inner + 0.27 * drift), 2), *row[4:]])
    return kept


def ways_out():
    """The ground in front of every door to the outside, which people need: 3 m deep and half a metre wider than the door on each side."""
    doors = [o for o in json.loads((HERE / "osm" / "openings.json").read_text()) if o["kind"] == "door"]
    lines = [(LineString([(d["x"], d["z"]), (d["x"] + 3 * d["ax"], d["z"] + 3 * d["az"])]), d["width"]) for d in doors]
    return unary_union([line.buffer(max(1.5, width / 2 + 0.5), cap_style="flat") for line, width in lines])


def walked_lines():
    """Every line that people follow outdoors."""
    paths = json.loads((HERE / "osm" / "paths.json").read_text())
    spot = lambda n: (paths["nodes"][n]["x"], paths["nodes"][n]["z"])
    return [LineString([spot(e["a"]), *map(tuple, e.get("walk", e.get("pts", []))), spot(e["b"])]) for e in paths["edges"] if "in" not in e and not e.get("shut")]


def paths_at_doors():
    """The lines that people follow outdoors within 8 m of a door to the outside."""
    doors = [Point(o["x"], o["z"]).buffer(8) for o in json.loads((HERE / "osm" / "openings.json").read_text()) if o["kind"] == "door"]
    return unary_union(walked_lines()).intersection(unary_union(doors))


def surveyed(city):
    """How many rows are the City's own trees. They come first, and their trunks are measured in whole centimetres across."""
    return next((i for i, r in enumerate(city) if abs(r[5] * 200 - round(r[5] * 200)) > 1e-6), len(city))


def on_a_path(city):
    """Rows of trees whose trunk stands where people walk: nearer to a line than its own radius and 0.3 m. Only trees that were placed by rule
    in a canopy outline. Where a surveyed tree stands is known, so there the line is what is off."""
    lines = STRtree(walked_lines())
    first = surveyed(city)
    trees = [(i, Point(r[:2]).buffer(r[5] + 0.3)) for i, r in enumerate(city) if i >= first and r[5] > 0]
    return {trees[n][0] for n in lines.query([shape for _, shape in trees], predicate="intersects")[0]}


def in_the_way():
    """A rule for one plant: whether it stands or reaches where people come out of doors or go on steps."""
    free, walked, flights = ways_out(), paths_at_doors(), stairs_and_ground()
    shapely.prepare(free)

    def rule(r):
        at = Point(r[:2])
        # Conifers have branches down to the ground. Under other trees people walk.
        if r[2] in NEEDLES and min(free.distance(at), walked.distance(at)) <= r[4] * 0.7:
            return True
        # Half of a shrub's crown has to stay out of the way of doors as well. Over the side of stairs it may hang.
        return free.distance(at) <= (r[4] * 0.5 if r[5] == 0 else 0) or flights.covers(at)

    return rule


def stairs_and_ground():
    """The stairs and decks with the ground before the first and the last step."""
    return unary_union([LineString(np.reshape(line, (-1, 2))).buffer(width / 2, cap_style="square") for width, *line in stairs()])


def stairs():
    """Every flight of stairs and every deck: width, then the line along its middle. The site keeps grass off them too."""
    streets = json.loads((HERE / "osm" / "streets.json").read_text())
    return [[s["w"], *s["p"]] for s in streets["steps"] + streets["decks"]]


def in_models(rows):
    """Which plants stand on a deck of a finished building model, or grow into a canopy or a roof."""
    # Shrubs and conifers have branches down to the ground. Other trees only need room for the trunk.
    low = [min(r[4] * 0.6, 1) if r[5] == 0 or r[2] in NEEDLES else 0 for r in rows]
    plants = json.dumps([[r[0], r[1], r[3], reach] for r, reach in zip(rows, low)])
    run = subprocess.run(["node", HERE / "plants_in_models.mjs", *sys.argv[1:2]], input=plants, capture_output=True, text=True)
    if run.returncode:
        sys.exit(run.stderr)
    return set(json.loads(run.stdout))


def main():
    random = np.random.default_rng(1966)
    city = json.loads((HERE / "city" / "trees.json").read_text())["rows"]
    ground = json.loads((HERE / "osm" / "ground.json").read_text())
    paved = [area(r) for r in ground["walks"]] + [area(p["rings"]) for p in ground["pavers"]]
    buildings = json.loads((HERE / "city" / "buildings.json").read_text())
    # Some beds are mapped right up to the glass of the floor above them.
    walls = [shapely.make_valid(Polygon([(x, z) for x, _, z in f])).buffer(0.4) for b in buildings for f in b["faces"]]
    wall_tree = STRtree(walls)

    def open_part(shape):
        return shape.difference(unary_union([walls[i] for i in wall_tree.query(shape)]))

    tree = STRtree(shapely.points([r[:2] for r in city]))
    gone, rows, rounds = set(), [], []

    def clear(shape, which=lambda row: True):
        gone.update(int(i) for i in tree.query(shape, predicate="contains") if which(city[i]))

    clear(unary_union(paved + [p.buffer(1) for p in NOT_THERE]).buffer(0.3))
    prairie = [area(rings) for rings in ground["prairie"]]
    for a in prairie:
        clear(a, lambda r: r[2] >= SHRUB or r[2] in NEEDLES)
    # The walk across the mall is open: old trees keep their distance.
    clear(MAIN_WALK.buffer(8))

    clear(TOWER_STEPS.buffer(1.6), lambda r: r[5] == 0)

    lawn = next(a for a in map(area, ground["lawns"] + ground["prairie"]) if a.contains(COMMONS_LAWN))
    clear(lawn)
    # Throws away the numbers that were drawn for this lawn before, so that nothing else on campus moves.
    scatter(lawn.buffer(-1.9), 7.5, random)
    random.uniform(size=20)

    for number, bed in enumerate(map(area, ground["beds"])):
        clear(bed.buffer(0.3), lambda r: r[5] == 0 or bed.distance(BANK) < 120)
        inner = open_part(bed)
        if bed.contains(ISLAND):
            continue
        if bed.distance(LETTER_BED) < 0.5:
            # Low shrubs behind the letters, which stay in full view.
            for x, z in scatter(inner.buffer(-0.25).difference(LETTERS.buffer(0.5)), 0.6, random):
                rows.append(plant("hedge", x, z, random.uniform(0.34, 0.46), 0.33))
        elif bed.contains(BANK):
            # Aspens in rows, dogwood and wild roses under them.
            long = np.array([0.36, 0.93])
            across = np.array([-long[1], long[0]])
            middle = np.array(bed.centroid.coords[0])
            trunks = [middle + long * i * 1.6 + across * j * 2.4 + random.uniform(-0.05, 0.05, 2) for i in range(-12, 13) for j in range(-3, 4)]
            trunks = [p for p in trunks if inner.buffer(-0.6).contains(Point(p))]
            for p in trunks:
                height = random.uniform(4, 6)
                rows.append(plant("aspen", *p, height, height * 0.2, height * 0.0095))
            for x, z in scatter(inner.buffer(-0.5), 1.25, random):
                if min(math.hypot(x - p[0], z - p[1]) for p in trunks) > 0.6:
                    rows.append(low_shrub("dogwood" if random.random() < 0.6 else "rose", x, z, random))
        else:
            # No photo shows what is in the other beds, so: low shrubs, one main kind to a bed.
            main_kind = ("dogwood", "rose", "juniper")[number % 3]
            for x, z in scatter(inner.buffer(-0.4), 1.15, random):
                rows.append(low_shrub(main_kind if random.random() < 0.75 else "rose", x, z, random))

    # The car parks in the west and the lane in the south have mapped hedges between them.
    street = json.loads((HERE / "osm" / "street.json").read_text())
    hedges = [e["points"] for e in street if e["kind"] == "barrier=hedge"]
    clear(unary_union([LineString(h) for h in hedges]).buffer(1.6), lambda r: r[5] == 0)

    for reeds in map(area, ground["reeds"]):
        clear(reeds.buffer(0.3))
        rows += ragged(reeds, [plant("reed", x, z, random.uniform(1.2, 1.6), 0.42) for x, z in scatter(reeds.buffer(-0.2), 0.62, random)])
    # In the larger pond of the library pool they fill the middle third.
    ponds = sorted(map(area, ground["ponds"]), key=lambda p: p.area)
    clear(unary_union(ponds).buffer(1.5))
    core = ponds[-1]
    while core.area > ponds[-1].area / 3:
        core = core.buffer(-0.1)
    rows += [plant("reed", x, z, random.uniform(1.4, 1.7), 0.42, 0, POOL_DEPTH) for x, z in scatter(core, 0.5, random)]

    # Only young pines stand on the engineering lawn.
    for i in map(int, tree.query(ENGINEERING_LAWN, predicate="contains")):
        if city[i][2] in NEEDLES and i not in gone:
            gone.add(i)
            height = random.uniform(3, 5)
            rows.append(plant("pine", *city[i][:2], height, height * 0.25, height * 0.0135))

    # Slender young trees along the paths of the library quad are maples in rounds of bark.
    for i in map(int, tree.query(LIBRARY_QUAD, predicate="contains")):
        x, z, _, height, spread, trunk = city[i]
        if trunk > 0 and height < 9 and spread < 1.7 and i not in gone:
            gone.add(i)
            height = random.uniform(4, 5)
            rows.append(plant("elm", x, z, height, height * 0.3, height * 0.0125))
            rounds.append([x, z, 0.6])

    # The plaza has its own random numbers, so that nothing else on campus moves.
    random = np.random.default_rng(1967)
    clear(PLAZA_VIEW, lambda r: r[2] in NEEDLES)
    clear(WALK_SIDE.buffer(0.5))
    clear(unary_union(WILLOW_HEDGE).buffer(1.2), lambda r: r[5] == 0)
    rows.append(plant("willow", -156.0, 20.0, 5, 1.7, 0.05))
    # The map joins the island to an older bed beside it. Juniper covers both and hangs over the edge.
    bed = next(b for b in map(area, ground["beds"]) if b.contains(ISLAND))
    for x, z in scatter(open_part(bed).buffer(-0.25), 0.75, random):
        if math.hypot(x + 156.0, z - 20.0) > 0.4:
            rows.append(plant("juniper", x, z, random.uniform(0.5, 0.65), 0.75))
    for line in WILLOW_HEDGE:
        for step in np.linspace(0, line.length, round(line.length / 0.85) + 1):
            p = line.interpolate(step)
            rows.append(plant("willow", p.x + random.uniform(-0.15, 0.15), p.y + random.uniform(-0.15, 0.15), random.uniform(2, 2.5), 1.1))
    # A broad crown that hangs low over the edge of the walk, with tall shrubs under it.
    rows.append(plant("elm", -151.9, 9.3, 9, 3.6, 0.16))
    rows += [plant("lilac", x, z, random.uniform(2, 2.6), 1.2) for x, z in ((-154.0, 9.4), (-153.0, 10.4), (-149.4, 10.0))]

    # So does the mall. Where the City's canopy proves a tree on the prairie, it is an old elm and not a spruce.
    random = np.random.default_rng(1968)
    trees = [Point(t[1:3]) for t in MALL_TREES]
    clear(unary_union([t.buffer(4) for t in trees]))
    rows += [plant(kind, x, z, height, spread, height * 0.02) for kind, x, z, height, spread in MALL_TREES]
    walks = unary_union(paved)
    for i in sorted(gone):
        x, z, kind, height, spread, _ = city[i]
        here = Point(x, z)
        if kind in NEEDLES and height > 9 and prairie[0].contains(here) and walks.distance(here) > 0.8 and min(map(here.distance, trees)) > 4:
            height = min(height, 13)
            rows.append(plant("elm", x, z, height, max(spread, height * 0.3), height * 0.02))
    for x, z, stems, top in THICKETS:
        round_bed = 0.42 * math.sqrt(stems)
        clear(Point(x, z).buffer(round_bed + 1.5))
        rounds.append([x, z, round(round_bed + 0.35, 2)])
        for px, pz in scatter(Point(x, z).buffer(round_bed), 0.62, random)[:stems]:
            height = top * random.uniform(0.76, 1)
            rows.append(plant("aspen", px, pz, height, height * 0.18, height * 0.0085))
    clear(LIBRARY_GLASS.buffer(3), lambda r: r[5] == 0)
    # Pale shrubs in two close rows, looser clumps of juniper before them, all in bark.
    for kind, out, apart, low, high, wide in (("willow", 0.55, 0.8, 0.7, 0.95, 0.62), ("willow", 1.15, 0.8, 0.55, 0.8, 0.6), ("juniper", 2, 1.15, 0.34, 0.5, 0.66)):
        line = LIBRARY_GLASS.offset_curve(out, join_style="mitre")
        for step in np.arange(0.4 + out % 0.7, line.length, apart):
            if kind == "juniper" and random.random() < 0.15:
                continue
            p = line.interpolate(step + random.uniform(-0.2, 0.2))
            rows.append(plant(kind, p.x + random.uniform(-0.15, 0.15), p.y + random.uniform(-0.15, 0.15), random.uniform(low, high), wide * random.uniform(0.85, 1.15)))
    line = LIBRARY_GLASS.offset_curve(1.2, join_style="mitre")
    rounds.extend([round(p.x, 2), round(p.y, 2), 1.4] for p in (line.interpolate(step) for step in np.arange(0.6, line.length, 1.3)))
    hedges.append(list(COURT_HEDGE.coords))
    for step in np.arange(0, TOWER_PATH.length, 1.6):
        p = TOWER_PATH.interpolate(step)
        height = random.uniform(4, 5)
        rows.append(plant("aspen", p.x, p.y + random.uniform(-0.2, 0.2), height, height * 0.19, height * 0.0095))

    free, flights, firm = ways_out(), stairs_and_ground(), stairs()
    in_way = in_the_way()
    gone.update(i for i, r in enumerate(city) if in_way(r))
    gone.update(on_a_path(city))
    rows = [r for r in rows if not in_way(r)]
    hedges = [[[round(x, 2), round(z, 2)] for x, z in part.coords] for h in hedges for part in shapely.get_parts(LineString(h).difference(free.union(flights)))]
    left = [i for i in range(len(city)) if i not in gone and city[i][2] != KINDS.index("boulder")]
    built = in_models([city[i] for i in left] + rows)
    gone.update(i for n, i in enumerate(left) if n in built)
    rows = [r for n, r in enumerate(rows, len(left)) if n not in built]

    head = {"source": "OpenStreetMap contributors, ODbL 1.0", "columns": ["x", "z", "kind", "height", "spread", "trunk", "below"], "gone": sorted(gone), "rounds": rounds, "hedges": hedges, "stairs": firm}
    lines = ",\n".join(json.dumps(r, separators=(",", ":")) for r in rows)
    OUT.write_text(json.dumps(head, separators=(",", ":"))[:-1] + ',"rows":[\n' + lines + "\n]}\n")
    print(f"{len(gone)} removed, {len(rows)} added, {len(rounds)} rounds of bark, {OUT.stat().st_size / 1e3:.0f} kB")


if __name__ == "__main__":
    main()
