"""The land beyond campus must meet the campus ground, look like the real one and stay small."""
import gzip
import json
import sys
from pathlib import Path

import numpy as np
import pytest
import rasterio
import shapely

DATA = Path(__file__).parents[1]
sys.path.insert(0, str(DATA))
import fetch_distance as made  # noqa: E402
from geo import ORIGIN_ELEV, lonlat_to_world  # noqa: E402

SHAPE = json.loads((DATA / "distance" / "shape.json").read_text())


class Near:
    """The first blocks, in the order `pack` puts them. Positions in world metres."""

    def __init__(self, data, n):
        at = 0

        def shorts(*shape):
            nonlocal at
            count = int(np.prod(shape))
            low, high = np.frombuffer(data, "u1", count, at), np.frombuffer(data, "i1", count, at + count)
            at += 2 * count
            return (low + 256.0 * high).reshape(shape)

        def rings(points, sizes, owner):
            ends = np.cumsum(sizes)
            return [(b, np.cumsum(points[:, e - s:e], 1).T / 20 + (self.x[b], self.foot[b], self.z[b])) for e, s, b in zip(ends, sizes, owner)]

        place = shorts(3, n["blocks"])
        self.x, self.z, self.foot = place[0] + SHAPE["middle"][0], place[1] + SHAPE["middle"][1], place[2] / 20
        self.door = shorts(4, n["blocks"]) / 20
        roofs, lines, self.steps, fence = shorts(3, n["roofPoints"]), shorts(3, n["linePoints"]), shorts(7, n["steps"]) / 20, shorts(6, n["fence"]) / 10
        self.kind, planes, walls, _ = np.frombuffer(data, "u1", 4 * n["blocks"], at).reshape(4, -1).astype(int)
        at += 4 * n["blocks"]
        sizes = np.frombuffer(data, "u1", n["roofs"] + n["lines"], at).astype(int)
        assert at + len(sizes) == len(data)
        self.roofs = rings(roofs, sizes[:n["roofs"]], np.repeat(np.arange(n["blocks"]), planes))
        self.lines = rings(lines, sizes[n["roofs"]:], np.repeat(np.arange(n["blocks"]), walls))
        self.fence = fence.T + (*SHAPE["middle"], 0, *SHAPE["middle"], 0)


class Tier:
    """The numbers of one file, in the order `write` puts them."""

    def __init__(self, name):
        n = SHAPE[name]
        every = made.TIERS[name]["every"]
        data, at = gzip.decompress((DATA / "distance" / f"{name}.bin").read_bytes()), 0

        def take(kind, *shape):
            nonlocal at
            part = np.frombuffer(data, kind, int(np.prod(shape)), at).reshape(shape)
            at += part.nbytes
            return part.astype(float)

        roofs = n["houses"] + n["tents"] + n["blocks"]
        y = take("<i2", n["spokes"], n["rings"]) / 10
        self.ridges, self.reach = take("<i2", n["bearings"], n["ridges"]) / 10, take("<u2", n["bearings"], n["ridges"]) * 4
        self.roofs, self.clumps = (take("<i2", count, 3) / (4, 4, 10) + (*SHAPE["middle"], 0) for count in (roofs, n["clumps"]))
        self.bearing = take("<u2", n["bearings"]) / 65535 * 360
        self.wild = take("u1", n["spokes"], n["rings"]) / 255
        self.size = take("u1", roofs, 4) / 255
        self.near = Near(data[at:], n["near"])
        self.counts = n
        # The surface as drawn, so that heights can be asked for anywhere.
        self.land = made.Land.__new__(made.Land)
        self.land.angle, self.land.t, self.land.y = made.spokes()[::every], np.array(SHAPE["rings"])[::every], y
        self.r = made.edge(self.land.angle)[:, None] + (made.REACH - made.edge(self.land.angle)[:, None]) * self.land.t
        self.x, self.z = made.at(self.land.angle[:, None], self.r)

    def elevation(self, lon, lat):
        x, _, z = lonlat_to_world(lon, lat)
        return float(self.land.height(x, z)) + ORIGIN_ELEV + float(made.bend(np.hypot(x - made.MID[0], z - made.MID[1])))


@pytest.fixture(params=["laptop", "phone"])
def tier(request):
    return Tier(request.param)


def test_files_are_small():
    both = (DATA / "distance" / "ground.webp").stat().st_size + len(gzip.compress((DATA / "distance" / "trees.json").read_bytes()))
    for name, most in (("laptop", 700_000), ("phone", 280_000)):
        assert both + sum((DATA / "distance" / f"{name}.{end}").stat().st_size for end in ("bin", "webp")) < most


def test_no_step_at_the_campus_edge(tier):
    campus = made.Campus()(tier.x[:, 0], tier.z[:, 0])
    assert np.abs(tier.land.y[:, 0] - campus).max() < 0.15
    # Steepness of the first ring outside: a step between the two surveys would show as a cliff all around.
    slope = np.abs(tier.land.y[:, 1] - tier.land.y[:, 0]) / (tier.r[:, 1] - tier.r[:, 0])
    assert np.median(slope) < 0.08 and np.percentile(slope, 95) < 0.35


def test_known_places_have_their_height(tier):
    # Heights from the Canadian topographic maps, in metres above the sea.
    for name, lon, lat, low, high in (
        ("Nose Hill plateau", -114.115, 51.112, 1190, 1250),
        ("Bow River at Edworthy Park", -114.157, 51.0637, 1045, 1075),
        ("downtown, Olympic Plaza", -114.060, 51.0455, 1040, 1055),
    ):
        assert low < tier.elevation(lon, lat) < high, name
    # Canada Olympic Park: the ski hill rises 120 m above the river flats to about 1,260 m.
    x, _, z = lonlat_to_world(-114.219, 51.078)
    assert 1235 < (tier.land.y + made.bend(tier.r))[np.hypot(tier.x - x, tier.z - z) < 1000].max() + ORIGIN_ELEV < 1290


def test_mountains_stand_in_the_west(tier):
    height = tier.ridges + made.bend(tier.reach) + ORIGIN_ELEV
    slope = np.degrees(np.arctan2(tier.ridges - 4, tier.reach))
    west = (tier.bearing > 235) & (tier.bearing < 300)
    east = (tier.bearing > 20) & (tier.bearing < 160)
    # The front ranges reach 2,600 to 3,200 m, the highest peaks further back 3,600 m.
    assert 3200 < height[west].max() < 3650
    assert 0.6 < np.median(slope[west].max(1)) < 1.6
    assert slope[east].max() < 0.6
    # Moose Mountain, 2,437 m, alone in front of the others.
    x, _, z = lonlat_to_world(-114.8385, 50.9372)
    bearing, reach = np.degrees(np.arctan2(x - made.MID[0], made.MID[1] - z)) % 360, np.hypot(x - made.MID[0], z - made.MID[1])
    near = (np.abs(tier.bearing - bearing)[:, None] < 1.5) & (np.abs(tier.reach - reach) < 4000)
    assert 2250 < height[near].max() < 2460


def test_buildings_and_trees_stand_on_the_land_outside_campus(tier):
    assert made.outside(tier.roofs[:, 0], tier.roofs[:, 1]).min() > -75, "only the middle of a wide building may lie inside"
    assert made.outside(tier.clumps[:, 0], tier.clumps[:, 1]).min() > 0
    for spots, slack in ((tier.roofs, 20), (tier.clumps, 0.3)):
        above = spots[:, 2] - tier.land.height(spots[:, 0], spots[:, 1])
        assert above.max() < 0.3 and above.min() > -slack


def test_downtown_towers_are_there(tier):
    tall = tier.size[:, 2] ** 2 * 260
    spots = tier.roofs[tall > 200]
    x, _, z = lonlat_to_world(-114.0635, 51.0477)
    assert len(spots) >= 4 and np.hypot(spots[:, 0] - x, spots[:, 1] - z).max() < 1500


def test_cover_shows_the_real_city():
    with rasterio.open(DATA / "distance" / "laptop.webp") as source:
        picture = source.read()
    n = picture.shape[1]

    def share(lon, lat, reach):
        x, _, z = lonlat_to_world(lon, lat)
        c, r, k = (int(v / (2 * made.MAP) * n) for v in (x - made.MID[0] + made.MAP, z - made.MID[1] + made.MAP, reach))
        part = picture[:, max(r - k, 0):r + k + 1, max(c - k, 0):c + k + 1] == 255
        return {"grass": (~part.any(0)).mean(), "water": part.all(0).mean(), "roof": (part[0] & ~part[1]).mean(), "paved": (part[1] & ~part[0]).mean()}

    assert share(-114.115, 51.112, 600)["grass"] > 0.8  # Nose Hill
    assert share(-114.157, 51.0637, 300)["water"] > 0.1  # the Bow, 100 m wide in a box of 600 m
    assert share(-114.1475, 51.0915, 400)["roof"] > 0.1  # houses in Varsity and Brentwood
    assert share(-114.1553, 51.0853, 250)["paved"] > 0.25  # Market Mall's car parks


def test_first_blocks_have_real_roofs_and_walls_that_reach_them(tier):
    near = tier.near
    for owner, ring in near.roofs:
        assert np.abs(ring[:, 1] - near.foot[owner]).max() < 86 and np.ptp(ring[:, 0]) > 0.1
    tops = {}
    for owner, ring in near.roofs:
        tops[owner] = max(tops.get(owner, -np.inf), ring[:, 1].max())
    walled = set()
    for owner, line in near.lines:
        walled.add(owner)
        assert line[:, 1].max() < tops[owner] + 0.3 and line[:, 1].min() > near.foot[owner] - 0.5
        assert np.hypot(*(line[0] - line[-1])[[0, 2]]) < 0.7, "a wall must close"
    assert walled == set(range(len(near.x)))
    # Most houses have a gable or hip, so walls or roofs that are not level.
    house = near.kind == 1
    sloped = {owner for owner, ring in near.roofs if np.ptp(ring[:, 1]) > 0.8}
    assert np.mean([i in sloped for i in np.flatnonzero(house)]) > 0.85
    assert (np.abs(near.door[:, house]).max(0) > 0).mean() > 0.95


def test_first_blocks_stand_on_the_land(tier):
    near = tier.near
    away = made.outside(near.x, near.z)
    campus = made.Campus()
    ground = np.where(away > 0, tier.land.height(near.x, near.z), campus(near.x, near.z))
    small = near.kind < 2
    assert np.abs(near.foot - ground)[small].max() < 6 and np.percentile(np.abs(near.foot - ground)[small], 90) < 1.6
    assert made.outside(near.fence[:, 0], near.fence[:, 1]).max() < 420


def test_no_building_is_drawn_twice(tier):
    near = tier.near
    plan = near.kind < 4
    spots = np.stack([near.x, near.z], 1)[plan]
    gap = np.hypot(*(tier.roofs[:, None, :2] - spots[None]).transpose(2, 0, 1)).min(1)
    assert (gap < 3).sum() <= 2


def test_trees_of_the_first_blocks_stand_on_open_ground():
    rows = np.array(json.loads((DATA / "distance" / "trees.json").read_text())["rows"])
    laptop = Tier("laptop")
    away = made.outside(rows[:, 0], rows[:, 1])
    assert len(rows) > 2000 and away.min() > 3 and away.max() < 305
    assert np.abs(rows[:, 6] - laptop.land.height(rows[:, 0], rows[:, 1])).max() < 0.5
    with rasterio.open(DATA / "distance" / "ground.webp") as source:
        ground = source.read()
    pixel = made.distance_near.PIXEL
    west, north = made.MID[0] - made.HALF[0] - made.distance_near.MARGIN, made.MID[1] - made.HALF[1] - made.distance_near.MARGIN
    on = ground[:, ((rows[:, 1] - north) / pixel).astype(int), ((rows[:, 0] - west) / pixel).astype(int)]
    assert (on[1] > 127).mean() < 0.06, "trunks keep off the roads"


def test_roads_run_on_across_the_campus_edge():
    (mx, mz), (hx, hz), margin = made.MID, made.HALF, made.distance_near.MARGIN
    along = lambda h: np.arange(-h + 0.5, h, 1.0)
    points = np.concatenate(
        [np.stack([mx + along(hx), np.full(len(along(hx)), mz + e * (hz - 0.1))], 1) for e in (-1, 1)]
        + [np.stack([np.full(len(along(hz)), mx + e * (hx - 0.1)), mz + along(hz)], 1) for e in (-1, 1)])
    # As campus is painted: later areas lie over earlier ones, and grass takes paving away.
    hard = np.zeros(len(points), bool)
    for survey in ("city", "osm"):
        for area in json.loads((DATA / survey / "surfaces.json").read_text()):
            low, high = np.min(area["rings"][0], 0), np.max(area["rings"][0], 0)
            near = np.flatnonzero(((points >= low) & (points <= high)).all(1))
            if len(near):
                outline = shapely.make_valid(shapely.Polygon(area["rings"][0], area["rings"][1:]))
                hard[near[shapely.contains_xy(outline, points[near])]] = area["kind"] not in ("grass", "water")
    with rasterio.open(DATA / "distance" / "ground.webp") as source:
        picture = source.read().astype(int)
    rows, cols = picture.shape[1:]
    col = ((points[:, 0] - mx) / (hx + margin) / 2 + 0.5) * cols
    row = ((points[:, 1] - mz) / (hz + margin) / 2 + 0.5) * rows
    share = (picture.sum(0) - 3 * picture.min(0))[row.astype(int), col.astype(int)] / 255
    # Pixels on an outline may go either way.
    sure = (share < 0.2) | (share > 0.8)
    assert hard.mean() > 0.1 and sure.mean() > 0.8
    assert (hard == (share > 0.5))[sure].mean() > 0.97, points[sure & (hard != (share > 0.5))]
