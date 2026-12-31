"""Science B: a buff precast tower with pointed upright ribs and narrow windows scattered singly and in pairs, on a low
podium of red-brown brick lecture rooms with pale caps."""

GLASS, FRONT, FRAME = "glass#46525a", "glass#3c4a50", "metal#4a4541"
BUFF, CAP, BRICK = "precast#d8cbb0", "precast#c9bfae", "brick#85584b"
WHITE, STEEL, ROOF, TAN = "metal#dcdad3", "metal#a3adb5", "gravel#9aa0a3", "gravel#b3a48e"
EDGE, SOFFIT, SHADE = "precast#b3afad", "metal#8a7461", "metal#c9c5b8"
JOINT = 1.4  # Upright joints in the brick, counted in the photo of the front.
FLOOR = 2.7  # World height that everything counts from: the forecourt at the main doors.
FOOT = 6.45  # The podium's roof, where the ribs start.
PITCH, LOW = 4.17, 8.2  # Between window rows, and the middle of the lowest row.
BAND = 28.05  # Ribs end here, under the plain band at the top.

# Which gaps between ribs hold a window, counted from the left: in the odd rows (from the top), and in the even rows.
LONG = ((1, 4, 5, 8, 11, 12, 15, 18, 19, 21, 22, 25, 28, 29, 32, 35, 36, 39), (3, 6, 7, 10, 13, 14, 17, 20, 23, 24, 27, 30, 31, 34, 37, 38))
SHORT = ((6, 9, 11, 13, 16), (5, 8, 10, 12, 14, 17))


def block(b, points, top, parapet=0.35, material=BRICK, foot=None):
    return b.block(points, top - FLOOR, foot, parapet, material)


def ribbed(b, wall):
    """One side of the tower: precast panels between pointed ribs, five rows of narrow windows, a band on top."""
    if wall.width > 40:
        count, rows = 41, LONG
    elif wall.width > 15:
        count, rows = 21, SHORT
    else:  # The notches at the corners have windows on every storey.
        count = max(2, round(wall.width / 1.2))
        rows = [(0, 1) if wall.facing in "NS" else (1,)] * 2
    wide = wall.width / count
    base, shaft, band = wall.cell.rows(FOOT - FLOOR - wall.bottom, BAND - FOOT, None)
    base.fill(BRICK)
    band.raised(0.27, BUFF).fill(BUFF)
    sizes, v = [], shaft.v0
    for k in range(5):
        sill = LOW + PITCH * k - 1.0 - FLOOR
        sizes += [sill - v, 2.0]
        v = sill + 2.0
    strips = shaft.rows(*sizes, None)
    for strip in strips[::2]:
        plain(b, strip, wide)
    for k, strip in enumerate(strips[1::2]):
        spots, parts, at = rows[k % 2], [], 0
        for spot in (*spots, count):
            if spot > at:
                parts.append((spot - at, False))
            if spot < count:
                parts.append((1, True))
            at = spot + 1
        for cell, (_, opening) in zip(strip.cols(*[n * wide for n, _ in parts[:-1]], None), parts):
            if not opening:
                plain(b, cell, wide)
                continue
            side = (cell.w - 0.76) / 2
            left, pane, right = cell.cols(side, None, side)
            left.fill(BUFF)
            right.fill(BUFF)
            if b.level:
                pane.glass(GLASS)
            else:
                inner, pick = pane.recess(0.22, BUFF, slope=0.03), b.chance(cell.u0, cell.v0, wall.points[0][0])
                inner.window(GLASS, FRAME, cols=1, bar=0.05, inset=0.02)
                if pick < 0.35:  # Blinds let down to different heights.
                    wall.sheet(inner.u0 + 0.05, inner.u1 - 0.05, inner.v0 + 0.05 + 4 * pick, inner.v1 - 0.05, inner.d - 0.008, SHADE, body=False)
    for i in range(count + 1 if b.level < 2 else 0):
        u = min(max(i * wide, 0.18), wall.width - 0.18)
        wall.post(FOOT - FLOOR, BAND - FLOOR, [(u - 0.16, 0), (u - 0.03, 0.27), (u + 0.03, 0.27), (u + 0.16, 0)], BUFF, [0.1, 0.8, 0.8, 0.1], 0.25, b.chance(i, wall.points[0][0]), top=False, bottom=False)


def plain(b, cell, wide):
    if b.level:
        cell.fill(BUFF)
    else:
        cell.panels(BUFF, wide, 2.17, gap=0.012, depth=0.025)


def capped(wall):
    """A pale cap, a little proud of the wall. Returns the part below it, still to be filled."""
    lower, edge = wall.cell.rows(None, 0.62)
    edge.raised(0.12, CAP).fill(CAP)
    return lower


def floor_of(wall, *spots):
    return max(wall.ground(wall.width * t) for t in spots or (0.03, 0.35, 0.65, 0.97)) + 0.04


def glazed(cell, floor, doors=None, depth=0.35, frame=FRAME):
    """Dark glass set back from the wall. `doors` is where a pair of doors starts, from the left."""
    wall, near = cell.wall, cell.wall.b.level == 0
    below, glass = cell.rows(max(0.05, floor - cell.v0), None)
    below.fill(CAP if near else None)
    inner = glass.recess(depth, FRAME)
    if near and depth > 0.5:
        wall.downlights(glass.u0 + 0.4, glass.u1 - 0.4, -depth + 0.1, 0.0, glass.v1 - 0.002, 2.4, 0.18)
    if doors is None:
        return inner.curtain(FRONT, frame, cols=1.5, rows=(2.4,), out=0.1, plate=True)
    if near and not glass.hidden:  # A card reader beside the glass.
        wall.box(glass.u1 + 0.16, glass.u1 + 0.24, floor + 1.05, floor + 1.18, 0, 0.03, FRAME)
    left, pair, right = inner.cols(doors, 2.4, None)
    if pair.h > 2.8:
        pair, above = pair.rows(2.4, None)
        above.curtain(FRONT, frame, cols=1.2, out=0.1, plate=True)
    pair.doors(frame, FRONT)
    if near and not glass.hidden:  # A flat slab in front, where the ground dips at the wall.
        wall.box(glass.u0 + doors - 0.3, glass.u0 + doors + 2.7, floor - 0.3, floor - 0.005, 0, 0.7, CAP)
    for part in (left, right):
        part.curtain(FRONT, frame, cols=1.5, rows=(2.4,), out=0.1, plate=True)


def between(cell, left, right, material=BRICK):
    """Brick on both sides; returns the middle."""
    start, middle, end = cell.cols(left, None, right)
    for part in (start, end):
        if part.w > 1.5:
            part.brick(material, joint=JOINT)
        else:
            part.fill(material)
    return middle


def entrance(b, wall):
    """The main front: a grey roof plate with a brown board ceiling, dark posts before every second bar of pale glazing
    set well back, and white doors between side lights at the right."""
    floor = floor_of(wall)
    lower, edge = wall.cell.rows(None, 0.62)
    edge.raised(0.5, EDGE).fill(EDGE)
    middle = between(lower, 0.4, 0.5)
    below, open_ = middle.rows(max(0.05, floor - middle.v0), None)
    below.fill(CAP if b.level == 0 else None)
    inner = open_.recess(1.25, "precast#a9a59c")
    glass, pier, start, one, two, end = inner.cols(None, 0.75, 0.85, 1.75, 1.75, 0.85)
    pier.raised(1.1, BRICK).fill(BRICK)
    count = round(glass.w / 1.17)
    glass.curtain(FRONT, WHITE, cols=1.17, cap=0.09, out=0.12, plate=True)
    for part in (one, two):
        part.doors(WHITE, FRONT)
    for part in (start, end):
        part.curtain(FRONT, WHITE, cols=1.0, rows=(2.25,), cap=0.08, out=0.1, plate=True)
    top = lower.v1 - 0.05 if b.level == 0 else lower.v1
    for i in range(1, count, 2):
        u = glass.u0 + i * glass.w / count
        wall.box(u - 0.1, u + 0.1, floor - 0.1, top, -0.4, -0.2, FRAME)
        if b.level == 0:
            wall.box(u - 0.17, u + 0.17, top - 0.1, top, -0.47, -0.13, FRAME)
    if b.level == 0:
        for i in range(6):  # The boards.
            d = -1.25 + 0.28 * i
            wall.run(middle.u0, middle.u1, [(top, d), (top, d + 0.27)], SOFFIT, rnd=b.chance(i))
            wall.run(middle.u0, middle.u1, [(top, d + 0.27), (top, d + 0.28)], SOFFIT, dirt=1.0)
        wall.run(middle.u0, middle.u1, [(top, 0.43), (lower.v1, 0.43)], SOFFIT)
        wall.box(wall.width - 0.4, wall.width - 0.12, floor + 1.75, floor + 1.9, 0, 0.1, WHITE)
    for i in range(6):  # Round lights in the ceiling.
        u = 1.6 + i * (wall.width - 3.0) / 5
        if b.level == 0:
            wall.downlights(u - 0.5, u + 0.5, -1.0, -0.2, top, 1.2, 0.22)
        else:
            wall.light(u, top - 0.01, -0.62, 0.24, 0.24)


def build(b):
    b.ground, b.material = FLOOR, BRICK
    tower = block(b, [(-55.3, -146.7), (-3.3, -145.8), (-3.3, -149.7), (-0.9, -149.7), (-0.5, -172.2), (-3.2, -172.3), (-3.2, -175.8), (-55.6, -175.5), (-55.6, -172.4), (-58.8, -172.3), (-59.1, -150.0), (-55.3, -150.0)], 28.6, 0.74, BUFF)
    podium = block(b, [(-62.0, -141.4), (-31.0, -138.0), (-32.5, -133.2), (-27.6, -131.7), (-24.0, -130.4), (-8.3, -135.7), (-8.3, -137.5), (3.6, -137.5), (3.6, -135.9), (20.4, -135.7), (22.9, -131.2), (27.7, -134.0), (19.6, -148.1),
                       (17.4, -147.4), (16.89, -150.66), (10.0, -156.0), (-1.4, -156.0), (-1.4, -149.2), (-4.0, -147.0), (-55.0, -148.0), (-59.2, -152.2), (-62.3, -150.7)], FOOT)
    spine = block(b, [(-1.0, -152.0), (11.1, -152.0), (11.1, -163.6), (10.3, -175.0), (10.4, -178.8), (11.1, -189.5), (11.2, -192.9), (12.0, -204.4), (12.5, -206.2), (-9.5, -206.4), (-9.9, -175.6), (-3.4, -175.6), (-3.4, -172.0), (-0.9, -172.0)], FOOT)
    rooms = [block(b, points, 7.2) for points in (
        [(4.0, -194.7), (11.2, -192.8), (15.9, -192.6), (17.2, -202.7), (12.0, -204.4), (4.9, -204.6)], [(2.9, -178.8), (15.1, -178.5), (15.3, -189.2), (3.2, -189.5)],
        [(2.7, -164.1), (10.9, -163.7), (15.3, -164.8), (14.9, -174.7), (10.4, -175.1), (2.8, -174.1)], [(5.3, -149.1), (11.7, -149.0), (17.2, -150.7), (15.6, -160.7), (11.1, -160.6), (3.9, -159.0)],
        [(-10.5, -137.0), (3.7, -136.7), (3.8, -144.0), (-9.5, -144.1), (-12.5, -142.5)], [(-16.4, -181.6), (-0.2, -181.2), (0.0, -199.8), (-16.4, -200.1), (-16.5, -194.2), (-18.9, -194.3), (-18.9, -187.0), (-16.4, -186.9)])]
    rooms.append(block(b, [(-60.8, -126.8), (-55.0, -125.5), (-36.4, -122.2), (-31.0, -138.4), (-44.0, -141.8), (-61.0, -143.3)], 7.78))
    lobby = block(b, [(-55.2, -121.6), (-37.8, -118.6), (-32.8, -116.4), (-27.6, -131.7), (-33.0, -133.2), (-37.5, -124.0), (-55.2, -127.0)], 5.95)
    rooms.append(block(b, [(-62.3, -122.9), (-55.0, -121.6), (-55.0, -127.0), (-60.8, -127.0), (-61.3, -123.4)], 7.0))
    rooms.append(block(b, [(-59.9, -171.8), (-55.4, -172.2), (-55.4, -175.6), (-59.9, -175.7)], 7.7))
    plants = [block(b, points, top, 0.08, STEEL, tower.top) for points, top in (
        ([(-56.3, -168.8), (-56.4, -160.4), (-51.5, -160.2), (-51.4, -158.5), (-30.6, -158.0), (-30.5, -152.3), (-24.9, -152.2), (-24.8, -163.0), (-51.0, -163.5), (-51.0, -168.7)], 31.45),
        ([(-22.4, -158.3), (-7.2, -158.0), (-7.2, -159.9), (-2.4, -159.9), (-2.4, -162.6), (-22.4, -163.0)], 31.45), ([(-42.0, -166.4), (-50.8, -166.4), (-51.0, -163.2), (-26.9, -162.7), (-26.7, -173.2), (-42.0, -173.2)], 30.0),
        ([(-26.9, -169.8), (-23.2, -169.7), (-23.2, -166.6), (-13.4, -166.6), (-13.4, -172.7), (-26.9, -172.4)], 29.6), ([(-43.4, -152.6), (-31.8, -152.4), (-31.4, -158.3), (-43.2, -158.8)], 30.8))]

    for wall in podium.walls:
        x, z = wall.points[0]
        if wall.facing in ("S", "SE") and abs(x + 24.0) < 0.1:
            entrance(b, wall)
        elif wall.facing == "S" and x > 3 and wall.width > 12:  # The side door, right of the lecture room.
            glazed(between(capped(wall), 3.4, 6.4), floor_of(wall, 0.3, 0.5), 2.25, 0.9)
        elif wall.facing == "W" and wall.width > 6 and x < -60:
            glazed(between(capped(wall), 2.0, 2.2), floor_of(wall, 0.4, 0.6), 1.12, 0.6)
        elif wall.facing == "E" and 2.5 < wall.width < 4:
            glazed(between(capped(wall), 0.3, 0.3), floor_of(wall), 0.1, 0.2)
        elif wall.facing in ("NE", "E") and wall.width > 12:
            glazed(between(capped(wall), 3.0, 3.0), floor_of(wall) + 0.4)
        else:
            capped(wall).fill()
    # The court at the east corner lies lower than the survey says, so both walls go on down there.
    east = next(i for i, w in enumerate(podium.walls) if w.facing == "NE" and w.width > 12)
    for wall, u0, u1 in ((podium.walls[east - 1], podium.walls[east - 1].width - 1, podium.walls[east - 1].width), (podium.walls[east], 0, 4.4)):
        b.wall([wall.at(u, 0)[::2] for u in (u0, u1)], -6.1, wall.bottom, BRICK).cell.fill()
    for wall in spine.walls:
        lower = capped(wall)
        if wall.facing == "E" and wall.width > 2.5:  # Glass in the gaps between the lecture rooms.
            glazed(lower, floor_of(wall) + 0.35, None, 0.1)
        elif wall.facing == "W" and wall.width > 20:  # Two doors, north and south of the big lecture room.
            north, middle, south = lower.cols(5.9, None, 5.6)
            middle.fill()
            for part, slide in ((north, 0.58), (south, -0.37)):  # Onto the holes in data/osm/openings.json.
                inside = between(part, 0.5, 0.5)
                glazed(inside, max(wall.ground(part.u0 + 1), wall.ground(part.u1 - 1)) + 0.04, (inside.w - 2.4) / 2 + slide, 0.3)
        else:
            lower.brick(BRICK, joint=JOINT)
    for wall in lobby.walls:
        lower = capped(wall)
        if wall.facing == "E" and wall.width > 10:
            glazed(between(lower, 0.6, 2.4), floor_of(wall, 0.05, 0.2, 0.5), 0.9, 0.6)
        elif wall.facing == "S" and wall.width > 10:
            glazed(between(lower, 2.0, 2.0), floor_of(wall) + 0.5)
        else:
            lower.fill()
    for room in rooms:
        for wall in room.walls:
            capped(wall).brick(BRICK, joint=JOINT)
            if room is rooms[4] and wall.facing == "S" and b.level < 2:  # The name, on a dark board.
                v = wall.top - 1.35
                wall.box(2.8, 6.6, v, v + 0.46, 0, 0.05, FRAME)
                wall.sign("SCIENCE B", 3.1, v + 0.1, 0.26, WHITE, d=0.075)
                if b.level == 0:  # A small camera under the board.
                    wall.box(2.55, 2.67, v - 0.5, v - 0.38, 0, 0.2, WHITE, bevel=0.01, back=True)
    for wall in tower.walls:
        ribbed(b, wall)
    for plant in plants:
        for wall in plant.walls:
            for i, cell in enumerate(wall.cell.bays(4.0)):
                if i % 3 == 1 and cell.w > 2.5 and cell.h > 2.2 and b.level == 0:
                    cell.hole(cell.w - 0.8, cell.h - 1.2, 0.6).louvres(STEEL, pitch=0.16)
                else:
                    cell.panels(STEEL, 1.0, 5.0, gap=0.012, depth=0.025)
        plant.roof(ROOF)
    # Roofs: the tower's lies sunk behind a high rim, with stacks along the plant rooms.
    tower.roof(ROOF, coping=CAP, thick=0.8)
    for part in (podium, spine, lobby, *rooms):
        part.material = CAP  # The walls already carry the cap, so the roof only closes its top.
        part.roof(TAN)
    for x, z, high, wide in ((-49.0, -161.5, 2.2, 0.35), (-46.6, -161.4, 1.8, 0.35), (-44.0, -161.2, 2.6, 0.3), (-28.0, -156.0, 2.0, 0.4), (-13.0, -161.0, 1.6, 0.3), (-10.8, -161.0, 2.2, 0.3), (-36.0, -168.0, 1.4, 0.3)):
        b.stack(x, z, high, wide)
    for x, z, w, l, h in ((-18.0, -153.0, 2.0, 3.0, 1.4), (-10.0, -168.0, 1.8, 2.6, 1.3), (-53.0, -153.0, 2.0, 2.6, 1.4)):
        b.unit(x, z, w, l, h, y=tower.top)
    podium.clutter(seed=3, count=8, keep=1.5)
    rooms[6].clutter(seed=4, count=5, keep=2.0)
    rooms[5].clutter(seed=5, count=4, keep=2.0)
    spine.clutter(seed=6, count=5, keep=1.5)
