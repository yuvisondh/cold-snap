"""Writes outlines.json: where each building stands.

Only City of Calgary open data goes in (see ASSETS.md). Run from the repository root:
uv run --python 3.13 --with-requirements data/requirements.txt python web/src/nav/outlines.py
"""
import json
from pathlib import Path

from shapely.geometry import Polygon
from shapely.ops import unary_union

ROOT = Path(__file__).resolve().parents[3]


def footprint(building):
    faces = [Polygon([(x, z) for x, _, z in face]) for face in building["faces"]]
    return unary_union([f.buffer(0) for f in faces if f.area > 0.01])


buildings = {b["id"]: b for b in json.loads((ROOT / "data/city/buildings.json").read_text())}
places = json.loads((ROOT / "data/campus/places.json").read_text())

wanted = sorted({shape for place in places for shape in place["shapes"]}, key=int)
prints = {shape: footprint(buildings[shape]) for shape in wanted}

outlines = {}
for shape, area in prints.items():
    # Close hairline gaps between roof pieces, then drop corners under a metre.
    solid = area.buffer(0.3).buffer(-0.3).simplify(1.0)
    parts = [p for p in getattr(solid, "geoms", [solid]) if p.area > 5]
    outlines[shape] = [[[round(x, 1), round(z, 1)] for x, z in p.exterior.coords[:-1]] for p in parts]

target = Path(__file__).with_name("outlines.json")
target.write_text(json.dumps(outlines, separators=(",", ":")) + "\n")
print(f"{len(outlines)} shapes, {sum(len(r) for o in outlines.values() for r in o)} corners, "
      f"{target.stat().st_size} bytes")
