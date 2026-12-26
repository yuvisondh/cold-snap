"""Walls and what fills them.

Every wall is a sheet with three directions, in metres:
  u  left to right, seen from outside
  v  up, 0 at the building's ground floor
  d  out towards you (negative is into the wall)
A Cell is a rectangle on that sheet at one depth. Split cells into smaller ones, then
fill each exactly once. Cells hidden behind another part of the building draw nothing,
and cells cut by one become plain wall, so the same code works on every side.
"""
import math

from .city import ground_at


class Frame:
    """A line on the ground that parts stand on: a wall, or any spot such as a roof."""

    def __init__(self, building, points, base, smooth=False):
        self.b, self.points, self.base, self.smooth = building, [tuple(p) for p in points], base, smooth
        self.us, self.normals = [0.0], []
        for (ax, az), (bx, bz) in zip(points, points[1:]):
            length = math.hypot(bx - ax, bz - az)
            self.us.append(self.us[-1] + length)
            self.normals.append((-(bz - az) / length, (bx - ax) / length))
        self.width = self.us[-1]
        # Direction and stretch that keep a constant distance from both neighbours at a bend.
        self.mitres = [self.normals[0]]
        for (ax, az), (bx, bz) in zip(self.normals, self.normals[1:]):
            k = 1 + ax * bx + az * bz
            self.mitres.append(((ax + bx) / k, (az + bz) / k))
        self.mitres.append(self.normals[-1])
        self.straight = len(self.points) == 2

    def _segment(self, u):
        i = 0
        while i < len(self.normals) - 1 and u > self.us[i + 1] - 1e-9:
            i += 1
        return i

    def at(self, u, v, d=0.0, segment=None):
        """World position (x, y, z)."""
        if self.straight:
            (x, z), (nx, nz) = self.points[0], self.normals[0]
            return (x + nz * u + nx * d, self.base + v, z - nx * u + nz * d)
        i = self._segment(u) if segment is None else segment
        t = (u - self.us[i]) / (self.us[i + 1] - self.us[i])
        (ax, az), (bx, bz) = self.points[i], self.points[i + 1]
        (mx, mz), (nx, nz) = self.mitres[i], self.mitres[i + 1]
        return (ax + (bx - ax) * t + (mx + (nx - mx) * t) * d, self.base + v,
                az + (bz - az) * t + (mz + (nz - mz) * t) * d)

    def normal(self, u, segment=None):
        i = self._segment(u) if segment is None else segment
        if self.straight or not self.smooth:
            return self.normals[i]
        t = (u - self.us[i]) / (self.us[i + 1] - self.us[i])
        (ax, az), (bx, bz) = self.mitres[i], self.mitres[i + 1]
        x, z = ax + (bx - ax) * t, az + (bz - az) * t
        k = math.hypot(x, z)
        return (x / k, z / k)

    def ground(self, u, d=0.0):
        """Height of the ground at u, on the wall's own scale."""
        x, _, z = self.at(u, 0, d)
        return ground_at(x, z) - self.base

    def _cuts(self, u0, u1):
        """[(from, to, segment)] so that no piece crosses a bend."""
        if self.straight:
            return [(u0, u1, 0)]
        cuts = [u0] + [u for u in self.us[1:-1] if u0 + 1e-6 < u < u1 - 1e-6] + [u1]
        return [(a, b, self._segment((a + b) / 2)) for a, b in zip(cuts, cuts[1:])]

    # --- the ways everything is drawn ---

    def run(self, u0, u1, profile, material, edge=0.0, dirt=0.12, rnd=0.5, caps=False, body=False):
        """Extrudes a (v, d) line along the wall. The line goes from bottom to top as the wall's section does:
        moving out faces down, moving up faces out, moving in faces up. `edge` is one value, or one per piece."""
        for a, b, s in self._cuts(u0, u1):
            along = profile[0][0]
            for k, ((va, da), (vb, db)) in enumerate(zip(profile, profile[1:])):
                step = math.hypot(vb - va, db - da)
                if step < 1e-6:
                    continue
                self.b.mesh.face(material, (self.at(a, va, da, s), self.at(b, va, da, s), self.at(b, vb, db, s), self.at(a, vb, db, s)),
                                 ((a, along), (b, along), (b, along + step), (a, along + step)),
                                 edge if isinstance(edge, (int, float)) else edge[k], dirt, rnd, None, body)
                along += step
        if caps:
            self.end(u0, profile, material, -1, rnd, body)
            self.end(u1, profile, material, 1, rnd, body)

    def end(self, u, profile, material, side, rnd=0.5, body=False):
        """Closes a run: side -1 faces left, 1 faces right."""
        ring = profile if side < 0 else profile[::-1]
        flat = [(-side * d, v) for v, d in ring]
        for t in self.b.triangulate(flat):
            self.b.mesh.face(material, [self.at(u, *ring[i]) for i in t], [flat[i] for i in t], 0, 0.12, rnd, None, body)

    def post(self, v0, v1, section, material, edge=0.0, dirt=0.12, rnd=0.5, top=False, bottom=False, body=False):
        """Extrudes a (u, d) line upwards. The line goes left to right: moving out faces left, moving in faces right."""
        along = section[0][0]
        for (ua, da), (ub, db) in zip(section, section[1:]):
            step = math.hypot(ub - ua, db - da)
            if step < 1e-6:
                continue
            self.b.mesh.face(material, (self.at(ua, v0, da), self.at(ub, v0, db), self.at(ub, v1, db), self.at(ua, v1, da)),
                             ((along, v0), (along + step, v0), (along + step, v1), (along, v1)), edge, dirt, rnd, None, body)
            along += step
        for v, wanted, ring, sign in ((v1, top, section, -1), (v0, bottom, section[::-1], 1)):
            if wanted:
                flat = [(u, sign * d) for u, d in ring]
                for t in self.b.triangulate(flat):
                    self.b.mesh.face(material, [self.at(ring[i][0], v, ring[i][1]) for i in t], [flat[i] for i in t], 0, dirt, rnd, None, body)

    def plate(self, points, material, both=False, edge=0.0, dirt=0.12, rnd=None, body=False):
        """Any flat outline of (u, v, d) points, anticlockwise seen from where it faces."""
        rnd = self.b.chance(*points[0]) if rnd is None else rnd
        (ua, va, da), (ub, vb, db), (uc, vc, dc) = points[0], points[1], points[2]
        nu = (vb - va) * (dc - da) - (db - da) * (vc - va)
        nv = (db - da) * (uc - ua) - (ub - ua) * (dc - da)
        nd = (ub - ua) * (vc - va) - (vb - va) * (uc - ua)
        big = max(abs(nu), abs(nv), abs(nd))
        flat = [(u, v) if big == abs(nd) else ((d, v) if big == abs(nu) else (u, d)) for u, v, d in points]
        world = [self.at(*p) for p in points]
        for t in ([range(len(points))] if len(points) <= 4 else self.b.triangulate(flat, keep_order=True)):
            self.b.mesh.face(material, [world[i] for i in t], [flat[i] for i in t], edge, dirt, rnd, None, body)
            if both:
                back = list(t)[::-1]
                self.b.mesh.face(material, [world[i] for i in back], [flat[i] for i in back], edge, dirt, rnd, None, body)

    def sheet(self, u0, u1, v0, v1, d, material, edge=0.0, dirt=(0.12, 0.12), rnd=0.5, body=True, uv=(0.0, 0.0), step=None):
        """A flat rectangle facing out. Large ones are divided so that wear can vary across them."""
        us, vs = [u0, u1], [v0, v1]
        if step:
            n, m = max(1, math.ceil((u1 - u0) / step)), max(1, math.ceil((v1 - v0) / step))
            us, vs = [u0 + (u1 - u0) * i / n for i in range(n + 1)], [v0 + (v1 - v0) * i / m for i in range(m + 1)]
        for ua, ub in zip(us, us[1:]):
            for a, b, s in self._cuts(ua, ub):
                normals = None
                if self.smooth:
                    (ax, az), (bx, bz) = self.normal(a, s), self.normal(b, s)
                    normals = ((ax, 0, az), (bx, 0, bz), (bx, 0, bz), (ax, 0, az))
                for va, vb in zip(vs, vs[1:]):
                    low, high = (dirt[0] + (dirt[1] - dirt[0]) * (v - v0) / (v1 - v0) for v in (va, vb))
                    self.b.mesh.face(material, (self.at(a, va, d, s), self.at(b, va, d, s), self.at(b, vb, d, s), self.at(a, vb, d, s)),
                                     ((a - uv[0], va - uv[1]), (b - uv[0], va - uv[1]), (b - uv[0], vb - uv[1]), (a - uv[0], vb - uv[1])),
                                     edge, (low, low, high, high), rnd, normals, body)

    # --- free-standing parts ---

    def box(self, u0, u1, v0, v1, d0, d1, material, bevel=0.0, back=False, under=True, front=None, body=False):
        """A solid block. `bevel` chamfers the front edges close up; `front` gives its face another material."""
        c, rnd = bevel if self.b.level == 0 else 0.0, self.b.chance(u0, v0, d0)
        ring = [(v0, d0), (v0, d1), (v1, d1), (v1, d0)]
        if c:
            ring = [(v0, d0), (v0, d1 - c), (v0 + c, d1), (v1 - c, d1), (v1, d1 - c), (v1, d0)]
        for k, piece in enumerate(zip(ring, ring[1:])):
            if k == 0 and not under:
                continue
            chamfer = c and k in (1, 3)
            is_front = k == (2 if c else 1)
            self.run(u0, u1, list(piece), front if front and is_front else material, float(bool(chamfer)), rnd=rnd, body=body)
        self.end(u0, ring, material, -1, rnd, body)
        self.end(u1, ring, material, 1, rnd, body)
        if back:
            self.run(u0, u1, [(v1, d0), (v0, d0)], material, rnd=rnd, body=body)

    def column(self, u, d, v0, v1, radius, material, sides=16, top=None, cap=True):
        """An upright round column, or a cone when `top` gives another radius."""
        sides = [sides, max(6, sides // 2), 4][self.b.level]
        top = radius if top is None else top
        ring = [(math.cos(2 * math.pi * i / sides), math.sin(2 * math.pi * i / sides)) for i in range(sides + 1)]
        x, _, z = self.at(u, 0, d)
        arc, y0, y1, rnd = 2 * math.pi * radius / sides, self.base + v0, self.base + v1, self.b.chance(u, d)
        for i, ((ax, az), (bx, bz)) in enumerate(zip(ring, ring[1:])):
            self.b.mesh.face(material, ((x + bx * radius, y0, z + bz * radius), (x + ax * radius, y0, z + az * radius),
                                        (x + ax * top, y1, z + az * top), (x + bx * top, y1, z + bz * top)),
                             ((-arc * (i + 1), v0), (-arc * i, v0), (-arc * i, v1), (-arc * (i + 1), v1)), 0, 0.15, rnd,
                             ((bx, 0, bz), (ax, 0, az), (ax, 0, az), (bx, 0, bz)))
            if cap:
                self.b.mesh.face(material, ((x, y1, z), (x + bx * top, y1, z + bz * top), (x + ax * top, y1, z + az * top)),
                                 ((0, 0), (bx * top, bz * top), (ax * top, az * top)), 0, 0.2, rnd)

    def tube(self, points, radius, material, sides=6):
        """A round bar through (u, v, d) points: rails, downpipes, conduits. Not drawn far away."""
        if self.b.level < 2:
            self.b.tube([self.at(*p) for p in points], radius, material, sides if self.b.level == 0 else 3)

    def railing(self, points, material, height=1.07, posts=1.5, rails=(0.55,), infill=None, radius=0.021):
        """Handrail along (u, v, d) points at floor level. `infill`: None, "bars", or a glass material name."""
        if self.b.level == 2:
            return
        lift = lambda p, h: (p[0], p[1] + h, p[2])
        self.tube([lift(p, height) for p in points], radius, material)
        for a, b in zip(points, points[1:]):
            length = math.dist(a, b)
            mix = lambda t: tuple(a[k] + (b[k] - a[k]) * t for k in range(3))
            n = max(1, round(length / posts))
            for i in range(n + 1):
                self.tube([mix(i / n), lift(mix(i / n), height)], radius, material, 5)
            if self.b.level:
                continue
            if infill == "bars":
                self.tube([lift(a, 0.1), lift(b, 0.1)], 0.012, material, 4)
                m = max(1, round(length / 0.125))
                for i in range(1, m):
                    self.tube([lift(mix(i / m), 0.1), lift(mix(i / m), height - 0.03)], 0.007, material, 3)
            elif infill:
                self.plate([lift(a, 0.08), lift(b, 0.08), lift(b, height - 0.08), lift(a, height - 0.08)], infill, both=True)
            else:
                for h in rails:
                    self.tube([lift(a, h), lift(b, h)], radius * 0.7, material, 5)

    def steps(self, u0, u1, top, count, d0, material, rise=0.165, tread=0.32):
        """Stairs coming out from the wall. The top step is level with `top` and its landing ends at d0."""
        bottom = top - rise * count - 0.3
        profile = [(bottom, d0 + tread * count)]
        for i in range(count, 0, -1):
            profile += [(top - rise * (i - 1), d0 + tread * i), (top - rise * (i - 1), d0 + tread * (i - 1))]
        profile[-1] = (top, min(d0, 0.0))
        if self.b.level == 2:
            profile = [profile[0], profile[1], profile[-1]]
        self.run(u0, u1, profile, material, dirt=0.3)
        for u, side in ((u0, -1), (u1, 1)):
            self.end(u, profile + [(bottom, profile[-1][1])], material, side)

    def ladder(self, u, v0, v1, material, d=0.18):
        """Fixed steel ladder with stringers and rungs."""
        if self.b.level:
            return
        for side in (-0.22, 0.22):
            self.tube([(u + side, v0, d), (u + side, v1 + 1.0, d)], 0.025, material, 5)
        for i in range(int((v1 - v0) / 0.3)):
            self.tube([(u - 0.22, v0 + 0.3 * (i + 1), d), (u + 0.22, v0 + 0.3 * (i + 1), d)], 0.012, material, 4)

    def sign(self, text, u, v, height, material, d=0.02, depth=0.03, align="LEFT"):
        """Raised plain lettering, `height` metres tall. Close and middle levels only."""
        if self.b.level < 2:
            self.b.lettering(self, text, u, v, height, material, d, depth if self.b.level == 0 else 0, align)

    def light(self, u, v, d, w, h, material="lamp#fff1d6", down=True):
        """A glowing panel facing down (under canopies) or out from the wall."""
        if self.b.level == 2:
            return
        if down:
            self.run(u - w / 2, u + w / 2, [(v, d - h / 2), (v, d + h / 2)], material)
        else:
            self.sheet(u - w / 2, u + w / 2, v - h / 2, v + h / 2, d, material, body=False)


class Wall(Frame):
    """One side of a block. `facing` is its compass direction and `cell` covers all of it."""

    def __init__(self, building, points, base, bottom, top, material, smooth=False, block=None):
        super().__init__(building, points, base, smooth)
        self.bottom, self.top, self.material, self.block = bottom, top, material, block
        middle = self.normal(self.width / 2)
        self.compass = math.degrees(math.atan2(middle[0], -middle[1])) % 360
        self.facing = ("N", "NE", "E", "SE", "S", "SW", "W", "NW")[round(self.compass / 45) % 8]
        self.showing = None  # [(u0, u1, v0, v1)]: what other blocks leave visible, worked out on first use.
        self.sheets = {}
        self.cell = Cell(self, 0.0, self.width, bottom, top)
        building.walls.append(self)

    def __repr__(self):
        return f"{self.facing} wall, {self.width:.1f} m wide, {self.bottom:.1f} to {self.top:.1f} m"

    def dress(self, facade, part):
        """Fills the whole wall the way the spec describes it."""
        self.material, window = facade["wall"], facade.get("window") or {}
        if window.get("type", "none") == "none" or self.width < 1.2:
            return self.cell.fill()
        if window["type"] == "slot":
            floors, top = self.storeys(max(self.top - (self.block.parapet if self.block else 0.0), 1.0), count=1)
        else:
            floors, top = self.storeys(part["ground_floor_m"], part["floor_m"])
        top.fill()
        for floor in floors:
            floor.dress(window)

    def storeys(self, *heights, count=None):
        """Splits the whole wall into floors: see Cell.storeys."""
        return self.cell.storeys(*heights, count=count)

    def flush(self):
        """Middle and far levels: joins plain rectangles that touch, then draws them."""
        for (material, d), rects in self.sheets.items():
            for a, b, c, e in ((0, 1, 2, 3), (2, 3, 0, 1)):
                rects.sort(key=lambda r: (r[c], r[e], r[a]))
                joined = []
                for r in rects:
                    last = joined[-1] if joined else None
                    if last and last[c] == r[c] and last[e] == r[e] and abs(last[b] - r[a]) < 2e-3:
                        last[b] = r[b]
                    else:
                        joined.append(list(r))
                rects = joined
            for u0, u1, v0, v1 in rects:
                self.sheet(u0, u1, v0, v1, d, material)
        self.sheets = {}


class Cell:
    __slots__ = ("wall", "u0", "u1", "v0", "v1", "d", "floor", "level", "used", "hidden", "key")

    def __init__(self, wall, u0, u1, v0, v1, d=0.0, parent=None):
        self.wall, self.u0, self.u1, self.v0, self.v1, self.d = wall, u0, u1, v0, v1, d
        self.floor, self.level = (parent.floor, parent.level) if parent else (0.0, 0)
        self.used, self.hidden = False, bool(parent and parent.hidden)
        self.key = (wall.points[0][0], u0, v0)  # Same at every level of detail, so windows keep their random number.
        if u1 - u0 < 1e-4 or v1 - v0 < 1e-4:
            self.used = self.hidden = True
        wall.b.cells.append(self)

    w = property(lambda self: self.u1 - self.u0)
    h = property(lambda self: self.v1 - self.v0)
    chance = property(lambda self: self.wall.b.chance(*self.key))

    def __repr__(self):
        return f"cell {self.w:.2f} x {self.h:.2f} m at u {self.u0:.2f}, v {self.v0:.2f} on the {self.wall!r}"

    def _use(self):
        if self.used and not self.hidden:
            raise ValueError(f"This cell was already filled or split: {self!r}")
        self.used = True

    def _child(self, u0, u1, v0, v1, d=None):
        return Cell(self.wall, u0, u1, v0, v1, self.d if d is None else d, self)

    def _none(self):
        gone = self._child(self.u0, self.u0, self.v0, self.v0)
        gone.used = gone.hidden = True
        return gone

    def _ready(self):
        """True when all of the cell can be seen. Otherwise draws what plain wall is left."""
        if self.hidden:
            self.used = True
            return False
        share = self.wall.b.share(self)
        if share > 0.995 and self.v1 > self.wall.ground((self.u0 + self.u1) / 2) + 0.1:
            return True
        self.fill()
        self.hidden = True
        return False

    # --- splitting ---

    @staticmethod
    def _sizes(total, sizes):
        fixed = sum(s for s in sizes if isinstance(s, (int, float)))
        shares = sum(1.0 if s is None else float(s[:-1]) for s in sizes if not isinstance(s, (int, float)))
        left = total - fixed
        if left < -0.02 or (not shares and left > 0.02):
            raise ValueError(f"Sizes {sizes} do not fit in {total:.2f} m; use None for the part that stretches")
        return [s if isinstance(s, (int, float)) else left / shares * (1.0 if s is None else float(s[:-1])) for s in sizes]

    def rows(self, *sizes):
        """Bottom to top, in metres. None takes the rest; "2x" takes twice the share of None."""
        self._use()
        if self.hidden:
            return [self._none() for _ in sizes]
        out, v = [], self.v0
        for i, s in enumerate(self._sizes(self.h, sizes)):
            end = self.v1 if i == len(sizes) - 1 else v + s
            out.append(self._child(self.u0, self.u1, v, end))
            v = end
        return out

    def cols(self, *sizes):
        """Left to right, in metres; None and "2x" as in rows()."""
        self._use()
        if self.hidden:
            return [self._none() for _ in sizes]
        out, u = [], self.u0
        for i, s in enumerate(self._sizes(self.w, sizes)):
            end = self.u1 if i == len(sizes) - 1 else u + s
            out.append(self._child(u, end, self.v0, self.v1))
            u = end
        return out

    def bays(self, width):
        """Equal columns, as close to `width` as fits."""
        return self.cols(*["1x"] * max(1, round(self.w / width)))

    def lines(self, height):
        """Equal rows, as close to `height` as fits."""
        return self.rows(*["1x"] * max(1, round(self.h / height)))

    def storeys(self, *heights, count=None):
        """Splits into floors from the ground up. The last height repeats: `storeys(5.2, 3.9)` is a 5.2 m ground
        floor and as many 3.9 m floors as fit; `count` limits them. Returns (floors, top): what is left above,
        usually the parapet band. Below 0 is filled as plain wall. To let piers or slots run past all floors,
        split the wall with `wall.cell.cols(...)` first and call this on the columns between them."""
        self._use()
        if self.hidden:
            return [], self._none()
        floors, v = [], max(0.0, self.v0)
        if self.v0 < 0:
            self._child(self.u0, self.u1, self.v0, 0.0).fill()
        while len(floors) < (count or 999):
            h = heights[min(len(floors), len(heights) - 1)]
            if v + h > self.v1 + 0.05:
                break
            floor = self._child(self.u0, self.u1, v, min(v + h, self.v1))
            floor.floor, floor.level = v, len(floors)
            floors.append(floor)
            v += h
        return floors, self._child(self.u0, self.u1, min(v, self.v1), self.v1)

    # --- filling ---

    def openings(self, bay, w, h, sill, glass, frame, per_bay=1, recess=0.2, slope=0.0, shift=0.0, **window):
        """A row of equal windows in one floor: `per_bay` of them in each `bay` metres, `w` by `h`, `sill` above the
        bottom of the cell. Windows of one bay share a room. `shift` moves the row sideways by that share of a bay,
        for checkerboards. Other arguments go to window(). Hidden or too narrow stretches become plain wall."""
        wall, level = self.wall, self.wall.b.level
        # Keep clear of corners, where the recess would come out of the next wall.
        clear = recess + 0.2
        start, end = (clear if self.u0 < 0.01 else 0.0), (clear if self.u1 > wall.width - 0.01 else 0.0)
        across = self.w - abs(shift) * bay
        n, h = max(1, round(across / bay)), min(h, self.h - sill - 0.05)
        step = across / (n * per_bay)
        first, last = max((step - w) / 2, start) + max(0.0, shift) * bay, max((step - w) / 2, end) + max(0.0, -shift) * bay
        count = n * per_bay
        gap = (self.w - first - last - count * w) / max(1, count - 1) if count > 1 else 0.0
        if h < 0.3 or gap < -1e-6 or self.w < first + w + last - 1e-6:
            return self.fill()
        lefts = [self.u0 + first + i * (w + gap) for i in range(count)] if count > 1 else [self.u0 + (self.w - w + first - last) / 2]
        rooms = [(lefts[i - i % per_bay] - min(gap, step - w) / 2, wall.b.chance(wall.points[0][0], lefts[i - i % per_bay], self.v0)) for i in range(count)]
        v0, v1 = self.v0 + sill, self.v0 + sill + h
        whole = wall.b.share(self) > 0.995
        if level == 2 and whole:
            # Far away: panes just in front of a plain wall.
            self.fill()
            for u, (left, rnd) in zip(lefts, rooms):
                wall.sheet(u, u + w, v0, v1, self.d + 0.06, glass, dirt=(0.35, 0.1), rnd=rnd, uv=(left, self.floor))
            return None
        low, row, high = self.rows(sill, h, None)
        low.fill(dirt=(0.15, 0.4))
        high.fill(dirt=(0.1, 0.15))
        parts = row.cols(first, *[x for i in range(count - 1) for x in (w, max(gap, 0.0))], w, None)
        piers, bays = parts[::2], parts[1::2]
        for pier in piers:
            pier.fill(dirt=(0.1, 0.15))
        if level == 0 or not whole or w > 2 or gap < 0.05:
            for opening, room in zip(bays, rooms):
                opening.recess(recess, slope=slope).window(glass, frame, room=room, **window)
            return None
        # Middle level: one long recess behind flat piers costs a third of separate openings.
        u0, u1, d, deep = bays[0].u0, bays[-1].u1, row.d, row.d - recess
        wall.run(u0, u1, [(v0, d), (v0 + slope, deep)], wall.material, dirt=0.45, body=True)
        wall.run(u0, u1, [(v1, deep), (v1, d)], wall.material, dirt=0.05, body=True)
        wall.post(v0, v1, [(u0, d), (u0, deep)], wall.material, dirt=0.1, body=True)
        wall.post(v0, v1, [(u1, deep), (u1, d)], wall.material, dirt=0.1, body=True)
        for opening in bays:
            opening.used = True
        for i in range(0, count, per_bay):
            a = u0 if i == 0 else lefts[i] - gap / 2
            e = u1 if i + per_bay >= count else lefts[i + per_bay] - gap / 2
            wall.sheet(a, e, v0 + slope, v1, deep, glass, dirt=(0.35, 0.1), rnd=rooms[i][1], uv=(rooms[i][0], self.floor))

    def dress(self, window):
        """Fills one floor from the `window` part of a spec facade."""
        w = window
        kind = w.get("type", "none")
        if kind == "none":
            return self.fill()
        if kind == "curtainwall":
            sill, high = (w["sill_m"] if w["sill_m"] > 0.15 else 0.0), min(w["h_m"], self.h)
            rows = self.rows(*([sill] if sill else []), None, *([self.h - sill - high] if self.h - sill - high > 0.25 else []))
            glazed = rows.pop(1 if sill else 0)
            for band in rows:
                band.fill()
            return glazed.curtain(w["glass"], w["frame"], cols=w["w_m"], rows=(2.4,) if glazed.h > 3.2 else ())
        return self.openings(w["bay_m"], w["w_m"], w["h_m"], w["sill_m"], w["glass"], w["frame"], per_bay=w["per_bay"],
                             recess=max(w["recess_m"], 0.06), cols=max(1, round(w["w_m"] / 1.6)), bar=0.05, inset=0.04)

    def fill(self, material=None, dirt=(0.1, 0.2), step=4.0):
        """Plain surface. The default material is the wall's own."""
        self._use()
        if self.hidden:
            return
        wall, b = self.wall, self.wall.b
        material = material or wall.material
        for u0, u1, v0, v1 in b.visible(self):
            if b.level:
                wall.sheets.setdefault((material, round(self.d, 3)), []).append((round(u0, 3), round(u1, 3), round(v0, 3), round(v1, 3)))
            else:
                wall.sheet(u0, u1, v0, v1, self.d, material, dirt=dirt, rnd=self.chance, step=step)

    def hole(self, w=None, h=None, sill=None, material=None, left=None):
        """Plain wall with a rectangular opening, returned as a new cell. Centred unless `left` is given;
        `sill` is measured from the bottom of this cell and defaults to centred."""
        w, h = w or self.w, h or self.h
        if not self._ready():
            return self._none()
        self._use()
        u = self.u0 + ((self.w - w) / 2 if left is None else left)
        v = self.v0 + ((self.h - h) / 2 if sill is None else sill)
        if u < self.u0 - 1e-6 or v < self.v0 - 1e-6 or u + w > self.u1 + 1e-6 or v + h > self.v1 + 1e-6:
            raise ValueError(f"A {w:.2f} x {h:.2f} m opening does not fit in {self!r}")
        for u0, u1, v0, v1, dirt in ((self.u0, u, self.v0, self.v1, (0.1, 0.15)), (u + w, self.u1, self.v0, self.v1, (0.1, 0.15)),
                                     (u, u + w, self.v0, v, (0.15, 0.6)), (u, u + w, v + h, self.v1, (0.1, 0.15))):
            self._child(u0, u1, v0, v1).fill(material, dirt)
        return self._child(u, u + w, v, v + h)

    def recess(self, depth, material=None, slope=0.0, splay=0.0, bevel=0.0):
        """Pushes the cell into the wall and draws the sides. `slope` raises the inner sill, `splay` narrows
        the inner opening on both sides, `bevel` chamfers the outer edge close up. Returns the inner cell."""
        return self._shift(-depth, material, slope, splay, bevel)

    def raised(self, depth, material=None, bevel=0.0, splay=0.0):
        """Pulls the cell out of the wall and draws the sides. Returns the front, still to be filled."""
        return self._shift(depth, material, 0.0, splay, bevel)

    def _shift(self, by, material, slope, splay, bevel):
        if not self._ready():
            return self._none()
        self._use()
        wall, b, material = self.wall, self.wall.b, material or self.wall.material
        u0, u1, v0, v1, d0, d1 = self.u0, self.u1, self.v0, self.v1, self.d, self.d + by
        if b.level == 0 or (b.level == 1 and abs(by) > 0.12):
            c, rnd = bevel if b.level == 0 else 0.0, self.chance
            if c and by < 0:
                # The chamfer sits at the outer edge of the opening.
                wall.run(u0, u1, [(v0, d0), (v0 + c, d0 - c)], material, 1.0, 0.5, rnd)
                wall.run(u0, u1, [(v1 - c, d0 - c), (v1, d0)], material, 1.0, 0.1, rnd)
                wall.post(v0, v1, [(u0, d0), (u0 + c, d0 - c)], material, 1.0, 0.1, rnd)
                wall.post(v0, v1, [(u1 - c, d0 - c), (u1, d0)], material, 1.0, 0.1, rnd)
                u0, u1, v0, v1, d0 = u0 + c, u1 - c, v0 + c, v1 - c, d0 - c
            near = d1 - c if by > 0 else d1
            i0, i1, w0 = u0 + splay, u1 - splay, v0 + slope
            wall.run(u0, u1, [(v0, d0), (w0, near)], material, 0.0, 0.45 if by < 0 else 0.1, rnd, body=True)
            wall.run(u0, u1, [(v1, near), (v1, d0)], material, 0.0, 0.05 if by < 0 else 0.3, rnd, body=True)
            if slope or splay:
                # Sides that lean are drawn corner by corner.
                wall.plate([(u0, v0, d0), (i0, w0, near), (i0, v1, near), (u0, v1, d0)], material, rnd=rnd, body=True)
                wall.plate([(i1, w0, near), (u1, v0, d0), (u1, v1, d0), (i1, v1, near)], material, rnd=rnd, body=True)
            else:
                wall.post(v0, v1, [(u0, d0), (u0, near)], material, 0.0, 0.1, rnd, body=True)
                wall.post(v0, v1, [(u1, near), (u1, d0)], material, 0.0, 0.1, rnd, body=True)
            if c and by > 0:
                wall.run(u0, u1, [(v0, near), (v0 + c, d1)], material, 1.0, 0.1, rnd)
                wall.run(u0, u1, [(v1 - c, d1), (v1, near)], material, 1.0, 0.3, rnd)
                wall.post(v0, v1, [(u0, near), (u0 + c, d1)], material, 1.0, 0.1, rnd)
                wall.post(v0, v1, [(u1 - c, d1), (u1, near)], material, 1.0, 0.1, rnd)
                i0, i1, w0, v1 = u0 + c, u1 - c, v0 + c, v1 - c
            u0, u1, v0 = i0, i1, w0
        else:
            d1 = self.d
        inner = self._child(u0, u1, v0, v1, d1)
        inner.key = self.key
        return inner

    def glass(self, material, room=None):
        """One pane. `room` is (left edge in u, random number) when several panes share a room."""
        if not self._ready():
            return
        self._use()
        left, rnd = room or (self.u0, self.chance)
        self.wall.sheet(self.u0, self.u1, self.v0, self.v1, self.d, material, dirt=(0.35, 0.1), rnd=rnd, uv=(left, self.floor))

    def window(self, glass, frame, cols=1, rows=1, bar=0.05, inset=0.05, bold=False, blind=None, room=None):
        """A framed window that fills the cell. `cols` and `rows` are counts or lists of shares (bottom to top).
        `bold` keeps the outer frame at the middle level. `blind` maps (column, row) to an opaque material."""
        if not self._ready():
            return
        self._use()
        level, blind, room = self.wall.b.level, blind or {}, room or (self.u0, self.chance)
        if level and not blind:
            inner = self._child(self.u0, self.u1, self.v0, self.v1)
            if bold and level == 1:
                inner = inner.hole(self.w - 2 * bar, self.h - 2 * bar, material=frame)
            return inner.glass(glass, room)
        cols, rows = ([1.0] * n if isinstance(n, int) else list(n) for n in (cols, rows))
        b = 0.0 if level else bar
        cuts = lambda start, end, parts: [start + (end - start - b) * sum(parts[:i]) / sum(parts) for i in range(len(parts) + 1)]
        us, vs = cuts(self.u0, self.u1, cols), cuts(self.v0, self.v1, rows)
        if not level:
            for u in us:
                self._child(u, u + b, self.v0, self.v1).fill(frame)
            for i in range(len(cols)):
                for v in vs:
                    self._child(us[i] + b, us[i + 1], v, v + b).fill(frame)
        for i in range(len(cols)):
            for j in range(len(rows)):
                pane = self._child(us[i] + b, us[i + 1], vs[j] + b, vs[j + 1])
                if not level and inset:
                    pane = pane.recess(inset, frame)
                pane.fill(blind[i, j]) if (i, j) in blind else pane.glass(glass, room)

    def sill(self, material, out=0.05, thick=0.05, over=0.04, depth=0.0):
        """A projecting ledge along the bottom of an opening. Does not use up the cell; call it before recess()."""
        wall = self.wall
        if not self.hidden and wall.b.level < 2 and wall.b.share(self) > 0.995:
            wall.run(self.u0 - over, self.u1 + over, [(self.v0 - thick, self.d), (self.v0 - thick, self.d + out),
                                                       (self.v0 + 0.004, self.d + out), (self.v0 + 0.016, self.d - depth)],
                     material, [0, 0.5, 0.2], 0.4, caps=wall.b.level == 0)
        return self

    def curtain(self, glass, frame, cols=1.5, rows=(), cap=0.06, out=0.1, spandrel=None, band=0.9, room=3):
        """Curtain wall. `cols` is a mullion spacing or a list of widths. `rows` lists transom heights above the
        bottom of the cell. `spandrel` fills the lowest `band` metres with an opaque material. `room` groups panes."""
        self._use()
        if self.hidden:
            return
        wall, b, level = self.wall, self.wall.b, self.wall.b.level
        if isinstance(cols, (int, float)):
            cols = [self.w / max(1, round(self.w / cols))] * max(1, round(self.w / cols))
        n, us = len(cols), [self.u0]
        for w in cols:
            us.append(us[-1] + w)
        us[-1] = self.u1
        cuts = {self.v0 + r for r in rows if r < self.h - 0.05 and not level}
        if spandrel:
            cuts.add(self.v0 + band)
        vs = [self.v0, *sorted(cuts), self.v1]
        seen = set()
        for i in range(n):
            left = us[i - i % room]
            shared = (left, b.chance(wall.points[0][0], left, self.floor))
            for j in range(len(vs) - 1):
                pane = self._child(us[i], us[i + 1], vs[j], vs[j + 1])
                if b.share(pane) > 0.995:
                    seen.add((i, j))
                if spandrel and vs[j + 1] <= self.v0 + band + 1e-6:
                    pane.fill(spandrel)
                else:
                    pane.glass(glass, shared)
        if level == 2:
            return
        half, d = cap / 2, self.d
        for i, u in enumerate(us):
            here = [j for j in range(len(vs) - 1) if (i, j) in seen or (i - 1, j) in seen]
            if here:
                a, e = max(u - half, 0), min(u + half, wall.width)
                front = [(a, d + out), (e, d + out)]
                wall.post(vs[min(here)], vs[max(here) + 1], front if level else [(a, d), *front, (e, d)], frame)
        for i in range(n if not level else 0):
            for j, v in enumerate(vs):
                if (i, j) in seen or (i, j - 1) in seen:
                    a, e = max(v - half, self.v0), min(v + half, self.v1)
                    wall.run(us[i] + half, us[i + 1] - half, [(a, d), (a, d + out * 0.6), (e, d + out * 0.6), (e, d)], frame)

    def panels(self, material, w, h, gap=0.014, depth=0.03, bevel=0.0):
        """Cladding with open joints. `material` is a name, or a function of (column, row) that returns one."""
        self._use()
        if self.hidden:
            return
        pick = material if callable(material) else lambda i, j: material
        n, m = max(1, round(self.w / w)), max(1, round(self.h / h))
        b, pw, ph = self.wall.b, self.w / n, self.h / m
        g = 0 if b.level else gap / 2
        if not b.level:
            # The dark gap behind the joints.
            self._child(self.u0, self.u1, self.v0, self.v1, self.d - depth).fill(pick(0, 0), dirt=(1, 1), step=50)
        for i in range(n):
            for j in range(m):
                u, v, bevelled = self.u0 + i * pw, self.v0 + j * ph, bevel and not b.level
                panel = self._child(u + g, u + pw - g, v + g, v + ph - g, self.d - depth if bevelled else self.d)
                if bevelled:
                    panel = panel.raised(depth, pick(i, j), bevel)
                panel.fill(pick(i, j), dirt=(0.1, 0.3), step=50)

    def fins(self, material, spacing, width=0.06, depth=0.3, back=None):
        """Upright blades in front of the cell, which is filled with `back` (default: the wall)."""
        if not self._ready():
            return
        self.fill(back)
        wall, level = self.wall, self.wall.b.level
        n = max(1, round(self.w / spacing))
        for i in range(n + 1 if level < 2 else 0):
            u = min(max(self.u0 + self.w * i / n, self.u0 + width / 2), self.u1 - width / 2)
            wall.post(self.v0, self.v1, [(u - width / 2, self.d), (u - width / 2, self.d + depth), (u + width / 2, self.d + depth), (u + width / 2, self.d)],
                      material, 0.0, 0.2, wall.b.chance(u), top=level == 0, bottom=level == 0)

    def louvres(self, material, pitch=0.12, depth=0.08):
        """Sloping blades in a shallow opening: plant rooms and air intakes."""
        if not self._ready():
            return
        if self.wall.b.level:
            return self.fill(material)
        self._use()
        n = max(1, round(self.h / pitch))
        step = self.h / n
        self._child(self.u0, self.u1, self.v0, self.v1, self.d - depth).fill(material, dirt=(1, 1), step=50)
        for i in range(n):
            v = self.v0 + i * step
            self.wall.run(self.u0, self.u1, [(v, self.d), (v + step * 0.2, self.d), (v + step * 0.95, self.d - depth * 0.9)], material, [0.6, 0.1], 0.4)

    def brick(self, material, soldiers=(), joint=None):
        """Brick with soldier courses (heights above the bottom of the cell) and movement joints every `joint` metres."""
        if not self._ready():
            return
        if self.wall.b.level:
            return self.fill(material)
        self._use()
        wall, course, d = self.wall, 0.203, self.d
        n = max(1, round(self.w / joint)) if joint else 1
        for i in range(n):
            u0, u1 = self.u0 + self.w * i / n + (0.006 if i else 0), self.u0 + self.w * (i + 1) / n - (0.006 if i < n - 1 else 0)
            v = self.v0
            for s in [*sorted(soldiers), None]:
                top = self.v1 if s is None else self.v0 + s
                self._child(u0, u1, v, top).fill(material)
                if s is not None:
                    # Bricks on end: the texture turns a quarter.
                    for a, e, seg in wall._cuts(u0, u1):
                        points = [wall.at(u, y, d, seg) for u, y in ((a, top), (e, top), (e, top + course), (a, top + course))]
                        wall.b.mesh.face(material, points, ((0, -a), (0, -e), (course, -e), (course, -a)), 0, 0.2, 0.5, None, True)
                    v = top + course
            if i < n - 1:
                wall.post(self.v0, self.v1, [(u1, d), (u1, d - 0.012), (u1 + 0.012, d - 0.012), (u1 + 0.012, d)], material, 0, 0.9)

    def doors(self, frame, glass, leaves=2, height=2.25, bar=0.07):
        """Glazed entrance doors with a light above, filling the cell."""
        if not self._ready():
            return
        if self.wall.b.level:
            return self.glass(glass)
        door = self
        if self.h > height + 0.3:
            door, above = self.rows(height, None)
            above.window(glass, frame, cols=max(1, leaves // 2))
        for i, leaf in enumerate(door.bays(door.w / leaves)):
            leaf.hole(leaf.w - 2 * bar, leaf.h - 0.34, sill=0.25, material=frame).recess(0.02, frame).glass(glass)
            u = leaf.u1 - 0.13 if i % 2 == 0 else leaf.u0 + 0.13
            v, d = leaf.v0, leaf.d
            self.wall.tube([(u, v + 0.85, d), (u, v + 0.85, d + 0.07), (u, v + 1.35, d + 0.07), (u, v + 1.35, d)], 0.014, frame, 5)
