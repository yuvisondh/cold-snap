"""Cenovus Spo'pi Solar House: one thick pale metal shell bent like a turtle's back, cedar walls set in under it,
a field of blue solar panels over the sunny half and a timber deck with a ramp."""
import math

SHELL, CEDAR, TIMBER, BLACK, FRAME = "metal#d5d7d6", "wood#c49a6c", "wood#b58a5a", "metal#2b2c2d", "metal#b9bdbe"
CELLS, WHITE, GLASS = "plastic#1f3a68", "metal#e6e8e8", "glass#5b6a70"

EAST, WEST, MIDDLE = -308.1, -319.95, -314.0
# The shell from the sunny edge to the back: z and height over the floor at the middle of the
# house, after the City's heights.
ARCH = [(-195.7, 2.25), (-197.2, 3.15), (-198.7, 3.95), (-200.1, 4.55), (-201.2, 4.65), (-202.4, 4.5), (-203.6, 4.0), (-204.7, 3.05), (-205.5, 2.15), (-206.2, 1.2)]
THICK = 0.25


def shell(x, k):
    """A point of the shell on station k: both edges bow out in the middle, and the ends lie lower."""
    z, y = ARCH[k]
    t = ((x - MIDDLE) / 6.05) ** 2
    south = (z + 200.8) / 5.1 if z > -200.8 else 0.0
    north = (-200.8 - z) / 5.4 if z < -200.8 else 0.0
    return x, y - 0.75 * t, z - 0.6 * t * south + 1.1 * t * north


def under(x, z):
    """Height of the shell's lower side over a plan point."""
    row = [shell(x, k) for k in range(len(ARCH))]
    for (_, ya, za), (_, yb, zb) in zip(row, row[1:]):
        if za >= z >= zb:
            return ya + (yb - ya) * (za - z) / (za - zb) - THICK - 0.03
    return row[-1][1] - THICK


def roof(b, f):
    """The shell: seamed top, boarded lower side and the thick metal edge."""
    p = lambda q, down=0.0: (q[0] - MIDDLE, q[1] - down, q[2])
    xs = [WEST + (EAST - WEST) * i / (12 if b.level == 0 else 6) for i in range((12 if b.level == 0 else 6) + 1)]
    n = len(ARCH)
    for xa, xb in zip(xs, xs[1:]):
        for k in range(n - 1):
            a, c, d, e = shell(xa, k), shell(xb, k), shell(xb, k + 1), shell(xa, k + 1)
            for t in ((a, c, d), (a, d, e)):
                f.plate([p(q) for q in t], SHELL, body=True, dirt=0.15)
                if b.level < 2:
                    f.plate([p(q, THICK) for q in t[::-1]], CEDAR, dirt=0.3)
        if b.level == 0:  # Standing seams on the part without panels.
            f.tube([p(shell(xa, k), -0.015) for k in range(3, n)], 0.018, SHELL, 4)
        for k, way in ((0, 1), (n - 1, -1)):
            a, c = shell(xa, k), shell(xb, k)
            edge = [p(a, THICK), p(c, THICK), p(c), p(a)]
            f.plate(edge[::way], SHELL, dirt=0.3)
    for x, way in ((EAST, 1), (WEST, -1)):
        for k in range(n - 1):
            a, c = shell(x, k), shell(x, k + 1)
            edge = [p(a, THICK), p(c, THICK), p(c), p(a)]
            f.plate(edge[::way], SHELL, dirt=0.25)


def solar(b, f):
    """Four rows of seven panels in white frames on rails, following the bend and reaching past the wall."""
    rows, cols, lift = 4, 7, 0.16
    zs = [-195.68, -196.87, -198.14, -199.41, -200.68]

    def point(x, z, up):
        k = next((i for i in range(3) if z >= ARCH[i + 1][0]), 3)
        t = (ARCH[k][0] - z) / (ARCH[k][0] - ARCH[k + 1][0])
        (_, ya, za), (_, yb, zb) = shell(x, k), shell(x, k + 1)
        return x - MIDDLE, ya + (yb - ya) * t + up, za + (zb - za) * t
    wide = (EAST - WEST - 0.5) / cols
    for i in range(cols):
        x0, x1 = WEST + 0.25 + wide * i, WEST + 0.25 + wide * (i + 1)
        for zn, zf in zip(zs, zs[1:]):
            gap = 0.012
            c = [(x0 + gap, zn - gap), (x1 - gap, zn - gap), (x1 - gap, zf + gap), (x0 + gap, zf + gap)]
            f.plate([point(x, z, lift) for x, z in c], WHITE, body=True)
            f.plate([point(x, z, lift - 0.04) for x, z in c[::-1]], WHITE, dirt=0.4)
            for (xa, za), (xb, zb) in zip(c, c[1:] + c[:1]) if b.level == 0 else ():
                f.plate([point(xa, za, lift - 0.04), point(xb, zb, lift - 0.04), point(xb, zb, lift), point(xa, za, lift)], WHITE)
            m = 0.045
            f.plate([point(x, z, lift + 0.012) for x, z in ((c[0][0] + m, c[0][1] - m), (c[1][0] - m, c[1][1] - m), (c[2][0] - m, c[2][1] + m), (c[3][0] + m, c[3][1] + m))], CELLS)
            if b.level == 0:  # Cell lines.
                for t in (0.2, 0.4, 0.6, 0.8):
                    x = c[0][0] + m + (c[1][0] - c[0][0] - 2 * m) * t
                    f.plate([point(x - 0.006, c[0][1] - m, lift + 0.024), point(x + 0.006, c[0][1] - m, lift + 0.024), point(x + 0.006, c[2][1] + m, lift + 0.024), point(x - 0.006, c[2][1] + m, lift + 0.024)], "metal#7f93b5")
                z = (c[0][1] + c[2][1]) / 2
                f.plate([point(c[0][0] + m, z + 0.006, lift + 0.024), point(c[1][0] - m, z + 0.006, lift + 0.024), point(c[1][0] - m, z - 0.006, lift + 0.024), point(c[0][0] + m, z - 0.006, lift + 0.024)], "metal#7f93b5")
        if b.level == 0:  # The clamps under the lower edge.
            for x in (x0 + wide * 0.25, x0 + wide * 0.75):
                u, v, d = point(x, zs[0], lift - 0.05)
                f.box(u - 0.03, u + 0.03, v - 0.06, v, d - 0.12, d - 0.03, BLACK, back=True)


def boards(b, wall, tops, holes=(), upright=False):
    """A cedar wall whose top follows the shell. `tops` is a function of u; `holes` are windows as (u0, u1, low, high, columns)."""
    us = sorted({0.0, wall.width, *(u for h in holes for u in h[:2]), *(wall.width * i / 8 for i in range(1, 8))})
    for ua, ub in zip(us, us[1:]):
        if ub - ua < 0.01:
            continue
        hole = next((h for h in holes if h[0] <= (ua + ub) / 2 <= h[1]), None)
        for low, high in ((wall.bottom, hole[2]), (hole[3], None)) if hole else ((wall.bottom, None),):
            ta, tb = (tops(ua), tops(ub)) if high is None else (high, high)
            if min(ta, tb) > low + 0.02:
                wall.plate([(ua, low, 0), (ub, low, 0), (ub, tb, 0), (ua, ta, 0)], CEDAR, body=True, dirt=0.15)
    wall.cell.used = True
    if b.level:
        steps = ()
    elif upright:
        steps = [i * 0.28 for i in range(1, int(wall.width / 0.28) + 1)]
        for u in steps:
            for low, high in clear(holes, u, tops(u)):
                wall.plate([(u - 0.006, low, 0.012), (u + 0.006, low, 0.012), (u + 0.006, high, 0.012), (u - 0.006, high, 0.012)], TIMBER, dirt=0.75)
    else:
        for i in range(1, 32):
            v = -0.5 + i * 0.16
            spans, start = [], None
            for j in range(int(wall.width / 0.1) + 1):
                u = min(j * 0.1, wall.width)
                free = tops(u) > v + 0.03 and not any(h[0] - 0.02 < u < h[1] + 0.02 and h[2] < v < h[3] for h in holes)
                if free and start is None:
                    start = u
                if start is not None and (not free or u + 0.1 > wall.width):
                    spans.append((start, u))
                    start = None
            for a, c in spans:
                if c - a > 0.1:
                    wall.plate([(a, v - 0.006, 0.012), (c, v - 0.006, 0.012), (c, v + 0.006, 0.012), (a, v + 0.006, 0.012)], TIMBER, dirt=0.75)
    for u0, u1, low, high, cols in holes:
        ends = [wall.at(u, 0, 0) for u in (u0, u1)]
        b.wall([(x, z) for x, _, z in ends], low, high).cell.recess(0.1, FRAME).window(GLASS, FRAME, cols=cols, bar=0.09, inset=0.03)


def clear(holes, u, top):
    out = [(-0.5, top - 0.03)]
    for u0, u1, low, high, _ in holes:
        if u0 - 0.02 < u < u1 + 0.02:
            out = [s for a, c in out for s in ((a, min(c, low)), (max(a, high), c)) if s[1] - s[0] > 0.05]
    return out


def fence(b, f, a, c, floor_a, floor_c, braces=True, first=0):
    """Timber rail with square posts, slim black bars and slanting braces towards the lawn; a and c are (u, d).
    `first` = 1 leaves out the post that another fence already has."""
    length = math.dist(a, c)
    mix = lambda t: (a[0] + (c[0] - a[0]) * t, floor_a + (floor_c - floor_a) * t, a[1] + (c[1] - a[1]) * t)
    n = max(1, round(length / 1.8))
    if b.level == 2:
        return
    for i in range(first, n + 1):
        u, v, d = mix(i / n)
        low = min(v - 0.15, f.ground(u, d) - 0.2)
        f.box(u - 0.05, u + 0.05, low, v + 1.12, d - 0.05, d + 0.05, TIMBER, back=True)
        if b.level == 0:
            f.box(u - 0.06, u + 0.06, v + 1.12, v + 1.16, d - 0.06, d + 0.06, BLACK, back=True)
            if braces and 0 < i < n:
                f.tube([(u, v - 0.04, d + 0.55), (u, v + 0.85, d + 0.03)], 0.035, TIMBER, 4)
                f.box(u - 0.14, u + 0.14, v - 0.12, v, d, d + 0.62, TIMBER)
    for up, thick in ((1.05, 0.05), (0.12, 0.035)):
        p, q = mix(0), mix(1)
        f.tube([(p[0], p[1] + up, p[2]), (q[0], q[1] + up, q[2])], thick, TIMBER, 4)
    if b.level == 0:
        m = round(length / 0.13)
        for i in range(1, m):
            u, v, d = mix(i / m)
            f.tube([(u, v + 0.12, d), (u, v + 1.05, d)], 0.008, BLACK, 3)


def deck(b, f, u0, u1, d0, d1, v):
    """Boards laid along the house over a lattice skirt."""
    f.box(u0, u1, v - 0.18, v, d0, d1, TIMBER, back=True)
    if b.level == 0:
        for i in range(1, int((d1 - d0) / 0.14)):
            d = d0 + i * 0.14
            f.plate([(u0, v + 0.013, d + 0.005), (u1, v + 0.013, d + 0.005), (u1, v + 0.013, d - 0.005), (u0, v + 0.013, d - 0.005)], CEDAR, dirt=0.85)


def lattice(b, f, a, c, top_a, top_c):
    """Crossed laths between the deck's edge and the ground; faces the left-hand side of a-c on a plan."""
    length = math.dist(a, c)
    if b.level == 2 or length < 0.3:
        return
    low = min(f.ground(*a), f.ground(*c)) - 0.1
    mix = lambda s: (a[0] + (c[0] - a[0]) * s / length, a[1] + (c[1] - a[1]) * s / length)
    top = lambda s: top_a + (top_c - top_a) * s / length
    f.plate([(a[0], low, a[1]), (c[0], low, c[1]), (c[0], top_c, c[1]), (a[0], top_a, a[1])], BLACK, dirt=0.6)
    if b.level:
        return
    out = (-(c[1] - a[1]) / length, (c[0] - a[0]) / length)
    for way, off in ((1, 0.015), (-1, 0.045)):
        for i in range(int((length + 2) / 0.22)):
            s0 = -1.0 + i * 0.22
            # The lath runs at 45 degrees; keep the part inside the strip.
            (sa, va), (sb, vb) = [(s0 + (v - low) * way + (0 if way > 0 else 1.0), v) for v in (low, max(top_a, top_c))]
            ts = [t / 12 for t in range(13) if 0 <= sa + (sb - sa) * t / 12 <= length and va + (vb - va) * t / 12 <= top(sa + (sb - sa) * t / 12)]
            if len(ts) < 2:
                continue
            p, q = [(sa + (sb - sa) * t, va + (vb - va) * t) for t in (ts[0], ts[-1])]
            (pu, pd), (qu, qd) = mix(p[0]), mix(q[0])
            f.tube([(pu + out[0] * off, p[1], pd + out[1] * off), (qu + out[0] * off, q[1], qd + out[1] * off)], 0.016, TIMBER, 3)


def build(b):
    b.ground, b.material = 4.45, CEDAR  # The floor.
    f = b.place(MIDDLE, 0, "S", y=0.0)  # u is x from the middle of the house, d is z.
    south, north, east, west = -196.75, -204.9, -308.75, -319.2
    walls = {
        "S": b.wall([(west, south), (east, south)], None, 3.0),
        "E": b.wall([(east, south), (east, north)], None, 4.5),
        "N": b.wall([(east, north), (west, north)], None, 3.0),
        "W": b.wall([(west, north), (west, south)], None, 4.5),
    }
    over = lambda wall: lambda u: under(wall.at(u, 0, 0)[0], wall.at(u, 0, 0)[2])
    w = walls["S"].width
    boards(b, walls["S"], over(walls["S"]), [(1.0, 1.95, 0.05, 2.15, 1), (2.15, 3.1, 0.05, 2.15, 1), (3.9, 5.1, 0.35, 2.15, 1), (5.5, 6.7, 0.35, 2.15, 1), (w - 2.4, w - 1.4, 0.05, 2.1, 1)], upright=True)
    boards(b, walls["N"], over(walls["N"]), [(3.0, 4.0, 1.0, 1.75, 1), (6.4, 7.4, 1.0, 1.75, 1)])
    boards(b, walls["E"], over(walls["E"]), [(0.8, 1.7, 0.05, 2.15, 1)])
    boards(b, walls["W"], over(walls["W"]), [(3.4, 5.0, 0.7, 2.1, 2)])
    roof(b, f)
    solar(b, f)
    # The cedar box that stands out at the east end, with a slot window, and a smaller one at the west end.
    for x0, x1, z0, z1, top in ((east, EAST + 0.5, -202.35, -199.65, 2.75), (WEST - 0.2, west, -201.9, -199.55, 2.7)):
        f.box(x0 - MIDDLE, x1 - MIDDLE, -1.2, top, z0, z1, CEDAR, back=True, body=True)
        f.box(x0 - MIDDLE - 0.03, x1 - MIDDLE + 0.03, top, top + 0.05, z0 - 0.03, z1 + 0.03, WHITE, back=True)
    side = b.place(EAST + 0.5, -201.0, "E", y=0.0)
    if b.level == 0:
        for i in range(1, 25):
            v = -0.5 + i * 0.13
            side.plate([(-1.35, v - 0.005, 0.012), (1.35, v - 0.005, 0.012), (1.35, v + 0.005, 0.012), (-1.35, v + 0.005, 0.012)], TIMBER, dirt=0.75)
    if b.level < 2:
        side.box(0.45, 0.75, 1.0, 2.0, 0, 0.03, FRAME)
        side.plate([(0.49, 1.04, 0.04), (0.71, 1.04, 0.04), (0.71, 1.96, 0.04), (0.49, 1.96, 0.04)], GLASS)
    # Deck along the sunny side, with a ramp down to the lawn at the west end.
    u0, u1, d0, d1 = west - MIDDLE, EAST - MIDDLE, south + 0.02, -193.9
    deck(b, f, u0, u1, d0, d1, -0.02)
    end = u0 - 5.2
    low = f.ground(end, d1 - 0.75) + 0.02
    ramp = [(end, low, d1), (u0, -0.02, d1), (u0, -0.02, d1 - 1.5), (end, low, d1 - 1.5)]
    f.plate(ramp, TIMBER, dirt=0.2)
    if b.level < 2:
        f.plate([(end, low - 0.3, d1), (u0, -0.2, d1), (u0, -0.02, d1), (end, low, d1)], TIMBER)
        f.plate([(u0, -0.2, d1 - 1.5), (end, low - 0.3, d1 - 1.5), (end, low, d1 - 1.5), (u0, -0.02, d1 - 1.5)], TIMBER)
        f.plate([(end, low - 0.3, d1 - 1.5), (u0, -0.2, d1 - 1.5), (u0, -0.2, d1), (end, low - 0.3, d1)], TIMBER, dirt=0.6)
    lattice(b, f, (u0, d1 - 0.13), (u1 - 0.13, d1 - 0.13), -0.18, -0.18)
    lattice(b, f, (u1 - 0.13, d1 - 0.13), (u1 - 0.13, d0), -0.18, -0.18)
    lattice(b, f, (u1 - 0.13, d0), (east - MIDDLE, d0), -0.18, -0.18)
    fence(b, f, (u0, d1 - 0.06), (u1 - 0.06, d1 - 0.06), 0.0, 0.0)
    fence(b, f, (u1 - 0.06, d1 - 0.06), (u1 - 0.06, d0 + 0.1), 0.0, 0.0, braces=False, first=1)
    fence(b, f, (u0, d0 + 0.08), (u0, d1 - 1.5), 0.0, 0.0, braces=False)
    fence(b, f, (u0, d1 - 0.06), (end, d1 - 0.06), 0.0, low, braces=False, first=1)
    fence(b, f, (u0, d1 - 1.44), (end, d1 - 1.44), 0.0, low, braces=False, first=1)
    for wall, u in ((walls["S"], 3.5), (walls["E"], 2.1)):
        wall.wall_light(u, 1.75, disc=True)


VIEWS = {
    "photo": ((-301.5, 0.6, -186.5), (-313, 1.6, -200)),
    "front": ((-316, 0.2, -182), (-314, 1.6, -198)),
    "ramp": ((-331, 0.9, -187), (-315, 1.4, -199)),
    "back": ((-300, 1.7, -216), (-313, 1.6, -203)),
    "air": ((-298, 14, -180), (-314, 1, -200)),
}
