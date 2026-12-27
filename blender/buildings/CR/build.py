"""Crowsnest Hall: two silver slabs of student rooms, eleven and seven storeys, joined by a low glazed floor. Bands of
rust-coloured planks tie some windows together and run round the corners. World heights."""
from buildings.room_rows import rail, skin

SILVER, LIGHT, RUST, EDGE = "plastic#8b8f93", "plastic#c3c6c6", "plastic#a54c2e", "plastic#4f5355"
GLASS, FRAME, WHITE, ROOF = "glass#5d7f78", "metal#43484b", "plastic#dcdedc", "gravel#a7a8a6"
LINES = {SILVER: "metal#63676a", LIGHT: "metal#8f9394"}  # Joints between the planks.
FIRST, GROUND, ROOM = 3.4, 3.7, 2.92


def side(wall, storeys, floor, material, hidden, known):
    """A long side. `hidden` is where the low building stands in front of the ground floor. `known` has the rust-coloured
    groups that the photo shows: storey from the top, then first and last room, -1 for round the corner."""
    b, rng = wall.b, wall.b.rng(round(wall.points[0][0] + wall.points[0][1] * 3))
    n, rows, groups = int((wall.width - 3.0) / ROOM), [], []
    for k in range(storeys):
        low = FIRST + 0.95 + (GROUND + (k - 1) * floor if k else 0.3)
        high, row = storeys - 1 - k, []  # Counted from the top.
        shift = (0.0, 0.9, 0.4)[k % 3]
        rooms = [1.7 + shift + i * ROOM + rng.choice((0, 0, 0.35)) for i in range(n)]
        spans = []
        if high in known:
            spans = known[high]
        elif k:
            start = rng.choice((-1, 1, 3, 5))
            spans = [(start, max(start, 0) + rng.choice((1, 2, 3, 5)))] if (k + storeys) % 3 != 1 else []
            if spans and rng.random() > 0.35:
                more = spans[0][1] + rng.choice((4, 6, 8))
                spans += [(more, more + rng.choice((2, 3, 4)))] if more + 4 < n else [(n - 2, n)]
        for i, u in enumerate(rooms):
            if not (k == 0 and hidden[0] - 1.6 < u < hidden[1]):
                row.append((u, u + 1.55, None))
        for first, last in spans:
            a = 0.0 if first < 0 else rooms[first]
            e = wall.width if last >= n else rooms[last] + 1.55
            edges = [a, *[x for i in range(max(first, 0), min(last, n - 1) + 1) for x in (rooms[i], rooms[i] + 1.55)], e]
            row += [(p, q, RUST) for p, q in zip(edges[::2], edges[1::2]) if q - p > 0.05]
            groups.append((a + 0.12 if first < 0 else a, e - 0.12 if last >= n else e, low, low + 1.38))
        rows.append((low, low + 1.38, row))
        if b.level == 0:  # Small white air outlets over the rooms.
            for u in rooms[k % 2::2]:
                if k or not hidden[0] - 1 < u < hidden[1] + 1:
                    wall.sheet(u + 1.75, u + 1.9, low + 1.72, low + 1.87, 0.025, WHITE, body=False)
    skin(wall, 0, wall.width, wall.bottom, wall.top, rows, material, GLASS, FRAME, line=LINES[material], length=4.4)
    for group in groups:
        rail(wall, *group, EDGE)


def end(wall, storeys, floor, material, back, turns):
    """A narrow end: slots, rust bands coming round the front corner, and a strip of stair windows towards `back`."""
    turn = (lambda a, e: (wall.width - e, wall.width - a)) if back else (lambda a, e: (a, e))
    rows, groups = [], []
    split = turn(10.0, wall.width)
    for k in range(storeys):
        low, high = FIRST + 0.95 + (GROUND + (k - 1) * floor if k else 0.3), storeys - 1 - k
        if high in turns and k:
            a, e = turn(0.0, 3.6)
            slot = turn(3.6, 4.05)
            rows.append((low, low + 1.38, [(a, e, RUST), (*slot, (1.0,))]))
            groups.append((min(a, slot[0]) + (0.12 if not back else 0), max(e, slot[1]) - (0.12 if back else 0), low, low + 1.38))
        else:
            rows.append((low, low + 1.38, [(*turn(2.3 + 0.5 * (k % 2), 2.75 + 0.5 * (k % 2)), (1.0,))]))
    front = turn(0.0, 10.0)
    skin(wall, *front, wall.bottom, wall.top, rows, material, GLASS, FRAME, line=LINES[material], length=4.4)
    for group in groups:
        rail(wall, *group, EDGE)
    white, rust = turn(10.0, 11.6), turn(11.6, wall.width)
    lows = [FIRST + 0.95 + (GROUND + (k - 1) * floor if k else 0.3) for k in range(storeys)]
    glass = turn(10.35, 11.25)
    skin(wall, *white, wall.bottom, wall.top, [(low, low + 1.9, [(*glass, (1.0,))]) for low in lows], WHITE, GLASS, FRAME, seam=99)
    slot = turn(12.5, 12.95)
    skin(wall, *rust, wall.bottom, wall.top, [(low, low + 0.9, [(*slot, (1.0,))]) for low in lows], RUST, GLASS, FRAME)


def build(b):
    b.ground = 0.0
    tall = b.block([(-371.9, -165.4), (-438.6, -165.4), (-438.6, -150.9), (-371.9, -150.9)], 35.81, parapet=0.35)
    short = b.block([(-366.0, -127.4), (-432.6, -127.4), (-432.6, -112.35), (-366.0, -112.35)], 24.65, parapet=0.35)
    link = b.block([(-408.3, -150.9), (-423.9, -150.9), (-423.9, -127.4), (-411.0, -127.4), (-411.0, -138.6), (-404.3, -138.6), (-404.3, -145.3), (-408.3, -145.3)], 7.4, parapet=0.3, material=EDGE)
    cafe = b.block([(-410.7, -103.8), (-410.7, -112.35), (-424.0, -112.35), (-424.0, -103.8)], 7.47, parapet=0.3, material=EDGE)
    lifts = [b.block([(-405.6, -157.0), (-409.4, -157.0), (-409.4, -151.6), (-405.6, -151.6)], 38.48, parapet=0.2),
             b.block([(-405.7, -121.0), (-409.3, -121.0), (-409.3, -126.7), (-405.7, -126.7)], 27.44, parapet=0.2)]
    for block, storeys, floor, colour, known in ((tall, 11, 2.82, LIGHT, {0: [(-1, 3)], 1: [], 2: [(0, 3), (9, 12)], 3: [], 4: [(-1, 4)]}),
                                                 (short, 7, 2.87, SILVER, {0: [(0, 2), (12, 17)], 1: [(-1, 6)], 2: [], 3: [(1, 3), (11, 14)], 4: [(-1, 0), (9, 11)], 5: [], 6: [(4, 6)]})):
        for wall in block.walls:
            if wall.width > 20:
                hidden = {(True, "S"): (14.5, 30.5), (False, "N"): (44.8, 58.0), (False, "S"): (8.4, 22.1)}.get((block is tall, wall.facing), (0, 0))
                side(wall, storeys, floor, colour, hidden, known if wall.facing == "S" else {})
            else:
                end(wall, storeys, floor, colour, wall.facing == "W", {k for k, spans in known.items() for first, _ in spans if first < 0})
        block.roof(ROOF, coping=EDGE)
        block.clutter(seed=storeys, count=9)
    for block in (link, cafe):
        for wall in block.walls:
            if wall.width < 3 or not b.visible(wall.cell):
                wall.cell.fill()
                continue
            foot, glass, edge = wall.cell.rows(FIRST + 0.1 - wall.bottom, 3.0, None)
            foot.fill()
            edge.fill(EDGE)
            doors = (block is link and wall.facing == "E" and wall.width > 11) or (block is cafe and wall.facing == "E")
            if doors:
                a, way, c = glass.cols(2.0, 3.4, None)
                way.doors(FRAME, GLASS, height=2.4)
                a.curtain(GLASS, FRAME, cols=1.5, rows=(2.4,), cap=0.07)
                c.curtain(GLASS, FRAME, cols=1.5, rows=(2.4,), cap=0.07)
            else:
                glass.curtain(GLASS, FRAME, cols=1.5, rows=(2.4,), cap=0.07)
        block.roof(ROOF, coping=EDGE)
    for block in lifts:
        for wall in block.walls:
            wall.cell.fill(EDGE)
        block.roof(ROOF, coping=EDGE)
    b.rest()
