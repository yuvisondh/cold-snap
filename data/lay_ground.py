"""Paving, lawns and ponds newer than the City's survey -> data/osm/surfaces.json, in world metres.

The City mapped the ground before the courts around the student commons, Swann Mall and the Taylor
Quad were rebuilt. The outlines in data/osm/ground.json and the walks in data/osm/paths.json replace
it there. The file has the same shape as data/city/surfaces.json and is painted after it, so later
entries win; its extra kind "grass" removes old paving.

OpenStreetMap data is under the ODbL, see data/osm/LICENSE.md.
"""
import json
from pathlib import Path

import shapely
from shapely import STRtree, make_valid, union_all
from shapely.geometry import LineString, Polygon, box

HERE = Path(__file__).parent
OUT = HERE / "osm" / "surfaces.json"
# Walks without an outline are drawn this wide, and only where people really go.
WALK = 2.2
CORE = box(-560, -420, 420, 420)
# Open ground below storeys that stick out over a door, where the City's shapes have walls down to the
# ground: the two corners at the door, the two outer ones, and the level of the door's floor.
OVERHANGS = [
    ([(-171.9, -125.6), (-167.0, -116.9), (-175.7, -112.0), (-180.6, -120.7)], 4.78),  # Taylor Institute
    ([(-123.6, -141.5), (-128.6, -150.2), (-121.8, -154.1), (-116.9, -145.4)], 5.0),
]
HARD = ("road", "paved", "sidewalk", "concrete", "path")


def read(path):
    return json.loads((HERE / path).read_text())


def shape(rings):
    return make_valid(Polygon(rings[0], rings[1:]))


def pieces(area, least=0.5):
    return [p for p in getattr(area, "geoms", [area]) if isinstance(p, Polygon) and p.area > least]


def outlines(area):
    return [[[[round(x, 2), round(z, 2)] for x, z in r.coords[:-1]] for r in (p.exterior, *p.interiors)] for p in pieces(area)]


def kinds():
    """What lies on the ground, as a list of areas for each kind, with the newest survey on top."""
    layers = [{}, {}]
    for layer, path in zip(layers, ("city/surfaces.json", "osm/surfaces.json")):
        for s in read(path):
            layer.setdefault(s["kind"], []).append(shape(s["rings"]))
    old, new = layers
    top = union_all([a for v in new.values() for a in v])
    shapely.prepare(top)
    # Only the few old shapes under the new ones have to be cut.
    cut = lambda a: pieces(a.difference(top), 0.05) if top.intersects(a) else pieces(a, 0)  # noqa: E731
    return {k: [p for a in old.get(k, []) for p in cut(a)] + new.get(k, []) for k in {**old, **new} if k != "grass"}


def buildings():
    faces = [Polygon([(x, z) for x, _, z in f]) for b in read("city/buildings.json") if "over" not in b for f in b["faces"] if len(f) > 2]
    return union_all([make_valid(f) for f in faces if f.area > 0.05]).buffer(0.05).buffer(-0.05)


def main():
    ground = read("osm/ground.json")
    city = {}
    for s in read("city/surfaces.json"):
        a = shape(s["rings"])
        if a.intersects(CORE):
            city.setdefault(s["kind"], []).append(a.intersection(CORE))
    old = {k: union_all(v) for k, v in city.items()}
    roads = old["road"].union(old["paved"])
    built = buildings().intersection(CORE)

    area = lambda name: union_all([shape(r) for r in ground[name]])  # noqa: E731
    ponds, planted = area("ponds"), union_all([area("lawns"), area("beds"), area("prairie")])
    pavers = union_all([shape(p["rings"]) for p in ground["pavers"]]).difference(roads)
    walks = area("walks").difference(roads)
    # The two surveys leave narrow gaps between paving and walls or curbs that are paving in reality.
    paved = pavers.union(walks)
    known = built.union(roads).union(old["sidewalk"])
    gaps = paved.union(known.intersection(paved.buffer(3))).buffer(0.7, join_style="mitre").buffer(-0.7, join_style="mitre")
    pavers = pavers.union(gaps.difference(known).difference(paved).difference(planted).difference(ponds).buffer(0.01))
    paved = pavers.union(walks)

    # Everything the new outlines cover, a little beyond their edge so that no thin rest of an old walk stays.
    new = paved.union(ponds).union(planted.intersection(paved.convex_hull)).buffer(0.8).buffer(-0.4).difference(roads).difference(old["sidewalk"].difference(paved.buffer(-0.3)).intersection(roads.buffer(2.5)))

    nodes = read("osm/paths.json")["nodes"]
    hard = union_all([old[k] for k in HARD]).difference(new).union(paved).union(built).union(ponds)
    parts = pieces(hard, 0)
    tree = STRtree(parts)
    missing = []
    for e in read("osm/paths.json")["edges"]:
        if e["kind"] != "outdoor" or e["on"] not in ("path", "plaza", "sidewalk") or e.get("layer") or e.get("up"):
            continue
        a, b = nodes[e["a"]], nodes[e["b"]]
        line = LineString([(a["x"], a["z"]), *e.get("pts", []), (b["x"], b["z"])])
        if not CORE.contains(line):
            continue
        for i in tree.query(line, predicate="intersects"):
            line = line.difference(parts[i])
        if line.length > 1.5:
            # Reaching a little into the paving at both ends leaves no notch there.
            missing.append(line.buffer(WALK / 2, cap_style="square"))
    lines = union_all(missing).difference(hard)
    lines = union_all([p for p in pieces(lines, 2) if p.buffer(-0.5).area > 1])

    out = [{"kind": "grass", "rings": r} for r in outlines(new)]
    out += [{"kind": "concrete", "pavers": True, "rings": r} for r in outlines(pavers.simplify(0.03))]
    out += [{"kind": "concrete", "rings": r} for r in outlines(walks.difference(pavers).simplify(0.03)) + outlines(lines.simplify(0.05))]
    out += [{"kind": "concrete", "rings": r} for ring, _ in OVERHANGS for r in outlines(Polygon(ring).buffer(0.4))]
    out += [{"kind": "water", "rings": r} for r in outlines(ponds)]
    OUT.write_text(json.dumps(out, separators=(",", ":")) + "\n")
    print(f"{OUT.name}: {OUT.stat().st_size / 1e3:.0f} kB, pavers {pavers.area:.0f} m2, walks {walks.area:.0f} m2, {lines.area:.0f} m2 more in lines, ponds {ponds.area:.0f} m2")


if __name__ == "__main__":
    main()
