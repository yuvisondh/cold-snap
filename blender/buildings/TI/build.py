"""Taylor Institute: slate metal planks between bronze fins, and a long glass box that sticks out over the doors at both ends."""
import math

SLATE, STEEL, BROWN, PALE, SNOW = "metal#4a4d52", "metal#5d5f62", "metal#68615a", "metal#85868a", "metal#c9cac6"
BRONZE, PANEL, WHITE, DARK, SOFFIT = "metal#7d6a4f", "metal#8f9092", "metal#dfe0de", "metal#2f3133", "metal#cdc6ba"
BAR = "metal#55646b"
GLASS, SKY, NIGHT, WOOD, ROOF = "glass#7f7a66", "glass#4d8fab", "glass#22303f", "wood#a9683a", "roof#d6d6d2"

NORTH, SOUTH, STRIP, FORUM, SPINE, UNDER = 11.0, 11.0, 10.35, 13.0, 14.2, 5.35
FLOOR = 6.0  # The upper storey starts here on the outside.
LENGTH, WIDE = 67.6, 10.0
FRONT, BACK = 10.0, 59.8  # Where the ground floor below the glass box starts and ends.
LAMP = "lamp#fff4e2"


def spot(s, t):
    """A plan point: s along the glass box from its south-west tip, t across it from its north-west side."""
    return -180.6 + 0.8698 * s + 0.4941 * t, -120.7 - 0.4941 * s + 0.8698 * t


def tone(b, *at):
    """Mostly slate planks, some brown or lighter ones, a few almost white."""
    k = b.chance(*at)
    return SLATE if k < 0.58 else STEEL if k < 0.74 else BROWN if k < 0.88 else PALE if k < 0.94 else SNOW


def planks(b, cell, key):
    if b.level:
        cell.fill(SLATE)
    elif cell.w > 0.3 and cell.h > 0.3:
        cell.panels(lambda i, j: tone(b, key, i, j, 3), 2.0, 0.36, gap=0.014, depth=0.02)
    else:
        cell.fill(SLATE)


def fins(b, wall, us, v0, v1, material=BRONZE, deep=0.28):
    for u in us:
        if b.level == 0 or (b.level == 1 and wall.width > 6):
            wall.post(v0, v1, [(u - 0.035, 0), (u - 0.035, deep), (u + 0.035, deep), (u + 0.035, 0)], material, edge=0.3, top=b.level == 0, bottom=b.level == 0)


def facade(b, wall, upper, lower, tall=()):
    """Two storeys of bays between fins: p is planks, W a tall window under a plain grey panel. `tall` lists bays with one window over both."""
    a, c, *_ = max(b.visible(wall.cell), key=lambda r: (r[1] - r[0]) * (r[3] - r[2]))
    ground = max(wall.ground(wall.width * t, 0.4) for t in (0.05, 0.5, 0.95))
    n, bay = len(upper), (c - a) / len(upper)
    left, field, right = wall.cell.cols(max(a, 0.001), None, max(wall.width - c, 0.001))
    left.fill()
    right.fill()
    foot, low, high, cap = field.rows(ground + 0.25 - wall.bottom, FLOOR - ground - 0.25, None, 0.22)
    foot.fill(DARK)
    cap.fill(PANEL)
    for k, (part, marks, sizes) in enumerate(((low, lower, (0.45, None, 1.45)), (high, upper, (0.05, None, 1.5)))):
        for i, cell in enumerate(part.cols(*["1x"] * n)):
            if i in tall:
                side, pane = cell.cols(0.85, None)
                planks(b, side, wall.width + i + k * 50)
                if k == 0:
                    sill, glass = pane.rows(0.6, None)
                    planks(b, sill, i)
                else:
                    glass, top = pane.rows(2.9, None)
                    planks(b, top, i + 9)
                glass.window(NIGHT, DARK, rows=2, bar=0.06, inset=0.06)
            elif marks[i] == "W":
                sill, glass, panel = cell.rows(*sizes)
                sill.fill(SLATE)
                panel.fill(PANEL)
                glass.window(GLASS, BRONZE, rows=(5, 2) if k == 0 else 1, bar=0.06, inset=0.08)
            else:
                planks(b, cell, wall.width + i + k * 50)
    fins(b, wall, [a + i * bay for i in range(n + 1)], ground + 0.25, wall.top - 0.02)


def glazed(b, wall, cell, foot, bay):
    """Full-height panes of the glass box: a tall row, a middle one, a thin one and a tall one at the top."""
    n = max(1, round(cell.w / bay))
    rows = (3.2, 1.9, 0.65, 3.1) if foot < 6 else 1
    cell.window(SKY, BAR, cols=n, rows=rows, bar=0.07, inset=0.0)
    if b.level == 0:
        for i in range(n + 1):
            u = cell.u0 + cell.w * i / n
            u = min(max(u, cell.u0 + 0.03), cell.u1 - 0.03)
            wall.box(u - 0.025, u + 0.025, cell.v0, cell.v1, 0.0, 0.07, BAR)


def quad(b, material, points, away):
    """One flat face through (s, t, height) points that looks away from the point `away`."""
    g = b.ground
    at = lambda p: (*spot(p[0], p[1]), p[2] + g)
    ring = [(x, y, z) for x, z, y in map(at, points)]
    x, z, y = at(away)
    u, v = [[ring[j][k] - ring[0][k] for k in range(3)] for j in (1, 2)]
    n = (u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0])
    uvs = [(p[1] if abs(points[0][1] - points[1][1]) > 0.5 or abs(points[1][1] - points[2][1]) > 0.5 else p[0], math.hypot(p[0] - points[0][0], p[2] - points[0][2])) for p in points]
    if sum(n[k] * (ring[0][k] - (x, y, z)[k]) for k in range(3)) < 0:
        ring, uvs = ring[::-1], uvs[::-1]
    b.mesh.face(material, ring, uvs, 0.2, 0.15, b.chance(points[0][0], points[0][1]), body=False)


def west_underside(b):
    """Seen from the doors: a strip of glass near the tip, then warm wood sloping down to the door head, with two lines of light."""
    top, low, s0, s1 = UNDER - 0.02, 3.5, 4.1, FRONT
    inside = (12, 5, 30)
    quad(b, NIGHT, [(0.35, 0.35, top), (0.35, 9.65, top), (3.9, 9.65, top), (3.9, 0.35, top)], inside)
    if b.level < 2:
        for i in range(7):
            t = 0.35 + i * 1.55
            quad(b, DARK, [(0.35, t - 0.04, top - 0.03), (0.35, t + 0.04, top - 0.03), (3.9, t + 0.04, top - 0.03), (3.9, t - 0.04, top - 0.03)], inside)
    n = 6 if b.level == 0 else 1
    at = lambda k: (s0 + (s1 - s0) * k, top + (low - top) * k)
    for i in range(n):
        for j in range(3 if b.level == 0 else 1):
            m = 3 if b.level == 0 else 1
            t0, t1 = 0.3 + 9.4 * i / n + 0.012, 0.3 + 9.4 * (i + 1) / n - 0.012
            (sa, ha), (sb, hb) = at(j / m + 0.004), at((j + 1) / m - 0.004)
            quad(b, WOOD, [(sa, t0, ha), (sa, t1, ha), (sb, t1, hb), (sb, t0, hb)], inside)
    quad(b, DARK, [(s0, 0.3, top + 0.01), (s0, 9.7, top + 0.01), (s1, 9.7, low + 0.02), (s1, 0.3, low + 0.02)], inside)
    for t in (0.3, 9.7):
        quad(b, WOOD, [(s0, t, top), (s1, t, top), (s1, t, low)], (8, 5, 5))
    if b.level < 2:
        for k, t0, t1 in ((0.2, 1.6, 9.0), (0.68, 1.6, 9.0)):
            (sa, ha), (sb, hb) = at(k), at(k + 0.022)
            quad(b, LAMP, [(sa, t0, ha - 0.025), (sa, t1, ha - 0.025), (sb, t1, hb - 0.025), (sb, t0, hb - 0.025)], inside)


def east_underside(b):
    """A leaning wood wall below the box, with leaning glass on both of its sides."""
    top, s0, s1 = UNDER - 0.02, BACK, BACK + 1.4
    low = -0.15
    middle = (BACK - 3, 5, 3)
    n = 6 if b.level == 0 else 1
    for i in range(n):
        t0, t1 = 0.25 + 9.5 * i / n + 0.012, 0.25 + 9.5 * (i + 1) / n - 0.012
        for j in range(3 if b.level == 0 else 1):
            m = 3 if b.level == 0 else 1
            ka, kb = j / m + 0.004, (j + 1) / m - 0.004
            quad(b, WOOD, [(s0 + 0.05 + (s1 - s0) * k, t, low + (top - low) * k) for k, t in ((ka, t0), (ka, t1), (kb, t1), (kb, t0))], middle)
    quad(b, DARK, [(s0 + 0.03, 0.25, low), (s0 + 0.03, 9.75, low), (s1 + 0.03, 9.75, top), (s1 + 0.03, 0.25, top)], middle)
    for t in (0.25, 9.75):
        quad(b, SKY, [(s0, t, low), (s0, t, top), (s1, t, top)], (BACK, 5, 3))
    if b.level < 2:
        for i in range(1, 6):
            t = 10 * i / 6
            quad(b, WHITE, [(s1 + 0.3, t - 0.04, top - 0.02), (s1 + 0.3, t + 0.04, top - 0.02), (67.3, t + 0.04, top - 0.02), (67.3, t - 0.04, top - 0.02)], (50, 5, 30))
        for t in (2.5, 7.5):
            quad(b, LAMP, [(s1 + 1.0, t, top - 0.025), (s1 + 1.0, t + 0.12, top - 0.025), (66.0, t + 0.12, top - 0.025), (66.0, t, top - 0.025)], (50, 5, 30))


def build(b):
    b.material = SLATE
    north = b.block([(-145.2, -162.0), (-175.4, -144.8), (-169.8, -135.0), (-178.2, -130.2), (-174.6, -124.0), (-136.0, -146.0)], NORTH, parapet=0.3)
    south = b.block([(-125.9, -140.4), (-155.0, -123.8), (-152.3, -119.6), (-135.2, -129.2), (-123.9, -109.6), (-112.2, -116.4)], SOUTH, parapet=0.3)
    strip = b.block([(-155.0, -123.8), (-161.4, -120.2), (-152.1, -103.9), (-150.6, -104.8), (-148.0, -100.2), (-149.4, -99.3), (-147.6, -96.1), (-140.9, -99.9), (-152.3, -119.6)], STRIP, parapet=0.3)
    forum = b.block([(-152.3, -119.6), (-140.8, -99.1), (-123.7, -108.8), (-135.2, -129.2)], FORUM, parapet=0.3)
    stair = b.block([(-138.7, -144.4), (-141.0, -148.2), (-143.9, -146.5), (-141.7, -142.7)], 13.1, parapet=0.2, material=PANEL)
    box = b.block([spot(0, 0), spot(0, WIDE), spot(LENGTH, WIDE), spot(LENGTH, 0)], SPINE, foot=UNDER, parapet=0.12, material=WHITE)
    hall = b.block([spot(FRONT, 0.25), spot(FRONT, 9.75), spot(BACK, 9.75), spot(BACK, 0.25)], UNDER)
    hall.roofed = True

    for wall in north.walls:
        if wall.width > 30:
            facade(b, wall, "ppWpWWppWpWppWWpWp", "pWWpWpWWppWWpWpWpp")
        elif wall.facing == "NE":
            facade(b, wall, "ppppWpWWpp", "pppppppppp")
        elif wall.facing == "SW" and wall.width > 10:
            facade(b, wall, "WWpWWp", "pppppp")
        elif wall.facing == "NW":
            facade(b, wall, "ppppp", "ppppp")
        elif wall.facing == "SW":
            # West corner: a dark curtain wall, seven panes wide, between two strips of planks.
            ground = wall.ground(3.5, 0.4)
            left, field, right = wall.cell.cols(1.15, None, 0.45)
            planks(b, left, 71)
            planks(b, right, 72)
            foot, glass, cap = field.rows(ground + 0.25 - wall.bottom, None, 0.3)
            foot.fill(DARK)
            cap.fill(PANEL)
            glass.window(NIGHT, DARK, cols=7, rows=(2.6, 2.7, 2.7, 2.6), bar=0.07, inset=0.05)
            fins(b, wall, [field.u0 + field.w * i / 7 for i in range(8)], ground + 0.25, NORTH - 0.02, DARK, 0.2)
        else:
            wall.cell.fill(SLATE)

    for wall in (*south.walls, *strip.walls):
        if b.share(wall.cell) < 0.4:
            wall.cell.fill(SLATE)
        elif wall.facing == "NE" and wall.width > 20:
            facade(b, wall, "pppWpWppWWpWpp", "WWWpWWpWppWWWp")
        elif wall.facing == "SW" and wall.width > 15:
            facade(b, wall, "pppppppppp", "pppppppppp", tall=(5, 6))
        elif wall.facing == "SE" and wall.width > 5 and b.share(wall.cell) > 0.5:
            n = max(3, round(wall.width / 1.95))
            facade(b, wall, "p" * n, "p" * n)
            if b.level < 2 and wall.width > 10:
                v = wall.ground(8, 0.4) + 0.05
                wall.box(7.0, 9.1, v, v + 2.3, 0.0, 0.05, DARK)
                wall.box(6.8, 9.3, v + 2.5, v + 2.62, 0.0, 0.9, BRONZE)
        elif wall.facing in ("SW", "NW", "SE") and b.share(wall.cell) > 0.5 and wall.width > 1:
            n = max(1, round(wall.width / 1.9))
            facade(b, wall, "p" * n, "p" * n)
        else:
            wall.cell.fill(SLATE)

    # Forum: a tall hall that rises a little above the roof around it; only its south-east side reaches the ground.
    for wall in forum.walls:
        if wall.facing == "SE":
            facade(b, wall, "p" * 10, "p" * 10)
        else:
            low, high = wall.cell.rows((STRIP if wall.facing == "SW" else SOUTH) + 0.02 - wall.bottom, None)
            low.fill()
            high.fill(PANEL)
    for wall in stair.walls:
        wall.cell.fill(PANEL)

    # The glass box: whole panes where it sticks out, a line of windows where it only rises above the roofs.
    for wall in box.walls:
        if wall.width < 11:
            glazed(b, wall, wall.cell, UNDER, 1.67)
        elif wall.facing == "NW":
            east, a, core, c, west = wall.cell.cols(16.35, 3.15, 3.55, None, 6.85)
            glazed(b, wall, east, UNDER, 1.5)
            glazed(b, wall, west, UNDER, 1.4)
            for part, v in ((a, NORTH), (c, NORTH), (core, 13.1)):
                low, high = part.rows(v + 0.02 - wall.bottom, None)
                low.fill()
                glazed(b, wall, high, v, 1.5) if part is not core else high.fill(WHITE)
        else:
            west, first, second, east = wall.cell.cols(16.3, 7.55, None, 10.35)
            glazed(b, wall, west, UNDER, 1.5)
            glazed(b, wall, east, UNDER, 1.5)
            for part, v in ((first, STRIP), (second, SOUTH)):
                low, high = part.rows(v + 0.02 - wall.bottom, None)
                low.fill()
                glazed(b, wall, high, v, 1.5)
        spans = ((0, wall.width),) if wall.width < 11 else ((0, 16.3), (wall.width - 6.8, wall.width)) if wall.facing == "NW" else ((0, 16.3), (wall.width - 10.3, wall.width))
        wall.box(0, wall.width, SPINE - 0.05, SPINE + 0.12, 0.0, 0.1, WHITE)
        for a, c in spans:
            wall.box(a, c, UNDER, UNDER + 0.14, 0.0, 0.1, WHITE)
    box.soffit(SOFFIT)
    west_underside(b)
    east_underside(b)

    # Ground floor below the box.
    for wall in hall.walls:
        if wall.facing == "SW" and wall.width > 8:
            ground = wall.ground(5, 0.4) + 0.03
            foot, front, over = wall.cell.rows(ground - wall.bottom, 3.5 - ground, None)
            foot.fill(DARK)
            over.fill(DARK)
            left, doors, right = front.cols(4.1, 2.0, None)
            for side, n in ((left, 3), (right, 2)):
                bench, glass = side.rows(0.5, None)
                bench.fill(PANEL)
                glass.window(NIGHT, WHITE, cols=n, rows=(2.4, 0.9), bar=0.06, inset=0.05)
            leaf, over = doors.rows(2.4, None)
            leaf.doors(PANEL, NIGHT)
            over.fill(DARK)
            if b.level < 2:
                wall.box(0.0, wall.width, ground + 2.45, ground + 2.55, 0.0, 0.06, WHITE)
                wall.box(0.6, 3.2, ground, ground + 0.5, 0.0, 0.5, PANEL)
                wall.box(6.8, 9.3, ground, ground + 0.5, 0.0, 0.5, PANEL)
                foot = wall.ground(3.6, 1.6)
                wall.box(3.5, 3.68, foot, foot + 1.25, 1.5, 1.68, PANEL, back=True)
                wall.box(3.54, 3.64, foot + 0.95, foot + 1.05, 1.68, 1.69, DARK)
                wall.sign("434", 5.1, ground + 3.12, 0.2, WHITE, d=0.02, align="CENTER")
                wall.sign("COLLEGIATE BLVD.", 5.1, ground + 2.9, 0.15, WHITE, d=0.02, align="CENTER")
                wall.sign("WEST ENTRANCE", 5.1, ground + 2.68, 0.15, WHITE, d=0.02, align="CENTER")
        elif wall.width > 20 and wall.facing in ("NW", "SE"):
            # Near the east end both sides are glass with a door; the short piece near the west doors is planks.
            if wall.facing == "NW":
                near, rest = wall.cell.cols(8.55, None)
            else:
                rest, near = wall.cell.cols(None, 2.45)
                piece, rest = rest.cols(6.35, None)
                planks(b, piece, 81)
            rest.fill()
            foot, low, high = near.rows(0.02 - wall.bottom, 2.55, None)
            foot.fill(DARK)
            n = max(2, round(near.w / 1.25))
            low.window(SKY, DARK, cols=n, bar=0.07, inset=0.05)
            high.window(SKY, WHITE, cols=n, bar=0.07, inset=0.05)
        else:
            wall.cell.fill(DARK)

    north.roof(ROOF, coping=PANEL)
    south.roof(ROOF, coping=PANEL)
    strip.roof(ROOF, coping=PANEL)
    forum.roof(ROOF, coping=PANEL)
    stair.roof(ROOF, coping=PANEL)
    box.roof(ROOF, coping=WHITE)
    b.unit(-157, -147, 3.0, 4.5, 2.0, 30)
    b.unit(-149, -152, 2.0, 2.6, 1.5, 30)
    b.unit(-124.5, -124, 2.6, 3.8, 1.8, 30)
    for x, z in ((-165, -142), (-152, -143), (-145, -155), (-129, -130), (-119, -120), (-141, -112), (-133, -116)):
        b.stack(x, z, 0.8, 0.16, PANEL, cone=False)
    b.rest()


VIEWS = {
    "west": ((-194, 1.7, -119), (-174, 5.5, -117)),
    "east": ((-97, 1.7, -133), (-119, 6, -141)),
    "sw": ((-190, 1.7, -88), (-160, 6, -115)),
    "nw": ((-190, 1.7, -165), (-160, 5, -150)),
    "se": ((-115, 1.7, -78), (-138, 6, -104)),
    "door": ((-181, 1.7, -112), (-171, 3, -121)),
    "air": ((-95, 45, -95), (-146, 6, -130)),
}
