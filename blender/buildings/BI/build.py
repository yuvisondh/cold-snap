"""Biological Sciences: concrete bands and dark window strips on six storeys, tall piers and four blank corner towers, ducts on the roof."""
import math

CONC, PIER, ROOF, PAVE, PINK = "concrete#c2b09d", "concrete#cdbba9", "gravel#c0b59f", "gravel#c6b797", "gravel#bda794"
GLASS, FRAME, OLIVE, SILVER, BLUE = "glass#33393b", "metal#4f4b42", "metal#5d584a", "metal#bfc4c9", "metal#2f7dad"
WHITE, DARK, BRICK = "metal#e4e2dc", "metal#3a3833", "brick#8d5a45"
TOP, TOWER, PLANT = 24.6, 27.5, 28.9
BAND, STRIP, FLOOR = 2.3, 1.7, 4.2

# The long sides, anticlockwise. On the north-east and south-west the middle stands 3.4 m in front of the ends.
MAIN = [(232.5, -177.5), (238.1, -180.5), (239.3, -178.4), (289.6, -206.7), (288.1, -209.4), (293.1, -212.1), (289.2, -219.4), (292.15, -221.07),
        (272.35, -256.0), (269.1, -254.2), (265.3, -261.3), (259.9, -258.4), (258.7, -260.7), (208.5, -232.3), (209.9, -229.6), (204.6, -226.7),
        (208.5, -219.5), (205.54, -217.84), (225.2, -182.7), (228.6, -184.6)]
TOWERS = [[(233.7, -173.5), (240.4, -177.0), (238.2, -181.2), (231.4, -177.6), (232.0, -175.0)],
          [(259.8, -257.6), (266.6, -261.5), (266.0, -263.9), (264.3, -265.6), (258.0, -262.0), (258.2, -260.4)],
          [(210.5, -229.4), (208.1, -233.4), (201.6, -229.7), (202.1, -227.4), (203.9, -225.6)],
          [(287.6, -209.6), (289.9, -205.5), (296.5, -209.2), (296.0, -211.5), (294.2, -213.2)]]
# Both ends of every pier along its side.
PIERS = [((245.0, -181.6), (246.7, -182.6)), ((254.8, -187.1), (256.2, -187.9)), ((264.5, -192.6), (265.9, -193.4)), ((273.8, -197.8), (275.2, -198.6)), ((283.6, -203.3), (285.1, -204.2)),
         ((292.2, -221.0), (291.4, -222.4)), ((287.0, -230.4), (286.0, -232.1)), ((285.0, -233.8), (284.1, -235.4)), ((280.4, -241.8), (279.5, -243.4)), ((278.6, -245.0), (277.6, -246.7)), ((273.2, -254.5), (272.3, -256.1)),
         ((254.3, -258.2), (252.7, -257.3)), ((244.7, -252.8), (243.3, -252.0)), ((235.1, -247.3), (233.6, -246.5)), ((225.6, -242.0), (224.0, -241.1)), ((215.9, -236.5), (214.3, -235.6)),
         ((205.5, -217.9), (206.4, -216.3)), ((210.9, -208.3), (211.8, -206.7)), ((212.7, -205.1), (213.6, -203.5)), ((217.2, -197.0), (218.1, -195.4)), ((219.1, -193.6), (220.0, -192.0)), ((224.4, -184.2), (225.25, -182.65))]


def strips(b, wall):
    """Bands of concrete with one dark strip of windows on every storey; the piers stand in front."""
    a, c, *_ = max(b.visible(wall.cell), key=lambda r: (r[1] - r[0]) * (r[3] - r[2]))
    left, field, right = wall.cell.cols(a + 0.4, None, wall.width - c + 0.4)
    left.fill()
    right.fill()
    ground = max(wall.ground(wall.width * t, 0.4) for t in (0.1, 0.5, 0.9))
    rows = 6 if ground < 0.2 else 5
    entrance = wall.facing == "SE" or (wall.facing == "NE" and wall.points[0][0] < 270)
    sizes = [TOP - BAND - FLOOR * (rows - 1) - STRIP - wall.bottom]
    for _ in range(rows - 1):
        sizes += [STRIP, FLOOR - STRIP]
    parts = field.rows(*sizes, STRIP, None)
    base = parts[0]
    base.fill(step=6)
    for k, part in enumerate(parts[1:]):
        if k % 2:
            part.fill(step=6)
        elif b.level < 2:
            part.recess(0.6).window(GLASS, FRAME, cols=max(2, round(part.w / 1.45)), bar=0.06, inset=0)
        else:
            part.window(GLASS, FRAME, bar=0, inset=0.1)
    if entrance and b.level < 2:
        # A glazed way in under a thin canopy; the doors themselves come from the open map.
        (x, z), (x1, z1) = wall.points[0], wall.points[-1]
        door = (243.2, -180.6) if wall.facing == "SE" else (267.9, -256.5)
        u = ((door[0] - x) * (x1 - x) + (door[1] - z) * (z1 - z)) / wall.width
        v = wall.ground(u, 0.6) + 0.04
        wall.box(u - 1.75, u + 1.75, v + 2.75, v + 2.95, 0.0, 1.5, DARK)
        for s in (-1, 1):
            wall.box(u + s * 1.55 - 0.12, u + s * 1.55 + 0.12, v, v + 2.75, 0.0, 0.2, FRAME)
        wall.sheet(u - 1.43, u + 1.43, v, v + 2.75, 0.03, GLASS, body=False)
        for x in (u - 0.8, u + 0.8):
            wall.light(x, v + 2.745, 0.12, 0.5, 0.75)


def pier(b, p, q):
    """A smooth pier 1 m in front of the bands with a hollow head 1 m above the roof."""
    n = math.dist(p, q)
    dx, dz = (q[0] - p[0]) / n, (q[1] - p[1]) / n
    ox, oz = -dz, dx  # outwards, for a side that runs anticlockwise
    at = lambda s, d: (p[0] + dx * s + ox * d, p[1] + dz * s + oz * d)
    b.slab([at(-0.06, -0.62), at(n + 0.06, -0.62), at(n + 0.06, 0.9), at(-0.06, 0.9)], -3.4, TOP + 1.0, PIER)
    if b.level == 0:
        b.flat([at(0.2, -0.4), at(n - 0.2, -0.4), at(n - 0.2, 0.65), at(0.2, 0.65)], TOP + 1.015, DARK)
    if b.level < 2:
        b.slab([at(-0.06, -1.5), at(n + 0.06, -1.5), at(n + 0.06, -0.62), at(-0.06, -0.62)], TOP - 0.2, TOP + 1.0, PIER)


def duct(b, points, radius=0.45, blue=()):
    """A silver duct over (x, z, height above the roof) points, with blue steel supports at some of them."""
    if b.level == 2:
        return
    g = b.ground + TOP
    path = [(x, g + h, z) for x, z, h in points]
    b.tube(path, radius, SILVER, 10 if b.level == 0 else 5)
    if b.level:
        return
    for a, c in zip(path, path[1:]):
        n = math.dist(a, c)
        for i in range(1, int(n / 1.6)):
            k = i * 1.6 / n
            m = [a[j] + (c[j] - a[j]) * k for j in range(3)]
            e = [m[j] + (c[j] - a[j]) / n * 0.08 for j in range(3)]
            b.tube([tuple(m), tuple(e)], radius + 0.03, "metal#a6acb2", 10)
    for x, z, wide in blue:
        for sx in (-1, 1):
            b.tube([(x + sx * wide, g, z - 0.8), (x + sx * wide * 0.55, g + 1.5, z)], 0.07, BLUE, 4)
            b.tube([(x + sx * wide, g, z + 0.8), (x + sx * wide * 0.55, g + 1.5, z)], 0.07, BLUE, 4)
        b.slab([(x - wide, z + 0.45), (x + wide, z + 0.45), (x + wide, z - 0.45), (x - wide, z - 0.45)], TOP + 1.42, TOP + 1.54, BLUE)


def build(b):
    b.material = CONC
    main = b.block(MAIN, TOP, parapet=0.9)
    towers = [b.block(t, TOWER, parapet=0.2, material=PIER) for t in TOWERS]
    plant = b.block([(239.1, -196.0), (266.3, -211.6), (251.0, -238.3), (223.8, -222.6)], PLANT, foot=TOP, parapet=0.15, material=OLIVE)

    for wall in main.walls:
        if wall.width > 4.5 and b.share(wall.cell) > 0.5:
            strips(b, wall)
        else:
            wall.cell.fill()
    for p, q in PIERS:
        pier(b, p, q)
    main.roof(ROOF, coping=PIER)

    # Paving along the edges: yellowish in the north and east, pink in the south and west.
    if b.level < 2:
        for quad, m in (([(240.9, -180.0), (288.0, -206.5), (285.0, -211.8), (237.9, -185.3)], PINK), ([(206.7, -217.6), (225.4, -184.4), (231.0, -187.4), (212.2, -220.8)], PINK),
                        ([(257.6, -259.3), (210.2, -232.4), (213.2, -227.2), (260.4, -253.9)], PAVE)):
            quad = quad if sum(p[0] * q[1] - q[0] * p[1] for p, q in zip(quad, quad[1:] + quad[:1])) < 0 else quad[::-1]
            b.flat(quad, TOP + 0.025, m)

    for t, block in zip(TOWERS, towers):
        for wall in block.walls:
            wall.cell.fill(PIER, step=8)
            if b.level == 0 and wall.width > 4:
                for v in (4.2, 8.4, 12.6, 16.8, 21.0, 25.0):
                    for a, c, v0, v1 in b.visible(wall.cell):
                        if v0 < v < v1:
                            wall.sheet(a, c, v, v + 0.03, 0.006, "concrete#9c8b7a", body=False)
        block.roof("gravel#8f8a80", coping=PIER)
        x, z = sum(p[0] for p in t) / len(t), sum(p[1] for p in t) / len(t)
        a, c = max(zip(t, t[1:] + t[:1]), key=lambda e: math.dist(*e))
        dx, dz = (c[0] - a[0]) / math.dist(a, c), (c[1] - a[1]) / math.dist(a, c)
        for s in (-1.35, 1.35):
            b.stack(x + dx * s, z + dz * s, 0.35, 1.0, WHITE, cone=False)
            b.stack(x + dx * s, z + dz * s, 0.55, 0.7, WHITE, cone=False)

    # Plant box with upright ribs, vents and a taller box on its north-east side.
    for wall in plant.walls:
        wall.cell.panels(OLIVE, 0.6, wall.top - wall.bottom, gap=0.03) if b.level == 0 else wall.cell.fill(OLIVE)
        if wall.facing == "NE" and b.level < 2:
            m = wall.width / 2
            corner = lambda u, d: (266.3 - 0.4966 * u + 0.868 * d, -211.6 - 0.868 * u - 0.4966 * d)
            b.slab([corner(m - 1.5, -0.4), corner(m + 1.5, -0.4), corner(m + 1.5, 2.6), corner(m - 1.5, 2.6)], TOP, PLANT + 1.3, OLIVE)
            for u in (m - 7.5, m + 3.2, m + 5.0):
                wall.box(u - 0.5, u + 0.5, PLANT - 2.2, PLANT - 1.2, 0.0, 0.25, SILVER)
    plant.roof(ROOF, coping=DARK)
    b.unit(243.5, -204.0, 3.0, 3.0, 2.2, 30)
    b.unit(233.0, -221.0, 3.0, 3.0, 2.0, 30)
    b.unit(248.0, -217.0, 1.2, 1.6, 0.8, 30)
    b.unit(255.0, -222.0, 1.2, 1.2, 0.7, 30)

    # Ducts on the north-east side run along the plant box and out to the piers; blue frames carry them.
    along = lambda s, d, h: (251.0 + 0.4966 * s + 0.868 * d, -238.3 + 0.868 * s - 0.4966 * d, h)
    duct(b, [along(-4, 5.0, 0.8), along(1, 4.2, 1.6), along(14, 4.2, 1.6)], 0.5)
    duct(b, [along(18, 4.4, 1.7), along(30, 4.4, 1.7), along(35, 5.6, 0.8)], 0.5)
    duct(b, [along(4.5, 4.2, 1.6), along(5.5, 12, 1.6), along(4.6, 17, 1.4), along(6.9, 24, 0.9), along(6.9, 26.4, 0.5)], 0.45, [along(5.2, 9.0, 0)[:2] + (1.4,)])
    duct(b, [along(11.5, 4.2, 1.6), along(12.0, 13.0, 1.6), along(10.7, 24.5, 0.9), along(10.7, 26.4, 0.5)], 0.45, [along(11.9, 11.0, 0)[:2] + (1.4,)])
    duct(b, [along(20.5, 4.4, 1.7), along(21.0, 13.0, 1.6), along(23.8, 18.5, 1.3)], 0.45, [along(20.9, 10.5, 0)[:2] + (1.4,)])
    duct(b, [along(26.5, 4.4, 1.7), along(26.0, 13.0, 1.6), along(23.8, 18.5, 1.3), along(23.8, 26.4, 0.5)], 0.45, [along(26.1, 10.5, 0)[:2] + (1.4,)])
    # On the south-west side two short ducts go to the paired piers, one long duct follows the plant box.
    back = lambda s, d, h: (239.1 - 0.4966 * s - 0.868 * d, -196.0 - 0.868 * s + 0.4966 * d, h)
    duct(b, [back(-1.5, 1.4, 1.2), back(32, 1.4, 1.2)], 0.35)
    duct(b, [back(5.5, 1.6, 1.5), back(7.0, 8, 1.5), back(7.0, 15.0, 0.9), back(7.0, 17.8, 0.5)], 0.45, [back(7.0, 11.0, 0)[:2] + (1.4,)])
    duct(b, [back(22, 1.6, 1.5), back(23.8, 8, 1.5), back(23.8, 15.0, 0.9), back(23.8, 17.8, 0.5)], 0.45, [back(23.8, 11.0, 0)[:2] + (1.4,)])
    x, z, _ = back(15, 5.4, 0)
    b.unit(x, z, 4.2, 3.0, 2.4, 30)
    for s, d in ((-6, 9), (2, 15), (12, 15), (27, 12), (31, 9), (15, 9), (34, 18)):
        x, z, _ = along(s, d, 0)
        b.unit(x, z, 1.5, 1.1, 0.7, 30)
    for s, d in ((-3, 14), (0, 9), (6.5, 17), (14, 20), (22, 18), (29, 17), (33, 12)):
        x, z, _ = along(s, d, 0)
        b.stack(x, z, 0.9, 0.22, SILVER, cone=False)
    b.rest()


VIEWS = {
    "aerial": ((338, 62, -262), (250, 12, -217)),
    "ne": ((330, 1.7, -270), (270, 12, -230)),
    "se": ((285, 1.7, -160), (258, 12, -195)),
    "sw": ((190, 1.7, -172), (222, 12, -205)),
    "nw": ((215, 1.7, -285), (240, 12, -245)),
    "door": ((252, 1.7, -166), (244, 3, -181)),
    "back": ((170, 60, -205), (245, 14, -215)),
}
