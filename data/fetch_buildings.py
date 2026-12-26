"""City of Calgary 3D buildings -> data/city/buildings.json, in world metres.

The City stores each building as a text GEOMETRYCOLLECTION whose parts are the
outlines of planar faces (roof planes and walls), in lon/lat with real elevations.
"""
import json
import re
from pathlib import Path

import requests

from geo import CAMPUS, lonlat_to_grid, grid_to_world

URL = "https://data.calgary.ca/resource/cchr-krqg.json"
OUT = Path(__file__).parent / "city" / "buildings.json"
FACE = re.compile(r"MULTILINESTRING Z \((\(.*?\))\)")
SEGMENT = re.compile(r"\(([^()]*)\)")


def parse_faces(wkt):
    """Each face as a list of (lon, lat, z), in drawing order, without the repeated last point."""
    faces = []
    for part in FACE.findall(wkt):
        ring = []
        for segment in SEGMENT.findall(part):
            start = segment.split(",")[0].split()
            ring.append(tuple(float(v) for v in start))
        if len(ring) >= 3:
            faces.append(ring)
    return faces


def fetch():
    where = (
        f"rooftop_elev_x::number between {CAMPUS['min_e']} and {CAMPUS['max_e']} "
        f"and rooftop_elev_y::number between {CAMPUS['min_n']} and {CAMPUS['max_n']} "
        "and stage='CONSTRUCTED'"
    )
    response = requests.get(URL, params={"$where": where, "$limit": 5000, "$order": "struct_id"}, timeout=50)
    response.raise_for_status()
    return response.json()


def convert(row):
    faces = []
    for ring in parse_faces(row["polygon"]):
        points = [grid_to_world(*lonlat_to_grid(lon, lat), z) for lon, lat, z in ring]
        faces.append([[round(v, 2) for v in p] for p in points])
    return {
        "id": row["struct_id"],
        "name": row.get("place_name"),
        "height": float(row["height_max"]),
        "ground": float(row["grd_elev_min_z"]),
        "top": [float(row[f"rooftop_elev_{axis}"]) for axis in "xyz"],
        "footprint_area": float(row["footprint_area"]),
        "faces": faces,
    }


def main():
    buildings = [convert(row) for row in fetch()]
    OUT.parent.mkdir(exist_ok=True)
    OUT.write_text(json.dumps(buildings, separators=(",", ":")) + "\n")
    print(f"{len(buildings)} buildings, {sum(len(b['faces']) for b in buildings)} faces, {OUT.stat().st_size / 1e6:.1f} MB")


if __name__ == "__main__":
    main()
