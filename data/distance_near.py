"""The first blocks beyond campus: real roofs, walls, fences and pavement, for fetch_distance.py.

Roofs, pavement and lot lines: City of Calgary. Which lots have a fence, and every door and window, is assumed.
"""
import csv
import itertools
import json
import math

import numpy as np
import shapely
from rasterio import Affine
from rasterio.features import rasterize
from shapely import LineString, MultiLineString, Point, Polygon, STRtree, box, make_valid
from shapely.geometry import shape
from shapely.ops import unary_union

from fetch_buildings import normal, parse_faces
from fetch_surfaces import KINDS
from fetch_trees import FORM, Ground, choose, pieces, tree
from geo import ORIGIN_E, ORIGIN_ELEV, ORIGIN_N, grid_to_world, lonlat_to_grid

NEAR, WIDE = 300, 500  # metres from campus: every building, and large ones
TREES = 2500
SHED, HOUSE, FLATS, HALL, HOSPITAL = range(5)
CHILDRENS_HOSPITAL = "1380615"
EAVES = 0.4
# Ground kinds in the red, green and blue of the fine ground picture; black is grass.
GROUND = {"road": (0, 255, 0), "paved": (0, 255, 0), "sidewalk": (255, 0, 0), "concrete": (255, 0, 0), "path": (255, 0, 0), "gravel": (0, 0, 255), "water": (255, 255, 255)}
MARGIN, PIXEL = 320, 1.5
FINE, STEPS = 4, 3  # finer rows and columns drawn per pixel, and how many shares of a pixel are told apart
csv.field_size_limit(10**9)


def grid(lonlat):
    e, n = lonlat_to_grid(lonlat[:, 0], lonlat[:, 1])
    return np.stack([e - ORIGIN_E, ORIGIN_N - n], 1)


def polygons(geometry):
    """The simple areas in anything shapely returns, holes cut open so that each is one ring."""
    for part in getattr(geometry, "geoms", [geometry]):
        if not isinstance(part, Polygon) or part.area < 0.6:
            continue
        if not part.interiors:
            yield part
            continue
        hole = Polygon(part.interiors[0]).centroid
        x0, z0, x1, z1 = part.bounds
        for half in (box(x0, z0, hole.x, z1), box(hole.x, z0, x1, z1)):
            yield from polygons(part.intersection(half))


class Plane:
    """One roof area: its outline from above, and its height anywhere."""

    def __init__(self, area, slope):
        self.area, self.slope = area, slope

    def __call__(self, x, z):
        a, b, c = self.slope
        return a * x + b * z + c


def roofs(faces, large):
    """Roof areas from the City's faces. Flat ones of equal height are joined, which drops most points of large buildings."""
    small, fine = (5, 0.5) if large else (0.6, 0.15)
    flat, out = {}, []
    for face in faces:
        n = normal(face)
        if abs(n[1]) < 0.25:
            continue
        points = np.array(face)
        area = make_valid(Polygon(points[:, [0, 2]]))
        if area.area < small:
            continue
        if abs(n[1]) > 0.996:
            flat.setdefault(round(points[:, 1].mean() / 0.4), []).append((area, points[:, 1].mean()))
            continue
        a, b = -n[0] / n[1], -n[2] / n[1]
        out += [Plane(p, (a, b, (points[:, 1] - a * points[:, 0] - b * points[:, 2]).mean())) for p in polygons(area.simplify(fine))]
    for same in flat.values():
        height = np.average([y for _, y in same], weights=[a.area for a, _ in same])
        joined = unary_union([a.buffer(0.06, join_style="mitre") for a, _ in same]).buffer(-0.06, join_style="mitre")
        out += [Plane(p, (0, 0, height)) for p in polygons(joined.simplify(max(fine, 0.3)))]
    return out


def top(planes, x, z):
    """Height of the highest roof over a point, or None in the open."""
    over = [p(x, z) for p in planes if p.area.distance(Point(x, z)) < 0.02]
    return max(over, default=None)


def ring(area):
    """Outline without the repeated last point, anticlockwise from above (z grows to the south)."""
    points = np.array(area.exterior.coords)[:-1]
    return points if area.exterior.is_ccw is False else points[::-1]


def outer_walls(planes, inset):
    """Closed lines of walls under the outline of all roofs, set back behind the eaves, with the height of the roof above each point."""
    whole = unary_union([p.area.buffer(0.08, join_style="mitre") for p in planes]).buffer(-0.08, join_style="mitre")
    tree = STRtree([p.area for p in planes])
    lines = []
    for part in getattr(whole, "geoms", [whole]):
        if part.area < 3:
            continue
        plan = part.simplify(0.25)
        back = plan.buffer(-inset, join_style="mitre") if inset else plan
        for solid in polygons(Polygon(back.exterior) if isinstance(back, Polygon) else back):
            points = list(map(tuple, ring(solid)))
            line = []
            for a, b in zip(points, points[1:] + points[:1]):
                length = math.dist(a, b)
                if length < 0.05:
                    continue
                # A gable rises between two corners: add its peak where the roof bends most from the straight line.
                along = np.linspace(0, 1, max(int(length / 0.5), 2) + 1)
                inward = np.array([(b[1] - a[1]), -(b[0] - a[0])]) / length * (0 if inset else 0.1)
                spots = np.array(a) + np.subtract(b, a) * np.clip(along, 0.02, 0.98)[:, None] + inward
                beside = [planes[i] for i in tree.query(LineString(spots).buffer(0.1))]
                if not beside:
                    continue
                on = shapely.distance(np.array([p.area for p in beside])[:, None], shapely.points(spots)[None]) < 0.02
                ys = np.where(on, [p(*spots.T) * np.ones(len(spots)) for p in beside], -np.inf).max(0)
                ys[np.isinf(ys)] = np.nan
                if np.isnan(ys).all():
                    continue
                ys = np.interp(along, along[~np.isnan(ys)], ys[~np.isnan(ys)])
                if not line or abs(line[-1][2] - ys[0]) > 0.3:
                    line.append((a[0], a[1], ys[0]))
                off = ys - (ys[0] + (ys[-1] - ys[0]) * along)
                k = int(np.abs(off).argmax())
                if abs(off[k]) > 0.35 and 0 < k < len(along) - 1:
                    line.append((a[0] + (b[0] - a[0]) * along[k], a[1] + (b[1] - a[1]) * along[k], ys[k]))
                line.append((b[0], b[1], ys[-1]))
            if line:
                lines.append(line)
    return lines


def steps(planes):
    """Walls between a high roof and a lower one beside it: two points with their tops, and the height of the lower roof."""
    tree = STRtree([p.area for p in planes])
    out = []
    for plane in planes:
        points = ring(plane.area)
        for a, b in zip(points, np.roll(points, -1, 0)):
            length = math.dist(a, b)
            if length < 0.6:
                continue
            away = np.array([-(b[1] - a[1]), b[0] - a[0]]) / length * 0.15
            low = []
            for t in (0.15, 0.5, 0.85):
                x, z = a + (b - a) * t + away
                near = [planes[i] for i in tree.query(Point(x, z).buffer(0.03))]
                y = top(near, x, z)
                if y is not None and y < plane(x, z) - 0.4:
                    low.append(y)
            if len(low) >= 2:
                out.append(((*a, plane(*a)), (*b, plane(*b)), min(low)))
    return out


def collinear(line):
    """Runs of wall that lie in one direction, as (first point, last point) indexes."""
    start, way = 0, None
    for i, (a, b) in enumerate(zip(line, line[1:])):
        if math.dist(a[:2], b[:2]) < 0.05:
            continue
        turn = math.atan2(b[1] - a[1], b[0] - a[0])
        if way is not None and abs(math.remainder(turn - way, math.tau)) > 0.12:
            yield start, i
            start, way = i, None
        way = turn if way is None else way
    yield start, len(line) - 1


def street_side(point, lines):
    """Unit direction from a point to the nearest of some streets."""
    if not lines:
        return np.array([0.0, 1.0])
    line = min(lines, key=point.distance)
    foot = line.interpolate(line.project(point))
    way = np.array([foot.x - point.x, foot.y - point.y])
    return way / max(np.hypot(*way), 1e-6)


class Block:
    """One building: roofs, walls, and where its door is."""

    def __init__(self, row, ground, near_streets, near_lanes):
        self.id, area, height, zone = row["struct_id"], float(row["footprint_area"]), float(row["height_max"]), row["lu_code"] or ""
        faces = [[grid_to_world(*lonlat_to_grid(a, b), c) for a, b, c in face] for face in parse_faces(row["polygon"])]
        ground_level = float(row["grd_elev_min_z"]) - ORIGIN_ELEV
        # Some shapes come with their base plate. Where nothing stands above it, it is not a roof but the ground.
        self.planes = [p for p in roofs(faces, area > 420) if p.slope[:2] != (0, 0) or p.slope[2] > ground_level + 0.7]
        if not self.planes:
            return
        self.kind = HOSPITAL if self.id == CHILDRENS_HOSPITAL else SHED if area < 62 and height < 5.5 else HOUSE if area < 420 and height < 11 else FLATS if zone.startswith(("M-", "DC", "MU")) and area < 6000 else HALL
        self.walls = outer_walls(self.planes, EAVES if self.kind in (SHED, HOUSE) else 0)
        self.steps = steps(self.planes)
        points = np.array([p for line in self.walls for p in line] or [(*p.area.centroid.coords[0], 0) for p in self.planes])
        # The survey and the drawn ground differ by a few decimetres: the building keeps its height above the ground.
        low = min(ground(x, z) for x, z, _ in points)
        self.shift = float(np.clip(low - ground_level, -3, 3))
        self.foot = low
        self.x, self.z = points[:, 0].mean(), points[:, 1].mean()
        self.plan = unary_union([p.area for p in self.planes])
        self.door = self.find_door(near_lanes if self.kind == SHED and near_lanes else near_streets)

    def find_door(self, streets):
        """The middle of the wall that faces the street most, with its width."""
        way = street_side(Point(self.x, self.z), streets)
        best, found = 0.35, None
        for line in self.walls:
            for i, j in collinear(line):
                a, b = np.array(line[i][:2]), np.array(line[j][:2])
                length = math.dist(a, b)
                if length < (2.8 if self.kind == SHED else 2.2):
                    continue
                out = np.array([-(b[1] - a[1]), b[0] - a[0]]) / length
                score = out @ way * min(length, 9) / 9 + ((a + b) / 2 - (self.x, self.z)) @ way / 40
                if out @ way > 0.5 and score > best:
                    best, found = score, (a, b)
        return found


def on_lots(lots, blocks, streets, ground):
    """Fences: side and rear lot lines behind the front of each house, open where a building stands on the line."""
    houses = [b for b in blocks if b.kind == HOUSE]
    tree = STRtree([Point(b.x, b.z) for b in houses])
    fronts, lines = [], []
    seen = set()
    for lot in lots:
        key = tuple(np.round(lot.centroid.coords[0]).astype(int))
        inside = [houses[i] for i in tree.query(lot, predicate="contains")]
        if key in seen or not inside or not 200 < lot.area < 1500:
            continue
        seen.add(key)
        house = max(inside, key=lambda b: b.plan.area)
        near = [s for s in streets if s.distance(lot) < 45]
        if not near:
            continue
        street = min(near, key=Point(house.x, house.z).distance)
        depth = street.distance(house.plan)
        lines.append(lot.exterior.simplify(0.4))
        fronts.append(street.buffer(depth + 1.5, cap_style="flat").intersection(lot.buffer(1)))
    if not lines:
        return []
    fence = unary_union(lines).simplify(0.3)
    # Neighbours share a fence, though their surveyed lines may be a hand apart.
    keep, used = [], None
    for line in sorted(getattr(fence, "geoms", [fence]), key=lambda s: -s.length):
        rest = line if used is None else line.difference(used)
        keep += [p for p in getattr(rest, "geoms", [rest]) if p.length > 1.2]
        used = line.buffer(0.7) if used is None else used.union(line.buffer(0.7))
    bare = MultiLineString(keep).difference(unary_union([*fronts, *(b.plan.buffer(0.6) for b in blocks)]))
    panels = []
    for line in getattr(bare, "geoms", [bare]):
        points = np.array(line.simplify(0.2).coords)
        for a, b in zip(points, points[1:]):
            length = math.dist(a, b)
            if length < 1:
                continue
            for t0, t1 in itertools.pairwise(np.linspace(0, 1, max(round(length / 9), 1) + 1)):
                p, q = a + (b - a) * t0, a + (b - a) * t1
                panels.append((*p, ground(*p), *q, ground(*q)))
    return panels


def ground_picture(path, middle, half):
    """Real pavement in a band around campus, one byte per red, green and blue: how much of each pixel it covers."""
    width, height = (2 * (h + MARGIN) for h in half)
    cols, rows = round(width / PIXEL), round(height / PIXEL)
    where = Affine.translation(middle[0] - width / 2, middle[1] - height / 2) * Affine.scale(width / cols / FINE, height / rows / FINE)
    order = ["gravel", "road", "paved", "path", "concrete", "sidewalk", "water"]
    shapes = [(area, order.index(kind) + 1) for kind, area in paving(path)]
    drawn = rasterize(sorted(shapes, key=lambda s: s[1]), (rows * FINE, cols * FINE), transform=where, dtype="uint8")
    out = np.zeros((3, rows, cols), np.uint8)
    for band in range(3):
        full = np.array([0, *(GROUND[kind][band] > 0 for kind in order)], np.uint8)[drawn]
        share = full.reshape(rows, FINE, cols, FINE).mean((1, 3))
        # A few steps are enough for smooth edges and keep the file small.
        out[band] = np.rint(np.rint(share * STEPS) * (255 / STEPS))
    # Campus itself has its own ground: nothing to store there but a rim for the filter.
    rim = int(MARGIN / PIXEL) + 6
    out[:, rim:-rim, rim:-rim] = 0
    return out


def paving(path):
    """Real paved areas by kind, as shapes in world metres."""
    for feature in json.loads(path.read_text())["features"]:
        for part in shape(feature["geometry"]).geoms:
            yield KINDS[feature["properties"]["surface_desc"]], make_valid(Polygon(grid(np.array(part.exterior.coords)[:, :2]), [grid(np.array(r.coords)[:, :2]) for r in part.interiors]))


def grow(canopy, public, paved, blocks, outside, ground):
    """Trees in the City's canopy outlines, clear of paving and houses, as the rows of data/city/trees.json with the height of the ground at the end.
    Trees on City land stand where the City lists them. In gardens only the outline is real: where the trunks are and every species are guessed."""
    random = np.random.default_rng(1109)
    site = Ground.__new__(Ground)
    site.paved = STRtree(pieces([area for _, area in paved]))
    site.walks = STRtree(pieces([area for kind, area in paved if kind in ("path", "sidewalk")]))
    site.built = STRtree([b.plan for b in blocks])
    rows, stood = [], np.zeros((30000, 3))

    def put(x, z, crown, area, wall, walk):
        kind = choose(x, z, crown, area, wall, walk, [], random)
        # No crown reaches far into a wall.
        rows.append(tree(x, z, kind, min(max(crown, 0.9), max(wall + 0.6, 0.9), FORM[kind][1]), random))
        stood[len(rows) - 1] = x, z, rows[-1][4]

    known = public[(outside(*public.T) > 4) & (outside(*public.T) < NEAR)]
    walls, walks = site.distance(site.built, shapely.points(known)), site.distance(site.walks, shapely.points(known))
    for (x, z), wall, walk in zip(known, walls, walks):
        if wall > 0.8 and np.hypot(*(stood[:len(rows), :2] - (x, z)).T).min(initial=9) > 2:
            put(x, z, random.uniform(1.8, 4.2), 100, wall, walk)
    for feature in json.loads(canopy.read_text())["features"]:
        for outline in shape(feature["geometry"]).geoms:
            area = make_valid(Polygon(grid(np.array(outline.exterior.coords)[:, :2])))
            x0, z0, x1, z1 = area.bounds
            if area.area < 5:
                continue
            step = 0.7 if area.area < 1500 else 1.1
            spots = np.stack(np.meshgrid(np.arange(x0, x1, step), np.arange(z0, z1, step)), -1).reshape(-1, 2)
            spots = spots + random.uniform(-step / 2, step / 2, spots.shape)
            spots = spots[shapely.contains_xy(area, *spots.T) & (outside(*spots.T) > 4) & (outside(*spots.T) < NEAR)]
            spots = spots[site.open(shapely.points(spots))] if len(spots) else spots
            if not len(spots):
                continue
            points = shapely.points(spots)
            room = np.minimum(shapely.distance(points, area.boundary), 7)
            wall, walk = site.distance(site.built, points), site.distance(site.walks, points)
            crowd = lambda x, z, crown: np.minimum(room, np.hypot(spots[:, 0] - x, spots[:, 1] - z) - crown * 0.8, out=room)
            near = stood[:len(rows)]
            near = near[(near[:, 0] > x0 - 6) & (near[:, 0] < x1 + 6) & (near[:, 1] > z0 - 6) & (near[:, 1] < z1 + 6)]
            for spot in near:
                crowd(*spot)
            first = not len(near)
            while (best := room.max()) > (0.5 if first else 1.7):
                i = int(random.choice(np.flatnonzero(room >= best * 0.9)))
                put(*spots[i], max(best, math.sqrt(area.area / math.pi) if first and area.area < 60 else 0), area.area, wall[i], walk[i])
                crowd(*stood[len(rows) - 1])
                first = False
    return foremost([[*row, round(ground(row[0], row[1]) - 0.1, 2)] for row in rows], outside)


def foremost(rows, outside):
    """The trees that matter most from campus: near ones, and large ones further out. The City's canopy would give 9,600."""
    spots = np.array(rows)
    return [rows[i] for i in sorted(np.argsort((outside(spots[:, 0], spots[:, 1]) + 25) / spots[:, 4] ** 1.5)[:TREES])]


def is_near(away, area, height, near=NEAR, wide=WIDE):
    return (away < near) | ((away < wide) & ((area > 400) | (height > 13)))


def split(values):
    """Whole numbers of two bytes as all low bytes, then all high bytes: they pack to two thirds that way."""
    values = np.rint(np.asarray(values, float)).ravel()
    assert np.abs(values).max(initial=0) < 32767
    pair = values.astype("<i2").view("u1").reshape(-1, 2)
    return pair.T.tobytes()


def differences(rings):
    """Points of many rings, x, y and z apart: the first of each ring as it is, the others from the one before."""
    parts = [np.diff(np.rint(np.asarray(r) * 20), axis=0, prepend=np.zeros((1, 3))) for r in rings]
    return np.concatenate(parts).T if parts else np.zeros((3, 0))


def pack(blocks, fence, middle):
    """The bytes of all blocks and fences, and how many there are of each. Metres are kept in steps of 5 cm, from a corner of each building."""
    corner = lambda b: (np.floor(b.x), np.floor(b.z))
    local = lambda b, points: [(x - corner(b)[0], y - b.foot, z - corner(b)[1]) for x, z, y in points]
    roofs_, lines, steps_, doors = [], [], [], []
    for b in blocks:
        for plane in b.planes:
            points = ring(plane.area)
            roofs_.append(local(b, [(x, z, plane(x, z) + b.shift) for x, z in points]))
        lines += [local(b, [(x, z, y + b.shift) for x, z, y in line]) for line in b.walls]
        for p, q, low in b.steps:
            (ax, ay, az), (bx, by, bz) = local(b, [(p[0], p[1], p[2] + b.shift), (q[0], q[1], q[2] + b.shift)])
            steps_.append((ax, ay, az, bx, by, bz, low + b.shift - b.foot))
        doors.append([v for p in b.door for v in p - corner(b)] if b.door else [0, 0, 0, 0])
    counts = {"blocks": len(blocks), "roofs": len(roofs_), "roofPoints": sum(map(len, roofs_)), "lines": len(lines), "linePoints": sum(map(len, lines)), "steps": len(steps_), "fence": len(fence)}
    small = np.array([[b.kind, len(b.planes), len(b.walls), len(b.steps)] for b in blocks]).T
    sizes = [len(r) for r in roofs_] + [len(r) for r in lines]
    assert max(sizes) < 256 and small.max() < 256
    panels = np.asarray(fence, float).reshape(-1, 6) - (middle[0], middle[1], 0, middle[0], middle[1], 0)
    return b"".join([
        split(np.array([[corner(b)[0] - middle[0], corner(b)[1] - middle[1], b.foot * 20] for b in blocks]).T),
        split(np.array(doors).T * 20), split(differences(roofs_)), split(differences(lines)), split(np.array(steps_).reshape(-1, 7).T * 20), split(panels.T * 10),
        small.astype("u1").tobytes(), np.array(sizes, "u1").tobytes(),
    ]), counts


def read(shapes, lots, streets, outside, ground):
    """Every building near campus, and the fence panels between them."""
    wide = [line for line, width in streets if width > 6]
    lanes = [line for line, width in streets if width <= 6]
    trees = STRtree(wide), STRtree(lanes)
    close = lambda lines, tree, x, z: [lines[i] for i in tree.query(Point(x, z).buffer(70))]
    blocks = []
    for row in csv.DictReader(shapes.open()):
        x, z = float(row["rooftop_elev_x"]) - ORIGIN_E, ORIGIN_N - float(row["rooftop_elev_y"])
        away = float(outside(x, z))
        if is_near(away, float(row["footprint_area"]), float(row["height_max"])):
            block = Block(row, ground, close(wide, trees[0], x, z), close(lanes, trees[1], x, z))
            block.away, block.area, block.top = away, float(row["footprint_area"]), float(row["height_max"])
            if block.planes and block.walls:
                blocks.append(block)
    areas = []
    for feature in json.loads(lots.read_text())["features"]:
        if feature["geometry"] and feature["properties"].get("land_use_designation", "").startswith("R-"):
            areas += [Polygon(grid(np.array(part.exterior.coords)[:, :2])).buffer(0) for part in shape(feature["geometry"]).geoms]
    return blocks, on_lots(areas, blocks, wide, ground)
