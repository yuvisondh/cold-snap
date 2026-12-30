"""The land beyond campus -> data/distance/: hills, Rockies, city roofs and tree clumps, in world metres.

Heights: Natural Resources Canada, Medium Resolution DEM (30 m bare earth). Roofs and streets: City of Calgary.
Trees, grass and water: ESA WorldCover 2021 (10 m), with the
City's own single trees near campus. Everything lies on two fans of points around the campus
rectangle: the land out to 9 km, and the horizon from there to the mountains. `shape.json` describes both.
`distance_near.py` makes the first blocks, which stand close enough to need their real shapes.
"""
import copy
import csv
import gzip
import json
import os
from pathlib import Path

os.environ.setdefault("GDAL_DISABLE_READDIR_ON_OPEN", "EMPTY_DIR")
import numpy as np
import rasterio
import requests
from rasterio.enums import Resampling
from rasterio.features import rasterize
from rasterio.warp import reproject, transform_bounds
from rasterio.windows import from_bounds
from pyproj import Transformer
from shapely import STRtree
from shapely.geometry import LineString, Point, shape

import distance_near
from geo import CAMPUS, GRID, ORIGIN_E, ORIGIN_ELEV, ORIGIN_N, ask_first

HERE = Path(__file__).parent
RAW, OUT = HERE / "raw" / "distance", HERE / "distance"
MRDEM = "https://canelevation-dem.s3.ca-central-1.amazonaws.com/mrdem-30/mrdem-30-dtm.tif"
WORLDCOVER = "https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_N51W117_Map.tif"
CITY = "https://data.calgary.ca/resource/"
BUILDINGS, STREETS, PUBLIC_TREES = CITY + "cchr-krqg.csv", CITY + "4dx8-rtm5.geojson", CITY + "tfs4-3wwa.geojson"
LOTS, PAVEMENT, CANOPY = CITY + "4bsw-nn7w.geojson", CITY + "rgsu-3v7u.geojson", CITY + "mn2n-4z98.geojson"

# The drawn campus ground (`CAMPUS` in web/src/world/world.ts): its middle and half its size.
MID, HALF = (-324, 52), (924, 796)
SIDES = (72, 62)  # points along the north and south sides, and along the east and west sides
REACH = 9000  # radius of the land
MAP = 8192  # half the side of the land cover picture
BEND = 2 * 6_371_000 / 0.87  # the Earth curves away, the air bends light back a little
ROADS = {
    "Skeletal Road": 21, "Arterial Street": 15, "Industrial Arterial": 15, "Urban Boulevard": 14, "Parkway": 14, "Collector": 11,
    "Primary Collector": 11, "Neighbourhood Boulevard": 11, "Activity Center Street": 11, "Industrial Street": 11, "Residential Street": 10,
    "Lanes (Alleys)": 6,
}
# Red roof, green paved, blue trees, white water, black grass.
ROOF, PAVED, TREES, WATER = (255, 0, 0), (0, 255, 0), (0, 0, 255), (255, 255, 255)
TIERS = {
    "laptop": {"every": 1, "pixels": 1600, "real": (300, 500), "near": 420, "middle": 1080, "big": 900, "trees": 2600},
    "phone": {"every": 2, "pixels": 896, "real": (70, 200), "near": 170, "middle": 520, "big": 2600, "trees": 800},
}


# --- Sources, kept in data/raw/distance after the first run. ---

def download(url, name, params):
    path = RAW / name
    if not path.exists():
        ask_first(url)
        response = requests.get(url, params=params, timeout=170)
        response.raise_for_status()
        path.write_bytes(response.content)
    return path


def window(url, name, bounds, step=1, kind=None):
    """Part of a remote picture; `step` averages that many pixels into one, `kind` rounds the values to a smaller type."""
    path = RAW / name
    if not path.exists():
        ask_first(url)
        with rasterio.open(url) as source:
            box = from_bounds(*transform_bounds(GRID, source.crs, *bounds, densify_pts=51), source.transform).round_offsets().round_lengths()
            rows, cols = int(box.height // step), int(box.width // step)
            data = source.read(1, window=box, out_shape=(rows, cols), resampling=Resampling.average if step > 1 else Resampling.nearest)
            data = data if kind is None else np.rint(data).astype(kind)
            where = source.window_transform(box) * rasterio.Affine.scale(box.width / cols, box.height / rows)
            with rasterio.open(path, "w", driver="GTiff", width=cols, height=rows, count=1, dtype=data.dtype, crs=source.crs, transform=where, compress="deflate") as out:
                out.write(data, 1)
    return path


def around(west, east, south, north):
    e, n = MID[0] + ORIGIN_E, ORIGIN_N - MID[1]
    return e - west, n - south, e + east, n + north


class Heights:
    """Metres above campus zero at world points, read smoothly from an elevation picture."""

    def __init__(self, path, beyond=None):
        self.beyond = beyond  # what to say outside the picture; without it, the nearest height
        with rasterio.open(path) as source:
            self.data, self.back = source.read(1).astype(float), ~source.transform
            self.turn = Transformer.from_crs(GRID, source.crs, always_xy=True)

    def __call__(self, x, z):
        col, row = self.back @ np.array(self.turn.transform(np.asarray(x) + ORIGIN_E, ORIGIN_N - np.asarray(z)))
        if self.beyond is not None:
            known = (col > 1) & (col < self.data.shape[1] - 1) & (row > 1) & (row < self.data.shape[0] - 1)
            return np.where(known, Heights.between(self, col, row), self.beyond)
        return self.between(col, row)

    def between(self, col, row):
        col, row = np.clip(col - 0.5, 0, self.data.shape[1] - 1.001), np.clip(row - 0.5, 0, self.data.shape[0] - 1.001)
        c, r = col.astype(int), row.astype(int)
        u, v = col - c, row - r
        d = self.data
        return (d[r, c] * (1 - u) + d[r, c + 1] * u) * (1 - v) + (d[r + 1, c] * (1 - u) + d[r + 1, c + 1] * u) * v - ORIGIN_ELEV


class Campus:
    """The City's 2 m grid, already used for the campus ground."""

    def __init__(self):
        self.meta = json.loads((HERE / "city" / "terrain.json").read_text())
        self.data = np.fromfile(HERE / "city" / "terrain.bin", "<u2").reshape(self.meta["rows"], self.meta["cols"]) * self.meta["scale"] + self.meta["base"]

    def __call__(self, x, z):
        col = np.rint((np.asarray(x) - self.meta["x"]) / self.meta["cell"]).astype(int)
        row = np.rint((np.asarray(z) - self.meta["z"]) / self.meta["cell"]).astype(int)
        return self.data[np.clip(row, 0, self.meta["rows"] - 1), np.clip(col, 0, self.meta["cols"] - 1)]


# --- The two fans. ---

def edge(angle):
    """Metres from the middle to the side of the campus rectangle. Angles run clockwise from north, like a compass."""
    s, c = np.abs(np.sin(angle)), np.abs(np.cos(angle))
    return np.minimum(HALF[0] / np.maximum(s, 1e-9), HALF[1] / np.maximum(c, 1e-9))


def spokes():
    """Directions through evenly spaced points of the rectangle's sides, corners included."""
    (hx, hz), (a, b) = HALF, SIDES
    u, v = np.arange(a) / a * 2 - 1, np.arange(b) / b * 2 - 1
    points = np.concatenate([
        np.stack([u * hx, np.full(a, -hz)], 1), np.stack([np.full(b, hx), v * hz], 1),
        np.stack([-u * hx, np.full(a, hz)], 1), np.stack([np.full(b, -hx), -v * hz], 1),
    ])
    return np.arctan2(points[:, 0], -points[:, 1])


def rings():
    """Shares of the way from the rectangle to the outer circle: 12 m steps at first, 450 m at the end."""
    steps = 12 * 1.0585 ** np.arange(64)
    return np.concatenate([[0], np.cumsum(steps) / steps.sum()])


def at(angle, r):
    return MID[0] + np.sin(angle) * r, MID[1] - np.cos(angle) * r


def bend(r):
    return r * r / BEND


class Land:
    """The fan of points between campus and `REACH`."""

    def __init__(self, near, campus):
        self.angle, self.t = spokes(), rings()
        r0 = edge(self.angle)[:, None]
        r = r0 + (REACH - r0) * self.t
        x, z = at(self.angle[:, None], r)
        own = near(x, z)
        # The two surveys differ by a few decimetres: ease from one to the other over 300 m.
        step = campus(x[:, 0], z[:, 0]) - own[:, 0]
        away = np.clip((r - r0) / 300, 0, 1)
        self.y = own + step[:, None] * (1 - away * away * (3 - 2 * away)) - bend(r)
        self.x, self.z = x, z

    def thin(self, every):
        """The same land with fewer points, as phones draw it."""
        land = copy.copy(self)
        land.angle, land.t, land.y = self.angle[::every], self.t[::every], self.y[::every, ::every]
        land.x, land.z = self.x[::every, ::every], self.z[::every, ::every]
        return land

    def height(self, x, z):
        """Height of the drawn surface at a point outside campus."""
        dx, dz = np.asarray(x) - MID[0], np.asarray(z) - MID[1]
        angle, r = np.arctan2(dx, -dz), np.hypot(dx, dz)
        order = np.argsort(self.angle)
        known = self.angle[order]
        i = np.searchsorted(known, angle) % len(known)
        a, b = order[i - 1], order[i]
        turn = lambda v: (v + np.pi) % (2 * np.pi) - np.pi
        u = turn(angle - self.angle[a]) / turn(self.angle[b] - self.angle[a])
        r0 = edge(angle)
        k = np.interp((r - r0) / (REACH - r0), self.t, np.arange(len(self.t)))
        c = np.minimum(k.astype(int), len(self.t) - 2)
        v = k - c
        y = self.y
        return (y[a, c] * (1 - u) + y[b, c] * u) * (1 - v) + (y[a, c + 1] * (1 - u) + y[b, c + 1] * u) * v


# Kilometres between which each row of the horizon keeps its most prominent point.
BANDS = [10, 13, 17, 22, 29, 38, 48, 57, 64, 71, 79, 88, 98, 112]


def horizon(far, peaks, land_far):
    """Rows of ridges, seen from campus: compass direction, then per band the point that stands highest in the view."""
    west = np.arange(198, 338, 0.25)
    rest = np.arange(338, 558, 2.5) % 360
    angle = np.radians(np.concatenate([west, rest]))
    r = [np.full(len(angle), REACH - 60.0)]
    y = [land_far(*at(angle, r[0])) - 12]
    for a, b in zip(BANDS, BANDS[1:]):
        reach = np.arange(a * 1000, b * 1000, 60.0)
        # Summits are narrower than the gap between two directions: look a little to both sides as well.
        around = [np.maximum(far(*at(angle[:, None] + np.radians(side), reach)), peaks(*at(angle[:, None] + np.radians(side), reach))) for side in (-0.1, -0.05, 0, 0.05, 0.1)]
        h = np.max(around, axis=0) - bend(reach)
        best = np.argmax((h - 30) / reach, axis=1)
        r.append(reach[best])
        y.append(h[np.arange(len(angle)), best])
    return angle, np.stack(r, 1), np.stack(y, 1)


# --- City. ---

def outside(x, z):
    """Metres outside the campus rectangle, 0 or less inside."""
    dx, dz = np.abs(np.asarray(x) - MID[0]) - HALF[0], np.abs(np.asarray(z) - MID[1]) - HALF[1]
    return np.where((dx > 0) & (dz > 0), np.hypot(np.maximum(dx, 0), np.maximum(dz, 0)), np.maximum(dx, dz))


def read_streets(path):
    lines = []
    for feature in json.loads(path.read_text())["features"]:
        kind = feature["properties"]["ctp_class"]
        if feature["geometry"] is None or kind not in ROADS or feature["properties"]["built_status"] != "Built":
            continue
        for part in shape(feature["geometry"]).geoms:
            lon, lat = np.array(part.coords)[:, :2].T
            e, n = TO_GRID.transform(lon, lat)
            lines.append((LineString(np.stack([e - ORIGIN_E, ORIGIN_N - n], 1)), ROADS[kind]))
    return lines


TO_GRID = Transformer.from_crs("EPSG:4326", GRID, always_xy=True)


def read_trees(path):
    """x, z of single trees on City land: along streets, in parks and on verges."""
    points = [f["geometry"]["coordinates"] for f in json.loads(path.read_text())["features"] if f["geometry"] and f["properties"]["asset_type"] != "STUMP"]
    e, n = TO_GRID.transform(*np.array(points).T)
    return np.stack([e - ORIGIN_E, ORIGIN_N - n], 1)


def read_buildings(path, streets):
    """x, z, width, depth, height and direction (half turn = 1) of every building outside the campus data."""
    rows = list(csv.DictReader(path.open()))
    e, n, area, top, eave = (np.array([float(r[k] or 0) for r in rows]) for k in ("rooftop_elev_x", "rooftop_elev_y", "footprint_area", "height_max", "height_min"))
    # The campus buildings come from the same table, chosen by the same rule in fetch_buildings.py.
    keep = ~((e >= CAMPUS["min_e"]) & (e <= CAMPUS["max_e"]) & (n >= CAMPUS["min_n"]) & (n <= CAMPUS["max_n"])) & (area > 25) & (top > 2)
    x, z, area, top, eave = e[keep] - ORIGIN_E, ORIGIN_N - n[keep], area[keep], top[keep], eave[keep]
    # Houses face the nearest street.
    lines = [line for line, width in streets if width > 6]
    points = [Point(p) for p in zip(x, z)]
    nearest = STRtree(lines).nearest(points)
    turn = np.zeros(len(x))
    for i, k in enumerate(nearest):
        s = lines[k].project(points[i])
        a, b = lines[k].interpolate(max(s - 4, 0)), lines[k].interpolate(s + 4)
        turn[i] = np.arctan2(b.y - a.y, b.x - a.x) / np.pi % 1
    long = np.where(area > 400, 1.5, 0.8)
    width = np.sqrt(area * long)
    return np.stack([x, z, width, area / width, top, turn, eave], 1)


def corners(b, grow=1.0):
    """Four corners of each building, as an array of shape (n, 4, 2)."""
    c, s = np.cos(b[:, 5] * np.pi), np.sin(b[:, 5] * np.pi)
    u, v = np.array([-1, 1, 1, -1]) / 2 * grow, np.array([-1, -1, 1, 1]) / 2 * grow
    du, dv = b[:, 2, None] * u, b[:, 3, None] * v
    return np.stack([b[:, 0, None] + du * c[:, None] - dv * s[:, None], b[:, 1, None] + du * s[:, None] + dv * c[:, None]], 2)


def cover(path, n, streets, buildings, trees):
    """Which of roof, pavement, trees, water and grass covers each of n x n pixels."""
    pixel = 2 * MAP / n
    where = rasterio.transform.from_origin(MID[0] - MAP + ORIGIN_E, ORIGIN_N - (MID[1] - MAP), pixel, pixel)
    kinds = np.zeros((n, n), np.uint8)
    with rasterio.open(path) as source:
        reproject(source.read(1), kinds, src_transform=source.transform, src_crs=source.crs, dst_transform=where, dst_crs=GRID, resampling=Resampling.mode)
    # World metres to pixels: z grows to the south, as rows do.
    flat = rasterio.Affine.translation(MID[0] - MAP, MID[1] - MAP) * rasterio.Affine.scale(pixel)
    draw = lambda shapes: rasterize(shapes, (n, n), transform=flat).astype(bool)
    ring = lambda c: {"type": "Polygon", "coordinates": [np.concatenate([c, c[:1]]).tolist()]}
    houses = draw((ring(c) for c in corners(buildings)))
    roads = draw(line.buffer(max(width, pixel) / 2) for line, width in streets if width > 0.9 * pixel)
    # Built-up ground that is neither roof nor yard: car parks, works yards, wide junctions.
    yards = draw((ring(c) for c in corners(buildings[buildings[:, 2] * buildings[:, 3] < 400], 2.2)))
    paved = (kinds == 50) & ~yards
    # Only what stays after two pixels are taken off all round, or verges and front gardens would count as well.
    for keep in (np.minimum, np.minimum, np.maximum):
        for axis in (0, 1):
            paved = keep(keep(paved, np.roll(paved, 1, axis)), np.roll(paved, -1, axis))
    col, row = ((trees - MID + MAP) / pixel).astype(int).T
    known = (col >= 0) & (col < n) & (row >= 0) & (row < n)
    leafy = kinds == 10
    leafy[row[known], col[known]] = True
    out = np.zeros((3, n, n), np.uint8)
    for mask, colour in ((paved, PAVED), (leafy, TREES), (kinds == 80, WATER), (roads, PAVED), (houses, ROOF)):
        out[:, mask] = np.array(colour, np.uint8)[:, None]
    return kinds, leafy, out


def coarser(picture):
    """Beyond 3.5 km a pixel of 20 m does: every two by two take the kind of their first. That saves a third of the file."""
    n = picture.shape[1] // 2 * 2
    away = np.abs((np.arange(n) + 0.5) / n * 2 - 1) * MAP
    far = np.maximum(away[:, None], away[None, :]) > 3500
    blocks = picture[:, :n:2, :n:2].repeat(2, 1).repeat(2, 2)
    out = picture.copy()
    out[:, :n, :n] = np.where(far, blocks, picture[:, :n, :n])
    return out


def wild(kinds, picture, land):
    """Share of open prairie around each land point: grass far from roofs and roads, as on Nose Hill."""
    grass = ((kinds == 30) | (kinds == 40) | (kinds == 60)) & (picture.max(0) == 0)
    share = grass.astype(float)
    for axis in (0, 1):
        total = np.cumsum(np.pad(share, [(17, 16) if a == axis else (0, 0) for a in (0, 1)], mode="edge"), axis)
        share = (np.take(total, range(33, total.shape[axis]), axis) - np.take(total, range(total.shape[axis] - 33), axis)) / 33
    n = len(share)
    col, row = (np.clip(((v - m + MAP) / (2 * MAP) * n).astype(int), 0, n - 1) for v, m in ((land.x, MID[0]), (land.z, MID[1])))
    return np.clip((share[row, col] - 0.45) / 0.4, 0, 1)


def clumps(leafy, count):
    """Places for two trees each, one per pixel, ever fewer further out. Nearer to campus `distance_near.grow` plants real ones."""
    rows, cols = np.nonzero(leafy)
    size = 2 * MAP / len(leafy)
    luck = np.random.default_rng(3)
    x = MID[0] - MAP + (cols + 0.5 + luck.uniform(-0.3, 0.3, len(cols))) * size
    z = MID[1] - MAP + (rows + 0.5 + luck.uniform(-0.3, 0.3, len(rows))) * size
    away = outside(x, z)
    rank = np.maximum(away, 0) * luck.uniform(0.6, 1.6, len(x))
    rank[away < distance_near.NEAR] = np.inf
    pick = np.argsort(rank)[:count]
    return x[pick], z[pick]


# --- Files. ---

def whole(values, kind):
    limits = np.iinfo(kind)
    values = np.rint(values)
    assert values.min() >= limits.min and values.max() <= limits.max, (values.min(), values.max(), kind)
    return values.astype(kind).tobytes()


def write(tier, options, land, skyline, streets, buildings, trees, cover_path, blocks, fence):
    every = options["every"]
    land = land.thin(every)
    kinds, leafy, picture = cover(cover_path, options["pixels"], streets, buildings, trees)
    picture = coarser(picture)
    with rasterio.open(OUT / f"{tier}.webp", "w", driver="WEBP", width=picture.shape[2], height=picture.shape[1], count=3, dtype="uint8", LOSSLESS="YES") as out:
        out.write(picture)

    away = outside(buildings[:, 0], buildings[:, 1])
    area, top = buildings[:, 2] * buildings[:, 3], buildings[:, 4]
    inside = np.abs(buildings[:, :2] - MID).max(1) < MAP - 100
    near, wide = options["real"]
    real = distance_near.is_near(away, area, top, near, wide)
    blocks = [b for b in blocks if distance_near.is_near(b.away, b.area, b.top, near, wide)]
    fence = [p for p in fence if outside(p[0], p[1]) < near]
    block = ((area > 400) | (top > 13)) & ~real
    small = ~real & (area <= 400) & (top <= 13)
    house = (away < options["near"]) & small & (area > 55)
    tent = (away >= options["near"]) & (away < options["middle"]) & small & (area > 75)
    # Far away only what is large or tall enough to be noticed: a 30 m tower counts as much as a big shed.
    block &= inside & ((away < 500) | (area * top > options["big"] * np.maximum(away, 900) / 90))
    groups = [buildings[mask] for mask in (house, tent, block)]
    b = np.concatenate(groups)
    base = np.min([land.height(c[:, 0], c[:, 1]) for c in corners(b).transpose(1, 0, 2)], axis=0)
    tx, tz = clumps(leafy & (picture[2] == 255), options["trees"])
    angle, r, y = (a[::every] for a in skyline)

    root = lambda values, most: np.sqrt(np.clip(values / most, 0, 1)) * 255
    parts = [
        whole(land.y * 10, "<i2"), whole(y * 10, "<i2"), whole(r / 4, "<u2"),
        whole(np.stack([b[:, 0] * 4 - MID[0] * 4, b[:, 1] * 4 - MID[1] * 4, base * 10], 1), "<i2"),
        whole(np.stack([tx * 4 - MID[0] * 4, tz * 4 - MID[1] * 4, land.height(tx, tz) * 10], 1), "<i2"),
        whole(angle / (2 * np.pi) * 65535 % 65536, "<u2"),
        whole(wild(kinds, picture, land) * 255, "u1"),
        whole(np.stack([root(b[:, 2], 260), root(b[:, 3], 260), root(b[:, 4], 260), b[:, 5] * 255], 1), "u1"),
    ]
    first, counts = distance_near.pack(blocks, fence, MID)
    # Packed here, unpacked by the page: a server would send these numbers as they are.
    (OUT / f"{tier}.bin").write_bytes(gzip.compress(b"".join(parts) + first, 9, mtime=0))
    size = sum((OUT / f"{tier}.{end}").stat().st_size for end in ("bin", "webp"))
    x, z = (np.arange(len(kinds)) + 0.5) * 2 * MAP / len(kinds) - MAP + np.array(MID)[:, None]
    band = np.abs(outside(*np.meshgrid(x, z)) - 700) < 700
    print("band", [round((picture[:, band] == 255)[i].mean(), 2) for i in range(3)])
    print(tier, f"{size / 1000:.0f} KB", [len(g) for g in groups], "roofs", len(tx), "clumps", [round((picture.max(0) == 0).mean(), 2), *(round((picture[i] == 255).mean(), 2) for i in range(3))])
    return {
        "spokes": len(land.angle), "rings": len(land.t), "bearings": len(angle), "ridges": y.shape[1],
        "houses": len(groups[0]), "tents": len(groups[1]), "blocks": len(groups[2]), "clumps": len(tx), "near": counts,
    }


def main():
    RAW.mkdir(parents=True, exist_ok=True)
    OUT.mkdir(exist_ok=True)
    near = window(MRDEM, "near.tif", around(13000, 13000, 13000, 13000))
    far = window(MRDEM, "far.tif", around(150000, 60000, 130000, 130000), 4)
    cover_path = window(WORLDCOVER, "cover.tif", around(8400, 8400, 8400, 8400))
    w, s, e, n = around(8400, 8400, 8400, 8400)
    west, south, east, north = transform_bounds(GRID, "EPSG:4326", w, s, e, n)
    streets = read_streets(download(STREETS, "streets.geojson", {"$select": "line,ctp_class,built_status", "$where": f"within_box(line,{north},{west},{south},{east})", "$limit": 100000}))
    table = download(BUILDINGS, "buildings.csv", {
        "$select": "rooftop_elev_x,rooftop_elev_y,grd_elev_min_z,height_max,height_min,footprint_area,lu_code", "$order": "struct_id", "$limit": 300000,
        "$where": f"rooftop_elev_x::number between {w} and {e} and rooftop_elev_y::number between {s} and {n}",
    })
    buildings = read_buildings(table, streets)
    trees = read_trees(download(PUBLIC_TREES, "trees.geojson", {"$select": "point,asset_type", "$where": f"within_box(point,{north - 0.045},{west + 0.06},{south + 0.045},{east - 0.06})", "$limit": 200000}))
    heights = Heights(near)
    land = Land(heights, Campus())
    e0, n0 = MID[0] + ORIGIN_E, ORIGIN_N - MID[1]
    # The part of the Rockies that campus sees, with its real summits. Elsewhere the 120 m averages do.
    peaks = Heights(window(MRDEM, "peaks.tif", (e0 - 112000, n0 - 1000, e0 - 50000, n0 + 56000), kind="int16"), -9999)
    skyline = horizon(Heights(far), peaks, lambda x, z: land.height(x, z))

    campus = Campus()
    ground = lambda x, z: float(campus(x, z)) if outside(x, z) <= 0 else float(land.height(x, z))
    rim = lambda m: ", ".join("{:.6f} {:.6f}".format(*TO_GRID.transform(MID[0] + u * (HALF[0] + m) + ORIGIN_E, ORIGIN_N - MID[1] - v * (HALF[1] + m), direction="INVERSE")) for u, v in ((-1, -1), (1, -1), (1, 1), (-1, 1), (-1, -1)))
    touches = f"intersects(multipolygon, 'POLYGON(({rim(330)}))')"
    x0, x1, z0, z1 = (MID[0] - HALF[0] - 520, MID[0] + HALF[0] + 520, MID[1] - HALF[1] - 520, MID[1] + HALF[1] + 520)
    shapes = download(BUILDINGS, "shapes.csv", {
        "$select": "struct_id,polygon,grd_elev_min_z,height_max,footprint_area,rooftop_elev_x,rooftop_elev_y,lu_code", "$order": "struct_id", "$limit": 20000,
        "$where": f"rooftop_elev_x::number between {x0 + ORIGIN_E} and {x1 + ORIGIN_E} and rooftop_elev_y::number between {ORIGIN_N - z1} and {ORIGIN_N - z0} and height_max::number > 2"
        f" and not (rooftop_elev_x::number between {CAMPUS['min_e']} and {CAMPUS['max_e']} and rooftop_elev_y::number between {CAMPUS['min_n']} and {CAMPUS['max_n']})",
    })
    lots = download(LOTS, "lots.geojson", {"$select": "multipolygon,year_of_construction,land_use_designation,property_type", "$where": touches, "$limit": 20000})
    names = ",".join(f"'{name}'" for name in distance_near.KINDS)
    pavement = download(PAVEMENT, "ground.geojson", {"$select": "surface_desc,multipolygon", "$where": f"{touches} and surface_desc in ({names})", "$limit": 50000})
    canopy = download(CANOPY, "canopy.geojson", {"$select": "multipolygon", "$where": f"{touches} and not within_polygon(multipolygon, 'POLYGON(({rim(0)}))')", "$limit": 20000})
    blocks, fence = distance_near.read(shapes, lots, streets, outside, ground)
    gardens = distance_near.grow(canopy, trees, list(distance_near.paving(pavement)), blocks, outside, ground)
    lines = ",\n".join(json.dumps(row, separators=(",", ":")) for row in gardens)
    (OUT / "trees.json").write_text('{"columns": ["x", "z", "kind", "height", "crown", "trunk", "ground"], "rows": [\n' + lines + "\n]}\n")
    print(len(gardens), "trees near by")
    first = distance_near.ground_picture(pavement, MID, HALF)
    with rasterio.open(OUT / "ground.webp", "w", driver="WEBP", width=first.shape[2], height=first.shape[1], count=3, dtype="uint8", LOSSLESS="YES") as out:
        out.write(first)
    meta = {"middle": MID, "half": HALF, "reach": REACH, "map": MAP, "margin": distance_near.MARGIN, "sides": SIDES, "rings": [round(float(t), 6) for t in land.t]}
    for tier, options in TIERS.items():
        meta[tier] = write(tier, options, land, skyline, streets, buildings, trees, cover_path, blocks, fence)
    (OUT / "shape.json").write_text(json.dumps(meta) + "\n")


if __name__ == "__main__":
    main()
