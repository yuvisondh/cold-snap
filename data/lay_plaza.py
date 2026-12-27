"""Something to stand on over the lower storey of Murray Fraser Hall -> data/city/plaza.json, in world metres.

The survey lies under the round plaza only near the mapped walks; along its rim the ground drops into the sunken courts.
The model draws the paving there, and this is the same paving for the feet: the faces of plaza() in the building's
script, 1 cm lower. {"v": [x, y, z, ...], "i": [a, b, c, ...]}, all facing up. Run it again after a change to plaza().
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


def model():
    sys.path.insert(0, str(BLENDER))
    spec = importlib.util.spec_from_file_location("murray_fraser_hall", BLENDER / "buildings" / "MFH" / "build.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def floor():
    hall = model()
    paving = Paving((hall.PAVER, hall.BAND))
    hall.plaza(paving)
    corners, index = {}, []
    for face in paving.faces:
        a, b, c = (corners.setdefault((round(x, 2), round(y - 0.01, 2), round(z, 2)), len(corners)) for x, y, z in face)
        if len({a, b, c}) == 3:
            index += [a, b, c]
    return {"v": [round(v, 2) for p in corners for v in p], "i": index}


def main():
    plaza = floor()
    OUT.write_text(json.dumps(plaza, separators=(",", ":")) + "\n")
    print(f"plaza.json: {len(plaza['i']) // 3} triangles, {OUT.stat().st_size / 1000:.0f} KB")


if __name__ == "__main__":
    main()
