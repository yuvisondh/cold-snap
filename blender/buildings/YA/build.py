"""Yamnuska Hall: two long silver bars with scattered window units, joined by a dark glazed wing on round columns. The
ground floor is set back all round. World heights."""
import itertools

from kit import city
from kit.wall import PANE

SILVER, WHITE, DARK, SLATE, RED = "plastic#c3c8ca", "metal#dfe3e3", "plastic#424954", "plastic#59616b", "plastic#c21f2b"
SHINE, LINE, PALE = "plastic#363d48", "metal#22272e", "glass#93abae"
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
            gap, pair = rng.choice((0.9, 1.5, 1.5, 2.3, 3.2)), rng.random() > 0.58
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


def bays(width):
    """The cross wing's grid: edges of its panes, four and five to a bay, and the middles of the three piers between them."""
    pane, u, edges, piers = (width - 5 * 0.55) / 18, 0.55, [], []
    for n in (4, 5, 5, 4):
        edges.append([u + k * pane for k in range(n + 1)])
        u = edges[-1][-1] + 0.55
        piers.append(u - 0.275)
    return edges, piers[:3]


def dark(cell):
    """The court side of the cross wing: a fine black grid over the whole wall. On every floor shiny dark panels, a low
    vent and a tall pane, most of them with a pale blind."""
    wall, level = cell.wall, cell.wall.b.level
    edges, _ = bays(wall.width)
    cell.fill(SHINE)
    heads = (0.72, 1.1, 2.48)  # Tops of panel, vent and pane over the floor.
    for k in range(6):
        v = FIRST + k * FLOOR
        for bay in edges:
            for i, (a, e) in enumerate(zip(bay, bay[1:]) if level == 0 else [(bay[0], bay[-1])]):
                room = dict(edge=PANE, dirt=(0.35, 0.1), rnd=wall.b.chance(wall.points[0][0], bay[i - i % 2], v), uv=(bay[i - i % 2], v))
                for low, high in itertools.pairwise(heads if level == 0 else (heads[0], heads[2])):
                    wall.sheet(a, e, v + low, v + high, 0.02, PALE, **room)
    if level == 0:
        for u in {round(u, 3) for bay in edges for u in bay}:
            wall.box(u - 0.025, u + 0.025, FIRST, wall.top - 0.3, 0.0, 0.09, LINE, under=False)
        for k, h in itertools.product(range(6), (0.0, *heads)):
            wall.box(0.0, wall.width, FIRST + k * FLOOR + h - 0.02, FIRST + k * FLOOR + h + 0.02, 0.0, 0.07, LINE)


def build(b):
    b.ground = 0.0
    hall, link = b.city_blocks(parapet=0.0)
    b.blocks.clear()
    upper = b.block(hall.outline, TOP, foot=FIRST, parapet=0.3, material=SILVER)
    cross = [abs(a[0] - c[0]) < 1 and 20 < abs(a[1] - c[1]) < 30 for a, c in zip(upper.outline, upper.outline[1:] + upper.outline[:1])]
    # A public walk runs under the south edge.
    walk = [min(a[1], c[1]) > 352 for a, c in zip(upper.outline, upper.outline[1:] + upper.outline[:1])]
    lower = b.block(city.offset(upper.outline, [-2.2 if x else -2.9 if w else -0.7 for x, w in zip(cross, walk)]), FIRST, parapet=0.0, material=DARK)
    lower.roofed = True
    lobby = b.block([(-577.0, 283.0), (-564.6, 283.0), (-564.6, 296.0), (-577.0, 296.0)], 3.85, parapet=0.0, material=DARK)
    # The long white canopy towards the turning circle.
    canopy = b.block([(-578.1, 268.9), (-563.5, 268.9), (-563.5, 295.2), (-578.1, 295.2)], 4.45, foot=3.86, parapet=0.0, material=WHITE)
    for wall in upper.walls:
        court = 20 < wall.width < 25
        if court:
            dark(wall.cell)
            for u in bays(wall.width)[1]:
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
        court = wall.width > 20 and wall.facing in ("E", "W")
        sill = wall.ground(wall.width / 2) + 0.04 if court else -1.95  # The doors of the courts stand on the paving.
        foot, glass, head = wall.cell.rows(sill - wall.bottom, 0.8 - sill, None)
        foot.fill()
        head.fill()
        if court:  # Glazed behind the columns, with two doors.
            parts = glass.cols(8.6, 2.0, 4.5, 2.0, None)
            for i, part in enumerate(parts):
                part.doors(LINE, CLEAR, height=2.5) if i % 2 else part.curtain(PALE, LINE, cols=1.2, rows=(0.75,), cap=0.06, out=0.07)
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
