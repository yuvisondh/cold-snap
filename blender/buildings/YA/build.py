"""Yamnuska Hall: two long silver bars with scattered window units, joined by a dark glazed wing on round columns. The
ground floor is set back all round. World heights."""
from kit import city
from kit.wall import PANE

SILVER, WHITE, DARK, SLATE, RED = "metal#c3c8ca", "metal#dfe3e3", "metal#424954", "metal#59616b", "metal#c21f2b"
GLASS, CLEAR, CONC, ROOF = "glass#7b939a", "glass#5f7a85", "concrete#b9b5ab", "gravel#b9bab8"
FIRST, FLOOR, TOP = 1.2, 2.88, 18.59
SINGLE, PAIR = 1.72, 3.7


def unit(wall, u, v, flip):
    """One room: a wide pane over a dark panel, and beside it a narrow vent over a red square."""
    level, d, luck = wall.b.level, 0.03, wall.b.chance(wall.points[0][0], u, v)
    a, e = (u + 0.06, u + 1.04) if flip else (u + 0.68, u + 1.66)  # The wide part.
    c, f = (u + 1.1, u + 1.66) if flip else (u + 0.06, u + 0.62)  # The narrow part.
    pane = lambda p, q, low, high: wall.sheet(p, q, low, high, d, GLASS, edge=PANE, dirt=(0.35, 0.1), rnd=luck, uv=(u, v))
    top = v + FLOOR - 0.06
    if level:
        pane(u, u + SINGLE, v + 0.95, top)
        wall.sheet(a, e, v, v + 0.95, d, DARK)
        wall.sheet(c, f, v + 0.36, v + 0.85, d, RED)
        return
    wall.sheet(u, u + SINGLE, v, v + FLOOR, 0.015, WHITE)
    for p, q in ((u, u + 0.06), (min(e, f), max(a, c)), (u + SINGLE - 0.06, u + SINGLE)):  # Frames stand out from the panes.
        wall.post(v, v + FLOOR, [(p, 0.015), (p, 0.075), (q, 0.075), (q, 0.015)], WHITE)
    wall.sheet(a, e, v + 0.05, v + 0.9, d, DARK)
    wall.sheet(c, f, v + 0.05, v + 0.34, d, DARK)
    wall.sheet(c, f, v + 0.38, v + 0.85, d, RED)
    pane(a, e, v + 0.96, top)
    if luck > 0.88:  # Someone has opened the vent.
        wall.sheet(c, f, v + 1.12, top, d, "metal#20262b")
        wall.plate([(c, v + 1.12, 0.36), (f, v + 1.12, 0.36), (f, top, 0.08), (c, top, 0.08)], GLASS, both=True)
    else:
        pane(c, f, v + 1.12, top)


def silver(cell):
    """Six floors of flat panels with units one or two at a time, on every floor in other places."""
    b, wall = cell.wall.b, cell.wall
    cell.fill("metal#8d9397" if b.level == 0 else None)  # Seen in the joints.
    for k in range(6):
        rng, v, u = b.rng(round(wall.points[0][0] * 7 + wall.points[0][1]) + k * 31), FIRST + k * FLOOR, 0.0
        while u < wall.width:
            gap, pair = rng.choice((1.5, 2.2, 2.4, 3.4, 4.4)), rng.random() > 0.66
            flip, wide = rng.random() > 0.5, PAIR if pair else SINGLE
            last = u + gap + wide > wall.width - 1.3
            end = wall.width if last else u + gap
            n = max(1, round((end - u) / 2.3))
            for i in range(n if b.level == 0 else 0):
                for j in range(3):
                    a, e = u + (end - u) * i / n, u + (end - u) * (i + 1) / n
                    wall.sheet(a + 0.015, e - 0.015, v + FLOOR * j / 3 + 0.015, v + FLOOR * (j + 1) / 3 - 0.015, 0.03, SILVER, dirt=(0.1, 0.25), rnd=rng.random())
            if last:
                break
            u = end
            if pair:
                unit(wall, u, v, False)
                unit(wall, u + PAIR - SINGLE, v, True)
                wall.sheet(u + SINGLE, u + PAIR - SINGLE, v, v + FLOOR, 0.03, DARK)
            else:
                unit(wall, u, v, flip)
            u += wide


def dark(cell):
    """The court side of the cross wing: rows of panes between slate bands and piers."""
    *floors, top = cell.rows(*[FLOOR] * 6, None)
    top.fill(DARK)
    for floor in floors:
        band, row, head = floor.rows(0.72, 1.72, None)
        band.panels(lambda i, j: SLATE if (i * 5 + j) % 7 else DARK, 1.35, 0.4, gap=0.02)
        head.fill(DARK)
        for i, part in enumerate(row.cols(*[0.5, "1x"] * 4, 0.5)):
            part.curtain(CLEAR, DARK, cols=1.35, cap=0.07, out=0.08, room=1) if i % 2 else part.fill(DARK)


def build(b):
    b.ground = 0.0
    hall, link = b.city_blocks(parapet=0.0)
    b.blocks.clear()
    upper = b.block(hall.outline, TOP, foot=FIRST, parapet=0.3, material=SILVER)
    cross = [abs(a[0] - c[0]) < 1 and 20 < abs(a[1] - c[1]) < 30 for a, c in zip(upper.outline, upper.outline[1:] + upper.outline[:1])]
    lower = b.block(city.offset(upper.outline, [-2.2 if x else -0.7 for x in cross]), FIRST, parapet=0.0, material=DARK)
    lower.roofed = True
    lobby = b.block([(-577.0, 283.0), (-564.6, 283.0), (-564.6, 296.0), (-577.0, 296.0)], 3.85, parapet=0.0, material=DARK)
    # The long white canopy towards the turning circle.
    canopy = b.block([(-578.1, 268.9), (-563.5, 268.9), (-563.5, 295.2), (-578.1, 295.2)], 4.45, foot=3.86, parapet=0.0, material=WHITE)
    for wall in upper.walls:
        court = 20 < wall.width < 25
        if court:
            dark(wall.cell)
            for i in range(4):
                u = 1.6 + i * (wall.width - 3.2) / 3
                wall.pillar(u, -0.6, wall.ground(u, -0.6), FIRST, 0.62, CONC, joints=())
        elif wall.width > 20:
            silver(wall.cell)
        elif wall.width > 15:  # The corridor ends in a column of windows.
            a, slot, c = wall.cell.cols(6.9, 2.4, None)
            for part in (a, c):
                part.panels(SILVER, 2.3, 0.96, gap=0.03)
            *floors, top = slot.rows(*[FLOOR] * 6, None)
            top.fill()
            for floor in floors:
                panel, glass = floor.rows(0.7, None)
                panel.fill(DARK)
                glass.recess(0.07, WHITE).window(GLASS, WHITE, cols=2, bar=0.07, inset=0)
        else:
            wall.cell.fill()
    for wall in lower.walls:
        foot, glass, head = wall.cell.rows(-1.95 - wall.bottom, 2.75, None)
        foot.fill()
        head.fill()
        if 20 < wall.width < 25:
            parts = glass.cols(6.4, 2.0, 5.6, 2.0, None)
            for i, part in enumerate(parts):
                part.doors(DARK, CLEAR, height=2.3) if i % 2 else part.curtain(CLEAR, DARK, cols=1.35, rows=(2.1,), cap=0.07, out=0.07)
        elif wall.width > 15:
            glass.openings(4.6, 2.6, 1.5, 0.95, CLEAR, SLATE, recess=0.1, cols=2)
        else:
            glass.fill()
    for wall in lobby.walls:
        foot, glass = wall.cell.rows(-1.0 - wall.bottom, None)
        foot.fill()
        if wall.facing == "N":
            a, doors, c = glass.cols(4.2, 4.0, None)
            doors.doors(DARK, CLEAR, leaves=4, height=2.4)
            a.curtain(CLEAR, DARK, cols=1.4, rows=(2.4,), cap=0.07)
            c.curtain(CLEAR, DARK, cols=1.4, rows=(2.4,), cap=0.07)
        else:
            glass.curtain(CLEAR, DARK, cols=1.4, rows=(2.4,), cap=0.07)
    canopy.soffit("metal#cfd2d0")
    canopy.roof(ROOF)
    porch = b.place(-570.8, 268.9, "N", y=0)
    porch.downlights(-6.4, 6.4, -13.5, -0.6, 3.86, spacing=3.2)
    for u in (-6.2, 6.2):
        for d in (-1.0, -7.0, -13.0):
            porch.pillar(u, d, porch.ground(u, d), 3.86, 0.4, CONC, joints=())
    upper.soffit(DARK)
    upper.roof(ROOF, coping=SILVER)
    upper.clutter(seed=8, count=14)
    b.rest()
