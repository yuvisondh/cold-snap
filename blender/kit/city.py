"""City of Calgary shapes and ground heights, and the clean blocks made from them.

Plan points are (x, z) in world metres: +x east, +z south, the same numbers as in the
City files and the `at=` option of qa/shot.mjs. Outlines run anticlockwise on a map with
north up, so walking along one keeps the building on your left and each wall reads
left to right when you stand outside.
"""
import json
import math
from array import array
from functools import lru_cache
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


@lru_cache(None)
def shapes():
    return {b["id"]: b["faces"] for b in json.loads((ROOT / "data/city/buildings.json").read_text())}


@lru_cache(None)
def _terrain():
    meta = json.loads((ROOT / "data/city/terrain.json").read_text())
    heights = array("H", (ROOT / "data/city/terrain.bin").read_bytes())
    return meta, heights


def ground_at(x, z):
    """Height of the ground, the same way web/src/world/terrain.ts reads it."""
    meta, heights = _terrain()
    cols, rows = meta["cols"], meta["rows"]
    col, row = (x - meta["x"]) / meta["cell"], (z - meta["z"]) / meta["cell"]
    c, r = math.floor(col), math.floor(row)
    u, v = col - c, row - r

    def cell(cc, rr):
        i = min(max(rr, 0), rows - 1) * cols + min(max(cc, 0), cols - 1)
        return heights[i] * meta["scale"] + meta["base"]

    return ((cell(c, r) * (1 - u) + cell(c + 1, r) * u) * (1 - v)
            + (cell(c, r + 1) * (1 - u) + cell(c + 1, r + 1) * u) * v)


def newell(face):
    """Unit normal and area of a flat face of (x, y, z) points."""
    nx = ny = nz = 0.0
    for (ax, ay, az), (bx, by, bz) in zip(face, face[1:] + face[:1]):
        nx += (ay - by) * (az + bz)
        ny += (az - bz) * (ax + bx)
        nz += (ax - bx) * (ay + by)
    length = math.sqrt(nx * nx + ny * ny + nz * nz)
    return ((nx / length, ny / length, nz / length), length / 2) if length > 1e-9 else ((0, 0, 0), 0.0)


# --- plan geometry -----------------------------------------------------------------------

def area(outline):
    """Positive when the outline runs anticlockwise on a map (north up)."""
    return sum(bx * az - ax * bz for (ax, az), (bx, bz) in zip(outline, outline[1:] + outline[:1])) / 2


def inside(outline, x, z):
    hit = False
    for (ax, az), (bx, bz) in zip(outline, outline[1:] + outline[:1]):
        if (az > z) != (bz > z) and x < (bx - ax) * (z - az) / (bz - az) + ax:
            hit = not hit
    return hit


def offset(outline, distance):
    """Moves every edge outwards (negative: inwards). `distance` is a number or one per edge."""
    n = len(outline)
    each = distance if isinstance(distance, (list, tuple)) else [distance] * n
    lines = []
    for i in range(n):
        (ax, az), (bx, bz) = outline[i], outline[(i + 1) % n]
        length = math.hypot(bx - ax, bz - az) or 1.0
        dx, dz = (bx - ax) / length, (bz - az) / length
        ox, oz = -dz * each[i], dx * each[i]
        lines.append(((ax + ox, az + oz), (dx, dz), (bx + ox, bz + oz)))
    out = []
    for i in range(n):
        (p, d, end), (q, e, _) = lines[i - 1], lines[i]
        cross = d[0] * e[1] - d[1] * e[0]
        if abs(cross) < 0.05:
            out.append(((end[0] + q[0]) / 2, (end[1] + q[1]) / 2))
            continue
        t = ((q[0] - p[0]) * e[1] - (q[1] - p[1]) * e[0]) / cross
        out.append((p[0] + d[0] * t, p[1] + d[1] * t))
    return out


def _off_line(p, a, b):
    length = math.hypot(b[0] - a[0], b[1] - a[1])
    if length < 1e-9:
        return math.hypot(p[0] - a[0], p[1] - a[1])
    return abs((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) / length


def simplify(outline, tolerance):
    """Drops small jogs (Douglas-Peucker on a closed outline)."""
    def reduce(points):
        if len(points) < 3:
            return points
        far, at = max((_off_line(p, points[0], points[-1]), i) for i, p in enumerate(points[1:-1], 1))
        if far <= tolerance:
            return [points[0], points[-1]]
        return reduce(points[:at + 1])[:-1] + reduce(points[at:])

    # Start from the two points furthest apart, which are always real corners.
    pairs = ((math.dist(p, q), i, j) for i, p in enumerate(outline) for j, q in enumerate(outline) if i < j)
    _, i, j = max(pairs)
    ring = outline[i:] + outline[:i]
    j -= i
    out = reduce(ring[:j + 1])[:-1] + reduce(ring[j:] + ring[:1])[:-1]
    return out if len(out) >= 3 else outline


def straighten(outline, degrees=5.0):
    """Turns nearly square corners into exactly square ones, about each edge's middle."""
    n = len(outline)
    edges = [(outline[i], outline[(i + 1) % n]) for i in range(n)]
    longest = max(edges, key=lambda e: math.dist(*e))
    main = math.atan2(longest[1][1] - longest[0][1], longest[1][0] - longest[0][0])
    lines = []
    for a, b in edges:
        angle = math.atan2(b[1] - a[1], b[0] - a[0])
        square = main + round((angle - main) / (math.pi / 2)) * (math.pi / 2)
        if abs(angle - square) < math.radians(degrees):
            angle = square
        lines.append((((a[0] + b[0]) / 2, (a[1] + b[1]) / 2), (math.cos(angle), math.sin(angle))))
    out = []
    for i in range(n):
        (p, d), (q, e) = lines[i - 1], lines[i]
        cross = d[0] * e[1] - d[1] * e[0]
        t = ((q[0] - p[0]) * e[1] - (q[1] - p[1]) * e[0]) / cross if abs(cross) > 0.17 else None
        point = (p[0] + d[0] * t, p[1] + d[1] * t) if t is not None else outline[i]
        out.append(point if math.dist(point, outline[i]) < 1.0 else outline[i])
    return out


def union(polygons):
    """Outer outlines of polygons that share edges. Holes are dropped."""
    snap = lambda p: (round(p[0] * 20), round(p[1] * 20))
    points = {snap(p): p for polygon in polygons for p in polygon}
    edges = {}
    for polygon in polygons:
        ring = [snap(p) for p in polygon]
        for a, b in zip(ring, ring[1:] + ring[:1]):
            if a == b:
                continue
            # Split at points of other polygons that lie on this edge.
            length2 = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2
            on = [(0.0, a), (1.0, b)]
            for p in points:
                t = ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / length2
                if 0 < t < 1 and p not in (a, b) and _off_line(p, a, b) < 1.0:
                    on.append((t, p))
            on = [p for _, p in sorted(on)]
            for p, q in zip(on, on[1:]):
                if edges.get((q, p)):
                    edges[(q, p)] -= 1
                else:
                    edges[(p, q)] = edges.get((p, q), 0) + 1
    after = {}
    for (p, q), count in edges.items():
        after.setdefault(p, []).extend([q] * count)
    loops = []
    while any(after.values()):
        start = here = next(p for p, nexts in after.items() if nexts)
        loop = []
        while after.get(here):
            loop.append(here)
            here = after[here].pop()
            if here == start:
                break
        if len(loop) > 2:
            loops.append([points[p] for p in loop])
    return [loop for loop in loops if area(loop) > 0]


def _tidy(face):
    """A face without repeated points and without spikes that run out and back again."""
    face = [tuple(p) for p in face]
    i = 0
    while len(face) > 3 and i < len(face):
        before, here, after = face[i - 1], face[i], face[(i + 1) % len(face)]
        if here == after or before == after:
            del face[i]
            i = max(i - 2, 0)
        else:
            i += 1
    return face


def _upside_down(face, faces):
    """True for a roof that the City drew facing down: high up, with open sky over most of it."""
    xs, zs, y = [p[0] for p in face], [p[2] for p in face], face[0][1]
    spots = [(min(xs) + (max(xs) - min(xs)) * (i + 0.5) / 8, min(zs) + (max(zs) - min(zs)) * (j + 0.5) / 8) for i in range(8) for j in range(8)]
    spots = [s for s in spots if inside([(p[0], p[2]) for p in face], *s)]
    if not spots or y < ground_at(*spots[0]) + 3:
        return False
    above = [[(p[0], p[2]) for p in f] for f in faces if newell(f)[0][1] > 0.3 and f[0][1] > y - 0.1]
    return sum(any(inside(o, *s) for o in above) for s in spots) < 0.5 * len(spots)


def roofs(faces, least=1.0):
    """City roof faces of at least `least` m2 as dicts, largest first. `flat` is false for slopes over 25 degrees."""
    out = []
    for face in map(_tidy, faces):
        normal, size = newell(face)
        if normal[1] < -0.9 and size > 12 and _upside_down(face, faces):
            face, normal = face[::-1], tuple(-v for v in normal)
        if normal[1] < 0.3 or size < least:
            continue
        heights = [p[1] for p in face]
        plan = [(p[0], p[2]) for p in face]
        out.append({"face": face, "plan": plan, "normal": normal, "area": size,
                    "y": sum(heights) / len(heights), "low": min(heights), "top": max(heights),
                    "flat": normal[1] > 0.9})
    return sorted(out, key=lambda r: -r["area"])


def height_at(roofs, x, z):
    """Height of the highest of these roofs over a point, or minus infinity."""
    def on(r):
        (px, py, pz), n = r["face"][0], r["normal"]
        return py - (n[0] * (x - px) + n[2] * (z - pz)) / n[1]
    return max((on(r) for r in roofs if inside(r["plan"], x, z)), default=-math.inf)


def slopes(roof):
    """True for a roof that visibly slopes."""
    return roof["normal"][1] < 0.998 and roof["top"] - roof["low"] > 0.5


def masses(faces, step=1.0, least=12.0, tolerance=0.35, level=False):
    """Clean (outline, top) blocks: touching flat roofs within `step` metres of height, joined. Roofs of up to
    25 degrees count as flat. With `level` they do not, and strips under 1.5 m wide are left out too."""
    flat = [r for r in roofs(faces) if r["flat"] and not (level and slopes(r))]
    group = list(range(len(flat)))

    def find(i):
        while group[i] != i:
            i = group[i]
        return i

    keys = [{(round(x * 20), round(z * 20)) for x, z in r["plan"]} for r in flat]
    for i in range(len(flat)):
        for j in range(i):
            if abs(flat[i]["y"] - flat[j]["y"]) < step and len(keys[i] & keys[j]) >= 2:
                group[find(i)] = find(j)
    out = []
    for root in {find(i) for i in range(len(flat))}:
        members = [flat[i] for i in range(len(flat)) if find(i) == root]
        weight = sum(m["area"] for m in members)
        top = sum(m["y"] * m["area"] for m in members) / weight
        for loop in union([m["plan"] for m in members]):
            if area(loop) < least or level and area(loop) < 0.75 * sum(map(math.dist, loop, [*loop[1:], loop[0]])):
                continue
            clean = simplify(loop, tolerance)
            square = straighten(clean)
            if abs(area(square) - area(loop)) < 0.03 * area(loop):
                clean = square
            out.append((clean, top))
    return sorted(out, key=lambda b: -area(b[0]) * (b[1] + 30))
