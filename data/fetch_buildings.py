"""City of Calgary 3D buildings -> data/city/buildings.json, in world metres.

The City stores each building as a text GEOMETRYCOLLECTION whose parts are the
outlines of planar faces (roof planes and walls), in lon/lat with real elevations.
"""
import json
import re
from pathlib import Path

import numpy as np
import requests
from shapely import make_valid
from shapely.geometry import Polygon

from geo import CAMPUS, ask_first, lonlat_to_grid, grid_to_world

URL = "https://data.calgary.ca/resource/cchr-krqg.json"
OUT = Path(__file__).parent / "city" / "buildings.json"
FACE = re.compile(r"MULTILINESTRING Z \((\(.*?\))\)")
SEGMENT = re.compile(r"\(([^()]*)\)")
# Shapes the City draws with walls down to the street although only a bridge hangs there, and the floor of that bridge.
# The library's is the second storey of both its buildings, as in their models.
OVER = {"2675945": 6.15}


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
    ask_first(URL)
    where = (
        f"rooftop_elev_x::number between {CAMPUS['min_e']} and {CAMPUS['max_e']} "
        f"and rooftop_elev_y::number between {CAMPUS['min_n']} and {CAMPUS['max_n']} "
    )
    response = requests.get(URL, params={"$where": where, "$limit": 5000, "$order": "struct_id"}, timeout=50)
    response.raise_for_status()
    return response.json()


def normal(face):
    """Unit direction the face points in (Newell's method). Zero for a face with no area."""
    a, b = np.array(face), np.roll(face, -1, axis=0)
    n = np.cross(a, b).sum(axis=0)
    length = np.linalg.norm(n)
    return n / length if length > 1e-6 else n * 0


def point_inside(face, n):
    """A point well inside the face, and the two axes it is widest along."""
    drop = int(np.argmax(abs(n)))
    u, v = [i for i in range(3) if i != drop]
    flat = make_valid(Polygon([(p[u], p[v]) for p in face])).representative_point()
    point = np.zeros(3)
    point[u], point[v] = flat.x, flat.y
    origin = np.mean(face, axis=0)
    point[drop] = origin[drop] - (n[u] * (flat.x - origin[u]) + n[v] * (flat.y - origin[v])) / n[drop]
    return point, u, v


def face_outwards(faces):
    """
    Turn every face to point into open air. The City draws most of them inside out, some buildings half and half.
    A point is outside when a ray from it crosses the shape an even number of times. Rays go up, because the shapes
    have no floors. Five rays vote on each face.
    """
    faces = [f for f in faces if normal(f).any()]
    normals = np.array([normal(f) for f in faces])
    middles = [point_inside(f, n) for f, n in zip(faces, normals)]
    tilts = np.random.default_rng(1).uniform(-0.5, 0.5, (5, 3)) + (0, 1, 0)
    rays = np.repeat(tilts, len(faces), axis=0)
    starts = np.tile([m[0] for m in middles], (5, 1)) + np.tile(normals, (5, 1)) * 0.02
    crossings = np.zeros(len(rays), int)
    for face, n, (middle, u, v) in zip(faces, normals, middles):
        with np.errstate(divide="ignore", invalid="ignore"):
            t = ((middle - starts) @ n) / (rays @ n)
            hit = starts + rays * t[:, None]
            inside = np.zeros(len(rays), bool)
            for a, b in zip(face, face[1:] + face[:1]):
                spans = (a[v] > hit[:, v]) != (b[v] > hit[:, v])
                inside ^= spans & (hit[:, u] < (b[u] - a[u]) * (hit[:, v] - a[v]) / (b[v] - a[v]) + a[u])
        crossings += (t > 0) & inside
    inward = (crossings.reshape(5, -1) % 2).sum(axis=0) >= 3
    return [f[::-1] if flip else f for f, flip in zip(faces, inward)]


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
        "faces": face_outwards(faces),
        **({"over": OVER[row["struct_id"]]} if row["struct_id"] in OVER else {}),
    }


def main():
    buildings = [convert(row) for row in fetch()]
    OUT.parent.mkdir(exist_ok=True)
    OUT.write_text(json.dumps(buildings, separators=(",", ":")) + "\n")
    print(f"{len(buildings)} buildings, {sum(len(b['faces']) for b in buildings)} faces, {OUT.stat().st_size / 1e6:.1f} MB")


if __name__ == "__main__":
    main()
