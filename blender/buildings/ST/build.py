"""Science Theatres: a low cluster of many-sided concrete drums with thick rounded roof edges, dark folded roof lights and a long bridge."""
import math

from kit import city

CONC, PALE, ROOF, JOINT, GRIT = "concrete#ab9c88", "concrete#b9ab97", "gravel#a98f74", "gravel#c6b294", "gravel#b9a993"
ROLL, SHEET, WHITE, DARK = "metal#5a5148", "metal#c6bb9f", "metal#dedad2", "metal#33302d"
GLASS, FRAME, NIGHT, GREEN = "glass#4a4f4c", "metal#4b433d", "glass#1f2a33", "metal#6c7a68"

HALL, DRUMS, FOYER, LINK, SPINE, LOW = 8.8, 11.2, 8.7, 8.1, 11.4, 6.6
CONCOURSE = [(88.7, -209.1), (88.8, -186.4), (96.6, -172.9), (100.8, -175.4), (118.2, -144.3), (154.1, -164.7), (161.8, -151.1), (164.9, -152.6),
             (163.6, -155.4), (164.4, -161.4), (170.5, -161.1), (171.3, -169.6), (166.9, -168.0), (152.6, -169.1),
             (148.4, -167.4), (143.0, -182.3), (139.5, -194.7), (139.0, -206.3), (142.9, -206.3), (152.4, -212.6), (154.1, -213.8), (152.8, -218.4),
             (145.6, -216.9), (145.6, -213.6), (134.5, -213.6), (134.5, -209.3)]
THEATRES = [(138.1, -206.6), (139.0, -194.6), (142.5, -182.1), (148.1, -166.8), (152.9, -168.6), (167.0, -167.5), (177.4, -172.4), (177.9, -173.5),
            (177.8, -176.7), (176.9, -186.2), (169.3, -189.4), (163.5, -190.5), (156.0, -187.8), (155.5, -191.0), (162.8, -192.8), (166.4, -195.1),
            (172.8, -201.4), (167.9, -214.6), (166.2, -215.1), (156.2, -214.8), (153.6, -213.9), (143.0, -206.9)]
EAST = [(185.9, -178.3), (184.7, -196.8), (177.4, -213.8), (168.7, -211.6), (172.4, -201.7), (166.1, -195.5), (162.6, -193.3), (154.9, -191.4),
        (155.6, -187.5), (164.0, -189.9), (169.1, -188.9), (176.5, -185.8), (177.1, -176.5)]
TILTED = [(164.9, -152.6), (165.8, -151.4), (167.0, -151.3), (176.1, -156.6), (173.6, -160.8), (170.5, -161.1), (164.4, -161.4), (163.6, -155.4)]
BRIDGE = [(224.5, -184.1), (222.0, -188.7), (182.9, -166.6), (170.7, -167.9), (170.1, -162.6), (183.7, -161.1)]


def boards(cell):
    """Rough concrete poured in lifts, with a thin shadow line between them."""
    cell.panels(CONC, 3.6, 2.1, gap=0.025)


def dark_front(b, wall, width, height, left=None, doors=0):
    """Dark glazing set well back under the deep band."""
    low = max(wall.ground(wall.width * t, 0.4) for t in (0.2, 0.5, 0.8)) + 0.08
    base, front, band = wall.cell.rows(low - wall.bottom, height, None)
    base.fill()
    boards(band)
    field = front.hole(width, height, 0, left=left).recess(min(1.2, wall.width / 6))
    if doors:
        lower, upper = field.rows(2.5, None)
        upper.window(NIGHT, FRAME, cols=max(1, round(field.w / 1.6)), bar=0.06, inset=0)
        parts = lower.cols(None, *[1.9] * doors, None)
        for side in (parts[0], parts[-1]):
            side.window(GLASS, FRAME, cols=max(1, round(side.w / 1.6)), bar=0.06, inset=0)
        for pair in parts[1:-1]:
            pair.doors(FRAME, GLASS)
        for u in (front.w / 2 - width / 2 - 0.6, front.w / 2 + width / 2 + 0.6):
            wall.box(u - 0.12, u + 0.12, low + 2.3, low + 2.6, 0.0, 0.14, DARK)
            wall.light(u, low + 2.295, 0.07, 0.16, 0.09)
    else:
        field.window(GLASS, FRAME, cols=max(1, round(field.w / 1.6)), rows=(3, 1), bar=0.06, inset=0)


def roll(b, points, height, radius=0.3):
    """The thick rounded metal edge around the theatre roofs, bent cleanly at every corner."""
    if b.level == 2:
        return
    n, sides, y = len(points), 8 if b.level == 0 else 5, b.ground + height
    turn = [(math.cos(2 * math.pi * i / sides), math.sin(2 * math.pi * i / sides)) for i in range(sides + 1)]
    out = []
    for i, (x, z) in enumerate(points):
        (px, pz), (qx, qz) = points[i - 1], points[(i + 1) % n]
        a, c = math.hypot(x - px, z - pz), math.hypot(qx - x, qz - z)
        m, k = (-(z - pz) / a, (x - px) / a), (-(qz - z) / c, (qx - x) / c)
        scale = 1 / max(0.4, 1 + m[0] * k[0] + m[1] * k[1])
        out.append(((m[0] + k[0]) * scale, (m[1] + k[1]) * scale))
    for i in range(n):
        j = (i + 1) % n
        (x, z), (u, v), (ox, oz), (pu, pv) = points[i], points[j], out[i], out[j]
        length = math.hypot(u - x, v - z)
        side = (-(v - z) / length, (u - x) / length)
        for (c0, s0), (c1, s1) in zip(turn, turn[1:]):
            ring = [(x + ox * c0 * radius, y + s0 * radius, z + oz * c0 * radius), (x + ox * c1 * radius, y + s1 * radius, z + oz * c1 * radius),
                    (u + pu * c1 * radius, y + s1 * radius, v + pv * c1 * radius), (u + pu * c0 * radius, y + s0 * radius, v + pv * c0 * radius)]
            soft = [(side[0] * c, s_, side[1] * c) for c, s_ in ((c0, s0), (c1, s1), (c1, s1), (c0, s0))]
            b.mesh.face(ROLL, ring[::-1], ((length, s0), (length, s1), (0, s1), (0, s0)), 0.5, 0.2, 0.5, soft[::-1])


def solid(b, faces, material, ribs=True):
    """A small faceted body from faces given in any order; each is turned to look away from the middle."""
    corners = [p for f in faces for p in f]
    middle = [sum(p[k] for p in corners) / len(corners) for k in range(3)]
    middle[1] = min(p[1] for p in corners)
    drawn = set()
    for i, f in enumerate(faces):
        u, v = [[f[j][k] - f[0][k] for k in range(3)] for j in (1, 2)]
        n = (u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0])
        if sum(n[k] * (f[0][k] - middle[k]) for k in range(3)) < 0:
            f = f[::-1]
        uvs = [(math.hypot(p[0] - f[0][0], p[2] - f[0][2]), p[1]) for p in f]
        b.mesh.face(material, f, uvs, 0.6, 0.2, b.chance(i, 7))
        for p, q in zip(f, f[1:] + f[:1]):
            if ribs and b.level == 0 and frozenset((p, q)) not in drawn:
                drawn.add(frozenset((p, q)))
                b.tube([p, q], 0.05, DARK, 4)


def crystal(b, ring, high, low):
    """A dark glass roof light folded like paper: a pointed peak and a lower fold beside it."""
    g = b.ground + HALL
    base = [(x, g, z) for x, z in ring]
    peak, fold = (high[0], g + high[2], high[1]), (low[0], g + low[2], low[1])
    a, c, d, e = base
    solid(b, [[a, c, peak], [c, d, peak], [d, e, fold], [d, fold, peak], [e, a, fold], [a, peak, fold]], NIGHT)
    if b.level < 2:
        for p, q in zip(base, base[1:] + base[:1]):
            b.tube([p, q], 0.16, DARK, 4)


def tilted(b):
    """The many-sided room beside Social Sciences: blank concrete under one steep plane of gravel with a dark rim."""
    outline = TILTED if city.area(TILTED) > 0 else TILTED[::-1]
    high = lambda p: 10.2 - 0.3206 * (p[0] - 164.4) - 0.1539 * (p[1] + 161.4) - b.ground
    for a, c in zip(outline, outline[1:] + outline[:1]):
        inside = {a, c} <= {TILTED[0], *TILTED[5:]}  # Rises out of the concourse roof.
        low, top = sorted((high(a), high(c)))
        wall = b.wall([a, c], HALL - 0.4 if inside else None, low)
        if wall.width > 3 and not inside:
            boards(wall.cell)
        else:
            wall.cell.fill(CONC)
        wall.plate([(0, low, 0), (wall.width, low, 0), (0 if high(a) > high(c) else wall.width, top, 0)], CONC, body=True)
    # A narrow strip along the edge keeps the shade of the rim there, so that the plane does not look folded.
    inner = city.offset(outline, -0.5)
    lift = lambda ring: [(x, high((x, z)) + b.ground, z) for x, z in ring]
    edge, field = lift(outline), lift(inner)
    for i, k in ((i, (i + 1) % len(outline)) for i in range(len(outline))):
        b.mesh.face(GRIT, [edge[i], edge[k], field[k], field[i]], [outline[i], outline[k], inner[k], inner[i]], 0, 0.2, 0.5, None, True)
    for t in b.triangulate([(x, -z) for x, z in inner]):
        b.mesh.face(GRIT, [field[i] for i in t], [inner[i] for i in t], 0, 0.2, 0.5, None, True)
    rim = [(x, y + 0.04, z) for x, y, z in edge]
    b.tube(rim + rim[:1], 0.13, DARK, 6)


def strip(b, a, c, height, width=0.35):
    """A pale joint across a gravel roof."""
    if b.level:
        return
    n = math.dist(a, c)
    dx, dz = (c[1] - a[1]) / n * width / 2, -(c[0] - a[0]) / n * width / 2
    y = b.ground + height + 0.03
    points = [(a[0] - dx, y, a[1] - dz), (a[0] + dx, y, a[1] + dz), (c[0] + dx, y, c[1] + dz), (c[0] - dx, y, c[1] - dz)]
    u, v = [[points[j][k] - points[0][k] for k in range(3)] for j in (1, 2)]
    if u[2] * v[0] - u[0] * v[2] < 0:
        points = points[::-1]
    b.mesh.face(JOINT, points, ((0, 0), (width, 0), (width, n), (0, n)), 0.2, 0.2, 0.5, body=False)


def build(b):
    b.material = CONC
    hall = b.block(CONCOURSE, HALL, parapet=0.3)
    drums = b.block(THEATRES, DRUMS, parapet=0.15)
    east = b.block(EAST, FOYER, parapet=0.4)
    bridge = b.block(BRIDGE, LINK, foot=4.7, parapet=0.25, material=PALE)
    spine = b.block([(114.3, -142.0), (118.6, -144.4), (100.7, -175.5), (96.5, -173.1)], SPINE, parapet=0.3, material=PALE)
    low = b.block([(166.4, -214.6), (159.1, -231.7), (150.2, -231.7), (150.2, -224.3), (153.8, -224.9), (155.7, -219.2), (152.3, -218.3), (153.6, -213.5), (156.6, -214.3)], LOW, parapet=0.3)
    shed = b.block([(154.2, -225.5), (144.7, -223.1), (144.7, -216.3), (156.3, -218.8)], 8.3, parapet=0, material=SHEET)

    # Concourse: blank, with one glazed way in at the end next to Social Sciences and a loading door to the yard.
    for wall in hall.walls:
        if abs(wall.width - 3.4) < 0.3 and wall.facing == "SE":
            dark_front(b, wall, 2.6, 2.9)
        elif wall.width > 14 and wall.facing in ("W", "SW") and b.share(wall.cell) > 0.6:
            low_v = max(wall.ground(wall.width * t, 0.4) for t in (0, 0.5, 1)) + 0.05
            base, rest, band = wall.cell.rows(low_v - wall.bottom, 3.4, None)
            base.fill()
            boards(band)
            if wall.facing == "W":
                left, dock, middle, door, right = rest.cols(3.0, 4.2, None, 1.2, 3.0)
                for part in (left, middle, right):
                    boards(part)
                dock.recess(0.35).panels(DARK, 4.2, 0.45, gap=0.02)
                leaf, over = door.rows(2.2, None)
                leaf.recess(0.12).fill(DARK)
                over.fill()
            else:
                boards(rest)
        elif b.share(wall.cell) > 0.6 and wall.width > 3:
            boards(wall.cell)
        else:
            wall.cell.fill()

    tilted(b)

    # Theatres.
    for wall in drums.walls:
        if wall.facing == "SE" and 11 < wall.width < 12:
            dark_front(b, wall, 4.0, 2.9, left=wall.width - 5.2)
        else:
            wall.cell.fill(CONC, step=6)
            if b.level == 0:
                for a, c, v0, v1 in b.visible(wall.cell):
                    for v in (v1 - 0.9, v1 - 3.0, v1 - 5.1):
                        if v > v0 + 0.3:
                            wall.sheet(a, c, v, v + 0.03, 0.025, "concrete#7d7162", body=False)
    roll(b, THEATRES, DRUMS + 0.05)
    drums.roof(ROOF, coping=ROLL)
    for a, c in (((153.5, -169.2), (157.1, -188.0)), ((157.2, -181.3), (177.1, -181.5)), ((140.5, -194.9), (155.3, -194.6)), ((155.6, -193.9), (171.8, -200.6))):
        strip(b, a, c, DRUMS)

    # Entrance hall on the east side, low and blank with dark glass at both fronts.
    for wall in east.walls:
        if wall.width > 18 and wall.facing in ("E", "NE"):
            dark_front(b, wall, 9.6 if wall.facing == "E" else 6.4, 3.0, doors=0 if wall.facing == "E" else 1)
        elif b.share(wall.cell) > 0.6 and wall.width > 3:
            boards(wall.cell)
        else:
            wall.cell.fill()
    east.roof(ROOF, coping=ROLL)

    # Bridge to Biological Sciences: a strip of windows on both sides, thin concrete legs.
    for wall in bridge.walls:
        if wall.width < 10:
            wall.cell.fill()
            continue
        sill, glass, head = wall.cell.rows(0.95, 1.45, None)
        sill.fill(step=6)
        head.fill(step=6)
        left, field, right = glass.cols(0.6, None, 0.6)
        left.fill()
        right.fill()
        field.openings(4.0, 3.4, field.h, 0, GLASS, FRAME, recess=0.15, cols=2, bar=0.06)
    bridge.soffit(CONC)
    bridge.roof(ROOF, coping=WHITE)
    ax, az = -0.8713, 0.4908  # along the bridge, from its east end
    for t in (2.5, 12.5, 22.5, 32.5, 42.0):
        x, z = 223.25 + ax * t, -186.4 + az * t
        leg = [(x + ax * s * 0.25 + az * r * 1.5, z + az * s * 0.25 - ax * r * 1.5) for s, r in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
        if sum(p[0] * q[1] - q[0] * p[1] for p, q in zip(leg, leg[1:] + leg[:1])) > 0:
            leg = leg[::-1]
        b.slab(leg, -2.6, 4.72, CONC)

    # Raised strip along Science B, with a line of high windows towards the theatres.
    for wall in spine.walls:
        if wall.width > 30 and wall.facing == "NE":
            wall.cell.fill(PALE)
            wall.sheet(2.0, wall.width - 2.0, HALL + 0.7, SPINE - 0.7, 0.02, NIGHT, body=False)
        else:
            wall.cell.fill(PALE, step=6)
    spine.roof(ROOF, coping=WHITE)

    # Low rooms to the north, and the shed with the ribbed sloping roof.
    for wall in low.walls:
        if wall.width > 15:
            dark_front(b, wall, 5.0, 2.6, left=3.0)
        elif b.share(wall.cell) > 0.6 and wall.width > 3:
            boards(wall.cell)
        else:
            wall.cell.fill()
    low.roof(ROOF, coping=ROLL)
    shed.roofed = True
    for wall in shed.walls:
        wall.cell.fill(PALE)
    g = b.ground
    e0, w0, w1, e1 = (154.2, g + 8.3, -225.5), (144.7, g + 8.3, -223.1), (144.7, g + 8.3, -216.3), (156.3, g + 8.3, -218.8)
    t0, t1 = (144.7, g + 12.0, -223.1), (144.7, g + 12.0, -216.3)
    solid(b, [[e0, t0, t1, e1], [w0, t0, t1, w1], [e0, w0, t0], [e1, w1, t1]], SHEET, ribs=False)
    if b.level == 0:
        for i in range(10):
            k = i / 9
            mix = lambda p, q: tuple(p[j] + (q[j] - p[j]) * k for j in range(3))
            p, q = mix(e0, e1), mix(t0, t1)
            b.tube([(p[0], p[1] + 0.03, p[2]), (q[0], q[1] + 0.03, q[2])], 0.05, SHEET, 4)
        b.tube([e1, t1, t0, e0, e1], 0.14, DARK, 6)

    # Roof lights: two folded glass peaks over the concourse, one long low one over the north theatre.
    crystal(b, [(107.3, -183.0), (111.4, -186.7), (109.8, -189.8), (102.4, -189.5)], (107.4, -187.0, 3.6), (104.6, -188.2, 1.6))
    crystal(b, [(125.2, -150.6), (128.4, -156.1), (125.2, -158.6), (120.6, -156.2)], (124.6, -154.6, 3.6), (122.2, -156.0, 1.6))
    y = g + DRUMS
    low0, low1, high0, high1 = (148.1, y, -193.7), (144.4, y, -200.8), (151.2, y + 2.9, -195.4), (147.9, y + 2.9, -202.6)
    foot0, foot1 = (152.3, y, -195.9), (148.7, y, -203.0)
    solid(b, [[foot0, foot1, high1, high0]], NIGHT, ribs=False)
    solid(b, [[low0, high0, high1, low1], [low0, foot0, high0], [low1, foot1, high1]], GREEN, ribs=False)
    if b.level == 0:
        for i in range(6):
            k = i / 5
            p, q = [tuple(m[j] + (n[j] - m[j]) * k for j in range(3)) for m, n in ((foot0, foot1), (high0, high1))]
            b.tube([p, q], 0.05, DARK, 4)

    hall.roof(ROOF, coping=ROLL)
    # A slightly raised piece of roof between the concourse and the theatres.
    b.slab([(136.0, -182.4), (138.6, -194.8), (138.2, -206.4), (134.0, -206.4), (120.4, -204.8), (121.3, -197.2)], HALL - 0.2, HALL + 0.35, CONC, upper="gravel#a8966c")
    for a, c in (((102.9, -172.0), (135.0, -182.6)), ((89.2, -188.2), (121.3, -197.2))):
        strip(b, a, c, HALL, 0.2)
    b.unit(123.4, -195.4, 1.6, 1.6, 1.4, 30)
    b.unit(97.5, -200, 2.4, 3.6, 1.8, 0)
    for x, z in ((112, -170), (128, -168), (118, -188), (106, -203), (165, -180), (160, -203), (172, -175)):
        b.stack(x, z, 0.8, 0.16, DARK, cone=False)
    b.rest()


VIEWS = {
    "aerial": ((262, 48, -222), (150, 6, -185)),
    "east": ((214, 1.7, -196), (178, 5, -194)),
    "ne": ((196, 1.7, -236), (170, 5, -205)),
    "bridge": ((206, 1.7, -146), (195, 5, -172)),
    "south": ((186, 1.7, -140), (168, 5, -160)),
    "west": ((70, 14, -214), (105, 6, -186)),
}
