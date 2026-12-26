"""Cuts the holes that people walk through out of a finished near model. The rooms behind them come from
web/src/interiors, and data/build_interiors.py lists the holes in data/osm/openings.json."""
import json
import math

import numpy as np

from .city import ROOT
from .wall import Frame

FILE = ROOT / "data/osm/openings.json"
HEAD = 2.1  # Whatever hangs higher than this over the way, such as a canopy, stays.


def cut(building):
    """Removes everything inside each opening and puts a frame around public doors. Returns how many it cut."""
    rows = json.loads(FILE.read_text()) if FILE.exists() else []
    city = np.array([p for f in building.faces for p in f])
    lo, hi = city.min(0) - 1.5, city.max(0) + 1.5
    done = 0
    for o in rows:
        if not (lo[0] < o["x"] < hi[0] and lo[2] < o["z"] < hi[2] and lo[1] < o["y"] < hi[1]):
            continue
        faces, taken = [], []
        for face in building.mesh.faces:
            kept = _outside(face, o)
            if kept is None:
                faces.append(face)
            else:
                faces += kept
                taken.append(face)
        if taken:
            building.mesh.faces = faces
            done += 1
            if o["kind"] == "door":
                _frame(building, o, taken)
        elif o["kind"] == "door" and _on_wall(building, o):
            building.warnings.append(f"no wall within 1 m of the public door at {o['x']:.1f}, {o['z']:.1f}; tell the interiors module how deep the entrance is")
    return done


def _local(o, x, z):
    """Metres to the right, seen from outside, and metres outwards."""
    dx, dz = x - o["x"], z - o["z"]
    return dx * o["az"] - dz * o["ax"], dx * o["ax"] + dz * o["az"]


def _outside(face, o):
    """The pieces of a face outside the box, or None when they do not meet."""
    material, points, uvs, edge, dirt, rnd, normals, body = face
    reach = o["width"] / 2 + o["depth"]
    if all(abs(p[0] - o["x"]) > reach for p in points) and (min(p[0] for p in points) > o["x"] or max(p[0] for p in points) < o["x"]):
        return None
    if all(abs(p[2] - o["z"]) > reach for p in points) and (min(p[2] for p in points) > o["z"] or max(p[2] for p in points) < o["z"]):
        return None
    low, high = o["y"] + 0.03, o["y"] + o["height"]
    bottom = min(p[1] for p in points)
    if bottom >= high or max(p[1] for p in points) <= low:
        return None
    n = len(points)
    flat = [_local(o, p[0], p[2]) for p in points]
    if bottom > o["y"] + HEAD and max(abs(d) for _, d in flat) > 0.5 and max(d for _, d in flat) - min(d for _, d in flat) > 0.3:
        return None
    each = lambda v: list(v) if isinstance(v, (tuple, list)) else [v] * n
    edge, dirt = each(edge), each(dirt)
    # Corner: across, out, height, then everything that is blended along a cut.
    ring = [np.array([*flat[i], points[i][1], *points[i], *uvs[i], edge[i], dirt[i], *(normals[i] if normals else ())], float) for i in range(n)]
    out = []
    for axis, limit, sign in ((0, -o["width"] / 2, -1), (0, o["width"] / 2, 1), (1, -o["depth"] / 2, -1), (1, o["depth"] / 2, 1), (2, low, -1), (2, high, 1)):
        beyond, ring = _split(ring, axis, limit, sign)
        if len(beyond) > 2:
            out.append(beyond)
        if len(ring) < 3:
            return None
    pieces = []
    for p in out:
        for i in range(1, len(p) - 1, 2):
            part = [p[0], *p[i:i + 3]]
            pieces.append((material, [tuple(c[3:6]) for c in part], [tuple(c[6:8]) for c in part], tuple(c[8] for c in part),
                           tuple(c[9] for c in part), rnd, [tuple(c[10:13]) for c in part] if normals else None, body))
    return pieces


def _split(ring, axis, limit, sign):
    """The part of a convex outline beyond a limit, and the rest."""
    beyond, rest = [], []
    for a, b in zip(ring, ring[1:] + ring[:1]):
        s, t = sign * (a[axis] - limit), sign * (b[axis] - limit)
        if s >= -1e-6:
            beyond.append(a)
        if s <= 1e-6:
            rest.append(a)
        if (s > 1e-6 and t < -1e-6) or (s < -1e-6 and t > 1e-6):
            m = a + (b - a) * (s / (s - t))
            beyond.append(m)
            rest.append(m)
    # Something that only touches the limit has no part beyond it.
    if all(sign * (p[axis] - limit) < 1e-5 for p in beyond):
        beyond = []
    if all(sign * (p[axis] - limit) > -1e-5 for p in rest):
        rest = []
    return beyond, rest


def _frame(building, o, taken):
    """A metal frame as deep as the wall that was cut."""
    depths, colours = {}, {}
    for material, points, *_ in taken:
        (ax, ay, az), (bx, by, bz), (cx, cy, cz) = points[0], points[1], points[2]
        n = np.cross((bx - ax, by - ay, bz - az), (cx - ax, cy - ay, cz - az))
        size = np.linalg.norm(n)
        if size < 1e-6:
            continue
        if material.startswith("metal"):
            colours[material] = colours.get(material, 0) + size
        if (n[0] * o["ax"] + n[2] * o["az"]) / size > 0.7:
            d = round(np.mean([_local(o, p[0], p[2])[1] for p in points]), 2)
            if abs(d) < 1:
                depths[d] = depths.get(d, 0) + size
    if not depths:
        return
    most = max(depths.values())
    broad = [d for d, size in depths.items() if size > 0.15 * most]
    front, back = max(broad) + 0.04, min(min(broad), max(broad) - 0.2) - 0.04
    material = max(colours, key=colours.get) if colours else "metal#3b3f41"
    w, h = o["width"], o["height"]
    right = (o["az"], -o["ax"])
    left = (o["x"] - right[0] * w / 2, o["z"] - right[1] * w / 2)
    spot = Frame(building, [left, (left[0] + right[0] * w, left[1] + right[1] * w)], o["y"])
    for u0, u1, v0, v1 in ((0, 0.07, -0.02, h), (w - 0.07, w, -0.02, h), (0.07, w - 0.07, h - 0.07, h)):
        spot.box(u0 - 0.005, u1 + 0.005, v0, v1 + 0.005, back, front, material, bevel=0.01, back=True)


def _on_wall(building, o):
    """True when the City shape of this building has a wall right there."""
    for face in building.faces:
        xs = [p for p in face if p[1] < o["y"] + 2]
        for a, c in zip(xs, xs[1:]):
            length = math.hypot(c[0] - a[0], c[2] - a[2])
            if length < 0.5:
                continue
            t = ((o["x"] - a[0]) * (c[0] - a[0]) + (o["z"] - a[2]) * (c[2] - a[2])) / length ** 2
            if 0 <= t <= 1 and math.hypot(a[0] + (c[0] - a[0]) * t - o["x"], a[2] + (c[2] - a[2]) * t - o["z"]) < 0.3:
                return True
    return False
