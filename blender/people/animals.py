"""Builds the campus animals from simple solids: white-tailed jackrabbit, black-billed magpie, Canada goose, squirrel.

  uv run -q --python 3.13 --with numpy --with scikit-image --with fast-simplification python blender/people/animals.py [preview.png]

Everything is our own work. Sizes follow field-guide measurements. Animals face +z with their feet at y = 0.
Writes web/public/people/animals.json and animals.bin: for each animal the points (place, normal, two coats of
colour, two bones with weights) and triangles.
"""
import json
import sys
import numpy as np
from skimage.measure import marching_cubes
import fast_simplification

OUT = "web/public/people/"


def turn(rx=0, ry=0, rz=0):
    """Turns in degrees, about x then y then z."""
    (cx, sx), (cy, sy), (cz, sz) = [(np.cos(np.radians(a)), np.sin(np.radians(a))) for a in (rx, ry, rz)]
    x = np.array([[1, 0, 0], [0, cx, -sx], [0, sx, cx]])
    y = np.array([[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]])
    z = np.array([[cz, -sz, 0], [sz, cz, 0], [0, 0, 1]])
    return z @ y @ x


def egg(centre, radii, rx=0, ry=0, rz=0):
    c, r, m = np.array(centre), np.array(radii), turn(rx, ry, rz)
    def distance(p):
        q = (p - c) @ m
        a = np.linalg.norm(q / r, axis=-1)
        b = np.linalg.norm(q / r**2, axis=-1)
        return a * (a - 1) / np.maximum(b, 1e-9)
    return distance


def limb(a, b, ra, rb):
    """A cone with round ends."""
    a, b = np.array(a, float), np.array(b, float)
    ab = b - a
    def distance(p):
        t = np.clip(((p - a) @ ab) / (ab @ ab), 0, 1)
        return np.linalg.norm(p - a - t[..., None] * ab, axis=-1) - (ra + (rb - ra) * t)
    return distance


def both(make):
    """The same part on the left (+x) and the right."""
    return [make(1), make(-1)]


def hare():
    parts = [
        (0, egg((0, .158, -.105), (.083, .102, .125), -8)),
        (1, egg((0, .150, .045), (.066, .080, .115), 6)),
        (1, limb((0, .185, .10), (0, .245, .155), .050, .036)),
        (2, egg((0, .272, .182), (.034, .038, .052), 18)),
        (2, limb((0, .264, .20), (0, .250, .243), .029, .017)),
        *[(3, p) for p in both(lambda s: egg((s * .027, .372, .137), (.019, .075, .009), -14, s * 28, -s * 11))],
        *[(4, p) for p in both(lambda s: limb((s * .034, .13, .085), (s * .031, .02, .112), .024, .012))],
        *[(4, p) for p in both(lambda s: egg((s * .031, .013, .126), (.014, .012, .026)))],
        *[(5, p) for p in both(lambda s: egg((s * .052, .108, -.10), (.040, .076, .088), -12))],
        *[(6, p) for p in both(lambda s: limb((s * .058, .020, -.165), (s * .058, .014, -.02), .019, .014))],
        (0, egg((0, .150, -.232), (.021, .034, .032), 20)),
    ]
    bones = [("hips", -1, (0, .16, -.12)), ("chest", 0, (0, .16, -.01)), ("head", 1, (0, .24, .15)), ("ears", 2, (0, .305, .16)), ("fore", 1, (0, .135, .09)), ("thigh", 0, (0, .125, -.10)), ("foot", 5, (0, .04, -.16))]
    def paint(p, n, grain):
        low = np.clip((.10 - p[:, 1]) / .05, 0, 1) * np.clip(1.2 - np.abs(p[:, 2]) * 3, 0, 1)
        under = np.clip(-n[:, 1] * 1.6, 0, 1) * (p[:, 1] < .24)
        back = np.array([.225, .185, .140]) * (0.8 + .5 * grain)[:, None]
        summer = mix(back, (.62, .58, .52), np.maximum(low * .5, under)[:, None])
        winter = np.array([.74, .73, .71]) * (0.93 + .12 * grain)[:, None]
        # Even in winter the face and ears keep a brown tinge.
        face = np.clip((p[:, 1] - .25) / .06, 0, 1) * np.clip((p[:, 2] - .10) / .05, 0, 1)
        winter = mix(winter, (.46, .40, .33), (face * .45)[:, None])
        tail = (p[:, 2] < -.212) & (p[:, 1] > .10)
        tips = p[:, 1] > .425
        for c in (summer, winter):
            c[tail] = (.78, .77, .75)
            c[tips] = (.018, .016, .015)
        return summer, winter
    return dict(name="hare", parts=parts, bones=bones, paint=paint, blend=.022, soft=.018, cell=.0055, want=1500, eyes=[((s * .031, .282, .192), .0075) for s in (1, -1)])


def magpie():
    parts = [
        (0, egg((0, .150, .005), (.041, .046, .088), -28)),
        (0, limb((0, .175, .045), (0, .205, .066), .036, .026)),
        (1, egg((0, .218, .076), (.024, .025, .032), 8)),
        (1, limb((0, .216, .098), (0, .209, .136), .0095, .003)),
        (2, limb((0, .125, -.065), (0, .098, -.15), .022, .011)),
        (2, egg((0, .082, -.215), (.023, .0075, .150), -13)),
        *[(3, p) for p in both(lambda s: egg((s * .036, .150, -.025), (.012, .032, .088), -20, -s * 6))],
        (4, egg((.150, .172, .010), (.125, .0050, .050), 0, 14)),
        (5, egg((-.150, .172, .010), (.125, .0050, .050), 0, -14)),
        (6, limb((.017, .115, .005), (.018, .012, .010), .008, .0035)),
        (7, limb((-.017, .115, .005), (-.018, .012, .010), .008, .0035)),
        (6, egg((.018, .005, .020), (.007, .004, .022))),
        (7, egg((-.018, .005, .020), (.007, .004, .022))),
    ]
    bones = [("body", -1, (0, .14, 0)), ("head", 0, (0, .195, .06)), ("tail", 0, (0, .13, -.065)), ("folded", 0, (0, .165, .03)), ("left", 0, (.030, .172, .01)), ("right", 0, (-.030, .172, .01)), ("legL", 0, (.017, .115, .005)), ("legR", 0, (-.017, .115, .005))]
    def paint(p, n, grain):
        c = np.tile(np.array([.013, .013, .015]), (len(p), 1))
        sheen = (np.abs(p[:, 0]) > .036) | (p[:, 2] < -.09)
        c[sheen] = (.010, .024, .040)
        belly = (p[:, 1] < .150 + p[:, 2] * .35) & (p[:, 1] > .095) & (p[:, 2] > -.07) & (p[:, 2] < .055) & (np.abs(p[:, 0]) < .040)
        shoulder = (np.abs(p[:, 0]) > .026) & (np.abs(p[:, 0]) < .055) & (p[:, 1] > .160) & (p[:, 2] > -.045) & (p[:, 2] < .03)
        # Open wings show white outer feathers with dark tips.
        fingers = (np.abs(p[:, 0]) > .15) & (np.abs(p[:, 0]) < .262) & (p[:, 2] < .038)
        c[belly | shoulder | fingers] = (.72, .72, .70)
        return c, c.copy()
    return dict(name="magpie", parts=parts, bones=bones, paint=paint, blend=.010, soft=.007, cell=.0034, want=1100, eyes=[((s * .0225, .223, .085), .0036) for s in (1, -1)], apart={3, 4, 5, 6, 7})


def goose():
    parts = [
        (0, egg((0, .350, -.02), (.122, .125, .235), -9)),
        (0, limb((0, .375, -.18), (0, .365, -.335), .070, .018)),
        (0, egg((0, .375, .125), (.090, .095, .105), -30)),
        *[(0, p) for p in both(lambda s: egg((s * .095, .378, -.075), (.034, .085, .225), -6, -s * 5))],
        (1, limb((0, .425, .175), (0, .515, .232), .056, .033)),
        (1, limb((0, .515, .232), (0, .590, .238), .033, .028)),
        (2, limb((0, .590, .238), (0, .735, .245), .028, .025)),
        (3, egg((0, .762, .268), (.027, .030, .046), 6)),
        (3, limb((0, .757, .300), (0, .747, .350), .0165, .0085)),
        *[(4 if s > 0 else 5, limb((s * .058, .26, -.02), (s * .058, .025, -.01), .022, .010)) for s in (1, -1)],
        *[(4 if s > 0 else 5, egg((s * .058, .010, .028), (.036, .008, .050))) for s in (1, -1)],
    ]
    bones = [("body", -1, (0, .34, -.02)), ("neck", 0, (0, .425, .165)), ("upper", 1, (0, .575, .238)), ("head", 2, (0, .735, .245)), ("legL", 0, (.058, .27, -.02)), ("legR", 0, (-.058, .27, -.02))]
    def paint(p, n, grain):
        bars = .5 + .5 * np.sin(p[:, 2] * 120 + np.abs(p[:, 0]) * 40)
        c = np.array([.135, .098, .070]) * (.75 + .35 * bars + .3 * grain)[:, None]
        chest = np.clip((p[:, 2] - .10) / .06, 0, 1) * np.clip((.42 - p[:, 1]) / .05, 0, 1)
        c = mix(c, (.40, .34, .27), chest[:, None])
        rump = (p[:, 2] < -.19) & (p[:, 1] < .36) | ((p[:, 1] < .29) & (p[:, 2] < -.05) & (p[:, 1] > .2))
        c[rump] = (.66, .64, .60)
        c[(p[:, 2] < -.285)] = (.016, .015, .015)
        neck = (p[:, 1] > .470 - (p[:, 2] - .2) * .4) & (p[:, 2] > .15)
        c[neck] = (.014, .013, .013)
        cheek = (p[:, 1] > .715) & (p[:, 1] < .772) & (p[:, 2] > .228) & (p[:, 2] < .275) & (np.abs(p[:, 0]) > .010) | ((p[:, 1] > .715) & (p[:, 1] < .74) & (p[:, 2] > .25) & (p[:, 2] < .285))
        c[cheek] = (.74, .73, .70)
        c[p[:, 1] < .20] = (.022, .020, .019)
        return c, c.copy()
    return dict(name="goose", parts=parts, bones=bones, paint=paint, blend=.030, soft=.024, cell=.0085, want=1500, eyes=[((s * .0245, .770, .284), .0048) for s in (1, -1)])


def squirrel():
    parts = [
        (0, egg((0, .068, -.045), (.040, .046, .064), -12)),
        (1, egg((0, .066, .025), (.030, .034, .054), -8)),
        (2, egg((0, .104, .080), (.021, .022, .032), 16)),
        (2, limb((0, .099, .098), (0, .092, .118), .013, .007)),
        *[(2, p) for p in both(lambda s: egg((s * .0145, .128, .072), (.0065, .013, .0045), -10))],
        *[(5, p) for p in both(lambda s: limb((s * .021, .055, .045), (s * .020, .008, .062), .011, .006))],
        *[(6, p) for p in both(lambda s: egg((s * .031, .045, -.055), (.017, .035, .036), -10))],
        *[(6, p) for p in both(lambda s: limb((s * .034, .010, -.065), (s * .034, .007, -.005), .009, .006))],
        (3, limb((0, .062, -.100), (0, .085, -.155), .014, .026)),
        (3, limb((0, .085, -.155), (0, .140, -.190), .026, .032)),
        (4, limb((0, .140, -.190), (0, .215, -.195), .032, .030)),
        (4, limb((0, .215, -.195), (0, .255, -.225), .030, .010)),
    ]
    bones = [("hips", -1, (0, .06, -.06)), ("chest", 0, (0, .065, -.01)), ("head", 1, (0, .09, .06)), ("tail", 0, (0, .065, -.100)), ("tip", 3, (0, .140, -.190)), ("fore", 1, (0, .058, .045)), ("hind", 0, (0, .055, -.055))]
    def paint(p, n, grain):
        under = (np.clip(-n[:, 1] * 1.5, 0, 1) * (p[:, 2] > -.1))[:, None]
        grey = mix(np.array([.150, .132, .112]) * (.75 + .5 * grain)[:, None], (.55, .53, .49), under)
        edge = np.clip((p[:, 2] < -.12) * (np.abs(n[:, 0]) - .3) * 1.4, 0, 1)[:, None]
        grey = mix(grey, (.40, .38, .35), edge)
        black = np.array([.020, .017, .015]) * (.7 + .6 * grain)[:, None]
        return grey, black
    return dict(name="squirrel", parts=parts, bones=bones, paint=paint, blend=.010, soft=.010, cell=.0036, want=1100, eyes=[((s * .0195, .109, .090), .0042) for s in (1, -1)])


def mix(a, b, t):
    return a + (np.array(b) - a) * t


def noise(p, size):
    """Smooth random speckle from 0 to 1."""
    q = p / size
    i = np.floor(q).astype(int)
    f = q - i
    f = f * f * (3 - 2 * f)
    total = np.zeros(len(p))
    for k in range(8):
        d = np.array([k & 1, k >> 1 & 1, k >> 2 & 1])
        c = i + d
        h = np.sin(c[:, 0] * 127.1 + c[:, 1] * 311.7 + c[:, 2] * 74.7) * 43758.5453
        total += (h - np.floor(h)) * np.prod(np.where(d, f, 1 - f), axis=1)
    return total


def build(spec):
    parts, k = spec["parts"], spec["blend"]
    # Wings and legs that move on their own do not melt into the body.
    apart = spec.get("apart", set())
    def field(p):
        body, out = None, None
        for bone, part in parts:
            d = part(p)
            if bone in apart:
                out = d if out is None else np.minimum(out, d)
            else:
                body = d if body is None else smooth(body, d, k)
        return body if out is None else np.minimum(body, out)
    def smooth(a, b, k):
        h = np.clip(.5 + .5 * (b - a) / k, 0, 1)
        return b + (a - b) * h - k * h * (1 - h)
    cell = spec["cell"]
    # Room to spare around everything.
    low, high = np.array([-.32, -.03, -.42]), np.array([.32, .86, .42])
    coarse = np.stack(np.meshgrid(*[np.arange(a, b, .015) for a, b in zip(low, high)], indexing="ij"), -1)
    near = coarse[field(coarse) < .02]
    low, high = near.min(0) - .02, near.max(0) + .02
    axes = [np.arange(a, b, cell) for a, b in zip(low, high)]
    grid = np.stack(np.meshgrid(*axes, indexing="ij"), -1)
    points, faces, _, _ = marching_cubes(field(grid), 0, spacing=(cell,) * 3)
    points = (points + low).astype(np.float32)
    points, faces = fast_simplification.simplify(points, faces.astype(np.int32), target_count=spec["want"], agg=4)
    points = points.astype(float)
    step = cell * .5
    normal = np.stack([field(points + step * e) - field(points - step * e) for e in np.eye(3)], -1)
    normal /= np.linalg.norm(normal, axis=1, keepdims=True) + 1e-9
    # Triangles run counter-clockwise seen from outside.
    a, b, c = (points[faces[:, i]] for i in range(3))
    if (np.cross(b - a, c - a) * normal[faces].mean(1)).sum() < 0:
        faces = faces[:, ::-1]
    held = np.zeros((len(points), len(spec["bones"])))
    distances = np.stack([part(points) for _, part in parts], -1)
    for i, (bone, _) in enumerate(parts):
        held[:, bone] = np.maximum(held[:, bone], np.exp(-np.maximum(distances[:, i], 0) / spec["soft"]))
    held[:, list(apart)] = np.where(held[:, list(apart)] > .92, 1, 0) if apart else 0
    if apart:
        rigid = held[:, list(apart)].max(1) == 1
        held[np.ix_(rigid, [b for b in range(held.shape[1]) if b not in apart])] = 0
    order = np.argsort(-held, axis=1)[:, :2]
    share = np.take_along_axis(held, order, 1)
    share[share[:, 1] < .12 * share[:, 0], 1] = 0
    share /= share.sum(1, keepdims=True)
    coats = spec["paint"](points, normal, noise(points, cell * 3))
    # Eyes are small dark balls of their own.
    ball, sides = octahedron()
    for centre, r in spec["eyes"]:
        head = next(i for i, b in enumerate(spec["bones"]) if b[0] == "head")
        faces = np.concatenate([faces, sides + len(points)])
        points = np.concatenate([points, ball * r + np.array(centre)])
        normal = np.concatenate([normal, ball])
        order = np.concatenate([order, np.tile([head, 0], (len(ball), 1))])
        share = np.concatenate([share, np.tile([1., 0.], (len(ball), 1))])
        coats = [np.concatenate([c, np.full((len(ball), 3), .006)]) for c in coats]
    return points, faces, normal, coats, order, share


def octahedron():
    v = np.array([[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]], float)
    f = np.array([[0, 2, 4], [4, 2, 1], [1, 2, 5], [5, 2, 0], [4, 3, 0], [1, 3, 4], [5, 3, 1], [0, 3, 5]])
    middle = {}
    v = list(v)
    out = []
    def mid(a, b):
        key = (min(a, b), max(a, b))
        if key not in middle:
            m = v[a] + v[b]
            v.append(m / np.linalg.norm(m))
            middle[key] = len(v) - 1
        return middle[key]
    for a, b, c in f:
        ab, bc, ca = mid(a, b), mid(b, c), mid(c, a)
        out += [[a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]]
    return np.array(v), np.array(out)


def preview(models, file):
    from PIL import Image
    rows = []
    for m in models:
        points, faces, normal, coats, _, _ = m
        for coat in coats[:2]:
            row = []
            for yaw in (90, 35, 180, 0):
                size = 260
                a = np.radians(yaw)
                r = np.array([[np.cos(a), 0, -np.sin(a)], [0, 1, 0], [np.sin(a), 0, np.cos(a)]])
                p, n = points @ r.T, normal @ r.T
                scale = size * .9 / max(np.ptp(points[:, 1]), np.ptp(points[:, 2]), np.ptp(points[:, 0]) * .8)
                sx, sy = size / 2 + p[:, 0] * scale - (points @ r.T)[:, 0].mean() * scale, size * .95 - p[:, 1] * scale
                image, depth = np.full((size, size, 3), .5), np.full((size, size), -1e9)
                for t in faces:
                    x, y = sx[t], sy[t]
                    d = (x[1] - x[0]) * (y[2] - y[0]) - (x[2] - x[0]) * (y[1] - y[0])
                    if d >= -1e-9: continue
                    x0, x1, y0, y1 = max(0, int(x.min())), min(size - 1, int(x.max()) + 1), max(0, int(y.min())), min(size - 1, int(y.max()) + 1)
                    if x1 < x0 or y1 < y0: continue
                    gx, gy = np.meshgrid(np.arange(x0, x1 + 1) + .5, np.arange(y0, y1 + 1) + .5)
                    b1 = ((gx - x[0]) * (y[2] - y[0]) - (x[2] - x[0]) * (gy - y[0])) / d
                    b2 = ((x[1] - x[0]) * (gy - y[0]) - (gx - x[0]) * (y[1] - y[0])) / d
                    inside = (b1 >= 0) & (b2 >= 0) & (b1 + b2 <= 1)
                    if not inside.any(): continue
                    w = np.stack([1 - b1 - b2, b1, b2], -1)[inside]
                    iy, ix, z = gy[inside].astype(int), gx[inside].astype(int), w @ p[t, 2]
                    front = z > depth[iy, ix]
                    w, iy, ix = w[front], iy[front], ix[front]
                    depth[iy, ix] = z[front]
                    nn = w @ n[t]
                    light = .4 * (.6 + .4 * nn[:, 1]) + 1.2 * np.clip(nn @ (np.array([.4, .7, .6])), 0, 1)
                    image[iy, ix] = (w @ coat[t]) * light[:, None]
                row.append(image)
            rows.append(np.concatenate(row, 1))
    half = (len(rows) + 1) // 2
    sheet = np.concatenate([np.concatenate(rows[:half]), np.concatenate(rows[half:half * 2])], 1)
    Image.fromarray((np.clip(sheet, 0, 1) ** (1 / 2.2) * 255).astype(np.uint8)).save(file)


manifest, blob, models = [], b"", []
for make in (hare, magpie, goose, squirrel):
    spec = make()
    model = build(spec)
    points, faces, normal, coats, bones, share = model
    models.append(model)
    n = len(points)
    entry = dict(name=spec["name"], points=n, corners=len(faces) * 3, at=len(blob), bones=[dict(name=a, parent=b, pivot=c) for a, b, c in spec["bones"]])
    code = lambda c: (np.clip(c, 0, 1) ** (1 / 2.2) * 255).round().astype(np.uint8)
    blob += points.astype("<f4").tobytes() + faces.astype("<u2").tobytes()
    blob += np.pad((normal * 127).round().astype(np.int8), ((0, 0), (0, 1))).tobytes()
    for coat in coats:
        blob += np.pad(code(coat), ((0, 0), (0, 1)), constant_values=255).tobytes()
    blob += np.concatenate([bones.astype(np.uint8), (share * 255).round().astype(np.uint8)], 1).tobytes()
    blob += b"\0" * (-len(blob) % 4)
    manifest.append(entry)
    print(spec["name"], n, "points", len(faces), "triangles", points.min(0).round(3), points.max(0).round(3))
json.dump(manifest, open(OUT + "animals.json", "w"), separators=(",", ":"))
open(OUT + "animals.bin", "wb").write(blob)
print(len(blob) // 1024, "kB")
if len(sys.argv) > 1:
    preview(models, sys.argv[1])
