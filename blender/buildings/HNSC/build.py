"""Hunter Student Commons: a flat glass box with black solar cells in its panes, a white steel ladder around the roof
edge, an east corner cut away over the doors, and a link to MacKimmie Tower behind a pale metal veil."""
import math

from kit import city

GLASS, LOW_GLASS, SOLAR = "glass#5d6f7c", "glass#56676b", "glass#1c222b"
CELLS = "glass#434d57"  # Solar cells from further away, where the clear gaps between them no longer show: a third of the pane is light.
FRAME, DARK, WHITE, STEEL = "metal#a7a8a4", "metal#2b2e31", "metal#e2e4e4", "metal#c3c7c9"
SOFFIT, VEIL, GRAVEL, RED = "metal#6e6963", "mesh#cbc5b8", "gravel#a5a7a8", "metal#d8463a"
CURB, SHADE, EDGE = "concrete#c9c7c1", "metal#d3d3cd", "metal#b3b8b7"
# The City roof outline, with the small jogs at the back of the link made straight.
OUTER = [(40.8, -42.0), (-33.3, 0.2), (-18.0, 27.1), (-11.5, 23.5), (-0.7, 42.6), (20.9, 30.2), (10.1, 11.2), (56.2, -15.1)]
PLANT, LIFT = [(-6.5, -7.3), (-24.1, 2.7), (-16.8, 15.4), (0.8, 5.4)], [(1.7, 0.4), (3.8, 4.2), (11.1, 0.1), (8.9, -3.7)]
FOOT, TOP, RIM, DECK = 3.4, 21.5, 21.96, 20.77
# Band, floor strip, three storeys, then the row of vents.
ROWS = (0.9, 1.4, 5.0, 5.0, 4.4)
FLOORS = (0.0, 5.7, 10.7, 15.7, 20.7, 25.7)
# The bite out of the east corner: how far along both walls at the ground, how high at the corner,
# and how deep its glass stands behind the edges.
REACH, HIGH, DEEP = 7.6, 9.7, 1.25


def cut_at(x):
    """Height of the cut, `x` metres from the east corner."""
    return HIGH * (1 - x / REACH)


def clip(points, corner, way):
    """The part of an outline of (u, v) points above the cut. The corner is at u = `corner`; `way` is 1 when u grows away from it."""
    past = lambda p: p[1] - cut_at((p[0] - corner) * way)
    out = []
    for a, c in zip(points, points[1:] + points[:1]):
        s, t = past(a), past(c)
        if s >= 0:
            out.append(a)
        if s * t < 0:
            k = s / (s - t)
            out.append((a[0] + (c[0] - a[0]) * k, a[1] + (c[1] - a[1]) * k))
    return out if len(out) > 2 else []


def bitten(b, wall, cell, corner, way):
    """The panes beside the cut corner, sheared off along it."""
    cell.used = True
    count = round(cell.w / 1.5)
    us = [cell.u0 + cell.w * i / count for i in range(count + 1)]
    vs = [FOOT]
    for h in ROWS[:3]:
        vs.append(vs[-1] + h)
    for i in range(count):
        for j in range(3):
            ring = clip([(us[i], vs[j]), (us[i + 1], vs[j]), (us[i + 1], vs[j + 1]), (us[i], vs[j + 1])], corner, way)
            for k in range(1, len(ring) - 1):
                tri = (ring[0], ring[k], ring[k + 1])
                b.mesh.face(GLASS, [wall.at(*p) for p in tri], [(u - us[0], v) for u, v in tri], 0, 0.15, b.chance(us[0], corner), None, True)
    if b.level == 2:
        return
    for u in us:
        low = max(FOOT, cut_at((u - corner) * way))
        if low < vs[-1] - 0.1:
            wall.box(max(u - 0.03, 0), min(u + 0.03, wall.width), low, vs[-1], 0, 0.1, FRAME)
    for v in vs[:-1] if b.level == 0 else ():
        x = REACH * (1 - v / HIGH)
        a, e = (max(cell.u0, corner + x), cell.u1) if way > 0 else (cell.u0, min(cell.u1, corner - x))
        if e - a > 0.1:
            wall.box(a, e, v - 0.03, v + 0.03, 0, 0.06, FRAME)


def solar(b, wall, density, corner=None, way=1):
    """Black cells inside the outer glass: whole panes, half panes or none, thinner where `density` falls."""
    count = round(wall.width / 1.5)
    pitch = wall.width / count
    v = FOOT
    for row, h in enumerate(ROWS):
        tall = h > 3
        for i in range(count):
            u = wall.width * i / count
            share = density((u + pitch / 2) / wall.width)
            rng = b.rng(f"cells{wall.points[0][0]:.0f} {row} {i}")
            picks = [rng.random() for _ in range(4)]
            for half in (0, 1) if tall else (0,):
                pick = picks[half * 2]
                if pick > share:
                    continue
                # Seven cells fill a pane; three or four of them leave a clear strip on one side.
                kind = picks[half * 2 + 1]
                first, last = (0, 7) if kind < 0.42 else ((0, 4) if kind < 0.7 else (3, 7))
                low = v + 0.08 + half * h * 0.5
                rows = int((h * (0.5 if tall else 1.0) - 0.12) / 0.2)
                a, e = u + 0.06 + first * 0.2, u + 0.06 + last * 0.2
                if corner is not None and any(low < cut_at((p - corner) * way) + 0.25 for p in (a, e)):
                    continue
                _cells(b, wall, a, last - first, low, rows, u)
        v += h


def _cells(b, wall, u, across, v, up, left):
    room = dict(rnd=b.chance(left, v), body=False, uv=(left, 0.0))
    if b.level:
        return wall.sheet(u + 0.03, u + across * 0.2 - 0.06, v, v + up * 0.2 - 0.03, 0.03, CELLS, **room)
    for i in range(across):
        wall.sheet(u + i * 0.2, u + i * 0.2 + 0.165, v, v + up * 0.2 - 0.035, 0.03, SOLAR, **room)
    for j in range(1, up):  # The clear gaps between rows of cells.
        wall.sheet(u, u + across * 0.2 - 0.035, v + j * 0.2 - 0.035, v + j * 0.2, 0.055, GLASS, **room)


def vents(b, wall):
    """The top row: framed sashes that open outwards at the bottom."""
    if b.level == 2:
        return
    count, v0, v1 = round(wall.width / 1.5), TOP - 1.32, TOP - 0.08
    for i in range(count):
        a, e = wall.width * i / count + 0.05, wall.width * (i + 1) / count - 0.05
        out = 0.2 if b.chance(i, wall.width) < 0.3 else 0.04
        rnd = b.chance(i, v0)
        wall.plate([(a, v0, out), (e, v0, out), (e, v1, 0.04), (a, v1, 0.04)], DARK, both=out > 0.1 and b.level == 0, rnd=rnd)
        lean = lambda t: out + (0.04 - out) * t + 0.03
        wall.plate([(a + 0.07, v0 + 0.08, lean(0.06)), (e - 0.07, v0 + 0.08, lean(0.06)), (e - 0.07, v1 - 0.08, lean(0.94)), (a + 0.07, v1 - 0.08, lean(0.94))],
                   SOLAR if b.chance(i, 7) < 0.35 else GLASS, rnd=rnd)


def strip(b, inner, outer, height, material, down=False, body=False):
    """Level strips between two outlines with the same corners."""
    for i in range(len(inner)):
        j = (i + 1) % len(inner)
        ring = [(p[0], b.ground + height, p[1]) for p in (outer[i], outer[j], inner[j], inner[i])]
        ring = ring[::-1] if down else ring
        b.mesh.face(material, ring, [(p[0], p[2]) for p in ring], 0.2, 0.3, 0.5, None, body)


def band(b, plan, low, high, material, inward=False):
    """An upright strip along an outline."""
    for p, q in zip(plan, plan[1:] + plan[:1]):
        w, y0, y1 = math.dist(p, q), b.ground + low, b.ground + high
        ring = [(p[0], y0, p[1]), (q[0], y0, q[1]), (q[0], y1, q[1]), (p[0], y1, p[1])]
        flat = [(0, low), (w, low), (w, high), (0, high)]
        b.mesh.face(material, ring[::-1] if inward else ring, flat[::-1] if inward else flat, 0.2, 0.2)


def bar(b, p, q, out, half, d0, d1, material):
    """A square steel bar between two world points. `out` is its outward direction; it reaches from d0 to d1 along that."""
    along = [(q[k] - p[k]) / math.dist(p, q) for k in range(3)]
    side = [out[1] * along[2] - out[2] * along[1], out[2] * along[0] - out[0] * along[2], out[0] * along[1] - out[1] * along[0]]
    move = lambda c, s, o: tuple(c[k] + side[k] * s + out[k] * o for k in range(3))
    ring, length, across = [(-half, d1), (half, d1), (half, d0), (-half, d0)], math.dist(p, q), 0.0
    for (s0, o0), (s1, o1) in zip(ring, ring[1:] + ring[:1]):
        wide = abs(s1 - s0) + abs(o1 - o0)
        b.mesh.face(material, (move(p, s1, o1), move(p, s0, o0), move(q, s0, o0), move(q, s1, o1)),
                    ((0, across + wide), (0, across), (length, across), (length, across + wide)), 0.2, 0.15)
        across += wide


def bite(b, east, south, north):
    """The cut corner over the doors. Its sloping glass stands `DEEP` behind the edges, between ribbed metal sides,
    and a big steel beam follows each edge. `south` and `north` are the directions from the corner along both walls."""
    k = math.hypot(south[0] + north[0], south[1] + north[1])
    look = (-(south[0] + north[0]) / k, -(south[1] + north[1]) / k)  # The way the doors face.

    def at(side, h, deep=0.0):
        x = REACH * (1 - h / HIGH)
        return (east[0] + side[0] * x - look[0] * deep, b.ground + h, east[1] + side[1] * x - look[1] * deep)

    mix = lambda p, q, t: tuple(p[k] + (q[k] - p[k]) * t for k in range(3))
    # The glass, in rows that narrow to the top.
    heights = [FOOT, 4.2, 5.6, 7.4, HIGH] if b.level == 0 else [FOOT, HIGH]
    for low, high in zip(heights, heights[1:]):
        a, c, d, e = at(south, low, DEEP), at(north, low, DEEP), at(north, high, DEEP), at(south, high, DEEP)
        wide = math.dist(a, c)
        ring, flat = ((a, c, d, e), ((0, low), (wide, low), (wide, high), (0, high))) if high < HIGH else ((a, c, d), ((0, low), (wide, low), (wide / 2, high)))
        b.mesh.face(GLASS, ring, flat, 0, 0.3, 0.4, None, True)
    # The metal sides, in ribs that run up along the edge.
    ribs = 5 if b.level == 0 else 1
    for side, turned in ((south, False), (north, True)):
        for i in range(ribs):
            s, t = DEEP * i / ribs, DEEP * (i + 1) / ribs
            ring = [at(side, FOOT, s), at(side, FOOT, t), at(side, HIGH, t), at(side, HIGH, s)]
            flat = [(s, 0), (t, 0), (t, 8), (s, 8)]
            b.mesh.face(SOFFIT, ring[::-1] if turned else ring, flat[::-1] if turned else flat, 0, 0.2 + 0.35 * (i % 2), b.chance(i, 3))
    # Outwards from the sloping glass: the way the doors look, and down.
    depth = REACH * k / 2
    long = math.hypot(depth, HIGH)
    out = (look[0] * HIGH / long, -depth / long, look[1] * HIGH / long)
    if b.level < 2:
        a, c = at(south, FOOT, DEEP), at(north, FOOT, DEEP)
        tip = at(south, HIGH, DEEP)
        for i in range(1, 5):
            bar(b, mix(a, c, i / 5), mix(mix(a, c, i / 5), tip, 0.97), out, 0.03, 0, 0.06, STEEL)
        for h in heights[1:-1]:
            bar(b, at(south, h, DEEP), at(north, h, DEEP), out, 0.04, 0, 0.08, STEEL)
        bar(b, a, c, out, 0.09, -0.05, 0.12, STEEL)
        for low, high in ((0.31, 0.08), (0.73, 0.92)):  # Two slanting posts stand before the doors and spread to the beams.
            bar(b, mix(at(south, -0.4, -0.2), at(north, -0.4, -0.2), low), mix(a, c, high), out, 0.09, -0.09, 0.09, STEEL)
    for side, (nx, nz) in ((south, (south[1], -south[0])), (north, side_normal(north))):
        nx, nz = (nx, nz) if nx * look[0] + nz * look[1] > 0 else (-nx, -nz)
        bar(b, at(side, -0.5), at(side, HIGH + 0.1), (nx, 0, nz), 0.2, -0.3, 0.12, STEEL)


def side_normal(d):
    """The plan direction a quarter turn from d."""
    return -d[1], d[0]


def frame(b, south, north):
    """The white steel ladder that floats around the roof edge on the two mall sides."""
    v, out = 23.7, 2.9
    for wall, u0, u1 in ((south, 1.0, south.width + out), (north, -out, north.width + 0.9)):
        for d in (0.15, out):
            wall.box(u0, u1, v - 0.11, v + 0.11, d - 0.09, d + 0.09, WHITE, back=True)
        if b.level == 2:
            continue
        count = round(wall.width / 1.5)
        for i in range(count + 1):
            u = wall.width * i / count
            if u < u0:
                continue
            wall.box(u - 0.05, u + 0.05, v - 0.07, v + 0.07, 0.24, out - 0.09, WHITE)
            if i % 3 == 1:
                wall.box(u - 0.07, u + 0.07, RIM, v - 0.11, 0.02, 0.16, WHITE, back=True)
                wall.tube([(u, RIM + 0.05, 0.1), (u, v - 0.1, 1.5)], 0.045, WHITE)


GLYPHS = {
    "U": [[(0, 1.6), (0, .4), (.12, .12), (.4, 0), (.85, 0), (1.13, .12), (1.25, .4), (1.25, 1.6), (.89, 1.6), (.89, .5), (.77, .36), (.48, .36), (.36, .5), (.36, 1.6)]],
    "C": [[(1.25, 1.15), (1.25, 1.3), (1.13, 1.5), (.9, 1.6), (.4, 1.6), (.12, 1.48), (0, 1.2), (0, .4), (.12, .12), (.4, 0), (.9, 0), (1.13, .1), (1.25, .3), (1.25, .45),
           (.89, .45), (.81, .36), (.46, .36), (.36, .5), (.36, 1.1), (.46, 1.24), (.81, 1.24), (.89, 1.15)]],
    "A": [[(0, 0), (.36, 0), (.625, 1.18), (.625, 1.6), (.4, 1.6)], [(.625, 1.18), (.89, 0), (1.25, 0), (.85, 1.6), (.625, 1.6)], [(.427, .3), (.823, .3), (.755, .6), (.495, .6)]],
    "L": [[(0, 0), (1.15, 0), (1.15, .36), (.36, .36), (.36, 1.6), (0, 1.6)]],
    "G": [[(1.25, 1.15), (1.25, 1.3), (1.13, 1.5), (.9, 1.6), (.4, 1.6), (.12, 1.48), (0, 1.2), (0, .4), (.12, .12), (.4, 0), (.9, 0), (1.13, .1), (1.25, .3), (1.25, .85),
           (.65, .85), (.65, .55), (.89, .55), (.89, .42), (.83, .36), (.46, .36), (.36, .5), (.36, 1.1), (.46, 1.24), (.81, 1.24), (.89, 1.15)]],
    "R": [[(0, 0), (.36, 0), (.36, 1.6), (0, 1.6)], [(.36, .6), (.9, .6), (1.15, .7), (1.25, .92), (1.25, 1.28), (1.15, 1.52), (.9, 1.6), (.36, 1.6), (.36, 1.28), (.84, 1.28), (.89, 1.2), (.89, 1.0), (.84, .92), (.36, .92)],
          [(.5, .62), (.85, 0), (1.25, 0), (.9, .62)]],
    "Y": [[(.445, 0), (.805, 0), (.805, .62), (1.25, 1.6), (.85, 1.6), (.625, .95), (.4, 1.6), (0, 1.6), (.445, .62)]],
}


# From photos hn_1 and hn_6: how wide each letter is, and the clear gap after it, before all of it is scaled to HEIGHT.
SPELLING = (("U", 1.17, 0.08), ("C", 1.26, 0.3), ("A", 1.22, 0.13), ("L", 0.93, 0.13), ("G", 1.14, 0.34), ("A", 1.22, 0.38), ("R", 1.13, 0.42), ("Y", 1.22, 0.0))
HEIGHT = 1.1


def letters(b, wall, middle, d):
    """Free-standing plain block letters on the paving, 1.1 m tall and 0.4 m thick, in a row 9 m long."""
    size = HEIGHT / 1.35
    long = sum(wide + gap for _, wide, gap in SPELLING) * size
    u = middle - long / 2
    base = min(wall.ground(u + long * i / 8, d) for i in range(9))
    for letter, wide, gap in SPELLING:
        shapes, wide, gap = GLYPHS[letter], wide * size, gap * size
        stretch, start = wide / max(p for shape in shapes for p, _ in shape), u
        u += wide + gap
        for shape in shapes:
            ring = [(start + p * stretch, base + q * HEIGHT / 1.6) for p, q in shape]  # The shapes are drawn 1.6 m tall.
            wall.plate([(p, q, d + 0.2) for p, q in ring], RED, rnd=0.5)
            if b.level == 2:
                continue
            wall.plate([(p, q, d - 0.2) for p, q in ring[::-1]], RED, rnd=0.5)
            for (p, q), (r, s) in zip(ring, ring[1:] + ring[:1]):
                wall.plate([(p, q, d - 0.2), (r, s, d - 0.2), (r, s, d + 0.2), (p, q, d + 0.2)], RED, rnd=0.5)


def veil(b, a, c, slant):
    """Expanded metal in front of the link's glass, from above the ground floor to the roof. `slant` is how far the
    sloping end stands back from the far corner at the bottom and at the top."""
    wall = b.wall([a, c], 4.2, TOP, VEIL)
    wall.cell.used = True
    low, high = wall.width - slant[0], wall.width - slant[1]
    wall.plate([(0, 4.2, 0), (low, 4.2, 0), (high, TOP, 0), (0, TOP, 0)], VEIL)
    if b.level == 2:
        return wall
    ends = lambda u: 4.2 if u <= low else 4.2 + (TOP - 4.2) * (u - low) / (high - low)
    for i in range(int(high / 1.5) + 1):
        wall.box(i * 1.5, i * 1.5 + 0.03, ends(i * 1.5), TOP, 0.0, 0.03, WHITE)
    for k in range(7):
        v = 4.2 + k * (TOP - 4.2) / 7
        wall.box(0, low + (high - low) * k / 7, v, v + 0.03, 0.0, 0.03, WHITE)
        if k % 2:
            wall.tube([(0.1, v, -0.12), (low + (high - low) * k / 7 - 0.1, v, -0.12)], 0.05, WHITE)
    wall.plate([(low - 0.06, 4.2, 0.04), (low + 0.06, 4.2, 0.04), (high + 0.06, TOP, 0.04), (high - 0.06, TOP, 0.04)], WHITE, both=True)
    return wall


def box_window(wall, u0, u1, v0, v1):
    """The bevelled aluminium window that pokes out through the veil."""
    out, back, rim = 1.3, -0.9, 0.55
    wall.run(u0, u1, [(v0, back), (v0, out)], STEEL)
    wall.run(u0, u1, [(v1, out), (v1, back)], STEEL)
    wall.post(v0, v1, [(u0, back), (u0, out)], STEEL)
    wall.post(v0, v1, [(u1, out), (u1, back)], STEEL)
    outer = [(u0, v0, out), (u1, v0, out), (u1, v1, out), (u0, v1, out)]
    inner = [(u0 + rim, v0 + rim, out - 0.5), (u1 - 0.3, v0 + rim, out - 0.5), (u1 - 0.3, v1 - rim, out - 0.5), (u0 + rim, v1 - rim, out - 0.5)]
    for i in range(4):
        j = (i + 1) % 4
        wall.plate([outer[i], outer[j], inner[j], inner[i]], SOFFIT if i == 2 else STEEL)
    (a, low, d), (c, high, _) = inner[0], inner[2]
    wall.sheet(a, c, low, high, d, GLASS, body=False)
    for t in (0.0, 0.33, 0.67, 1.0) if wall.b.level == 0 else ():
        u = a + (c - a - 0.05) * t
        wall.box(u, u + 0.05, low, high, d, d + 0.05, DARK)


def floor_lines(b, wall, corner=None, way=1):
    """The pale line at every floor, and the white edge of the ceiling below it that shows through the glass (photos hn_3, hn_6, hsc_land)."""
    v = FOOT
    for h in ROWS:
        reach = max(REACH * (1 - v / HIGH), 0) if corner is not None else 0
        a, e = (reach, wall.width) if way > 0 else (0, wall.width - reach)
        if v > FOOT:
            if b.level == 2:
                wall.sheet(a, e, v - 0.1, v + 0.1, 0.05, FRAME, body=False)
            else:
                wall.box(a, e, v - 0.06, v + 0.06, 0, 0.08, FRAME)
        if h > 3:
            wall.sheet(a, e, v + h - 0.48, v + h - 0.06, 0.012, EDGE, body=False)
        v += h


def blinds(b, wall):
    """White blinds let down to different heights behind some of the panes."""
    count, v = round(wall.width / 1.5), FOOT + ROWS[0] + ROWS[1]
    for h in ROWS[2:4] if b.level < 2 else ():
        for i in range(count):
            u, pick = wall.width * i / count, b.chance(i, v, wall.points[0][0])
            low = v + h * (0.35 + 2.2 * pick)
            if pick < 0.24 and (wall.facing != "SE" or wall.width - u > REACH) and (wall.width < 28 or wall.facing != "NE" or u > REACH):
                wall.sheet(u + 0.06, u + wall.width / count - 0.06, low, v + h - 0.05, 0.014, SHADE, body=False)
        v += h


def ground_floor(b, block):
    """Tall clear glass set back under the box, with doors where people go in."""
    for wall in block.walls:
        plinth, glazed = wall.cell.rows(0.12 - wall.bottom, None)
        plinth.fill(DARK)
        gaps, reader = (), None
        if wall.facing == "E":  # The doors under the cut corner.
            left, door, right = glazed.cols((wall.width - 2.4) / 2 + 0.6, 2.4, None)
            low, high = door.rows(2.38, None)
            low.doors(WHITE, LOW_GLASS)
            gaps, reader = [(door.u0, door.u1)], door.u1 + 0.3
            high.curtain(LOW_GLASS, WHITE, cols=1.2)
            for side in (left, right):
                side.curtain(LOW_GLASS, WHITE, cols=1.4, rows=(2.38,))
        elif wall.facing == "NE" and wall.points[0][0] < 30:  # The shared lobby beside the tower.
            left, one, two, three, right = glazed.cols(wall.width - 6.37, 2.4, 0.5, 2.4, None)
            for side in (left, two, right):
                side.curtain(LOW_GLASS, WHITE, cols=1.5, rows=(2.38,))
            for door in (one, three):
                door.doors(WHITE, LOW_GLASS)
            gaps, reader = [(one.u0, one.u1), (three.u0, three.u1)], three.u1 + 0.3
        else:
            glazed.curtain(LOW_GLASS, WHITE, cols=1.5, out=0.1, plate=True)
        wall.plinth(0.3, CURB, out=0.16, gaps=gaps)
        if b.level == 0 and reader:
            wall.box(reader - 0.04, reader + 0.04, 1.05, 1.18, 0.02, 0.05, DARK)


def build(b):
    b.ground, b.material = 1.0, WHITE
    # On the link's long sides the glass stands back behind the veil.
    skin = city.offset(OUTER, [-0.02, -0.02, -0.02, -0.9, -0.02, -0.9, -0.02, -0.02])
    corner = skin[7]
    south, north = ([(p[k] - corner[k]) / math.dist(p, corner) for k in (0, 1)] for p in (skin[6], skin[0]))
    upper = b.block(skin, DECK, foot=FOOT, parapet=TOP - DECK)
    # The ground floor: set back most on the north-east, and cut off square under the east corner.
    low = city.offset(skin, [-0.3, -0.3, -0.3, -0.3, -0.3, -0.3, -0.25, -1.1])
    first, last = [tuple(corner[k] + side[k] * REACH for k in (0, 1)) for side in (south, north)]
    span = [(last[k] - first[k]) / math.dist(first, last) for k in (0, 1)]
    meet = lambda p, q: _cross(first, span, p, [(q[k] - p[k]) / math.dist(p, q) for k in (0, 1)])
    ground = b.block([*low[:7], meet(low[6], low[7]), meet(low[7], low[0])], FOOT, parapet=0.0)
    plant, lift = b.block(PLANT, 23.83, parapet=0.3), b.block(LIFT, 25.5, parapet=0.2)
    # The end of the link, beside the tower, has a small roof of its own that stands a little higher.
    raised = b.block([(-5.45, 32.3), (-0.35, 41.31), (4.43, 38.58), (2.6, 35.4), (1.8, 35.9), (0.1, 33.0), (-1.1, 33.7), (-2.8, 30.8)], 22.15, foot=DECK, parapet=0.45)
    upper.roofed = ground.roofed = True

    for wall in upper.walls:
        count = round(wall.width / 1.5)
        pane, mall, end = wall.width / count, wall.facing == "SE" and wall.width > 40, wall.facing == "NE" and wall.width > 28
        rest = wall.cell
        if mall or end:
            below, rest = rest.rows(sum(ROWS[:3]), None)
            parts = below.cols(None, pane * 4) if mall else below.cols(pane * 4, None)[::-1]
            bitten(b, wall, parts[1], wall.width if mall else 0.0, -1 if mall else 1)
            rows = [*parts[0].rows(*ROWS[:2], None), *rest.rows(*ROWS[3:], None)]
        else:
            rows = rest.rows(*ROWS, None)
        for k, row in enumerate(rows):
            row.curtain(GLASS, FRAME, cols=pane)
        if mall:
            solar(b, wall, lambda t: 0.8 * min(1, max(0, (t - 0.22) / 0.33)), wall.width, -1)
            vents(b, wall)
            mall_wall = wall
        elif end:
            solar(b, wall, lambda t: 0.85 * min(1, max(0, (0.6 - t) / 0.22)), 0.0, 1)
            vents(b, wall)
            end_wall = wall
        elif wall.facing == "SW" and wall.width > 28:
            solar(b, wall, lambda t: 0.35)
        floor_lines(b, wall, wall.width if mall else 0.0 if end else None, -1 if mall else 1)
        if wall.facing != "NE" or wall.width > 28:  # Not behind the box window and the canopy.
            blinds(b, wall)
    ground_floor(b, ground)

    # Underside of the box, up to the cut, and the sloping face over the doors.
    x = REACH * (1 - FOOT / HIGH)
    away = [(south[k] + north[k]) / math.hypot(south[0] + north[0], south[1] + north[1]) * DEEP for k in (0, 1)]
    edge = [tuple(corner[k] + side[k] * x for k in (0, 1)) for side in (south, north)]
    b.flat([*skin[:7], edge[0], *[(p[0] + away[0], p[1] + away[1]) for p in edge], edge[1]], FOOT, WHITE, down=True)
    bite(b, corner, south, north)

    # Roof: a rim three metres wide, then the deck a step lower.
    inner = city.offset(OUTER, -3.1)
    lip = city.offset(OUTER, 0.05)
    strip(b, inner, lip, RIM, WHITE, body=True)
    band(b, lip, TOP, RIM, WHITE)
    strip(b, skin, lip, TOP, WHITE, down=True)
    band(b, inner, DECK, RIM, WHITE, inward=True)
    b.flat(inner, DECK, GRAVEL, body=True)
    for wall in raised.walls:
        wall.cell.fill()
    raised.roof(GRAVEL, coping=WHITE)
    frame(b, mall_wall, end_wall)
    for wall in plant.walls:
        curb, blades = wall.cell.rows(DECK + 0.4 - wall.bottom, None)
        curb.fill(STEEL)
        blades.louvres(STEEL, pitch=0.22)
    for wall in lift.walls:
        wall.cell.panels(WHITE, 2.1, 2.4)
    for block in (plant, lift):
        block.roof(GRAVEL, coping=STEEL)
    b.unit(-9.0, 0.5, 2.4, 4.2, 1.6, facing=150, y=23.83)
    b.unit(-16.5, 5.0, 2.4, 4.2, 1.6, facing=150, y=23.83)
    for row in range(4):  # Steel racks that wait for solar panels.
        spot = b.place(24.0 + row * 1.9, -17.5 + row * 3.3, 150, y=DECK)
        for d, v in ((0.0, 0.5), (1.3, 1.0)):
            spot.tube([(-8, v, -d), (8, v, -d)], 0.04, STEEL)
            for u in range(-8, 9, 4):
                spot.tube([(u, 0, -d), (u, v, -d)], 0.035, STEEL)
    upper.clutter(seed=4, count=10, keep=5.0)

    # The link: veils on both long sides, the box window, and the entrance canopy in the inner corner.
    screen = veil(b, OUTER[5], OUTER[6], (9.4, 6.8))
    box_window(screen, 7.2, 12.6, 5.0, 11.2)
    veil(b, OUTER[3], OUTER[4], (0.0, 0.0))
    porch = next(w for w in upper.walls if w.facing == "NE" and w.width < 25)
    porch.box(porch.width - 8.2, porch.width, FOOT - 0.12, FOOT + 0.6, 0.0, 3.0, DARK, back=False)
    porch.sign("Hunter Student Commons", porch.width - 7.6, FOOT + 0.24, 0.26, WHITE, d=3.02)
    porch.sign("& MacKimmie Tower", porch.width - 7.6, FOOT - 0.06, 0.26, WHITE, d=3.02)
    for k in range(4):
        porch.light(porch.width - 7.2 + k * 2.0, FOOT - 0.13, 1.6, 0.2, 0.2)
    end_wall.sign("Hunter Student Commons", end_wall.width - 0.6, FOOT + 0.22, 0.42, WHITE, d=0.12, align="RIGHT")
    if b.level == 0:  # Lights under the box, and a camera at the shared doors.
        end_wall.downlights(8.0, end_wall.width - 0.5, -0.9, -0.3, FOOT, 3.0, 0.16)
        porch.box(porch.width - 0.5, porch.width - 0.4, FOOT - 0.24, FOOT - 0.12, 0.4, 0.62, DARK, back=True)
    letters(b, mall_wall, 33.3, 3.5)

    # The rooms in the glass are 3.9 m tall and these are five: stretch them so that ceilings meet the floor lines.
    def storey(v):
        k = max(i for i, f in enumerate(FLOORS[:-1]) if v >= f or i == 0)
        return 3.9 * (k + min((v - FLOORS[k]) / (FLOORS[k + 1] - FLOORS[k]), 1.0))
    faces = b.mesh.faces
    for i, face in enumerate(faces):
        if face[0].startswith("glass"):
            faces[i] = (face[0], face[1], [(u, storey(p[1] - b.ground)) for (u, _), p in zip(face[2], face[1])], *face[3:])


def _cross(p, d, q, e):
    """Where two lines in plan meet."""
    t = ((q[0] - p[0]) * e[1] - (q[1] - p[1]) * e[0]) / (d[0] * e[1] - d[1] * e[0])
    return p[0] + d[0] * t, p[1] + d[1] * t
