"""Olympic Oval: one huge folded metal roof on slanting concrete legs, a ribbon of glass on a ledge all the way
round, and a link of four pale boxes around a glazed cross that leads to Kinesiology."""
import math

from kit import city

CONCRETE, WORN, STAIN = "concrete#aea692", "concrete#8f887a", "concrete#6d675b"
ROOF, SEAM, FOLD, GUTTER, EDGE = "metal#c9cdd6", "metal#aeb3bf", "metal#858c9b", "metal#c3c6cb", "metal#8b8784"
GLASS, FRAME, BLUE, DARK = "glass#5b6d77", "metal#d6dadb", "paint#34508c", "metal#3a3835"
BUFF, WHITE, ROOFLIGHT, GRAVEL = "concrete#c9c0a6", "metal#dfe1e0", "glass#7d94a3", "gravel#a9a8a3"

# The hall has its own directions: s runs along it to the south-east, t across it to the north-east.
CENTRE, ALONG, ACROSS = (-463.0, 104.25), (0.4955, 0.8686), (0.8686, -0.4955)
BAY = 18.43  # From leg to leg on the long sides.
QUARTER = [(101.0, 0.0), (98.1, 15.5), (88.1, 31.7), (73.1, 42.0), (55.3, 45.6)]
# Heights over the floor: ledge, top of the ribbon window, underside and top of the metal edge, start of the roof.
LEDGE, HEAD, EAVES, RIM, START = 3.3, 6.4, 7.45, 8.45, 8.95
BASE, WINDOW = 0.95, 0.5  # The base wall stands this far behind the edge, the window this far in front of the base.
PIER = 0.85


def spot(s, t):
    return CENTRE[0] + ALONG[0] * s + ACROSS[0] * t, CENTRE[1] + ALONG[1] * s + ACROSS[1] * t


def ring():
    """Corners of the roof edge."""
    right = QUARTER + [(-s, t) for s, t in QUARTER[::-1]]
    points = [spot(*p) for p in right + [(-s, -t) for s, t in right[1:-1]]]
    return points if city.area(points) > 0 else points[::-1]


# --- the roof ----------------------------------------------------------------------------

def facets():
    """Triangles of the folded roof as (s, t, height), anticlockwise from above is sorted out later."""
    low = city.offset([(s, -t) for s, t in _full()], -1.4)
    edge = {k: v for k, v in zip(_full(), [(s, -t) for s, t in low])}
    out = []
    for j in (-1, 1):
        # Along one side: feet at the edge, crossings a quarter of the way over, and the ridge.
        foot = {k: (k * BAY, j * edge[(55.3, 45.6)][1], START) for k in range(-3, 4)}
        cross = {k + 0.5: ((k + 0.5) * BAY, j * 22.2, 18.15) for k in range(-3, 3)}
        fold = {k: (k * BAY, j * 22.1, 17.2) for k in range(-2, 3)}
        ridge = {k: (k * BAY, 0.0, 20.9) for k in range(-3, 4)}
        for i in (-1, 1):
            foot[4 * i] = (i * edge[(73.1, 42.0)][0], j * edge[(73.1, 42.0)][1], START)
            cross[3.5 * i], cross[4.5 * i] = (i * 64.8, j * 22.2, 17.65), (i * 81.9, j * 18.5, 14.65)
            fold[3 * i], fold[4 * i] = (i * 55.4, j * 21.9, 16.95), (i * 73.4, j * 19.9, 15.25)
            ridge[4 * i], ridge[5 * i] = (i * 74.0, 0.0, 18.85), (i * 90.0, 0.0, 13.75)
            tip, first, second = [(i * edge[q][0], j * edge[q][1], START) for q in QUARTER[:3]]
            out += [(foot[4 * i], second, cross[4.5 * i]), (second, first, cross[4.5 * i]), (first, ridge[5 * i], cross[4.5 * i]),
                    (first, tip, ridge[5 * i]), (ridge[5 * i], ridge[4 * i], cross[4.5 * i])]
        for k in range(-4, 5):
            for h in (-0.5, 0.5):
                out += [(foot[k], cross[k + h], fold[k]), (ridge[k], fold[k], cross[k + h])]
        for k in range(-4, 4):
            out += [(foot[k], foot[k + 1], cross[k + 0.5]), (ridge[k], ridge[k + 1], cross[k + 0.5])]
    return out


def _full():
    right = QUARTER + [(-s, t) for s, t in QUARTER[::-1]]
    return right + [(-s, -t) for s, t in right[1:-1]]


sub = lambda p, q: tuple(a - b for a, b in zip(p, q))
add = lambda p, q, k=1.0: tuple(a + b * k for a, b in zip(p, q))
dot = lambda p, q: sum(a * b for a, b in zip(p, q))


def unit(p):
    k = math.sqrt(dot(p, p))
    return tuple(a / k for a in p)


def cross(p, q):
    return p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]


def bar(b, p, q, normal, width, up, material, body=False):
    """A flat strip `width` wide from p to q, lifted `up` along `normal`."""
    side = add((0, 0, 0), unit(cross(normal, sub(q, p))), width / 2)
    p, q = add(p, normal, up), add(q, normal, up)
    long = math.dist(p, q)
    b.mesh.face(material, (sub(p, side), sub(q, side), add(q, side), add(p, side)), ((0, 0), (long, 0), (long, width), (0, width)), 0.3, 0.15, 0.5, None, body)


def roof(b):
    folds = {}
    for number, corners in enumerate(facets()):
        world = [(*spot(s, t), v + b.ground) for s, t, v in corners]
        world = [(x, y, z) for x, z, y in world]
        normal = unit(cross(sub(world[1], world[0]), sub(world[2], world[0])))
        if normal[1] < 0:
            world, normal = world[::-1], tuple(-v for v in normal)
        # Sheets run level along the roof, so the seams show as rows with a second set up the slope.
        level = unit(cross((0, 1, 0), normal)) if normal[1] < 0.9995 else (1, 0, 0)
        level = level if dot(level, (ALONG[0], 0, ALONG[1])) > 0 else tuple(-v for v in level)
        rise = cross(normal, level)
        flat = [(dot(p, level), dot(p, rise)) for p in world]
        b.mesh.face(ROOF, world, flat, 0.0, 0.08 + 0.12 * b.chance(number), b.chance(number, 5), None, True)
        for p, q in zip(world, world[1:] + world[:1]):
            folds.setdefault(tuple(sorted((tuple(round(v, 2) for v in p), tuple(round(v, 2) for v in q)))), []).append(normal)
        if b.level == 0:
            seams(b, world, normal, flat, 0, 2.4)
            seams(b, world, normal, flat, 1, 1.2)
    for (p, q), normals in folds.items():
        if len(normals) < 2:
            continue  # The edge above the gutter.
        bar(b, p, q, unit(add(normals[0], normals[1])), 0.42, 0.09, FOLD)


def seams(b, world, normal, flat, axis, step):
    """Thin raised seams across one facet at every `step` metres of flat[axis]."""
    low, high = min(p[axis] for p in flat), max(p[axis] for p in flat)
    for i in range(math.ceil((low + 0.2) / step), math.floor((high - 0.2) / step) + 1):
        at, ends = i * step, []
        for (p, f), (q, g) in zip(zip(world, flat), zip(world[1:] + world[:1], flat[1:] + flat[:1])):
            if (f[axis] - at) * (g[axis] - at) < 0:
                ends.append(add(p, sub(q, p), (at - f[axis]) / (g[axis] - f[axis])))
        if len(ends) == 2 and math.dist(*ends) > 0.8:
            bar(b, *ends, normal, 0.05, 0.035, SEAM)


# --- the edge and the walls --------------------------------------------------------------

def between(b, outer, inner, low, high, material, body=False, dirt=0.2):
    """A strip from one outline at height `low` to a second one with the same corners at height `high`."""
    n = len(outer)
    for i in range(n):
        j = (i + 1) % n
        points = [(p[0], b.ground + v, p[1]) for p, v in ((outer[i], low), (outer[j], low), (inner[j], high), (inner[i], high))]
        wide, deep = math.dist(outer[i], outer[j]), math.dist(points[0], points[3])
        b.mesh.face(material, points, ((0, 0), (wide, 0), (wide, deep), (0, deep)), 0.1, dirt, 0.5, None, body)


def base(b, cell):
    """Precast panels in pairs with dark tapering brackets between them that carry the ledge."""
    if b.level:
        return cell.fill()
    parts = cell.cols(None, 0.16, None, 0.16, None, 0.16, None)
    for panel in parts[::2]:
        one, joint, two = panel.cols(None, 0.025, None)
        one.fill(dirt=(0.3, 0.15))
        two.fill(dirt=(0.3, 0.15))
        joint.recess(0.03).fill(STAIN)
    for slot in parts[1::2]:
        slot.recess(0.12, STAIN).fill(STAIN, dirt=(0.7, 0.9))


def bay(b, cell, door=None):
    """One bay between two legs."""
    wall = cell.wall
    left, middle, right = cell.cols(PIER, None, PIER)
    left.fill()
    right.fill()
    low, ribbon, frieze = middle.rows(LEDGE + 0.12 - wall.bottom, HEAD - LEDGE - 0.12, None)
    u0, u1 = middle.u0, middle.u1
    if door is None:
        base(b, low)
    else:
        # A pair of blue steel doors in the base.
        before, opening, after = low.cols(door, 2.0, None)
        foot = wall.ground((opening.u0 + opening.u1) / 2) + 0.05 - wall.bottom
        sill, leaves, over = opening.rows(foot, min(2.2, opening.h - foot - 0.4), None)
        for part in (before, after, sill, over):
            part.fill()
        inner = leaves.recess(0.18)
        inner.panels(BLUE, 1.0, 3.0, gap=0.012)
        if b.level == 0:
            for side in (-0.12, 0.12):
                u, v = (inner.u0 + inner.u1) / 2 + side, inner.v0 + 1.0
                wall.tube([(u, v, inner.d), (u, v, inner.d + 0.07), (u, v + 0.18, inner.d + 0.07), (u, v + 0.18, inner.d)], 0.014, FRAME, 5)
        wall.box((inner.u0 + inner.u1) / 2 - 0.16, (inner.u0 + inner.u1) / 2 + 0.16, inner.v1 + 0.22, inner.v1 + 0.4, 0, 0.16, DARK)
        wall.light((inner.u0 + inner.u1) / 2, inner.v1 + 0.21, 0.09, 0.22, 0.1)
    # The ledge: a sloping underside and a thin lip.
    lip = WINDOW + 0.16
    wall.run(u0, u1, [(LEDGE - 0.32, 0.0), (LEDGE, lip - 0.02), (LEDGE, lip), (LEDGE + 0.1, lip), (LEDGE + 0.12, 0.0)][:4 if b.level == 2 else 5],
             CONCRETE, dirt=0.45, caps=b.level == 0, body=False)
    if b.level == 0:
        wall.run(u0, u1, [(LEDGE + 0.1, lip), (LEDGE + 0.1, lip + 0.02), (LEDGE + 0.135, lip + 0.02), (LEDGE + 0.135, WINDOW)], EDGE)
    width = ribbon.w / 8
    ribbon.raised(WINDOW).curtain(GLASS, FRAME, cols=[width] * 8, rows=[ribbon.h * k / 4 for k in (1, 2, 3)], cap=0.075, out=0.08)
    frieze.raised(WINDOW - 0.12).fill(dirt=(0.35, 0.2))


def leg(b, x, z, out):
    """A slanting leg from the metal edge to a foot in the lawn, with the pier behind it."""
    turn = math.degrees(math.atan2(out[0], -out[1]))
    f = b.place(x, z, turn, y=0.0)
    f.box(-PIER, PIER, min(f.ground(u, -BASE) for u in (-1, 0, 1)) - 0.5, EAVES, -BASE - 0.4, -0.3, CONCRETE, bevel=0.04)
    half, thick, cut, reach = 0.62, 1.2, 0.27, 7.6
    foot = f.ground(0, reach)
    top, end = (-0.35, 8.25), (reach + 0.45, foot - 0.4)
    long = math.dist(top, end)
    way = ((end[0] - top[0]) / long, (end[1] - top[1]) / long)
    down = (way[1], -way[0])  # Square to the leg, towards the wall and the ground.
    at = lambda along, deep: (top[0] + way[0] * along + down[0] * deep, top[1] + way[1] * along + down[1] * deep)
    # Where the underside passes a given distance from the wall, and where it goes into the ground.
    under = lambda d: at(0, thick)[1] + (d - at(0, thick)[0]) * way[1] / way[0]
    heel = at(0, thick)[0] + (end[1] - at(0, thick)[1]) * way[0] / way[1]
    line = [(d, v) for d, v in ((heel, end[1]), (1.75, under(1.75)), (0.75, under(1.75) + 1.45), (-0.3, under(1.75) + 1.55))]
    outline = [at(long, cut), *line, (-0.35, EAVES), at(0, cut)]
    for u, way_out in ((half, 1), (-half, -1)):
        flat = [(u, v, d) for d, v in outline]
        f.plate(flat if way_out > 0 else flat[::-1], CONCRETE, dirt=0.3, rnd=b.chance(x, u))
    for (d0, v0), (d1, v1) in zip(line, line[1:]):
        f.plate([(-half, v0, d0), (-half, v1, d1), (half, v1, d1), (half, v0, d0)], CONCRETE, dirt=0.35)
    steps = 5 if b.level == 0 else 1
    for i in range(steps):
        a, e = long * i / steps + (0.012 if i else 0), long * (i + 1) / steps
        rows = [(-half, cut), (-half + cut, 0.0), (half - cut, 0.0), (half, cut)]
        for (ua, da), (ub, db) in zip(rows, rows[1:]):
            (d0, v0), (d1, v1), (d2, v2), (d3, v3) = at(e, da), at(e, db), at(a, db), at(a, da)
            f.plate([(ua, v0, d0), (ub, v1, d1), (ub, v2, d2), (ua, v3, d3)], WORN, dirt=0.35 + 0.3 * b.chance(x, i), edge=0.3, rnd=b.chance(x, i, 3))
    if b.level < 2:
        f.box(-0.95, 0.95, foot - 0.4, foot + 0.07, reach - 2.0, reach + 0.75, WORN, bevel=0.02)


def hall(b):
    edge = ring()
    shell = b.block(city.offset(edge, -BASE), EAVES, parapet=0.0, material=CONCRETE)
    shell.roofed = True
    return edge, shell


def dress_hall(b, edge, shell):
    for wall in shell.walls:
        long = wall.width > 60
        bays = wall.cell.bays(BAY) if long else [wall.cell]
        for i, cell in enumerate(bays):
            # The lawn is low beside the first leg of the long side and the last one before the south end.
            blue = 0.9 if long and wall.facing in ("SW", "W") and i == 0 else 13.2 if wall.facing in ("S", "SW") and not long and wall.points[-1][0] < -455 else None
            bay(b, cell, blue)
    # The metal edge: panels, a flashing above them, and a pale gutter that slopes up to the roof.
    for p, q in zip(edge, edge[1:] + edge[:1]):
        face = b.wall([p, q], EAVES - 0.03, RIM, EDGE)
        panels, flashing = face.cell.rows(0.8, None)
        panels.panels(EDGE, 1.8, 0.8, gap=0.018, depth=0.03)
        flashing.fill(EDGE)
    between(b, edge, city.offset(edge, -1.4), RIM, START, GUTTER, body=True, dirt=0.4)
    between(b, city.offset(edge, -BASE), edge, EAVES - 0.03, EAVES - 0.03, EDGE, dirt=0.35)
    # Legs under every fold of the roof. The link takes the place of the middle one on its side.
    n = len(edge)
    for i in range(n):
        before, here, after = edge[i - 1], edge[i], edge[(i + 1) % n]
        (ax, az), (bx, bz) = [(-(q[1] - p[1]) / math.dist(p, q), (q[0] - p[0]) / math.dist(p, q)) for p, q in ((before, here), (here, after))]
        k = math.hypot(ax + bx, az + bz)
        leg(b, *here, ((ax + bx) / k, (az + bz) / k))
    for side in (-1, 1):
        for k in range(-2, 3):
            if side < 0 or k:
                leg(b, *spot(k * BAY, side * 45.6), (ACROSS[0] * side, ACROSS[1] * side))


def lean_to(b, s0, s1):
    """The low lean-to along the lane side, between the legs."""
    line = [spot(s1, 48.8), spot(s0, 48.8)]
    wall = b.wall(line, None, 2.75, CONCRETE)
    wall.cell.panels(CONCRETE, 3.0, 5.0, gap=0.02)
    deep = 48.8 - 45.6 + BASE
    wall.plate([(0, 2.75, 0), (wall.width, 2.75, 0), (wall.width, LEDGE - 0.3, -deep), (0, LEDGE - 0.3, -deep)], GRAVEL, body=True)
    wall.box(-0.05, wall.width + 0.05, 2.68, 2.86, -0.3, 0.05, GUTTER, back=True)
    for u, points in ((0.0, [(0, wall.bottom, -deep), (0, wall.bottom, 0), (0, 2.75, 0), (0, LEDGE - 0.3, -deep)]),
                      (wall.width, [(wall.width, wall.bottom, 0), (wall.width, wall.bottom, -deep), (wall.width, LEDGE - 0.3, -deep), (wall.width, 2.75, 0)])):
        wall.plate(points, CONCRETE)


# --- the link ----------------------------------------------------------------------------

BOXES = [[(-409.1, 69.8), (-415.1, 59.3), (-404.3, 53.2), (-403.0, 54.1), (-397.3, 63.1)],
         [(-393.9, 61.2), (-398.6, 51.6), (-399.0, 50.0), (-388.3, 43.9), (-382.3, 54.6)],
         [(-378.9, 60.3), (-373.0, 70.8), (-383.7, 77.0), (-385.1, 76.4), (-390.8, 67.1)],
         [(-394.1, 68.9), (-389.4, 78.6), (-389.0, 80.0), (-399.9, 86.3), (-405.8, 75.6)]]
# The two glazed arms: ridge from end to end, half width, height of the eaves.
ARMS = [((-423.1, 81.5), (-375.3, 54.4), 3.3, 6.0), ((-400.7, 52.4), (-387.2, 77.8), 2.0, 6.9)]


def link(b):
    boxes = [b.block(outline, 6.6, parapet=0.45, material=BUFF) for outline in BOXES]
    arms = []
    for p, q, half, eaves in ARMS:
        dx, dz = [(q[k] - p[k]) / math.dist(p, q) for k in (0, 1)]
        outline = [(p[0] - dz * half, p[1] + dx * half), (q[0] - dz * half, q[1] + dx * half), (q[0] + dz * half, q[1] - dx * half), (p[0] + dz * half, p[1] - dx * half)]
        arm = b.block(outline, eaves, parapet=0.0, material=BUFF)
        arm.roofed = True
        arms.append((arm, p, q, half, eaves))
    return boxes, arms


def dress_link(b, boxes, arms):
    for box in boxes:
        for wall in box.walls:
            wall.cell.panels(BUFF, 3.0, 3.6, gap=0.02) if wall.width > 5 else wall.cell.fill()
        box.roof(GRAVEL, coping=WHITE, inside=BUFF)
        x, z = [sum(p[k] for p in box.outline) / len(box.outline) for k in (0, 1)]
        b.unit(x, z, 1.7, 1.7, 0.75, facing=150, material=DARK, y=6.6, fans=0)
        box.clutter(seed=round(x), count=2)
    top = 10.2 - 1.76
    for arm, p, q, half, eaves in arms:
        for wall in arm.walls:
            if wall.width > 10:
                foot, glazed = wall.cell.rows(0.5 - wall.bottom, None)
                foot.fill()
                glazed.curtain(GLASS, WHITE, cols=1.5, rows=(2.4,), cap=0.07)
            else:
                foot, front = wall.cell.rows(-wall.bottom, None)
                foot.fill()
                left, door, right = front.cols(None, 2.4, None)
                for side in (left, right):
                    side.curtain(GLASS, WHITE, cols=1.5, rows=(2.4,), cap=0.07)
                low, high = door.rows(2.5, None)
                low.doors(WHITE, GLASS)
                high.curtain(GLASS, WHITE, cols=1.2, cap=0.07)
                wall.plate([(0, eaves, 0), (wall.width, eaves, 0), (wall.width / 2, top, 0)], ROOFLIGHT, body=False)
                if b.level < 2:
                    for a, e in (((0, eaves), (wall.width / 2, top)), ((wall.width / 2, top), (wall.width, eaves))):
                        wall.tube([(a[0], a[1], 0.03), (e[0], e[1], 0.03)], 0.06, WHITE)
        (dx, dz), long = [(q[k] - p[k]) / math.dist(p, q) for k in (0, 1)], math.dist(p, q)
        slope = math.hypot(half, top - eaves)
        for side in (-1, 1):
            nx, nz = dz * side, -dx * side
            at = lambda along, up: (p[0] + dx * along + nx * half * (1 - up), b.ground + eaves + (top - eaves) * up, p[1] + dz * along + nz * half * (1 - up))
            normal = unit((nx * (top - eaves), half, nz * (top - eaves)))
            face = [at(0, 0), at(long, 0), at(long, 1), at(0, 1)]
            flat = [(0, 0), (long, 0), (long, slope), (0, slope)]
            b.mesh.face(ROOFLIGHT, face[::-1] if side > 0 else face, flat[::-1] if side > 0 else flat, 0, 0.35, 0.4, None, True)
            count = round(long / 1.5)
            for i in range(count + 1) if b.level < 2 else ():
                bar(b, at(long * i / count, 0), at(long * i / count, 1), normal, 0.08, 0.05, WHITE)
            for up in (0.03, 0.97):
                bar(b, at(0, up), at(long, up), normal, 0.16, 0.06, WHITE)


def build(b):
    b.ground, b.material = 1.76, CONCRETE  # The floor of the link.
    edge, shell = hall(b)
    boxes, arms = link(b)
    dress_hall(b, edge, shell)
    lean_to(b, -37.5, -7.6)
    lean_to(b, 7.8, 33.5)
    roof(b)
    dress_link(b, boxes, arms)
    # The name on a concrete block by the lane.
    stone = b.place(-406.5, 48.5, 332, y=0.0)
    low = stone.ground(0) - 0.2
    stone.box(-0.9, 0.9, low, low + 1.35, -0.25, 0.25, CONCRETE, bevel=0.03, back=True)
    stone.box(-0.75, 0.75, low + 0.45, low + 1.2, 0.25, 0.29, "metal#5a3029")
    stone.sign("Olympic Oval", -0.66, low + 0.98, 0.12, WHITE, d=0.29, depth=0.03)
    stone.sign("Anneau Olympique", -0.66, low + 0.78, 0.12, WHITE, d=0.29, depth=0.03)


# Pictures from where people stand: the lawn, the lane, the link, and high above.
VIEWS = {
    "lawn": ((-512, 1.7, 165), (-478, 5, 120)),
    "corner": ((-400, 1.7, 215), (-425, 6, 175)),
    "leg": ((-440, 1.7, 215), (-446, 5, 196)),
    "link": ((-405, 1.7, 30), (-398, 4, 60)),
    "lane": ((-396, 1.7, 96), (-428, 5, 68)),
    "air": ((-600, 90, 230), (-463, 5, 104)),
    "far": ((-520, 25, 330), (-463, 8, 104)),
}
