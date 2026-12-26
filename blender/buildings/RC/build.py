"""Rozsa Centre: white block walls on a grey block foot, a big silver standing-seam roof over the concert hall with a
lower lean-to at each end, a smaller pitched foyer and two pavilions with pointed caps. Heights here are world heights."""
import math

WHITE, FOOT, METAL, SEAM = "concrete#dfdfda", "concrete#a39c90", "metal#b9bfc4", "metal#d5dade"
GLASS, FRAME, ROOF, CAP = "glass#3d474c", "metal#4a5055", "gravel#aba08f", "metal#c9ccca"
BASE = 2.1  # Top of the grey block foot.


def cut(cell, *heights):
    """Rows between world heights, bottom to top; rows outside the cell come back empty."""
    marks = [min(max(h, cell.v0), cell.v1) for h in heights]
    return cell.rows(*[b - a for a, b in zip([cell.v0, *marks], marks)], None)


def blocks(cell):
    """White block wall over the grey foot, with a joint now and then."""
    foot, white = cut(cell, BASE)
    foot.fill(FOOT)
    white.panels(WHITE, 5.2, 1.35, gap=0.014)


def punched(wall, *windows, sill=3.5, h=1.3):
    """A block wall with a row of `windows` as (middle, width, columns)."""
    foot, low, row, high = cut(wall.cell, BASE, sill, sill + h)
    foot.fill(FOOT)
    for part in (low, high):
        part.panels(WHITE, 5.2, 1.35, gap=0.014)
    sizes, done = [], 0.0
    for u, w, _ in windows:
        sizes += [u - w / 2 - done, w]
        done = u + w / 2
    for i, part in enumerate(row.cols(*sizes, None)):
        if i % 2:
            part.recess(0.22, WHITE).window(GLASS, FRAME, cols=windows[i // 2][2], rows=2, bar=0.05, inset=0.03)
        else:
            part.panels(WHITE, 5.2, 1.35, gap=0.014)


def arched(wall, u, v, w):
    """White corners that turn the square head of a window (middle `u`, top `v`, width `w`) into a round one."""
    if wall.b.level:
        return
    r = w / 2
    arc = [(u + r * math.cos(math.pi * i / 8), v - r * 0.75 + r * 0.75 * math.sin(math.pi * i / 8)) for i in range(9)]
    for i in range(8):
        corner = (u + r, v) if i < 4 else (u - r, v)
        wall.plate([(*corner, -0.03), (*arc[i + 1], -0.03), (*arc[i], -0.03)], WHITE)


def seams(b, a, c, d, e, step=0.55):
    """Standing seams on the slope a-c (eaves) to e-d (top), running up the slope."""
    if b.level:
        return
    n = round(math.dist(a, c) / step)
    mix = lambda p, q, t: [p[k] + (q[k] - p[k]) * t for k in range(3)]
    along = [(c[k] - a[k]) / math.dist(a, c) * 0.03 for k in range(3)]
    for i in range(n + 1):
        t = i / n
        low, high = mix(a, c, t), mix(e, d, t)
        if math.dist(low, high) < 0.3:
            continue
        shift = lambda p, s, up: (p[0] + along[0] * s, p[1] + along[1] * s + up, p[2] + along[2] * s)
        for s in (-1, 1):
            points = [shift(low, s, 0.0), shift(low, 0, 0.07), shift(high, 0, 0.07), shift(high, s, 0.0)]
            b.mesh.face(SEAM, points if s < 0 else points[::-1], ((0, 0), (0.05, 0), (0.05, 5), (0, 5)), 0.3, 0.1, 0.5)


def slope(b, a, c, d, e):
    """One metal roof slope: a, c at the eaves and d, e at the top, anticlockwise from outside."""
    run = math.dist(a, e)
    b.mesh.face(METAL, [a, c, d, e] if d != e else [a, c, d], ((0, 0), (math.dist(a, c), 0), (math.dist(a, c), run), (0, run))[: 4 if d != e else 3], 0, 0.2, 0.5, None, True)
    seams(b, a, c, d, e)


def gable(b, points, material=WHITE):
    """An upright triangle or trapezium of wall, anticlockwise from outside."""
    (ax, _, az), (cx, _, cz) = points[0], points[1]
    k = math.dist((ax, az), (cx, cz))
    b.mesh.face(material, points, [(((x - ax) * (cx - ax) + (z - az) * (cz - az)) / k, y) for x, y, z in points], 0, 0.2, 0.5, None, True)


def cap_roof(b, corners, y, top):
    """A pointed cap on four corners, clockwise in plan seen from above."""
    x, z = sum(p[0] for p in corners) / 4, sum(p[1] for p in corners) / 4
    for i in range(4):
        (cx, cz), (ax, az) = corners[i], corners[(i + 1) % 4]
        slope(b, (ax, y, az), (cx, y, cz), (x, top, z), (x, top, z))


def build(b):
    b.ground, b.material = 0.0, WHITE
    main = b.block([(-164.6, 147.4), (-160.4, 148.9), (-156.1, 146.5), (-153.8, 150.7), (-151.1, 149.1), (-142.0, 165.2), (-141.8, 165.6), (-144.8, 167.3), (-143.7, 169.6),
                    (-145.1, 169.6), (-145.4, 182.4), (-141.8, 182.4), (-141.9, 183.1), (-137.8, 190.3), (-141.6, 192.4), (-138.7, 197.4), (-158.7, 208.7), (-159.1, 207.9),
                    (-171.9, 215.1), (-183.1, 195.1), (-174.3, 190.1), (-188.4, 164.9), (-189.4, 163.0), (-187.5, 161.9), (-189.2, 159.1), (-187.2, 158.0), (-184.7, 162.4), (-164.8, 151.1), (-167.2, 146.8), (-165.4, 145.8)],
                   5.75, parapet=0.4)
    foyer = b.block([(-190.6, 151.9), (-170.5, 140.7), (-164.8, 151.1), (-184.7, 162.4)], 7.3, parapet=0)
    round_one = b.block([(-160.4, 148.9), (-156.1, 146.5), (-154.9, 142.4), (-157.1, 138.5), (-161.4, 137.3), (-165.4, 139.5), (-166.6, 143.9), (-165.4, 145.8), (-164.6, 147.4)], 6.8, parapet=0.4)
    square = b.block([(-190.8, 156.0), (-192.8, 157.2), (-193.8, 155.4), (-199.5, 158.6), (-198.5, 160.4), (-200.3, 161.4), (-196.9, 167.4), (-195.0, 166.4), (-194.0, 168.1),
                      (-188.4, 164.9), (-189.4, 163.0), (-187.5, 161.9)], 6.9, parapet=0.4)
    porch = b.block([(-132.0, 169.8), (-133.8, 161.7), (-136.9, 162.3), (-142.0, 165.2), (-141.8, 165.6), (-144.8, 167.3), (-143.7, 169.6)], 4.2, parapet=0.3)
    hall = b.block([(-180.4, 170.0), (-160.0, 158.4), (-144.7, 185.5), (-165.7, 197.6)], 10.5, foot=5.7, parapet=0)
    ends = [b.block([(-182.7, 166.0), (-163.0, 155.0), (-160.7, 158.8), (-180.4, 170.0)], 7.6, foot=5.7, parapet=0),
            b.block([(-142.9, 190.0), (-163.2, 200.7), (-165.0, 197.2), (-145.0, 185.7)], 7.6, foot=5.7, parapet=0)]

    for wall in main.walls:
        if wall.facing in ("SW", "W") and 20 < wall.width < 25:
            punched(wall, (3.6, 2.6, 3), (18.0, 2.6, 3))
            wall.wall_light(10.8, 4.37, w=0.24, h=0.24, out=0.16, material=FRAME)
        elif wall.facing in ("NW", "N") and 9 < wall.width < 11.5 and wall.points[0][1] > 180:
            punched(wall, (6.0, 1.1, 2), sill=3.4)
        elif wall.facing in ("SE", "S") and wall.width > 12:
            punched(wall, (4.0, 2.6, 3), (wall.width - 4.0, 2.6, 3))
        elif wall.facing in ("NE", "E") and 4 < wall.width < 5.5 and wall.points[0][1] < 152:  # The way in beside the eight-sided pavilion.
            foot, door, high = cut(wall.cell, 1.2, 3.9)
            foot.fill(FOOT)
            a, way, c = door.cols(None, 3.0, None)
            blocks(a)
            blocks(c)
            way.recess(0.4, WHITE).doors(FRAME, GLASS)
            high.fill()
            wall.wall_light(0.45, 3.47, w=0.24, h=0.24, out=0.16, material=FRAME)
        else:
            blocks(wall.cell)
    for wall in foyer.walls:
        if wall.facing in ("NW", "N"):  # Long dark glazing between white piers, under a deep dark eaves strip.
            low, eaves = cut(wall.cell, 6.0)
            for i, part in enumerate(low.cols(1.6, 2.6, 1.7, 9.4, 1.7, 3.4, None)):
                if i % 2 == 0:
                    blocks(part)
                else:
                    foot, glass, high = cut(part, 1.5, 4.7)
                    foot.fill(FOOT)
                    glass.recess(0.3, WHITE).window(GLASS, FRAME, cols=max(2, round(part.w / 1.2)), rows=3, bar=0.06)
                    high.fill()
            eaves.recess(0.7, FRAME).fill(FRAME)
            for u in (5.05, 16.15):  # On the piers beside the long window.
                wall.wall_light(u, 4.27, w=0.24, h=0.24, out=0.16, material=FRAME)
        else:
            blocks(wall.cell)
    for block in (round_one, square):
        for wall in block.walls:
            if wall.width > 3.9 and b.share(wall.cell) > 0.9:  # One tall window a side.
                a, middle, c = wall.cell.cols(None, 1.15, None)
                blocks(a)
                blocks(c)
                low, hole, high = cut(middle, 1.75, 4.7)
                blocks(low)
                hole.recess(0.25, WHITE).window(GLASS, FRAME, cols=2, rows=5, bar=0.05)
                high.panels(WHITE, 5.2, 1.35, gap=0.014)
                arched(wall, wall.width / 2, 4.7, 1.15)
                wall.wall_light(wall.width / 2, 5.12, w=0.24, h=0.24, out=0.16, material=FRAME)
            else:
                blocks(wall.cell)
    for wall in porch.walls:
        if wall.facing in ("NE", "E") and wall.width > 7:
            foot, way, high = cut(wall.cell, 0.85, 3.4)
            foot.fill(FOOT)
            a, door, c = way.cols(0.35, 3.0, None)
            a.fill()
            door.recess(0.4, WHITE).doors(FRAME, GLASS)
            blocks(c)
            high.fill()
        else:
            blocks(wall.cell)
    for block in (hall, *ends):
        for wall in block.walls:
            wall.cell.panels(WHITE, 5.2, 1.6, gap=0.014)

    main.roof(ROOF, coping=CAP)
    main.clutter(seed=2, count=12, keep=2.5)
    for block in (round_one, square, porch):
        block.roof(ROOF, coping=CAP)
    for block in (foyer, hall, *ends):
        block.roofed = True

    # The hall: two slopes to the ridge, white gables above the lean-to at each end.
    nw, ne, se, sw = (-180.75, 10.45, 169.8), (-159.65, 10.45, 158.2), (-144.35, 10.45, 185.7), (-166.05, 10.45, 197.8)
    top_n, top_s = (-170.4, 17.55, 164.4), (-155.1, 17.55, 191.9)
    slope(b, se, ne, top_n, top_s)
    slope(b, nw, sw, top_s, top_n)
    gable(b, [(-160.0, 10.5, 158.4), (-180.4, 10.5, 170.0), (-170.35, 17.5, 164.3)])
    gable(b, [(-165.7, 10.5, 197.6), (-144.7, 10.5, 185.5), (-155.15, 17.5, 191.75)])
    # The lean-tos.
    slope(b, (-162.7, 7.6, 154.6), (-183.0, 7.6, 165.8), (-180.4, 10.15, 170.0), (-160.4, 10.15, 158.7))
    slope(b, (-163.4, 7.6, 201.0), (-142.6, 7.6, 190.1), (-145.0, 10.3, 185.7), (-165.0, 10.3, 197.3))
    for a, c, up in (((-160.7, 158.8), (-163.0, 155.0), 0), ((-182.7, 166.0), (-180.4, 170.0), 1), ((-142.9, 190.0), (-145.0, 185.7), 1), ((-165.0, 197.2), (-163.2, 200.7), 0)):
        gable(b, [(a[0], 7.6, a[1]), (c[0], 7.6, c[1]), ((a, c)[up][0], 10.2, (a, c)[up][1])])
    # The foyer.
    slope(b, (-170.2, 7.25, 140.3), (-191.0, 7.25, 151.7), (-187.7, 10.9, 157.2), (-167.5, 10.9, 146.0))
    slope(b, (-184.6, 7.3, 162.8), (-164.6, 7.3, 151.4), (-167.5, 10.9, 146.0), (-187.7, 10.9, 157.2))
    gable(b, [(-190.6, 7.3, 151.9), (-184.7, 7.3, 162.4), (-187.65, 10.85, 157.15)])
    gable(b, [(-164.8, 7.3, 151.1), (-170.5, 7.3, 140.7), (-167.65, 10.85, 145.9)])
    # White eaves boards under the metal.
    if b.level < 2:
        for a, c in ((nw, sw), (se, ne)):
            b.tube([(a[0], a[1] - 0.02, a[2]), (c[0], c[1] - 0.02, c[2])], 0.13, SEAM, 6)
        for a, c in (((-162.7, 7.55, 154.6), (-183.0, 7.55, 165.8)), ((-163.4, 7.55, 201.0), (-142.6, 7.55, 190.1)), ((-170.2, 7.2, 140.3), (-191.0, 7.2, 151.7)),
                     ((-184.6, 7.25, 162.8), (-164.6, 7.25, 151.4))):
            b.tube([a, c], 0.12, SEAM, 6)
        for a, c in ((top_n, top_s), ((-187.7, 10.9, 157.2), (-167.5, 10.9, 146.0))):
            b.tube([a, c], 0.1, SEAM, 6)
    cap_roof(b, [(-164.3, 142.1), (-159.9, 139.8), (-157.6, 143.9), (-161.7, 146.2)], 7.1, 11.3)
    cap_roof(b, [(-198.5, 160.2), (-192.7, 157.4), (-189.4, 162.9), (-195.1, 166.2)], 7.1, 10.6)
    if b.level < 2:  # The yellow gas pipe beside the foyer, and lamps at the doors.
        b.tube([(-185.3, 5.7, 161.9), (-185.3, 8.6, 161.9)], 0.06, "metal#d9b23a", 6)
    b.rest()
