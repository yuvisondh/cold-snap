"""People as numpy meshes: loading the downloaded avatars, joining, cutting, casting rays, borrowing bone weights."""
import json
import pathlib

import numpy as np
from scipy.spatial import cKDTree

from glb import Glb

ROOT = pathlib.Path(__file__).resolve().parents[2]
RAW = ROOT / "data" / "raw" / "people"
BONES = ["Pelvis", "Spine", "Spine1", "Spine2", "Neck", "Head",
         "L Clavicle", "L UpperArm", "L Forearm", "L Hand", "R Clavicle", "R UpperArm", "R Forearm", "R Hand",
         "L Thigh", "L Calf", "L Foot", "L Toe0", "R Thigh", "R Calf", "R Foot", "R Toe0"]
BONE = {b: i for i, b in enumerate(BONES)}
# What a point belongs to, so each person can have their own colours.
SLOTS = ["skin", "hair", "top", "bottom", "shoes", "jacket", "second", "hat", "scarf", "glove", "bag", "own", "umbrella", "arms"]
SLOT = {s: i for i, s in enumerate(SLOTS)}


class Mesh:
    """Points with everything attached to them, and triangles. Metres, +x the person's left, +y up, +z forward."""

    def __init__(self, pos, normal, uv, weight, slot, layer, tri):
        n = len(pos)
        self.pos, self.normal, self.uv, self.weight = (np.asarray(a, float) for a in (pos, normal, uv, weight))
        self.slot = np.broadcast_to(np.asarray(slot, int), n).copy()
        self.layer = np.broadcast_to(np.asarray(layer, int), n).copy()
        self.tri = np.asarray(tri, int).reshape(-1, 3)

    def pick(self, faces):
        """A new mesh of only these triangles."""
        tri = self.tri[faces]
        used, tri = np.unique(tri, return_inverse=True)
        return Mesh(self.pos[used], self.normal[used], self.uv[used], self.weight[used], self.slot[used], self.layer[used], tri.reshape(-1, 3))

    def cut(self, y):
        """The same mesh with an edge all the way round at this height, so that what is below can be left out cleanly."""
        new, made, tris = {k: [getattr(self, k)] for k in ("pos", "normal", "uv", "weight", "slot", "layer")}, {}, []
        above = self.pos[:, 1] >= y

        def between(a, b, near):
            """The point of an edge at the height of the cut, one for each side of it."""
            key = (min(a, b), max(a, b), above[near])
            if key not in made:
                made[key] = len(self.pos) + len(made)
                t = (y - self.pos[a, 1]) / (self.pos[b, 1] - self.pos[a, 1])
                for k in ("pos", "normal", "uv", "weight"):
                    new[k].append((getattr(self, k)[a] * (1 - t) + getattr(self, k)[b] * t)[None])
                new["slot"].append(self.slot[[near]])
                new["layer"].append(self.layer[[near]])
            return made[key]

        for tri in self.tri:
            up = above[tri]
            if up.all() or not up.any():
                tris.append(tri)
                continue
            a, b, c = np.roll(tri, -int(np.argmax(up if up.sum() == 1 else ~up)))  # a is alone on its side
            tris.append([a, between(a, b, a), between(a, c, a)])
            tris.append([between(a, b, b), b, c])
            tris.append([between(a, b, b), c, between(a, c, b)])
        return Mesh(*(np.concatenate(new[k]) for k in ("pos", "normal", "uv", "weight", "slot", "layer")), tris)

    def centre(self):
        return self.pos[self.tri].mean(1)

    def bone(self):
        """The bone that moves each triangle most."""
        return self.weight[self.tri].mean(1).argmax(1)

    def renormal(self):
        """Smooth normals from the shape. Points in the same place share one, so texture seams stay invisible."""
        _, same = np.unique(np.round(self.pos, 5), axis=0, return_inverse=True)
        same = same.reshape(-1)
        a, b, c = (self.pos[self.tri[:, i]] for i in range(3))
        face = np.cross(b - a, c - a)
        total = np.zeros((same.max() + 1, 3))
        for i in range(3):
            np.add.at(total, same[self.tri[:, i]], face)
        self.normal = unit(total[same])
        return self


def join(*meshes):
    start = np.cumsum([0] + [len(m.pos) for m in meshes])
    return Mesh(*(np.concatenate([getattr(m, k) for m in meshes]) for k in ("pos", "normal", "uv", "weight", "slot", "layer")),
                np.concatenate([m.tri + s for m, s in zip(meshes, start)]))


def unit(v):
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-9)


def load(name, sex):
    """(meshes by material, textures by material, joint positions). Fingers are relaxed and folded into the hand bone."""
    glb = Glb(RAW / f"{name}.plain.glb")
    nodes, world = glb.json["nodes"], glb.world()
    joints = {n["name"][6:]: world[i][:3, 3] for i, n in enumerate(nodes) if n.get("name", "").startswith("Bip01 ")}
    curl = json.loads((RAW / "fingers.json").read_text())[sex]
    meshes, pictures = {}, {}
    for i, node in enumerate(nodes):
        if "mesh" not in node:
            continue
        skin = glb.json["skins"][node["skin"]]
        names = [nodes[j]["name"][6:] for j in skin["joints"]]
        unbind = glb.accessor(skin["inverseBindMatrices"]).reshape(-1, 4, 4).transpose(0, 2, 1)
        stand = [world[j] @ unbind[k] for k, j in enumerate(skin["joints"])]
        for part in glb.json["meshes"][node["mesh"]]["primitives"]:
            a = part["attributes"]
            material = glb.json["materials"][part["material"]]
            kind = material["name"].split("_")[-1]
            pos, normal = glb.accessor(a["POSITION"]).astype(float), glb.accessor(a["NORMAL"]).astype(float)
            j, w = glb.accessor(a["JOINTS_0"]), glb.accessor(a["WEIGHTS_0"]).astype(float)
            w /= w.sum(1, keepdims=True)
            moved, turned = np.zeros_like(pos), np.zeros_like(normal)
            weight = np.zeros((len(pos), len(BONES)))
            for k in range(4):
                for joint in np.unique(j[:, k]):
                    rows = j[:, k] == joint
                    m = np.array(curl[f"Bip01 {names[joint]}"]).reshape(4, 4).T if "Finger" in names[joint] else np.eye(4)
                    m = m @ stand[joint]
                    moved[rows] += w[rows, k:k + 1] * (pos[rows] @ m[:3, :3].T + m[:3, 3])
                    turned[rows] += w[rows, k:k + 1] * (normal[rows] @ m[:3, :3].T)
                    weight[rows, bone_for(names[joint])] += w[rows, k]
            meshes[kind] = Mesh(moved, unit(turned), glb.accessor(a["TEXCOORD_0"]), weight, SLOT["own"], 0, glb.accessor(part["indices"]).reshape(-1, 3))
            pbr = material["pbrMetallicRoughness"]
            pictures[kind] = (glb.image(pbr["baseColorTexture"]["index"]), glb.image(material["normalTexture"]["index"]) if "normalTexture" in material else None)
    return meshes, pictures, joints


def bone_for(name):
    if name in BONE:
        return BONE[name]
    if "Finger" in name:
        return BONE[f"{name[0]} Hand"]
    return BONE["Head"]  # eyes, jaw, brows


def cast(origin, direction, mesh, faces=None, far=True):
    """Distance along each ray to the farthest (or nearest) hit, NaN when nothing is hit."""
    tri = mesh.tri if faces is None else mesh.tri[faces]
    a, b, c = (mesh.pos[tri[:, i]] for i in range(3))
    e1, e2 = b - a, c - a
    shape = np.broadcast_shapes(origin.shape, direction.shape)
    o, d = (np.broadcast_to(v, shape).reshape(-1, 3) for v in (origin, direction))
    out = np.full(len(o), np.nan)
    for start in range(0, len(o), 256):
        oo, dd = o[start:start + 256, None], d[start:start + 256, None]
        p = np.cross(dd, e2[None])
        det = (e1[None] * p).sum(-1)
        with np.errstate(divide="ignore", invalid="ignore"):
            inv = 1 / det
            s = oo - a[None]
            u = (s * p).sum(-1) * inv
            q = np.cross(s, e1[None])
            v = (dd * q).sum(-1) * inv
            t = (e2[None] * q).sum(-1) * inv
        hit = (np.abs(det) > 1e-12) & (u >= -1e-6) & (v >= -1e-6) & (u + v <= 1 + 1e-6) & (t > 1e-4)
        t = np.where(hit, t, -np.inf if far else np.inf)
        best = t.max(1) if far else t.min(1)
        out[start:start + 256] = np.where(np.isfinite(best), best, np.nan)
    return out.reshape(shape[:-1])


def borrow(points, mesh, faces=None, near=12):
    """Bone weights for new points, blended from the closest points of a body."""
    rows = np.arange(len(mesh.pos)) if faces is None else np.unique(mesh.tri[faces])
    flat = points.reshape(-1, 3)
    gap, at = cKDTree(mesh.pos[rows]).query(flat, k=near)
    share = 1 / (gap + 0.004) ** 2
    w = (mesh.weight[rows[at]] * share[..., None]).sum(1) / share.sum(1, keepdims=True)
    return w.reshape(*points.shape[:-1], -1)


def fill(grid):
    """Fills NaN gaps in a (rows, around) grid from its neighbours; the second axis wraps."""
    out = grid.copy()
    for row in out:
        gap = np.isnan(row)
        if gap.any() and not gap.all():
            at = np.arange(len(row))
            row[gap] = np.interp(at[gap], at[~gap], row[~gap], period=len(row))
    empty = np.isnan(out).all(1)
    if empty.any():
        at = np.arange(len(out))
        for col in out.T:
            col[empty] = np.interp(at[empty], at[~empty], col[~empty])
    return out
