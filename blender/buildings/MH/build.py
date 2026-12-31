"""MacEwan Hall: a dark ribbed concert hall behind a zigzag of buff block fins and green glass bays, joined on the west
to the pinkish concrete rooms of 1967 under a dark metal top storey with concrete piers."""
import math

from kit.city import ground_at

GLASS, DARK = "glass#3f5a56", "glass#2f3a3a"
STONE, PINK, PIER = "stone#b7a88f", "concrete#b9a294", "concrete#c2b196"
FRAME, RIB, BROWN = "metal#a59d8c", "metal#3a393b", "metal#332c29"
PLANT, DOOR, GRAVEL = "metal#98a3ab", "metal#c4c0b2", "gravel#8a7667"
STEEL, SHADE = "metal#6b6b68", "metal#cfc9ba"
FLOOR = 2.4  # World height that everything counts from: the lawn at the east end. The north side lies 2.4 m higher.
UP = 1.25  # The hall's fins end higher than the City model says; this much is read from photos.


def block(b, points, top, parapet=0.3, foot=None, material=STONE):
    return b.block(points, top - FLOOR, None if foot is None else foot - FLOOR, parapet, material)


def fin(b, outer, inner, high, low, thick=0.65, material=STONE):
    """A free wall of split-face block whose top slopes down from its outer end (world heights)."""
    dx, dz = inner[0] - outer[0], inner[1] - outer[1]
    long = math.hypot(dx, dz)
    sx, sz = -dz / long * thick / 2, dx / long * thick / 2
    a, c = (outer[0] + sx, outer[1] + sz), (outer[0] - sx, outer[1] - sz)
    d, e = (inner[0] - sx, inner[1] - sz), (inner[0] + sx, inner[1] + sz)
    foot = min(ground_at(*p) for p in (a, c, d, e)) - 0.4
    face, up = b.mesh.face, lambda p, y: (p[0], y, p[1])
    for p, q, yp, yq, run in ((a, c, high, high, thick), (c, d, high, low, long), (d, e, low, low, thick), (e, a, low, high, long)):
        face(material, (up(p, yp), up(q, yq), up(q, foot), up(p, foot)), [(0, yp), (run, yq), (run, foot), (0, foot)], 0.15, [0.1, 0.1, 0.7, 0.7], 0.5, None, True)
    face(material, (up(a, high), up(e, low), up(d, low), up(c, high)), [(0, 0), (long, 0), (long, thick), (0, thick)], 0.6, 0.35, 0.5, None, True)


def leaf(cell):
    """A pale metal door with a pane in its upper half, lever handle, closer and threshold."""
    if cell.wall.b.level:
        return cell.glass(GLASS)
    wall, d = cell.wall, cell.d
    low, pane, top = cell.rows(1.12, 0.72, None)
    for part in (low, top):
        part.panels(DOOR, 3.0, 3.0)
    left, light, right = pane.cols(0.17, None, 0.17)
    left.fill(DOOR)
    right.fill(DOOR)
    light.recess(0.02, FRAME).glass(GLASS)
    for u0, u1, v0, v1 in ((cell.u0, cell.u0 + 0.06, cell.v0, cell.v1), (cell.u1 - 0.06, cell.u1, cell.v0, cell.v1), (cell.u0 + 0.06, cell.u1 - 0.06, cell.v1 - 0.06, cell.v1)):
        wall.box(u0, u1, v0, v1, d, d + 0.05, FRAME)
    wall.box(cell.u0 + 0.1, cell.u1 - 0.1, cell.v0 + 0.03, cell.v0 + 0.28, d, d + 0.008, STEEL)
    wall.box(cell.u0 + 0.1, cell.u0 + 0.4, cell.v1 - 0.16, cell.v1 - 0.1, d, d + 0.06, STEEL)
    u, v = cell.u1 - 0.15, cell.v0 + 1.0
    wall.box(u - 0.03, u + 0.03, v - 0.1, v + 0.12, d, d + 0.012, STEEL)
    wall.tube([(u, v, d + 0.01), (u, v, d + 0.055), (u - 0.12, v, d + 0.055)], 0.011, STEEL, 5)
    wall.run(cell.u0, cell.u1, [(cell.v0, d + 0.1), (cell.v0 + 0.022, d + 0.09), (cell.v0 + 0.022, d)], STEEL, 0.4, 0.4)


def reader(wall, u, v, d=0.0):
    """A card reader beside a door."""
    if wall.b.level == 0:
        wall.box(u - 0.04, u + 0.04, v, v + 0.13, d, d + 0.03, RIB)


def bay(cell, floor, doors=None, panes=1.15, door=None):
    """Green glass in pale frames up to the top of the cell: two low rows, a tall one, and one more at the foot.
    Cells taller than one storey repeat that. `doors` is where a pair of doors starts, from the left. `door` puts a
    single one in the first (0) or last (-1) column."""
    near = cell.wall.b.level == 0
    if doors is not None:  # People walk in here, so the sill lies on the ground in front of the doors.
        floor = cell.wall.ground(cell.u0 + doors + 1.2, 0.5) + 0.06
    below, glass, head = cell.rows(max(0.05, floor - cell.v0), None, 0.2)
    below.fill()
    head.fill(FRAME)
    if near:  # The head stands out as far as the bars, and a pale sill throws the rain clear of the blocks.
        folded(head, 0.1, FRAME)
        glass.sill(FRAME, out=0.13, thick=0.07, over=0.0)
    rows, v = [], glass.h
    while v > 0.9:
        for step in (0.55, 0.56, 2.17 if v < 5 else 1.75, 0.6 if v > 5 else None):
            if step is None or v - step < 0.5:
                break
            v -= step
            rows.append(v)
        else:
            continue
        break
    frames = dict(cap=0.07, out=0.1, plate=True)
    if door is not None and near:
        first = glass.cols(0.92, None) if door == 0 else glass.cols(None, 0.92)[::-1]
        low, above = first[0].rows(2.1, None)
        leaf(low)
        above.curtain(GLASS, FRAME, cols=2.0, rows=[r - 2.1 for r in sorted(rows) if r > 2.4], **frames)
        glass, panes = first[1], 0.85
    if doors is None:
        return glass.curtain(GLASS, FRAME, cols=panes, rows=sorted(rows), **frames)
    left, pair, right = glass.cols(doors, 2.4, None)
    foot, above = pair.rows(2.35, None)
    foot.doors(FRAME, GLASS)
    over = [r - 2.35 for r in rows if r > 2.7]
    above.curtain(GLASS, FRAME, cols=1.2, rows=sorted(over), **frames)
    for part in (left, right):
        part.curtain(GLASS, FRAME, cols=panes, rows=sorted(rows), **frames)


def folded(cell, out, material):
    """A metal edge that stands out in front of the cell and stops just under the roof's own edge."""
    v0, v1 = cell.v0, cell.v1 - 0.03
    cell.wall.run(cell.u0, cell.u1, [(v0, 0), (v0, out), (v1, out), (v1 + 0.01, 0)], material, caps=True)


def lowest(wall):
    return min(wall.ground(wall.width * t) for t in (0.03, 0.35, 0.65, 0.97))


def highest(wall):
    return max(wall.ground(wall.width * t) for t in (0.03, 0.35, 0.65, 0.97))


def old(wall, foot=None, doors=None):
    """The rooms of 1967: smooth pinkish panels three metres high over a recessed strip of windows between short piers.
    `foot` is the world height of a roof in front; below it nothing shows."""
    cell = wall.cell
    if wall.width < 1.6:
        return cell.panels(PINK, 3.0, 2.9, gap=0.015, depth=0.025)
    base = (foot - FLOOR + 0.3) if foot else highest(wall) + 0.6
    top = wall.top
    sizes = []
    while top - 2.7 - 1.95 > base - 0.05:
        sizes += [2.7, 1.95]
        top -= 4.65
    if not sizes and top - base > 2.4:  # A low storey: a shorter strip under a dark metal edge.
        sizes = [1.15, 1.35]
    low, *rows = cell.rows(None, *sizes[::-1]) if sizes else (cell,)
    low.panels(PINK, 2.4, 2.9, gap=0.015, depth=0.025)
    for glass, panel in zip(rows[::2], rows[1::2]):
        if panel.h < 2:
            if wall.b.level == 0:  # A folded edge covers the ends of the ribs.
                panel, edge = panel.rows(None, 0.14)
                edge.fill(BROWN)
                folded(edge, 0.08, BROWN)
            ribbed(panel, BROWN)
        else:
            panel.panels(PINK, 2.4, 2.7, gap=0.015, depth=0.025)
        left, middle, right = glass.cols(0.55, None, 0.55)
        left.fill(PINK)
        right.fill(PINK)
        for one in middle.bays(1.75) if wall.b.level < 2 else [middle]:
            if wall.b.level < 2:
                pier, pane = one.cols(0.4, None)
                pier.fill(PINK)
            else:
                pane = one
            inner = pane.recess(0.55, PINK)
            pick = wall.b.chance(pane.u0, pane.v0, wall.points[0][0])
            inner.window(DARK, BROWN, cols=1, bar=0.06, inset=0.03)
            if wall.b.level == 0 and pick < 0.45:  # Blinds let down to different heights.
                wall.sheet(inner.u0 + 0.07, inner.u1 - 0.07, inner.v0 + 0.07 + inner.h * (1.5 * pick), inner.v1 - 0.07, inner.d - 0.014, SHADE, body=False)


def ribbed(cell, material=RIB):
    cell.fins(material, 0.41 * (1 + cell.wall.b.level), width=0.05, depth=0.06, back=material)


def crown(b, wall, foot):
    """Dark metal top storey behind concrete piers that rise over the roof with slanted heads."""
    base = foot - FLOOR + 0.04  # Just over the roof in front.
    below, slot, metal = wall.cell.rows(base - wall.bottom, 0.95, None)
    below.fill(PINK)
    left, dark, right = slot.cols(0.7, None, 0.7)
    left.fill(BROWN)
    right.fill(BROWN)
    dark.recess(0.45, BROWN).fill(DARK)
    ribbed(metal, BROWN)
    if b.level == 2:
        return
    count = max(1, round((wall.width - 3) / 7.4))
    for i in range(count + 1):
        u = 1.5 + (wall.width - 3) * i / count
        lo, hi, w = max(base - 0.4, 0), wall.top + 0.95, 0.42
        wall.post(base - 0.4, wall.top + 0.1, [(u - w, 0), (u - w, 1.05), (u + w, 1.05), (u + w, 0)], PIER, 0.3, 0.3, 0.5, top=False, bottom=b.level == 0)
        at = lambda du, v, d: wall.at(u + du, v, d)
        v0, v1, d0, d1 = wall.top + 0.1, hi, 1.05, -0.9
        f = b.mesh.face
        f(PIER, (at(-w, v0, d0), at(w, v0, d0), at(w, v1, d0), at(-w, v1, d0)), ((0, 0), (2 * w, 0), (2 * w, 1), (0, 1)), 0.4, 0.2)
        f(PIER, (at(w, v0, d0), at(w, v0, d1), at(w, v0 + 0.25, d1), at(w, v1, d0)), ((0, 0), (2, 0), (2, .25), (0, 1)), 0.3, 0.2)
        f(PIER, (at(-w, v0, d1), at(-w, v0, d0), at(-w, v1, d0), at(-w, v0 + 0.25, d1)), ((0, 0), (2, 0), (2, 1), (0, .25)), 0.3, 0.2)
        f(PIER, (at(w, v0, d1), at(-w, v0, d1), at(-w, v0 + 0.25, d1), at(w, v0 + 0.25, d1)), ((0, 0), (2 * w, 0), (2 * w, .25), (0, .25)), 0.3, 0.2)
        f(PIER, (at(-w, v1, d0), at(w, v1, d0), at(w, v0 + 0.25, d1), at(-w, v0 + 0.25, d1)), ((0, 0), (2 * w, 0), (2 * w, 2), (0, 2)), 0.6, 0.3)


def shoulder(b, roofs, sides, foot, material=PINK):
    """A small roof that slopes down from the big one, and the plain walls under its open sides (world heights)."""
    mx, mz = (sum(p[k] for r in roofs for p in r) / sum(map(len, roofs)) for k in (0, 2))
    for roof in roofs:
        if sum(p[0] * q[2] - q[0] * p[2] for p, q in zip(roof, (*roof[1:], roof[0]))) > 0:
            roof = roof[::-1]
        b.mesh.face(GRAVEL, roof, [(p[0], p[2]) for p in roof], 0.4, 0.3, 0.5, None, True)
    for p, q in sides:
        if (q[2] - p[2]) * (p[0] - mx) - (q[0] - p[0]) * (p[2] - mz) > 0:
            p, q = q, p
        long = math.dist(p, q)
        b.mesh.face(material, ((p[0], foot, p[2]), (q[0], foot, q[2]), q, p), ((0, foot), (long, foot), (long, q[1]), (0, p[1])), 0.15, [0.6, 0.6, 0.1, 0.1], 0.5, None, True)


def stage(b, wall):
    """East end of the hall: ribbed metal over a buff block panel with a grey door on each side."""
    base = max(wall.ground(wall.width * t) for t in (0.2, 0.5, 0.8)) + 0.05
    below, low, middle, high = wall.cell.rows(base - wall.bottom, 2.45, 2.5, None)
    below.fill()
    ribbed(high)
    west = 2.35
    for cell, is_low in ((low, True), (middle, False)):
        left, panel, right = cell.cols(west, 7.7, None)
        panel.raised(0.16, STONE).fill()
        for side, first in ((left, True), (right, False)):
            if not is_low:
                ribbed(side)
                continue
            stone, door = side.cols(None, 1.35) if first else side.cols(1.35, None)[::-1]
            stone.fill()
            door.steel_doors(DOOR, steel=STEEL)
    wall.box(west - 0.12, west + 7.82, base + 4.95, base + 5.05, 0, 0.26, RIB)
    # A low concrete landing in front of both doors, with a railing on its edge and a step at the higher one.
    for u0, u1 in ((0.7, 2.6), (west + 7.5, wall.width - 0.5)):
        if b.level == 0:
            low = min(wall.ground(u, d) for u in (u0, u1) for d in (0.2, 1.7))
            wall.box(u0, u1, low - 0.2, base, 0, 1.7, PIER, bevel=0.015)
            if u0 < west:
                wall.box(u1, u1 + 0.35, low - 0.2, (base + low) / 2, 0.2, 1.7, PIER, bevel=0.015)
        wall.railing([(u0, base, 1.6), (u1, base, 1.6)], FRAME, height=1.05, posts=1.0, rails=(0.15,), infill="bars")


def roof_light(b, base):
    """A shallow glass tent with a dark lantern in the middle, west of the plant rooms."""
    low = [(-110.08, -75.36), (-102.89, -62.89), (-93.64, -68.11), (-93.85, -78.41), (-104.15, -78.7)]
    high = [(-103.34, -72.46), (-101.22, -68.91), (-96.87, -70.65), (-99.55, -75.03), (-99.55, -75.03)]
    up = lambda p, y: (p[0], y, p[1])
    n = len(low)
    for i in range(n):
        j = (i + 1) % n
        p, q, r, s = low[i], low[j], high[j], high[i]
        wide, tall = math.dist(p, q), math.dist(p, s)
        b.mesh.face(FRAME, (up(p, base - 0.2), up(q, base - 0.2), up(q, 13.65), up(p, 13.65)), ((0, 0), (wide, 0), (wide, 1.2), (0, 1.2)), 0.2, 0.3, 0.5, None, True)
        b.mesh.face(DARK, (up(p, 13.65), up(q, 13.65), up(r, 14.6), up(s, 14.6)), ((0, 0), (wide, 0), (wide * 0.7, tall), (wide * 0.3, tall)), 0, 0.2, 0.3, None, True)
        if math.dist(r, s) > 1:
            b.mesh.face(PLANT, (up(s, 14.4), up(r, 14.4), up(r, 17.45), up(s, 17.45)), ((0, 0), (4, 0), (4, 3), (0, 3)), 0.2, 0.3, 0.5, None, True)
        if b.level == 0:
            count = max(2, round(wide / 1.5))
            for k in range(count + 1):
                t = k / count
                a = [p[m] + (q[m] - p[m]) * t for m in (0, 1)]
                c = [s[m] + (r[m] - s[m]) * t for m in (0, 1)]
                b.tube([up(a, 13.67), up(c, 14.62)], 0.035, FRAME, 4)
    b.mesh.face(GRAVEL, tuple(up(p, 17.45) for p in high[:4]), [(p[0], p[1]) for p in high[:4]], 0.4, 0.3, 0.5, None, True)


def build(b):
    b.ground, b.material = FLOOR, STONE
    hall = block(b, [(-75.92, -69.75), (-39.62, -69.7), (-29.51, -75.61), (-28.95, -89.18), (-39.1, -94.98), (-75.75, -95.24)], 10.72, 0.25)
    main = block(b, [(-78.97, -59.36), (-78.72, -93.1), (-104.34, -93.26), (-104.39, -87.03), (-106.75, -87.05), (-106.77, -84.1), (-116.66, -84.28), (-119.95, -90.48), (-138.96, -80.02), (-137.93, -77.7), (-139.8, -76.6), (-136.6, -71.4), (-136.35, -67.19), (-114.9, -45.9), (-108.84, -34.42), (-108.04, -32.69), (-92.83, -41.56), (-97.36, -49.04), (-84.61, -56.0), (-83.77, -54.63), (-83.13, -53.52), (-80.7, -55.0), (-82.31, -60.41)], 12.62, 0.35, material=PINK)
    crowns = block(b, [(-128.55, -38.05), (-101.52, -53.2), (-116.74, -79.8), (-123.16, -76.13), (-110.53, -53.99), (-131.0, -42.31)], 16.65, 0.25, material=BROWN)
    west = block(b, [(-131.0, -42.31), (-110.53, -53.99), (-123.16, -76.13), (-143.98, -64.67)], 15.82, 0.75, material=BROWN)
    north = block(b, [(-81.0, -93.0), (-80.88, -109.75), (-94.95, -109.85), (-94.98, -106.27), (-101.27, -106.42), (-101.37, -93.0)], 12.8, 0.25)
    lobby = block(b, [(-75.75, -94.65), (-75.69, -99.1), (-68.21, -103.38), (-75.83, -116.7), (-81.86, -116.64), (-82.0, -113.25), (-88.42, -113.22), (-88.45, -109.2), (-80.5, -109.2), (-80.5, -94.7)], 9.17, 0.25)
    strip = block(b, [(-79.4, -57.7), (-77.56, -56.58), (-72.01, -59.73), (-75.8, -66.89), (-75.75, -94.66), (-79.2, -94.69)], 9.17, 0.25)
    side = block(b, [(-100.9, -92.8), (-100.9, -102.92), (-106.14, -102.96), (-106.2, -91.62), (-106.75, -91.62), (-106.75, -86.6), (-104.0, -86.6), (-104.0, -92.8)], 9.17, 0.25)
    south = block(b, [(-75.8, -66.4), (-72.1, -59.2), (-65.32, -62.77), (-62.49, -58.19), (-55.22, -62.59), (-52.77, -58.39), (-45.02, -62.63), (-45.0, -70.2), (-75.8, -70.2)], 5.66, 0.2)
    east = block(b, [(-45.4, -62.4), (-45.02, -62.63), (-42.8, -58.14), (-34.79, -62.6), (-32.4, -58.29), (-24.6, -62.48), (-29.61, -71.3), (-26.79, -73.22), (-28.1, -75.47), (-29.57, -75.6), (-31.2, -77.6), (-40.3, -72.2), (-45.4, -72.2)], 6.76, 0.2)
    ring = block(b, [(-28.25, -89.15), (-26.83, -90.92), (-33.78, -95.08), (-36.6, -102.35), (-44.36, -98.97), (-45.99, -102.89), (-53.89, -98.4), (-56.45, -102.71), (-59.81, -101.0), (-61.06, -103.88), (-64.93, -103.79), (-67.52, -102.23), (-75.72, -98.08), (-75.74, -94.65), (-75.74, -92.3), (-39.8, -92.3), (-30.6, -87.2), (-28.95, -89.1)], 6.64, 0.2)
    teeth = [block(b, points, top, 0.1) for points, top in (
        ([(-55.47, -99.02), (-56.9, -102.3), (-59.98, -100.86), (-62.56, -100.54), (-62.57, -99.14)], 7.4), ([(-45.0, -99.02), (-46.44, -102.62), (-52.53, -99.02)], 7.4), ([(-35.15, -99.1), (-36.67, -102.05), (-42.88, -98.89)], 7.4))]
    porch = block(b, [(-31.6, -93.2), (-35.0, -105.6), (-39.0, -102.2), (-36.0, -99.0), (-34.0, -94.6)], 5.1, 0.2)
    court = block(b, [(-139.39, -74.72), (-136.35, -79.19), (-116.29, -84.71), (-115.02, -85.33), (-119.64, -93.42), (-142.41, -80.46), (-140.96, -77.63)], 8.6, 0.3, material=PINK)
    corner = block(b, [(-143.98, -64.67), (-136.74, -68.66), (-136.71, -71.62), (-140.73, -77.67), (-148.78, -72.97)], 13.02, 0.3, material=PINK)
    stairs = block(b, [(-128.48, -38.04), (-125.75, -33.31), (-121.73, -35.66), (-118.46, -38.26), (-114.63, -31.09), (-108.84, -34.42), (-112.64, -45.48), (-123.68, -42.07)], 8.8, 0.3, material=PINK)
    dock = block(b, [(-125.44, -33.0), (-122.05, -26.81), (-114.63, -31.09), (-118.45, -38.6), (-122.78, -36.2)], 4.5, 0.9, material=PINK)
    terrace = block(b, [(-108.95, -33.34), (-106.58, -31.8), (-99.38, -18.87), (-85.11, -26.84), (-93.22, -41.8)], 4.45, 0.0, material=PINK)
    doors = block(b, [(-94.89, -44.96), (-92.85, -46.1), (-93.84, -47.84), (-95.154, -50.264), (-97.19, -48.93)], 10.79, 0.0, material=PINK)
    links = [block(b, points, 10.72, 0.0, 5.7, material=STONE) for points in (
        [(-78.8, -82.69), (-75.8, -82.69), (-75.8, -78.2), (-78.8, -78.2)], [(-60.86, -69.73), (-60.86, -68.05), (-55.93, -68.05), (-55.93, -69.73)])]
    entry = block(b, [(-87.6, -52.8), (-86.0, -50.4), (-79.0, -54.3), (-80.6, -57.2), (-84.6, -56.0)], 5.6, 0.2)
    tower = block(b, [(-83.4, -59.6), (-81.0, -54.7), (-77.6, -56.6), (-79.2, -59.6)], 15.05, 0.4)
    pyramid_base = main.top + FLOOR
    plants = [b.block(points, top - FLOOR, pyramid_base - FLOOR, 0.1, PLANT) for points, top in (
        ([(-84.43, -67.54), (-84.17, -82.83), (-91.2, -82.78), (-91.31, -67.59)], 16.5), ([(-88.72, -83.91), (-88.68, -89.7), (-103.36, -89.8), (-103.41, -84.02)], 16.3),
        ([(-85.33, -86.78), (-85.28, -93.0), (-91.55, -93.0), (-91.59, -89.72), (-88.68, -89.7), (-88.7, -86.81)], 14.95), ([(-100.09, -41.43), (-96.09, -43.67), (-99.51, -50.13), (-103.63, -47.69)], 15.2))]

    # The concert hall.
    for wall in hall.walls:
        if wall.facing == "E":
            stage(b, wall)
            continue
        # The ribs start at the roofs in front, which change height once along the south side.
        roofs = ((30.7, south), (None, east)) if wall.facing == "S" else ((None, strip if wall.facing == "W" else ring if wall.facing.startswith("N") else east),)
        for part, (_, front) in zip(wall.cell.cols(*[w for w, _ in roofs]), roofs):
            low, high = part.rows(front.top - wall.bottom, None)
            low.fill()
            ribbed(high)

    # The zigzag ring: long edges are blank block behind a fin, short ones are glass.
    for part in (south, east, ring):
        for wall in part.walls:
            floor = highest(wall) + 0.12
            if part is east and wall.width > 9 and wall.facing == "NE":
                blank, first, rest = wall.cell.cols(3.4, 3.4, None)
                blank.fill()
                rest.fill()
                bay(first, floor)
                if b.level == 0:  # Two weatherproof sockets.
                    for u, v in ((0.7, 0.75), (2.2, 0.35)):
                        wall.box(u - 0.06, u + 0.06, floor + v, floor + v + 0.14, 0, 0.06, RIB, bevel=0.01)
            elif 2.2 < wall.width < 6 and wall.facing in ("NE", "E", "SE", "SW", "W", "N"):
                near, glass, far = wall.cell.cols(0.35, None, 0.35) if wall.width > 3 else wall.cell.cols(0.1, None, 0.1)
                near.fill()
                far.fill()
                x = wall.points[0][0]
                bay(glass, floor, 1.93 if part is south and abs(x + 65.4) < 0.5 else None, door=0 if part is east and abs(x + 26.79) < 0.1 else -1 if part is ring and abs(x + 28.25) < 0.1 else None)
            else:
                wall.cell.fill()
    for tooth in teeth:
        for wall in tooth.walls:
            low, high = wall.cell.rows(ring.top - wall.bottom, None)
            low.fill()
            if wall.facing in ("NE", "E"):
                high.curtain(GLASS, FRAME, cols=1.15, cap=0.07, out=0.07)
            else:
                high.fill()
    for wall in porch.walls:
        if wall.width > 10:
            stone, glass, rest = wall.cell.cols(3.6, 6.2, None)
            stone.fill()
            rest.fill()
            bay(glass, highest(wall) + 0.05, 1.7)
        else:
            wall.cell.fill()

    # Fins. The three at the ends of the hall reach higher than the City model shows.
    for outer, inner, high, low, *more in (
            ((-72.4, -58.1), (-64.7, -62.4), 7.7, 6.5), ((-63.0, -57.5), (-54.7, -62.2), 7.7, 6.4), ((-53.0, -57.6), (-44.8, -62.3), 8.7, 7.4), ((-43.0, -57.6), (-34.4, -62.4), 8.7, 7.4),
            ((-33.1, -57.4), (-23.7, -62.7), 8.6, 7.2), ((-25.7, -73.6), (-31.7, -70.5), 8.6, 7.8), ((-28.2, -75.9), (-33.9, -72.7), 9.7 + UP, 8.6 + UP), ((-28.0, -87.7), (-33.9, -91.0), 7.6 + UP, 6.6 + UP),
            ((-25.9, -90.8), (-33.7, -95.5), 8.4, 7.2), ((-36.9, -102.6), (-45.1, -98.6), 8.7, 7.6), ((-46.5, -103.0), (-54.4, -98.8), 8.8, 7.6), ((-56.5, -103.1), (-60.4, -100.9), 8.8, 8.1),
            ((-67.8, -103.0), (-76.4, -98.2), 9.9, 9.8), ((-82.2, -117.3), (-82.0, -111.0), 10.4, 9.7), ((-88.75, -113.9), (-88.75, -108.8), 10.4, 9.8), ((-95.35, -109.9), (-95.35, -104.8), 14.0, 13.4),
            ((-101.75, -106.4), (-101.75, -101.4), 14.0, 13.4), ((-105.85, -103.4), (-105.85, -96.4), 10.9, 9.8), ((-85.9, -50.0), (-77.6, -54.5), 6.7, 5.5), ((-82.9, -60.2), (-80.0, -55.0), 15.7, 15.7)):
        fin(b, outer, inner, high, low)

    # The tall glass rooms on the north side.
    for wall in north.walls:
        if wall.facing == "N" and wall.width > 10:
            seen, tall, end = wall.cell.cols(7.2, None, 0.2)
            below, above = seen.rows(9.55 - FLOOR - wall.bottom, None)
            below.fill()
            bay(above, above.v0 + 0.02, panes=1.45)
            end.fill()
            bay(tall, highest(wall) + 0.15, panes=1.4)
        elif wall.facing == "N" and wall.width > 5:
            start, tall, end = wall.cell.cols(0.35, None, 0.45)
            start.fill()
            end.fill()
            floor = highest(wall) + 0.15
            glass, last = tall.cols(None, 1.2)
            bay(glass, floor, panes=1.4)
            below, door, over = last.rows(floor - last.v0, 2.35, None)
            below.fill()
            leaf(door)
            reader(wall, last.u1 + 0.2, floor + 1.05)
            over.curtain(GLASS, FRAME, cols=1.4, rows=(0.55, 1.1, 1.7, 3.45, 4.0, 4.55), cap=0.07, out=0.1, plate=True)
        elif wall.facing in ("E", "W") and wall.width > 10:
            below, above = wall.cell.rows(9.55 - FLOOR - wall.bottom, None)
            below.fill()
            edge = 2.6
            parts = above.cols(edge, None, 2.2) if wall.facing == "E" else above.cols(4.2, None, 3.0)
            for part in (parts[0], parts[2]) if wall.facing == "W" else (parts[0],):
                part.fill()
            for part in (parts[1],) if wall.facing == "W" else parts[1:]:
                bay(part, part.v0 + 0.02, panes=1.45)
        else:
            wall.cell.fill()
    for part in (lobby, side, strip):
        for wall in part.walls:
            floor = highest(wall) + 0.15
            if wall.width > 14 and wall.facing == "NE":  # The long slanting front.
                cells = wall.cell.cols(1.1, 3.6, 1.3, 3.6, 1.3, 3.6, None)
                for cell in cells[::2]:
                    cell.fill()
                for cell in cells[1::2]:
                    bay(cell, floor)
            elif part is not strip and wall.facing == "N" and wall.width > 4:
                start, glass, end = wall.cell.cols(0.3, None, 0.75 if part is side else 0.3)
                start.fill()
                end.fill()
                bay(glass, floor, panes=1.35)
            elif part is side and wall.facing == "W" and wall.width > 8:
                start, glass, rest = wall.cell.cols(1.5, 3.4, None)
                start.fill()
                rest.fill()
                bay(glass, floor)
            elif part is strip and wall.facing in ("S", "SE") and wall.width > 5:
                start, glass, end = wall.cell.cols(0.5, None, 0.5)
                start.fill()
                end.fill()
                bay(glass, floor, 0.93)
            else:
                wall.cell.fill()

    # The older rooms on the west and south.
    for wall in main.walls:
        x, z = wall.points[0]
        if wall.facing == "SE" and wall.width > 14 and x < -95 and z < -45:  # The south doors, between two block walls.
            start, glass, end = wall.cell.cols(3.2, 6.4, None)
            floor = highest(wall) + 0.1
            low, band, high = glass.rows(6.6 - FLOOR - glass.v0, 1.0, None)
            bay(low, floor, 2.55)
            band.raised(0.9, STONE).fill()
            if b.level == 0:
                wall.downlights(glass.u0 + 0.6, glass.u1 - 0.6, 0.3, 0.6, band.v0 - 0.002, 1.7, 0.18)
            reader(wall, glass.u1 + 0.25, floor + 1.05)
            for part in (start, end):
                part.fill()
            bay(high, high.v0 + 0.02, panes=1.3)
        elif wall.facing == "N" and 9 < wall.width < 12:  # The north doors.
            start, glass, end = wall.cell.cols(1.6, 6.2, None)
            for part in (start, end):
                part.panels(PINK, 2.4, 2.9, gap=0.015, depth=0.025)
            low, high = glass.rows(8.4 - FLOOR - glass.v0, None)
            bay(low, highest(wall) + 0.05, 1.73)
            reader(wall, glass.u1 + 0.25, highest(wall) + 1.1)
            high.panels(PINK, 2.4, 2.9, gap=0.015, depth=0.025)
        elif x > -90 and z < -50 and wall.facing != "N":
            wall.cell.fill()
        elif wall.facing in ("NW", "NE") and x < -110:
            old(wall, 8.6)
        elif wall.facing == "SE" and z > -40:
            old(wall, 4.6)
        elif wall.facing in ("N", "W") and x > -108:
            old(wall, 9.17)
        else:
            old(wall)
    for wall in crowns.walls:
        if wall.facing in ("NE", "SE") or wall.width < 10:
            crown(b, wall, 12.62)
        else:
            wall.cell.fill(BROWN)
    for wall in west.walls:
        if wall.facing == "NW":
            crown(b, wall, 12.62)
        else:
            wall.cell.fill(BROWN)
    for part in (court, corner, stairs):
        for wall in part.walls:
            if part is stairs and wall.facing == "SE" and abs(wall.points[0][0] + 114.9) < 0.5:
                start, glass, end = wall.cell.cols(0.6, None, 0.9)
                floor = highest(wall) + 0.05
                low, high = glass.rows(4.9 - FLOOR - glass.v0, None)
                bay(low, floor, 0.43)
                reader(wall, glass.u1 + 0.25, wall.ground(glass.u1) + 1.1)
                high.panels(PINK, 2.4, 2.9, gap=0.015, depth=0.025)
                start.fill(PINK)
                end.fill(PINK)
            else:
                old(wall)
    for part in (dock, terrace):
        for wall in part.walls:
            wall.cell.panels(PINK, 3.0, 2.9, gap=0.015, depth=0.025)
    for wall in terrace.walls:
        if wall.width > 14 and wall.facing != "NW" or wall.facing == "SW" and wall.width > 5:
            wall.railing([(0.15, wall.top, -0.15), (wall.width - 0.15, wall.top, -0.15)], BROWN, height=1.07, posts=1.6, rails=(0.3, 0.55, 0.8))
    for wall in doors.walls:
        old(wall)
    for part in (*links, entry):
        for wall in part.walls:
            wall.cell.fill()
    # Small roofs that slope down from the old rooms' roof, over the stairs behind it.
    a, c, d, e, f, g = (-142.41, 10.86, -80.46), (-141.3, 10.88, -78.65), (-139.96, 12.5, -76.51), (-137.93, 12.5, -77.7), (-137.39, 10.86, -80.88), (-138.39, 10.86, -82.68)
    m = (-139.18, 10.88, -79.82)
    shoulder(b, [(a, g, f, c), (c, m, e, d)], [(a, g), (g, f), (a, c), (c, d), (m, e)], court.top + FLOOR)
    a, c, d, e, f, g = (-124.27, 12.34, -40.42), (-123.09, 10.86, -38.3), (-119.39, 10.86, -40.34), (-120.41, 12.34, -42.62), (-121.96, 10.86, -36.25), (-118.45, 10.86, -38.24)
    shoulder(b, [(a, c, d, e), (c, f, g, d)], [(a, c), (c, f), (f, g), (g, d), (d, e)], stairs.top + FLOOR)
    a, c, d, e, f, g = (-106.75, 12.6, -87.05), (-104.39, 12.6, -87.03), (-104.37, 10.8, -89.61), (-106.73, 10.8, -89.59), (-104.36, 10.8, -91.55), (-106.71, 10.8, -91.57)
    shoulder(b, [(a, c, d, e), (e, d, f, g)], [(a, e), (e, g), (g, f)], side.top + FLOOR)
    a, c, d, e = (-97.19, 12.53, -48.93), (-95.84, 10.8, -46.68), (-93.84, 10.8, -47.84), (-95.13, 12.61, -50.22)
    shoulder(b, [(a, c, d, e)], [(d, e)], 10.79)
    a, c, d, e = (-76.43, 9.54, -96.77), (-76.42, 9.53, -98.59), (-80.96, 12.2, -98.62), (-80.97, 12.21, -96.81)
    shoulder(b, [(a, c, d, e)], [(a, e), (a, c), (c, d)], lobby.top + FLOOR, STONE)
    for wall in tower.walls:
        below, glass, head = wall.cell.rows(12.9 - FLOOR - wall.bottom, None, 0.3)
        below.fill()
        head.fill(FRAME)
        glass.curtain(GLASS, FRAME, cols=1.2, rows=(), out=0.05)

    for plant in plants:
        for wall in plant.walls:
            curb, blades, head = wall.cell.rows(0.3, None, 0.25)
            curb.fill(RIB)
            head.fill(RIB)
            if wall.width > 9:
                for cell in blades.bays(3.6):
                    post, grille = cell.cols(0.12, None)
                    post.fill(PLANT)
                    grille.recess(0.1, PLANT).louvres(PLANT, pitch=0.2, depth=0.1)
            else:
                blades.panels(PLANT, 1.5, 4.0, gap=0.02, depth=0.03)
        plant.roof(PLANT)
    roof_light(b, 12.6)

    for part in (hall, main, crowns, west, north, lobby, strip, side, south, east, ring, *teeth, porch, court, corner, stairs, dock, doors, *links, entry, tower):
        part.roof(GRAVEL, coping=BROWN if part in (hall, crowns, west, main, court, corner, stairs, doors) else FRAME)
    terrace.roof("concrete#a89a8e")
    hall.clutter(seed=3, count=5, keep=4.0)
    main.clutter(seed=5, count=12, keep=2.0)
    west.clutter(seed=7, count=6, keep=2.5)
    for x, z, w, l, h in ((-70.0, -82.0, 1.6, 2.2, 0.9), (-52.0, -86.0, 1.2, 1.2, 0.7), (-46.0, -78.0, 1.2, 1.2, 0.7)):
        b.unit(x, z, w, l, h, y=hall.top)

    # Small bronze lights on the fins beside the glass.
    for x, z, facing, y in ((-27.03, -73.27, 330, 5.4), (-29.11, -75.75, 330, 5.4), (-28.64, -87.7, 210, 5.4), (-26.49, -90.79, 210, 5.4), (-95.03, -108.8, 90, 8.0), (-101.43, -105.2, 90, 8.0), (-62.48, -57.43, 150, 4.4), (-52.48, -57.54, 150, 4.6), (-42.48, -57.53, 150, 4.6), (-71.88, -58.03, 150, 4.4)):
        lamp = b.place(x, z, facing, y=y - FLOOR)
        lamp.box(-0.13, 0.13, 0, 0.16, 0, 0.32, BROWN)
        lamp.light(0, -0.005, 0.16, 0.2, 0.2)

    # Low block walls that hold the grass mound in front of the stage end.
    for a, c in (((-24.9, -76.6), (-21.3, -70.4)), ((-24.6, -87.0), (-21.2, -92.6))):
        fin(b, a, c, 3.55, 3.55, 0.45)

    # Rooms behind the glass start at the floor of their side and are a little taller than the 3.9 m the material draws.
    def room(p):
        base, tall = (4.85, 3.95) if p[2] < -80 else (2.45, 4.35) if p[0] > -45.9 else (1.7, 4.0)
        return (p[1] - base) * 3.9 / tall

    # Split-face blocks are 40 by 20 cm, a little under half the size the stone material draws.
    faces = b.mesh.faces
    for i, f in enumerate(faces):
        if f[0] == STONE:
            faces[i] = (f[0], f[1], [(u * 2.25, v * 2.25) for u, v in f[2]], *f[3:])
        elif f[0].startswith("glass"):
            faces[i] = (f[0], f[1], [(u, room(p)) for (u, _), p in zip(f[2], f[1])], *f[3:])
