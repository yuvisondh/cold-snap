"""Open ground below storeys that stick out, bridges and set-back walls -> data/city/porches.json.

The City's outlines are roofs, so the ground under a colonnade or over a porch counts as inside. The finished
building models know where the walls really are. Run after `npm run models` and `node data/cut_models.mjs`,
whenever a ground floor changes. Each row: outline of open ground.
"""
import json
from pathlib import Path

import shapely
from shapely import STRtree, make_valid, union_all
from shapely.geometry import LineString, Point, Polygon, box

import lay_ground
from fetch_streets import terrain

HERE = Path(__file__).parent
OUT = HERE / "city" / "porches.json"
# Nobody walks through gaps narrower than this between two walls, and models leave none wider in a closed wall except doors.
GAP = 2.0
# Lower than this the City's "roof" is a deck or a terrace, solid down to the ground.
HEADROOM = 2.2
# No porch is this large: a room was entered through a gap in its walls.
ROOM = 900


def parts(area):
    return [p for p in getattr(area, "geoms", [area]) if isinstance(p, Polygon) and not p.is_empty]


def thick(lines, wide):
    return shapely.simplify(union_all(shapely.buffer(lines, wide, quad_segs=1)), 0.04)


def decks(height):
    low, high = [], []
    for b in lay_ground.read("city/buildings.json"):
        for f in b["faces"]:
            top = Polygon([(x, z) for x, _, z in f])
            if top.area > 0.5:
                (low if max(y for _, y, _ in f) < height(top.centroid.x, top.centroid.y) + HEADROOM else high).append(make_valid(top))
    # Some shapes also have a floor.
    return union_all(low).buffer(0.1).buffer(-0.1).difference(union_all(high))


def main():
    cut = json.loads((HERE / "raw" / "walls.json").read_text())
    lines = shapely.linestrings([[(a, b), (c, d)] for v in cut.values() for a, b, c, d in v])
    tree = STRtree(lines)
    height = terrain()
    roofs = lay_ground.buildings().difference(decks(height))
    plugs = []
    fronts, backs = (union_all([Point(d["x"] + d["ax"] * o, d["z"] + d["az"] * o) for d in lay_ground.public_doors()]) for o in (0.8, -1))
    for d in json.loads((HERE / "osm" / "openings.json").read_text()):
        # A corridor under a covered walk has its openings below the ground.
        if d["y"] + d["height"] < height(d["x"], d["z"]) + 0.5:
            continue
        half = d["width"] / 2 + 0.7
        plugs += [LineString([(d["x"] - d["az"] * s - d["ax"] * o, d["z"] + d["ax"] * s - d["az"] * o) for s in (-half, half)]).buffer(0.1) for o in (0, 0.25, 0.5)]
    doors = STRtree(plugs)
    open_ground = []
    for name, own in cut.items():
        if len(own) < 20:
            continue
        # Neighbours count too: joined buildings leave out the wall between them.
        block = box(*shapely.total_bounds(shapely.linestrings([[(a, b), (c, d)] for a, b, c, d in own]))).buffer(6, join_style="mitre")
        walls = thick(lines[tree.query(block, "intersects")], 0.08)
        # Columns and posts stand in open ground.
        walls = union_all([p for p in parts(walls) if max(p.bounds[2] - p.bounds[0], p.bounds[3] - p.bounds[1]) > 1.6])
        walls = union_all([walls, *[plugs[i] for i in doors.query(block, "intersects")]])
        roof = roofs.intersection(block)
        free = block.difference(walls.buffer(GAP / 2, quad_segs=2))
        outside = union_all([p for p in parts(free) if p.difference(roof).area > 1])
        reached = outside.buffer(GAP / 2 + 0.1, quad_segs=2).difference(walls)
        reached = union_all([p for p in parts(reached) if p.intersects(outside)])
        for p in parts(reached.intersection(roof).buffer(-0.2).buffer(0.2)):
            near = tree.query(p.buffer(1), "intersects")
            if p.area < 1.5 or not len(near):  # Without a wall in sight nobody has modelled what stands here.
                continue
            # A room of a neighbour without a model of its own has edges that are neither wall nor roof edge.
            loose = p.exterior.difference(union_all([thick(lines[near], 0.5), roof.boundary.buffer(0.6)]))
            print(f"{name:12} {p.area:6.0f} m2 at {p.centroid.x:.0f}, {p.centroid.y:.0f}, loose edge {loose.length / p.length:.2f}", flush=True)
            at_door = p.intersects(fronts)
            if (at_door or loose.length < 0.3 * p.length and not p.intersects(backs)) and p.area < ROOM:
                open_ground.append(p)
    whole = union_all(open_ground).buffer(0.15, join_style="mitre").buffer(-0.05, join_style="mitre").simplify(0.08)
    OUT.write_text(json.dumps([[[round(x, 2), round(z, 2)] for x, z in p.exterior.coords[:-1]] for p in parts(whole) if p.area > 1.5], separators=(",", ":")) + "\n")
    print(f"{OUT.name}: {len(parts(whole))} places, {whole.area:.0f} m2")


if __name__ == "__main__":
    main()
