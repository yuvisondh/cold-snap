"""A building: blocks from the City shape, their roofs, and parts that stand anywhere."""
import json
import math
import random
from collections import Counter
from pathlib import Path

from . import city
from .mesh import FAMILIES, Mesh
from .wall import Frame, Wall

# Signs ship as shapes inside the models, so they use a font whose licence is listed in ASSETS.md.
LETTERS = city.ROOT / "web/src/ui/fonts/overpass.woff2"
CAPITAL, BOLD = 0.458, 0.012  # Height of its capitals at size 1, and what makes its thin strokes a sign's.
COMPASS = {"N": 0, "NE": 45, "E": 90, "SE": 135, "S": 180, "SW": 225, "W": 270, "NW": 315}


class Block:
    """An upright solid with a flat roof. `top` is the roof surface; walls rise `parapet` metres above it.
    Change `top`, `parapet`, `material`, `bend` or `foot` before using `walls`."""

    def __init__(self, building, outline, top, foot=None, parapet=0.6, material=None):
        self.b, self.outline, self.top, self.foot = building, outline, top, foot
        self.parapet, self.material = parapet, material or building.material
        self.bend = 0  # Edges that turn less than this many degrees become one curved wall.
        self._walls, self.roofed = None, False

    def __repr__(self):
        return f"block of {city.area(self.outline):.0f} m2, roof at {self.top:.1f} m, {len(self.outline)} sides"

    @property
    def walls(self):
        if self._walls is None:
            n, o = len(self.outline), self.outline
            turn = []
            for i in range(n):
                a, b, c = o[i - 1], o[i], o[(i + 1) % n]
                t = math.degrees(math.atan2(b[0] - a[0], b[1] - a[1]) - math.atan2(c[0] - b[0], c[1] - b[1]))
                turn.append(abs((t + 180) % 360 - 180))
            corners = [i for i in range(n) if turn[i] >= max(self.bend, 0.01)] or [0]
            self._walls = []
            for i, start in enumerate(corners):
                count = (corners[(i + 1) % len(corners)] - start) % n or n
                self._walls.append(self.b.wall([o[(start + k) % n] for k in range(count + 1)], self.foot, self.top + self.parapet,
                                               self.material, smooth=count > 1, block=self))
        return self._walls

    def side(self, *facing):
        """Walls that face any of these compass directions: side("N", "NE")."""
        return [w for w in self.walls if w.facing in facing]

    def roof(self, surface, coping=None, inside=None, thick=0.3, lip=0.025, drop=0.12):
        """Flat roof with a parapet where nothing taller stands. `coping` caps it, `inside` faces the roof.
        Keep `lip` off 0.03: the wall's shade is sampled there and would come out black under the coping."""
        b, o, n, level = self.b, self.outline, len(self.outline), self.b.level
        self.roofed = True
        high = self.top + self.parapet
        inside, coping = inside or self.material, coping or self.material
        if level == 2 or self.parapet < 0.05:
            b.flat(o, high, surface, body=True)
            if self.parapet < 0.05:
                return
        else:
            # Without small notches, which would cross each other.
            ring = city.offset(city.simplify(o, 1.0), -min(2.0, thick + 1.2))
            both, strip = [*o, *ring], []
            if level == 0 and 0.3 * city.area(o) < city.area(ring) < city.area(o) and all(city.inside(o, *p) for p in ring):
                strip = b.triangulate([(x, -z) for x, z in o], hole=[(x, -z) for x, z in ring])
            # Where the roof is narrow the ring crosses itself and the strip would lie on top of it.
            drawn = sum(city.area([both[i] for i in t]) for t in strip)
            if strip and abs(drawn + city.area(ring) - city.area(o)) < 0.01 * city.area(o):
                # A border strip, so that the shade beside the parapet does not spread over the whole roof.
                for t in strip:
                    b.mesh.face(surface, [(both[i][0], b.ground + self.top, both[i][1]) for i in t], [both[i] for i in t], 0,
                                [0.6 if i < n else 0.1 for i in t], 0.5, None, True)
                b.flat(ring, self.top, surface, body=True)
            else:
                b.flat(o, self.top, surface, body=True)
        if level == 2:
            return
        # Parapet, as (offset from the wall, height, material) from the wall's face, over the top and down inside.
        up = coping != self.material and level == 0
        path = [(0.0, high - drop, coping), (lip, high - drop, coping), (lip, high, coping), (-thick - lip, high + 0.015, coping),
                (-thick - lip, high - drop, coping), (-thick, high - drop, inside), (-thick, self.top - 0.02, inside)] if up else \
               [(0.0, high, coping), (-thick, high, inside), (-thick, self.top - 0.02, inside)]
        rings = [city.offset(o, d) for d, _, _ in path]
        free = [self._free(i) for i in range(n)]
        for i in range(n):
            (ax, az), (bx, bz) = o[i], o[(i + 1) % n]
            length = math.dist(o[i], o[(i + 1) % n])
            if length < 1e-6:
                continue
            dx, dz = (bx - ax) / length, (bz - az) / length
            for u0, u1 in free[i]:
                joined0 = u0 < 0.01 and any(e > math.dist(o[i - 1], o[i]) - 0.01 for _, e in free[i - 1])
                joined1 = u1 > length - 0.01 and any(s < 0.01 for s, _ in free[(i + 1) % n])
                ends = []
                for (d, y, _), offset in zip(path, rings):
                    p = offset[i] if joined0 else (ax + dx * u0 - dz * d, az + dz * u0 + dx * d)
                    q = offset[(i + 1) % n] if joined1 else (ax + dx * u1 - dz * d, az + dz * u1 + dx * d)
                    ends.append(((p[0], b.ground + y, p[1]), (q[0], b.ground + y, q[1])))
                along = 0.0
                for k in range(len(path) - 1):
                    (p, q), (r, s) = ends[k], ends[k + 1]
                    step = math.dist(p, r)
                    b.mesh.face(path[k][2] if k < len(path) - 2 else inside, (p, q, s, r),
                                ((u0, along), (u1, along), (u1, along + step), (u0, along + step)), 1.0 if up and k == 2 else 0.0, 0.3, 0.5)
                    along += step

    def _free(self, i):
        """Stretches of edge i where no other block rises above the parapet, as [(u0, u1)]."""
        a, c = self.outline[i], self.outline[(i + 1) % len(self.outline)]
        if math.dist(a, c) < 1e-6:
            return []
        out = []
        for u0, u1, covers in self.b.beside(a, c, self):
            if not any(low < self.top and high > self.top + 0.2 for low, high in covers):
                if out and abs(out[-1][1] - u0) < 1e-6:
                    out[-1] = (out[-1][0], u1)
                else:
                    out.append((u0, u1))
        return out

    def soffit(self, material):
        """Underside of a block that starts above the ground (set `foot`)."""
        self.b.flat(self.outline, self.foot, material, down=True)

    def clutter(self, seed=1, count=6, material="metal#8d9091", keep=3.0):
        """Small roof things by chance: vent pipes, mushroom fans, hatches and drains, away from edges and taller parts."""
        b, rng = self.b, b_rng(self.b, seed)
        room = city.offset(self.outline, -keep)
        if city.area(room) < 4 or b.level == 2:
            return
        xs, zs = [p[0] for p in room], [p[1] for p in room]
        placed = 0
        for _ in range(count * 12):
            x, z, kind, size = rng.uniform(min(xs), max(xs)), rng.uniform(min(zs), max(zs)), rng.random(), rng.uniform(0.8, 1.3)
            if placed == count:
                break
            if not city.inside(self.outline, x, z) or not city.inside(room, x, z) or b.height_at(x, z) > self.top + 0.1:
                continue
            placed += 1
            spot = b.place(x, z, rng.choice((0, 90)), y=self.top)
            if kind < 0.45:
                spot.column(0, 0, 0, 0.55 * size, 0.07 * size, material, sides=8)
            elif kind < 0.75:
                spot.column(0, 0, 0, 0.35 * size, 0.22 * size, material, sides=10)
                spot.column(0, 0, 0.35 * size, 0.62 * size, 0.42 * size, material, sides=12, top=0.12)
            elif kind < 0.9:
                spot.box(-0.5 * size, 0.5 * size, 0, 0.4, -0.45, 0.45, material, bevel=0.03, back=True)
            else:
                spot.column(0, 0, 0, 0.03, 0.18, "metal#4a4a48", sides=10)


def b_rng(building, seed):
    return random.Random(f"{building.id}-{seed}")


class Building:
    """Everything a build.py works with. Heights are metres above `ground`, the main floor."""

    def __init__(self, folder, level=0):
        folder = Path(folder)
        self.id, self.level = folder.name, level
        self.spec = json.loads((folder / "spec.json").read_text())
        self.faces = [f for s in self.spec["shapes"] for f in city.shapes()[s]]
        self.mesh, self.walls, self.cells, self.blocks, self.slabs, self.warnings = Mesh(), [], [], [], [], []
        self.frames = Counter()  # What windows and doors are framed with, so that a public door can match them.
        self.material = "concrete#b5ada0"
        self._closed = False
        big = max(city.masses(self.faces), key=lambda m: city.area(m[0]))[0]
        around = sorted(city.ground_at(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)
                        for a, b in zip(big, big[1:] + big[:1]) for t in (0, 0.25, 0.5, 0.75))
        #: World height of the main floor. Set it first if the entrance is not at the average ground level.
        self.ground = round(around[len(around) // 2], 2)

    # --- chance ---

    @staticmethod
    def chance(*key):
        """A number from 0 to 1 that depends only on `key`, so it is the same at every level of detail."""
        total = 0.0
        for i, k in enumerate(key):
            total += round(k, 1) * (12.9898, 78.233, 37.719, 9.151)[i % 4]
        value = math.sin(total) * 43758.5453
        return value - math.floor(value)

    def rng(self, seed=0):
        """A random generator that repeats at every level of detail."""
        return b_rng(self, seed)

    # --- blocks ---

    def block(self, outline, top, foot=None, parapet=0.6, material=None):
        """A block with your own outline: (x, z) points in either direction. `top` and `foot` are metres above
        `ground`; without `foot` it stands in the ground."""
        if self._closed:
            raise ValueError("Make all blocks before filling the first wall, because they hide each other")
        outline = [tuple(p) for p in outline]
        made = Block(self, outline if city.area(outline) > 0 else outline[::-1], top, foot, parapet, material)
        self.blocks.append(made)
        return made

    def city_blocks(self, step=1.0, least=12.0, tolerance=0.35, parapet=0.6, above=2.0, level=False):
        """Blocks made from the City shape, biggest first. `step` joins roofs of similar height, `least` drops
        small ones (m2), `tolerance` straightens small jogs, `above` drops anything lower than this over its ground.
        Gentle slopes become flat, unless `level` leaves them out for `slopes`."""
        found = [(o, t) for o, t in city.masses(self.faces, step, least, tolerance, level) if t - min(city.ground_at(*p) for p in o) > above]
        kept = []
        for i, (outline, top) in enumerate(found):
            higher = [o for o, t in found if t > top + 0.05]
            spots, covers = _spots(outline), higher + [o for o, t in found[:i] if abs(t - top) <= 0.05]
            if spots and sum(any(city.inside(o, *p) for o in covers) for p in spots) > 0.85 * len(spots):
                continue
            # Reach a little into taller neighbours, so straightened edges leave no gap.
            push = []
            for a, c in zip(outline, outline[1:] + outline[:1]):
                length = math.dist(a, c) or 1
                nx, nz = -(c[1] - a[1]) / length * 0.4, (c[0] - a[0]) / length * 0.4
                hits = sum(any(city.inside(o, a[0] + (c[0] - a[0]) * t + nx, a[1] + (c[1] - a[1]) * t + nz) for o in higher)
                           for t in (0.1, 0.3, 0.5, 0.7, 0.9))
                push.append(0.5 if hits == 5 else 0.0)
            kept.append(self.block(city.offset(outline, push) if any(push) else outline, top - self.ground, parapet=parapet))
        return kept

    def rest(self):
        """Finishes everything you have not touched the way the spec describes it: walls, roofs and small roof
        things. On its own it already makes a decent building, so write only what the spec cannot say. If you made
        the blocks, call `slopes` too when the City has sloping roofs that none of them stands for."""
        roof, parts, facades = self.spec["roof"], self.spec["parts"], self.spec["facades"]
        if not self.blocks:
            self.city_blocks(parapet=max(roof.get("parapet_m") or 0.0, 0.0), level=True)
            self.slopes(roof.get("material") or "roof#6b645c")
        # The spec counts from the City's lowest point, blocks from the main floor.
        main = max(self.blocks, key=lambda k: city.area(k.outline), default=None)
        lift = min((p["roof_m"] - main.top for p in parts), key=abs) if main else 0.0
        dressing = []
        for block in self.blocks:
            part = min(parts, key=lambda p: abs(p["roof_m"] - lift - block.top))
            if block.top + lift > max(p["roof_m"] for p in parts) + 1.5:
                part = None  # Plant rooms and lift heads.
            mine = [f for f in facades if part and f["part"] == part["name"]] or facades
            if not any(w.cell.used for w in block.walls):
                block.material = mine[0]["wall"]
            dressing.append((block, part, mine))
        for block, part, mine in dressing:
            for wall in block.walls:
                if not wall.cell.used:
                    wall.dress(next((f for f in mine if wall.facing in f["sides"]), mine[0]), part) if part else wall.cell.fill()
        surface = roof.get("material") or "gravel#8b8983"
        surface = surface.replace("roof#", "gravel#") if surface.split("#")[0] in ("roof", "gravel") else "gravel#8b8983"
        for i, (block, _, mine) in enumerate(dressing):
            if not block.roofed:
                block.roof(surface, coping=mine[0].get("trim") if (mine[0].get("trim") or "").startswith("metal") else None)
                block.clutter(seed=i, count=round(min(14, city.area(block.outline) / 150)))

    def slopes(self, surface):
        """Draws the sloping and curved City roofs that no block stands for, and dresses the walls under them the
        way the spec describes. Make your blocks and slabs first: what they already stand for is left out."""
        parts, facades = self.spec["parts"], self.spec["facades"]
        bare, roofs = [], city.roofs(self.faces, 0.05)
        for r in roofs:
            spots = _spots(r["plan"]) or [tuple(sum(p[k] for p in r["plan"]) / len(r["plan"]) for k in (0, 1))]
            stand = [city.offset(b.outline, 0.3) for b in self.blocks if b.top + b.parapet + self.ground > (r["low"] + r["top"]) / 2 - 1.0]
            stand += [o for o, top in self.slabs if abs(top + self.ground - r["y"]) < 0.5]
            if sum(any(city.inside(o, *s) for o in stand) for s in spots) < 0.5 * len(spots):
                bare.append(r["plan"])
                self._raw(r["face"], r["normal"], surface)
        for face in self.faces if bare else ():
            n, size = city.newell(face)
            if abs(n[1]) > 0.3 or size < 0.05:
                continue
            k = math.hypot(n[0], n[2])
            nx, nz = n[0] / k, n[2] / k
            along = sorted(face, key=lambda p: p[0] * nz - p[2] * nx)
            mx, mz = (along[0][0] + along[-1][0]) / 2, (along[0][2] + along[-1][2]) / 2
            if -math.inf < city.height_at(roofs, mx - nx * 0.2, mz - nz * 0.2) < city.height_at(roofs, mx + nx * 0.2, mz + nz * 0.2) - 0.3:
                # The City drew it facing the higher roof.
                nx, nz, n, face, along = -nx, -nz, tuple(-v for v in n), face[::-1], along[::-1]
            # The roof may stop a little behind its wall.
            if not any(city.inside(plan, mx - nx * d, mz - nz * d) for plan in bare for d in (0.2, 0.7, 1.2)):
                continue
            (ax, _, az), (cx, _, cz) = along[0], along[-1]
            # Outer walls get windows up to the eaves. Steps between two roofs stay as the City measured them.
            ends = [[p[1] for p in face if math.hypot(p[0] - x, p[2] - z) < 0.1] for x, z in ((ax, az), (cx, cz))]
            eaves, foot = min(max(e) for e in ends), max(min(e) for e in ends)
            tall = [b.outline for b in self.blocks if b.top + b.parapet + self.ground > eaves - 0.3]
            if any(city.inside(city.offset(o, 0.3), mx, mz) and not city.inside(city.offset(o, -0.3), mx, mz) for o in tall):
                continue  # A block's own wall stands here.
            part = min(parts, key=lambda p: abs(p["roof_m"] - eaves + city.ground_at(ax, az)))
            wall = self.wall([(ax, az), (cx, cz)], None, eaves - self.ground)
            mine = [f for f in facades if f["part"] == part["name"]] or facades
            look = next((f for f in mine if wall.facing in f["sides"]), mine[0])
            if wall.width > 2.5 and wall.top - wall.bottom > 2.9 and foot < city.ground_at(ax, az) + 0.5:
                wall.dress(look, part)
                face = _above(face, eaves)
            else:
                wall.cell.used = True  # Drawn as it is, below.
            if len(face) > 2:
                self._raw(face, n, look["wall"])

    def block_at(self, x, z):
        """The tallest block over a plan point."""
        return max((b for b in self.blocks if city.inside(b.outline, x, z)), key=lambda b: b.top)

    def height_at(self, x, z):
        return max((b.top for b in self.blocks if city.inside(b.outline, x, z)), default=city.ground_at(x, z) - self.ground)

    def beside(self, a, c, own=None):
        """Cuts the line a-c where other blocks start or end just outside it: [(u0, u1, [(low, high)])]."""
        length = math.dist(a, c)
        dx, dz = (c[0] - a[0]) / length, (c[1] - a[1]) / length
        ox, oz = a[0] - dz * 0.05, a[1] + dx * 0.05
        others = [b for b in self.blocks if b is not own]
        cuts = {0.0, length}
        for other in others:
            for (px, pz), (qx, qz) in zip(other.outline, other.outline[1:] + other.outline[:1]):
                ex, ez = qx - px, qz - pz
                cross = dx * ez - dz * ex
                if abs(cross) < 1e-9:
                    continue
                u = ((px - ox) * ez - (pz - oz) * ex) / cross
                t = ((px - ox) * dz - (pz - oz) * dx) / cross
                if 0 <= t <= 1 and 0.02 < u < length - 0.02:
                    cuts.add(u)
        cuts = sorted(cuts)
        out = []
        for u0, u1 in zip(cuts, cuts[1:]):
            if u1 - u0 < 0.01:
                continue
            m = (u0 + u1) / 2
            covers = [(-99.0 if o.foot is None else o.foot, o.top) for o in others if city.inside(o.outline, ox + dx * m, oz + dz * m)]
            out.append((u0, u1, covers))
        return out

    # --- walls ---

    def wall(self, points, bottom, top, material=None, smooth=False, block=None):
        """A wall of your own along (x, z) points, left to right seen from outside. `bottom` None means in the ground."""
        if bottom is None:
            spots = [city.ground_at(a[0] + (c[0] - a[0]) * t, a[1] + (c[1] - a[1]) * t)
                     for a, c in zip(points, points[1:]) for t in (0, 0.25, 0.5, 0.75, 1)]
            bottom = min(spots) - self.ground - 0.5
        return Wall(self, points, self.ground, bottom, top, material or self.material, smooth, block)

    def _show(self, wall):
        self._closed = True
        out = []
        for (a, c), start in zip(zip(wall.points, wall.points[1:]), wall.us):
            for u0, u1, covers in (self.beside(a, c, wall.block) if wall.block else [(0, math.dist(a, c), [])]):
                spans = [(wall.bottom, wall.top)]
                for low, high in covers:
                    spans = [s for lo, hi in spans for s in ((lo, min(hi, low)), (max(lo, high), hi)) if s[1] - s[0] > 0.01]
                out += [(start + u0, start + u1, lo, hi) for lo, hi in spans]
        # Join stretches that show the same height.
        joined = []
        for s in sorted(out, key=lambda s: (s[2], s[3], s[0])):
            if joined and joined[-1][2:] == s[2:] and abs(joined[-1][1] - s[0]) < 1e-6:
                joined[-1] = (joined[-1][0], *s[1:])
            else:
                joined.append(s)
        wall.showing = joined

    def visible(self, cell):
        """The parts of a cell that no other block covers, as (u0, u1, v0, v1)."""
        wall = cell.wall
        if wall.showing is None:
            self._show(wall)
        out = []
        for u0, u1, v0, v1 in wall.showing:
            a, b, c, d = max(u0, cell.u0), min(u1, cell.u1), max(v0, cell.v0), min(v1, cell.v1)
            if b - a > 1e-4 and d - c > 1e-4:
                out.append((a, b, c, d))
        return out

    def share(self, cell):
        """How much of a cell can be seen, 0 to 1."""
        area = cell.w * cell.h
        return sum((b - a) * (d - c) for a, b, c, d in self.visible(cell)) / area if area > 1e-9 else 0.0

    # --- parts anywhere ---

    def place(self, x, z, facing="S", y=None):
        """A spot for free-standing parts: u = 0 at (x, z), growing to the right of someone looking at it;
        d comes towards them. `facing` is a compass letter or degrees; `y` defaults to the roof or ground there."""
        angle = math.radians(COMPASS.get(facing, facing) if isinstance(facing, str) else facing)
        nx, nz = math.sin(angle), -math.cos(angle)
        return Frame(self, [(x, z), (x + nz, z - nx)], self.ground + (self.height_at(x, z) if y is None else y))

    def unit(self, x, z, w, l, h, facing="S", material="metal#a9adae", louvre=None, y=None, fans=1):
        """Rooftop machine on a curb: `w` across, `l` deep, `h` high, louvred front and back, fans on top."""
        if self.level == 2 and w * l * h < 12:
            return
        spot = self.place(x, z, facing, y)
        spot.box(-w / 2 - 0.05, w / 2 + 0.05, 0, 0.25, -l / 2 - 0.05, l / 2 + 0.05, "metal#6f7273", back=True, under=False)
        spot.box(-w / 2, w / 2, 0.25, h, -l / 2, l / 2, material, bevel=0.03, back=True, under=False)
        if self.level:
            return
        for side in (1, -1):
            d = side * (l / 2 + 0.012)
            n = max(1, int((h - 0.8) / 0.14))
            for i in range(n):
                v = 0.6 + i * 0.14
                a, b = (-w * 0.4, w * 0.4) if side > 0 else (w * 0.4, -w * 0.4)
                spot.plate([(a, v, d), (b, v, d), (b, v + 0.12, d - side * 0.01 + side * 0.03), (a, v + 0.12, d + side * 0.02)], louvre or "metal#55595b", dirt=0.4)
        for i in range(fans):
            u = w * ((i + 0.5) / fans - 0.5)
            spot.column(u, 0, h, h + 0.22, min(w / fans, l) * 0.36, "metal#55595b", sides=14)

    def stack(self, x, z, height, radius=0.25, material="metal#b9bcbd", cone=True, y=None):
        """Exhaust stack with a tapered top."""
        spot = self.place(x, z, y=y)
        body = height * (0.72 if cone else 1)
        spot.column(0, 0, 0, body, radius, material, sides=12)
        if cone:
            spot.column(0, 0, body, height, radius, material, sides=12, top=radius * 0.55)

    def flat(self, outline, height, material, down=False, dirt=0.15, body=False):
        """A level surface over an (x, z) outline, facing up, or down for a soffit."""
        points = [(x, -z) for x, z in outline]
        y = self.ground + height
        for t in self.triangulate(points):
            t = t[::-1] if down else t
            self.mesh.face(material, [(outline[i][0], y, outline[i][1]) for i in t], [outline[i] for i in t], 0, dirt, 0.5, None, body)

    def slab(self, outline, bottom, top, material, soffit=None, upper=None):
        """A solid plate over an outline: roof overhangs, canopies, plinths."""
        outline = outline if city.area(outline) > 0 else outline[::-1]
        self.slabs.append((outline, top))
        self.flat(outline, top, upper or material)
        self.flat(outline, bottom, soffit or material, down=True)
        along = 0.0
        for a, c in zip(outline, outline[1:] + outline[:1]):
            step = math.dist(a, c)
            low, high = self.ground + bottom, self.ground + top
            self.mesh.face(material, ((a[0], low, a[1]), (c[0], low, c[1]), (c[0], high, c[1]), (a[0], high, a[1])),
                           ((along, low), (along + step, low), (along + step, high), (along, high)), 0.0, 0.3)
            along += step

    def city_faces(self, wanted, roof, wall):
        """Draws raw City faces, for sloping roofs and odd shapes. `wanted` gets (kind, normal, points) with
        world points, where kind is "roof" or "wall", and says which to keep."""
        for face in self.faces:
            normal, size = city.newell(face)
            kind = "wall" if abs(normal[1]) < 0.3 else "roof"
            if size >= 0.05 and normal[1] >= -0.3 and wanted(kind, normal, face):
                self._raw(face, normal, roof if kind == "roof" else wall)

    def _raw(self, face, normal, material):
        """One City face as it is."""
        upright = abs(normal[1]) < 0.3
        ux, uz = (normal[2], -normal[0]) if upright else (1.0, 0.0)
        k = math.hypot(ux, uz)
        flat = [((x * ux + z * uz) / k, y if upright else -z / max(normal[1], 0.2)) for x, y, z in face]
        for t in self.triangulate(flat):
            self.mesh.face(material, [tuple(face[i]) for i in t], [flat[i] for i in t], 0, 0.2, 0.5, None, True)

    def tube(self, points, radius, material, sides=6):
        """A round bar through world points."""
        for a, c in zip(points, points[1:]):
            length = math.dist(a, c)
            if length < 1e-6:
                continue
            d = [(c[k] - a[k]) / length for k in range(3)]
            s = (0, 1, 0) if abs(d[1]) < 0.9 else (1, 0, 0)
            e = (d[1] * s[2] - d[2] * s[1], d[2] * s[0] - d[0] * s[2], d[0] * s[1] - d[1] * s[0])
            k = math.sqrt(sum(v * v for v in e))
            e = [v / k for v in e]
            f = (d[1] * e[2] - d[2] * e[1], d[2] * e[0] - d[0] * e[2], d[0] * e[1] - d[1] * e[0])
            ring = [tuple(e[k] * math.cos(t) + f[k] * math.sin(t) for k in range(3)) for t in (2 * math.pi * i / sides for i in range(sides + 1))]
            for i, (m, n) in enumerate(zip(ring, ring[1:])):
                points4 = [tuple(p[k] + r[k] * radius for k in range(3)) for p, r in ((a, m), (a, n), (c, n), (c, m))]
                arc = 2 * math.pi * radius / sides
                self.mesh.face(material, points4, ((0, arc * i), (0, arc * (i + 1)), (length, arc * (i + 1)), (length, arc * i)), 0.3, 0.2, 0.5, (m, n, n, m))

    def lettering(self, frame, text, u, v, height, material, d, depth, align, bold):
        import bpy
        curve = bpy.data.curves.new("sign", "FONT")
        curve.font = bpy.data.fonts.load(str(LETTERS), check_existing=True)
        size = height / (CAPITAL + 2 * bold * BOLD)
        curve.body, curve.align_x, curve.size, curve.resolution_u, curve.extrude = text, align, size, 1, depth / 2
        curve.offset = bold * BOLD * size
        thing = bpy.data.objects.new("sign", curve)
        mesh = thing.to_mesh()
        points = [frame.at(u + p.co.x, v + p.co.y, d + p.co.z + depth / 2) for p in mesh.vertices]
        for polygon in mesh.polygons:
            ring = list(polygon.vertices)
            if not depth and polygon.normal.z < 0:
                continue
            for i in range(1, len(ring) - 1):
                t = (ring[0], ring[i], ring[i + 1])
                self.mesh.face(material, [points[k] for k in t], [(mesh.vertices[k].co.x, mesh.vertices[k].co.y) for k in t], 0, 0.1)
        thing.to_mesh_clear()
        bpy.data.objects.remove(thing)
        bpy.data.curves.remove(curve)

    @staticmethod
    def triangulate(points, keep_order=False, hole=()):
        """Index triples covering a flat outline of 2D points, all anticlockwise. Points of `hole` count on."""
        from mathutils import Vector
        from mathutils.geometry import tessellate_polygon
        if len(points) == 3 and not hole:
            tris = [(0, 1, 2)]
        else:
            tris = tessellate_polygon([[Vector((x, y, 0)) for x, y in ring] for ring in (points, hole) if ring])
        want = 1.0
        if keep_order:
            want = sum(ax * by - bx * ay for (ax, ay), (bx, by) in zip(points, points[1:] + points[:1]))
        every, out = [*points, *hole], []
        for a, b, c in tris:
            (ax, ay), (bx, by), (cx, cy) = every[a], every[b], every[c]
            size = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay)
            if abs(size) > 1e-9:
                out.append((a, b, c) if size * want > 0 else (a, c, b))
        return out

    # --- the end ---

    def finish(self):
        """Fills what was forgotten, so a building never has holes."""
        for block in self.blocks:
            block.walls
        forgotten = {}
        for cell in list(self.cells):
            if not cell.used:
                if self.share(cell) > 0:
                    forgotten.setdefault(repr(cell.wall), []).append(cell)
                cell.fill()
        for wall, cells in forgotten.items():
            self.warnings.append(f"{len(cells)} unfilled cell(s) became plain wall on the {wall}, first: {cells[0]!r}")
        for wall in self.walls:
            wall.flush()
        families = {name.split("#")[0] for name in {f[0] for f in self.mesh.faces}}
        if families - FAMILIES:
            raise ValueError(f"Unknown material families: {sorted(families - FAMILIES)}")
        return self.mesh


def _above(face, height):
    """The part of an upright face over a height."""
    out = []
    for a, c in zip(face, [*face[1:], face[0]]):
        if a[1] >= height:
            out.append(tuple(a))
        if (a[1] - height) * (c[1] - height) < 0:
            t = (height - a[1]) / (c[1] - a[1])
            out.append(tuple(a[k] + (c[k] - a[k]) * t for k in range(3)))
    return out if out and max(p[1] for p in out) > height + 0.02 else []


def _spots(outline, n=8):
    xs, zs = [p[0] for p in outline], [p[1] for p in outline]
    return [(x, z) for i in range(n) for j in range(n)
            for x, z in [(min(xs) + (max(xs) - min(xs)) * (i + 0.5) / n, min(zs) + (max(zs) - min(zs)) * (j + 0.5) / n)]
            if city.inside(outline, x, z)]
