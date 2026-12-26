"""Cascade Hall: tan brick folded round a turning circle. Pieces that stand forward have a glazed bay between two rows
of windows, the ones between them only windows, and the inner corners are glass. World heights."""
from kit import city

BRICK, TEAL, PALE, SILVER = "brick#c19a62", "metal#2f7f7c", "metal#a9c9c8", "metal#d3d8d8"
WHITE, GLASS, GREEN, YELLOW, ROOF = "metal#e6e8e7", "glass#6f8688", "metal#9fb0a3", "metal#d9ab35", "gravel#b8b9b7"
FLOOR, FIRST = 3.0, 0.3  # The floors of all blocks are level.
CORNERS = [(-618.6, 209.0), (-618.7, 222.8), (-556.2, 222.8), (-542.2, 217.4)]
STAIRS = [(-617.1, 239.9), (-557.8, 239.9)]


def storeys(cell, n):
    """Foot, `n` floors and what is left above."""
    foot, *floors, top = cell.rows(FIRST - cell.v0, *[FLOOR] * (n - 1), FLOOR - 0.45, None)
    foot.fill()
    top.fill()
    return floors


def windows(cell, n, count=1, w=1.25):
    """Columns of white windows, each under a teal hood."""
    for i, floor in enumerate(storeys(cell, n)):
        floor.openings(floor.w / count, w, 1.45, 0.8, GLASS, WHITE, recess=0.12, rows=[0.6, 1], bar=0.07, inset=0.03 if i < 2 else 0)
        for bay in range(count if cell.wall.b.level == 0 and floor.w / count > w + 0.4 else 0):
            u, v = floor.u0 + (bay + 0.5) * floor.w / count, floor.v0 + 2.25
            cell.wall.box(u - w / 2 - 0.08, u + w / 2 + 0.08, v + 0.02, v + 0.16, 0, 0.07, TEAL)


def corner(cell, right):
    """The top floor of a piece that stands forward: a wide window in a teal field that turns the corner."""
    low, row, high = cell.rows(0.62, 1.8, None)
    low.fill()
    high.fill()
    field, rest = row.cols(None, 2.35)[::-1] if right else row.cols(2.35, None)
    rest.fill()
    field.hole(1.75, 1.4, 0.18, material=TEAL, left=0.15 if right else 0.45).recess(0.08, TEAL).window(GLASS, WHITE, cols=[1, 1.2], bar=0.08, inset=0)


def piece(wall, n):
    """A piece that stands forward."""
    left, bay, right = wall.cell.cols(0.33 * wall.width, 2.95, None)
    for side, cell in enumerate((left, right)):
        lower, upper = cell.rows(FIRST + FLOOR * (n - 1) - wall.bottom, None)
        windows(lower, n - 1)
        corner(upper, side == 1)
    shaded = wall.facing == "S"
    *floors, top = bay.rows(FIRST - wall.bottom + FLOOR, *[FLOOR] * (n - 1), None)
    for i, floor in enumerate(floors):
        spare = floor.h - FLOOR
        panel, glass = floor.rows(0.62 + spare, None)
        panel.fill(PALE)
        glass.curtain(GLASS, SILVER, cols=[0.7, 1.55, 0.7], rows=(1.65,), cap=0.08, out=0.07)
        if wall.b.level < 2 and (shaded or i == n - 1):  # Thin silver shades over the panes.
            wall.box(floor.u0 - 0.25, floor.u1 + 0.25, floor.v1 - 0.05, floor.v1 + 0.03, 0, 0.75, SILVER)
    top.fill(SILVER)


def flare(b, outline, foot, top):
    """The top of a lift tower: panes that lean out to a flat roof."""
    inner = city.offset(outline, -0.9)
    for (a, c), (e, f) in zip(zip(inner, inner[1:] + inner[:1]), zip(outline, outline[1:] + outline[:1])):
        n = max(2, round(((c[0] - a[0]) ** 2 + (c[1] - a[1]) ** 2) ** 0.5 / 1.6)) if b.level < 2 else 1
        rows = 3 if b.level < 2 else 1
        mix = lambda p, q, t: (p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t)
        spot = lambda s, t: (*mix(mix(a, c, s), mix(e, f, s), t), foot + (top - foot) * t)
        for i in range(n):
            for j in range(rows):
                corners = [spot((i + s) / n, (j + t) / rows) for s, t in ((0, 0), (1, 0), (1, 1), (0, 1))]
                b.mesh.face(GLASS if b.chance(a[0], i, j) > 0.45 else GREEN, [(x, y, z) for x, z, y in corners],
                            [(i * 1.6, j * 1.5), (i * 1.6 + 1.6, j * 1.5), (i * 1.6 + 1.6, j * 1.5 + 1.5), (i * 1.6, j * 1.5 + 1.5)], 0.3, 0.1, b.chance(i, j))
        for i in range(n if b.level == 0 else 0):
            (x0, z0, y0), (x1, z1, y1) = spot(i / n, 0), spot(i / n, 1)
            b.tube([(x0, y0, z0), (x1, y1, z1)], 0.045, SILVER, 4)
    b.slab(outline, top, top + 0.25, WHITE, upper=ROOF)


def build(b):
    b.ground = 0.0
    ring, east, west, tower, common, porch, lift = b.city_blocks(parapet=0.0)
    for block in (tower, porch, lift):
        b.blocks.remove(block)
    hall = b.block([(-590.0, 221.0), (-585.0, 221.0), (-585.0, 227.0), (-590.0, 227.0)], 3.55, parapet=0.0)
    for block in (ring, east, west):
        block.material, n = BRICK, 5 if block is ring else 4
        for wall in block.walls:
            x, _, z = wall.at(wall.width / 2, 0)
            near = lambda spots: any(abs(x - p) + abs(z - q) < 1.6 for p, q in spots)
            if abs(x + 587.5) < 1 and wall.facing == "S":  # Over the entrance, green glass runs up into the lift tower.
                wall.cell.curtain(GLASS, SILVER, cols=1.4, rows=[1.5 * i for i in range(1, 11)], cap=0.07, room=1)
            elif near(STAIRS):
                foot, *floors, top = wall.cell.rows(FIRST - wall.bottom, *[FLOOR] * n, None)
                foot.fill(PALE)
                top.fill(PALE)
                for i, floor in enumerate(floors):
                    panel, glass = floor.rows(0.55, None)
                    panel.fill(PALE)
                    glass.window(GLASS, SILVER, cols=3, rows=[1.6, 0.9], bar=0.07, inset=0, blind={(j, 0): YELLOW for j in range(3) if (i + j) % 2})
            elif near(CORNERS):
                foot, *floors, top = wall.cell.rows(FIRST - wall.bottom, *[FLOOR] * n, None)
                foot.fill(PALE)
                top.fill(SILVER)
                for floor in floors:
                    panel, glass = floor.rows(0.62, None)
                    panel.fill(PALE)
                    glass.curtain(GLASS, SILVER, cols=2, rows=(1.65,), cap=0.08, out=0.07)
            elif wall.width > 8.3 and b.share(wall.cell) > 0.6:
                piece(wall, n)
            elif wall.width > 2.6 and b.share(wall.cell) > 0.9:
                windows(wall.cell, n, max(1, round(wall.width / 2.75)), 1.25 if wall.width > 3.2 else 0.95)
            else:
                wall.cell.fill()
        block.roof(ROOF, coping=WHITE)
        block.clutter(seed=len(block.outline), count=10 if block is ring else 2)
    common.material = BRICK
    for wall in common.walls:
        if wall.facing == "N":
            low, glass, top = wall.cell.rows(0.7 - wall.bottom, 4.8, None)
            low.fill()
            top.fill(SILVER)
            a, middle, c = glass.cols(0.8, None, 0.8)
            a.fill()
            c.fill()
            middle.recess(0.15, SILVER).curtain(GLASS, SILVER, cols=1.5, rows=(2.4, 3.3), cap=0.08)
        else:
            wall.cell.fill()
    common.roof(ROOF, coping=WHITE)
    for wall in hall.walls:
        if wall.facing == "S":
            wall.cell.recess(0.15, WHITE).doors(WHITE, GLASS, leaves=4, height=2.3)
        else:
            low, glass = wall.cell.rows(0.4 - wall.bottom, None)
            low.fill(SILVER)
            glass.curtain(GLASS, SILVER, cols=1.4, rows=(2.2,))
    front = b.place(-587.5, 230.35, "S", y=0)
    b.slab([(-590.3, 221.9), (-584.65, 221.9), (-584.65, 230.35), (-590.3, 230.35)], 3.6, 4.5, SILVER, soffit="metal#b9bdbd", upper=ROOF)
    front.downlights(-2.6, 2.6, -3.2, -0.2, 3.6, spacing=1.7)
    for u in (-2.5, 2.5):
        front.pillar(u, -0.5, front.ground(u, -0.5), 3.6, 0.2, SILVER)
    flare(b, [(-590.8, 207.8), (-590.8, 217.0), (-584.05, 217.0), (-584.05, 207.9)], 15.6, 20.1)
    flare(b, [(-551.3, 210.6), (-553.3, 212.6), (-549.5, 216.5), (-547.1, 214.2)], 15.6, 20.0)
    b.rest()
