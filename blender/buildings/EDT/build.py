"""Education Tower: pale precast, 14 storeys of small upright windows in pairs between slim ribs that rise a little above
the roof, folded panels under every window, and a brown glazed footbridge to Scurfield Hall. World heights."""
PALE, DARK, GLASS = "precast#dedad1", "metal#4c423a", "glass#3b4449"
BROWN = "plastic#5a4334"
TOP, FLOOR, FIRST, COUNT = 48.6, 3.4, 47.35, 14  # Roof, storey, top of the highest windows, storeys.
PAIR, RIB = 2.92, 0.46
WIDE, TALL = 0.92, 1.9


def field(cell, pairs):
    """Pairs of windows between ribs, all the way up."""
    wall, b = cell.wall, cell.wall.b
    width = (cell.w - RIB) / pairs
    for i, column in enumerate(cell.cols(*[RIB, width - RIB] * pairs, None)):
        if i % 2 == 0:
            column.fill()
            if b.level < 2:
                for u0, u1, v0, v1 in b.visible(column):
                    high = v1 + 0.45 if v1 > TOP else v1
                    wall.post(v0, high, [(column.u0, 0), (column.u0, 0.3), (column.u1, 0.3), (column.u1, 0)], PALE, top=True)
                    if v1 > TOP:
                        wall.run(column.u0, column.u1, [(v1, 0), (high, 0)][::-1], PALE)
            continue
        if b.level:  # From further away: panes just in front of a plain wall.
            column.fill()
            for k in range(COUNT):
                v = FIRST - FLOOR * k - TALL
                for u in (column.u0 + column.w / 4 - WIDE / 2, column.u0 + column.w * 3 / 4 - WIDE / 2):
                    if any(u0 <= u and u + WIDE <= u1 and v0 <= v and v + TALL <= v1 for u0, u1, v0, v1 in b.visible(column)):
                        wall.sheet(u, u + WIDE, v, v + TALL, 0.06, GLASS, dirt=(0.35, 0.1), rnd=b.chance(wall.points[0][0], u, v), uv=(u, v - 0.8))
            continue
        marks = [m for k in reversed(range(COUNT)) for m in (FIRST - FLOOR * k - TALL - 0.1, FIRST - FLOOR * k + 0.1)]
        rows = column.rows(marks[0] - column.v0, *[e - a for a, e in zip(marks, marks[1:])], None)
        for k, row in enumerate(rows):
            if k % 2:
                row.openings(row.w / 2, WIDE, TALL, 0.1, GLASS, DARK, recess=0.28, cols=1, bar=0.06, inset=0)
                continue
            row.fill()
            if b.level == 0 and 1 < k < len(rows) - 1 and b.share(row) > 0.99:  # Panels folded to a flat pyramid.
                for j in (0, 1):
                    u0, u1 = row.u0 + row.w * j / 2 + 0.06, row.u0 + row.w * (j + 1) / 2 - 0.06
                    ring, tip = [(u0, row.v0, 0), (u1, row.v0, 0), (u1, row.v1, 0), (u0, row.v1, 0)], ((u0 + u1) / 2, (row.v0 + row.v1) / 2, 0.17)
                    for p, q in zip(ring, ring[1:] + ring[:1]):
                        wall.plate([p, q, tip], PALE)


def side(wall, pairs):
    """Blank edges with a dark upright groove near each corner, and the window field between."""
    edge = (wall.width - pairs * PAIR - RIB) / 2
    near = min(1.0, edge * 0.45)
    a, b, c, middle, d, e, f = wall.cell.cols(near, 0.3, None, pairs * PAIR + RIB, edge - near - 0.3, 0.3, near)
    for cell in (a, c, d, f):
        cell.fill()
    for groove in (b, e):
        rest, top = groove.rows(groove.h - 1.2, None)
        rest.recess(0.22, PALE).fill(DARK)
        top.fill()
    field(middle, pairs)


def bridge(block):
    """Brown posts every 1.8 m with tall windows between, over a brown floor beam."""
    for wall in block.walls:
        n = max(1, round(wall.width / 1.8))
        beam, glass, roof = wall.cell.rows(0.95, 2.1, None)
        beam.fill(BROWN)
        roof.fill(BROWN)
        glass.recess(0.1, BROWN).window(GLASS, BROWN, cols=n, rows=1, bar=0.18, inset=0)
    block.soffit("plastic#4a382c")
    block.roof("gravel#c3bfb4", coping="metal#d8d5cc")


def build(b):
    b.ground, b.material = 0.0, PALE
    tower = b.block([(219.2, 82.6), (199.4, 93.8), (214.9, 121.1), (234.6, 109.9)], TOP, parapet=0.4)
    plant = b.block([(208.0, 95.9), (214.9, 108.0), (223.6, 103.0), (216.7, 90.9)], 53.2, parapet=0.15)
    hall = b.block([(222.0, 88.0), (225.3, 86.2), (230.6, 95.6), (227.6, 97.3)], 3.3, parapet=0.15, material=BROWN)
    lobby = b.block([(223.0, 89.2), (225.6, 93.7), (228.5, 92.0), (226.0, 87.5)], 7.3, foot=3.45, parapet=0.15, material=BROWN)
    way = b.block([(269.0, 79.9), (266.5, 75.4), (248.0, 86.0), (243.2, 77.6), (226.0, 87.4), (228.6, 92.0), (241.1, 84.8), (245.9, 93.1)], 7.1,
                  foot=4.05, parapet=0.15, material=BROWN)
    for wall in tower.walls:
        side(wall, 10 if wall.width > 28 else 5)
    tower.roof("gravel#a9a498")
    tower.clutter(seed=6, count=7, keep=2)
    for wall in plant.walls:
        wall.cell.panels("metal#dcdcd7", 2.4, 2.3, gap=0.02)
    plant.roof("metal#77736a")
    mast = b.place(204.5, 94.8, y=TOP)
    mast.column(0, 0, 0, 7.5, 0.09, "metal#9a9d9e", sides=8, top=0.04)
    for x, z in ((201.5, 94.9), (219.0, 84.6), (232.3, 109.9)):
        b.place(x, z, y=TOP).column(0, 0, 0, 2.2, 0.06, "metal#9a9d9e", sides=6)

    for wall in hall.walls:
        if wall.facing in ("NW", "N", "SE", "S"):
            foot, door, top = wall.cell.rows(-0.16 - wall.bottom, 2.75, None)
            foot.fill()
            top.fill()
            door.doors(DARK, GLASS)
        else:
            foot, glass, top = wall.cell.rows(0.3 - wall.bottom, 2.3, None)
            foot.fill()
            top.fill()
            glass.recess(0.1, BROWN).window(GLASS, BROWN, cols=max(1, round(wall.width / 1.8)), bar=0.16, inset=0)
    hall.roof("gravel#b9b4a8")
    bridge(lobby)
    bridge(way)
    for x, z in ((229.9, 87.9), (236.9, 83.9), (243.6, 85.3), (247.0, 90.0), (254.0, 85.4), (261.0, 81.4)):  # Legs.
        b.place(x, z, 150, y=0).box(-0.25, 0.25, -1.8, 4.05, -0.25, 0.25, "precast#c6c1b6", back=True)
    b.rest()
