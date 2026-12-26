"""Makes campus.json, the small 2D map the page draws before anything else loads.

    uv run --python 3.13 --with-requirements data/requirements.txt python web/src/ui/map/build.py

Input: the City of Calgary building shapes and surfaces already in data/city/.
Output: SVG path strings in half metres, so the browser can draw them with Path2D and no parsing code.
"""
import json
from collections import defaultdict
from pathlib import Path

from shapely import make_valid, set_precision
from shapely.geometry import Polygon
from shapely.ops import unary_union

ROOT = Path(__file__).resolve().parents[4]
OUT = Path(__file__).with_name("campus.json")
UNIT = 0.5
GROUPS = {"road": ["road"], "parking": ["paved"], "walk": ["sidewalk", "path", "concrete", "gravel"]}


def polygons(shape):
    parts = getattr(shape, "geoms", [shape])
    return [p for part in parts for p in (polygons(part) if hasattr(part, "geoms") else [part]) if p.geom_type == "Polygon"]


def path(shape, tolerance, smallest):
    """One path string: absolute start of each ring, then relative steps."""
    out = []
    for polygon in polygons(set_precision(shape.simplify(tolerance), UNIT)):
        if polygon.area < smallest:
            continue
        for ring in [polygon.exterior, *[r for r in polygon.interiors if Polygon(r).area > smallest]]:
            points = [(round(x / UNIT), round(z / UNIT)) for x, z in ring.coords[:-1]]
            steps = [f"{b[0] - a[0]} {b[1] - a[1]}" for a, b in zip(points, points[1:])]
            out.append(f"M{points[0][0]} {points[0][1]}l" + " ".join(steps).replace(" -", "-") + "z")
    return "".join(out)


def main():
    buildings = json.loads((ROOT / "data/city/buildings.json").read_text())
    surfaces = json.loads((ROOT / "data/city/surfaces.json").read_text())
    places = json.loads((ROOT / "data/campus/places.json").read_text())
    on_campus = {shape for place in places for shape in place["shapes"]}

    footprints = {}
    for b in buildings:
        flat = [make_valid(Polygon([(x, z) for x, _, z in face])) for face in b["faces"] if len(face) > 2]
        footprints[b["id"]] = unary_union([f for f in flat if f.area > 0.01]).buffer(0.15).buffer(-0.15)

    grouped = defaultdict(list)
    for s in surfaces:
        for name, kinds in GROUPS.items():
            if s["kind"] in kinds:
                grouped[name].append(make_valid(Polygon(s["rings"][0], s["rings"][1:])))
    ground = {name: unary_union(shapes) for name, shapes in grouped.items()}

    result = {
        "unit": UNIT,
        **{name: path(ground[name], 0.8, 20) for name in GROUPS},
        "city": path(unary_union([f for i, f in footprints.items() if i not in on_campus]), 0.8, 30),
        "campus": {i: path(footprints[i], 0.5, 4) for i in sorted(on_campus)},
    }
    OUT.write_text(json.dumps(result, separators=(",", ":")) + "\n")
    print({k: len(v) if isinstance(v, str) else len(json.dumps(v)) for k, v in result.items() if k != "unit"}, OUT.stat().st_size)


if __name__ == "__main__":
    main()
