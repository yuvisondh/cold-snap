"""Something to stand on over the lower storeys of Murray Fraser Hall and Professional Faculties, and something that holds
people back at its rim -> data/city/plaza.json, in world metres.

The survey lies under the round plaza and the terrace beside it only near the mapped walks; along their rims the ground
drops into the sunken courts. The models draw the paving there, and this is the same paving for the feet, 1 cm lower,
facing up. The upright faces are the walls, parapets and railings that the model draws on the rim, as one invisible
barrier: the City's shapes have none of them. {"v": [x, y, z, ...], "i": [a, b, c, ...]}. Run it again after a change to
the paving, EDGE, OPEN or TERRACE in the scripts of the two buildings.
"""
import importlib.util
import json
import math
import sys
from pathlib import Path

import shapely

HERE = Path(__file__).parent
OUT = HERE / "city" / "plaza.json"
BLENDER = HERE.parent / "blender"
# From below the paving to the top of the railings. Nobody can jump that high: 0.46 m, and 0.35 m more for a step.
BARRIER = (-0.3, 1.3)


class Paving:
    """Stands in for the building and its mesh, and keeps only the paving."""
    level = 0

    def __init__(self, materials):
        self.mesh, self.materials, self.faces = self, materials, []

    def face(self, material, points, *_):
        if material in self.materials:
            self.faces.append(points)

    @staticmethod
    def triangulate(points):
        # Some cuts of the outline touch it only in a line, or fold back along one.
        shapes = [s for s in shapely.get_parts(shapely.make_valid(shapely.Polygon(points))) if s.area > 1e-4]
        parts = [shapely.orient_polygons(t) for s in shapes for t in shapely.constrained_delaunay_triangles(s).geoms]
        return [[min(range(len(points)), key=lambda i: math.dist(points[i], p)) for p in t.exterior.coords[:3]] for t in parts]


def model(name):
    sys.path.insert(0, str(BLENDER))
    spec = importlib.util.spec_from_file_location(f"building_{name}", BLENDER / "buildings" / name / "build.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def closed(hall, terrace):
    """Lines along the rim where the model stops people, outside on the right: every side that is not OPEN."""
    n = len(hall.EDGE)
    lines = [[terrace[5], hall.EDGE[19]], [terrace[3], terrace[4]]]  # The two short sides of the terrace beside the bridge.
    for side in hall.OPEN:
        line = [hall.EDGE[(side + 1) % n]]
        while (side + 1) % n not in hall.OPEN:
            side += 1
            line.append(hall.EDGE[(side + 1) % n])
        if len(line) > 1:
            lines.append(line)
    return lines


def floor():
    hall, (terrace, height) = model("MFH"), model("PF").TERRACE
    paving = Paving((hall.PAVER, hall.BAND))
    hall.plaza(paving)
    faces = [[(x, y - 0.01, z) for x, y, z in face] for face in paving.faces]
    faces += [[(terrace[i][0], height - 0.01, terrace[i][1]) for i in t] for t in paving.triangulate([(x, -z) for x, z in terrace])]
    for line in closed(hall, terrace):
        ring = hall.ledge(hall.dotted(line))
        for (ax, az), (cx, cz) in zip(ring, ring[1:] + ring[:1]):
            (a0, a1), (c0, c1) = ([hall.paving_at(x, z) + h for h in BARRIER] for x, z in ((ax, az), (cx, cz)))
            faces += [[(ax, a0, az), (cx, c0, cz), (cx, c1, cz)], [(ax, a0, az), (cx, c1, cz), (ax, a1, az)]]
    corners, index = {}, []
    for face in faces:
        a, b, c = (corners.setdefault(tuple(round(v, 2) for v in p), len(corners)) for p in face)
        if len({a, b, c}) == 3:
            index += [a, b, c]
    return {"v": [v for p in corners for v in p], "i": index}


def main():
    plaza = floor()
    OUT.write_text(json.dumps(plaza, separators=(",", ":")) + "\n")
    print(f"plaza.json: {len(plaza['i']) // 3} triangles, {OUT.stat().st_size / 1000:.0f} KB")


if __name__ == "__main__":
    main()
