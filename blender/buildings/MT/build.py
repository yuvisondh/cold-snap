"""MacKimmie Tower: one glass skin around a square with round corners.
Uprights lean exactly one pane to the left per storey, so every floor line has the same corners in plan.
Where the plan turns, a leaning pane cannot be flat: it folds into two long triangles, and that makes the shimmer."""
import math

from kit import city

GLASS, VENT, DARK, BAR = "glass#6d8299", "glass#4a5a66", "metal#1f2428", "metal#3d454c"
SILVER, WHITE, GREY = "metal#c5c9cb", "metal#dfe2e3", "metal#b4b8ba"
PIER, CLEAR, GRAVEL = "concrete#bdbab2", "glass#5f7884", "gravel#9a9c9d"
CENTRE, TURN, HALF, ROUND = (20.4, 53.2), math.radians(60.2), 19.5, 8.5
PANES, START, STOREY, SMALL = 92, 4.3, 3.73, 0.62


def rounded(half, radius, count):
    """`count` points, evenly spaced, on a square with round corners, in the order the kit wants."""
    straight, arc = 2 * (half - radius), math.pi / 2 * radius
    out = []
    for i in range(count):
        s = 4 * (straight + arc) * i / count
        side, s = int(s // (straight + arc)), s % (straight + arc)
        if s < straight:
            p = (half, s - straight / 2)
        else:
            a = (s - straight) / radius
            p = (half - radius + radius * math.cos(a), straight / 2 + radius * math.sin(a))
        a = TURN - side * math.pi / 2  # The first side faces north-east, then on to the left on a map.
        n, t = (math.sin(a), -math.cos(a)), (-math.cos(a), -math.sin(a))
        out.append((CENTRE[0] + n[0] * p[0] + t[0] * p[1], CENTRE[1] + n[1] * p[0] + t[1] * p[1]))
    return out


def floor_lines(top):
    """Where the uprights shift by one pane: a low first band, then storeys, the sixth of them taller."""
    unit = (top - START) / 16.17
    lines = [START, START + 0.72 * unit]
    for k in range(15):
        lines.append(lines[-1] + unit * (1.45 if k == 5 else 1.0))
    return lines[:-1] + [top]


def skin(b, plan, lines):
    level, face, n = b.level, b.mesh.face, len(plan)
    pitch = math.dist(plan[0], plan[1])

    def out_of(p):
        """Outward direction at corner p of the plan."""
        (ax, az), (cx, cz) = plan[(p - 1) % n], plan[(p + 1) % n]
        k = math.hypot(cx - ax, cz - az)
        return -(cz - az) / k, (cx - ax) / k

    normals = [out_of(p) for p in range(n)]

    def turns(p):
        """True where the plan bends at corner p."""
        (ax, az), (x, z), (cx, cz) = plan[(p - 1) % n], plan[p % n], plan[(p + 1) % n]
        return abs((x - ax) * (cz - z) - (z - az) * (cx - x)) > 0.01 * pitch * pitch

    def at(p, v, d=0.0):
        (x, z), (nx, nz) = plan[p % n], normals[p % n]
        return (x + nx * d, b.ground + v, z + nz * d)

    def mix(a, c, t):
        return tuple(a[k] + (c[k] - a[k]) * t for k in range(3))

    def bar(a, c, half, material, normal, out, sides=True, body=False):
        """A flat bar from a to c that stands `out` in front of the glass."""
        d = [c[k] - a[k] for k in range(3)]
        k = math.sqrt(sum(x * x for x in d))
        e = (d[1] * normal[2] - d[2] * normal[1], d[2] * normal[0] - d[0] * normal[2], d[0] * normal[1] - d[1] * normal[0])
        m = math.sqrt(sum(x * x for x in e))
        e = [x / m * half for x in e]
        move = lambda p, s, o: tuple(p[j] + e[j] * s + normal[j] * o for j in range(3))
        q = ((0, 0), (2 * half, 0), (2 * half, k), (0, k))
        face(material, (move(a, -1, out), move(a, 1, out), move(c, 1, out), move(c, -1, out)), q, 0.3, 0.1, 0.5)
        if sides:
            for s in (-1, 1):
                ring = (move(a, s, 0), move(a, s, out), move(c, s, out), move(c, s, 0))
                face(material, ring if s < 0 else ring[::-1], q, 0.0, 0.1, 0.5)

    def pane(material, points, floor, left, rnd):
        """Glass. The room behind it starts at corner `left`."""
        (ax, az), (cx, cz) = plan[left % n], plan[(left + 1) % n]
        flat = [((x - ax) * (cx - ax) / pitch + (z - az) * (cz - az) / pitch, y - b.ground - floor) for x, y, z in points]
        face(material, points, flat, 0.0, 0.1, rnd, None, True)

    def vent(points, normal, open_by, floor, left, rnd, down):
        """A small framed sash; points run bottom left, bottom right, top right, top left. It is hung at the top.
        A closed one lies on the bars, which hide its edges, except the one inside the pane."""
        lift = lambda p, d: tuple(p[k] + normal[k] * d for k in range(3))
        lower = 0.11 + open_by
        q = [lift(points[0], lower), lift(points[1], lower), lift(points[2], 0.11), lift(points[3], 0.11)]
        if open_by:
            face(DARK, points, [(0, 0)] * 4, 0, 0.3, rnd, None, True)
        if level == 1 and not open_by:
            return pane(VENT, q, floor, left, rnd)
        if level == 1:
            face(SILVER, q, [(0, 0)] * 4, 0.2, 0.1, rnd, None, True)
            centre = [sum(p[k] for p in q) / 4 for k in range(3)]
            pane(VENT, [lift(mix(p, centre, 0.16), 0.012) for p in q], floor, left, rnd)
            return
        for i in range(4) if open_by else (2 if down else 0,):  # Edges of the sash.
            j = (i + 1) % 4
            face(SILVER, (points[i], points[j], q[j], q[i]), ((0, 0), (1, 0), (1, 0.1), (0, 0.1)), 0.2, 0.1, rnd, None, True)
        inner = []
        for i in range(4):
            before, after = q[i - 1], q[(i + 1) % 4]
            inner.append(mix(mix(q[i], after, 0.07 / math.dist(q[i], after)), before, 0.07 / math.dist(q[i], before)) if math.dist(before, after) > 0.3 else q[i])
        for i in range(4):
            j = (i + 1) % 4
            face(SILVER, (q[i], q[j], inner[j], inner[i]), ((0, 0), (1, 0), (1, 0.07), (0, 0.07)), 0.4, 0.1, rnd, None, True)
        pane(VENT, inner, floor, left, rnd)

    for k, (v0, v1) in enumerate(zip(lines, lines[1:])):
        # Rooms of uneven width, so that dark and lit ones do not line up from floor to floor.
        rng, rooms = b.rng(f"rooms{k}"), []
        while len(rooms) < n:
            rooms += [len(rooms)] * rng.choice((2, 3, 3, 4, 5, 6, 8))
        low, high = SMALL / (v1 - v0), 1 - SMALL / (v1 - v0)
        first, last = k == 0, k == len(lines) - 2
        for i in range(n):
            # Corner numbers in plan: this pane stands on c and c + 1 and ends on c - 1 and c.
            c = i - k
            fold = turns(c)
            # Far away, two flat neighbours are drawn as one.
            if level == 2 and i % 2 and not fold and not turns(c - 1):
                continue
            wide = 2 if level == 2 and not i % 2 and not fold and not turns(c + 1) else 1
            a, e, f, g = at(c, v0), at(c + wide, v0), at(c - 1 + wide, v1), at(c - 1, v1)
            left = c - c % n + rooms[c % n]
            rnd = b.chance(left % n, k)
            nx, nz = normals[c % n]
            flat = (nx, 0.0, nz)
            # Every second leaning strip has its vent at the bottom, the others at the top.
            down = i % 2 == 1
            t0, t1 = (0.0, low) if down else (high, 1.0)
            has = not (first and down)
            side = int(((c % n) + 0.5) / n * 4)
            open_by = 0.26 if has and not fold and b.chance(side, k, 3) < 0.4 and b.chance(i, k) < 0.93 else 0.0
            if fold:
                # Two triangles: one stands on the lower floor line, the other hangs from the upper one.
                near, far = (a, e, g), (e, f, g)
                if level == 2 or not has:
                    pane(GLASS, near, v0, left, rnd)
                    pane(GLASS, far, v0, left, rnd)
                elif down:
                    box = (a, e, mix(e, g, low), mix(a, g, low))
                    vent(box, flat, open_by, v0, left, rnd, down)
                    pane(GLASS, (box[3], box[2], g), v0, left, rnd)
                    pane(GLASS, far, v0, left, rnd)
                else:
                    box = (mix(e, g, high), mix(e, f, high), f, g)
                    vent(box, flat, open_by, v0, left, rnd, down)
                    pane(GLASS, (e, box[1], box[0]), v0, left, rnd)
                    pane(GLASS, near, v0, left, rnd)
            else:
                cut0, cut1 = [mix(a, g, t) for t in (t0, t1)], [mix(e, f, t) for t in (t0, t1)]
                if level == 2 or not has:
                    pane(GLASS, (a, e, f, g), v0, left, rnd)
                    for j in range(wide if level == 2 else 0):  # Far away the vents are pale dashes on the glass.
                        lower = (i + j) % 2 == 1
                        if first and lower:
                            continue
                        u0, u1 = (0.0, low) if lower else (high, 1.0)
                        left0, left1, right0, right1 = at(c + j, v0, 0.08), at(c + j - 1, v1, 0.08), at(c + j + 1, v0, 0.08), at(c + j, v1, 0.08)
                        face("metal#8f9ba3", (mix(left0, left1, u0), mix(right0, right1, u0), mix(right0, right1, u1), mix(left0, left1, u1)), [(0, 0)] * 4, 0, 0.1, rnd)
                else:
                    vent((cut0[0], cut1[0], cut1[1], cut0[1]), flat, open_by, v0, left, rnd, down)
                    pane(GLASS, (cut0[1], cut1[1], f, g) if down else (a, e, cut1[0], cut0[0]), v0, left, rnd)
            if level == 2:
                continue
            bar(a, g, 0.03, BAR, flat, 0.09, sides=not level)
            if level:
                continue
            if fold:
                bar(e, g, 0.025, BAR, flat, 0.07, sides=False)
            lift = 0.05 if first else 0.0
            bar(at(c, v0 + lift), at(c + 1, v0 + lift), 0.05, BAR, flat, 0.10)
            for t in (low, high):
                if not has or t != (low if down else high):  # The vent's own edge draws the other one.
                    bar(mix(a, g, t), mix(e, f, t), 0.022, BAR, flat, 0.055, sides=False)


def ring(b, first, second, height, material, down=False):
    """A flat rim between two outlines with the same number of corners: outer and inner facing up, inner and outer facing down."""
    for i in range(len(first)):
        j = (i + 1) % len(first)
        points = [(p[0], b.ground + height, p[1]) for p in (first[i], first[j], second[j], second[i])]
        b.mesh.face(material, points, [(p[0], p[2]) for p in points], 0.2, 0.3, 0.5, None, not down)


def band(b, plan, low, high, material, inward=False, body=False):
    """An upright strip along an outline."""
    along = 0.0
    for p, q in zip(plan, plan[1:] + plan[:1]):
        step = math.dist(p, q)
        points = [(p[0], b.ground + low, p[1]), (q[0], b.ground + low, q[1]), (q[0], b.ground + high, q[1]), (p[0], b.ground + high, p[1])]
        flat = [(along, low), (along + step, low), (along + step, high), (along, high)]
        b.mesh.face(material, points[::-1] if inward else points, flat[::-1] if inward else flat, 0.2, 0.2, 0.5, None, body)
        along += step


def base(b, block):
    """The ground floor steps back under the skin: pale piers with clear glass between them."""
    wall = block.walls[0]
    for k, bay in enumerate(wall.cell.bays(6.9)):
        pier, open_ = bay.cols(1.05, None)
        pier.raised(0.45, PIER).fill(PIER)
        if k == 3:  # The mall side ends in a second, broader pier.
            slot, pier, open_ = open_.cols(0.5, 1.7, None)
            pier.raised(0.45, PIER).fill(PIER)
            slot.fill(CLEAR)
        below, step, glass, head = open_.rows(-bay.v0, 0.45, None, 0.12)
        below.fill(PIER)
        head.fill(DARK)
        if k == 2:  # The only doors a photo shows: the bay of the mall side next to the student commons.
            step.fill(PIER)
            doorway(wall, bay, glass)
        else:
            step.raised(0.3, PIER).fill(PIER)
            glass.curtain(CLEAR, BAR, cols=1.45, rows=(), out=0.1, plate=True)
            if b.level == 0:  # The pale rail that the panes stand on.
                wall.run(glass.u0, glass.u1, [(0.45, 0.07), (0.53, 0.07), (0.54, 0.0)], WHITE, dirt=0.4)
        for t in (0.35, 0.75):
            wall.light(bay.u0 + bay.w * t, START - 0.025, 0.75, 0.9, 0.16)


def doorway(wall, bay, glass):
    """One white door and a pair of them in a glass front, with a louvre above and three broad steps."""
    wall.steps(bay.u0 + 1.1, bay.u1 - 0.05, 0.45, 3, 1.2, PIER)
    for u0, u1 in ((bay.u0 - 0.5, bay.u0 + 1.1), (bay.u1 - 0.05, bay.u1 + 1.5)):
        wall.box(u0, u1, -0.5, 0.45, 0.4, 1.85, PIER, bevel=0.02)
    if wall.b.level:
        return glass.fill(CLEAR)
    low, middle, top = glass.rows(2.45, 0.68, None)
    widths = (1.2, 1.75, 1.5, None)
    for row in (middle, top):
        for i, cell in enumerate(row.cols(*widths)):
            if row is top and i in (1, 3):
                cell = cell.hole(cell.w - 0.16, cell.h - 0.12, material=SILVER).recess(0.04, SILVER)
                cell.louvres(GREY, pitch=0.1) if i == 1 else cell.fill(CLEAR)
            else:
                cell.window(CLEAR, BAR, bar=0.06, inset=0.05)
    wall.box(glass.u0, glass.u1, low.v1 - 0.04, low.v1 + 0.04, 0.0, 0.06, SILVER)
    for i, cell in enumerate(low.cols(1.2, 0.35, 1.05, 0.8, 1.95, None)):
        if i not in (2, 4):
            cell.window(CLEAR, BAR, bar=0.05, inset=0.05)
            wall.box(cell.u0, cell.u1, cell.v0, cell.v0 + 0.12, 0.0, 0.05, WHITE)
            continue
        leaves = 1 if i == 2 else 2
        cell.doors(WHITE, CLEAR, leaves=leaves, height=2.4, bar=0.13)
        for n in range(leaves):  # The broad middle rail of each leaf.
            u = cell.u0 + cell.w / leaves * n
            wall.box(u + 0.13, u + cell.w / leaves - 0.13, cell.v0 + 0.9, cell.v0 + 1.1, cell.d - 0.03, cell.d + 0.026, WHITE)
    wall.box(bay.u1 - 0.42, bay.u1 - 0.3, 1.5, 1.68, -0.06, 0.03, DARK)  # Card reader.


def solar(b, deck):
    """Tilted panels on racks in the sunken roof, facing south."""
    for x, z, count in ((13.5, 66.0, 3), (17.5, 69.0, 4), (25.5, 66.0, 4), (30.0, 62.5, 3), (36.5, 54.0, 2), (3.8, 49.5, 2)):
        spot = b.place(x, z, 150, y=deck)
        w = 2.1 * count / 2
        for u in (-w + 0.2, w - 0.2):
            spot.box(u - 0.03, u + 0.03, 0, 1.0, -0.6, -0.54, BAR, back=True)
        spot.plate([(-w, 0.38, 0.6), (w, 0.38, 0.6), (w, 1.08, -0.6), (-w, 1.08, -0.6)], "plastic#18222e")
        spot.plate([(w, 0.33, 0.6), (-w, 0.33, 0.6), (-w, 1.03, -0.6), (w, 1.03, -0.6)], GREY)


def build(b):
    b.ground = 0.95
    blocks = b.city_blocks(parapet=0.3, tolerance=0.2)
    rim, deck = 66.14 - b.ground, 62.05 - b.ground
    plan = rounded(HALF, ROUND, PANES)
    plant = [k for k in blocks if city.area(k.outline) < 320 and k.top > deck + 1]
    b.blocks[:] = plant
    foot = b.block(rounded(HALF - 1.5, ROUND - 1.5, 48), START, parapet=0.0, material=CLEAR)
    foot.bend, foot.roofed = 100, True
    # Two long plant rooms around the core and a pair of boxes east of it. All stay below the rim, out of sight from the ground.
    rooms = [b.block(points, top - b.ground, deck, 0.0, GREY) for points, top in (
        ([(8.18, 50.13), (16.0, 63.95), (17.5, 63.07), (10.33, 50.78), (9.5, 49.36)], 65.1), ([(22.23, 41.93), (9.5, 49.36), (10.33, 50.78), (15.93, 47.59), (19.14, 45.81), (23.12, 43.49)], 65.2),
        ([(23.61, 53.58), (25.88, 57.55), (29.92, 55.2), (27.74, 51.53), (27.56, 51.21)], 64.8), ([(29.92, 55.2), (34.04, 52.74), (32.0, 49.06), (27.74, 51.53)], 65.1))]

    lines = floor_lines(rim - 0.65)
    skin(b, plan, lines)
    b.flat(plan, START, "metal#cfd2d2", down=True)
    for i in range(0, PANES if b.level == 0 else 0, 2):  # Joints between the panels under the skin.
        (x, z), (e, f) = plan[i], [CENTRE[k] + (plan[i][k] - CENTRE[k]) * 0.915 for k in (0, 1)]
        wide = math.dist((x, z), (e, f)) / 0.008
        p, q = -(f - z) / wide, (e - x) / wide
        b.mesh.face(DARK, [(m, b.ground + START - 0.013, n) for m, n in ((x - p, z - q), (e - p, f - q), (e + p, f + q), (x + p, z + q))], [(0, 0)] * 4, 0, 0.5)
    # The bright rim, the walkway behind the skin and the sunken roof.
    inner, outer = (rounded(HALF + d, ROUND + d, PANES if b.level < 2 else 36) for d in (-2.4, 0.15))
    band(b, outer, rim - 0.65, rim, WHITE, body=True)
    if b.level < 2:
        ring(b, plan, outer, rim - 0.65, WHITE, down=True)
    ring(b, outer, inner, rim, WHITE)
    band(b, inner, deck, rim, GREY, inward=True)
    b.flat(inner, deck, GRAVEL, body=True)

    base(b, foot)
    for block in plant + rooms:
        for wall in block.walls:
            wall.cell.panels(GREY, 3.6, 2.4)
        block.roof(GRAVEL, coping=GREY)
    solar(b, deck)
    b.unit(33.0, 47.0, 2.2, 4.0, 2.0, facing=60, y=deck)
    b.unit(9.5, 45.5, 1.8, 2.6, 1.7, facing=330, y=deck)
    for x, z in ((25.5, 40.0), (28.5, 41.5), (12.0, 67.0)):
        b.stack(x, z, 2.4, y=deck)
