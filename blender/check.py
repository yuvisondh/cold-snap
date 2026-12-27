"""Checks one finished model against the City shape and the budgets. Runs after every build. It only judges, so a change
here makes no model old (blender/stamp.mjs)."""
import functools
import json
import math

import numpy as np

from kit import city
from kit.mesh import bvh, samples, triangles

# Large or famous places may use more. Everything else keeps to the small budget.
LANDMARKS = {"TFDL", "MT", "HNSC", "MSC", "MH", "ENG_CCIT_ICT", "EEEL", "TI", "RC", "OO", "CHC_CHF", "KNA", "KNB", "AB", "SS"}
CELL = 0.5
VIEWS = 20000  # How many looks from outside. With fewer, buildings near a limit pass or fail by luck.
TWIN = 0.009
FLOAT = 0.05  # How far a wall may end above the drawn ground before it shows.


def budget(name):
    """Most triangles at the near level, and most bytes."""
    return (150_000, 2_000_000) if name in LANDMARKS else (40_000, 400_000)


def _raster(points, index, lo, shape):
    """Highest height over each grid square, or -inf."""
    grid = np.full(shape, -np.inf)
    for tri in points[index]:
        x, y, z = tri[:, 0], tri[:, 1], tri[:, 2]
        i0, i1 = (int(np.floor((v - lo[0]) / CELL)) for v in (x.min(), x.max()))
        j0, j1 = (int(np.floor((v - lo[1]) / CELL)) for v in (z.min(), z.max()))
        i0, j0, i1, j1 = max(i0, 0), max(j0, 0), min(i1, shape[0] - 1), min(j1, shape[1] - 1)
        if i1 < i0 or j1 < j0:
            continue
        px, pz = np.meshgrid(lo[0] + (np.arange(i0, i1 + 1) + 0.5) * CELL, lo[1] + (np.arange(j0, j1 + 1) + 0.5) * CELL, indexing="ij")
        det = (z[1] - z[2]) * (x[0] - x[2]) + (x[2] - x[1]) * (z[0] - z[2])
        if abs(det) < 1e-9:
            continue
        a = ((z[1] - z[2]) * (px - x[2]) + (x[2] - x[1]) * (pz - z[2])) / det
        b = ((z[2] - z[0]) * (px - x[2]) + (x[0] - x[2]) * (pz - z[2])) / det
        hit = (a >= -1e-6) & (b >= -1e-6) & (a + b <= 1 + 1e-6)
        y = np.where(hit, a * y[0] + b * y[1] + (1 - a - b) * y[2], -np.inf)
        grid[i0:i1 + 1, j0:j1 + 1] = np.maximum(grid[i0:i1 + 1, j0:j1 + 1], y)
    return grid


@functools.cache
def _drawn():
    """The grid the page draws the ground from (the survey with the corrections of the streets), and the outlines under
    buildings where no ground is drawn, each with its box."""
    meta, heights = city._terrain()
    grid = np.array(heights, float) * meta["scale"] + meta["base"]
    for i, height in json.loads((city.ROOT / "data/osm/streets.json").read_text())["lift"]:
        grid[i] = height
    rings = [[np.reshape(r, (-1, 2)).tolist() for r in o] for o in json.loads((city.ROOT / "data/city/streets.json").read_text())["inside"]]
    return meta, grid.reshape(meta["rows"], meta["cols"]), rings, np.array([[*np.min(o[0], 0), *np.max(o[0], 0)] for o in rings])


def drawn_ground(x, z):
    """Height of the ground as the page draws it, the same way as `Heights.base` in web/src/streets/heights.ts."""
    meta, grid, _, _ = _drawn()
    c, u = divmod((x - meta["x"]) / meta["cell"], 1)
    r, v = divmod((z - meta["z"]) / meta["cell"], 1)
    near = grid[np.ix_(np.clip(np.arange(r - 1, r + 3).astype(int), 0, meta["rows"] - 1), np.clip(np.arange(c - 1, c + 3).astype(int), 0, meta["cols"] - 1))]
    a, b = (np.array([(1 - t) ** 3, 3 * t**3 - 6 * t * t + 4, 3 * (1 - t) ** 3 - 6 * (1 - t) ** 2 + 4, t**3]) / 6 for t in (u, v))
    return float(b @ near @ a)


def _under_roof(x, z):
    _, _, rings, box = _drawn()
    for i in np.flatnonzero((box[:, 0] <= x) & (x <= box[:, 2]) & (box[:, 1] <= z) & (z <= box[:, 3])):
        if city.inside(rings[i][0], x, z) and not any(city.inside(hole, x, z) for hole in rings[i][1:]):
            return True
    return False


def floating(building, a):
    """[(wall, open metres, largest gap, (x, z) of it)] of the walls in the ground whose foot hangs over the drawn ground
    with nothing of the building behind the gap. Walls with a foot of their own are left alone."""
    found, tree = [], None
    for w in building.walls:
        ends = list(zip(w.points, w.points[1:]))
        lowest = min(city.ground_at(ax + (bx - ax) * t, az + (bz - az) * t) for (ax, az), (bx, bz) in ends for t in (0, 0.25, 0.5, 0.75, 1))
        if abs(w.base + w.bottom - (lowest - 0.5)) > 1e-6:  # As Building.wall sets the foot when it is given none.
            continue
        length, worst, spot = 0.0, 0.0, None
        for (ax, az), (bx, bz), (nx, nz) in ((*e, n) for e, n in zip(ends, w.normals)):
            size = math.dist((ax, az), (bx, bz))
            count = max(1, round(size / 0.25))
            for t in ((k + 0.5) / count for k in range(count)):
                x, z = ax + (bx - ax) * t, az + (bz - az) * t
                ground = drawn_ground(x + nx * 0.08, z + nz * 0.08)
                gap = w.base + w.bottom - ground
                if gap <= FLOAT or _under_roof(x + nx * 0.3, z + nz * 0.3):
                    continue
                tree = tree or bvh(a)[0]
                out, inwards = (x + nx * 0.45, z + nz * 0.45), (-nx, 0, -nz)
                hit = lambda y, far: tree.ray_cast((out[0], y, out[1]), inwards, far)[0] is not None  # noqa: E731
                if not hit(w.base + w.bottom + 0.06, 1.6):
                    continue  # No wall is drawn here.
                if all(hit(ground + gap * f, 2.2) for f in (0.15, 0.5, 0.85)):
                    continue  # Another part closes the gap.
                if tree.ray_cast((x + nx * 0.02, ground + gap * 0.5, z + nz * 0.02), (nx, 0, nz), 0.45)[0] is not None:
                    continue  # Another part stands right in front of it.
                length += size / count
                if gap > worst:
                    worst, spot = gap, (round(x, 1), round(z, 1))
        if length >= 0.3:
            found.append((w, length, worst, spot))
    return found


def check(building, a):
    """Returns (numbers to print, problems). `a` is the near level from Mesh.arrays()."""
    problems, numbers = [], {}
    ground = building.ground
    roofs = [r for r in city.roofs(building.faces) if r["y"] - ground > 1.5]
    city_points, city_index = [], []
    for r in roofs:
        flat = [(x, -z) for x, z in r["plan"]]
        base = len(city_points)
        city_points += [(p[0], p[1], p[2]) for p in r["face"][:len(flat)]]
        city_index += [[base + i for i in t] for t in building.triangulate(flat)]
    city_points = np.array(city_points)
    index, face = triangles(a)
    roof = a["body"][face] & (a["flat"][face, 1] > 0.25)
    points = np.concatenate([city_points, a["pos"][index[roof]].reshape(-1, 3)])
    lo = points[:, (0, 2)].min(0) - 1
    shape = tuple(np.ceil((points[:, (0, 2)].max(0) + 1 - lo) / CELL).astype(int))
    wanted, made = _raster(city_points, np.array(city_index), lo, shape), _raster(a["pos"], index[roof], lo, shape)
    want, have = np.isfinite(wanted), np.isfinite(made)
    numbers["footprint"] = round(float((want & have).sum() / want.sum()), 3)
    numbers["outside"] = round(float((have & ~want).sum() / want.sum()), 3)
    if numbers["footprint"] < 0.95:
        problems.append(f"covers only {numbers['footprint']:.0%} of the City footprint (at least 95%); a block or its roof is missing")
    if numbers["outside"] > 0.05:
        problems.append(f"{numbers['outside']:.0%} of the footprint lies outside the City shape (at most 5%)")

    worst = 0.0
    for r in roofs:
        if not r["flat"] or r["area"] < 0.05 * want.sum() * CELL * CELL:
            continue
        flat = [(x, -z) for x, z in r["plan"]]
        base = len(city_points)
        mask = _raster(np.array([(p[0], p[1], p[2]) for p in r["face"][:len(flat)]]), np.array(building.triangulate(flat)), lo, shape)
        spot = np.isfinite(mask) & have & (np.abs(wanted - mask) < 0.01)
        if spot.sum() < 20:
            continue
        error = float(np.median(made[spot] - wanted[spot]))
        allowed = max(0.5, 0.03 * (r["y"] - ground))
        worst = max(worst, abs(error), key=abs)
        if abs(error) > allowed:
            x, z = np.mean(r["plan"], axis=0)
            problems.append(f"the roof near {x:.0f},{z:.0f} is {error:+.1f} m from the City height (at most {allowed:.1f})")
    numbers["height_error"] = round(worst, 2)

    # Seen from all around and above, the first thing hit must face the viewer and have no twin right behind it.
    tree, owner = bvh(a, with_ground=True)
    rng = np.random.default_rng(1)
    middle, size = (a["pos"].min(0) + a["pos"].max(0)) / 2, np.linalg.norm(np.ptp(a["pos"], axis=0))
    wrong, hits, places, twins = 0, 0, [], {}
    targets = a["pos"][rng.integers(0, len(a["pos"]), VIEWS)] + rng.normal(0, 0.4, (VIEWS, 3))
    for target in targets:
        angle, height = rng.uniform(0, 2 * math.pi), rng.uniform(-0.02, 1.2)
        away = np.array([math.cos(angle) * math.cos(height), math.sin(height), math.sin(angle) * math.cos(height)])
        start = target + away * size
        if start[1] < ground:
            continue
        place, normal, k, _ = tree.ray_cast(start.tolist(), (-away).tolist())
        if k is None or k >= len(owner) or place[1] < city.ground_at(place[0], place[2]):
            continue  # Nothing there, or the ground is in the way.
        hits += 1
        # Two faces may share a place, such as both sides of a thin edge: then any of them may face the viewer.
        near = [(np.array(p - place), i) for p, _, i, _ in tree.find_nearest_range(place, TWIN) if i < len(owner)]
        there = [k] + [i for p, i in near if np.linalg.norm(p) < 0.01]
        out = a["flat"][owner[k]]
        for p, i in near:
            if owner[i] != owner[k] and np.dot(a["flat"][owner[i]], out) > 0.99 and np.linalg.norm(p - np.dot(p, out) * out) < 1e-4:
                pair = tuple(sorted(a["names"][a["mat"][owner[j]]] for j in (k, i)))
                twins.setdefault(pair, []).append([round(v, 1) for v in (place[0], place[1] - ground, place[2])])
                break
        if all(float(np.dot(a["flat"][owner[i]], away)) < -0.02 for i in there):
            wrong += 1
            places.append((a["names"][a["mat"][owner[k]]], [round(v, 1) for v in (place[0], place[1] - ground, place[2])]))
    numbers["wrong_side"] = round(wrong / max(hits, 1), 4)
    if wrong > 0.004 * hits:
        problems.append(f"{wrong} of {hits} views hit the back of a face (a hole or a flipped face), such as {places[:4]}")

    double = sum(map(len, twins.values()))
    numbers["double"] = round(double / max(hits, 1), 4)
    if double > 0.004 * hits:
        worst_pairs = sorted(twins.items(), key=lambda t: -len(t[1]))[:3]
        problems.append(f"{double} of {hits} views show two surfaces less than 1 cm apart, which flicker: "
                        + "; ".join(f"{' on '.join(pair)} at {spots[:2]}" for pair, spots in worst_pairs))

    high = max((w.bottom - min(w.ground(w.width * t) for t in (0, 0.5, 1)) for w in building.walls if w.block and w.block.foot is None), default=-1)
    if high > 0:
        problems.append("a wall ends above the ground")
    for w, length, gap, (x, z) in floating(building, a):
        problems.append(f"the {w.facing} wall hangs up to {gap:.2f} m over the drawn ground along {length:.1f} m, most at {x},{z}: give it a lower foot")
    families = {n.split("#")[0] for n in a["names"]}
    numbers["materials"] = len(families)
    if len(families) > 6:
        problems.append(f"uses {len(families)} material families (at most 6): {sorted(families)}")
    # A panel that takes the shade of the sheet behind it comes out nearly black.
    _, first, back = samples(a, 0)
    deep = (a["pos"] * a["nor"]).sum(1)
    mixed = len(np.unique(a["each"][np.abs(deep - deep[first][back]) > 0.012]))
    if mixed:
        problems.append(f"{mixed} faces take their shade from a surface more than 1 cm in front of or behind them (samples in kit/mesh.py)")
    numbers["triangles"] = len(index)
    if len(index) > budget(building.id)[0]:
        problems.append(f"{len(index)} triangles at the near level (at most {budget(building.id)[0]})")
    return numbers, problems
