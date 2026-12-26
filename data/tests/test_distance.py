"""The land beyond campus must meet the campus ground, look like the real one and stay small."""
import json
import sys
from pathlib import Path

import numpy as np
import pytest
import rasterio

DATA = Path(__file__).parents[1]
sys.path.insert(0, str(DATA))
import fetch_distance as made  # noqa: E402
from geo import ORIGIN_ELEV, lonlat_to_world  # noqa: E402

SHAPE = json.loads((DATA / "distance" / "shape.json").read_text())


class Tier:
    """The numbers of one file, in the order `write` puts them."""

    def __init__(self, name):
        n = SHAPE[name]
        every = made.TIERS[name]["every"]
        data, at = (DATA / "distance" / f"{name}.bin").read_bytes(), 0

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
        assert at == len(data)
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
    for name, most in (("laptop", 600_000), ("phone", 250_000)):
        assert sum((DATA / "distance" / f"{name}.{end}").stat().st_size for end in ("bin", "webp")) < most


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
