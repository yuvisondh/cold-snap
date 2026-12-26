"""Taylor Family Digital Library: random white panels and blue glass over a mesh box, a glass entrance and a pale concrete wing."""
from kit import city

WHITE, FRAME, FOOT = "metal#e6eaec", "metal#4a5560", "metal#22406e"
BLUES, CLEAR = ("glass#27506c", "glass#234368", "glass#3a6c88"), "glass#4f6a6c"
CONCRETE, MESH, GRAVEL, RED = "concrete#c4c2bd", "fence#d4d7d9", "gravel#8d8f90", "metal#b3202b"
GROUND, FLOOR = 5.0, 4.95


def skin(floor, white, corners=(False, False)):
    """One storey: upright white panels and blue glass of random widths, turn and turn about. `white` is the share
    of panels. At a free corner of the building the glass runs up to the edge, flush, without a post."""
    rng = floor.wall.b.rng([round(v, 1) for v in floor.key])
    first = corners[0] or (not corners[1] and rng.random() > white)
    pieces, left, glass = [], floor.w, first
    while left > 0.01:
        w = rng.choice((1.2, 1.2, 1.8, 2.4, 3.0) if glass else (0.6, 1.2, 1.8, 1.8, 2.4)) * 2 * (1 - white if glass else white)
        w = left if left - w < 0.9 else w
        pieces.append((w, glass))
        left -= w
        glass = not glass
    last = len(pieces) - 1
    for i, (cell, (_, glass)) in enumerate(zip(floor.cols(*[w for w, _ in pieces[:-1]], None), pieces)):
        if not glass:
            cell.panels(WHITE, 2.6, floor.h / 3)
            continue
        flush = (i == 0 and corners[0]) or (i == last and corners[1])
        near = cell.wall.width - cell.u1 < 0.3 or cell.u0 < 0.3
        inner = cell if flush or near else cell.recess(0.12, WHITE)
        rows = inner.rows(0.7, None, 0.55) if floor.v1 > 28 else inner.rows(0.7, None)
        rows[0].fill(FOOT)
        if len(rows) > 2:
            rows[2].fill(FOOT)
        rows[1].window(rng.choice(BLUES), FRAME, cols=max(1, round(cell.w / 1.4)), rows=[1.7, 1.0], bar=0.045, inset=0)


def tower_side(cell, white, start=0.0, corners=(False, False)):
    """Storeys on the same lines all around, from `start` up to the thin coping."""
    lines = [v for v in [0.0] + [GROUND + FLOOR * k for k in range(6)] if v > start + 1.5]
    below, *floors, coping = cell.rows(start - cell.v0, *[b - a for a, b in zip([start] + lines, lines)], None)
    below.fill()
    coping.fill()
    for floor in floors:
        skin(floor, white, corners)


def mesh_box(b, block):
    """Glass walls with a woven steel mesh in front of them, on a white tube frame."""
    outline, top, n = block.outline, block.top, len(block.outline)
    # The sides that face the open: glass moves in, the mesh stays on the City line.
    free = [not any(k is not block and k.top > top and city.inside(k.outline, *_beyond(outline[i], outline[(i + 1) % n])) for k in b.blocks) for i in range(n)]
    block.outline = city.offset(outline, [-1.2 if f else 0.0 for f in free])
    block.parapet = 0.2
    for wall in block.walls:
        if wall.width < 5:
            wall.cell.fill(WHITE)
            continue
        ground, upper = wall.cell.rows(4.5 - wall.bottom, None)
        ground.curtain(CLEAR, FRAME, cols=1.5, rows=(2.2 - wall.bottom,))
        upper.curtain(CLEAR, FRAME, cols=1.5, rows=(3.2,), out=0.06)
    b.slab(outline, top - 0.05, top + 0.25, WHITE, upper=GRAVEL)
    for i in range(n):
        if not free[i]:
            continue
        front = b.wall([outline[i], outline[(i + 1) % n]], 4.5, top + 1.2, MESH)
        count = max(1, round(front.width / 4.5))
        for panel in front.cell.bays(front.width / count):
            panel.fill(MESH, step=50)
        behind = b.wall([outline[(i + 1) % n], outline[i]], 4.5, top + 1.2, MESH)
        behind.cell.fill(MESH, step=50)
        for k in range(count + 1):
            u = min(max(front.width * k / count, 0.08), front.width - 0.08)
            front.box(u - 0.012, u + 0.012, 4.5, top + 1.2, 0.0, 0.02, FRAME)
            front.tube([(u, 4.5, -0.35), (u, top + 1.1, -0.35)], 0.08, WHITE)
            if 0 < k < count:
                front.tube([(u, 4.7, -0.3), (u, 6.6, -1.15)], 0.09, WHITE)
        for v, d, r in ((4.6, -0.35, 0.08), (top - 1.3, -0.35, 0.08), (top + 1.05, -0.35, 0.08), (7.0, -0.06, 0.02), (9.2, -0.06, 0.02)):
            front.tube([(0.1, v, d), (front.width - 0.1, v, d)], r, WHITE)


def _beyond(a, c):
    """A point just outside the middle of an edge."""
    length = ((c[0] - a[0]) ** 2 + (c[1] - a[1]) ** 2) ** 0.5
    return (a[0] + c[0]) / 2 - (c[1] - a[1]) / length * 0.7, (a[1] + c[1]) / 2 + (c[0] - a[0]) / length * 0.7


def entrance(cell):
    """Clear glass from the ground to the third floor behind a flat white canopy, then the skin again."""
    below, doors, lobby, second, third, *upper = cell.rows(-cell.v0, 3.4, GROUND - 3.4, FLOOR, 4.2, FLOOR * 2 - 4.2, FLOOR, FLOOR, None)
    below.fill()
    doors.recess(1.6).doors(FRAME, CLEAR, leaves=6)
    lobby.curtain(CLEAR, FRAME, cols=1.6)
    for floor in (second, third):
        floor.curtain(CLEAR, FRAME, cols=1.6, rows=(2.4,))
    upper.pop().fill()
    for floor in upper:
        skin(floor, 0.52)
    wall = cell.wall
    wall.box(cell.u0 + 0.6, cell.u1 - 0.1, 3.4, 3.65, 0, 3.0, WHITE, bevel=0.03)
    for i in range(4):
        wall.light(cell.u0 + cell.w * (i + 0.6) / 4.2, 3.39, 1.5, 0.3, 0.3)


def build(b):
    b.ground, b.material = 1.15, WHITE
    blocks = b.city_blocks(parapet=0.6, tolerance=0.8)
    main = max(blocks, key=lambda k: city.area(k.outline))
    mesh, wing, bridge = sorted((k for k in blocks if k.top < 15), key=lambda k: -city.area(k.outline))[:3]
    wing.material, wing.parapet = CONCRETE, 0.4
    bridge.foot, bridge.material, bridge.parapet = 5.6, FRAME, 0.2
    mesh_box(b, mesh)

    for wall in wing.walls:
        cell = wall.cell
        if wall.width > 20 and wall.points[0][1] < 75 and wall.facing in ("SW", "W"):
            # A tall window strip over a steel door, just past the corner.
            strip, cell = cell.cols(1.7, None)
            low, door, plain, pane, high = strip.rows(-strip.v0, 2.3, 2.0, None, 0.9)
            for part in (low, plain, high):
                part.fill()
            door.hole(1.1, 2.2, sill=0.0, left=0.35).recess(0.12).fill("metal#8b8f92")
            pane.hole(1.1, pane.h - 0.1, left=0.35).recess(0.15).window(BLUES[2], FRAME, rows=3)
            wall.light(2.6, 3.4, 0.12, 0.3, 0.2, down=False)
            wall.box(2.4, 2.8, 3.25, 3.55, 0, 0.11, FRAME)
        cell.panels(CONCRETE, 3.0, 1.5, gap=0.01, depth=0.012)
        if wall.width > 10 and wall.facing in ("N", "NW") and wall.points[0][1] < 70:
            for t in (0.16, 0.5, 0.84):  # Arm lamps that wash the wall.
                for v in (6.6, 9.6):
                    wall.box(wall.width * t - 0.02, wall.width * t + 0.02, v, v + 0.04, 0, 0.8, FRAME)
                    wall.box(wall.width * t - 0.25, wall.width * t + 0.25, v - 0.06, v + 0.06, 0.8, 0.98, FRAME, back=True)
            for t in (0.42, 0.6, 0.78):  # Three plain red banners beside the doors.
                u = wall.width * t
                wall.box(u - 0.35, u + 0.35, 5.2, 8.9, 0.22, 0.24, RED, back=True)
                for v in (5.17, 8.9):
                    wall.box(u - 0.4, u + 0.4, v, v + 0.03, 0, 0.26, FRAME)
    for wall in bridge.walls:
        wall.cell.curtain(BLUES[0], FRAME, cols=1.5, rows=(0.9, 4.2))
    bridge.soffit(FRAME)

    for wall in main.walls:
        if wall.facing == "SW" and wall.width > 50:
            left, door, right = wall.cell.cols(33.3, 10.9, None)
            tower_side(left, 0.5, start=mesh.top + 0.3, corners=(True, False))
            entrance(door)
            tower_side(right, 0.52, start=wing.top + wing.parapet)
        elif wall.width > 5:
            tower_side(wall.cell, 0.32 if wall.facing in ("N", "NW") else 0.52, corners=(False, wall.width > 20 and wall.facing in ("N", "NW")))
    for block in blocks:
        if block.top > main.top + 1:
            block.parapet = 0.3
            for wall in block.walls:
                low, louvre = wall.cell.rows(None, 3.6)
                low.fill(WHITE)
                louvre.louvres(WHITE, pitch=0.2)
                if wall.facing in ("SW", "SE") and wall.width > 12 and block.top < main.top + 4.5:
                    for u in (0.8, 1.7, 2.6, wall.width - 2.6, wall.width - 1.7, wall.width - 0.8):  # Phone antennas.
                        wall.tube([(u, wall.top - 0.9, 0.0), (u, wall.top - 0.9, 0.22), (u, wall.top + 2.3, 0.22)], 0.045, FRAME)
                        wall.box(u - 0.15, u + 0.15, wall.top + 0.3, wall.top + 2.2, 0.27, 0.42, WHITE, back=True)
        if block is not mesh:
            block.roof(GRAVEL, coping=CONCRETE if block is wing else WHITE)
    main.clutter(seed=1, count=14)
    b.rest()
