"""Physical Plant: workshops and stores in ribbed, pebbled concrete between smooth piers, a covered loading dock with
a pierced block wall on the west side, and a two-storey office wing to the south."""
ROUGH, SMOOTH, BROWN, FRAME, GLASS = "gravel#a2907a", "concrete#c4beb1", "metal#4a3f38", "metal#6e6a62", "glass#4f5b60"
SHUTTER, STEEL, SCREEN, ROOF, DOOR = "metal#c3bf9e", "metal#8a8d8c", "concrete#8a7562", "gravel#b1aa9c", "metal#7d7a70"

DOCK = 4.6  # The dock's floor over the lower yard.


def ribs(cell):
    """Pebbled concrete with upright ribs."""
    if cell.w < 0.5 or cell.h < 0.5 or cell.wall.b.level:
        cell.fill(ROUGH)
    else:
        cell.fins(ROUGH, 0.26, width=0.11, depth=0.045, back=ROUGH)


def shutter(cell):
    cell.recess(0.22, FRAME).louvres(SHUTTER, pitch=0.24, depth=0.015)


def bays(b, wall, dress):
    """Piers every six metres and a smooth band on top. `dress(i, cell, ground)` fills what is between them;
    without an answer it stays ribbed."""
    count = max(1, round(wall.width / 6.0))
    body, band = wall.cell.rows(wall.top - wall.bottom - 0.95, None)
    band.fill(SMOOTH)
    first = body.cols(0.32, wall.width - 0.64, None)
    for pier in (first[0], first[2]):
        pier.raised(0.12, SMOOTH).fill(SMOOTH)
    wide = first[1].w / count
    sizes = []
    for i in range(count - 1):
        sizes += [wide - 0.6 if i else wide - 0.3, 0.6]
    for i, cell in enumerate(first[1].cols(*sizes, None)):
        if i % 2:
            cell.raised(0.12, SMOOTH).fill(SMOOTH)
        elif not dress(i // 2, cell, wall.ground((cell.u0 + cell.u1) / 2, 0.3)):
            ribs(cell)


def strip(cell, *windows):
    """Rough concrete with window strips, given as (sill, height) over the zero level."""
    sizes, v = [], cell.v0
    for sill, high in windows:
        sizes += [sill - v, high]
        v = sill + high
    for i, part in enumerate(cell.rows(*sizes, None)):
        if i % 2:
            left, pane, right = part.cols(0.25, part.w - 0.5, None)
            left.fill(ROUGH)
            right.fill(ROUGH)
            pane.recess(0.28, SMOOTH, slope=0.05).window(GLASS, FRAME, cols=round(pane.w / 1.25), bar=0.06)
        else:
            ribs(part)


def opening(cell, foot, wide, high, leaves=0):
    """A roller door, or steel doors when `leaves` is given, with a lamp above it."""
    low, middle, over = cell.rows(foot - cell.v0, high, None)
    low.fill(SMOOTH)
    ribs(over)
    left, door, right = middle.cols((cell.w - wide) / 2, wide, None)
    ribs(left)
    ribs(right)
    if leaves:
        door.steel_doors(DOOR, leaves, FRAME)
    else:
        shutter(door)
    cell.wall.wall_light((door.u0 + door.u1) / 2, foot + high + 0.4, 0.36, 0.14, 0.3, BROWN)


def dock(b):
    """The covered dock along the west wall: ribbed metal roof on slim posts, concrete floor, notices and lamps."""
    x0, x1, z0, z1, top = -1025.3, -1021.8, 279.6, 296.2, 8.0
    f = b.place(x1, z0, "W", y=0.0)  # u runs south along the wall, d out to the yard.
    long, deep = z1 - z0, x1 - x0
    foot = min(f.ground(u, deep) for u in (0, long / 2, long)) - 0.4
    f.box(0, long, foot, DOCK, 0, deep, SMOOTH)
    f.plate([(0, top, deep), (long, top, deep), (long, top, 0), (0, top, 0)], ROOF, body=True)
    f.box(-0.02, long + 0.02, top - 0.32, top + 0.03, deep - 0.08, deep + 0.02, BROWN, back=True)
    for u in (-0.02, long - 0.06):
        f.box(u, u + 0.08, top - 0.32, top + 0.03, 0, deep - 0.08, BROWN, back=True)
    if b.level:
        f.plate([(0, top - 0.1, 0), (long, top - 0.1, 0), (long, top - 0.1, deep), (0, top - 0.1, deep)], BROWN)
    else:
        n = round(long / 0.3)
        w, low, up, out = long / n, top - 0.13, top - 0.06, deep - 0.08
        for i in range(n):  # The ribs seen from below.
            for s, e, a, c, dirt in ((0, 0.6, low, low, 0.4), (0.6, 0.7, low, up, 0.6), (0.7, 0.9, up, up, 0.8), (0.9, 1, up, low, 0.6)):
                f.plate([(w * (i + s), a, 0), (w * (i + e), c, 0), (w * (i + e), c, out), (w * (i + s), a, out)], BROWN, dirt=dirt)
        for d in (deep * 0.5, 0.06):
            f.box(0.06, long - 0.06, top - 0.3, top - 0.14, d - 0.05, d + 0.05, BROWN, back=True)
    for u in (0.1, 5.95, 12.3, long - 0.1):  # Clear of the dock plates.
        f.box(u - 0.05, u + 0.05, DOCK, top - 0.3, deep - 0.14, deep - 0.04, BROWN, back=True)
    screen(b, b.place(x0 + 0.17, z0 + 0.12, "S", y=0.0), deep - 0.17)
    if b.level == 0:
        for u in (4.05, 10.55):  # Dock plates and rubber bumpers in front of the doors.
            f.box(u - 1.1, u + 1.1, DOCK, DOCK + 0.02, deep - 1.6, deep + 0.18, STEEL)
            for side in (-1.35, 1.35):
                f.box(u + side - 0.14, u + side + 0.14, DOCK - 0.55, DOCK - 0.08, deep, deep + 0.12, "metal#26272a")
        for v, w, h, look in ((2.0, 0.42, 0.62, "paint#a83232"), (1.55, 0.24, 0.3, "paint#dfdfda")):
            f.box(7.3 - w / 2, 7.3 + w / 2, DOCK + v, DOCK + v + h, 0.12, 0.145, look)  # Notices, without words.
        for u in (6.0, 12.5):
            f.box(u - 0.32, u + 0.32, DOCK + 2.92, DOCK + 3.04, 0.0, 0.5, BROWN)
            f.light(u, DOCK + 2.915, 0.27, 0.5, 0.3)
    # Steps up from the yard at the south end.
    end = b.place(x0 + 0.8, z1, "S", y=0.0)
    count = max(2, round((DOCK - end.ground(0, 2.2)) / 0.17))
    end.steps(-0.6, 0.6, DOCK, count, 0.0, SMOOTH, rise=0.17, tread=0.29, rails=BROWN)


def screen(b, f, wide):
    """The pierced wall of patterned blocks at the end of the dock: rows of hourglass openings."""
    low, high, wide = DOCK, DOCK + 2.45, wide - 0.05
    if b.level:
        f.plate([(0, low, 0), (wide, low, 0), (wide, high, 0), (0, high, 0)], SCREEN, both=True)
        return
    cols, rows, thick, half = 11, 8, 0.035, 0.09
    w, h = wide / cols, (high - low) / rows
    for r in range(rows + 1):
        v = low + h * r
        f.box(0, wide, max(low, v - 0.025), v + 0.025, -half - 0.01, half + 0.01, SCREEN, back=True)
    for c in range(cols + 1):
        for side in (-1, 1):
            if (c == 0 and side < 0) or (c == cols and side > 0):
                continue
            for r in range(rows):
                for (ta, a), (tb, e) in (((0.0, 0.42), (0.3, 0.1)), ((0.3, 0.1), (0.7, 0.1)), ((0.7, 0.1), (1.0, 0.42))):
                    va, vb, ua, ub = low + h * (r + ta), low + h * (r + tb), w * (c + side * a), w * (c + side * e)
                    oa, ob = ua + thick * side, ub + thick * side
                    f.plate([(ua, va, half), (oa, va, half), (ob, vb, half), (ub, vb, half)][::side], SCREEN, dirt=0.3)
                    f.plate([(oa, va, -half), (ua, va, -half), (ub, vb, -half), (ob, vb, -half)][::side], SCREEN, dirt=0.3)
                    f.plate([(oa, va, half), (oa, va, -half), (ob, vb, -half), (ob, vb, half)][::side], SCREEN, dirt=0.5)
                    f.plate([(ua, va, -half), (ua, va, half), (ub, vb, half), (ub, vb, -half)][::side], SCREEN, dirt=0.5)


def build(b):
    b.ground, b.material = 3.5, ROUGH
    high = b.block([(-1021.8, 273.9), (-1021.8, 313.0), (-974.8, 313.1), (-974.7, 274.0)], 11.8, parapet=0.25)
    wing = b.block([(-992.7, 321.9), (-992.7, 325.3), (-993.9, 325.3), (-993.9, 334.4), (-991.2, 334.4), (-991.2, 337.9), (-947.6, 337.9), (-947.6, 334.4),
                    (-945.1, 334.4), (-945.1, 325.5), (-946.2, 325.5), (-946.2, 321.9)], 7.65, parapet=0.25)
    link = b.block([(-992.0, 312.8), (-992.0, 322.1), (-980.8, 322.1), (-980.8, 312.8)], 8.4, parapet=0.25)
    lobby = b.block([(-981.2, 313.7), (-981.2, 321.1), (-978.4, 321.1), (-978.4, 313.7)], 4.8, parapet=0.15, material=SMOOTH)
    porch = b.block([(-983.3, 337.7), (-983.3, 341.7), (-978.5, 341.7), (-978.5, 337.7)], 6.5, parapet=0.2, material=SMOOTH)

    def workshops(wall):
        def dress(i, cell, ground):
            if wall.facing == "W" and i in (1, 2):  # The dock's doors.
                low, middle, over = cell.rows(DOCK - cell.v0, 2.75, None)
                low.fill(ROUGH)
                ribs(over)
                a, door, c = middle.cols((cell.w - 3.0) / 2, 3.0, None)
                ribs(a)
                ribs(c)
                shutter(door)
            elif wall.facing == "E" and i in (1, 3, 5):
                opening(cell, ground + 0.03, 3.6, 3.6)
            elif wall.facing == "E" and i == 4:
                opening(cell, ground + 0.03, 1.0, 2.15, 1)
            elif wall.facing == "N" and i == 3:
                opening(cell, ground + 0.03, 1.9, 2.15, 2)
            elif wall.facing == "E" or wall.facing == "S" and i < 5:
                strip(cell, (7.0, 1.4))
            else:
                return False
            return True
        return dress

    def offices(wall):
        def dress(i, cell, ground):
            windows = [(sill, 1.45) for sill in (0.95, 4.55) if ground < sill - 0.25]
            if windows and b.share(cell) > 0.8:
                strip(cell, *windows)
                return True
        return dress

    for block in (high, wing, link):
        for wall in block.walls:
            if wall.width < 4 or (block is wing and wall.facing in "EW"):
                wall.cell.fill(SMOOTH)  # The stairs at both ends are plain.
            else:
                bays(b, wall, workshops(wall) if block is high else offices(wall))
        block.roof(ROOF, coping=FRAME, inside=SMOOTH)
    for wall in lobby.walls:
        if wall.facing != "E":
            wall.cell.fill(SMOOTH)
            continue
        foot = wall.ground(wall.width / 2, 0.3) + 0.03
        low, middle, over = wall.cell.rows(foot - wall.bottom, 2.8, None)
        low.fill(SMOOTH)
        over.fill(SMOOTH)
        a, door, c, leaf, e = middle.cols(0.9, 3.0, 1.0, 1.0, None)
        for part in (a, c, e):
            part.fill(SMOOTH)
        shutter(door)
        leaf, head = leaf.rows(2.15, None)
        leaf.steel_doors(DOOR, 1, FRAME)
        head.fill(SMOOTH)
        wall.wall_light(5.4, foot + 2.5, 0.3, 0.14, 0.25, BROWN)
    lobby.roof(ROOF, coping=FRAME, inside=SMOOTH)
    for wall in porch.walls:
        if wall.facing not in ("S", "W"):
            wall.cell.fill(SMOOTH)
            continue
        low, pane, over = wall.cell.rows(3.5 - wall.bottom, 2.55, None)
        low.fill(SMOOTH)
        over.fill(SMOOTH)
        left, pane, right = pane.cols(0.2, wall.width - 0.4, None)
        left.fill(SMOOTH)
        right.fill(SMOOTH)
        pane.recess(0.1, SMOOTH).curtain(GLASS, FRAME, cols=1.2, rows=(2.2,), cap=0.06, out=0.05)
    porch.roof(ROOF, coping=FRAME, inside=SMOOTH)
    dock(b)

    # Roof machines are assumed: air handlers over the workshops, small fans and vents elsewhere.
    b.unit(-1008, 288, 2.6, 6.0, 2.1, "S", fans=2)
    b.unit(-988, 288, 2.6, 6.0, 2.1, "S", fans=2)
    b.unit(-1000, 304, 1.9, 2.6, 1.4, "S")
    b.unit(-968, 330, 1.9, 3.0, 1.5, "S")
    for x in (-1015, -1011, -982):
        b.stack(x, 306, 1.8, 0.2)
    for seed, (block, count) in enumerate(((high, 9), (wing, 6))):
        block.clutter(seed=seed, count=count)


VIEWS = {
    "dock": ((-1024.4, 2.6, 294.5), (-1023.1, 2.5, 280)),
    "yard": ((-1048, 1.9, 306), (-1023, 5.6, 288)),
    "offices": ((-938, 1.7, 312), (-966, 3.6, 324)),
    "entrance": ((-999, 1.7, 356), (-980, 5, 338)),
    "air": ((-926, 42, 362), (-986, 4, 306)),
}
