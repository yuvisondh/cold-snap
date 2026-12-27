"""Taylor Family Digital Library: random white panels and blue glass over a mesh box, a glass entrance and a pale concrete wing."""
from kit import city

WHITE, FRAME, FOOT = "metal#e6eaec", "metal#4a5560", "metal#22406e"
BLUES, CLEAR = ("glass#27506c", "glass#234368", "glass#3a6c88"), "glass#4f6a6c"
CONCRETE, MESH, GRAVEL, RED = "concrete#c4c2bd", "mesh#d4d7d9", "gravel#8d8f90", "metal#b3202b"
STEEL, IRON, SHADE = "metal#a9aeb1", "metal#3a4046", "metal#d5d6d1"
GROUND, FLOOR = 5.0, 4.95


def skin(floor, white, corners=(False, False)):
    """One storey: upright white panels and blue glass of random widths, turn and turn about. `white` is the share
    of panels. At a free corner of the building the glass runs up to the edge, flush, without a post."""
    b = floor.wall.b
    rng = b.rng([round(v, 1) for v in floor.key])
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
        pane = rows[1]
        pane.window(rng.choice(BLUES), FRAME, cols=max(1, round(cell.w / 1.4)), rows=[1.7, 1.0], bar=0.045, inset=0.03 if floor.v1 < 11 else 0)
        if b.level < 2 and cell.chance < 0.17 and not flush and b.share(pane) > 0.99:  # A roller blind, let down as far as someone wanted.
            low = pane.v0 + pane.h * (0.3 + 0.5 * b.chance(cell.u0, floor.v0))
            cell.wall.sheet(pane.u0 + 0.05, pane.u1 - 0.05, low, pane.v1 - 0.05, pane.d + 0.012, SHADE, body=False)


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
    for i, wall in enumerate(block.walls):
        if wall.width < 5:
            wall.cell.fill(WHITE)
            continue
        foot = max(wall.ground(wall.width * t) for t in (0.05, 0.5, 0.95)) + 0.2
        curb, ground, upper = wall.cell.rows(foot - wall.bottom, 4.5 - foot, None)
        curb.raised(0.1, CONCRETE).fill(CONCRETE)
        ground.curtain(CLEAR, FRAME, cols=1.5, rows=(2.2 - foot,), out=0.12, plate=True)
        for u in posts(wall, free[i - 1]) if free[i] else ():  # White steel posts, each with a dark slot down its face; one stands off the corner.
            wall.box(u - 0.11, u + 0.11, foot, 4.7, 0.13, 0.35, WHITE)
            wall.box(u - 0.012, u + 0.012, foot, 4.7, 0.35, 0.362, IRON)
        upper.curtain(CLEAR, FRAME, cols=1.5, rows=(3.2,), out=0.06)
    b.slab(city.offset(outline, [-0.12 if f else 0.0 for f in free]), top - 0.05, top + 0.25, WHITE, upper=GRAVEL)
    for i in range(n):
        if not free[i]:
            continue
        front = b.wall([outline[i], outline[(i + 1) % n]], 4.5, top + 1.2, MESH)
        count = max(1, round(front.width / 4.5))
        for panel in front.cell.bays(front.width / count):
            panel.fill(MESH, step=50)
        for k in range(count + 1):
            u = min(max(front.width * k / count, 0.08), front.width - 0.08)
            front.box(u - 0.012, u + 0.012, 4.5, top + 1.2, 0.0, 0.02, FRAME)
            front.tube([(u, 4.5, -0.35), (u, top + 1.1, -0.35)], 0.08, WHITE)
            if 0 < k < count:
                if b.level:
                    front.tube([(u, 4.7, -0.3), (u, 6.6, -1.15)], 0.09, WHITE)
                else:
                    arm(front, u, [(4.72, -0.42), (6.7, -0.97), (top - 1.3, -0.97)])
        if b.level == 0:
            hem(front)
        for v, d, r in ((4.6, -0.35, 0.08 if b.level else 0.15), (top - 1.3, -0.35, 0.08), (top + 1.05, -0.35, 0.08), (7.0, -0.06, 0.02), (9.2, -0.06, 0.02)):
            front.tube([(0.1, v, d), (front.width - 0.1, v, d)], r, WHITE)


def posts(wall, corner):
    """Where the posts in front of the ground floor glass stand: on every fifth mullion, close up only."""
    count = max(1, round(wall.width / 1.5))
    return [-0.24] * (corner and count > 6) + [wall.width * k / count for k in range(5, count - 1, 5)] if wall.b.level == 0 else []


def arm(wall, u, line, half=0.05, deep=0.13):
    """A flat steel arm that carries the mesh: it hangs down in front of the glass and bends out to the mesh's foot."""
    outer, inner = [(v, d + deep) for v, d in line], [(v - 0.05, d - deep) for v, d in line]
    for a, c in zip(outer, outer[1:]):
        wall.run(u - half, u + half, [a, c], STEEL)
    for a, c in zip(inner, inner[1:]):
        wall.run(u - half, u + half, [c, a], STEEL)
    wall.run(u - half, u + half, [inner[0], outer[0]], STEEL)
    for a, c, e, f in zip(outer, outer[1:], inner[1:], inner):
        wall.end(u - half, [f, a, c, e], STEEL, -1)
        wall.end(u + half, [f, a, c, e], STEEL, 1)


def hem(wall):
    """The mesh's lower edge: a dark angle, a bright rail, and a clamp with a pin every 0.9 m."""
    wall.box(0.02, wall.width - 0.02, 4.42, 4.5, -0.16, 0.0, IRON, back=True)
    wall.tube([(0.02, 4.5, 0.035), (wall.width - 0.02, 4.5, 0.035)], 0.028, STEEL)
    count = round(wall.width / 0.9)
    for k in range(count):
        u = wall.width * (k + 0.5) / count
        wall.box(u - 0.08, u + 0.08, 4.33, 4.42, -0.13, 0.05, STEEL, back=True)
        wall.box(u - 0.05, u + 0.05, 4.53, 4.68, 0.012, 0.03, STEEL)
        wall.box(u - 0.01, u + 0.01, 4.68, 4.78, 0.012, 0.03, STEEL)


def _beyond(a, c):
    """A point just outside the middle of an edge."""
    length = ((c[0] - a[0]) ** 2 + (c[1] - a[1]) ** 2) ** 0.5
    return (a[0] + c[0]) / 2 - (c[1] - a[1]) / length * 0.7, (a[1] + c[1]) / 2 + (c[0] - a[0]) / length * 0.7


def entrance(cell):
    """Clear glass from the ground to the third floor behind a flat white canopy, then the skin again."""
    below, doors, lobby, second, third, *upper = cell.rows(0.2 - cell.v0, 3.2, GROUND - 3.4, FLOOR, 4.2, FLOOR * 2 - 4.2, FLOOR, FLOOR, None)
    below.fill()
    # Three pairs of doors to the right of plain glass. People walk through the middle one (data/osm/openings.json).
    panes, *parts = doors.recess(1.6, CONCRETE).cols(3.38, 1.9, 0.3, 2.4, 0.3, 1.9, None)
    for part, pair in zip((panes, *parts), (0, 1, 0, 1, 0, 1, 0)):
        if pair:
            part.doors(FRAME, CLEAR)
        else:
            part.curtain(CLEAR, FRAME, cols=1.7, rows=(2.3,), out=0.05)
    lobby.curtain(CLEAR, FRAME, cols=1.6)
    for floor in (second, third):
        floor.curtain(CLEAR, FRAME, cols=1.6, rows=(2.4,))
    upper.pop().fill()
    for floor in upper:
        skin(floor, 0.52)
    wall = cell.wall
    if wall.b.level:
        wall.box(cell.u0 + 0.6, cell.u1 - 0.1, 3.4, 3.65, 0, 3.0, WHITE)
        for i in range(4):
            wall.light(cell.u0 + cell.w * (i + 0.6) / 4.2, 3.39, 1.5, 0.3, 0.3)
        return
    wall.canopy(cell.u0 + 0.6, cell.u1 - 0.1, 3.4, 3.0, 0.25, WHITE, boards=1.5, lights=1.7)
    u, count = cell.u0 + 1.1, round(cell.w / 1.6)
    wall.pillar(u, 2.5, wall.ground(u, 2.5), 3.4, 0.36, STEEL, base=(0.03, 0.56))
    for k in range(1, count):  # Flat outriggers over the canopy, one on every mullion.
        u = cell.u0 + cell.w * k / count
        wall.box(u - 0.035, u + 0.035, 4.3, 4.56, 0.0, 2.1, WHITE, back=False)


def cast(cell):
    """Tall concrete panels of uneven width; the level joints run on around the building."""
    wall = cell.wall
    if wall.b.level:
        return cell.panels(CONCRETE, 3.0, 1.5)
    rng, widths = wall.b.rng([round(v, 1) for v in cell.key]), []
    while sum(widths) < cell.w - 2.4:
        widths.append(rng.choice((0.45, 0.6, 1.2, 1.2, 1.2, 1.8)))
    lines = [v for v in (2.7, 5.6, 9.0) if cell.v0 + 0.3 < v < cell.v1 - 0.3]
    for row in cell.rows(*[c - a for a, c in zip([cell.v0, *lines], lines)], None):
        for column in row.cols(*widths, None) if widths else [row]:
            column.panels(CONCRETE, 9.0, 9.0, gap=0.014, depth=0.025)


def watch(wall, u):
    """A dark camera on a bracket, and the box with the button that opens the doors."""
    wall.box(u - 0.05, u + 0.05, 2.95, 3.07, 0.0, 0.04, IRON)
    wall.box(u - 0.02, u + 0.02, 2.99, 3.03, 0.04, 0.16, IRON)
    wall.box(u - 0.05, u + 0.05, 2.9, 3.0, 0.1, 0.38, IRON, back=True)
    wall.box(u - 0.06, u + 0.06, wall.ground(u) + 0.95, wall.ground(u) + 1.1, 0.0, 0.035, STEEL)


def build(b):
    b.ground, b.material = 1.15, WHITE
    blocks = b.city_blocks(parapet=0.6, tolerance=0.8)
    main = max(blocks, key=lambda k: city.area(k.outline))
    mesh, wing, bridge = sorted((k for k in blocks if k.top < 15), key=lambda k: -city.area(k.outline))[:3]
    wing.material, wing.parapet = CONCRETE, 0.4
    # The bridge's floor is level with the library's second floor, 0.35 m above this underside.
    bridge.foot, bridge.material, bridge.parapet = 4.65, FRAME, 0.2
    mesh_box(b, mesh)

    for wall in wing.walls:
        cell = wall.cell
        if wall.width > 20 and wall.points[0][1] < 75 and wall.facing in ("SW", "W"):
            # The theatre covers this wall from 6.4 m on. A tall window strip with a door stands just before it.
            corner, strip, cell = cell.cols(4.65, 1.65, None)
            cast(corner)
            left, right = strip.cols(1.12, None)
            foot = wall.ground(5.2) + 0.02
            low, door, pane = left.rows(foot - left.v0, 2.45, None)
            low.fill(CONCRETE)
            door.doors(FRAME, BLUES[2], leaves=1, height=2.4)
            pane.curtain(BLUES[2], FRAME, cols=2.0, rows=(1.1, 2.2, 5.6), out=0.05)
            right.curtain(BLUES[2], FRAME, cols=2.0, rows=(foot - right.v0, 3.55 - right.v0, 4.65 - right.v0, 8.05 - right.v0), out=0.05)
            wall.light(3.6, 3.3, 0.185, 0.2, 0.2, down=False)
            wall.box(3.32, 3.88, 3.16, 3.44, 0, 0.17, FRAME)
            if b.level == 0:
                wall.box(4.42, 4.5, foot + 1.05, foot + 1.18, 0.0, 0.025, IRON)
        cast(cell)
        if wall.width > 10 and wall.facing in ("N", "NW") and wall.points[0][1] < 70:
            for t in (0.51, 0.69, 0.85):  # Arm lamps that wash the wall, on a thin pipe from the roof.
                u = wall.width * t
                for v in (5.75, 9.15):
                    wall.box(u - 0.02, u + 0.02, v, v + 0.04, 0, 0.6, STEEL)
                    wall.box(u - 0.24, u + 0.24, v - 0.05, v + 0.05, 0.6, 0.78, STEEL, back=True)
                    if b.level == 0:
                        wall.light(u, v - 0.055, 0.69, 0.4, 0.12)
                        wall.box(u - 0.06, u + 0.06, v - 0.06, v + 0.1, 0.0, 0.03, STEEL)
                if b.level == 0:
                    wall.tube([(u, 5.75, 0.02), (u, wall.top, 0.02)], 0.012, STEEL, 4)
            if b.level == 0:
                watch(wall, 1.5)
            for t in (0.42, 0.6, 0.77):  # Three plain red banners beside the doors.
                u = wall.width * t
                wall.box(u - 0.35, u + 0.35, 5.2, 8.9, 0.22, 0.24, RED, back=True)
                for v in (5.17, 8.9) if b.level == 0 else ():  # The arms that hold it.
                    wall.box(u - 0.02, u + 0.02, v, v + 0.03, 0.0, 0.22, STEEL)
                    wall.box(u - 0.37, u + 0.37, v, v + 0.03, 0.22, 0.24, STEEL, back=True)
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
                if wall.facing in ("SW", "W", "S", "SE") and wall.width > 20:
                    for u in (0.8, 1.7, 2.6, wall.width - 2.6, wall.width - 1.7, wall.width - 0.8):  # Phone antennas.
                        wall.tube([(u, wall.top - 0.9, 0.0), (u, wall.top - 0.9, 0.22), (u, wall.top + 2.3, 0.22)], 0.045, FRAME)
                        wall.box(u - 0.15, u + 0.15, wall.top + 0.3, wall.top + 2.2, 0.27, 0.42, WHITE, back=True)
        if block is not mesh:
            block.roof(GRAVEL, coping=CONCRETE if block is wing else WHITE)
    main.clutter(seed=1, count=14)
    b.rest()
