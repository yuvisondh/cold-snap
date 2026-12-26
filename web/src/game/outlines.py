"""Writes outlines.json: where each building stands and where a race from it starts.

Only City of Calgary open data goes in (see ASSETS.md). Run from the repository root:
uv run --python 3.13 --with-requirements data/requirements.txt python web/src/game/outlines.py
"""
import json
from pathlib import Path

from shapely.geometry import Point, Polygon, box
from shapely.ops import unary_union
from shapely.strtree import STRtree

ROOT = Path(__file__).resolve().parents[3]
# Extra metres a start may be away for being on each kind of ground: walkways first, then other paving.
GROUND = {"sidewalk": 0, "path": 0, "paved": 40, "concrete": 60}
UNPAVED = 1000


def footprint(building):
    faces = [Polygon([(x, z) for x, _, z in face]) for face in building["faces"]]
    return unary_union([f.buffer(0) for f in faces if f.area > 0.01])


buildings = {b["id"]: b for b in json.loads((ROOT / "data/city/buildings.json").read_text())}
places = json.loads((ROOT / "data/campus/places.json").read_text())
surfaces = json.loads((ROOT / "data/city/surfaces.json").read_text())

wanted = sorted({shape for place in places for shape in place["shapes"]}, key=int)
prints = {shape: footprint(buildings[shape]) for shape in wanted}
walls = [footprint(b) for b in buildings.values()]
wall_tree = STRtree(walls)
walkable = [s for s in surfaces if s["kind"] in GROUND]
paved = [Polygon(s["rings"][0], s["rings"][1:]).buffer(0) for s in walkable]
paved_tree = STRtree(paved)
# Ground you can walk to from Swann Mall through gaps at least 2 m wide: leaves out closed courtyards.
blocked = unary_union([w.buffer(1) for w in walls])
open_ground = next(p for p in box(-1248, -744, 600, 848).difference(blocked).geoms if p.contains(Point(60, -20)))

outlines = {}
for shape, area in prints.items():
    # Close hairline gaps between roof pieces, then drop corners under a metre.
    solid = area.buffer(0.3).buffer(-0.3).simplify(1.0)
    parts = [p for p in getattr(solid, "geoms", [solid]) if p.area > 5]
    outlines[shape] = [[[round(x, 1), round(z, 1)] for x, z in p.exterior.coords[:-1]] for p in parts]


def start_beside(place):
    """A spot 5 m from the walls, clear of other buildings, paved if possible, nearest mid-campus."""
    here = Point(place["x"], place["z"])
    # Buildings that share one shape each keep their own part of the wall.
    sharing = [p for p in places if set(p["shapes"]) & set(place["shapes"])]
    ring = unary_union([prints[s] for s in place["shapes"]]).buffer(5).boundary
    best = None
    for step in range(int(ring.length)):
        spot = ring.interpolate(step)
        if min(sharing, key=lambda p: spot.distance(Point(p["x"], p["z"]))) is not place:
            continue
        if any(walls[i].distance(spot) < 3 for i in wall_tree.query(spot.buffer(3))):
            continue
        if not open_ground.contains(spot):
            continue
        under = [GROUND[walkable[i]["kind"]] for i in paved_tree.query(spot) if paved[i].contains(spot.buffer(0.7))]
        score = spot.distance(Point(0, 0)) + 0.5 * spot.distance(here) + min(under, default=UNPAVED)
        if best is None or score < best[0]:
            best = (score, [round(spot.x, 1), round(spot.y, 1)])
    return best[1]


starts = {place["id"]: start_beside(place) for place in places}
out = {"outlines": outlines, "starts": starts}
target = Path(__file__).with_name("outlines.json")
target.write_text(json.dumps(out, separators=(",", ":")) + "\n")
print(f"{len(outlines)} shapes, {sum(len(r) for o in outlines.values() for r in o)} corners, "
      f"{target.stat().st_size} bytes")
