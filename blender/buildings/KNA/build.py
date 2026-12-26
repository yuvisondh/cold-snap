"""Kinesiology A: a dark ribbed wedge that leans over a glazed corridor, a brick gym with a set-back metal band,
and the entrance under three white barrel vaults on square columns."""
import math

WHITE, TRIM, CREAM = "precast#dedbd1", "metal#dfe1e0", "precast#d3cab4"
PRECAST, ROUGH, BRICK = "precast#cfc9ba", "precast#bdb5a4", "brick#745747"
DARK, RIB, BAND, BANDRIB = "metal#5f564d", "metal#6d6359", "metal#98a3ad", "metal#a9b3bc"
PAINT, ORANGE, BLACK = "metal#e6e5e0", "metal#cf6547", "metal#33353a"
GLASS, TINT = "glass#46525a", "glass#39434a"
GREY, TAN = "gravel#b4b5b5", "gravel#b3a498"

GROUND = 1.76
# Corners of the wedge as (x, z): where its walls start, and the four corners of the sloping roof with heights.
FOOT = [(-336.9, 91.0), (-311.2, 136.1), (-277.7, 115.8), (-303.4, 72.4)]
TOP = [(-331.7, 17.84, 92.2), (-310.4, 7.5, 136.0), (-277.6, 7.5, 117.0), (-304.3, 17.84, 76.5)]
FOOT_UP = 3.3
# The low wing around its court, in two halves.
COURT = [(-261.8, 56.0), (-265.6, 49.3), (-244.7, 37.4), (-240.9, 44.1)]
NORTH = [(-265.8, 55.3), *COURT, (-237.8, 48.7), (-236.7, 47.2), (-232.3, 50.6), (-227.0, 42.3), (-228.4, 41.2), (-240.2, 20.4),
         (-256.1, 29.5), (-262.7, 17.7), (-295.7, 36.5), (-288.8, 48.5), (-274.3, 40.3)]
SOUTH = [(-265.8, 55.3), COURT[0], COURT[3], (-237.8, 48.7), (-236.5, 50.9), (-243.0, 54.6), (-232.7, 72.7), (-225.8, 68.9), (-215.2, 88.4),
         (-269.7, 119.4), (-269.2, 120.2), (-273.7, 122.7), (-288.6, 96.5), (-256.0, 78.0), (-268.2, 56.6)]
VAULTS = [(-243.0, 54.6), (-236.5, 50.9), (-226.2, 68.7), (-232.7, 72.7)]
LANE = [(-339.1, 92.1), (-336.8, 90.8), (-311.2, 136.1), (-299.9, 153.5), (-291.0, 169.6), (-288.8, 170.2), (-287.2, 169.3), (-283.9, 170.3),
        (-282.9, 172.0), (-283.8, 175.2), (-285.5, 176.1), (-288.8, 175.2), (-289.8, 173.6), (-293.4, 172.4)]

sub = lambda p, q: tuple(a - b for a, b in zip(p, q))
add = lambda p, q, k=1.0: tuple(a + b * k for a, b in zip(p, q))
dot = lambda p, q: sum(a * b for a, b in zip(p, q))
cross = lambda p, q: (p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0])
unit = lambda p: tuple(a / math.sqrt(dot(p, p)) for a in p)
mix = lambda p, q, t: tuple(a + (b - a) * t for a, b in zip(p, q))


def skin(b, corners, material, rib=None, step=0.75, lift=0.0, size=0.05):
    """A sloping sheet with four corners (x, height, z), anticlockwise from outside, first edge at the foot. `rib`
    adds upright ribs of that material close up."""
    world = [(x, b.ground + y, z) for x, y, z in corners]
    along = unit(sub(world[1], world[0]))
    normal = unit(cross(along, sub(world[2], world[0])))
    up = cross(normal, along)
    world = [add(p, normal, lift) for p in world]
    flat = [(dot(sub(p, world[0]), along), dot(sub(p, world[0]), up)) for p in world]
    b.mesh.face(material, world, flat, 0.0, 0.25, b.chance(corners[0][0], lift), None, True)
    if not rib or b.level:
        return
    low, high = min(p[0] for p in flat), max(p[0] for p in flat)
    for i in range(1, math.ceil((high - low) / step)):
        u, ends = low + i * step, []
        for (p, f), (q, g) in zip(zip(world, flat), zip(world[1:] + world[:1], flat[1:] + flat[:1])):
            if (f[0] - u) * (g[0] - u) < 0:
                ends.append(mix(p, q, (u - f[0]) / (g[0] - f[0])))
        if len(ends) < 2 or math.dist(*ends) < 0.3:
            continue
        p, q = sorted(ends, key=lambda p: dot(p, up))
        long = math.dist(p, q)
        rows = [(-size / 2, 0.0), (-size / 2, size), (size / 2, size), (size / 2, 0.0)]
        for (ua, da), (ub, db) in zip(rows, rows[1:]):
            b.mesh.face(rib, [add(add(e, along, u), normal, d) for e, u, d in ((p, ua, da), (p, ub, db), (q, ub, db), (q, ua, da))],
                        ((0, 0), (size, 0), (size, long), (0, long)), 0.5, 0.2)


def wedge(b):
    foot = [(x, FOOT_UP, z) for x, z in FOOT]
    for i in range(4):
        j = (i + 1) % 4
        skin(b, [foot[i], foot[j], TOP[j], TOP[i]], DARK, RIB)
    skin(b, [TOP[1], TOP[2], TOP[3], TOP[0]], DARK, RIB, step=1.0, size=0.04)
    # The painted band along the lane side of the roof, wide at the top and narrow further down.
    low, high, across = TOP[1], TOP[0], [unit(sub(TOP[2], TOP[1])), unit(sub(TOP[3], TOP[0]))]
    for t0, t1, start, wide, material in ((0.0, 0.17, 0.0, 4.2, PAINT), (0.17, 0.53, 0.0, 4.2, ORANGE), (0.53, 0.7, 0.0, 2.1, PAINT), (0.7, 0.88, 0.0, 1.5, ORANGE)):
        ends = []
        for t in (t1, t0):
            p, way = mix(high, low, t), mix(across[1], across[0], t)
            ends += [add(p, way, start + 0.15), add(p, way, start + wide)]
        skin(b, [ends[0], ends[1], ends[3], ends[2]], material, lift=0.07)
    # White flashing around the roof, wide where it meets the flat roof below.
    p, q, across = TOP[1], TOP[2], unit(sub(TOP[0], TOP[1]))
    skin(b, [p, q, add(q, across, 1.1), add(p, across, 1.1)], TRIM, lift=0.085)
    if b.level < 2:
        for p, q in zip(TOP, TOP[1:] + TOP[:1]):
            b.tube([(x, y + b.ground, z) for x, y, z in (p, q)], 0.13, TRIM)
    # The flat roofs next door run up to the leaning walls.
    for (i, j), height in (((3, 0), 7.42), ((2, 3), 7.42)):
        a, c = FOOT[i], FOOT[j]
        share = (height - FOOT_UP) / (TOP[i][1] - FOOT_UP), (height - FOOT_UP) / (TOP[j][1] - FOOT_UP)
        inner = [mix(FOOT[k], (TOP[k][0], TOP[k][2]), min(1, s) + 0.05) for k, s in ((j, share[1]), (i, share[0]))]
        if i == 2:  # Only as far as the gym block reaches.
            a, inner[1] = mix(c, a, 0.56), mix(inner[0], inner[1], 0.56)
        b.flat([a, c, *inner], height, GREY)


def lane(b, block):
    """The glazed corridor under the wedge, along the lane to the Oval."""
    for wall in block.walls:
        if wall.width < 1.2:
            wall.cell.fill()
            continue
        base, low, beam, high, edge = wall.cell.rows(0.35 - wall.bottom, 0.75, 0.22, None, 0.45)
        base.fill(ROUGH)
        low.curtain(TINT, BLACK, cols=1.5, cap=0.05, out=0.05)
        beam.raised(0.1).fill(TRIM)
        high.curtain(TINT, BLACK, cols=1.5, cap=0.05, out=0.05)
        edge.fill(TRIM)
        wall.box(0, wall.width, wall.top - 0.45, wall.top, 0, 0.35, TRIM, bevel=0.02)
    block.roof("gravel#a5a7a8", coping=TRIM, inside=TRIM)


def vaults(b, block):
    """Three shallow barrel vaults over the entrance. They reach past the glass and stand on square columns."""
    spring, rise, out, thick = block.top, 1.28, 1.7, 0.26
    front = max(block.side("NE"), key=lambda w: w.width)
    wide, deep = front.width / 3, 7.5
    n = (12, 6, 3)[b.level]
    arc = lambda i, k, r=0.0: ((k + i / n) * wide, spring + r + rise * (1 - (2 * i / n - 1) ** 2))
    base, glazed = front.cell.rows(0.12 - front.bottom, None)
    base.fill(ROUGH)
    glazed.curtain(GLASS, TRIM, cols=[front.width / 9] * 9, rows=(2.45, 4.0), cap=0.09, out=0.1)
    for k in range(3):
        crown = [arc(i, k) for i in range(n + 1)]
        front.plate([(u, v, 0) for u, v in crown[::-1]], GLASS, body=False)
        for t in (1 / 3, 2 / 3):
            if b.level < 2:
                u, top = (k + t) * wide, spring + rise * (1 - (2 * t - 1) ** 2)
                front.box(u - 0.045, u + 0.045, spring, top, 0, 0.1, TRIM)
        for i in range(n):
            (ua, va), (ub, vb) = crown[i], crown[i + 1]
            front.plate([(ua, va + thick, out), (ub, vb + thick, out), (ub, vb + thick, -deep), (ua, va + thick, -deep)], PAINT, body=True, dirt=0.3)
            front.plate([(ua, va, 0), (ub, vb, 0), (ub, vb, out), (ua, va, out)], CREAM, dirt=0.2)
            front.plate([(ua, va, out), (ub, vb, out), (ub, vb + thick, out), (ua, va + thick, out)], TRIM, edge=0.4)
            back = [(ub, spring, -deep), (ua, spring, -deep), (ua, va + thick, -deep), (ub, vb + thick, -deep)]
            front.plate(back, PAINT)
        front.light((k + 0.5) * wide, spring + rise - 0.06, out / 2, 0.5, 0.3)
    for side, u in ((-1, 0.0), (1, front.width)):
        ends = [(u, spring - 0.3, -deep), (u, spring - 0.3, out), (u, spring + thick, out), (u, spring + thick, -deep)]
        front.plate(ends if side < 0 else ends[::-1], TRIM)
    for k in range(4):
        u = min(max(k * wide, 0.28), front.width - 0.28)
        front.box(u - 0.28, u + 0.28, front.ground(u, out) - 0.4, spring, out - 0.75, out - 0.19, CREAM, bevel=0.03, back=True)
        # A beam from the column back to the wall carries the valley between two vaults.
        front.run(u - 0.28, u + 0.28, [(spring + 0.05, 0), (spring - 0.32, 0), (spring - 0.32, out - 0.02), (spring + 0.05, out - 0.02)], CREAM, caps=True)
    for wall in block.walls:
        if not wall.cell.used:
            wall.cell.fill(CREAM)
    block.roofed = True


def white_wing(b, wall):
    """The low wing beside the entrance: white, with groups of windows right under a thin roof edge."""
    end, long = wall.cell.cols(0.01, None) if wall.width < 6 else wall.cell.cols(0.9, None)
    end.fill(ROUGH)
    low, band, top = long.rows(2.45 - wall.bottom, 1.35, None)
    low.panels(WHITE, 3.0, 5.0, gap=0.012)
    band.openings(3.0, 2.55, 1.2, 0.08, GLASS, BLACK, recess=0.16, cols=4)
    top.fill(WHITE)
    count = round(long.w / 3.0)
    for i in range(count + 1):
        u = long.u0 + long.w * i / count
        wall.box(max(u - 0.14, long.u0), min(u + 0.14, wall.width), 2.35, wall.top - 0.42, 0, 0.09, WHITE)
    wall.box(long.u0, long.u1, 2.33, 2.43, 0, 0.12, WHITE)
    wall.box(0, wall.width, wall.top - 0.42, wall.top - 0.13, 0, 0.32, WHITE, bevel=0.02)


def gym(b, base, band):
    """The brick gym with its ribbed metal band set back from the edge."""
    for wall in base.walls:
        wall.cell.brick(BRICK, soldiers=(5.2,), joint=9)
        if wall.width < 20:
            continue
        for t in (0.02, 0.985):  # Black downpipes near the corners.
            u = wall.width * t
            wall.tube([(u, wall.top - 0.4, 0.12), (u, wall.ground(u) + 0.2, 0.12)], 0.06, BLACK)
        if wall.facing in ("SE", "S"):
            # Service doors, two white air hoods and wall lights on the street side.
            for u in (wall.width * 0.36, wall.width * 0.42):
                wall.box(u - 0.9, u + 0.9, 4.3, 5.4, 0, 0.6, TRIM, bevel=0.04)
                wall.plate([(u - 0.8, 4.295, 0.05), (u + 0.8, 4.295, 0.05), (u + 0.8, 4.295, 0.55), (u - 0.8, 4.295, 0.55)], BLACK)
            for t in (0.2, 0.62, 0.86):
                u = wall.width * t
                low = wall.ground(u) + 0.03
                wall.box(u - 1.05, u + 1.05, low, low + 2.25, 0, 0.05, BLACK)
                for side in (-0.5, 0.5):
                    wall.sheet(u + side - 0.46, u + side + 0.46, low + 0.02, low + 2.18, 0.055, "metal#6b6f70", body=False)
                    if b.level == 0:
                        wall.tube([(u + side * 0.2, low + 0.95, 0.06), (u + side * 0.2, low + 0.95, 0.12), (u + side * 0.2, low + 1.2, 0.12), (u + side * 0.2, low + 1.2, 0.06)], 0.014, TRIM, 5)
                wall.box(u - 0.14, u + 0.14, low + 2.5, low + 2.68, 0, 0.16, BLACK)
                wall.light(u, low + 2.49, 0.09, 0.2, 0.1)
    base.roof(GREY, coping=BAND, inside=BAND)
    for wall in band.walls:
        wall.cell.fins(BANDRIB, 0.6, 0.05, 0.05, back=BAND)
    band.roof(TAN, coping=TRIM, inside=BAND)
    # The third of the roof next to the entrance side is grey, with a row of white domes.
    (ax, az), (cx, cz) = (-193.4, 115.3), (-209.6, 87.0)
    way = unit((-268.0 + 209.5, 119.9 - 86.6))
    strip = [(ax + way[0] * d, az + way[1] * d) for d in (0.6, 19.0)] + [(cx + way[0] * d, cz + way[1] * d) for d in (19.0, 0.6)]
    b.flat(strip, band.top + 0.03, GREY)
    for i in range(4):
        x, z = mix(mix(strip[0], strip[3], 0.5), mix(strip[1], strip[2], 0.5), 0.3)
        t = (i + 0.7) / 4.4 - 0.5
        spot = b.place(x + (ax - cx) * t, z + (az - cz) * t, y=band.top)
        spot.column(0, 0, 0, 0.3, 0.55, TRIM, sides=12)
        spot.column(0, 0, 0.3, 0.75, 0.75, TRIM, sides=12, top=0.2)


def build(b):
    b.ground, b.material = GROUND, PRECAST
    low = [b.block(outline, 5.8 - GROUND, parapet=0.4) for outline in (NORTH, SOUTH)]
    tall = b.block([(-345.0, 78.6), (-336.5, 91.3), (-303.3, 72.3), (-289.2, 96.9), (-272.1, 87.1), (-284.3, 65.8), (-265.8, 55.2), (-274.3, 40.3),
                    (-288.7, 48.5), (-289.8, 47.0)], 9.2 - GROUND, parapet=0.35)
    box = b.block([(-272.1, 87.1), (-256.0, 78.0), (-268.2, 56.6), (-284.3, 65.8)], 7.9 - GROUND, parapet=0.3)
    south = b.block([(-267.3, 134.1), (-276.8, 117.4), (-310.6, 136.8), (-301.1, 153.4)], 9.1 - GROUND, parapet=0.25, material=DARK)
    base = b.block([(-251.9, 150.6), (-191.3, 116.1), (-209.1, 84.9), (-269.7, 119.4)], 9.8 - GROUND, parapet=0.12, material=BRICK)
    band = b.block([(-192.9, 115.7), (-209.5, 86.6), (-268.0, 119.9), (-251.4, 149.0)], 11.6 - GROUND, parapet=0.15, material=BAND)
    core = b.block(FOOT, FOOT_UP - 0.1, parapet=0.0)
    core.roofed = True
    way = b.block(LANE, 5.0 - GROUND, parapet=0.15)
    arches = b.block(VAULTS, 6.8 - GROUND, parapet=0.0)

    wedge(b)
    lane(b, way)
    vaults(b, arches)
    gym(b, base, band)
    for wall in (w for block in low for w in block.walls):
        x = sum(p[0] for p in wall.points) / 2
        if wall.width > 8 and (x > -240 or wall.points[0][1] + wall.points[1][1] < 75):
            white_wing(b, wall)
        elif x > -238 and wall.width > 1.2:  # The little porch north of the entrance.
            wall.cell.curtain(GLASS, TRIM, cols=1.6, rows=(2.7,))
    # The gym block's flat end: dark ribs over a glazed foot on the lane, brick to the street.
    for wall in south.walls:
        if wall.facing in ("SW", "W") and wall.width > 5:
            foot, upper = wall.cell.rows(3.3 - wall.bottom, None)
            foot.fill(BRICK)
            upper.fins(RIB, 0.75, 0.05, 0.05, back=DARK)
        else:
            foot, upper = wall.cell.rows(5.7 - wall.bottom, None)
            foot.brick(BRICK, joint=8)
            upper.fins(RIB, 0.75, 0.05, 0.05, back=DARK)
    south.roof(GREY, coping=TRIM, inside=TRIM)
    # The court is glazed all round.
    for block in low:
        for wall in block.walls:
            if not wall.cell.used and all(min(math.dist(p, c) for c in COURT) < 0.6 for p in wall.points):
                wall.cell.curtain(GLASS, TRIM, cols=1.8, rows=(2.7,))
        block.roof(GREY, coping=TRIM, inside=PRECAST)
        block.clutter(seed=round(block.outline[1][0]), count=9)
    for block in (tall, box):
        block.roof(GREY, coping=TRIM, inside=PRECAST)
        block.clutter(seed=round(block.top), count=5)
    b.unit(-279, 80, 2.4, 3.6, 1.5, facing=60)
    b.unit(-316, 77, 2.0, 3.0, 1.4, facing=60)
    b.rest()


# Pictures from where people stand: the entrance, the lane, the street and high above.
VIEWS = {
    "entrance": ((-212, 1.7, 48), (-229, 3, 62)),
    "wing": ((-226, 1.7, 52), (-219, 3, 84)),
    "lane": ((-345, 1.7, 140), (-318, 6, 112)),
    "street": ((-218, 1.7, 160), (-240, 5, 125)),
    "air": ((-400, 70, 190), (-280, 4, 100)),
    "back": ((-170, 60, 20), (-250, 4, 90)),
}
