"""Child Development Centre: two shifted wings in graphite zinc whose ends are checkerboards of white, grey and red
panels, a giant handprint on the east end, and rows of tilted solar panels shading the south windows."""
import math

WHITE, PALE, GREY, RED = "metal#e4e3df", "metal#d3d4d0", "metal#b0b2b2", "metal#a3202b"
ZINC, FRAME, HAND, PLANT = "metal#4b5053", "metal#e9eaea", "metal#45484a", "metal#b4b6b6"
GLASS, GREEN, CELLS, ROOF = "glass#3f5650", "glass#5f8f83", "plastic#1f2a38", "roof#b7b6b0"

GROUND, FLOOR = 6.5, 4.26
ROW = 1.42  # Three rows of panels to a storey.
MAIN = [(-1083.7, 332.4), (-1009.1, 332.4), (-1009.1, 355.6), (-985.4, 355.6), (-985.4, 374.4), (-1044.0, 374.4), (-1044.0, 356.1), (-1083.7, 356.1)]
FRONT = [(-1044.0, 374.2), (-1000.3, 374.2), (-1000.3, 379.2), (-1044.0, 379.2)]
CORNER = [(-1092.5, 330.4), (-1077.1, 330.4), (-1077.1, 332.6), (-1083.3, 332.6), (-1083.3, 347.1), (-1092.5, 347.1)]
HIGH = [(-1035.3, 337.4), (-1017.7, 337.4), (-1017.7, 365.2), (-1035.3, 365.2)]
SIDE = [(-1017.9, 346.5), (-1011.8, 346.5), (-1011.8, 355.5), (-1000.6, 355.5), (-1000.6, 366.6), (-1017.9, 366.6)]


def checker(b, wall, windows, wide=(), curtain=None, hand=False):
    """A wall of square-ish panels inside a dark frame. `windows` maps a row (counted from the top) to its window
    columns; `wide` lists (row, first column) of windows two panels wide; `curtain` is (first, last column, top row)."""
    left, field, right = wall.cell.cols(0.45, None, 0.45)
    for edge in (left, right):
        edge.panels(ZINC, 1.0, 0.45)
    n = max(1, round(field.w / 0.99))
    count, width = int((field.h - 0.9 - 0.5) / ROW), field.w / n
    first, last, top = curtain or (n, n - 1, 0)

    def dress(row, r, c0, c1):
        """One row of panels and windows; the lowest row is a dark foot."""
        columns = [c for c in range(c0, c1) if (r, c - 1) not in wide]
        for c, cell in zip(columns, row.cols(*[width * (2 if (r, c) in wide else 1) for c in columns[:-1]], None)):
            if r > count:
                cell.fill(ZINC)
            elif c in windows.get(r, ()):
                cell.recess(0.03).window(GREEN if b.chance(c, r, 4) < 0.4 else GLASS, FRAME, cols=1, rows=[0.27, 0.73], bar=0.07, inset=0.05, bold=True)
            elif (r, c) in wide:
                cell.recess(0.03).window(GLASS, FRAME, cols=1, rows=1, bar=0.06, inset=0.05)
            else:
                chance = b.chance(wall.points[0][0], wall.points[0][1], r, c)
                cell.panels(RED if chance < 0.07 else GREY if chance < 0.22 else PALE if chance < 0.45 else WHITE, 9, 9)

    before, glazed, after = field.cols(first * width, (last + 1 - first) * width, None) if curtain else (field, None, None)
    for part, c0, c1 in ((before, 0, first), (after, last + 1, n)):
        if part:
            for r, row in enumerate(part.rows(None, *[ROW] * count, 0.9)[::-1]):
                dress(row, r, c0, c1)
    if glazed:
        low, *rows = glazed.rows(None, ROW, *[ROW] * (top - 1), 0.9)
        rows[0].panels(PALE, 1.0, 2.0)
        for r, row in enumerate(rows[:0:-1]):
            dress(row, r, first, last + 1)
        lines = [ROW * k + 0.05 for k in range(1, int(low.h / ROW) + 1)]
        low.recess(0.1).curtain(GREEN, ZINC, cols=[width] * (last - first + 1), rows=[low.h - v for v in lines[::-1]], cap=0.05)
        for v in lines:
            wall.box(low.u0, low.u1, low.v1 - v - 0.03, low.v1 - v + 0.05, -0.08, 0.04, FRAME)
    wall.box(0, wall.width, wall.top - 0.06, wall.top + 0.05, 0, 0.09, ZINC)
    if hand:
        handprint(b, wall, {(r, c) for r, columns in windows.items() for c in columns}, field, n)


# The print: ovals as (across, up, half width, half height, lean in degrees), in metres from the middle of the palm.
PRINT = [(0.0, -0.45, 1.85, 1.95, 0),
         (-3.0, 0.1, 0.42, 0.8, 38), (-3.95, 1.35, 0.4, 0.72, 34),
         (-1.75, 2.15, 0.34, 0.5, 14), (-2.2, 3.55, 0.38, 0.72, 16), (-0.55, 2.45, 0.36, 0.5, 4), (-0.65, 4.15, 0.4, 0.95, 4),
         (0.75, 2.4, 0.36, 0.5, -8), (1.0, 3.95, 0.39, 0.85, -9), (1.95, 1.8, 0.33, 0.45, -24), (2.65, 3.0, 0.36, 0.72, -26)]


def clip(points, axis, limit, sign):
    out = []
    for p, q in zip(points, points[1:] + points[:1]):
        a, c = (p[axis] - limit) * sign, (q[axis] - limit) * sign
        if a >= 0:
            out.append(p)
        if a * c < 0:
            out.append(tuple(p[k] + (q[k] - p[k]) * a / (a - c) for k in (0, 1)))
    return out


def handprint(b, wall, windows, field, n):
    """A plain hand made of ovals, painted on the panels: the joints and the windows cut through it."""
    size, width, sides = 1.18, field.w / n, 24 if b.level == 0 else 12
    row = lambda r: field.v1 - 0.9 - ROW * r  # Where a row of panels ends below.
    middle = field.u0 + field.w * 0.51, row(5) + 0.1
    for across, up, w, h, lean in PRINT:
        cos, sin = math.cos(math.radians(lean)), math.sin(math.radians(lean))
        oval = [(middle[0] + size * (across + w * math.cos(t) * cos - h * math.sin(t) * sin), middle[1] + size * (up + w * math.cos(t) * sin + h * math.sin(t) * cos))
                for t in (2 * math.pi * k / sides for k in range(sides))]
        for r in range(8):
            for c in range(n) if r else ():
                if (r, c) in windows:
                    continue
                part = oval
                for axis, limit, sign in ((0, field.u0 + c * width + 0.007, 1), (0, field.u0 + (c + 1) * width - 0.007, -1), (1, row(r) + 0.007, 1), (1, row(r - 1) - 0.007, -1)):
                    part = clip(part, axis, limit, sign) if len(part) > 2 else []
                if len(part) > 2:
                    wall.plate([(u, v, 0.014) for u, v in part], HAND)


def zinc(b, wall, shades):
    """A long side: thin strips of zinc, a band of windows on each storey, and on the south the solar panels."""
    wall.material = ZINC
    floors, crown = wall.storeys(FLOOR, count=max(1, round((wall.top - 0.8) / FLOOR)))
    crown.panels(ZINC, 3.0, 0.45)
    room = wall.width - 1.0
    bay = room / max(1, round(room / 3.0))
    for i, floor in enumerate(floors):
        low, band, high = floor.rows(0.95 if i else 1.1, 1.6, None)
        low.panels(ZINC, 3.0, 0.45)
        high.panels(ZINC, 3.0, 0.45)
        band.openings(bay, bay - 0.3, 1.6, 0.0, GLASS, FRAME, recess=0.12, cols=2)
        if shades and i:
            awning(b, wall, band.v1)
    wall.box(0, wall.width, wall.top - 0.06, wall.top + 0.05, 0, 0.09, ZINC)


def awning(b, wall, head):
    """One row of solar panels, tilted to the sun, held off the wall by thin arms."""
    top, low = (head + 0.95, 0.3), (head - 0.2, 1.45)
    n = 1 if b.level else round((wall.width - 0.6) / 1.65)
    size = (wall.width - 0.6) / n
    for i in range(n):
        a, e = 0.3 + i * size + 0.012, 0.3 + (i + 1) * size - 0.012
        wall.plate([(a, low[0], low[1]), (e, low[0], low[1]), (e, top[0], top[1]), (a, top[0], top[1])], CELLS, edge=0.4)
        wall.plate([(a, top[0] - 0.05, top[1] - 0.05), (e, top[0] - 0.05, top[1] - 0.05), (e, low[0] - 0.05, low[1] - 0.05), (a, low[0] - 0.05, low[1] - 0.05)], ZINC)
        wall.plate([(a, low[0] - 0.05, low[1] - 0.05), (e, low[0] - 0.05, low[1] - 0.05), (e, low[0], low[1]), (a, low[0], low[1])], GREY)
        for u, turned in ((a, 1), (e, -1)):
            wall.plate([(u, top[0], top[1]), (u, top[0] - 0.05, top[1] - 0.05), (u, low[0] - 0.05, low[1] - 0.05), (u, low[0], low[1])][::turned], GREY)
    if b.level == 0:
        arms = round(wall.width / 3.3)
        for i in range(arms + 1):
            u = 0.5 + (wall.width - 1.0) * i / arms
            wall.tube([(u, top[0] + 0.25, 0.0), (u, top[0] - 0.12, top[1] + 0.12)], 0.02, GREY, 5)
            wall.tube([(u, low[0] + 0.05, 0.0), (u, low[0] - 0.06, low[1] - 0.12)], 0.03, ZINC, 5)
            wall.tube([(u, low[0] + 0.05, 0.02), (u, top[0] - 0.12, top[1] - 0.02)], 0.03, ZINC, 5)


def low_part(b, wall):
    """The one-storey pieces: tall glass between white panels, and a dark edge."""
    base, glazed, band = wall.cell.rows(0.45 - wall.bottom, 3.0, None)
    base.fill(ZINC)
    band.panels(lambda i, j: RED if b.chance(wall.points[0][0], i, j) < 0.08 else PALE if b.chance(wall.points[0][0], i, j, 2) < 0.3 else WHITE, 1.5, 0.9)
    if wall.width < 3:
        glazed.panels(WHITE, 1.5, 1.5)
    else:
        run, end = glazed.cols(None, 0.4)
        end.panels(WHITE, 1.0, 1.5)
        for bay in run.bays(3.1):
            pier, glass = bay.cols(0.4, None)
            pier.panels(WHITE, 1.0, 1.5)
            glass.recess(0.12).curtain(GREEN, ZINC, cols=glass.w / 2, rows=(0.75, 2.35), cap=0.05)
    wall.box(0, wall.width, wall.top - 0.06, wall.top + 0.05, 0, 0.09, ZINC)


def build(b):
    b.ground, b.material = GROUND, WHITE
    main = b.block(MAIN, 17.7, parapet=0.6)
    front, corner = b.block(FRONT, 5.3, parapet=0.35), b.block(CORNER, 4.5, parapet=0.35)
    plant = [b.block(HIGH, 23.4, parapet=0.2, material=PLANT), b.block(SIDE, 21.9, parapet=0.2, material=PLANT)]
    for wall in main.walls:
        x, z = wall.points[0]
        if wall.facing in ("N", "S"):
            zinc(b, wall, wall.facing == "S")
        elif wall.facing == "E" and x > -990:
            checker(b, wall, {2: (1, 3, 5, 7, 10, 13, 16), 5: (1, 4, 7, 10, 12, 14, 16), 11: (2, 4, 6, 8)}, wide={(8, 2), (8, 4), (8, 6)}, curtain=(11, 16, 7), hand=True)
        else:
            n = round((wall.width - 0.9) / 0.99)
            checker(b, wall, {r: [c for c in range(1, n - 1) if c % 3 == 1 + r % 2 or b.chance(r, c, x) < 0.06] for r in (2, 5, 8, 11)})
    for wall in front.walls + corner.walls:
        low_part(b, wall)
    # The entrance is at the south-east corner of the low front, with a door on each side of it.
    south, east = (next(w for w in front.walls if w.facing == side) for side in ("S", "E"))
    south.canopy(south.width - 7.5, south.width + 1.5, 3.0, 1.5, 0.22, RED, soffit=WHITE, lights=2.4)
    east.canopy(0.0, 4.4, 3.0, 1.5, 0.22, RED, soffit=WHITE, lights=2.4)
    for block in plant:
        for wall in block.walls:
            if wall.width > 8:
                side, vents, rest = wall.cell.cols(2.0, 4.0, None)
                side.panels(PLANT, 1.2, 1.5)
                rest.panels(PLANT, 1.2, 1.5)
                low, open_, high = vents.rows(wall.cell.h - 3.4, 2.4, None)
                low.fill()
                high.fill()
                open_.recess(0.1).louvres(GREY, pitch=0.2, depth=0.06)
            else:
                wall.cell.panels(PLANT, 1.2, 1.5)
        block.roof(ROOF, coping=ZINC, inside=PLANT)
    main.roof(ROOF, coping=ZINC, inside=GREY)
    front.roof(ROOF, coping=ZINC, inside=GREY)
    corner.roof(ROOF, coping=ZINC, inside=GREY)
    main.clutter(seed=5, count=9)
    for x, z, w, l, h in ((-1030, 343, 2.4, 5.0, 2.2), (-1030, 352, 2.4, 5.0, 2.2), (-1023, 346, 2.2, 3.0, 1.6)):
        b.unit(x, z, w, l, h, facing="E", material=PLANT, y=23.4, fans=2)
    b.unit(-1070, 344, 2.6, 4.0, 1.8, facing="S", material=PLANT, y=17.7, fans=2)
    b.stack(-1021, 360, 2.4, radius=0.3, y=23.4)
    b.stack(-1019.5, 360, 2.4, radius=0.3, y=23.4)
    b.rest()


VIEWS = {
    "hand": ((-962, 1.7, 392), (-990, 10, 366)),
    "south": ((-1035, 1.7, 412), (-1022, 9, 374)),
    "shades": ((-1068, 1.7, 372), (-1060, 10, 356)),
    "west": ((-1112, 1.7, 372), (-1080, 7, 346)),
    "north": ((-1000, 1.7, 306), (-1030, 9, 334)),
    "door": ((-990, 1.7, 390), (-1002, 2.5, 378)),
    "air": ((-940, 55, 440), (-1030, 8, 355)),
}
