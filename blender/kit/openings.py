"""Cuts the holes that people walk through out of a finished near model. web/src/interiors draws the frames, doors
and rooms behind them, and data/build_interiors.py lists the holes in data/osm/openings.json."""
import json
import math

import numpy as np

from .city import ROOT, inside, newell

FILE = ROOT / "data/osm/openings.json"
INSIDE = 3.0  # Holes for public doors reach this far in, because many entrances are set back.
HEAD = 2.1  # Whatever hangs higher than this over the way, such as a canopy, stays.


def cut(building):
    """Removes everything inside each opening. Returns [x, z, depth] for each public door it cut, where depth is
    how far the modelled wall stands behind the City wall, and what metal the windows there are framed in,
    or most windows of the building if there are none. The metal is left out when nothing has metal frames."""
    rows = json.loads(FILE.read_text()) if FILE.exists() else []
    city = np.array([p for f in building.faces for p in f])
    lo, hi = city.min(0) - 1.5, city.max(0) + 1.5
    doors = []
    for o in rows:
        if not (lo[0] < o["x"] < hi[0] and lo[2] < o["z"] < hi[2] and lo[1] < o["y"] < hi[1]):
            continue
        faces, seen, metals = [], {}, {}
        for face in building.mesh.faces:
            kept = _outside(face, o)
            faces += [face] if kept is None else kept
            if kept is not None and o["kind"] == "door":
                _look(face[1], o, seen)
                if face[0] in building.frames:
                    metals[face[0]] = metals.get(face[0], 0) + newell(face[1])[1] - sum(newell(k[1])[1] for k in kept)
        building.mesh.faces = faces
        if seen:
            choice = metals or building.frames
            frame = [m for m in sorted(choice, key=choice.get, reverse=True) if m.startswith("metal#")][:1]
            doors.append([o["x"], o["z"], round(sorted(seen.values())[len(seen) // 2], 1) + 0.0, *frame])
    return doors


def _look(points, o, seen):
    """Looks at the hole from outside through an even grid and keeps, for each spot, how far behind the door's place
    the first surface stands. Walls hidden further in never count, nor do low walls in front: it starts 1.2 m up."""
    normal, _ = newell(points)
    if normal[0] * o["ax"] + normal[2] * o["az"] < 0.9:
        return
    flat = [_local(o, p[0], p[2]) for p in points]
    (a0, d0), *_, (a1, d1) = sorted(flat)
    if a1 - a0 < 1e-3:
        return
    ring = [(a, p[1]) for (a, _), p in zip(flat, points)]
    for i in range(9):
        across = (i - 4) / 9 * o["width"]
        for j in range(4, 9):
            if inside(ring, across, o["y"] + (j + 0.5) / 9 * o["height"]):
                depth = -(d0 + (d1 - d0) * (across - a0) / (a1 - a0))
                seen[i, j] = min(depth, seen.get((i, j), math.inf))


def _local(o, x, z):
    """Metres to the right, seen from outside, and metres outwards."""
    dx, dz = x - o["x"], z - o["z"]
    return dx * o["az"] - dz * o["ax"], dx * o["ax"] + dz * o["az"]


def _outside(face, o):
    """The pieces of a face outside the box, or None when they do not meet."""
    material, points, uvs, edge, dirt, rnd, normals, body = face
    reach = o["width"] / 2 + INSIDE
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
    for axis, limit, sign in ((0, -o["width"] / 2, -1), (0, o["width"] / 2, 1), (1, -max(o["depth"] / 2, INSIDE if o["kind"] == "door" else 0), -1), (1, o["depth"] / 2, 1), (2, low, -1), (2, high, 1)):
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
