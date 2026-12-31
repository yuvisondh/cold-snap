"""Dining Centre: an eight-sided pavilion with white columns between dark windows, a folded zigzag edge all the way
round, and the same folds again, lower, as the canopy over the glazed entrance."""
import math

from kit.openings import doors_on

WHITE, FOOT, SOFFIT = "stucco#dedacf", "concrete#aca599", "stucco#cfc8b8"
GLASS, DARK, BROWN = "glass#454f52", "metal#3f3a36", "metal#57504a"
SILVER, DRIP, POST, ROOF = "metal#c4c8c9", "metal#a19c96", "metal#322f2d", "gravel#b8b6b0"

GROUND = -0.8  # Outside the main doors.
SIDES = [(-308.2, 202.0), (-328.5, 213.7), (-334.9, 236.4), (-323.1, 256.8), (-299.9, 262.4), (-280.2, 251.0), (-274.4, 227.9), (-285.8, 208.0)]
DRUM = [(-315.0, 225.3), (-317.0, 233.2), (-311.4, 243.1), (-303.4, 245.1), (-293.6, 239.4), (-291.5, 231.5), (-297.3, 221.5), (-305.5, 219.8)]
ANNEX = [(-265.5, 230.9), (-271.7, 229.0), (-274.4, 227.9), (-280.2, 251.0), (-299.9, 262.4), (-323.1, 256.8), (-324.4, 257.5), (-323.6, 258.4),
         (-324.9, 263.4), (-299.4, 270.5), (-273.8, 255.8), (-260.2, 259.4), (-258.4, 252.3), (-260.1, 249.3), (-262.5, 250.7), (-270.1, 248.7)]
UPPER, HEAD = 2.75, 6.95  # The dining floor, and the underside of the folded edge.
BAYS = 7
FOLDED = ("NW", "W", "SW", "N", "NE")


def folds(wall, line, d0, d1, thick, spread=(0.0, 0.0), roof=ROOF):
    """A folded plate standing out from d0 to d1. `line` holds its (u, v) corners along the underside; `spread`
    lengthens the outer edge at both ends, for the mitre at a corner."""
    last = len(line) - 1
    out = [(u - spread[0] if i == 0 else u + spread[1] if i == last else u, v) for i, (u, v) in enumerate(line)]
    for i in range(last):
        (ua, va), (ub, vb), (oa, _), (ob, _) = line[i], line[i + 1], out[i], out[i + 1]
        wall.plate([(oa, va + thick, d1), (ob, vb + thick, d1), (ub, vb + thick, d0), (ua, va + thick, d0)], roof, body=True, dirt=0.35)
        wall.plate([(ua, va, d0), (ub, vb, d0), (ob, vb, d1), (oa, va, d1)], SOFFIT, dirt=0.2)
        wall.plate([(oa, va, d1), (ob, vb, d1), (ob, vb + thick, d1), (oa, va + thick, d1)], BROWN, edge=0.4)
        if wall.b.level == 0:
            wall.plate([(oa, va - 0.01, d1 + 0.02), (ob, vb - 0.01, d1 + 0.02), (ob, vb + 0.05, d1 + 0.02), (oa, va + 0.05, d1 + 0.02)], DRIP)
    for (u, v), o, side in ((line[0], out[0][0], -1), (line[-1], out[-1][0], 1)):
        end = [(u, v, d0), (o, v, d1), (o, v + thick, d1), (u, v + thick, d0)]
        wall.plate(end if side < 0 else end[::-1], BROWN)


def side(b, wall):
    """One of the five folded sides: seven bays between white columns, small windows below where the ground is low."""
    low, windows, top = wall.cell.rows(UPPER + 0.9 - wall.bottom, HEAD - UPPER - 1.0, None)
    top.fill()
    bay = wall.width / BAYS
    windows.openings(bay, bay - 0.62, windows.h, 0.0, GLASS, DARK, recess=0.32, cols=3, rows=[0.24, 0.76])
    below, small, above = low.rows(0.95 - wall.bottom, 1.25, None)
    below.fill()
    above.fill()
    if wall.ground(wall.width / 2) < 0.7:
        small.openings(bay, 1.7, 1.25, 0.0, GLASS, DARK, recess=0.22, cols=3)
    else:
        small.fill()
    for i in range(BAYS + 1):
        u = min(max(bay * i, 0.3), wall.width - 0.3)
        wall.box(u - 0.29, u + 0.29, UPPER - 0.1, HEAD + 0.1, 0, 0.14, WHITE, bevel=0.02)
    wall.box(0, wall.width, UPPER + 0.78, UPPER + 0.9, 0, 0.09, WHITE)
    wall.plinth(max(0.35, wall.ground(wall.width / 2) + 0.35), FOOT, out=0.06)
    line = [(bay * i / 2, HEAD + (0.68 if i % 2 else 0.0)) for i in range(2 * BAYS + 1)]
    mitre = 1.7 * math.tan(math.radians(22.5))
    folds(wall, line, 0.0, 1.7, 0.16, (mitre, mitre))


def entrance(b, front, porch):
    """The glazed porch under four folds, on slim dark posts."""
    u0, u1, glass, edge = 5.4, 16.6, 5.3, 6.6
    peaks = [(5.0, 3.3), (6.7, 2.85), (8.35, 3.4), (10.05, 2.85), (11.7, 3.4), (13.35, 2.85), (15.0, 3.4), (16.95, 2.85)]
    folds(front, peaks, 0.05, edge, 0.2)
    under = lambda u: next(va + (vb - va) * (u - ua) / (ub - ua) for (ua, va), (ub, vb) in zip(peaks, peaks[1:]) if ua <= u <= ub)
    for wall in porch.walls:
        if wall.width < 7:  # The two ends.
            wall.cell.curtain(GLASS, SILVER, cols=1.35, rows=(0.95 - wall.bottom, 2.2 - wall.bottom), cap=0.06, plate=True)
            u = u0 if wall.points[0][0] > front.at(11, 0, 0)[0] or wall.points[1][0] > front.at(11, 0, 0)[0] else u1
            wall.plate([(0, 2.8, 0), (wall.width, 2.8, 0), (wall.width, under(u), 0), (0, under(u), 0)], GLASS)
            continue
        if math.dist(wall.points[0], front.points[0]) < 9 and abs(wall.points[0][0] - front.at(u0, 0, 0)[0]) < 0.5 or wall.facing == "SE":
            wall.cell.fill()
            continue
        start = 0.02 - wall.bottom
        foot, face = wall.cell.rows(start, None)
        foot.fill(FOOT)
        # Doors at 8.36 and 12.79 m along the side, seen from outside; glass between.
        widths = [8.36 - 0.95 - u0, 1.9, 12.79 - 0.95 - 8.36 - 0.95, 1.9, u1 - 12.79 - 0.95]
        for i, part in enumerate(face.cols(*widths[:4], None)):
            if i % 2:
                leaves, over = part.rows(2.2, None)
                leaves.doors(SILVER, GLASS, height=2.1)
                over.curtain(GLASS, SILVER, cols=0.95, cap=0.06)
            else:
                part.curtain(GLASS, SILVER, cols=max(0.9, part.w / max(1, round(part.w / 1.1))), rows=(0.95, 2.2), cap=0.06, plate=True)
        # Glass follows the folds above the frame.
        cuts = [u0] + [u for u, _ in peaks if u0 < u < u1] + [u1]
        for a, e in zip(cuts, cuts[1:]):
            wall.plate([(a - u0, 2.8, 0), (e - u0, 2.8, 0), (e - u0, under(e), 0), (a - u0, under(a), 0)], GLASS)
            wall.tube([(a - u0, 2.8, 0.03), (a - u0, under(a), 0.03)], 0.03, SILVER, 4)
        wall.sign("DINING CENTRE", 8.6 - u0, 2.59, 0.17, SILVER, d=0.12, depth=0.02, align="CENTER")
    for u in (5.75, 10.45, 15.0, 16.75):
        front.pillar(u, edge - 0.35, front.ground(u, edge - 0.35) - 0.1, under(u), 0.1, POST, square=True)
    for u in (8.35, 11.7, 15.0):  # Long lamps under the ridges.
        front.box(u - 0.1, u + 0.1, under(u) - 0.42, under(u) - 0.34, 4.3 + 1.05, 5.3 + 1.05, "metal#d8d8d4", under=False)
        front.light(u, under(u) - 0.42, 4.8 + 1.05, 0.18, 0.95)
        for d in (4.5 + 1.05, 5.1 + 1.05):
            front.tube([(u, under(u) - 0.34, d), (u, under(u), d)], 0.012, POST, 4)


def small_canopy(b, wall):
    """One fold over the way down on the north side, with low walls beside it."""
    line = [(13.4, 2.3), (15.05, 2.85), (16.7, 2.3)]
    folds(wall, line, 0.05, 7.4, 0.16)
    for u in (13.6, 16.5):
        low = min(wall.ground(u, d) for d in (2, 5, 7))
        wall.box(u - 0.12, u + 0.12, low - 0.3, low + 1.05, 0.05, 7.0, WHITE, bevel=0.02)
        for d in (2.4, 6.6):
            wall.pillar(u, d, low + 1.05, 2.33, 0.09, POST, square=True)


def annex(b, block):
    """The later wing on the south-east: plain white walls, one row of windows, a loading dock."""
    for wall in block.walls:
        if wall.facing == "S" and 13 < wall.width < 16:  # Two roller doors above a dock.
            floor = wall.ground(wall.width / 2) + 0.9
            low, doors, top = wall.cell.rows(floor - wall.bottom, 3.0, None)
            low.fill(FOOT)
            top.fill()
            parts = doors.cols(1.6, 3.0, 1.4, 3.0, None)
            for part in parts[::2]:
                part.fill()
            for part in parts[1::2]:
                part.recess(0.2, DARK).louvres(SILVER, pitch=0.16, depth=0.02)
            wall.canopy(1.0, 9.6, floor + 3.25, 1.6, 0.18, BROWN, lights=4.0)
            for u in (1.75, 4.45, 6.15, 8.85):
                wall.box(u - 0.12, u + 0.12, floor - 0.55, floor - 0.1, 0, 0.12, POST)
            wall.wall_light(11.6, floor + 2.4, 0.3, 0.2, 0.22, DARK)
        elif wall.width > 5:
            low, row, top = wall.cell.rows(UPPER + 0.85 - wall.bottom, 1.7, None)
            low.fill()
            top.fill()
            bay = (wall.width - 0.6) / max(1, round((wall.width - 0.6) / 3.36))
            doors = doors_on(wall)
            if not doors:
                row.openings(bay, bay - 0.9, 1.7, 0.0, GLASS, DARK, recess=0.22, cols=2)
            for part in row.bays(bay) if doors else ():  # Over the frame of a public door the windows begin higher.
                over = [v + 2.65 - row.v0 for u, v in doors if part.u0 - 0.8 < u < part.u1 + 0.8]
                sill = max([0.0, *over])
                part.hole(bay - 0.9, 1.7 - sill, sill).recess(0.22).window(GLASS, DARK, cols=2)
        else:
            wall.cell.fill()
        wall.plinth(wall.ground(wall.width / 2) + 0.3, FOOT, out=0.05)
    block.roof(ROOF, coping=SILVER, inside=WHITE)
    block.clutter(seed=3, count=6)


def build(b):
    b.ground, b.material = GROUND, WHITE
    ring = b.block(SIDES, 7.5 - GROUND, parapet=0.2)
    drum = b.block(DRUM, 10.8 - GROUND, parapet=0.3)
    wing = b.block(ANNEX, 6.4 - GROUND, parapet=0.35)
    front = next(w for w in ring.walls if w.facing == "NW")
    corner = [front.at(u, 0, d) for u, d in ((5.4, -0.2), (5.4, 5.3), (16.6, 5.3), (16.6, -0.2))]
    porch = b.block([(x, z) for x, _, z in corner], 2.8, parapet=0.0)
    porch.roofed = True
    for wall in ring.walls:
        if wall.facing in FOLDED:
            side(b, wall)
        else:
            wall.cell.fill()
    entrance(b, front, porch)
    small_canopy(b, next(w for w in ring.walls if w.facing == "N"))
    annex(b, wing)
    for wall in drum.walls:
        if wall.facing == "SE":
            left, door, right = wall.cell.cols(2.0, 1.0, None)
            left.fill()
            right.fill()
            low, leaf, top = door.rows(8.35 - wall.bottom, 2.1, None)
            low.fill()
            top.fill()
            leaf.recess(0.08).fill(DARK)
        else:
            wall.cell.fill()
    ring.roof(ROOF, coping=WHITE, inside=WHITE)
    drum.roof(ROOF, coping=SILVER, inside=WHITE)
    # Raised seams run over the ring roof from corner to corner.
    if b.level < 2:
        for x, z in SIDES:
            inner = min(DRUM, key=lambda p: math.dist(p, (x, z)))
            long = math.dist(inner, (x, z))
            f = b.place(x, z, math.degrees(math.atan2(x - inner[0], inner[1] - z)), y=ring.top)
            f.box(-0.12, 0.12, 0, 0.09, 0.5 - long, -0.5, BROWN, under=False)
    for i, (x, z, w, l, h) in enumerate(((-308.5, 229.0, 1.8, 1.8, 1.2), (-306.0, 226.5, 1.4, 2.2, 1.0), (-299.5, 236.0, 1.6, 1.6, 1.1), (-303.5, 240.0, 1.2, 1.2, 0.8))):
        b.unit(x, z, w, l, h, facing=30 * i, material=SILVER, y=drum.top)
    b.unit(-285, 238, 2.0, 3.0, 1.4, facing=104, y=ring.top)
    b.unit(-289, 246, 2.0, 2.0, 1.2, facing=150, y=ring.top)
    b.rest()


VIEWS = {
    "door": ((-328, 1.7, 191), (-318, 2.8, 205)),
    "front": ((-345, 1.7, 180), (-314, 4, 215)),
    "north": ((-290, 1.7, 185), (-300, 3, 205)),
    "west": ((-365, 1.7, 235), (-325, 4, 228)),
    "dock": ((-262, 1.7, 285), (-280, 4, 255)),
    "air": ((-360, 60, 160), (-302, 4, 232)),
}
