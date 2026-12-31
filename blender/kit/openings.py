"""Cuts the holes that people walk through out of a finished near model. web/src/interiors draws the frames, doors
and rooms behind them, and data/build_interiors.py lists the holes in data/osm/openings.json."""
import json
import math

import numpy as np

from .city import ROOT, inside, newell

FILE = ROOT / "data/osm/openings.json"
INSIDE = 3.0  # Holes for public doors reach this far in, because many entrances are set back.
HEAD = 2.3  # Canopies and roofs higher than the open leaves stay.
STEP = 0.2  # A doorstep whose top is less than this above the sill is brought down to it, REACH metres out of the door.
REACH = 2.0
CLEAR = 0.006  # The front of the frame stands 5 cm before the wall, as many window bars do. That much less, and they do not flicker.
RIM = 0.06  # And that much wider than the hole, because our floor is as wide as the frame.
GAP = 1.5  # Two walls of a building that stand closer together than this have no outdoors between them.
FLUSH = 0.005  # That far below the floor of our room, or the two would flicker.


def cut(building):
    """Removes everything inside each opening. Returns [x, z, depth] for each public door it cut, where depth is
    how far the modelled wall stands behind the City wall, and what metal the windows there are framed in,
    or most windows of the building if there are none. The metal is left out when nothing has metal frames."""
    doors = []
    for o in _holes(building):
        levels, seen, metals, edges = _levels(building.mesh.faces, o) if o["kind"] == "door" else [], {}, {}, []
        faces = [*levels]
        for face in building.mesh.faces:
            kept = _outside(face, o, building.mesh.faces)
            faces += [face] if kept is None else kept
            if kept is not None and o["kind"] == "door":
                _look(face[1], o, seen)
                edges += [k for k in kept if np.dot(newell(k[1])[0], (o["ax"], 0, o["az"])) > 0.5]
                if face[0] in building.frames:
                    metals[face[0]] = metals.get(face[0], 0) + newell(face[1])[1] - sum(newell(k[1])[1] for k in kept)
        building.mesh.faces = faces
        if seen:
            choice = metals or building.frames
            frame = [m for m in sorted(choice, key=choice.get, reverse=True) if m.startswith("metal#")][:1]
            depth = round(sorted(seen.values())[len(seen) // 2] + CLEAR, 3)
            faces += _jambs(edges, levels, o, depth)
            doors.append([o["x"], o["z"], depth, *frame])
    return doors


def lower(building):
    """Brings the doorsteps of a middle model down as well. It throws the shadow of the near one, whose steps would lie in the dark."""
    for o in _holes(building):
        if o["kind"] != "door":
            continue
        faces = _levels(building.mesh.faces, {**o, "height": 0})
        for face in building.mesh.faces:
            kept = _outside(face, o) if max(p[1] for p in face[1]) < o["y"] + STEP else None
            faces += [face] if kept is None else kept
        building.mesh.faces = faces


def doors_on(wall):
    """The public doors in a straight wall, as (u, v) of the middle of their sill, for buildings that keep windows clear of them."""
    (x, z), (nx, nz) = wall.points[0], wall.normals[0]
    out = []
    for o in json.loads(FILE.read_text()) if FILE.exists() else []:
        dx, dz = o["x"] - x, o["z"] - z
        u = dx * nz - dz * nx
        if o["kind"] == "door" and abs(dx * nx + dz * nz) < 0.7 and 0 < u < wall.width and o["ax"] * nx + o["az"] * nz > 0.9:
            out.append((u, o["y"] - wall.base))
    return out


def _holes(building):
    """The openings in this building."""
    rows = json.loads(FILE.read_text()) if FILE.exists() else []
    city = np.array([p for f in building.faces for p in f])
    lo, hi = city.min(0) - 1.5, city.max(0) + 1.5
    return [o for o in rows if lo[0] < o["x"] < hi[0] and lo[2] < o["z"] < hi[2] and lo[1] < o["y"] < hi[1]]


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


def _levels(faces, o):
    """What replaces a doorstep that would stand up in the door or lie in one plane with our floor, and the ceiling of a
    recess that would hang before the frame: the same surface as wide as the hole, level with the sill or the head of the
    frame, and the sides that show where the rest of it goes on."""
    out = []
    side = o["width"] / 2
    for up, low, high, far, side in ((1, -FLUSH, STEP, REACH, side + RIM), (-1, 1.9, o["height"], o["depth"] / 2, side)):
        levels = {}
        for face in faces:
            heights = [p[1] - o["y"] for p in face[1]]
            if min(heights) > low + 1e-4 and max(heights) < high - 1e-4 and up * newell(face[1])[0][1] > 0.9 and _near(face, o):
                _, ring = _clip(_corners(face, o), _sides(o, far, side))
                if ring and not (up < 0 and (_stays(ring, o) or face[0].startswith("lamp"))):
                    levels.setdefault(round(heights[0], 3), []).append((face, ring))
        done, count = [], 0
        for _, parts in sorted(levels.items(), reverse=up > 0):
            # Rails and thresholds are smaller than any step.
            if sum(newell([tuple(c[3:6]) for c in ring])[1] for _, ring in parts) < 0.3:
                continue
            y = o["y"] + (low if up > 0 else high) - up * 0.003 * count
            count += 1
            for face, ring in parts:
                middle = sum(ring) / len(ring)
                if any(inside([(c[0], c[1]) for c in r], *middle[:2]) for r in done):
                    continue  # The bed under a slab.
                out += _pieces(face, [np.array([*c[:4], y, *c[5:]]) for c in ring])
                for a, b in zip(ring, ring[1:] + ring[:1]):
                    for axis, limit in ((0, -side), (0, side), (1, far)):
                        if abs(a[axis] - limit) < 1e-5 and abs(b[axis] - limit) < 1e-5:
                            out.append(_side(face, a, b, y, middle))
            done += [ring for _, ring in parts]
    return out


def _stays(ring, o):
    """Whether something may stay over the way: a canopy or a roof, higher than the leaves. The ceiling of a recess
    behind the wall is lifted instead, or one could look over it."""
    out = [c[1] for c in ring]
    ceiling = o["kind"] == "door" and newell([tuple(c[3:6]) for c in ring])[0][1] < -0.9
    far = max(out) if ceiling else max(map(abs, out))
    return min(c[2] for c in ring) >= o["y"] + HEAD and far > 0.5 and max(out) - min(out) > 0.3


def _side(face, a, b, y, middle):
    """An upright face between the edge from a to b and the height y, turned towards the middle of the hole."""
    along = math.hypot(b[3] - a[3], b[5] - a[5])
    points, uvs = [(a[3], y, a[5]), (b[3], y, b[5]), tuple(b[3:6]), tuple(a[3:6])], [(0, y), (along, y), (along, b[4]), (0, a[4])]
    normal, _ = newell(points)
    if normal[0] * (middle[3] - a[3]) + normal[2] * (middle[5] - a[5]) < 0:
        points, uvs = points[::-1], uvs[::-1]
    return (face[0], points, uvs, 0.0, a[9], face[5], None, face[7])


def _jambs(faces, levels, o, depth):
    """The sides of the hole between the edge of the wall and the frame, `depth` behind the door's place. A wall that slants,
    or a niche narrower than the hole, leaves a slit there that one can look into. `levels` closes some of it already."""
    out, side, sill, head = [], o["width"] / 2, o["y"], o["y"] + o["height"]
    there = [_corners(f, o) for f in levels]
    right = np.array([o["az"], 0, -o["ax"]])
    for axis, limit, along, start, stop in ((0, -side, 2, sill, head), (0, side, 2, sill, head), (2, head, 0, -side, side)):
        edges, covered = [], []
        for face in faces:
            ring = _corners(face, o)
            edges += [(face, *sorted((a, b), key=lambda c: c[along])) for a, b in zip(ring, ring[1:] + ring[:1]) if abs(a[axis] - limit) < 1e-5 and abs(b[axis] - limit) < 1e-5]
        for face, a, b in sorted(edges, key=lambda e: -e[1][1] - e[2][1]):
            free = [(max(a[along], start), min(b[along], stop))]
            for low, high in covered:  # Only what stands foremost is seen.
                free = [(p, q) for f, t in free for p, q in ((f, min(t, low)), (max(f, high), t)) if q - p > 1e-3]
            covered.append((a[along], b[along]))
            for low, high in free:
                p, q = (a + (b - a) * (v - a[along]) / (b[along] - a[along]) for v in (low, high))
                gap = (p[1] + q[1]) / 2 + depth
                if not (0.05 < gap < 1.2 or -0.5 < gap < -0.05):
                    continue
                middle = (p[1] + q[1]) / 4 - depth / 2, (low + high) / 2
                if any(all(abs(c[axis] - limit) < 1e-4 for c in ring) and inside([(c[1], c[along]) for c in ring], *middle) for ring in there):
                    continue
                # A centimetre behind the walls of our room, which reach out to the door's place, and to the back of the frame.
                outwards, onwards = (right * math.copysign(1, limit), np.array([0, 1, 0])) if axis == 0 else (np.array([0, 1, 0]), right)
                # So that far over the end as well, where a side and the head meet.
                p[3:6] -= onwards * (0.01 if axis == 2 and low < start + 1e-4 else 0)
                q[3:6] += onwards * (0.01 if high > stop - 1e-4 else 0)
                back = depth + (0.14 if gap > 0 else 0)
                far = [(p, 0), (q, 0), (q, q[1] + back), (p, p[1] + back)]
                points = [tuple(c[3:6] + outwards * 0.01 - np.array([o["ax"], 0, o["az"]]) * d) for c, d in far]
                uvs = [(c[along], d) for c, d in far]
                # Turned into the hole, or away from it where the frame stands before the wall.
                if np.dot(newell(points)[0], outwards) * gap > 0:
                    points, uvs = points[::-1], uvs[::-1]
                out.append((face[0], points, uvs, 0.0, face[4] if isinstance(face[4], float) else a[9], face[5], None, face[7]))
    return out


def _near(face, o):
    """Whether a face may meet the hole."""
    reach = o["width"] / 2 + INSIDE
    return all(min(p[k] for p in face[1]) < o[axis] + reach and max(p[k] for p in face[1]) > o[axis] - reach for k, axis in ((0, "x"), (2, "z")))


def _corners(face, o):
    """The outline of a face with everything that is blended along a cut: across, out, height, place, uv, edge, dirt, normal."""
    _, points, uvs, edge, dirt, _, normals, _ = face
    each = lambda v: list(v) if isinstance(v, (tuple, list)) else [v] * len(points)
    edge, dirt = each(edge), each(dirt)
    return [np.array([*_local(o, p[0], p[2]), p[1], *p, *uvs[i], edge[i], dirt[i], *(normals[i] if normals else ())], float) for i, p in enumerate(points)]


def _pieces(face, ring):
    """An outline made into faces of at most four corners."""
    material, *_, rnd, normals, body = face
    parts = [[ring[0], *ring[i:i + 3]] for i in range(1, len(ring) - 1, 2)]
    return [(material, [tuple(c[3:6]) for c in part], [tuple(c[6:8]) for c in part], tuple(c[8] for c in part), tuple(c[9] for c in part), rnd,
             [tuple(c[10:13]) for c in part] if normals else None, body) for part in parts]


def _sides(o, far, side):
    return (0, -side, -1), (0, side, 1), (1, -max(o["depth"] / 2, INSIDE if o["kind"] == "door" else 0), -1), (1, far, 1)


def _clip(ring, limits):
    """What lies beyond each limit, and what is left within all of them."""
    out = []
    for axis, limit, sign in limits:
        beyond, ring = _split(ring, axis, limit, sign)
        if len(beyond) > 2:
            out.append(beyond)
        if len(ring) < 3:
            return out, []
    return out, ring


def _outside(face, o, faces=None):
    """The pieces of a face outside the box, or None when they do not meet or the face stays for another reason.
    `faces` is the whole building, to find out whether a wall behind the door looks outdoors; without it, such a wall is cut."""
    points = face[1]
    if not _near(face, o):
        return None
    low, high = o["y"] + (-FLUSH if o["kind"] == "door" else 0.03), o["y"] + o["height"]
    bottom, top = min(p[1] for p in points), max(p[1] for p in points)
    if bottom >= high or top <= low:
        return None
    # A doorstep goes over its whole depth.
    far, side = (REACH, o["width"] / 2 + RIM) if o["kind"] == "door" and top < o["y"] + STEP else (o["depth"] / 2, o["width"] / 2)
    out, ring = _clip(_corners(face, o), (*_sides(o, far, side), (2, low, -1), (2, high, 1)))
    if not ring or _stays(ring, o) or o["kind"] == "door" and (_outer_side(face, ring, o) or faces and _far_side(face, ring, o, faces)):
        return None
    return [piece for part in out for piece in _pieces(face, part)]


def _outer_side(face, ring, o):
    """Whether a face is the building's outer wall beside the way in, turned away from it: where a door stands at a corner."""
    (nx, _, nz), _ = newell(face[1])
    across, out = [sum(c[k] for c in ring) / len(ring) for k in (0, 1)]
    away = (nx * o["az"] - nz * o["ax"]) * math.copysign(1, across)
    return away > 0.9 and abs(across) > 0.8 and out < -0.5 and max(c[1] for c in ring) - min(c[1] for c in ring) > 1


def _far_side(face, ring, o, faces):
    """Whether a face is the outer wall on the far side of a thin part of the building. The hole reaches so far in for
    entrances that are set back, and would open that wall as well."""
    n, _ = newell(face[1])
    if n[0] * o["ax"] + n[2] * o["az"] > -0.1 or sum(c[1] for c in ring) / len(ring) > -0.3:
        return False
    return _outdoors(sum(ring)[3:6] / len(ring), np.array(n), faces)


def _outdoors(place, way, faces):
    """Whether one looks outdoors from a place on a wall, straight along `way`: nothing comes there, or the front of another
    wall. From indoors one sees the back of a wall first. A front closer than GAP is the wall that this one leans against.
    What lies up to 30 cm before the wall and faces the same way is part of it, like the glass before a panel."""
    first = (math.inf, -1)
    for face in faces:
        points = face[1]
        n, _ = newell(points)
        steep = np.dot(n, way)
        if abs(steep) < 0.05:
            continue
        far = np.dot(np.subtract(points[0], place), n) / steep
        if not (0.3 if steep > 0.9 else 0.02) < far < first[0]:
            continue
        spot, k = place + way * far, int(np.argmax(np.abs(n)))
        i, j = [a for a in range(3) if a != k]
        if inside([(p[i], p[j]) for p in points], spot[i], spot[j]):
            first = (far, steep)
    return first[1] < 0 and first[0] > GAP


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
