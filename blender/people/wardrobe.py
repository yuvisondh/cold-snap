"""Winter clothing, made by formula and fitted to a body by casting rays at it.

Every piece is a smooth grid wrapped around the body plus a height map in metres (quilting, seams, creases).
The grid carries the large shapes; what is finer than the grid goes into the normal texture.
"""
import numpy as np
from scipy.ndimage import gaussian_filter, gaussian_filter1d, map_coordinates

from body import BONE, BONES, SLOT, Mesh, borrow, cast, fill, join, unit

TILE = 512
rng = np.random.default_rng(7)


def lum(rgb):
    return rgb @ np.array([0.2126, 0.7152, 0.0722])


class Tile:
    """One square picture: linear neutral shade, a mask of what takes the owner's colour, and surface slopes."""

    def __init__(self, layer):
        self.layer = layer
        self.shade = np.full((TILE, TILE, 3), 0.5)
        self.mask = np.ones((TILE, TILE))
        self.slope = np.zeros((TILE, TILE, 2))


def noise(shape, sy, sx, wrap=True):
    """Smooth random field with unit spread; sizes in pixels."""
    f = gaussian_filter(rng.standard_normal(shape), (sy, sx), mode=("nearest", "wrap" if wrap else "nearest"))
    return f / f.std()


def folds(shape, count, at, long, thin, deep, lean=(0, 0.3), wrap=True):
    """Creases drawn one by one: a soft swell on one side, a sharper drop on the other, fading out at both ends.

    `at` returns the middle (row, column) of a crease in pixels; `long`, `thin` are (smallest, largest) pixels.
    """
    h, w = shape
    out = np.zeros(shape)
    for _ in range(count):
        cy, cx = at()
        size, width = rng.uniform(*long), rng.uniform(*thin)
        turn = rng.normal(*lean)
        reach = int(size + 4 * width) + 2
        y, x = np.meshgrid(np.arange(max(0, int(cy) - reach), min(h, int(cy) + reach)), np.arange(int(cx) - reach, int(cx) + reach), indexing="ij")
        if not wrap:
            ok = (x[0] >= 0) & (x[0] < w)
            y, x = y[:, ok], x[:, ok]
        dx, dy = x - cx, y - cy
        along = dx * np.cos(turn) + dy * np.sin(turn)
        off = -dx * np.sin(turn) + dy * np.cos(turn) + rng.normal(0, 0.25) * along ** 2 / size
        fade = np.clip(1 - (along / size) ** 2, 0, 1) ** 1.5
        side = off / width
        ridge = np.where(side > 0, np.exp(-side**2 * 0.5), np.exp(-side**2 * 2.5)) - 0.55 * np.exp(-((side + 1.3) ** 2) * 1.6)
        np.add.at(out, (y, np.mod(x, w)), deep * rng.uniform(0.4, 1) * fade * ridge)
    return out


def anywhere(h, w, y0=0.0, y1=1.0):
    return lambda: (rng.uniform(y0, y1) * h, rng.uniform(0, 1) * w)


def close_to(cy, sy, cx, sx):
    return lambda: (rng.normal(cy, sy), rng.normal(cx, sx))


def smooth(edge0, edge1, x):
    t = np.clip((x - edge0) / (edge1 - edge0), 0, 1)
    return t * t * (3 - 2 * t)


def bump(x, at, half):
    """1 at `at`, falling to 0 at `half` away."""
    return np.clip(1 - np.abs(x - at) / half, 0, 1)


def upsample(grid, h, w):
    r, c = np.meshgrid(np.linspace(0, grid.shape[0] - 1, h), np.linspace(0, grid.shape[1] - 1, w), indexing="ij")
    if grid.ndim == 2:
        return map_coordinates(grid, [r, c], order=1)
    return np.stack([map_coordinates(grid[..., k], [r, c], order=1) for k in range(grid.shape[2])], -1)


def grid_normals(p, closed):
    dr = np.gradient(p, axis=0)
    if closed:
        ring = p[:, :-1]
        dc = (np.roll(ring, -1, 1) - np.roll(ring, 1, 1)) / 2
        dc = np.concatenate([dc, dc[:, :1]], 1)
    else:
        dc = np.gradient(p, axis=1)
    return unit(np.cross(dr, dc))


def wrap(p, weight, slot, tile, rect, height=None, shade=None, mask=None, closed=True):
    """Turns a (rows, columns) grid of points into a mesh and paints its part of the tile.

    Rows run down, columns run so that rows x columns points out. `rect` is x, y, w, h in the unit square.
    """
    rows, cols = p.shape[:2]
    x, y, w, h = (round(v * TILE) for v in rect)
    n = grid_normals(p, closed)
    if height is not None:
        fine = upsample(p, h, w)
        step_x = np.linalg.norm(np.gradient(fine, axis=1), axis=-1).clip(2e-4)
        step_y = np.linalg.norm(np.gradient(fine, axis=0), axis=-1).clip(2e-4)
        soft = gaussian_filter(height, (h / rows / 2.5, w / cols / 2.5), mode=("nearest", "wrap" if closed else "nearest"))
        at = map_coordinates(soft, np.meshgrid(np.linspace(0, h - 1, rows), np.linspace(0, w - 1, cols), indexing="ij"), order=1)
        if closed:
            at[:, -1] = at[:, 0]
        p = p + n * at[..., None]
        n = grid_normals(p, closed)
        rest = height - upsample(at, h, w)
        tile.slope[y:y + h, x:x + w, 0] = np.gradient(rest, axis=1) / step_x
        tile.slope[y:y + h, x:x + w, 1] = np.gradient(rest, axis=0) / step_y
        # Cloth is darker down in seams and folds.
        hollow = np.clip((gaussian_filter(height, 6) - height) / 0.006, -0.6, 1)
        base = 0.5 * (1 - 0.38 * hollow)
        tile.shade[y:y + h, x:x + w] = (base if shade is None else base * shade)[..., None]
    if mask is not None:
        paint, keep = mask  # colour picture, and where it replaces the owner's colour
        area = tile.shade[y:y + h, x:x + w]
        area[:] = area * (1 - keep[..., None]) + paint * keep[..., None]
        tile.mask[y:y + h, x:x + w] = 1 - keep
    u = (x + 1.5 + np.linspace(0, 1, cols) * (w - 3)) / TILE
    v = (y + 1.5 + np.linspace(0, 1, rows) * (h - 3)) / TILE
    uv = np.stack(np.broadcast_arrays(u[None], v[:, None]), -1)
    i = np.arange(rows * cols).reshape(rows, cols)
    a, b, c, d = i[:-1, :-1], i[1:, :-1], i[:-1, 1:], i[1:, 1:]
    tri = np.concatenate([np.stack([a, b, c], -1).reshape(-1, 3), np.stack([c, b, d], -1).reshape(-1, 3)])
    area = np.linalg.norm(np.cross(p.reshape(-1, 3)[tri[:, 1]] - p.reshape(-1, 3)[tri[:, 0]], p.reshape(-1, 3)[tri[:, 2]] - p.reshape(-1, 3)[tri[:, 0]]), axis=1)
    return Mesh(p.reshape(-1, 3), n.reshape(-1, 3), uv.reshape(-1, 2), weight.reshape(rows * cols, -1), SLOT[slot], tile.layer, tri[area > 1e-9])


def loft(path, side, up, ring, scale_side, scale_up):
    """A tube along a path. `ring` holds angles; angle 0 points along `side`, a quarter turn along `up`."""
    c, s = np.cos(ring), np.sin(ring)
    return path[:, None] + side[:, None] * (c[None] * scale_side[:, None])[..., None] + up[:, None] * (s[None] * scale_up[:, None])[..., None]


def blur_weights(w, rows=1.5, cols=1.5):
    w = gaussian_filter(w, (rows, cols, 0), mode=("nearest", "wrap", "nearest"))
    return w / w.sum(-1, keepdims=True)


class Fitter:
    """Knows one body and wraps things around it."""

    def __init__(self, body, head, joints):
        self.body, self.head, self.j = body, head, joints
        bone = body.bone()
        arm = [BONE[b] for b in BONES if any(k in b for k in ("UpperArm", "Forearm", "Hand"))]
        leg = [BONE[b] for b in BONES if any(k in b for k in ("Calf", "Foot", "Toe"))]
        self.torso_faces = ~np.isin(bone, arm + leg)
        self.arm_faces = {s: np.isin(bone, [BONE[f"{s} UpperArm"], BONE[f"{s} Forearm"], BONE[f"{s} Clavicle"]]) for s in "LR"}
        self.foot_faces = {s: np.isin(bone, [BONE[f"{s} Foot"], BONE[f"{s} Toe0"], BONE[f"{s} Calf"]]) for s in "LR"}
        self.neck = joints["Neck"]
        # Middle of the chest: rays from here find both the shoulders and the ribs.
        self.mid_y = joints["Spine2"][1] - 0.06
        self.axis_z = joints["Spine2"][2] + 0.005

    # The torso surface as a function of "rows": first over the shoulders, then straight down to the hem.
    def torso(self, hem, rows, cols, flare=0.12):
        around = np.linspace(-np.pi, np.pi, cols + 1)
        out = np.stack([np.sin(around), 0 * around, np.cos(around)], -1)
        centre = np.array([0, self.mid_y, self.axis_z])
        top = np.radians(66)
        reach = np.concatenate([np.linspace(top, 0, 24, endpoint=False), np.zeros(1)])
        falls = np.linspace(0, self.mid_y - hem, 40)[1:]
        crotch = self.j["Pelvis"][1] - 0.02
        places, dirs = [], []
        for tilt in reach:
            places.append(np.broadcast_to(centre, out.shape))
            dirs.append(out * np.cos(tilt) + np.array([0, np.sin(tilt), 0]))
        for fall in falls:
            places.append(np.broadcast_to(centre - [0, min(fall, self.mid_y - crotch), 0], out.shape))
            dirs.append(out)
        places, dirs = np.array(places), np.array(dirs)
        r = fill(cast(places, dirs, self.body, self.torso_faces))
        r[:, -1] = r[:, 0]
        # Cloth bridges hollows, so take the outside of the smoothed shape.
        soft = gaussian_filter(r[:, :-1], (1.6, 2.2), mode=("nearest", "wrap"))
        soft = gaussian_filter(np.maximum(soft, r[:, :-1]), (1.4, 2.0), mode=("nearest", "wrap"))
        r = np.concatenate([soft, soft[:, :1]], 1)
        below = np.concatenate([np.zeros(len(reach)), np.maximum(0, falls - (self.mid_y - crotch))])
        r = r * (1 + flare * below[:, None])
        places = places.copy()
        places[..., 1] -= below[:, None]
        # Even spacing down the back of the garment.
        line = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff((places + dirs * r[..., None]).mean(1) * 0 + (places + dirs * r[..., None])[:, cols // 4], axis=0), axis=1))])
        want = np.linspace(0, line[-1], rows)
        pick = np.interp(want, line, np.arange(len(line)))
        take = lambda a: np.stack([map_coordinates(a[..., k], np.meshgrid(pick, np.arange(cols + 1), indexing="ij"), order=1) for k in range(a.shape[-1])], -1)
        places, dirs, r = take(places), take(dirs), take(r[..., None])
        return places, unit(dirs), r, want, around

    def torso_weights(self, p, hem_weight=0.75):
        w = blur_weights(borrow(p, self.body, self.torso_faces, 16), 1.2, 1.2)
        hip = self.j["Pelvis"][1]
        down = smooth(hip + 0.02, hip - 0.32, p[..., 1]) * hem_weight
        left = smooth(-0.11, 0.11, p[..., 0])
        legs = np.zeros_like(w)
        legs[..., BONE["L Thigh"]], legs[..., BONE["R Thigh"]] = left, 1 - left
        return w * (1 - down[..., None]) + legs * down[..., None]

    def arm_path(self, side, rows, start=-0.10, past=0.0):
        a, b, c = (self.j[f"{side} {n}"] for n in ("UpperArm", "Forearm", "Hand"))
        inward = unit(self.j[f"{side} Clavicle"] - a) * abs(start)
        fine = np.concatenate([np.linspace(a + inward, a, 8, endpoint=False), np.linspace(a, b, 30, endpoint=False), np.linspace(b, c + unit(c - b) * past, 30)])
        fine = gaussian_filter1d(fine, 2.5, axis=0, mode="nearest")
        length = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(fine, axis=0), axis=1))])
        want = np.linspace(0, length[-1], rows)
        path = np.stack([np.interp(want, length, fine[:, k]) for k in range(3)], -1)
        t = unit(np.gradient(path, axis=0))
        front = np.array([0, 0, 1.0])
        s = unit(np.cross(t, front))
        return path, t, s, unit(np.cross(s, t)), want


def paint_line(h, w):
    return np.zeros((h, w, 3)), np.zeros((h, w))


def jacket(fit, tile, style):
    """A coat body with sleeves and collar. `style` is a dict of sizes, all metres."""
    s = dict(hem=0.80, thick=0.022, sleeve=0.018, collar=0.065, flare=0.12, quilt=0, waist=0, placket=True, pockets="flap",
             crease=0.0035, yoke=False, buttons=False, cloth=0.0, hem_weight=0.75, neck_gap=0.022)
    s.update(style)
    rows, cols = s.get("rows", 24), 30
    places, dirs, r, down, around = fit.torso(s["hem"], rows, cols, s["flare"])
    y = (places + dirs * r)[..., 1]
    waist_y = fit.j["Spine"][1] + 0.02
    thick = s["thick"] * (1 - 0.35 * smooth(0.15, 0.0, down)[:, None]) - s["waist"] * np.exp(-((y - waist_y) / 0.05) ** 2)
    p = places + dirs * (r + thick[..., None])

    # Collar: from the top row up around the neck, then folded inside so nobody can look through it.
    neck = fit.neck + np.array([0, -0.035, 0.004])
    ring = np.stack([np.sin(around), 0 * around, np.cos(around)], -1)
    neck_r = fill(cast(np.broadcast_to(neck + [0, 0.05, 0], ring.shape)[None], ring[None], fit.head, np.isin(fit.head.bone(), [BONE["Neck"]])))[0]
    neck_r = gaussian_filter1d(neck_r[:-1], 3, mode="wrap")
    neck_r = np.append(neck_r, neck_r[0]) + s["neck_gap"]
    front = (np.cos(around) + 1) / 2
    # Its inside goes down between neck and body. Behind the neck the back lies further in, so there it ends under the fold.
    low = neck[1] - 0.035
    back = p[np.abs(p[..., 1] - low).argmin(0), np.arange(p.shape[1])]
    out = (np.hypot(back[:, 0] - neck[0], back[:, 2] - neck[2]) < neck_r + 0.012)[:-1]
    out = gaussian_filter1d((out | np.roll(out, 1) | np.roll(out, -1)).astype(float), 0.7, mode="wrap")
    foot = -0.035 + 0.055 * np.append(out, out[0])
    levels = [(foot, -0.012), (s["collar"], -0.006), (s["collar"] + 0.004, 0.003), (s["collar"] * 0.55, 0.008), (0.012, 0.010)]
    collar = np.stack([neck + ring * (neck_r + grow)[:, None] + np.stack([0 * front, up * (1 - 0.18 * front) - 0.012 * front, 0 * front], -1) for up, grow in levels])
    lips = p[-1:] * [1, 0, 1] + [0, 1, 0] * p[-1:]
    inner = np.concatenate([lips - dirs[-1:] * 0.022 + [0, 0.004, 0], lips - dirs[-1:] * 0.03 + [0, 0.10, 0]])
    full = np.concatenate([collar, p, inner])
    blend = gaussian_filter1d(full, 0.8, axis=0, mode="nearest")
    keep = np.ones(len(full))
    keep[2:9] = [0.7, 0.4, 0.15, 0, 0, 0.3, 0.7]
    full = full * keep[:, None, None] + blend * (1 - keep[:, None, None])

    # Height map over the torso rectangle.
    rect = (0, 0, 1, 0.56)
    h, w = round(rect[3] * TILE), TILE
    row_at = np.linspace(0, len(full) - 1, h)
    level = np.interp(row_at, np.arange(len(full)), full[..., 1].mean(1))[:, None] * np.ones((1, w))
    level = upsample(full[..., 1], h, w)
    theta = np.linspace(-np.pi, np.pi, w)[None] * np.ones((h, 1))
    xx = upsample(full[..., 0], h, w)
    is_front = np.abs(theta) < np.pi / 2
    outside = ((row_at > 2.5) & (row_at < len(full) - 2.5))[:, None]
    body_part = smooth(4.5, 7, row_at)[:, None]
    height = np.zeros((h, w))
    if s["quilt"]:
        wave = np.abs(np.sin(np.pi * (level + noise((h, w), 30, 30) * 0.0025) / s["quilt"]))
        pucker = noise((h, w), 9, 2.2) * 0.0011 * np.exp(-wave * 3)
        height += (s["puff"] * wave ** 0.55 + pucker + noise((h, w), 16, 22) * 0.0016)
    deep = s["crease"]
    row_of = lambda metres: float(np.interp(-metres, -level[:, w // 2][4:-14], np.arange(h)[4:-14]))
    if deep:
        for turn_at in (-np.pi / 2, np.pi / 2):  # drawn towards the armpits
            cx = (turn_at / (2 * np.pi) + 0.5) * w
            for sign in (-1, 1):
                height += folds((h, w), 5, close_to(row_of(fit.mid_y - 0.02), 14, cx + sign * 42, 12), (18, 44), (2.5, 5), deep, (sign * 0.55, 0.25))
        height += folds((h, w), 26, close_to(row_of(waist_y), 9, w / 2, w), (16, 50), (2, 4.5), deep * (1.5 if s["waist"] else 1.0), (0, 0.16))
        height += folds((h, w), 16, anywhere(h, w, 0.25, 0.95), (24, 70), (4, 9), deep * 0.8, (0, 0.5))
        height += noise((h, w), 16, 20) * deep * 0.35 * body_part
    paint, own = paint_line(h, w)
    if s["placket"]:
        # The zip sits a little to one side under a flap, as real ones do.
        flap = smooth(0.034, 0.030, np.abs(xx - 0.004)) * is_front * (row_at > 2)[:, None]
        height += 0.0035 * flap
        zip_line = (np.abs(xx + 0.026) < 0.0032) & is_front & (row_at > 1.8)[:, None]
        paint[zip_line], own[zip_line] = 0.007, 1
        for k in range(6):  # press studs on the flap
            stud = (np.hypot(xx - 0.020, level - (fit.mid_y + 0.10 - k * 0.095)) < 0.0062) & is_front & outside
            paint[stud], own[stud] = 0.012, 1
            height += 0.0015 * stud
    if s["buttons"]:
        for k in range(5):
            spot = (np.hypot(xx - 0.012, level - (fit.mid_y - 0.02 - k * 0.105)) < 0.0105) & is_front
            paint[spot], own[spot] = 0.018, 1
            height += 0.003 * spot
        edge = np.exp(-((xx + 0.045) / 0.003) ** 2) * is_front * outside
        height -= 0.002 * edge
        lapel = is_front & (level > fit.mid_y - 0.02) & (np.abs(xx) < 0.035 + 0.6 * (level - fit.mid_y + 0.02) * 0.5) & outside
        height += 0.004 * gaussian_filter(lapel.astype(float), 1.2)
    side = np.abs(np.abs(theta) - np.pi / 2)
    height -= 0.0022 * np.exp(-(side / 0.012) ** 2) * outside
    if s["pockets"] == "flap":
        for sign in (-1, 1):
            px, py = xx - sign * 0.145, level - (fit.j["Pelvis"][1] + 0.005)
            bag = smooth(0.078, 0.072, np.abs(px)) * smooth(0.095, 0.089, np.abs(py + 0.02)) * is_front
            lid = smooth(0.082, 0.077, np.abs(px)) * smooth(0.030, 0.026, np.abs(py - 0.055)) * is_front
            height += 0.004 * bag + 0.005 * lid
    elif s["pockets"] == "slit":
        for sign in (-1, 1):
            along = level - (fit.j["Pelvis"][1] + 0.075)
            slit = np.exp(-((xx - sign * (0.135 + along * 0.32)) / 0.0035) ** 2) * (np.abs(along) < 0.08) * is_front
            height -= 0.0025 * slit
            line = slit > 0.75
            paint[line], own[line] = 0.03, 0.75
    hem_line = np.exp(-((level - (s["hem"] + 0.03)) / 0.0025) ** 2) * outside
    height -= 0.0016 * hem_line
    if s["yoke"]:
        height -= 0.0025 * np.exp(-((level - (fit.mid_y + 0.05)) / 0.0025) ** 2) * outside
    height = np.where(outside, height, 0)
    cloth = 1 + s["cloth"] * noise((h, w), 0.7, 0.7) + 0.05 * noise((h, w), 40, 40)
    cloth = cloth * np.where((row_at > len(full) - 2.2)[:, None] | (row_at < 0.6)[:, None], 0.35, 1)
    weight = fit.torso_weights(full, s["hem_weight"])
    body = wrap(full, weight, "jacket", tile, rect, height, cloth, (paint, own))
    if s["yoke"]:
        body.slot[body.pos[:, 1] > fit.mid_y + 0.05] = SLOT["second"]

    # Sleeves share one part of the picture.
    sleeves = []
    rect = (0, 0.565, 0.70, 0.30)
    h, w = round(rect[3] * TILE), round(rect[2] * TILE)
    for sd in "LR":
        n = 15
        path, t, a, b, length = fit.arm_path(sd, n)
        turn = np.linspace(-np.pi, np.pi, 17)
        spokes = a[:, None] * np.cos(turn)[None, :, None] + b[:, None] * np.sin(turn)[None, :, None]
        if (grid_normals(path[:, None] + spokes * 0.05, True) * spokes).sum() < 0:  # inside out on one of the arms
            spokes = spokes[:, ::-1]
        r = fill(cast(path[:, None], spokes, fit.body, fit.arm_faces[sd]))
        r = np.minimum(r, 0.105)
        soft = gaussian_filter(r[:, :-1], (1.2, 2.2), mode=("nearest", "wrap"))
        soft = np.concatenate([soft, soft[:, :1]], 1)
        done = (length / length[-1])[:, None]
        grow = s["sleeve"] * (1 + 0.25 * np.sin(np.pi * np.clip(done * 1.3 - 0.2, 0, 1)))
        # The first rows start inside the coat body, so the sleeve grows out of the shoulder.
        shape = np.minimum(soft, 0.085) * (0.72 + 0.28 * smooth(0, 0.13, length)[:, None]) + grow * smooth(0.02, 0.17, length)[:, None]
        shape[-1] = soft[-1] + 0.008
        shape[-2] = shape[-2] * 0.45 + (soft[-2] + 0.012) * 0.55
        tube = path[:, None] + spokes * shape[..., None]
        lip = path[-1:, None] - t[-1:, None] * 0.03 + spokes[-1:] * (shape[-1:, :, None] - 0.006)
        tube = np.concatenate([tube, lip])
        along = np.linspace(0, len(tube) - 1, h)[:, None] / (n - 1) * length[-1]
        angle = np.linspace(-np.pi, np.pi, w)[None]
        elbow = np.linalg.norm(fit.j[f"{sd} Forearm"] - path[0])
        if sd == "L":
            fold = np.zeros((h, w))
            if s["quilt"]:
                wave = np.abs(np.sin(np.pi * (along + noise((h, w), 20, 30) * 0.002) / s["quilt"]))
                fold += s["puff"] * 0.8 * wave ** 0.55 + noise((h, w), 7, 2.4) * 0.001 * np.exp(-wave * 3)
            bend = elbow / length[-1] * h * (n - 1) / n
            if s["crease"]:
                fold += folds((h, w), 20, close_to(bend, 13, w / 2, w), (22, 60), (2.5, 5.5), s["crease"] * 1.5, (0, 0.22))
                fold += folds((h, w), 14, anywhere(h, w, 0.08, 0.92), (24, 70), (3, 7), s["crease"] * 0.9, (0, 0.3))
                fold += folds((h, w), 9, close_to(h * 0.84, 7, w / 2, w), (20, 60), (2, 4), s["crease"] * 1.1, (0, 0.12))
            fold -= 0.0018 * np.exp(-((along - length[-1] + 0.035) / 0.002) ** 2)
            tint = 1 + s["cloth"] * noise((h, w), 0.7, 0.7) + 0.05 * noise((h, w), 30, 30)
            tint = np.where(along > length[-1] + 0.004, tint * 0.35, tint)
        w_arm = blur_weights(borrow(tube, fit.body, fit.arm_faces[sd] | fit.torso_faces, 12), 0.8, 1.5)
        sleeves.append(wrap(tube, w_arm, "jacket", tile, rect, fold, tint))
    return join(body, *sleeves)


def hood_down(fit, tile, fur=False, size=1.0):
    """Cloth folded behind the neck, open towards the front."""
    n = 17
    a = np.linspace(-1, 1, n)
    psi = np.radians(118) * a
    back = np.cos(a * np.pi / 2)
    base = fit.neck + np.array([0, -0.005, -0.008])
    radius = 0.098 * size + 0.022 * back
    path = base + np.stack([np.sin(psi) * radius * 1.05, 0.012 * (1 - back) - 0.018 * back, -np.cos(psi) * radius], -1)
    path[:, 1] -= 0.035 * smooth(0.75, 1, np.abs(a))
    out = unit(np.stack([np.sin(psi), 0.25 + 0 * psi, -np.cos(psi)], -1))
    along = unit(np.gradient(path, axis=0))
    up = unit(np.cross(along, out))
    up *= np.sign(up[:, 1:2])
    ring = np.linspace(0, 2 * np.pi, 11)
    ends = np.sqrt(np.clip(1 - np.abs(a) ** 6, 0.02, 1))
    tube = loft(path, out, up, ring, (0.030 + 0.034 * back) * ends * size, (0.026 + 0.020 * back) * ends * size)
    sag = smooth(-0.1, 1, -np.sin(ring)) * smooth(-0.9, 0.3, np.cos(ring))
    tube[..., 1] -= 0.055 * back[:, None] * sag[None]
    tube[:, -1] = tube[:, 0]
    if (grid_normals(tube, True) * (tube - path[:, None])).sum() < 0:
        tube = tube[:, ::-1]
    rect = (0.71, 0.565, 0.29, 0.30)
    h, w = round(rect[3] * TILE), round(rect[2] * TILE)
    fold = folds((h, w), 26, anywhere(h, w), (24, 70), (4, 9), 0.006, (np.pi / 2, 0.3)) + 0.0015 * noise((h, w), 9, 6)
    weight = np.zeros((*tube.shape[:2], len(BONES)))
    weight[..., BONE["Spine2"]], weight[..., BONE["Neck"]] = 0.75, 0.25
    made = [wrap(tube, weight, "jacket", tile, rect, fold)]
    if fur:
        edge = path + out * ((0.030 + 0.034 * back) * ends * 0.75 * size)[:, None] + up * (0.026 * ends * size)[:, None]
        made.append(fur_strip(edge, unit(out * 0.6 + up), weight[:, 0], tile, 0.034))
    return join(*made)


def hood_up(fit, tile, hair, fur=False):
    """A raised hood around the head, with the face showing."""
    eye = (fit.j["LEye"] + fit.j["REye"]) / 2
    centre = np.array([0, eye[1] + 0.005, eye[2] - 0.085])
    ahead = unit(np.array([0, -0.10, 1.0]))
    up = unit(np.array([0, 1, 0]) - ahead * ahead[1])
    side = np.array([1.0, 0, 0])
    n = 13
    polar = np.radians(np.linspace(0.3, 116, n))
    ring = np.linspace(-np.pi, np.pi, 23)  # starts and ends at the chin
    around = up[None] * np.cos(ring)[:, None] + side[None] * np.sin(ring)[:, None]
    dirs = -ahead * np.cos(polar)[:, None, None] + around[None] * np.sin(polar)[:, None, None]
    r = fill(cast(np.broadcast_to(centre, dirs.shape), dirs, hair))
    r = np.clip(r, 0.095, 0.135)
    soft = gaussian_filter(r[:, :-1], (2, 2.5), mode=("nearest", "wrap"))
    soft = np.concatenate([soft, soft[:, :1]], 1) + 0.030
    p = centre + dirs * soft[..., None]
    low = fit.neck[1] + 0.005
    chin = np.clip((eye[1] - 0.06 - p[..., 1]) / 0.08, 0, 1)
    p[..., 1] = np.where(p[..., 1] < low, low, p[..., 1])
    p[..., 0] *= 1 - 0.12 * chin
    # Below its widest place it falls straight down to the shoulders, outside the collar, so no neck shows from behind.
    lowest = p[..., 1].min()
    hang = np.clip((centre[1] - p[..., 1]) / (centre[1] - lowest), 0, 1)
    axis = np.stack([0 * hang, centre[2] + (fit.neck[2] - centre[2]) * hang], -1)
    out = p[..., [0, 2]] - axis
    far = np.linalg.norm(out, axis=-1).clip(1e-3)
    p[..., [0, 2]] = axis + out * np.maximum(0.128 * smooth(0, 0.3, hang) / far, 1)[..., None]
    p[..., 1] -= hang * (lowest - fit.neck[1] + 0.008)
    lip = p[-1:] + (centre + ahead * 0.05 - p[-1:]) * 0.12 - ahead * 0.03
    p = np.concatenate([p, lip])
    if (grid_normals(p, True)[:-1] * dirs).sum() < 0:
        p = p[:, ::-1]
    rect = (0.71, 0.565, 0.29, 0.30)
    h, w = round(rect[3] * TILE), round(rect[2] * TILE)
    fold = folds((h, w), 22, anywhere(h, w), (16, 44), (3, 7), 0.004, (0.4, 0.7))
    seam = np.exp(-((np.abs(np.linspace(-1, 1, w)) - 0.16) / 0.02) ** 2)[None]
    fold = fold - 0.0025 * seam
    weight = np.zeros((*p.shape[:2], len(BONES)))
    head = smooth(low + 0.005, low + 0.10, p[..., 1])
    weight[..., BONE["Head"]], weight[..., BONE["Neck"]], weight[..., BONE["Spine2"]] = head, (1 - head) * 0.5, (1 - head) * 0.5
    made = [wrap(p, weight, "jacket", tile, rect, fold)]
    if fur:
        edge = p[-2]
        made.append(fur_strip(edge, unit(unit(edge - centre) * 0.8 + ahead * 0.7), weight[-2], tile, 0.036))
    return join(*made)


def fur_strip(edge, out, weight, tile, length):
    """Tufts along an edge, in three leaning rows. Their picture is the fur corner of the tile."""
    x, y, w, h = 0, 0.87, 0.70, 0.13
    px, py, pw, ph = (round(v * TILE) for v in (x, y, w, h))
    if tile.mask[py + 2, px + 2] > 0:
        hair = np.zeros((ph, pw))
        for _ in range(900):
            at, lean, tall = rng.uniform(0, pw), rng.normal(0, 0.35), rng.uniform(0.55, 1) * ph
            rows = np.arange(int(tall))
            cols = (at + lean * rows + 4 * np.sin(rows / 14 + at)) % pw
            strength = (1 - rows / tall) ** 0.5
            hair[ph - 1 - rows, cols.astype(int)] = np.maximum(hair[ph - 1 - rows, cols.astype(int)], strength * rng.uniform(0.5, 1))
        cover = np.clip(gaussian_filter(hair, 0.7) * 2.4, 0, 1)
        tone = np.array([0.36, 0.27, 0.19]) * (0.45 + 0.9 * gaussian_filter(rng.random((ph, pw)), (6, 0.8)) * 1.4 * np.linspace(1.15, 0.55, ph)[:, None])[..., None]
        tile.shade[py:py + ph, px:px + pw] = tone
        tile.mask[py:py + ph, px:px + pw] = 0
        tile.cover = getattr(tile, "cover", np.ones((TILE, TILE)))
        tile.cover[py:py + ph, px:px + pw] = cover
    along = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(edge, axis=0), axis=1))])
    fine = np.linspace(0, along[-1], 26)
    line = np.stack([np.interp(fine, along, edge[:, k]) for k in range(3)], -1)
    lean = unit(np.stack([np.interp(fine, along, out[:, k]) for k in range(3)], -1))
    move = unit(np.gradient(line, axis=0))
    cross = unit(np.cross(move, lean))
    wt = np.stack([np.interp(fine, along, weight[:, k]) for k in range(weight.shape[1])], -1)
    parts = []
    for k, tilt in enumerate((-0.9, -0.15, 0.6)):
        tip = unit(lean + cross * tilt) * length * (1 + 0.18 * rng.standard_normal(len(line)))[:, None]
        for face in (0, 1):
            grid = np.stack([line + tip, line - tip * 0.12])
            grid = grid if face == 0 else grid[:, ::-1]
            m = wrap(grid, np.stack([wt, wt])[:, :: 1 if face == 0 else -1], "own", tile, (x, y, w, h), closed=False)
            m.normal = unit(np.stack([lean + unit(tip) * 0.6, lean])[:, :: 1 if face == 0 else -1].reshape(-1, 3))
            parts.append(m)
    return join(*parts)


def head_frame(joints):
    eye = (joints["LEye"] + joints["REye"]) / 2
    return eye, np.array([0, eye[1] + 0.012, eye[2] - 0.088])


def toque(joints, hair, tile, pom=False, slack=0.02, rect=(0, 0, 1, 0.42)):
    """A knitted hat fitted to one head, and the rule for what it hides."""
    eye, centre = head_frame(joints)
    turn = np.linspace(-np.pi, np.pi, 25)
    front = (np.cos(turn) + 1) / 2
    line = 0.045 * smooth(0.35, 0.95, front) - 0.012 - 0.022 * smooth(0.45, 0.0, front)
    start = np.arctan2(line, 0.095)
    rows = 12
    k = np.linspace(0, 1, rows)[::-1]
    tilt = start[None] + (np.pi / 2 - start[None]) * (k[:, None] ** 0.85)
    dirs = np.stack([np.sin(turn)[None] * np.cos(tilt), np.sin(tilt), np.cos(turn)[None] * np.cos(tilt)], -1)
    skull = cast(np.broadcast_to(centre, dirs.shape), dirs, hair)
    skull = np.minimum(fill(skull), 0.122)
    r = np.maximum(skull, 0.075)
    soft = gaussian_filter(r[:, :-1], (1.6, 2.6), mode=("nearest", "wrap"))
    soft = np.concatenate([soft, soft[:, :1]], 1)
    high = smooth(0.35, 1, k)[:, None]
    cuff = smooth(0.36, 0.33, k)[:, None]
    shape = soft + 0.006 + 0.007 * cuff + slack * high
    p = centre + dirs * shape[..., None]
    p[..., 2] -= slack * 0.8 * high  # the tip leans back
    lip = centre + dirs[-1:] * (np.minimum(skull[-1:], soft[-1:])[..., None] - 0.003) + [0, 0.010, 0]
    p = np.concatenate([p, lip])
    h, w = round(rect[3] * TILE), round(rect[2] * TILE)
    kk = np.interp(np.linspace(0, rows, h), np.arange(rows + 1), np.append(k, 0))[:, None]
    ribs = np.abs(np.sin(np.linspace(0, np.pi * 74, w)))[None] ** 0.8
    stitch = np.abs(np.sin(np.linspace(0, np.pi * 60, h)))[:, None]
    knit = 0.0022 * ribs * (0.75 + 0.25 * stitch) + 0.0012 * noise((h, w), 12, 12)
    knit -= 0.004 * np.exp(-((kk - 0.345) / 0.012) ** 2)
    weight = np.zeros((*p.shape[:2], len(BONES)))
    weight[..., BONE["Head"]] = 1
    made = [wrap(p, weight, "hat", tile, rect, knit, 0.92 + 0.16 * ribs)]
    if pom:
        top = p[0].mean(0) + [0, 0.018, -0.002]
        a, b = np.meshgrid(np.linspace(0.05, np.pi - 0.05, 8), np.linspace(-np.pi, np.pi, 13), indexing="ij")
        ball = np.stack([np.sin(a) * np.sin(b), np.cos(a), np.sin(a) * np.cos(b)], -1)
        fluff = 0.032 * (1 + 0.10 * rng.standard_normal(a.shape))
        fluff[:, -1] = fluff[:, 0]
        wt = np.zeros((*a.shape, len(BONES)))
        wt[..., BONE["Head"]] = 1
        r2 = (rect[0], rect[1] + rect[3] + 0.005, 0.3, 0.12)
        hh, ww = round(r2[3] * TILE), round(r2[2] * TILE)
        made.append(wrap(top + ball * fluff[..., None], wt, "hat", tile, r2, 0.004 * noise((hh, ww), 1.6, 1.6), 1 + 0.22 * noise((hh, ww), 1.2, 1.2)))

    def under(points):
        """How far each point is above the hat's edge, and how far out compared with the hat."""
        d = points - centre
        angle, flat = np.arctan2(d[:, 0], d[:, 2]), np.hypot(d[:, 0], d[:, 2])
        far = np.linalg.norm(d, axis=1)
        rise = np.arctan2(d[:, 1], flat) - np.interp(angle, turn, start)
        limit = np.interp(angle, turn, soft[-1]) + 0.002
        return rise, far, limit, d
    return join(*made), under


def cover_hair(mesh, under):
    """Cuts what a hat hides and presses the rest under its edge."""
    rise, far, limit, d = under(mesh.pos)
    hidden = rise > 0.16
    out = mesh.pick(~hidden[mesh.tri].all(1))
    rise, far, limit, d = under(out.pos)
    pull = np.where(rise > -0.03, np.minimum(1, limit / np.maximum(far, 1e-6)), 1)
    near = smooth(-0.35, -0.03, rise)
    pull = 1 + (np.minimum(1, limit * 1.05 / np.maximum(far, 1e-6)) - 1) * np.maximum(near, rise > -0.03)
    out.pos = out.pos + d * (pull - 1)[:, None]
    return out


def tuck_in(fit, mesh, cloth):
    """A headscarf whose ends go into the collar of a coat, where they would otherwise cut through its shoulders."""
    neck = fit.neck + np.array([0, -0.035, 0.004])  # as in jacket()
    turn = np.linspace(-np.pi, np.pi, 31)
    ring = np.stack([np.sin(turn), 0 * turn, np.cos(turn)], -1)
    wide = fill(cast(np.broadcast_to(neck + [0, 0.05, 0], ring.shape)[None], ring[None], fit.head, np.isin(fit.head.bone(), [BONE["Neck"]])))[0]
    wide = np.append(gaussian_filter1d(wide[:-1], 3, mode="wrap"), 0)
    wide[-1] = wide[0]
    off = mesh.pos - neck
    r, angle = np.hypot(off[:, 0], off[:, 2]), np.arctan2(off[:, 0], off[:, 2])
    inside = np.interp(angle, turn, wide) + 0.006
    edge = 0.045 - 0.022 * (np.cos(angle) + 1) / 2  # just under the top of the lowest collar
    free = smooth(0, 0.075, off[:, 1] - edge)
    pull = np.where(cloth & (r > inside), (inside + (r - inside) * free) / np.maximum(r, 1e-6), 1)
    out = mesh.pick(np.ones(len(mesh.tri), bool))
    used = np.unique(mesh.tri)
    out.pos = neck + off[used] * np.stack([pull, np.ones_like(pull), pull], -1)[used]
    own = out.normal.copy()
    out.renormal()
    out.normal = np.where((pull < 1)[used, None], out.normal, own)
    # Behind the neck the back lies further in than the collar, so there the cloth ends under the collar's fold.
    foot = neck[1] - 0.035 + 0.068 * smooth(0.2, -0.3, np.cos(angle))[used]
    above = out.pos[:, 1] > foot
    out.pos[:, 1] = np.maximum(out.pos[:, 1], foot)
    return out.pick(above[out.tri].any(1))


def gaiter(fit, tile, rect, heads):
    """A tube of fleece pulled up over the nose, wide enough for the chins of all these heads."""
    eye, centre = head_frame(fit.j)
    turn = np.linspace(-np.pi, np.pi, 21)
    front = (np.cos(turn) + 1) / 2
    top = eye[1] - 0.030 - 0.045 * (1 - front) ** 1.2
    low = fit.neck[1] - 0.02
    rows = 9
    k = np.linspace(0, 1, rows)[:, None]
    y = top[None] * (1 - k) + low * k
    mid = np.linspace(centre[2] + 0.005, fit.neck[2] + 0.012, rows)
    places = np.stack([0 * y, y, mid[:, None] * np.ones_like(y)], -1)
    dirs = np.broadcast_to(np.stack([np.sin(turn), 0 * turn, np.cos(turn)], -1), places.shape)
    r = np.max([fill(cast(places, dirs, head)) for head in heads], 0)
    r = np.clip(r, 0.05, 0.16)
    soft = gaussian_filter(r[:, :-1], (0.8, 1.1), mode=("nearest", "wrap"))
    soft = np.maximum(np.concatenate([soft, soft[:, :1]], 1), r) + 0.006 + 0.012 * smooth(0.55, 1, k)
    p = places + dirs * soft[..., None]
    h, w = round(rect[3] * TILE), round(rect[2] * TILE)
    fold = folds((h, w), 24, anywhere(h, w, 0.25, 1), (40, 130), (3, 6), 0.004, (0, 0.1))
    weight = np.zeros((*p.shape[:2], len(BONES)))
    head = smooth(low + 0.02, low + 0.09, p[..., 1])
    weight[..., BONE["Head"]], weight[..., BONE["Neck"]] = head, 1 - head
    return wrap(p, weight, "scarf", tile, rect, fold)


def scarf(fit, tile, rect, tail=True):
    """Two loose turns of knitted cloth and one hanging end."""
    parts = []
    x, y, w, h = rect
    hh, ww = round(h * 0.6 * TILE), round(w * TILE)
    fold = folds((hh, ww), 34, anywhere(hh, ww), (50, 150), (2.5, 5), 0.006, (0, 0.06)) + 0.0012 * np.abs(np.sin(np.linspace(0, 150, ww)))[None]
    for k, (lift, size, tilt) in enumerate(((0.002, 1.0, 0.16), (0.034, 0.90, -0.10))):
        turn = np.linspace(-np.pi, np.pi, 21)
        centre = fit.neck + np.array([0, lift - 0.005, 0.012])
        out = np.stack([np.sin(turn), 0 * turn, np.cos(turn)], -1)
        path = centre + out * np.array([0.088, 0, 0.092]) * size
        path[:, 1] += tilt * 0.06 * np.sin(turn) - 0.026 * (np.cos(turn) + 1) / 2
        ring = np.linspace(0, 2 * np.pi, 10)
        fat = 1 + 0.12 * np.sin(turn * 3 + k * 2)
        tube = loft(path, out, np.broadcast_to([0, 1.0, 0], out.shape), ring, 0.024 * fat, 0.034 * fat)
        if (grid_normals(tube, True) * (tube - path[:, None])).sum() < 0:
            tube = tube[:, ::-1]
        weight = np.zeros((*tube.shape[:2], len(BONES)))
        weight[..., BONE["Neck"]], weight[..., BONE["Spine2"]] = 0.45, 0.55
        # The tube runs around the neck, so its long side lies along the picture.
        parts.append(wrap(tube, weight, "scarf", tile, (x, y, w, h * 0.6), fold))
    if tail:
        places, dirs, r, down, around = fit.torso(fit.j["Pelvis"][1] + 0.1, 20, 30)
        mids = np.linspace(1.5, 16, 9)
        c = 15 + 1.6
        rows = []
        for m in mids:
            i = int(m)
            q = places[i] + dirs[i] * (r[i] + 0.034)
            at = np.array([[np.interp(c + dx, np.arange(31), q[:, a]) for a in range(3)] for dx in (-1.2, -0.4, 0.4, 1.2)])
            at += dirs[i][15] * np.array([-0.004, 0.006, 0.006, -0.004])[:, None]
            rows.append(at)
        rows = np.array(rows)
        weight = blur_weights(borrow(rows, fit.body, fit.torso_faces, 12))
        for back in (False, True):
            grid = rows[:, ::-1] - dirs[8][15] * 0.006 if back else rows
            parts.append(wrap(grid, weight[:, ::-1] if back else weight, "scarf", tile, (x, y + h * 0.62, w * 0.3, h * 0.38), closed=False))
    return join(*parts)


def boots(fit, tile, rect, shaft=0.27, thick=0.011, kind="snow"):
    """A pair of boots, built like a sock around calf, heel and toes, with a flat rubber sole."""
    x, y, w, h = rect
    hh, ww = round(h * TILE), round(w * TILE)
    made = []
    for sd in "LR":
        calf, foot, toe = (fit.j[f"{sd} {n}"] for n in ("Calf", "Foot", "Toe0"))
        faces = fit.foot_faces[sd]
        ahead = unit((toe - foot) * [1, 0, 1])
        leg = lambda yy: foot + (calf - foot) * (yy - foot[1]) / (calf[1] - foot[1])
        reach = cast((toe + [0, 0.025, 0])[None], ahead[None], fit.body, faces)[0]
        reach = 0.09 if np.isnan(reach) else reach
        tip = toe + ahead * (reach - 0.012) + [0, 0.028, 0]
        points = np.array([leg(shaft), leg(shaft * 0.75), leg(shaft * 0.5), foot + [0, 0.005, 0], foot * 0.62 + toe * 0.38 + [0, 0.018, 0], toe + [0, 0.030, 0], tip])
        t = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(points, axis=0), axis=1))])
        n = 15
        path = np.stack([np.interp(np.linspace(0, t[-1], 60), t, points[:, k]) for k in range(3)], -1)
        path = gaussian_filter1d(path, 4, axis=0, mode="nearest")
        path = path[np.linspace(0, 59, n).round().astype(int)]
        way = unit(gaussian_filter1d(np.gradient(path, axis=0), 1.0, axis=0, mode="nearest"))
        side = unit(np.cross([0, 1.0, 0.0], ahead))[None] * np.ones((n, 1))
        front = unit(np.cross(way, side))
        front *= np.sign((front * (ahead + [0, 0.6, 0])).sum(1, keepdims=True))
        ring = np.linspace(-np.pi, np.pi, 17)
        spokes = front[:, None] * np.cos(ring)[None, :, None] + side[:, None] * np.sin(ring)[None, :, None]
        r = fill(cast(path[:, None], spokes, fit.body, faces))
        r = np.clip(r, 0.02, 0.115)
        soft = gaussian_filter(r[:, :-1], (0.7, 1.2), mode=("nearest", "wrap"))
        soft = np.concatenate([soft, soft[:, :1]], 1)
        top = smooth(0.35, 0, np.linspace(0, 1, n))[:, None]
        p = path[:, None] + spokes * (soft + thick + 0.012 * top * (kind == "snow"))[..., None]
        cap = path[-1:, None] + spokes[-1:] * 0.012 + way[-1:, None] * 0.022
        lip = path[:1, None] + spokes[:1] * (soft[:1, :, None] - 0.004) - [0, 0.03, 0]
        end = np.repeat(path[-1:, None] + way[-1:, None] * 0.026, p.shape[1], 1)  # closes the toe
        p = np.concatenate([lip, p, cap, end])
        ground = -0.004
        p[..., 1] = np.maximum(p[..., 1], ground)
        # The sole is wider than the boot and drops straight down.
        low = smooth(0.032, 0.010, p[..., 1])
        middle = p.mean(1, keepdims=True)
        p += (p - middle) * [1, 0, 1] * low[..., None] * 0.05
        if (grid_normals(p, True)[3:-4] * (p[3:-4] - path[2:-2, None])).sum() < 0:
            p = p[:, ::-1]
        level = upsample(p[..., 1], hh, ww)
        paint, own = paint_line(hh, ww)
        if sd == "L":
            row = np.linspace(0, len(p) - 1, hh)[:, None] * np.ones((1, ww))
            rubber = smooth(0.062, 0.056, level) if kind == "snow" else smooth(0.026, 0.022, level)
            paint += 0.022 if kind == "snow" else 0.03
            own = np.maximum(own, rubber)
            liner = smooth(2.6, 2.2, row) if kind == "snow" else 0 * row
            paint = paint * (1 - liner[..., None]) + np.array([0.42, 0.38, 0.31]) * liner[..., None] * (1 + 0.3 * noise((hh, ww), 1.2, 1.2))[..., None]
            own = np.maximum(own, liner)
            fold = folds((hh, ww), 14, close_to(hh * 0.42, 14, ww / 2, ww), (16, 40), (2, 4), 0.003, (0, 0.2)) * (1 - own) + 0.004 * noise((hh, ww), 1.3, 1.3) * liner
            fold += 0.003 * rubber
            angle = np.abs(np.linspace(-np.pi, np.pi, ww))[None]
            laces = (angle < 0.42) & (row > 3) & (row < 9.5)
            fold += 0.0035 * laces * (np.abs(np.sin(row * 4.2 + np.where(np.linspace(-1, 1, ww)[None] > 0, 1, -1) * angle * 2.2)) > 0.55)
        weight = blur_weights(borrow(p, fit.body, faces, 10), 0.8, 1.5)
        made.append(wrap(p, weight, "shoes", tile, rect, fold, None, (paint.clip(0, 1), own.clip(0, 1))))
    return join(*made)


def backpack(fit, tile, rect, size=1.0, off=0.030):
    """A school pack with a front pocket, resting on the back of a jacket, with two shoulder straps."""
    places, dirs, r, down, around = fit.torso(fit.j["Pelvis"][1] + 0.02, 30, 48)
    surface = places + dirs * (r + off)
    back = surface[:, 0]
    top_y, low_y = fit.neck[1] - 0.045, fit.neck[1] - 0.045 - 0.43 * size
    rows, cols = 17, 25
    k = np.linspace(0, 1, rows)
    y = top_y + (low_y - top_y) * k
    against = np.interp(-y, -back[:, 1], back[:, 2])
    against = gaussian_filter1d(against, 3, mode="nearest")
    turn = np.linspace(-np.pi, np.pi, cols)
    end = np.clip(np.minimum(k / 0.16, (1 - k) / 0.10), 0, 1)
    end = np.sqrt(1 - (1 - end) ** 2.2)
    wide = 0.148 * size * (0.86 + 0.14 * smooth(0, 0.5, k)) * (0.25 + 0.75 * end)
    deep = (0.066 + 0.026 * smooth(0.15, 0.7, k)) * size * (0.12 + 0.88 * end)
    c, s = np.sin(turn), np.cos(turn)  # angle 0 faces away from the body
    sq = lambda v, e: np.sign(v) * np.abs(v) ** e
    p = np.stack([wide[:, None] * sq(c, 0.55)[None], y[:, None] * np.ones((1, cols)), (against - deep)[:, None] - deep[:, None] * sq(s, 0.6)[None]], -1)
    caps = [np.stack([p[i, :, 0] * 0.02, p[i, :, 1], p[i].mean(0)[2] + (p[i, :, 2] - p[i].mean(0)[2]) * 0.02], -1)[None] for i in (0, -1)]
    p = np.concatenate([caps[0], p, caps[1]])
    if (grid_normals(p, True)[3:-3] * (p[3:-3] - p[3:-3].mean(1, keepdims=True))).sum() < 0:
        p = p[:, ::-1]
    x, yy, w, h = rect
    main = (x, yy, w, h * 0.78)
    hh, ww = round(main[3] * TILE), round(main[2] * TILE)
    row, angle = np.linspace(0, 1, hh)[:, None], np.linspace(-np.pi, np.pi, ww)[None]
    outer = np.abs(angle) < 1.15
    pocket = smooth(0.50, 0.52, row) * smooth(0.93, 0.90, row) * smooth(0.98, 0.92, np.abs(angle))
    fold = 0.012 * pocket + folds((hh, ww), 26, anywhere(hh, ww), (14, 44), (3, 7), 0.003, (0, 0.8))
    paint, own = paint_line(hh, ww)
    for zipper in (np.abs(row - 0.545 - 0.02 * np.cos(angle * 1.6)) < 0.006, np.abs(row - 0.13 - 0.05 * (angle / 1.6) ** 2) < 0.006):
        zipper = zipper & outer
        paint[zipper], own[zipper] = 0.012, 1
        fold = fold - 0.002 * zipper
    fold = fold - 0.003 * np.exp(-((np.abs(angle) - 1.45) / 0.03) ** 2)
    weight = borrow(back[(back[:, 1] < top_y) & (back[:, 1] > low_y + 0.12)], fit.body, fit.torso_faces, 16).mean(0)
    made = [wrap(p, np.broadcast_to(weight, (*p.shape[:2], len(BONES))), "bag", tile, main, fold, 1 + 0.06 * noise((hh, ww), 0.8, 0.8), (paint, own))]
    # Straps: over the shoulder, down the front, back under the arm.
    strap = (x, yy + h * 0.80, w * 0.5, h * 0.18)
    for sign in (-1, 1):
        rows_at = np.array([5, 2.2, 0.8, 1.2, 3.2, 6, 9, 12, 14.5, 16.5, 18.5])
        turns = sign * np.radians([158, 150, 108, 64, 45, 41, 43, 50, 70, 112, 158])
        t = np.linspace(0, len(rows_at) - 1, 26)
        rr, aa = (np.interp(t, np.arange(len(rows_at)), v) for v in (rows_at, turns))
        rr, aa = gaussian_filter1d(rr, 1.2, mode="nearest"), gaussian_filter1d(aa, 1.2, mode="nearest")
        cc = (aa + np.pi) / (2 * np.pi) * 48
        line = np.stack([map_coordinates(surface[..., a], [rr, cc], order=1) for a in range(3)], -1)
        out = unit(np.stack([map_coordinates(dirs[..., a], [rr, cc], order=1) for a in range(3)], -1))
        line = gaussian_filter1d(line, 1.0, axis=0, mode="nearest") + out * 0.004
        go = unit(np.gradient(line, axis=0))
        side = unit(np.cross(go, out))
        half = 0.028 - 0.014 * smooth(14, 22, np.arange(26))
        grid = np.stack([line - side * half[:, None] - out * 0.006, line - side * half[:, None] * 0.8 + out * 0.007, line + side * half[:, None] * 0.8 + out * 0.007, line + side * half[:, None] - out * 0.006], 1)
        if (grid_normals(grid, False) * out[:, None]).sum() < 0:
            grid = grid[:, ::-1]
        wt = blur_weights(borrow(grid, fit.body, fit.torso_faces, 14), 1.5, 0.1)
        made.append(wrap(grid, wt, "bag", tile, strap, closed=False))
    return join(*made)


def gloves(body, joints, tile, rect):
    """The hands, a little thicker, with a cuff. Textured from position, because their picture is only knit."""
    made = []
    for sd in "LR":
        hand = body.pick(body.weight[body.tri][..., BONE[f"{sd} Hand"]].mean(1) > 0.45)
        # Join points split by texture seams, then puff out.
        _, first, same = np.unique(np.round(hand.pos, 4), axis=0, return_index=True, return_inverse=True)
        hand = Mesh(hand.pos[first], hand.normal[first], hand.uv[first], hand.weight[first], SLOT["glove"], tile.layer, same.reshape(-1)[hand.tri])
        hand.tri = hand.tri[(hand.tri[:, 0] != hand.tri[:, 1]) & (hand.tri[:, 1] != hand.tri[:, 2]) & (hand.tri[:, 0] != hand.tri[:, 2])]
        hand.renormal()
        hand.pos = hand.pos + hand.normal * 0.0042
        along = unit(joints[f"{sd} Hand"] - joints[f"{sd} Forearm"])
        d = hand.pos - joints[f"{sd} Hand"]
        a = unit(np.cross(along, [0, 0, 1.0]))
        hand.uv = np.stack([rect[0] + rect[2] * (0.5 + np.clip((d @ a) / 0.2, -0.48, 0.48)), rect[1] + rect[3] * np.clip(0.1 + (d @ along) / 0.24, 0.02, 0.98)], -1)
        made.append(hand)
    x, y, w, h = (round(v * TILE) for v in rect)
    tile.slope[y:y + h, x:x + w] = np.stack(np.gradient(0.0009 * np.abs(np.sin(np.linspace(0, 170, w)))[None] + 0.0008 * noise((h, w), 3, 3), axis=(1, 0)), -1) / 0.0016
    return join(*made)


def prop(size, bone, at, turn, tile, rect, colour, round_edge=0.2):
    """A small box, such as a phone, held by one bone."""
    corners = []
    for z in (1, 1, -1, -1):
        k = 1 if len(corners) in (1, 2) else 1 - round_edge
        s = np.array([[-1, -1], [1, -1], [1, 1], [-1, 1], [-1, -1]]) * k
        corners.append(np.concatenate([s, np.full((5, 1), z)], 1))
    p = np.array(corners) * np.array(size) / 2
    centre = [np.concatenate([np.zeros((5, 2)), np.full((5, 1), z)], 1)[None] * np.array(size) / 2 for z in (1, -1)]
    p = np.concatenate([centre[0], p, centre[1]])
    p = p @ np.asarray(turn).T + at
    if (np.cross(np.gradient(p, axis=0), np.gradient(p, axis=1)) * (p - np.asarray(at))).sum() < 0:
        p = p[:, ::-1]
    weight = np.zeros((*p.shape[:2], len(BONES)))
    weight[..., BONE[bone]] = 1
    m = wrap(p, weight, "own", tile, rect, closed=False)
    x, y, w, h = (round(v * TILE) for v in rect)
    tile.shade[y:y + h, x:x + w], tile.mask[y:y + h, x:x + w] = colour, 0
    return m


def umbrella(joints, tile, cloth, pole):
    """An open umbrella over the head. It hangs on the chest, so it stays upright, and the pose brings the right hand to it."""
    eye = (joints["LEye"] + joints["REye"]) / 2
    grip = joints["Spine2"] + np.array([-0.12, 0.06, 0.24])  # HOLD in web/src/crowd/motion.ts
    top = np.array([-0.07, eye[1] + 0.41, joints["Head"][2] + 0.18])
    up = unit(top - grip)
    side = unit(np.cross(up, [0, 0, 1.0]))
    ahead = np.cross(side, up)
    ribs, bend = 8, 1.25
    turn = np.linspace(0, 2 * np.pi, ribs * 3 + 1)[None]
    t = np.linspace(0.02, 1, 6)[:, None]
    panel = np.cos(np.pi / ribs) / np.cos((np.arange(ribs * 3 + 1) % 3 / 3 - 0.5) * 2 * np.pi / ribs)[None]
    r = 0.50 * np.sin(t * bend) / np.sin(bend) * (1 - 1.15 * (1 - panel) * t)
    drop = 0.15 * (1 - np.cos(t * bend)) / (1 - np.cos(bend)) * np.ones_like(turn)
    p = top + side * (r * np.cos(turn))[..., None] + ahead * (r * np.sin(turn))[..., None] - up * drop[..., None]
    if (grid_normals(p, True) @ up).sum() < 0:
        p = p[:, ::-1]
    chest = np.zeros(len(BONES))
    chest[BONE["Spine2"]] = 1
    h, w = round(cloth[3] * TILE), round(cloth[2] * TILE)
    near = np.abs((np.linspace(0, ribs, w) + 0.5) % 1 - 0.5)[None]
    seam = -0.0015 * np.exp(-((near / 0.05) ** 2)) * np.ones((h, 1))
    made = [wrap(p, np.broadcast_to(chest, (*p.shape[:2], len(BONES))), "umbrella", tile, cloth, seam)]
    # Handle, pole and tip in one tube.
    along = np.array([-0.075, -0.074, 0.055, 0.056, 0.5, np.linalg.norm(top - grip), np.linalg.norm(top - grip) + 0.045])
    thick = np.array([0.002, 0.013, 0.013, 0.0045, 0.0045, 0.0045, 0.002])
    ring = np.linspace(0, 2 * np.pi, 7)
    tube = grip + up * along[:, None, None] + (side * np.cos(ring)[:, None] + ahead * np.sin(ring)[:, None])[None] * thick[:, None, None]
    if (grid_normals(tube, True)[2:5] * (tube[2:5] - tube[2:5].mean(1, keepdims=True))).sum() < 0:
        tube = tube[:, ::-1]
    m = wrap(tube, np.broadcast_to(chest, (*tube.shape[:2], len(BONES))), "own", tile, pole)
    x, y, w, h = (round(v * TILE) for v in pole)
    tile.shade[y:y + h, x:x + w], tile.mask[y:y + h, x:x + w] = 0.32, 0
    tile.shade[y:y + h * 5 // 12, x:x + w] = 0.015
    return join(*made, m)


__all__ = ["Tile", "Fitter", "jacket", "hood_down", "hood_up", "toque", "cover_hair", "tuck_in", "gaiter", "scarf", "boots", "backpack", "gloves", "prop", "umbrella"]
