"""EEEL: a long steel box under a thin dark roof plate. Dished steel shingles, bands of glass behind stacked fins to the
south, slanting blades across both ends, upright windows to the north, and bright green ribbed screens."""
import math

STEEL, FIN, FRAME, DARK, GREEN, WHITE = "metal#c3c8cb", "metal#d3d7d9", "metal#7d8488", "metal#3b3a37", "metal#55b531", "metal#e4e6e6"
# The shingles mirror the sky; darker than their steel, so that they keep their tone beside it.
SKIN = "metal#a7aeb5"
# The green blades: in shadow towards the wall, bright along the front edge.
DEEP, EDGE = "metal#37761f", "metal#9fd67f"
GLASS, SOFFIT, BASE, SLATE, ROOF = "glass#46596f", "wood#8a6a48", "stone#a9a59d", "stone#4d4a47", "gravel#d2d0ca"

# Where the walls stand, 1.5 m inside the roof plate, and the heights of everything on them.
WEST, EAST, NORTH, SOUTH = -74.1, 37.4, -363.1, -325.8
TOP, ROW = 26.9, 0.775
FLOORS = [6.95 + 5.2 * i for i in range(4)]  # Undersides of the glass bands above the ground floor.
BAND = 2.85
# The south wall: 70 columns of panels between two plain steel posts at the corners.
POST = 0.53
COLUMN = (EAST - WEST - 2 * POST) / 70


def shingles(cell, wide=1.5):
    """Steel trays that stand out of the wall, lowest edge furthest: bright bevels upright, a dark lap below."""
    wall, b = cell.wall, cell.wall.b
    if b.level or cell.w < 0.3 or cell.h < 0.2:
        return cell.fill(SKIN)
    n, m = max(1, round(cell.w / wide)), max(1, round(cell.h / ROW))
    w, h = cell.w / n, cell.h / m
    cell.fill(FRAME, step=50)
    for i in range(n):
        for j in range(m):
            u, v = cell.u0 + i * w, cell.v0 + j * h
            low = [(u + 0.01, v + 0.01), (u + w - 0.01, v + 0.01), (u + w - 0.01, v + h - 0.01), (u + 0.01, v + h - 0.01)]
            high = [(u + 0.09, v + 0.05, 0.085), (u + w - 0.09, v + 0.05, 0.085), (u + w - 0.09, v + h - 0.04, 0.045), (u + 0.09, v + h - 0.04, 0.045)]
            wall.plate(high, SKIN, dirt=0.1, rnd=b.chance(u, v))
            for k, colour in enumerate((FRAME, FIN, FIN, FIN)):
                e = (k + 1) % 4
                wall.plate([(*low[k], 0.01), (*low[e], 0.01), high[e], high[k]], colour, dirt=0.1, rnd=b.chance(u, v))


def panes(cell, cols=1.5, rows=1):
    """A band of glass with thin dark uprights."""
    n = max(1, round(cell.w / cols))
    w = cell.w / n
    for bay in cell.cols(*[2 * w] * (n // 2), *[w] * (n % 2)) if cell.wall.b.level < 2 else [cell]:
        bay.window(GLASS, FRAME, cols=round(bay.w / w), rows=rows, bar=0.06, inset=0)


def fins(wall, u0, u1, v):
    """One long flat sun fin, 0.67 m out: a tall nose and five tilted slats, hung under a bar at every column."""
    if wall.b.level:
        wall.run(u0, u1, [(v, 0.05), (v, 0.67)], FRAME)
        return wall.run(u0, u1, [(v, 0.67), (v + 0.13, 0.67), (v + 0.06, 0.05)], FIN)
    wall.run(u0, u1, [(v, 0.57), (v, 0.67), (v + 0.13, 0.67), (v + 0.13, 0.57)], FIN, edge=0.3, caps=True)
    for i in range(5):
        d = 0.04 + i * 0.105
        wall.run(u0, u1, [(v + 0.03, d), (v, d + 0.07), (v + 0.012, d + 0.075), (v + 0.045, d)], FRAME, edge=0.3)
    n = round((u1 - u0) / COLUMN)
    for i in range(n + 1):
        u, low, high = u0 + (u1 - u0 - 0.05) * i / n, v + 0.045, v + 0.1
        wall.run(u, u + 0.05, [(low, 0.0), (low, 0.57)], FIN)
        for side, x in ((-1, u), (1, u + 0.05)):
            wall.end(x, [(low, 0.0), (low, 0.57), (high, 0.57), (high, 0.0)], FIN, side)


def screen(wall, u0, u1, v0, tiers, tier):
    """A bright green screen: upright ribs 0.9 m deep with small shelves between them, open to the glass behind."""
    b, out = wall.b, 0.95
    for t in range(tiers):
        a, c = v0 + t * tier + 0.1, v0 + (t + 1) * tier - 0.12
        n = round((u1 - u0) / 1.2)
        if b.level == 2:
            wall.box(u0, u1, a, c, 0.0, out, GREEN)
            continue
        for i in range(n + 1):
            u = min(u0 + (u1 - u0) * i / n, u1 - 0.07)
            wall.box(u, u + 0.07, a, c, 0.12, out, GREEN)
            for k in range(1, 9) if b.level == 0 else ():
                v = a + (c - a) * k / 9
                wall.plate([(u - 0.09, v, 0.15), (u + 0.16, v, 0.15), (u + 0.16, v, out - 0.03), (u - 0.09, v, out - 0.03)], GREEN, both=True)
        for v in (a, c - 0.08):
            wall.box(u0, u1, v, v + 0.08, 0.12, out - 0.08, GREEN)


def vanes(wall, u0, count, v0, v1):
    """One row of the green blades on the south wall, 1.18 m apart: curved sheets square to the wall with a flat strip
    along the front edge. The smooth back faces west, the hollow east side holds a tube and shelves."""
    step, east = 1.18, 0.1
    if wall.b.level == 2:
        return wall.box(u0 - east, u0 + step * (count - 1) + east, v0, v1, 0.02, 1.0, GREEN)
    curve = [(0.0, 0.02), (-0.1, 0.15), (-0.185, 0.42), (-0.205, 0.6), (-0.21, 0.8), (-0.2, 1.0)]
    if wall.b.level:
        curve = [curve[0], curve[2], curve[5]]
    deep = curve.index((-0.185, 0.42))
    for i in range(count):
        u = u0 + i * step + east
        line, rnd = [(u + a, d) for a, d in curve], wall.b.chance(u, v0)
        for part, colour in ((line[:deep + 1], DEEP), (line[deep:], GREEN)):
            wall.post(v0, v1, part, colour, rnd=rnd)
            wall.post(v0, v1, part[::-1], colour, rnd=rnd)
        wall.post(v0, v1, [line[-1], (u, 1.0)], EDGE, rnd=rnd)
        if wall.b.level == 0:
            for part in (0.0, 0.125, 0.3, 0.48, 0.655, 0.835):
                v = v1 - part * (v1 - v0)
                wall.plate([(a, v, d) for a, d in [*line, (u, 1.0)]], GREEN, both=True, rnd=rnd)
            wall.tube([(u - 0.02, v0, 0.42), (u - 0.02, v1, 0.42)], 0.065, GREEN)
            wall.plate([(u - 0.02 + 0.065 * math.cos(t), v0, 0.42 + 0.065 * math.sin(t)) for t in (math.pi * k / 3 for k in range(6))], GREEN)


def tiles(cell):
    """Shingles in the columns of the south wall."""
    shingles(cell, COLUMN)


def glass(cell):
    """A band of glass with a pane to every column of shingles."""
    panes(cell, COLUMN)


def sheet(cell):
    """Smooth steel with fine upright joints, behind and above the green screens."""
    if cell.wall.b.level:
        return cell.fill(SKIN)
    for bay in cell.bays(COLUMN):
        joint, plain = bay.cols(0.016, None)
        joint.recess(0.03, DARK).fill(DARK)
        plain.fill(SKIN)


def topped(dress):
    """Shingles whose highest row is something else."""
    def fill(cell):
        low, high = cell.rows("2x", "1x")
        tiles(low)
        dress(high)
    return fill


def south(b, wall):
    """Left is west. Opaque bands of shingles, glass bands under three fins each, the main door below a green screen."""
    u = lambda x: x - WEST
    west, field, east = wall.cell.cols(POST, None, POST)
    for post in (west, east):
        base, steel = post.rows(0.6 - wall.bottom, None)
        base.fill(BASE)
        steel.fill(SKIN)
    lower, body = field.rows(4.55 - wall.bottom, None)
    door = u(-51.8), u(-30.1)
    left, gap, right = lower.cols(door[0] - POST, door[1] - door[0], None)
    for part in (left, right):
        base, plinth, band = part.rows(0.6 - wall.bottom, 0.75, None)
        base.fill(BASE)
        tiles(plinth)
        glass(band)
    entrance(gap, 4)
    ends = POST, wall.width - POST
    for v in (1.95, 2.8, 3.65, 4.48):
        fins(wall, ends[0], door[0], v)
        fins(wall, door[1], ends[1], v)

    # What fills each band from west to east, in columns. A clear pane two columns wide sits on every storey, and
    # two more east of the tall screen.
    clear, smooth = topped(glass), topped(sheet)
    storeys = [
        ([(12, tiles), (2, clear), (14, sheet), (42, tiles)], [(14, glass), (14, sheet), (42, glass)]),
        ([(12, tiles), (2, clear), (29, tiles), (13, smooth), (2, clear), (12, tiles)], [(43, glass), (13, sheet), (14, glass)]),
        ([(12, tiles), (2, clear), (29, tiles), (13, sheet), (2, clear), (12, tiles)], [(43, glass), (13, sheet), (14, glass)]),
        ([(12, tiles), (2, clear), (56, tiles)], [(70, glass)])]
    sizes = []
    for i, v in enumerate(FLOORS):
        sizes += [v - (4.55 if i == 0 else FLOORS[i - 1] + BAND), BAND]
    *rows, top = body.rows(*sizes, None)
    tiles(top)
    for row, parts in zip(rows, [p for storey in storeys for p in storey]):
        for cell, (_, dress) in zip(row.cols(*[n * COLUMN for n, _ in parts]), parts):
            dress(cell)

    # The fins stop beside the screens.
    gaps = [(-51.1, -29.05), (-3.4, 14.5), (-4.2, 14.5), None]
    for i, v in enumerate(FLOORS):
        for k in range(3):
            stops = (u(-3.4), u(14.5)) if (i, k) == (2, 2) else tuple(map(u, gaps[i])) if gaps[i] else ()
            edges = [ends[0], *stops, ends[1]]
            for a, c in zip(edges[::2], edges[1::2]):
                fins(wall, a, c, v + 2.6 - k * 0.85)
    # The steel right behind the blades mirrors them: dark green instead of the sky.
    for x0, x1, v0, v1 in ((-50.2, -30.0, 4.6, 8.5), (-2.75, 13.95, 12.05, 18.9)) if b.level < 2 else ():
        wall.sheet(u(x0), u(x1), v0, v1, 0.03, DEEP, step=2.0, body=False)
    vanes(wall, u(-50.13), 18, 4.9, 8.5)
    vanes(wall, u(-2.65), 15, 12.05, 15.2)
    vanes(wall, u(-2.65), 15, 15.8, 18.9)
    # Rails under, between and above the two rows of the tall screen.
    for v0, v1 in ((11.84, 12.03), (15.42, 15.67), (18.96, 19.21)):
        wall.box(u(-4.0), u(14.25), v0, v1, 0.0, 0.38, FRAME)


def entrance(cell, pairs):
    """Glass doors in a glass wall 3.2 m high, standing on the ground outside. Shingles above."""
    wall = cell.wall
    floor = max(wall.ground(cell.u0 + cell.w * t, 1.0) for t in (0.3, 0.5, 0.7)) + 0.04
    step, lobby, above = cell.rows(max(floor - cell.v0, 0.01), 3.2, None)
    step.fill(BASE)
    shingles(above)
    left, *doors, right = lobby.cols(None, *[2.0] * pairs, None)
    for side in (left, right):
        side.curtain(GLASS, FRAME, cols=1.6, rows=(2.4,), out=0.06)
    for pair in doors:
        pair.doors(STEEL, GLASS, height=2.4)


def end(b, wall):
    """The two end walls are alike: a field of windows in the middle, crossed by blades that climb towards the north."""
    w, east = wall.width, wall.facing == "E"
    a, c = (w - 17.5) / 2, (w + 17.5) / 2
    zs = (-338.1, -328.4) if east else (-354.0, -334.8)
    door = (SOUTH - zs[1], SOUTH - zs[0]) if east else (zs[0] - NORTH, zs[1] - NORTH)
    lower, rest = wall.cell.rows(FLOORS[0] - wall.bottom, None)
    left, hall, right = lower.cols(door[0], door[1] - door[0], None)
    entrance(hall, 1 if east else 2)
    base, left = left.rows(0.6 - wall.bottom, None)
    base.fill(BASE)
    shingles(left)
    if east:
        # Loading dock and service rooms north of the door.
        dock, plain = right.cols(12.0, None)
        block, high = dock.rows(4.0 - wall.bottom, None)
        for k, part in enumerate(block.cols(3.0, 3.4, 0.8, 3.4, None)):
            part.panels(FRAME, part.w, 0.45, gap=0.03) if k % 2 else part.fill(BASE)
        shingles(high)
        right = plain
    base, right = right.rows(0.6 - wall.bottom, None)
    base.fill(BASE)
    shingles(right)
    sizes = []
    for i in range(4):
        sizes += [BAND + 0.15, 5.2 - BAND - 0.15]
    left, field, right = rest.cols(a, c - a, None)
    shingles(left)
    shingles(right)
    *parts, top = field.rows(*sizes[:-1], None)
    shingles(top)
    for part in parts[1::2]:
        shingles(part)
    for part in parts[::2]:
        for k, group in enumerate(part.cols(3.0, None, 3.0)):
            if k == 1:
                panes(group, 1.45, (1, 2.2))
            else:
                group.window(GLASS, FRAME, cols=2, rows=(1, 2.2), bar=0.06, inset=0)
    blades(b, wall, a + 2.6, c - 2.6, FLOORS[0] - 0.6, TOP - 0.9, 1 if east else -1)


def blades(b, wall, u0, u1, v0, v1, way):
    """Long louvred blades at 45 degrees, square to the wall, clipped to the window field."""
    step, near, far = 1.5, 0.15, 1.1
    w, h = u1 - u0, v1 - v0
    k = 0
    start = -w
    while start < h:
        # Each blade runs from its low end on the south to its high end on the north.
        s0, s1 = max(0.0, -start), min(w, h - start)
        start += step * 1.02
        if s1 - s0 < 1.0:
            continue
        at = lambda s, lift, d, base=start - step * 1.02: ((u0 + s) if way > 0 else (u1 - s), v0 + base + s + lift, d)
        k += 1
        strips = [(near + i * 0.16, near + i * 0.16 + 0.1) for i in range(5)] if b.level == 0 else [(near, far - 0.1)]
        for d0, d1 in strips:
            points = [at(s0, 0, d0), at(s1, 0, d0), at(s1, 0, d1), at(s0, 0, d1)]
            wall.plate(points if way > 0 else points[::-1], WHITE, both=True, rnd=b.chance(k, d0))
        # A solid square tube along the outer edge.
        for (la, da), (lb, db) in (((-0.07, far - 0.1), (-0.07, far)), ((-0.07, far), (0.07, far)), ((0.07, far), (0.07, far - 0.1))) if b.level < 2 else (((-0.07, far), (0.07, far)),):
            points = [at(s0, la, da), at(s1, la, da), at(s1, lb, db), at(s0, lb, db)]
            wall.plate(points if way > 0 else points[::-1], WHITE, rnd=0.5)
        if b.level == 0:
            for i in range(1, round((s1 - s0) / 2.2)):
                s = s0 + (s1 - s0) * i / round((s1 - s0) / 2.2)
                wall.tube([at(s, -0.05, 0.0), at(s, -0.05, far - 0.05)], 0.03, FRAME, 4)


def north(b, wall):
    """Left is east. Four rows of narrow upright windows between white fins, a green screen, no sun fins."""
    u = lambda x: EAST - x
    lower, rest = wall.cell.rows(FLOORS[0] - 0.4 - wall.bottom, None)
    left, hidden, hall = lower.cols(u(-29.6), 51.8 - 29.6, None)
    low, band, high = left.rows(1.0 - wall.bottom, 2.6, None)
    low.fill(BASE)
    plain, glazed, other = band.cols(30.0, 27.0, None)
    shingles(plain)
    panes(glazed)
    shingles(other)
    shingles(high)
    hidden.fill(STEEL)
    entrance(hall, 2)
    sizes = [0.0001 + FLOORS[0] - rest.v0]
    for i in range(4):
        sizes += [BAND + 0.15, 5.2 - BAND - 0.15]
    parts = rest.rows(*sizes[:-1], None)
    for part in parts[::2]:
        shingles(part)
    for i, row in enumerate(parts[1::2]):
        n = round(row.w / 1.55)
        s = row.w / n
        # Every so often a run of clear glass without fins.
        clear = {k for k in range(n) if abs(k * s - u(-41)) < 2.4 or abs(k * s - u(2)) < 1.6}
        if b.level == 2:
            row.fill(GLASS)
            continue
        panes(row, 1.55)
        for k in range(n):
            if k in clear:
                continue
            a = row.u0 + (k + 0.62) * s
            wall.post(row.v0 + 0.05, row.v1 - 0.05, [(a, 0), (a + 0.02, 0.2), (a + 0.5, 0.2), (a + 0.52, 0)], WHITE, 0.2, 0.1, b.chance(a, i), top=b.level == 0, bottom=b.level == 0)
    screen(wall, u(15), u(-4), 16.6, 2, 4.2)


def rings(b, steps):
    """Faces between outlines at their heights: (outline, height, material of the faces up to the next one)."""
    g = b.ground
    for (low, y0, material), (high, y1, _) in zip(steps, steps[1:]):
        for i in range(4):
            k = (i + 1) % 4
            p = [(low[i][0], g + y0, low[i][1]), (low[k][0], g + y0, low[k][1]), (high[k][0], g + y1, high[k][1]), (high[i][0], g + y1, high[i][1])]
            size = max(abs(low[k][0] - low[i][0]), abs(low[k][1] - low[i][1]))
            b.mesh.face(material, p, [(0, y0), (size, y0), (size, y1 + 0.5), (0, y1 + 0.5)], 0, 0.25, 0.5, None, True)


def eaves(b, outer):
    """The thin dark roof plate: its underside climbs from the wall to a sharp edge."""
    inner = [(WEST, SOUTH), (EAST, SOUTH), (EAST, NORTH), (WEST, NORTH)]
    deck = [(WEST + 0.3, SOUTH - 0.3), (EAST - 0.3, SOUTH - 0.3), (EAST - 0.3, NORTH + 0.3), (WEST + 0.3, NORTH + 0.3)]
    rings(b, [(inner, TOP - 0.35, DARK), (outer, 27.35, DARK), (outer, 27.5, ROOF), (deck, 27.5, ROOF), (deck, 26.3, None)])
    b.flat(deck, 26.3, ROOF, body=True)


def canopy(b, x0, x1, z0, z1, top, columns, facing, thick=0.5):
    """Flat white plate with a metal lip and a boarded wood underside, on slim steel columns with foot plates."""
    outline, lip = [(x0, z1), (x1, z1), (x1, z0), (x0, z0)], 0.03
    edge = [(x0 - lip, z1 + lip), (x1 + lip, z1 + lip), (x1 + lip, z0 - lip), (x0 - lip, z0 - lip)]
    b.flat(outline, top - thick, SOFFIT, down=True)
    if b.level == 0:
        rings(b, [(outline, top - thick, WHITE), (outline, top - 0.14, FRAME), (edge, top - 0.14, FRAME), (edge, top, None)])
    elif b.level == 1:
        rings(b, [(outline, top - thick, WHITE), (outline, top - 0.14, FRAME), (outline, top, None)])
    else:
        rings(b, [(outline, top - thick, WHITE), (outline, top, None)])
    b.flat(outline if b.level else edge, top, ROOF, body=True)
    for x, z in columns:
        spot = b.place(x, z, facing, y=0)
        low = spot.ground(0)
        if b.level < 2:
            spot.box(-0.13, 0.13, low - 0.3, top - thick, -0.13, 0.13, STEEL, back=True)
        if b.level == 0:
            spot.box(-0.21, 0.21, low - 0.2, low + 0.03, -0.21, 0.21, FRAME, back=True)
            spot.box(-0.19, 0.19, top - thick - 0.04, top - thick, -0.19, 0.19, FRAME, back=True)
    if b.level == 2:
        return
    # Joints between the boards run out from the wall; downlights sit in rows about 3 m apart.
    spot = b.place((x0 + x1) / 2, (z0 + z1) / 2, facing, y=0)
    along, deep = ((x1 - x0), (z1 - z0)) if facing in "NS" else ((z1 - z0), (x1 - x0))
    under = top - thick
    n = round(along / 0.6)
    for i in range(1, n) if b.level == 0 else ():
        u = -along / 2 + along * i / n
        spot.run(u - 0.012, u + 0.012, [(under - 0.022, -deep / 2 + 0.05), (under - 0.022, deep / 2 - 0.05)], DARK)
    n, m = round(along / 3), max(1, round(deep / 3))
    for i in range(n):
        for j in range(m):
            spot.light(along * ((i + 0.5) / n - 0.5), under - 0.03, deep * ((j + 0.5) / m - 0.5), 0.2, 0.2)


def build(b):
    b.material = STEEL
    main = b.block([(WEST, SOUTH), (EAST, SOUTH), (EAST, NORTH), (WEST, NORTH)], 26.3, parapet=TOP - 26.3)
    main.roofed = True
    plant = [b.block([(x0, z1), (x1, z1), (x1, z0), (x0, z0)], top, foot=26.3, parapet=0.15, material=WHITE) for x0, x1, z0, z1, top in (
        (-30.2, -6.5, -352.6, -334.1, 31.8), (-6.5, 1.1, -351.0, -346.8, 29.6), (5.3, 31.6, -350.8, -337.6, 32.6), (14.7, 18.9, -337.6, -329.4, 29.7),
        (24.1, 31.8, -337.6, -329.9, 29.6), (-58.1, -51.7, -347.9, -336.5, 32.4), (-55.5, -51.7, -336.5, -329.7, 29.6))]
    wedge = b.block([(-51.8, NORTH), (-29.6, NORTH), (-29.6, -370.2), (-51.8, -370.2)], 6.1, parapet=0.4, material=SLATE)

    for wall in main.walls:
        {"S": south, "N": north, "E": end, "W": end}[wall.facing](b, wall)
    eaves(b, [(-75.6, -324.3), (38.9, -324.3), (38.9, -364.6), (-75.6, -364.6)])

    # Plant rooms: ribbed white metal with louvres.
    for k, box in enumerate(plant):
        for wall in box.walls:
            if wall.width > 10 and k in (0, 2):
                left, vent, right = wall.cell.cols("2x", "1x", "2x")
                for part in (left, right):
                    part.panels(WHITE, 1.2, 8.0, gap=0.03)
                low, grille, high = vent.rows(1.6, 2.2, None)
                low.fill()
                grille.louvres("metal#9ea4a7", pitch=0.2)
                high.fill()
            else:
                wall.cell.panels(WHITE, 1.2, 8.0, gap=0.03)
        box.roof(ROOF, coping=WHITE)
    # Two big round exhaust fans at the east end.
    for x in (26.1, 29.8):
        spot = b.place(x, -333.8, "S")
        spot.column(0, 0, 0.0, 1.5, 1.65, WHITE, 20, cap=False)
        spot.column(0, 0, 1.5, 2.1, 1.65, WHITE, 20, top=1.35)
        spot.column(0, 0, 2.1, 2.14, 1.2, DARK, 16)
    b.unit(-44, -341, 3.0, 5.5, 2.2)
    b.unit(-40, -355, 2.4, 4.0, 1.8)
    b.unit(35, -356, 2.4, 4.0, 1.6)
    b.stack(-3, -337, 2.6, 0.4, cone=False)

    # The slate-clad wedge beside the north door, with a tall slip of glass at its end.
    for wall in wedge.walls:
        if wall.facing == "N":
            for k, row in enumerate(wall.cell.lines(1.4)):
                row.raised(0.03 + 0.02 * (k % 2), SLATE).fill(SLATE)
        elif wall.facing == "W":
            glass, stone = wall.cell.cols(2.2, None)
            glass.recess(0.1, STEEL).curtain(GLASS, STEEL, cols=1.1, rows=(2.4,), out=0.05)
            stone.fill()
        else:
            wall.cell.fill()
    wedge.roof(SLATE, coping=SLATE)

    canopy(b, -51.8, -30.1, SOUTH - 0.0, -321.1, 4.6, [(-49.5, -321.9), (-41, -321.9), (-32.5, -321.9)], "S")
    canopy(b, EAST, 42.7, -338.1, -328.4, 4.6, [(41.7, -337.2), (41.7, -329.3)], "E")
    canopy(b, -79.6, WEST, -354.0, -334.8, 4.5, [(-78.7, -352.9), (-78.7, -347.2), (-78.7, -341.6), (-78.7, -335.9)], "W")
    canopy(b, -76.6, -51.9, -371.9, NORTH, 4.0, [(-75.5, -370.9), (-68.3, -370.9), (-61, -370.9), (-53.4, -370.9)], "N")
    b.rest()


VIEWS = {
    "sw": ((-112, 1.7, -288), (-40, 13, -335)),
    "se": ((62, 1.7, -296), (18, 13, -335)),
    "nw": ((-118, 1.7, -400), (-55, 11, -352)),
    "south": ((-34, 1.7, -270), (-30, 12, -325)),
    "east": ((60, 1.7, -322), (37, 14, -343)),
    "north": ((20, 1.7, -412), (5, 11, -362)),
    "door": ((-52, 1.7, -300), (-41, 5, -325)),
    "air": ((90, 70, -270), (-10, 10, -345)),
}
