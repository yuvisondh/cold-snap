"""Rundle and Kananaskis: the same seven-storey Y of 1965, one turned half way round from the other. All points are
Rundle's. `at` moves them to the hall being built. World heights."""

CREAM, PIER, PEACH, STONE = "precast#dcd2bd", "precast#e7e1d3", "precast#d9bda6", "stone#6f665c"
GLASS, FRAME, WHITE, ROOF = "glass#46525a", "metal#8d908d", "metal#e9e9e4", "gravel#b3aea4"
TOP, HIGH, TOWER = 20.95, 24.5, 26.38
SILLS = [0.15, *[2.45 + 2.7 * i for i in range(7)]]  # The lowest row looks out just above the grass.
Y = [(-257.6, 293.5), (-262.2, 294.7), (-263.0, 291.8), (-269.4, 293.5), (-268.6, 296.5), (-269.8, 296.8), (-263.9, 318.8), (-266.4, 327.5),
     (-282.3, 343.4), (-279.0, 346.6), (-281.2, 348.9), (-276.6, 353.5), (-274.4, 351.4), (-273.5, 352.3), (-257.6, 336.3), (-248.6, 334.1),
     (-226.9, 339.8), (-225.7, 335.3), (-222.7, 336.1), (-221.0, 329.5), (-223.9, 328.8), (-223.6, 327.7), (-245.4, 321.9), (-251.6, 315.9)]
# Set back a little from the wings, so that it stands behind their roof edge.
MIDDLE = [(-257.5, 335.9), (-248.9, 333.8), (-245.8, 322.0), (-251.7, 316.3), (-257.5, 317.2), (-258.8, 321.8), (-260.2, 327.3), (-261.5, 332.4)]
LIFTS = [(-256.8, 332.7), (-251.0, 331.1), (-251.8, 328.2), (-250.8, 324.9), (-254.9, 320.7), (-258.8, 321.8), (-260.2, 327.3), (-257.6, 329.9)]
CANOPY = [(-264.0, 318.5), (-266.7, 319.0), (-268.7, 325.0), (-266.2, 327.6)]


def floors(wall, n, start=0):
    """Rows of wide windows between flat piers that run up the whole wall. `start` skips the lowest rows."""
    b, bay = wall.b, wall.width / n
    marks = [s - 0.2 for s in SILLS[start:]]
    low, *rows, top = wall.cell.rows(marks[0] - wall.bottom, *[e - a for a, e in zip(marks, marks[1:])], 1.8, None)
    for i, row in enumerate(rows, start):
        row.openings(bay, bay - 0.52, 1.0 if i == 0 else 1.35, 0.2, GLASS, FRAME, recess=0.2, cols=[1, 0.7, 2.1, 0.7, 1] if bay > 3.3 else [1, 0.8, 1.8], bar=0.06, inset=0.035 if i < 3 else 0)
        if b.level == 0 and i:  # A joint runs along every band.
            wall.run(0.3, wall.width - 0.3, [(row.v0 - 0.45, 0.022), (row.v0 - 0.425, 0.022)], "precast#a89d88")
    top.fill()
    for i in range(n + 1 if b.level < 2 else 0):
        u = min(max(i * bay, 0.25), wall.width - 0.25)
        wall.post(low.v1 - (0 if start else 1.0), TOP - 0.5, [(u - 0.25, 0), (u - 0.25, 0.14), (u + 0.25, 0.14), (u + 0.25, 0)], PIER, top=b.level == 0, bottom=bool(start))
    return low


def entrance(low, name):
    """White doors between walls of rough stone, with high windows over the stone."""
    wall, b, middle = low.wall, low.wall.b, low.wall.width / 2
    a, left, p, door, q, right, c = low.cols(0.75, None, 0.3, 2.3, 0.3, middle - 2.2, 0.75)
    for part in (a, c, p, q):
        part.fill(PIER)
    for part in (left, right):
        stone, strip, head = part.rows(2.45 - low.v0, 0.75, None)
        stone.fill(STONE)
        strip.recess(0.12, FRAME).window(GLASS, FRAME, cols=3)
        head.fill()
    way, sign, head = door.rows(2.45 - low.v0, 0.52, None)
    way.fill(WHITE)
    sign.fill("metal#3a3f38")
    head.fill()
    wall.sign(name, middle, 2.67, 0.17, "metal#b79a55", d=0.02, align="CENTER")
    for u in (0.75, wall.width - 2.95):
        wall.box(u, u + 2.2, wall.ground(u, 2.2) - 0.3, 0.55, 1.9, 2.35, STONE)
        wall.box(u - 0.04, u + 2.24, 0.55, 0.62, 1.86, 2.39, PIER)


def hall(b, name, at=lambda x, z: (x, z), extra=(), porch=None):
    """`porch` is the place of the door in the north corner along its wall, seen from outside, or None for the middle."""
    b.ground = 0.0
    spots = lambda points: [at(*p) for p in points]
    main = b.block(spots(Y), TOP, parapet=0.4, material=CREAM)
    middle = b.block(spots(MIDDLE), HIGH, parapet=0.3, material=CREAM)
    lifts = b.block(spots(LIFTS), TOWER, parapet=0.2, material=PIER)
    more = [b.block(spots(outline), top, parapet=0.2, material=CREAM) for outline, top in extra]

    for i, wall in enumerate(main.walls):
        if wall.width > 20:
            floors(wall, 6).fill()
        elif wall.width > 8:  # The three inner corners. The main door is in the west one of Rundle.
            x, z = wall.at(wall.width / 2, 0)[::2]
            west, north = (abs(x - p) + abs(z - q) < 3 for p, q in (at(-265.15, 323.15), at(-248.5, 318.9)))
            low = floors(wall, 3, start=2 if west or north else 0)
            if west:
                entrance(low, name)
            elif north:
                spot = porch or wall.width / 2
                side, door, rest = low.cols(spot - 1.4, min(2.8, wall.width - spot + 1.3), None)
                side.fill()
                rest.fill()
                door.fill(WHITE)
                wall.canopy(spot - 1.9, min(spot + 1.9, wall.width), 2.62, 1.3, 0.2, PIER, lights=1.9)
            else:
                low.fill()
        elif 4 < wall.width < 5.5:  # The stairs at the end of each wing show as one tall dark slot.
            a, slot, c = wall.cell.cols((wall.width - 1.5) / 2, 1.5, None)
            a.fill(PEACH)
            c.fill(PEACH)
            foot, glass, top = slot.rows(0.4 - wall.bottom, 19.0, None)
            foot.fill(PEACH)
            top.fill(PEACH)
            glass.recess(0.25, PEACH).window(GLASS, FRAME, cols=1, rows=13, bar=0.07, inset=0)
        else:
            wall.cell.fill(PEACH if wall.width > 2.5 else None)
    for wall in middle.walls:
        if wall.width > 8 and b.share(wall.cell) > 0.1:
            low, row, top = wall.cell.rows(TOP + 0.95 - wall.bottom, 1.2, None)
            low.fill()
            row.openings(wall.width / 3, 1.5, 0.9, 0.15, GLASS, FRAME, recess=0.12, cols=2)
            top.fill()
        else:
            wall.cell.fill()
    for wall in lifts.walls:
        if wall.width > 5.5:
            low, row, top = wall.cell.rows(HIGH + 0.35 - wall.bottom, 1.1, None)
            low.fill()
            top.fill()
            a, vent, c = row.cols(0.8, None, 0.8)
            a.fill()
            c.fill()
            vent.recess(0.1, FRAME).louvres(FRAME)
        else:
            wall.cell.fill()
    b.slab(spots(CANOPY), 3.35, 3.7, PIER)
    for block in (main, middle, lifts, *more):
        block.roof(ROOF, coping=PIER)
    main.clutter(seed=3, count=9)
    middle.clutter(seed=5, count=3)
    b.rest()
