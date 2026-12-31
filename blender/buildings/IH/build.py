"""International House: white bands wrap every floor of a bent Y. The strips between them alternate windows with flat
colour, orange above and yellow below, and a curved glass slot turns the inner corner. World heights."""
from kit import city
from kit.openings import doors_on
from kit.wall import PANE

WHITE, SLATE, ORANGE, YELLOW = "plastic#e3e4e2", "plastic#4b545b", "plastic#cf7f4e", "plastic#e0ad45"
GLASS, FRAME, ROOF = "glass#5a7074", "metal#c9cdcc", "gravel#c3c4c2"
BASE, TOP = 4.35, 23.04
SILLS = [5.75 + 3.1 * k for k in range(6)]
STRIP, OUT, BACK = 1.65, 0.15, -0.15  # Height of a strip, and how far the bands and strips stand before and behind the wall.
GROUP, PANEL = 4.8, 2.4


def group(wall, u, low, high, wide):
    """Two rooms side by side: a big pane and a narrow vent each, with a dark post between the vents."""
    d, chance = BACK, wall.b.chance
    if wall.b.level:
        for a, e in ((u, u + wide / 2), (u + wide / 2, u + wide)):
            wall.sheet(a, e, low, high, d + 0.03, GLASS, edge=PANE, dirt=(0.35, 0.1), rnd=chance(wall.points[0][0], a, low), uv=(a, low))
        return
    wall.sheet(u, u + wide, low, high, d + 0.015, FRAME)
    middle = u + wide / 2
    wall.sheet(middle - 0.17, middle + 0.17, low, high, d + 0.03, SLATE)
    for side in (-1, 1):
        far, near, vent = middle + side * wide / 2, middle + side * 0.75, middle + side * 0.17
        room = dict(edge=PANE, dirt=(0.35, 0.1), rnd=chance(wall.points[0][0], far, low), uv=(min(far, middle), low))
        a, e = sorted((far - side * 0.06, near + side * 0.03))
        wall.sheet(a, e, low + 0.06, high - 0.06, d + 0.03, GLASS, **room)
        a, e = sorted((near - side * 0.05, vent + side * 0.05))
        if chance(u, low, side) > 0.9:  # An open vent.
            wall.sheet(a, e, low + 0.1, high - 0.1, d + 0.03, "metal#20262b")
            wall.plate([(a, low + 0.1, d + 0.4), (e, low + 0.1, d + 0.4), (e, high - 0.1, d + 0.08), (a, high - 0.1, d + 0.08)], GLASS, both=True)
        else:
            wall.sheet(a, e, low + 0.1, high - 0.1, d + 0.03, GLASS, **room)
        for p in (far - side * 0.03, near):
            wall.post(low, high, [(p - 0.03, d), (p - 0.03, d + 0.08), (p + 0.03, d + 0.08), (p + 0.03, d)], FRAME)


def strips(wall, frames=(True, True), shift=0.0):
    """The six upper floors of a side. `frames` puts the white upright at the left and right end."""
    w, level = wall.width, wall.b.level
    wall.cell.used = True
    a, e = (1.0 if frames[0] else 0.16), w - (1.0 if frames[1] else 0.16)
    for k, low in enumerate(SILLS):
        high, last = low + STRIP, k == 5
        wall.sheet(a, e, low, high, BACK, SLATE)
        u = a + (0.35 if last else -(GROUP + PANEL) - (k // 3 * 2.6 + k % 2 * 0.5 + shift) % (GROUP + PANEL))
        while u < e:
            if last:  # The top floor has windows all along, close under the roof.
                if u + 3.0 < e:
                    group(wall, u, low + 0.12, high, 3.0)
                u += 3.5
                continue
            p, q = max(u, a), min(u + PANEL, e)
            if q - p > 0.1:
                wall.sheet(p, q, low, high, BACK + 0.04, ORANGE if k > 2 else YELLOW)
                for j in range(1, 3 if level == 0 else 0):
                    if p + 0.1 < u + j * PANEL / 3 < q - 0.1:
                        wall.sheet(u + j * PANEL / 3 - 0.008, u + j * PANEL / 3 + 0.008, low, high, BACK + 0.063, "metal#8a6a45", body=False)
            p, q = max(u + PANEL, a), min(u + PANEL + GROUP, e)
            if q - p > 2.0:
                group(wall, p, low, high, q - p)
            u += GROUP + PANEL
    for low, high in zip([BASE, *[s + STRIP for s in SILLS[:-1]]], SILLS):  # White bands with a sloping lower edge.
        lip, n = 0.18, max(1, int((e - a) / 3.0))
        wall.run(a, e, [(low, BACK), (low, 0.0), (low + lip, OUT), (high - 0.04, OUT), (high, BACK)], WHITE)
        for j in range(1, n if level == 0 else 0):
            u = a + j * (e - a) / n
            wall.sheet(u - 0.008, u + 0.008, low + lip, high - 0.05, OUT + 0.023, "metal#a9aba9", body=False)
    wall.sheet(a, e, SILLS[-1] + STRIP, wall.top, BACK, SLATE)
    wall.box(0.015, a, BASE, TOP, BACK, OUT, WHITE)
    wall.box(e, w - 0.015, BASE, TOP, BACK, OUT, WHITE)


def ground(wall):
    """The ground floor: dark metal and glass."""
    foot, row, top = wall.cell.rows(1.05 - wall.bottom, 2.9, None)
    foot.fill(SLATE)
    top.fill(SLATE)
    bay, doors = wall.width / max(1, round(wall.width / 5.0)), doors_on(wall)
    if wall.width < 4:
        row.fill(SLATE)
    elif doors:  # A window ends beside a public door.
        spans = [(bay * (i + 0.5) - 1.8, bay * (i + 0.5) + 1.8) for i in range(round(wall.width / bay))]
        for u, _ in doors:
            spans = [(a, e) for p, q in spans for a, e in ((p, min(q, u - 1.4)), (max(p, u + 1.4), q)) if e - a > 1]
        marks = [m for span in spans for m in span]
        for i, part in enumerate(row.cols(*[e - a for a, e in zip([0, *marks], marks)], None)):
            if i % 2:
                part.hole(part.w, 2.5, 0.2, SLATE).recess(0.12).window(GLASS, SLATE, cols=max(1, round(part.w / 1.2)))
            else:
                part.fill(SLATE)
    else:
        row.openings(bay, 3.6, 2.5, 0.2, GLASS, SLATE, recess=0.12, cols=3)


def curve(a, c, e, n):
    return [tuple((1 - t) ** 2 * p + 2 * t * (1 - t) * q + t * t * r for p, q, r in zip(a, c, e)) for t in (i / n for i in range(n + 1))]


def build(b):
    b.ground = 0.0
    bend = curve((-265.0, 194.45), (-266.46, 195.29), (-276.1, 192.7), 5)
    outline = [(-211.3, 179.2), (-218.7, 167.9), *bend, (-298.0, 186.9), (-300.6, 187.8), (-302.8, 195.5),
               (-278.9, 201.8), (-277.8, 200.5), (-272.0, 201.9), (-271.3, 205.7), (-265.4, 215.7), (-264.0, 216.0), (-267.2, 228.9), (-257.9, 231.4),
               (-250.6, 201.9)]
    upper = b.block(outline, TOP, foot=BASE, parapet=0.4, material=WHITE)
    # The west end stands on posts: OpenStreetMap has covered walks and bicycle stands below it.
    west = outline.index((-298.0, 186.9))
    lower = b.block([*outline[:west], (-282.0, 191.14), (-284.2, 200.41), *outline[west + 3:]], BASE, parapet=0.0, material=SLATE)
    base = b.block([(-277.9, 200.0), (-279.3, 203.2), (-265.6, 224.7), (-263.4, 215.7), (-264.7, 215.4), (-270.8, 205.8), (-271.6, 201.5)], 8.08, parapet=0.3, material=SLATE)
    porch = b.block([(-248.0, 226.0), (-254.0, 216.5), (-258.0, 230.6), (-249.5, 232.8)], 4.6, parapet=0.0, material=SLATE)
    lift = b.block([(-265.0, 209.1), (-268.3, 203.4), (-271.0, 205.0), (-267.8, 210.7)], 24.44, parapet=0.2, material=SLATE)
    stairs = b.block([(-270.7, 222.9), (-271.5, 226.0), (-266.4, 227.3), (-265.6, 224.3)], 22.33, parapet=0.3, material=WHITE)
    canopy = b.block([(-243.1, 235.0), (-254.4, 215.7), (-258.4, 231.3)], 5.12, foot=4.6, parapet=0.0, material=WHITE)
    lower.roofed = porch.roofed = True
    curved = lambda wall: -276.2 < wall.at(wall.width / 2, 0)[0] < -264.9 and wall.at(0, 0)[2] < 196
    for wall in upper.walls:
        if curved(wall):  # The glass slot: thin dark floors and upright panes.
            for k, floor in enumerate(wall.cell.rows(1.4, *[3.1] * 5, None)):
                band, glass = floor.rows(0.35, None)
                band.fill(SLATE)
                glass.curtain(GLASS, FRAME, cols=1.1, rows=(0.8,) if k else (), cap=0.06, out=0.06, room=2)
        elif wall.width > 9:
            strips(wall, frames=(wall.facing != "N", wall.facing != "NW") if wall.width > 20 else (False, False), shift=0.13 * wall.width)
        elif wall.width > 4.5:  # The ends of the wings: white, with small slots.
            foot, *floors, top = wall.cell.rows(SILLS[0] - BASE - 0.2, *[3.1] * 5, None)
            foot.fill()
            top.fill()
            for floor in floors:
                floor.openings(floor.w, 0.7, 1.5, 0.3, GLASS, SLATE, recess=0.1)
        else:
            wall.cell.fill()
    for wall in lower.walls:
        if curved(wall):
            foot, glass = wall.cell.rows(1.0 - wall.bottom, None)
            foot.fill(SLATE)
            glass.curtain(GLASS, FRAME, cols=1.1, rows=(2.5,), cap=0.06, out=0.06, room=2)
        else:
            ground(wall)
    upper.soffit(WHITE)
    for x, z in ((-297.3, 187.6), (-292.4, 188.9), (-287.4, 190.2), (-301.5, 195.3), (-296.0, 196.8), (-290.5, 198.2)):
        post = b.place(x, z, "N", y=0)
        post.pillar(0, 0, post.ground(0, 0) - 0.3, BASE, 0.5, WHITE)
    for wall in base.walls:
        if wall.width > 20:
            foot, glass, top = wall.cell.rows(1.05 - wall.bottom, 6.2, None)
            foot.fill()
            top.fill(WHITE)
            glass.curtain(GLASS, SLATE, cols=1.5, rows=(2.9, 3.4), cap=0.08)
        else:
            wall.cell.fill()
    for wall in porch.walls:
        ground(wall)
    canopy.soffit(WHITE)
    canopy.roof(ROOF)
    out = b.place(-246.0, 231.8, "E", y=0)
    out.pillar(0, 0, out.ground(0, 0), 4.6, 0.35, WHITE)
    for wall in stairs.walls:
        if wall.facing in ("S", "SW") and wall.width > 4:
            a, glass, c = wall.cell.cols(1.4, 2.4, None)
            a.fill(WHITE)
            c.fill(ORANGE)
            foot, pane, top = glass.rows(1.2 - wall.bottom, 19.4, None)
            foot.fill()
            top.fill()
            pane.recess(0.12, WHITE).window(GLASS, FRAME, cols=2, rows=12, bar=0.07, inset=0)
        else:
            wall.cell.fill()
    for wall in lift.walls:
        wall.cell.fill()
    # The white roof edge stands out over the top windows and follows the bend.
    line = city.offset(upper.outline, -0.45)
    ring, low, high = city.offset(upper.outline, 0.5), 23.15, 23.85
    b.slabs.append((ring, TOP))
    for (p, q), (r, s) in zip(zip(line, line[1:] + line[:1]), zip(ring, ring[1:] + ring[:1])):
        n = ((s[0] - r[0]) ** 2 + (s[1] - r[1]) ** 2) ** 0.5
        spot = lambda t, h: (t[0], h, t[1])
        b.mesh.face(WHITE, (spot(r, low), spot(s, low), spot(s, high), spot(r, high)), ((0, low), (n, low), (n, high), (0, high)), 0.0, 0.15)
        b.mesh.face(WHITE, (spot(p, low), spot(q, low), spot(s, low), spot(r, low)), ((0, 0), (n, 0), (n, 1), (0, 1)), 0.0, 0.1)
        b.mesh.face(WHITE, (spot(r, high), spot(s, high), spot(q, high), spot(p, high)), ((0, 0), (n, 0), (n, 1), (0, 1)), 0.0, 0.1)
        b.mesh.face(WHITE, (spot(q, TOP), spot(p, TOP), spot(p, high), spot(q, high)), ((0, 0), (n, 0), (n, 0.8), (0, 0.8)), 0.0, 0.1)
    for block in (upper, base, lift, stairs):
        block.roof(ROOF, coping=WHITE)
    upper.clutter(seed=6, count=12)
    b.rest()
