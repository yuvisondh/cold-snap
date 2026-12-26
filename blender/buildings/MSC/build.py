"""MacEwan Student Centre: stepped rings of beige concrete with deep ribbon windows around a glazed top storey, and on
two opposite sides a mirrored glass drum between two round-nosed concrete fins."""
import math

GLASS, DARK, SKY = "glass#5f7078", "glass#39444b", "glass#46545e"
CONCRETE, FRAME, GRAVEL, WHITE = "concrete#c9bca8", "metal#3a2f2a", "gravel#b9ab97", "paint#e6e4de"
SHADE, GRATE, PLATE = "paint#d2cbbb", "metal#75655a", "metal#a8282c"
STRIPES = ("paint#cf7f4a", "paint#7d9fc4", "paint#8fb55a")
# Everything lies square to these two directions: e runs along the plaza front, s points at the plaza.
E, S = (0.8682, -0.4962), (0.4962, 0.8682)
FLOOR = 3.55  # World height that everything counts from: a little under the plaza, which lies at 3.9 m.
FRONT = (2.8, 5.7, 8.0)  # Bars across the glass fronts.
RIBBONS = ((1.9, 1.7), (5.7, 1.7), (9.8, 2.1))  # World height of each strip of windows, and its size.


def spot(e, s):
    return e * E[0] + s * S[0], e * E[1] + s * S[1]


def block(b, points, top, parapet=0.6, foot=None):
    return b.block([spot(*p) for p in points], top - FLOOR, foot, parapet, CONCRETE)


def ring(centre, radius, start, stop, count):
    """Points on a circle in the (e, s) plane, from one angle to another in degrees."""
    angles = [math.radians(start + (stop - start) * i / count) for i in range(count + 1)]
    return [(centre[0] + radius * math.cos(a), centre[1] + radius * math.sin(a)) for a in angles]


class Entrance:
    """The drum, its two fins and the flat glass between them. `way` is 1 on the plaza side and -1 on the opposite one."""

    def __init__(self, b, way, front, tip, drum, core, inner):
        self.b, self.way, self.front = b, way, front
        west, east, half = -160.05, -139.3, 2.25
        self.glass = block(b, [(west, core), (west, front), (east, front), (east, core)], 13.86, 0.1)  # Just under the drum's roof.
        turn = 90 * way
        # Two corners of the drum lie on the line of the flat glass, so no pane is cut in half.
        self.drum = block(b, ring(drum, 3.95, turn - 90, turn + 270, 22)[:-1], 13.9, 0.1)
        self.drum.bend = 60
        self.fins = []
        for middle, side in ((west, 1), (east, -1)):
            nose = ring((middle, tip - half * way), half, turn + 90 * side * way, turn - 90 * side * way, 12)
            fin = block(b, [*nose, (middle + half * side, inner), (middle + (half + 1.55) * side, inner),
                            (middle + (half + 1.55) * side, core), (middle - half * side, core)], 17.05, 0.25)
            fin.bend = 40
            self.fins.append((fin, abs(front - (tip - half * way)), abs(inner - (tip - half * way))))

    def dress(self, floor):
        """`floor` is the height of the doorstep."""
        b, facing = self.b, "SE" if self.way > 0 else "NW"
        for wall in self.glass.side(facing):
            # Flat glass on both sides of the drum, with double doors in each.
            gap, middle = 3.98, abs(wall.points[0][0] * E[0] + wall.points[0][1] * E[1] + 149.7)
            left, behind, right = wall.cell.cols(middle - gap, 2 * gap, None)
            behind.fill(FRAME)
            for cell in (left, right):
                hidden, cell = cell.cols(2.25, None) if cell is left else cell.cols(None, 2.25)[::-1]
                hidden.fill(FRAME)
                below, low, *rows, top = cell.rows(floor - cell.v0, FRONT[0] - floor, FRONT[1] - FRONT[0], FRONT[2] - FRONT[1], None, 0.1)
                below.fill(FRAME)
                top.fill(FRAME)
                for row in rows:
                    row.curtain(GLASS, FRAME, cols=row.w / 4, out=0.1, plate=True)
                side, doors, rest = low.cols(1.3, 2.4, None) if cell is not left and cell.u0 < wall.width / 2 else low.cols(None, 2.4, 1.3)
                for part in (side, rest):
                    part.curtain(GLASS, FRAME, cols=1.2, out=0.1, plate=True)
                doors.doors(FRAME, DARK)
                self.rail(wall, cell.u0, cell.u1)
        for wall in self.drum.walls:
            wall.smooth = False  # Flat panes, not a curve.
            below, sill, glass, top = wall.cell.rows(floor - wall.bottom, 0.18, None, 0.12)
            below.fill(FRAME)
            sill.fill(FRAME)
            top.fill(FRAME)
            glass.curtain(GLASS, FRAME, cols=[wall.width / 22] * 22, rows=[v - glass.v0 for v in FRONT], out=0.1, room=4, plate=True)
            if b.level == 0:  # The bronze skirting that the panes stand on.
                wall.run(0, wall.width, [(floor - 0.1, 0.09), (floor + 0.24, 0.09), (floor + 0.28, 0.0)], FRAME, edge=(0.0, 0.8), dirt=0.5)
        for k, (fin, slot, inner) in enumerate(self.fins):
            for wall in fin.walls:
                if wall.width < 12:  # The dark return above the flat glass.
                    wall.cell.fill(FRAME)
                    continue
                # Straight side, nose, then the side with the dark slot next to the glass, or the other way round.
                nose = math.pi * 2.25
                before = inner - slot if wall.width - nose - inner > 8 and self._slot_first(wall) else None
                if before is None:
                    solid, dark, last = wall.cell.cols(wall.width - inner, slot, None)
                else:
                    last, dark, solid = wall.cell.cols(before, slot, None)
                for cell in (solid, last):
                    cell.panels(CONCRETE, 40.0, 1.45, gap=0.012, depth=0.025)
                foot, pane, head = dark.rows(floor - dark.v0, 10.95 - floor, None)
                foot.fill()
                head.panels(CONCRETE, 40.0, 1.45, gap=0.012, depth=0.025)
                pane.recess(0.2, FRAME).curtain(DARK, FRAME, cols=slot / 2, rows=[v - floor for v in (*FRONT, *((1.5, 4.25, 6.85, 9.4) if b.level == 0 else ()))], out=0.05, plate=True)
            fin.roof(GRAVEL, coping=FRAME)
        self.drum.roof(GRAVEL)
        if b.level < 2:  # The low rail along the top of the glass.
            (x, z), top = spot(-149.7, self.front), b.ground + self.drum.top + 0.1
            half = [(x + 3.6 * math.cos(math.radians(a)), z + 3.6 * math.sin(math.radians(a))) for a in range(0, 361, 15)]
            for h in (0.25, 0.45):
                b.tube([(px, top + h, pz) for px, pz in half], 0.02, FRAME, 4)
        self.glass.roof(GRAVEL)

    def _slot_first(self, wall):
        """True when the wall starts on the side of the drum."""
        x, z = wall.points[0]
        e = x * E[0] + z * E[1]
        middle = sum(p[0] * E[0] + p[1] * E[1] for p in wall.points) / len(wall.points)
        return abs(e - -149.7) < abs(middle - -149.7)

    def rail(self, wall, u0, u1):
        wall.railing([(u0, wall.top, -0.3), (u1, wall.top, -0.3)], FRAME, height=0.45, posts=1.2, rails=(0.25,), radius=0.02)


def ribbons(wall, top, glazed=()):
    """Smooth concrete with a deep strip of dark windows on each storey. `glazed` gives (from, width, sill, head) of
    a glass bay with doors at the ground."""
    cell = wall.cell
    lines = [(v - FLOOR, h) for v, h in RIBBONS if v + h < top - 1.0]
    ground = max(wall.ground(wall.width * t) for t in (0.1, 0.5, 0.9))
    lines = [(v, h) for v, h in lines if v > ground + 0.25]
    if glazed:
        start, wide, sill, head = glazed
        left, bay, right = cell.cols(start, wide, None)
        below, doors, above = bay.rows(sill - bay.v0, head - sill, None)
        below.fill()
        inner = doors.recess(0.9, CONCRETE)
        side, pair, rest = inner.cols(None, 2.4, None)
        low, light = pair.rows(2.4, None)
        low.doors(FRAME, DARK)
        for part in (side, light, rest):
            part.curtain(GLASS, FRAME, cols=1.4, rows=(2.4,) if part is not light else ())
        if wall.b.level:
            wall.box(start - 0.3, start + wide + 0.3, head, head + 0.35, 0, 1.2, CONCRETE)
        else:
            wall.canopy(start - 0.3, start + wide + 0.3, head, 1.2, 0.35, CONCRETE, lights=1.8)
        strips(above, [(v, h) for v, h in lines if v > head + 0.4])
        for part in (left, right):
            strips(part, lines)
    else:
        strips(cell, lines)


def strips(cell, lines):
    if cell.w < 4.5 or not lines:
        return cell.panels(CONCRETE, 5.0, 1.45, gap=0.012, depth=0.025)
    sizes, v = [], cell.v0
    for low, h in lines:
        sizes += [low - v, h]
        v = low + h
    rows = cell.rows(*sizes, None)
    for row in rows[::2]:
        row.panels(CONCRETE, 5.0, 1.45, gap=0.012, depth=0.025)
    for row in rows[1::2]:
        count = max(1, round(row.w / 14.0))
        for bay in row.bays(row.w / count):
            left, pane, right = bay.cols(0.9, None, 0.9)
            left.fill()
            right.fill()
            inner, panes = pane.recess(0.65, slope=0.12), max(1, round(pane.w / 1.35))
            inner.window(DARK, FRAME, cols=panes, bar=0.06, inset=0.03)
            blinds(inner, panes)


def blinds(cell, panes):
    """Roller blinds behind some panes of a window strip, let down as far as someone wanted."""
    b, wide = cell.wall.b, cell.w / panes
    for i in range(panes if b.level < 2 and b.share(cell) > 0.99 else 0):
        u = cell.u0 + wide * i
        if b.chance(u, cell.v0) < 0.2:
            low = cell.v0 + cell.h * (0.2 + 0.6 * b.chance(cell.v0, u))
            cell.wall.sheet(u + 0.08, u + wide - 0.08, low, cell.v1 - 0.07, cell.d - 0.018, SHADE, body=False)


def barrel(b, core):
    """The long rounded skylight on the core: glass strips over a curb, with a rib every metre and a half."""
    steps = [(0.0, 18.55), (0.55, 19.7), (1.5, 20.7), (2.7, 21.35), (4.4, 21.6)]
    if b.level:
        steps = [steps[0], steps[2], steps[4]]
    half, s0, s1, e0 = 4.4, -134.5, -94.5, -149.5
    straight = [12, 6, 3][b.level]
    corner = [5, 3, 1][b.level]

    def outline(d):
        """The stadium shape, `d` metres in from its edge, always with the same number of points."""
        r, low, high = half - d, s0 + half, s1 - half
        right = [(e0 + r, high + (low - high) * i / straight) for i in range(straight)]
        top = ring((e0, low), r, 0, -180, corner * 2)
        left = [(e0 - r, low + (high - low) * i / straight) for i in range(1, straight)]
        bottom = ring((e0, high), r, 180, 0, corner * 2)
        return [spot(*p) for p in [*right, *top, *left, *bottom[:-1]]]

    rings = [(outline(d), y - FLOOR) for d, y in steps]
    face, base = b.mesh.face, rings[0][0]
    n = len(base)
    for i in range(n):
        j = (i + 1) % n
        up = lambda p, v: (p[0], b.ground + v, p[1])
        face(FRAME, (up(base[j], core.top - 0.1), up(base[j], rings[0][1]), up(base[i], rings[0][1]), up(base[i], core.top - 0.1)), [(0, 0)] * 4, 0, 0.3)
        for (p, v), (q, w) in zip(rings, rings[1:]):
            ring4 = (up(p[i], v), up(q[i], w), up(q[j], w), up(p[j], v))
            if math.dist(q[i], q[j]) < 0.1:
                ring4 = (up(p[i], v), up(q[i], w), up(p[j], v))
            face(SKY, ring4[::-1], [(p4[0] * 0.5 + p4[2] * 0.87, p4[1]) for p4 in ring4[::-1]], 0, 0.15, 0.3, None, True)
        if b.level == 0:
            b.tube([up(p[i], v + 0.02) for p, v in rings], 0.045, FRAME, 4)
    for p, v in rings[1:-1] if b.level == 0 else ():
        b.tube([(x, b.ground + v + 0.02, z) for x, z in [*p, p[0]]], 0.03, FRAME, 4)


def lantern(b, points, tip, base, rim, peak):
    """A glass roof light: short upright sides and a pointed top."""
    points = [spot(*p) for p in points]
    top = (*spot(*tip),)
    up = lambda p, y: (p[0], y, p[1])
    for p, q in zip(points, points[1:] + points[:1]):
        wide = math.dist(p, q)
        if rim > base:
            b.mesh.face(SKY, (up(p, base), up(q, base), up(q, rim), up(p, rim)), ((0, 0), (wide, 0), (wide, rim - base), (0, rim - base)), 0, 0.2, 0.3, None, True)
        b.mesh.face(SKY, (up(p, rim), up(q, rim), up(top, peak)), ((0, 0), (wide, 0), (wide / 2, 3)), 0, 0.2, 0.3, None, True)
        if b.level == 0:
            b.tube([up(p, base), up(p, rim), up(top, peak)], 0.06, FRAME, 5)
            b.tube([up(p, rim), up(q, rim)], 0.06, FRAME, 5)
            b.tube([tuple((up(p, rim)[k] + up(q, rim)[k]) / 2 for k in range(3)), up(top, peak)], 0.03, FRAME, 4)


def vent(b, e, s, plates=()):
    """A round concrete air shaft in the plaza: a low ring with a joint under its rim and a brown grating inside.
    `plates` are the compass directions of the red plates on it."""
    x, z = spot(e, s)
    tub = b.place(x, z, 150)
    low = max(tub.ground(u, d) for u, d in ((0, 0), (2, 0), (-2, 0), (0, 2), (0, -2))) - 0.1
    if b.level:
        tub.column(0, 0, low - 0.8, low + 0.92, 2.45, CONCRETE, sides=32, cap=False)
        tub.column(0, 0, low + 0.92, low + 0.945, 2.4, GRATE, sides=24)
        return
    line = [(2.45, low - 0.8), (2.45, low + 0.62), (2.42, low + 0.625), (2.42, low + 0.645), (2.45, low + 0.65), (2.45, low + 0.9), (2.43, low + 0.92), (2.17, low + 0.92), (2.15, low + 0.9), (2.15, low + 0.7)]
    turn = [(math.cos(2 * math.pi * i / 40), math.sin(2 * math.pi * i / 40)) for i in range(41)]
    for (r, v), (q, w) in zip(line, line[1:]):
        for (a, c), (f, g) in zip(turn, turn[1:]):
            tub.plate([(f * r, v, g * r), (a * r, v, c * r), (a * q, w, c * q), (f * q, w, g * q)], CONCRETE, edge=0.6 if abs(w - v) < 0.03 else 0.0, rnd=0.5)
    tub.column(0, 0, low + 0.72, low + 0.725, 2.15, FRAME, sides=40)
    for i in range(14):  # The slats of the grating.
        a, c = -2.1 + 0.3 * i, -1.83 + 0.3 * i
        half = math.sqrt(2.13 ** 2 - max(abs(a), abs(c)) ** 2)
        tub.run(-half, half, [(low + 0.75, c), (low + 0.75, a)], GRATE, rnd=b.chance(e, i))
    for way in plates:
        angle = math.radians(way)
        front = b.place(x + 2.45 * math.sin(angle), z - 2.45 * math.cos(angle), way)
        front.box(-0.28, 0.28, low + 0.18, low + 0.84, -0.03, 0.03, PLATE)


def build(b):
    b.ground, b.material = FLOOR, CONCRETE
    core = block(b, [(-177.4, -86.2), (-121.8, -86.2), (-121.8, -101.0), (-123.2, -101.0), (-123.2, -106.0), (-132.4, -106.0), (-132.4, -136.2), (-131.1, -136.2),
                     (-131.1, -141.9), (-167.5, -141.9), (-167.9, -107.4), (-177.4, -107.4)], 18.2, 0.35)
    upper = [block(b, points, 13.9, 0.5) for points in (
        [(-137.5, -87.0), (-137.5, -80.1), (-118.5, -80.1), (-118.5, -109.4), (-129.8, -109.4), (-129.8, -120.7), (-121.3, -120.7), (-121.3, -146.9), (-137.5, -146.9), (-137.5, -141.0),
         (-133.0, -141.0), (-133.0, -105.0), (-124.0, -105.0), (-124.0, -87.0)],
        [(-181.6, -108.8), (-181.6, -80.2), (-162.2, -80.2), (-162.2, -87.0), (-176.9, -87.0), (-176.9, -106.5), (-167.0, -106.5), (-167.0, -108.8)],
        [(-186.6, -150.6), (-186.6, -120.8), (-167.0, -120.8), (-167.0, -141.0), (-162.2, -141.0), (-162.2, -151.4), (-185.8, -151.4)])]
    lower = [block(b, points, 9.45, 0.55) for points in (
        [(-137.5, -78.8), (-113.6, -78.8), (-112.8, -79.6), (-112.8, -104.2), (-102.1, -104.2), (-102.1, -139.6), (-112.8, -139.6), (-112.8, -150.5), (-113.6, -151.3), (-137.5, -151.3)],
        [(-186.6, -120.8), (-186.6, -79.7), (-185.7, -78.8), (-162.2, -78.8), (-162.2, -120.8)])]
    plaza = Entrance(b, 1, -76.65, -72.8, (-149.7, -76.65), -87.0, -79.1)
    north = Entrance(b, -1, -151.9, -155.8, (-149.7, -151.9), -141.0, -149.5)
    hall = block(b, [(-102.6, -137.2), (-102.6, -121.1), (-92.7, -121.1), (-92.7, -137.2)], 13.04, 0.4)
    middle = block(b, [(-102.6, -121.1), (-102.6, -107.0), (-92.7, -107.0), (-92.7, -121.1)], 8.78, 0.4)
    low = block(b, [(-102.6, -107.0), (-102.6, -91.4), (-92.6, -91.4), (-92.6, -107.0)], 8.42, 0.4)
    walk = block(b, [(-113.3, -104.7), (-113.3, -80.1), *ring((-97.6, -83.1), 3.0, 90, 0, 6), (-94.6, -85.7), (-92.6, -85.7), (-92.6, -91.4), (-102.0, -91.4), (-102.0, -104.7)], 5.1, 0.3)
    walk.bend = 40

    # The top storey is a band of glass all round.
    for wall in core.walls:
        curb, glass, head = wall.cell.rows(14.9 - FLOOR - wall.bottom, None, 0.75)
        curb.fill()
        head.fill()
        glass.curtain(SKY, FRAME, cols=1.6, rows=(1.4,), out=0.07)
    for ring_ in upper:
        for wall in ring_.walls:
            ribbons(wall, 13.9)
    for ring_ in lower:
        for wall in ring_.walls:
            if wall.facing == "SE" and ring_ is lower[1] and wall.width > 20:
                ribbons(wall, 9.45, (10.2, 6.6, 0.9 - FLOOR, 4.6 - FLOOR))  # The lower door, west of the plaza.
            elif wall.facing == "NW" and 9 < wall.width < 12:
                ribbons(wall, 9.45, (3.0, 6.2, 1.2 - FLOOR, 4.6 - FLOOR))
            else:
                ribbons(wall, 9.45)
    plaza.dress(0.4)
    north.dress(3.22 - FLOOR)
    # A plain cloth banner hangs down the nose of one fin.
    fin = plaza.fins[0][0]
    nose = max(fin.walls, key=lambda w: w.width)
    u = nose.width - plaza.fins[0][2] - math.pi * 2.25 + 1.6
    nose.sheet(u, u + 1.9, 3.5, 11.8, 0.16, WHITE, body=False)
    for v in (3.5, 11.8):
        nose.tube([(u + 0.19 * i, v, 0.16) for i in range(11)], 0.03, FRAME)
    if b.level == 0:  # Bands of colour, without the words, and the ropes that hold it.
        for i in range(9):
            nose.sheet(u + 0.12, u + 1.78 - 0.25 * (i % 3), 10.6 - 0.72 * i, 11.0 - 0.72 * i, 0.176, STRIPES[i % 3], body=False)
        for a in (u - 0.12, u + 2.02):
            nose.tube([(a, 3.2, 0.03), (a, 12.0, 0.03)], 0.01, FRAME, 4)
            for i in range(12):
                nose.tube([(a, 3.6 + 0.73 * i, 0.03), (u + (1.9 if a > u else 0.0), 3.7 + 0.73 * i, 0.16)], 0.008, FRAME, 3)

    # One round light on the fin beside the doors.
    nose.light(u + 3.2, 3.2, 0.14, 0.3, 0.3, down=False)

    for wall in hall.walls:
        ribbons(wall, 13.0)
    for wall in middle.walls:
        ribbons(wall, 8.8)
    for wall in low.walls:
        if wall.facing == "NE":  # The doors in the court beside MacEwan Hall.
            below, glass, head = wall.cell.rows(2.06 - FLOOR - wall.bottom, 2.9, None)
            below.fill()
            head.panels(CONCRETE, 5.0, 1.45, gap=0.012, depth=0.025)
            glass.curtain(GLASS, FRAME, cols=1.3, rows=(2.4,), plate=True)
        else:
            ribbons(wall, 8.4)
    for wall in walk.walls:
        if wall.width < 2:
            wall.cell.fill()
            continue
        base, glass, head = wall.cell.rows(max(2.0 - FLOOR, max(wall.ground(wall.width * t) for t in (0.05, 0.5, 0.95)) + 0.35) - wall.bottom, None, 0.9)
        base.fill()
        head.fill(FRAME)
        glass.curtain(GLASS, FRAME, cols=1.5, rows=(), plate=True)

    for block_ in (core, *upper, *lower, hall, middle, low, walk):
        block_.roof(GRAVEL, coping=CONCRETE)
    barrel(b, core)
    lantern(b, [(-113.3, -128.7), (-105.4, -128.7), (-105.4, -136.4), (-113.3, -136.4)], (-109.35, -132.6), 9.4, 9.8, 11.3)
    lantern(b, [(-113.9, -113.1), (-110.8, -109.9), (-106.4, -110.8), (-105.2, -112.5), (-105.3, -116.3), (-106.8, -118.4), (-109.5, -118.9), (-112.9, -117.6)],
            (-109.4, -114.4), 9.4, 11.6, 14.0)
    for e, s, w, l, h in ((-127.0, -95.0, 2.2, 3.4, 1.5), (-172.0, -97.0, 2.6, 4.0, 1.7), (-138.0, -112.0, 1.8, 2.6, 1.3), (-161.0, -130.0, 2.2, 3.0, 1.5)):
        b.unit(*spot(e, s), w, l, h, facing=150, y=core.top)
    b.unit(*spot(-176.0, -136.0), 2.6, 4.2, 1.8, facing=60, y=upper[2].top)
    core.clutter(seed=2, count=10, keep=2.0)
    upper[2].clutter(seed=3, count=6)
    lower[0].clutter(seed=5, count=6)
    vent(b, -162.4, -66.2, plates=(205, 335))
    vent(b, -141.5, -66.4)
