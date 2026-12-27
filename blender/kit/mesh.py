"""Collects faces, bakes wear into vertex colour and hands plain arrays to pack.mjs."""
import math

import numpy as np

from .city import ground_at

FAMILIES = set("brick concrete precast metal glass curtainwall roof gravel stone wood stucco tile paint "
               "asphalt paving rubber plastic fabric fence mesh lamp".split())
AO_REACH = 6.0
LARGE = 2.5  # Faces with a longer diagonal get the corner shade that fits their inside.
SPOTS = np.array([[(1 - u) * (1 - v), u * (1 - v), u * v, (1 - u) * v] for u, v in ((0.2, 0.2), (0.8, 0.2), (0.8, 0.8), (0.2, 0.8))])


class Mesh:
    def __init__(self):
        self.faces = []

    def face(self, material, points, uvs, edge=0.0, dirt=0.0, rnd=0.5, normals=None, body=False):
        """Three or four (x, y, z) points, anticlockwise seen from outside.
        `edge` and `dirt` are one number, or one per point. `body` faces count towards the footprint."""
        self.faces.append((material, points, uvs, edge, dirt, rnd, normals, body))

    def arrays(self):
        """Loose corners (position, normal, uv, wear) and, per face, where they start and what they are."""
        n = sum(len(f[1]) for f in self.faces)
        pos, uv = np.empty((n, 3)), np.empty((n, 2))
        nor, wear = np.zeros((n, 3)), np.empty((n, 3))
        start, count = np.empty(len(self.faces), int), np.empty(len(self.faces), int)
        mat, body, names = np.empty(len(self.faces), int), np.empty(len(self.faces), bool), {}
        i = 0
        for k, (material, points, uvs, edge, dirt, rnd, normals, is_body) in enumerate(self.faces):
            c = len(points)
            pos[i:i + c] = points
            uv[i:i + c] = uvs
            wear[i:i + c, 0] = edge
            wear[i:i + c, 1] = dirt
            wear[i:i + c, 2] = rnd
            if normals:
                nor[i:i + c] = normals
            start[k], count[k], mat[k], body[k] = i, c, names.setdefault(material, len(names)), is_body
            i += c
        # Diagonals give a robust normal for quads, and work for triangles too.
        a, b, c, d = pos[start], pos[start + 1], pos[start + 2], pos[start + count - 1]
        flat = np.where((count == 4)[:, None], np.cross(c - a, d - b), np.cross(b - a, c - a))
        size = np.linalg.norm(flat, axis=1)
        flat /= np.maximum(size, 1e-12)[:, None]
        each = np.repeat(np.arange(len(start)), count)
        missing = ~nor.any(axis=1)
        nor[missing] = flat[each[missing]]
        return {"pos": pos, "nor": nor, "uv": uv, "wear": wear, "start": start, "count": count, "flat": flat,
                "mat": mat, "body": body, "keep": size > 1e-7, "names": list(names), "each": each}


def triangles(a, faces=None):
    """Corner indices of every triangle, and the face each belongs to."""
    keep = a["keep"] if faces is None else a["keep"] & faces
    quads = keep & (a["count"] == 4)
    s, q = a["start"][keep], a["start"][quads]
    index = np.concatenate([np.stack([s, s + 1, s + 2], 1), np.stack([q, q + 2, q + 3], 1)])
    return index, np.concatenate([np.nonzero(keep)[0], np.nonzero(quads)[0]])


def bvh(a, with_ground=False):
    from mathutils.bvhtree import BVHTree
    index, face = triangles(a)
    points, polys = a["pos"].tolist(), index.tolist()
    if with_ground:
        lo, hi = a["pos"].min(0) - 12, a["pos"].max(0) + 12
        xs, zs = np.arange(lo[0], hi[0], 4.0), np.arange(lo[2], hi[2], 4.0)
        base, w = len(points), len(zs)
        points += [(x, ground_at(x, z), z) for x in xs for z in zs]
        for i in range(len(xs) - 1):
            for j in range(w - 1):
                k = base + i * w + j
                polys += [(k, k + 1, k + w), (k + 1, k + w + 1, k + w)]
    return BVHTree.FromPolygons(points, polys, all_triangles=True), face


def hemisphere(n):
    """Even, cosine-weighted directions around +z."""
    out = []
    for i in range(n):
        r, angle = math.sqrt((i + 0.5) / n), i * 2.399963
        out.append((r * math.cos(angle), r * math.sin(angle), math.sqrt(1 - r * r)))
    return np.array(out)


def samples(a, level):
    """Where the shade is measured: a point for every corner, the corners that stand for all, and which one each uses."""
    pos, nor, each = a["pos"], a["nor"], a["each"]
    centre = np.add.reduceat(pos, a["start"]) / a["count"][:, None]
    inward = centre[each] - pos
    far = np.linalg.norm(inward, axis=1, keepdims=True)
    # Look from a little inside each corner, so big faces are not darkened by what touches their corners.
    reach = np.minimum(0.3 * far, 0.3 if level == 0 else 1.5)
    look = pos + inward / np.maximum(far, 1e-9) * reach + nor * 0.03
    # Corners within 5 cm share a sample, but only on the same plane: a panel must not take the shade of what is behind it.
    deep = (pos * nor).sum(1, keepdims=True)
    key = np.round(np.concatenate([look * 20, nor * 20, deep * 100], 1)).astype(np.int32)
    _, first, back = np.unique(key, axis=0, return_index=True, return_inverse=True)
    return look, first, back.reshape(-1)


def fit(a, openness, measure):
    """Gives large faces the corner values that come closest to the true shade inside them. Shade ends a few metres from
    what casts it, but colour runs on from corner to corner, so a small rail at one end would stain a whole wall."""
    corners, values = [], []
    for f in np.nonzero(a["keep"] & (a["count"] == 4))[0].tolist():
        at = np.arange(a["start"][f], a["start"][f] + 4)
        q, n = a["pos"][at], a["flat"][f]
        if min(np.linalg.norm(q[2] - q[0]), np.linalg.norm(q[3] - q[1])) >= LARGE:
            true = [measure((p + n * 0.03).tolist(), n.tolist()) for p in SPOTS @ q]
            corners.append(at)
            values.append(np.clip(np.linalg.solve(SPOTS, true), 0, 1))
    if corners:  # Neighbours on one plane share their corners, so that no line shows where they meet.
        corners, values = np.concatenate(corners), np.concatenate(values)
        key = np.round(np.concatenate([a["pos"][corners] * 50, a["nor"][corners] * 20], 1)).astype(np.int64)
        back = np.unique(key, axis=0, return_inverse=True)[1].reshape(-1)
        openness[corners] = (np.bincount(back, values) / np.bincount(back))[back]


def bake(a, level):
    """Vertex colour, 0 to 1: openness, exposed edge, dirt, random number."""
    from mathutils import Vector
    pos, nor = a["pos"], a["nor"]
    look, first, back = samples(a, level)
    cast = bvh(a, True)[0].ray_cast
    directions = hemisphere(20 if level == 0 else 14)
    cache = {}

    def measure(p, n):
        nk = (round(n[0], 2), round(n[1], 2), round(n[2], 2))
        rays = cache.get(nk)
        if rays is None:
            t = np.cross((0, 1, 0) if abs(n[1]) < 0.9 else (1, 0, 0), n)
            t /= np.linalg.norm(t)
            rays = cache[nk] = [Vector(r) for r in directions @ np.stack([t, np.cross(n, t), n])]
        shade = 0.0
        for ray in rays:
            distance = cast(p, ray, AO_REACH)[3]
            if distance is not None:
                shade += 1 - distance / AO_REACH
        return 1 - shade / len(rays)

    openness = np.array([measure(p, n) for p, n in zip(look[first].tolist(), nor[first].tolist())])[back]
    fit(a, openness, measure)
    colour = np.empty((len(pos), 4))
    colour[:, 0] = openness
    colour[:, 1] = a["wear"][:, 0]
    dirt = a["wear"][:, 1].copy()
    # Splashes from the ground on upright faces.
    low = (np.abs(nor[:, 1]) < 0.5) & (pos[:, 1] < pos[:, 1].min() + 12)
    for i in np.nonzero(low)[0]:
        height = pos[i, 1] - ground_at(pos[i, 0], pos[i, 2])
        if height < 2:
            dirt[i] = max(dirt[i], 0.85 * math.exp(-max(height, 0) / 0.45))
    colour[:, 2] = dirt
    colour[:, 3] = a["wear"][:, 2]
    a["colour"] = np.clip(colour, 0, 1)
    return a
