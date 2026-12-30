"""City of Calgary impervious surfaces -> data/city/surfaces.json, in world metres.

Roads, sidewalks, paths, parking, gravel and water. Everything else on the ground is
grass or planting. Buildings are skipped: fetch_buildings.py has them in 3D.
"""
import json
from pathlib import Path

import requests
from shapely import make_valid, transform
from shapely.geometry import Polygon, box, shape

from geo import CAMPUS, ORIGIN_E, ORIGIN_N, ask_first, lonlat_to_grid

URL = "https://data.calgary.ca/resource/rgsu-3v7u.json"
SECTIONS = ("2524025", "3024015", "3124015", "3624025")
OUT = Path(__file__).parent / "city" / "surfaces.json"

KINDS = {
    "Roads Paved": "road",
    "Curb Gutter Sidewalk": "sidewalk",
    "Concrete Pad": "concrete",
    "Pathways Paved": "path",
    "Paved Areas Or Paved Parking Lots (Not Roads)": "paved",
    "Paved Driveway": "paved",
    "Paved Parking Pad": "paved",
    "Concrete Driveway": "concrete",
    "Concrete Parking Pad": "concrete",
    "Gravel Parking Pad": "gravel",
    "Gravel Driveway": "gravel",
    "Roads Gravel Or Gravel Areas": "gravel",
    "Pathways Shale Gravel Other": "gravel",
    "Playground Areas In Parks": "gravel",
    "Ball Diamond Shale Infield Outline": "gravel",
    "Lakes Ponds": "water",
    "Watercourse": "water",
}


def fetch():
    ask_first(URL)
    quoted = lambda values: ",".join(f"'{v}'" for v in values)  # noqa: E731
    where = f"ats_sectno in ({quoted(SECTIONS)}) and surface_desc in ({quoted(KINDS)})"
    params = {"$select": "surface_desc,multipolygon", "$where": where, "$limit": 50000}
    response = requests.get(URL, params=params, timeout=100)
    response.raise_for_status()
    return response.json()


def ring(coords):
    """World x and z, without the repeated last point."""
    return [[round(e - ORIGIN_E, 2), round(ORIGIN_N - n, 2)] for e, n in coords[:-1]]


def main():
    campus = box(CAMPUS["min_e"], CAMPUS["min_n"], CAMPUS["max_e"], CAMPUS["max_n"])
    surfaces = []
    for row in fetch():
        area = transform(shape(row["multipolygon"]), lonlat_to_grid, interleaved=False)
        area = make_valid(area).intersection(campus).simplify(0.05)
        for part in getattr(area, "geoms", [area]):
            if isinstance(part, Polygon) and part.area > 0.5:
                rings = [ring(r.coords) for r in (part.exterior, *part.interiors)]
                surfaces.append({"kind": KINDS[row["surface_desc"]], "rings": rings})
    surfaces.sort(key=lambda s: (s["kind"], s["rings"][0][0]))
    OUT.write_text(json.dumps(surfaces, separators=(",", ":")) + "\n")
    print(f"{len(surfaces)} surfaces, {OUT.stat().st_size / 1e6:.1f} MB")


if __name__ == "__main__":
    main()
