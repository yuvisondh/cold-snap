"""Builds every body part and garment and writes them to data/raw/people/parts.* for pack.mjs, plus the picture sheets.

    uv run -q --python 3.13 --with numpy --with scipy --with pillow python blender/people/people.py
"""
import json
import sys

import numpy as np
from PIL import Image, ImageDraw
from scipy.ndimage import binary_dilation, binary_opening, binary_propagation, distance_transform_edt, gaussian_filter, median_filter
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components

import wardrobe as wd
from body import BONE, BONES, RAW, ROOT, SLOT, SLOTS, join, load, unit
from wardrobe import TILE

OUT = ROOT / "web" / "public" / "people"
# Trousers that reach the shoes can be worn under a winter jacket. Hats are left off people who already wear one.
# bald: no hair on top, or a cap that is part of the head.
# skin: how far a piece may be from the colour of the hands and still be skin, where the usual 0.2 gets it wrong.
PEOPLE = {
    "female-adult-01": dict(legs=True, hat=True), "female-adult-03": dict(legs=True, hat=True), "female-adult-05": dict(legs=True, hat=True),
    "female-adult-06": dict(legs=False, hat=False), "female-adult-08": dict(legs=True, hat=True), "female-adult-11": dict(legs=False, hat=True, skin=0.27),
    "female-adult-12": dict(legs=False, hat=True, skin=0.33), "female-adult-15": dict(legs=False, hat=True, skin=0.30), "business-female-01": dict(legs=True, hat=True),
    "male-adult-01": dict(legs=False, hat=True), "male-adult-04": dict(legs=True, hat=True), "male-adult-05": dict(legs=True, hat=True, skin=0.10),
    "male-adult-07": dict(legs=True, hat=True), "male-adult-09": dict(legs=True, hat=True), "male-adult-12": dict(legs=True, hat=True),
    "male-adult-15": dict(legs=False, hat=False, bald=True), "male-adult-16": dict(legs=True, hat=True, bald=True), "delivery-male-01": dict(legs=True, hat=False),
}
MODEL = {"f": "female-adult-08", "m": "male-adult-16"}
# Hem is measured from the hip joint.
COVERED = ["female-adult-06"]  # wears a headscarf
UNDER = 0.05  # how far trousers reach up under a coat, metres; also in web/src/crowd/figures.ts
STYLES = {
    "puffer": dict(hem=-0.02, thick=0.022, sleeve=0.020, quilt=0.070, puff=0.013, pockets="slit", crease=0, flare=0.05, hem_weight=0.2),
    "parka": dict(hem=-0.24, thick=0.024, sleeve=0.019, waist=0.010, crease=0.0045, flare=0.22, pockets="flap"),
    "coat": dict(hem=-0.33, thick=0.015, sleeve=0.012, crease=0.0022, flare=0.20, pockets="none", placket=False, buttons=True, cloth=0.10, collar=0.05, neck_gap=0.026),
    "shell": dict(hem=-0.05, thick=0.014, sleeve=0.013, crease=0.0055, flare=0.08, pockets="slit", yoke=True, hem_weight=0.25),
}


def to_linear(c):
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def to_srgb(c):
    c = np.clip(c, 0, 1)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055)


class Sheet:
    """All pictures, one square each. Colour: rgb, and alpha = takes the owner's colour. Surface: slopes, and blue = solid."""

    def __init__(self):
        self.colour, self.surface = [], []

    def add(self, colour, surface):
        self.colour.append(colour)
        self.surface.append(surface)
        return len(self.colour) - 1

    def picture(self, image, normal, size=TILE):
        rgba = np.asarray(image.convert("RGBA").resize((size, size), Image.LANCZOS)).copy()
        rgba[..., 3] = 255
        bumps = np.full((size, size, 3), 128, np.uint8)
        bumps[..., 2] = 255
        if normal:
            bumps[..., :2] = np.asarray(normal.convert("RGB").resize((size, size), Image.LANCZOS))[..., :2]
        return self.add(rgba, bumps)

    def tile(self, tile):
        cover = getattr(tile, "cover", None)
        rgba = np.concatenate([to_srgb(tile.shade), tile.mask[..., None]], -1)
        n = unit(np.concatenate([-tile.slope * [1, -1], np.ones((TILE, TILE, 1))], -1))
        surface = n * 0.5 + 0.5
        surface[..., 2] = 1 if cover is None else cover
        self.colour[tile.layer] = (rgba * 255).round().astype(np.uint8)
        self.surface[tile.layer] = (surface * 255).round().astype(np.uint8)

    def reserve(self):
        return wd.Tile(self.add(None, None))


def sample(rgba, uv):
    h, w = rgba.shape[:2]
    x = np.clip((np.mod(uv[:, 0], 1) * w).astype(int), 0, w - 1)
    y = np.clip((np.mod(uv[:, 1], 1) * h).astype(int), 0, h - 1)
    return to_linear(rgba[y, x, :3] / 255)


def tone(rgb):
    return rgb / np.maximum(rgb.sum(-1, keepdims=True), 1e-4)


def dress(mesh, rgba, joints, limit):
    """Says what each point of an avatar's body is: skin, top, trousers or shoes."""
    seen = sample(rgba, mesh.uv)
    hand = mesh.weight[:, [BONE["L Hand"], BONE["R Hand"]]].sum(1) > 0.8
    skin = np.median(seen[hand], 0)
    alike = np.linalg.norm(tone(seen) - tone(skin), axis=1) + 0.35 * np.abs(np.log(np.maximum(wd.lum(seen), 1e-3) / wd.lum(skin)))
    foot = mesh.weight[:, [BONE[b] for b in BONES if any(k in b for k in ("Foot", "Toe"))]].sum(1)
    y = mesh.pos[:, 1]
    # Shirts, trousers and bare arms are pieces of their own. Judged whole, a hem over the hips still belongs to the
    # shirt and a beige jacket does not get patches of skin.
    joined = mesh.tri[:, [0, 1, 1, 2]].reshape(-1, 2).T
    piece = connected_components(coo_matrix((np.ones(joined.shape[1]), joined), (len(y), len(y))), False)[1]
    middle = np.bincount(piece, y) / np.bincount(piece)
    bare = np.array([np.median(alike[piece == i]) < limit or hand[piece == i].mean() > 0.5 for i in range(piece.max() + 1)])[piece]
    slot = np.where(middle[piece] < joints["Pelvis"][1] + 0.02, SLOT["bottom"], SLOT["top"])
    slot = np.where((foot > 0.5) & (y < 0.12), SLOT["shoes"], slot)
    mesh.slot = np.where(bare & (slot != SLOT["shoes"]), SLOT["skin"], slot)
    return skin


def face(mesh, rgba, joints, covered, bald):
    """Skin or hair on a head. A headscarf counts as a hat, so its colour can change."""
    seen = sample(rgba, mesh.uv)
    eye = (joints["LEye"] + joints["REye"]) / 2
    cheek = (np.abs(mesh.pos[:, 0]) < 0.05) & (np.abs(mesh.pos[:, 1] - eye[1] + 0.03) < 0.015) & (mesh.pos[:, 2] > eye[2])
    skin = np.median(seen[cheek], 0) if cheek.any() else np.array([0.4, 0.28, 0.2])
    alike = np.linalg.norm(tone(seen) - tone(skin), axis=1) * 1.6 + 0.4 * np.abs(np.log(np.maximum(wd.lum(seen), 1e-3) / wd.lum(skin)))
    if covered:
        # White cloth all around the face: only colour tells it from skin, and only place tells it from the eyes.
        cloth = seen.max(1) < seen.min(1).clip(1e-3) * 1.3
        for side in ("LEye", "REye"):
            cloth &= np.linalg.norm(mesh.pos - joints[side], axis=1) > 0.025
        mesh.slot = np.where(cloth, SLOT["hat"], SLOT["skin"])
        return
    front = (mesh.pos[:, 2] > eye[2] - 0.045) & (mesh.pos[:, 1] < eye[1] + 0.035)
    skin = (alike < 0.42) | front
    if not bald:
        # Fair hair is as light as skin. On top, on the back of the head and hanging clear of the neck there is only hair.
        rear = mesh.pos[:, 2] < eye[2] - 0.125
        clear = np.hypot(mesh.pos[:, 0], mesh.pos[:, 2] - joints["Neck"][2]) > 0.085
        skin &= ~((mesh.pos[:, 1] > eye[1] + 0.085) | (rear & ((mesh.pos[:, 1] > eye[1] - 0.055) | clear)))
    mesh.slot = np.where(blend(mesh, skin), SLOT["skin"], SLOT["hair"])


def blend(mesh, skin, small=40):
    """Gives islands of a few points to what lies around them: shine on a forehead is no hair. Left alone they get lost when
    pack.mjs shrinks skin and hair on their own, and one looks through the hole at the inside of the head."""
    # Points in one place are one point, or the seams of the picture would cut islands out of nothing.
    place = np.unique(np.round(mesh.pos * 1e4).astype(int), axis=0, return_inverse=True)[1].ravel()
    tri, count = place[mesh.tri], place.max() + 1
    out = np.zeros(count, bool)
    out[place] = skin
    for _ in range(small):
        pairs = tri[:, [0, 1, 1, 2, 2, 0]].reshape(-1, 2)
        alike = pairs[out[pairs[:, 0]] == out[pairs[:, 1]]]
        island = connected_components(coo_matrix((np.ones(len(alike)), alike.T), (count, count)), False)[1]
        shore = pairs[out[pairs[:, 0]] != out[pairs[:, 1]]].ravel()
        lost = np.isin(island, island[shore]) & (np.bincount(island)[island] < small)
        if not lost.any():
            break
        # The smallest first: an island in an island must not turn over together with it.
        least = np.bincount(island)[island][lost].min()
        out[lost & (np.bincount(island)[island] == least)] ^= True
    return out[place]


def cover_scalp(mesh, rgba):
    """Where short hair is thin, a scan shows the scalp in blotches, which look like holes from a metre away. Islands of it get the
    brightness and colour of the hair around them. What hangs together with the face stays as it was seen, and so does the hairline.
    Fair hair is left alone: a light strand in it is hair."""
    size = len(rgba)

    def drawn(least):
        """The part of the picture on triangles with at least so many corners of hair."""
        image = Image.new("L", (size, size))
        pen = ImageDraw.Draw(image)
        for corners in np.mod(mesh.uv, 1)[mesh.tri[(mesh.slot[mesh.tri] == SLOT["hair"]).sum(1) >= least]] * size:
            # One that reaches over the edge of the picture would cover all of it.
            if np.ptp(corners, 0).max() < size / 2:
                pen.polygon([*map(tuple, corners)], fill=255)
        return np.asarray(image) > 0

    hair, near = drawn(3), drawn(1)
    # Beyond the edge the nearest hair goes on, or the median would take skin for hair.
    nearest = distance_transform_edt(~hair, return_distances=False, return_indices=True)
    seen = to_linear(rgba[..., :3] / 255)
    around = np.stack([median_filter(seen[..., i][tuple(nearest)], 31) for i in range(3)], -1)
    skin = np.median(sample(rgba, mesh.uv[mesh.slot == SLOT["skin"]]), 0)
    light, usual = wd.lum(seen), np.maximum(wd.lum(around), 1e-3)
    dark = np.clip(wd.lum(skin) / light[hair].mean() - 4, 0, 1)
    # Scalp is far brighter than the hair next to it, and nearly as bright as the face. Shine on dark hair is not.
    bright = (light > usual * 1.3) & (light > wd.lum(skin) / 5)
    # A bridge of a few points, under a centimetre, does not make an island part of the face.
    wide = binary_opening(bright | ~near, np.ones((6, 6)))
    face = binary_dilation(binary_propagation(~near & wide, mask=wide), np.ones((3, 3)))
    much = dark * np.clip(light / usual - 1.3, 0, 1) * np.clip(light / wd.lum(skin) * 6 - 1, 0, 1) * gaussian_filter((near & ~face).astype(float), 0.7)
    calm = around * np.minimum(light / usual, 1.3)[..., None]
    changed = much > 0.01
    rgba[changed, :3] = (to_srgb(seen + (calm - seen) * much[..., None])[changed] * 255).round().astype(np.uint8)
    print(f"  scalp covered: {100 * (much > 0.5).sum() / hair.sum():.1f} % of the hair, which is {wd.lum(skin) / light[hair].mean():.1f} times darker than the skin", flush=True)


def main():
    sheet, parts = Sheet(), []

    def keep(name, kind, sex, mesh, **more):
        """Remembers a part, with the average brightness of each region so a new colour lands at the right level."""
        used = {}
        for slot in np.unique(mesh.slot):
            rows = mesh.slot == slot
            tones = [sample(sheet.colour[layer], mesh.uv[rows & (mesh.layer == layer)]) for layer in np.unique(mesh.layer[rows])]
            used[SLOTS[slot]] = round(float(wd.lum(np.concatenate(tones)).mean()), 4)
        parts.append(dict(name=name, kind=kind, sex=sex, mesh=mesh, tone=used, **more))

    loaded = {}
    corner = None
    for name, plan in PEOPLE.items():
        sex = "f" if "female" in name else "m"
        meshes, pictures, joints = load(name, sex)
        body, head = meshes["body"], meshes["head"]
        body.layer[:] = sheet.picture(*pictures["body"])
        head.layer[:] = sheet.picture(*pictures["head"])
        skin = dress(body, sheet.colour[-2], joints, plan.get("skin", 0.20))
        if name in COVERED:  # one long dress, so one colour
            body.slot = np.where(body.slot == SLOT["bottom"], SLOT["top"], body.slot)
        face(head, sheet.colour[-1], joints, name in COVERED, plan.get("bald", False))
        if name not in COVERED and not plan.get("bald", False):
            cover_scalp(head, sheet.colour[-1])
        hair = meshes.get("opacity")
        if hair:
            size = TILE // 2
            if corner is None or corner[1] == 4:
                corner = [sheet.add(np.zeros((TILE, TILE, 4), np.uint8), np.full((TILE, TILE, 3), 128, np.uint8)), 0]
                sheet.colour[corner[0]][..., 3] = 255
            x, y = (corner[1] % 2) * size, (corner[1] // 2) * size
            rgba = np.asarray(pictures["opacity"][0].convert("RGBA").resize((size, size), Image.LANCZOS)).astype(float)
            # Spread colour into the clear parts, so far-away hair does not turn black at its edges.
            cover = rgba[..., 3:] / 255
            mean = (rgba[..., :3] * cover).sum((0, 1)) / cover.sum()
            solid = np.minimum(1, cover * 3)
            sheet.colour[corner[0]][y:y + size, x:x + size, :3] = rgba[..., :3] * solid + mean * (1 - solid)
            sheet.surface[corner[0]][y:y + size, x:x + size, 2] = rgba[..., 3]
            hair.uv = (np.clip(np.where(hair.uv > 1, np.mod(hair.uv, 1), hair.uv), 0.002, 0.998) * size + [x, y]) / TILE
            hair.layer[:] = corner[0]
            lashes = np.minimum(*(np.linalg.norm(hair.pos - joints[side], axis=1) for side in ("LEye", "REye"))) < 0.03
            hair.slot[:] = np.where(lashes, SLOT["hair"], SLOT["hat"]) if name in COVERED else SLOT["hair"]
            corner[1] += 1
        loaded[name] = dict(sex=sex, body=body, head=head, hair=hair, joints=joints, plan=plan)
        # Bare arms and legs are apart from the face, so that a head can borrow this body.
        dressed = body.pick(np.ones(len(body.tri), bool))
        dressed.slot = np.where(dressed.slot == SLOT["skin"], SLOT["arms"], dressed.slot)
        keep(name, "body", sex, dressed, person=name, skin=[round(float(v), 4) for v in skin])
        keep(name, "head", sex, join(head, hair) if hair else head, person=name)
        bone = body.bone()
        arms = [BONE[f"{s} {b}"] for s in "LR" for b in ("Forearm", "Hand")]
        if plan["legs"]:
            keep(name, "legs", sex, body.pick((body.centre()[:, 1] < joints["Pelvis"][1] + 0.06) & ~np.isin(bone, arms)), person=name)
        palms = [BONE["L Hand"], BONE["R Hand"]]
        hands = body.pick(body.weight[body.tri][..., palms].sum(-1).mean(1) > 0.35)
        if (hands.slot == SLOT["skin"]).mean() > 0.8:
            keep(name, "hands", sex, hands.pick((hands.slot[hands.tri] == SLOT["skin"]).all(1)), person=name)
        print(name, "skin", np.round(skin, 2), {SLOTS[s]: int((body.slot == s).sum()) for s in np.unique(body.slot)}, flush=True)

    def cut_legs(sex, y):
        """Gives all trousers an edge at this height. What lies beyond it can then be left out without a hole."""
        for part in parts:
            if part["kind"] == "legs" and part["sex"] == sex:
                part["mesh"] = part["mesh"].cut(y)
                part.setdefault("cuts", []).append(y)

    knit = sheet.reserve()
    for sex in "fm":
        model = loaded[MODEL[sex]]
        joints = model["joints"]
        fit = wd.Fitter(model["body"], model["head"], joints)
        for style, sizes in STYLES.items():
            tile = sheet.reserve()
            hem = joints["Pelvis"][1] + sizes["hem"]
            made = [("jacket", wd.jacket(fit, tile, {**sizes, "hem": hem, "rows": 20 if sizes["hem"] > -0.1 else 26}))]
            if style != "coat":
                made.append(("hood", wd.hood_down(fit, tile, fur=style == "parka", size=1.12 if style == "parka" else 0.95)))
            if style != "coat":
                made.append(("hooded", wd.hood_up(fit, tile, model["head"], fur=style == "parka")))
            sheet.tile(tile)
            if sizes["hem"] < -0.1:  # the thighs stay on under a short jacket
                cut_legs(sex, round(hem, 3) + UNDER)
            for kind, mesh in made:
                keep(f"{style}-{sex}", kind, sex, mesh, style=style, **({"hem": round(hem, 3)} if kind == "jacket" else {}))
        gear = sheet.reserve()
        hand = joints["R Hand"]
        heads = [p["head"] for p in loaded.values() if p["sex"] == sex and p["plan"]["hat"]]
        extras = [
            ("scarf", "scarf", wd.scarf(fit, gear, (0, 0, 1, 0.16))),
            ("gaiter", "gaiter", wd.gaiter(fit, gear, (0, 0.165, 1, 0.11), heads)),
            ("snow", "boots", wd.boots(fit, gear, (0, 0.28, 0.5, 0.33))),
            ("leather", "boots", wd.boots(fit, gear, (0.5, 0.28, 0.5, 0.33), shaft=0.19, thick=0.004, kind="leather")),
            ("pack", "pack", wd.backpack(fit, gear, (0, 0.62, 0.7, 0.38))),
            ("gloves", "gloves", wd.gloves(model["body"], joints, gear, (0.72, 0.62, 0.28, 0.2))),
            ("umbrella", "umbrella", wd.umbrella(joints, gear, (0.83, 0.84, 0.16, 0.10), (0.83, 0.95, 0.16, 0.04))),
            ("phone", "phone", wd.prop((0.074, 0.150, 0.009), "R Hand", hand + unit(hand - joints["R Forearm"]) * 0.09, np.eye(3), gear, (0.72, 0.84, 0.1, 0.15), (0.012, 0.012, 0.014))),
        ]
        sheet.tile(gear)
        for name, kind, mesh in extras:
            more = {}
            if name == "snow":  # trousers end inside the shaft
                more["hem"] = round(float(mesh.pos[:, 1].max()) - 0.045, 3)
                cut_legs(sex, more["hem"])
            if name == "gaiter":  # it hides everything of the face below the lowest place of its upper edge
                more["hem"] = round(float(mesh.pos[:21, 1].min()), 3)
            keep(f"{name}-{sex}", kind, sex, mesh, style=name, **more)
        for name, person in loaded.items():
            if person["sex"] == sex and name in COVERED:
                whole = join(person["head"], person["hair"])
                keep(name, "wrapped", sex, wd.tuck_in(fit, whole, whole.slot == SLOT["hat"]), person=name)
    for name, person in loaded.items():
        if not person["plan"]["hat"]:
            continue
        joints, sex = person["joints"], person["sex"]
        low = joints["Neck"][1] - 0.02
        for style, pom, slack in (("toque", False, 0.020), ("pompom", True, 0.012)):
            hat, under = wd.toque(joints, person["head"], knit, pom, slack)
            sheet.tile(knit)
            pieces = [wd.cover_hair(m.pick(m.centre()[:, 1] > low), under) for m in (person["head"], person["hair"]) if m]
            keep(name, style, sex, join(hat, *pieces), person=name)
    write(parts, sheet)


def write(parts, sheet):
    index, chunks, at = [], [], 0

    def put(array, kind):
        nonlocal at
        data = np.ascontiguousarray(array, kind).tobytes()
        chunks.append(data)
        start, at = at, at + len(data)
        return start

    for part in parts:
        m = part.pop("mesh")
        if not np.isfinite(m.pos).all() or not np.isfinite(m.normal).all():
            sys.exit(f"{part['name']} {part['kind']} has broken points")
        top = np.argsort(-m.weight, 1)[:, :4]
        w = np.take_along_axis(m.weight, top, 1)
        w /= w.sum(1, keepdims=True)
        index.append({**part, "points": len(m.pos), "triangles": len(m.tri),
                      "pos": put(m.pos, "<f4"), "normal": put(m.normal, "<f4"), "uv": put(np.where((m.uv >= 0) & (m.uv <= 1), m.uv, np.mod(m.uv, 1)), "<f4"),
                      "bone": put(top, "<f4"), "weight": put(w, "<f4"), "tag": put(np.stack([m.slot, m.layer], 1), "<f4"), "tri": put(m.tri, "<u4")})
    (RAW / "parts.bin").write_bytes(b"".join(chunks))
    (RAW / "parts.json").write_text(json.dumps(dict(slots=SLOTS, layers=len(sheet.colour), parts=index)))
    # Pictures as grids eight tiles across, at two sizes.
    OUT.mkdir(parents=True, exist_ok=True)
    across = 8
    down = -(-len(sheet.colour) // across)
    for name, tiles in (("colour", sheet.colour), ("surface", sheet.surface)):
        whole = np.zeros((down * TILE, across * TILE, tiles[0].shape[2]), np.uint8)
        for i, t in enumerate(tiles):
            y, x = divmod(i, across)
            whole[y * TILE:(y + 1) * TILE, x * TILE:(x + 1) * TILE] = t
        for size in (TILE, TILE // 2):
            image = Image.fromarray(whole)
            if size != TILE:
                image = image.resize((across * size, down * size), Image.BOX)
            path = OUT / f"{name}-{size}.webp"
            image.save(path, quality=80 if name == "colour" else 72, alpha_quality=80, method=5, exact=True)
            print(path.name, image.size, f"{path.stat().st_size / 1e3:.0f} kB")
    print(len(index), "parts,", sum(p["triangles"] for p in index), "triangles,", len(sheet.colour), "pictures")


if __name__ == "__main__":
    main()
