"""Administration: white mosaic panels between upright strips of paired windows, under a thin cream roof plate,
with a white ribbed glass vault over the courtyard."""
import math

from kit import city

WHITE, TEAL, STONE = "precast#dcdad3", "precast#7c9fa9", "stone#6d5f52"
ALU, BLACK, GLASS = "metal#b9c1c3", "metal#2b2624", "glass#3a3f3d"
CREAM, TAN, GRILLE = "metal#c9c1ac", "metal#b9a888", "metal#e6e5df"
ROOF, DARK, VAULT = "gravel#b3b4b0", "metal#4c5254", "glass#aebcc0"
FOOT, BAY, STRIP, FIRST = 0.55, 5.03, 2.45, 2.75
OUT, THICK = 1.35, 0.35  # The roof plate sails past the walls.
ROWS = (0.95, 2.2, 1.86, 2.2)  # Panel, window, panel, window; the rest is a panel under the roof.


def strip(cell, windows, panes=1):
    """`windows` equal windows side by side on both floors, with coloured panels between and pale uprights in front."""
    for i, half in enumerate(cell.bays(cell.w / windows)):
        rows = half.rows(*ROWS, None)
        for k in (0, 2, 4):
            rows[k].fill(TEAL)
        for k in (1, 3):
            rows[k].recess(0.14, BLACK).window(GLASS, BLACK, cols=panes, rows=[2, 1], bar=0.07, inset=0.0)
    wall, step = cell.wall, cell.w / windows
    if wall.b.level == 2:
        return
    lines = [cell.v0] + [cell.v0 + sum(ROWS[:k]) for k in range(1, 5)]
    for i in range(windows + 1):
        u, half = cell.u0 + i * step, 0.075 if 0 < i < windows else 0.035
        wall.box(u - half, u + half, cell.v0, cell.v1, 0, 0.1 if 0 < i < windows else 0.05, ALU, under=False)
    if wall.b.level == 0:
        for v in lines:
            wall.box(cell.u0, cell.u1, v - 0.03, v + 0.03, 0, 0.035, ALU)


def white(cell):
    cell.panels(WHITE, 1.25, 1.35, gap=0.012, depth=0.02)


def screen(cell):
    """The main door under a curved canopy, and above it a white grille two storeys high."""
    wall, b = cell.wall, cell.wall.b
    doors, band, grille = cell.rows(2.75, 0.35, None)
    left, middle, right = doors.cols(None, 2.6, None)
    left.fill(TAN)
    right.fill(TAN)
    middle.recess(0.35, BLACK).doors(BLACK, GLASS)
    band.fill(TAN)
    behind = grille.recess(0.55, WHITE)
    behind.window(GLASS, BLACK, cols=4, rows=3, bar=0.08, inset=0)
    if b.level < 2:
        n, h = 9, grille.h
        for i in range(n + 1):
            u = grille.u0 + 0.06 + (grille.w - 0.12) * i / n
            wall.box(u - 0.05, u + 0.05, grille.v0, grille.v1, -0.4, 0.06, GRILLE)
        for v in (0.06, h * 0.36, h - 0.06):
            wall.box(grille.u0, grille.u1, grille.v0 + v - 0.05, grille.v0 + v + 0.05, -0.35, 0.04, GRILLE)
        for i in range(n if b.level == 0 else 0):  # Short bars at uneven heights.
            u = grille.u0 + 0.06 + (grille.w - 0.12) * i / n
            for v in (0.18 + 0.1 * b.chance(i, 1), 0.5 + 0.12 * b.chance(i, 2), 0.76 + 0.1 * b.chance(i, 3)):
                wall.box(u + 0.05, u + (grille.w - 0.12) / n - 0.05, grille.v0 + h * v - 0.04, grille.v0 + h * v + 0.04, -0.35, 0.03, GRILLE)
    # Side walls carry a canopy that curves up towards its edge.
    for u in (cell.u0 + 0.1, cell.u1 - 0.1):
        wall.box(u - 0.1, u + 0.1, -0.3, cell.v0 + 2.75, 0, 1.3, TAN)
    low, tip = cell.v0 + 2.75, 3.2
    under = [(low + 0.55 * (t / 5) ** 2, tip * t / 5) for t in range(6)]
    wall.run(cell.u0 - 0.7, cell.u1 + 0.7, under + [(low + 0.68, tip), (low + 0.62, 0)], GRILLE, caps=True)
    wall.light((cell.u0 + cell.u1) / 2, low + 0.05, 0.9, 0.9, 0.25)


def small_door(cell):
    """A plain door under a flat canopy, with the usual windows above."""
    doors, band, above = cell.rows(2.75, 0.85, None)
    doors.recess(0.35, BLACK).doors(BLACK, GLASS)
    band.fill(TAN)
    low, window, high = above.rows(5.56 - 3.6, 2.2, None)
    low.fill(TEAL)
    window.recess(0.14, BLACK).window(GLASS, BLACK, cols=2, rows=[2, 1], bar=0.07, inset=0)
    high.fill(TEAL)
    cell.wall.box(cell.u0 - 0.5, cell.u1 + 0.5, cell.v0 + 2.85, cell.v0 + 3.05, 0, 2.0, GRILLE, bevel=0.02)


def long_side(wall, doors):
    """19 strips. `doors` maps a strip to (its middle, its width, what to draw)."""
    foot, face = wall.cell.rows(FOOT - wall.bottom, None)
    foot.raised(0.05, STONE).fill(STONE, dirt=(0.4, 0.2))
    n = round((wall.width - 2 * FIRST) / BAY) + 1
    step = (wall.width - 2 * FIRST) / (n - 1)
    spots = [doors.get(i, (FIRST + step * i, STRIP, lambda c: strip(c, 2))) for i in range(n)]
    sizes, u = [], 0.0
    for middle, width, _ in spots:
        sizes += [middle - width / 2 - u, width]
        u = middle + width / 2
    cells = face.cols(*sizes, None)
    for cell in cells[::2]:
        white(cell)
    for cell, (_, _, draw) in zip(cells[1::2], spots):
        draw(cell)


def end_side(wall):
    foot, face = wall.cell.rows(FOOT - wall.bottom, None)
    foot.raised(0.05, STONE).fill(STONE, dirt=(0.4, 0.2))
    left, field, right = face.cols(None, 25.6, None)
    white(left)
    white(right)
    strip(field, 4, panes=5)


def roof(b, main):
    """The plate, its joints below, seams above, and the vault."""
    around = [(a[0] + (c[0] - a[0]) * k / 8, a[1] + (c[1] - a[1]) * k / 8) for a, c in zip(main.outline, main.outline[1:] + main.outline[:1]) for k in range(8)]
    plate = city.offset(around, OUT)
    b.flat(main.outline, main.top, ROOF, body=True)
    b.slab(plate, main.top - THICK, main.top - 0.005, CREAM, upper=ROOF)
    for i, (a, c) in enumerate(zip(main.outline, main.outline[1:] + main.outline[:1])):
        if b.level:
            break
        edge = b.wall([a, c], main.top - THICK - 0.02, main.top)
        edge.cell.used = True
        n = round(edge.width / 2.5)
        for k in range(n + 1):
            u = edge.width * k / n
            edge.run(u - 0.012, u + 0.012, [(main.top - THICK - 0.004, 0), (main.top - THICK - 0.004, OUT - 0.05)], DARK)
        for k in range(8):
            step = (edge.width + 2 * OUT) / 8
            edge.run(k * step - OUT, (k + 1) * step - OUT, [(main.top - 0.01, OUT - 0.03), (main.top + 0.04, OUT - 0.03), (main.top + 0.04, OUT - 0.2), (main.top - 0.01, OUT - 0.2)], ALU, caps=k in (0, 7))
    south = b.place(99.1, -51.8, 240.35, y=main.top)
    for u in (19, 48, 77):
        south.run(u - 0.12, u + 0.12, [(0, -0.2), (0.07, -0.2), (0.07, -45.7)], "gravel#8d8f8c", caps=True)

    vault = b.place(126.0, -41.6, 240.35, y=main.top)
    length, wide, rise, sides, bays = 46.8, 10.4, 2.72, [10, 6, 4][b.level], [22, 11, 1][b.level]
    radius = (wide * wide / 4 + rise * rise) / (2 * rise)
    half = math.asin(wide / 2 / radius)
    arc = lambda r: [(rise - radius + r * math.cos(half * (1 - 2 * k / sides)), -wide / 2 + r * math.sin(half * (1 - 2 * k / sides))) for k in range(sides + 1)]
    for i in range(bays):
        u0, u1 = length * i / bays, length * (i + 1) / bays
        vault.run(u0, u1, arc(radius), VAULT, rnd=b.chance(i))
        if b.level < 2:
            vault.run(u0, u0 + 0.12, arc(radius + 0.09), GRILLE)
    vault.end(0, arc(radius), "metal#8f999c", -1)
    vault.end(length, arc(radius), "metal#8f999c", 1)
    for d in (0.06, -wide - 0.24):
        vault.box(-0.1, length + 0.1, 0, 0.28, d, d + 0.18, GRILLE, back=True)
    for u, d in ((-1.0, -3.4), (-1.0, -6.4), (length + 1.0, -5.0)):
        x, _, z = vault.at(u, 0, d)
        b.unit(x, z, 1.6, 1.3, 1.5, facing=330.35, y=main.top)


def link(b, block):
    """Glazed corridor to the Social Sciences side; its far end is a bridge."""
    for wall in block.walls:
        if wall.width < 1.2:
            continue
        rows = wall.cell.rows(*([0.95 - wall.bottom] if block.foot is None else [1.0]), 2.0, None)
        rows[0].panels(ALU, 1.5, 3.0)
        rows[1].recess(0.08).window(GLASS, BLACK, cols=max(1, round(wall.width / 1.5)), rows=[3, 1], bar=0.07, inset=0.0)
        rows[2].fill(CREAM)
    block.roof(ROOF, coping=ALU)


def build(b):
    b.ground = 2.3
    b.material = WHITE
    ring = city.masses(b.faces)[0][0]
    main = b.block(ring, 11.28 - b.ground, parapet=-THICK)
    boxes = [b.block(o, 12.97 - b.ground, parapet=0.0, material="metal#8b9192") for o, y in city.masses(b.faces) if 12.9 < y < 13.0]
    near = b.block([(149.6, -56.1), (159.1, -61.4), (162.0, -72.3), (167.9, -70.7), (169.3, -76.2), (163.7, -77.7), (165.3, -83.7),
                    (160.0, -84.3), (154.9, -65.3), (147.0, -60.6)], 3.75, parapet=0.15)
    far = b.block([(165.3, -83.7), (167.0, -90.0), (159.8, -102.3), (155.3, -99.8), (161.4, -89.3), (160.0, -84.3)], 3.75, foot=0.85, parapet=0.15)

    for wall in main.walls:
        if wall.facing == "SW" and wall.width > 60:
            long_side(wall, {3: (17.9, 4.3, screen), 16: (82.0, 2.6, small_door)})
        elif wall.width > 60:
            long_side(wall, {2: (13.8, 2.6, small_door)})
        else:
            end_side(wall)
    main.roofed = True
    roof(b, main)
    main.clutter(seed=2, count=9)
    for box in boxes:
        for wall in box.walls:
            wall.cell.louvres("metal#8b9192", pitch=0.2)
        box.roof("metal#5b6163")
    link(b, near)
    link(b, far)
    far.soffit(CREAM)
    for x, z in ((160.6, -88.5), (165.6, -88.9), (157.2, -98.6), (160.2, -96.9)):
        b.place(x, z, y=0).column(0, 0, city.ground_at(x, z) - b.ground - 0.3, 0.85, 0.22, "precast#b8b3a8", sides=12)
    b.rest()
