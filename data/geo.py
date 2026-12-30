"""The one coordinate system everything shares.

City grid: NAD83 / Alberta 3TM, reference meridian 114 W (EPSG:3776), metres.
World: +X east, +Y up, +Z south, metres, origin on Swann Mall.
"""
import sys

from pyproj import Transformer

GRID = "EPSG:3776"
ORIGIN_E = -9050.0
ORIGIN_N = 5660200.0
ORIGIN_ELEV = 1108.0

# Main campus and University station, with a margin for neighbouring blocks (grid metres).
CAMPUS = {"min_e": -10300.0, "max_e": -8450.0, "min_n": 5659350.0, "max_n": 5660950.0}

_to_grid = Transformer.from_crs("EPSG:4326", GRID, always_xy=True)
_to_lonlat = Transformer.from_crs(GRID, "EPSG:4326", always_xy=True)


def ask_first(url):
    """Called before every download. A script that misses a kept file in data/raw must not ask a server on its own."""
    if "--download" not in sys.argv:
        raise SystemExit(f"Nothing was downloaded. A kept file is missing in data/raw, or this script keeps none. Add --download to ask {url}")


def lonlat_to_grid(lon, lat):
    return _to_grid.transform(lon, lat)


def grid_to_world(e, n, elev=ORIGIN_ELEV):
    return e - ORIGIN_E, elev - ORIGIN_ELEV, ORIGIN_N - n


def lonlat_to_world(lon, lat, elev=ORIGIN_ELEV):
    return grid_to_world(*lonlat_to_grid(lon, lat), elev)


def campus_lonlat_bounds():
    """(west, south, east, north) box that contains the whole campus rectangle."""
    corners = [
        _to_lonlat.transform(e, n)
        for e in (CAMPUS["min_e"], CAMPUS["max_e"])
        for n in (CAMPUS["min_n"], CAMPUS["max_n"])
    ]
    lons, lats = zip(*corners)
    return min(lons), min(lats), max(lons), max(lats)
