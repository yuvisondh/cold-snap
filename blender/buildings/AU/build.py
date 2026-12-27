"""Aurora Hall: three wings in a pinwheel, in blue-grey metal. Each sharp end is wrapped in red up to the top storey, with
windows that turn the corner, and a glass bay with red fins stands where two wings meet. World heights."""
from buildings.room_rows import skin

BLUE, RED, WHITE, PANEL = "plastic#4c6a80", "plastic#a81238", "metal#dfe4e6", "plastic#d3dcdc"
GLASS, FRAME, ROOF = "glass#6d828c", "metal#cfd4d6", "gravel#a7a8a6"
FIRST, FLOOR, TOP = 0.1, 2.95, 26.81
CROWN = FIRST + 8 * FLOOR + 0.35  # The blue top storey stands over the cut corners.
CUT = 0.5


def rows(spots):
    """Window rows of the lower storeys. `spots` gives (from, to, panes) for a storey."""
    return [(FIRST + k * FLOOR + 0.75, FIRST + k * FLOOR + 2.4, spots(k)) for k in range(8)]


def face(wall, start, red, skip=()):
    """The lower storeys of a side. The sharp end is at the left for `start` = 1, at the right for -1."""
    b, turn = wall.b, (lambda a, e: (a, e)) if start > 0 else (lambda a, e: (wall.width - e, wall.width - a))
    long = wall.width > 30

    def end(k):
        big = (k + (start > 0)) % 2
        parts = [] if k in skip else [(*turn(0.5, 3.1 if big else 2.3), (1.0, 0.5, 1.0, 0.5) if big else (1.0, 0.5, 1.0))]
        parts.append((*turn(4.6 + 0.5 * (k % 2), 5.5 + 0.5 * (k % 2)), (1.0,)))
        return parts + ([(*turn(red - 1.9 + 0.4 * (k % 2), red - 1.0 + 0.4 * (k % 2)), (1.0,))] if red > 9 else [])

    def rest(k):
        rng = b.rng(k * 7 + round(wall.points[0][0]))
        n = int((wall.width - red - 1.0) / 2.62)
        return [(*turn(red + 1.0 + i * 2.62 + u, red + 1.95 + i * 2.62 + u), (1.0,)) for i in range(n) for u in [(0.0, 0.8, 0.35, 1.0)[k % 4] + rng.choice((0, 0, 0.3))]]

    skin(wall, *turn(0.0, red), wall.bottom, CROWN, rows(end), RED, GLASS, FRAME, line="metal#8a1229")
    if b.level == 0:  # Pale trim where the colours meet.
        a, e = turn(red - 0.05, red + 0.05)
        wall.sheet(a, e, wall.bottom, CROWN, 0.03, FRAME, body=False)
    skin(wall, *turn(red, wall.width), wall.bottom, CROWN, rows(rest) if long else [], BLUE, GLASS, FRAME, line="metal#3c5060")


def crown(wall):
    """The top storey: blue all round."""
    n, low = int((wall.width - 1.0) / 2.62), FIRST + 8 * FLOOR + 0.75
    spots = [(1.6 + i * 2.62 + 0.4 * (i % 3 == 1), 2.55 + i * 2.62 + 0.4 * (i % 3 == 1), (1.0,)) for i in range(n)]
    skin(wall, 0, wall.width, CROWN, wall.top, [(low, low + 1.65, [s for s in spots if s[1] < wall.width - 0.6])], BLUE, GLASS, FRAME, line="metal#3c5060")
    if wall.b.level == 0:
        wall.sheet(0, wall.width, CROWN, CROWN + 0.07, 0.03, FRAME, body=False)


def bay(wall):
    """The shared lounges: big panes, pale panels at each floor and red fins that start and stop at odd floors."""
    if wall.bottom < CROWN - 1:
        foot, *floors, top = wall.cell.rows(FIRST - wall.bottom, *[FLOOR] * 8, None)
        foot.fill(PANEL)
    else:
        *floors, top = wall.cell.rows(1.95, None)
    top.fill(PANEL)
    n = max(1, round(wall.width / 1.45))
    for k, floor in enumerate(floors):
        glass, panel = floor.rows(None, 0.62) if len(floors) > 1 else (floor, None)
        glass.curtain(GLASS, WHITE, cols=wall.width / n, cap=0.07, out=0.06, room=n)
        if panel:
            panel.fill(PANEL)
        for i in range(1, n if wall.b.level < 2 and wall.width > 4 else 0):
            if (i * 5 + k * 3 + n) % 7 < 3:
                u = i * wall.width / n + 0.12
                wall.box(u, u + 0.2, floor.v0 - 0.3, floor.v1 - 0.3, 0, 0.16, RED)
    if wall.width > 4:
        for u in (0.0, wall.width - 0.24):
            wall.box(u, u + 0.24, wall.bottom, wall.top, 0, 0.12, RED)


def build(b):
    b.ground = 0.0
    ends = [(-361.3, 369.5), (-314.9, 330.2), (-372.0, 309.7)]  # The three sharp ends.
    outline = [(-361.3, 369.5), (-334.6, 342.4), (-332.9, 343.8), (-329.8, 337.2), (-314.9, 330.2), (-351.8, 320.4), (-351.2, 318.1),
               (-357.5, 318.7), (-359.4, 318.2), (-372.0, 309.7), (-362.1, 345.9), (-364.2, 347.8), (-359.9, 353.7)]
    cut = []
    for i, p in enumerate(outline):
        if p in ends:
            for q in (outline[i - 1], outline[(i + 1) % len(outline)]):
                t = CUT / ((q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2) ** 0.5
                cut.append((p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t))
        else:
            cut.append(p)
    lower = b.block(cut, CROWN, parapet=0.0, material=BLUE)
    upper = b.block(outline, TOP, foot=CROWN, parapet=0.3, material=BLUE)
    lower.roofed = True
    near = lambda p: any(abs(p[0] - q[0]) + abs(p[1] - q[1]) < 1.2 for q in ends)
    for wall in lower.walls:
        first, last = near(wall.points[0]), near(wall.points[-1])
        if first and last:  # The cut corner: red bands between pale plates.
            foot, *floors, top = wall.cell.rows(FIRST + 0.75 - wall.bottom, *[FLOOR] * 7, None)
            foot.fill(RED)
            for floor in (*floors, top):
                plate, band = floor.rows(1.65, None)
                plate.fill("plastic#a9b8c1")
                band.fill(RED)
        elif first or last:
            face(wall, 1 if first else -1, 7.0 if wall.width > 30 else 10.6, skip=(0,) if wall.facing == "NE" else ())  # The mapped door is there.
        else:
            bay(wall)
    for wall in upper.walls:
        crown(wall) if wall.width > 10 else bay(wall)
    upper.soffit(BLUE)
    upper.roof(ROOF, coping=BLUE)
    upper.clutter(seed=4, count=9)
    b.rest()
