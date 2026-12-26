"""Childcare Centre: four low wings round a hall with a pink hipped roof. Long pale walls with thick turquoise caps
run through between the wings, turquoise beams frame small open corners, and two green barrel vaults join the porch
and the garden to the hall."""
import math

PANEL, FIN, TEAL, WHITE, GREEN = "metal#cfc6b0", "metal#8b806f", "metal#86b1b2", "metal#e3e2dd", "metal#a7c4b0"
BLOCKWORK, PALE, GLASS, TILES, GRAVEL = "brick#97805f", "brick#bfb5a2", "glass#5e6d70", "roof#c08b83", "gravel#8d7f6c"

CENTRE = (315.7, -44.1)  # The middle of the hall. u runs from here to the west-south-west, d to the north-north-west.
WINGS = [  # Outlines and heights over the floor.
    ([(11.2, -8.2), (11.2, -14.7), (8.5, -14.7), (8.5, -17.5), (11.2, -17.5), (11.2, -21.8), (-0.5, -21.8), (-0.5, -19.9), (-7.5, -19.9),
      (-7.5, -21.8), (-18.1, -21.8), (-18.1, -12.8), (-16.7, -12.8), (-16.7, -8.3)], 3.7),
    ([(-5.4, 7.4), (-14.4, 7.4), (-14.4, 2.9), (-15.5, 2.9), (-15.5, -3.0), (-14.4, -3.0), (-14.4, -7.5), (-5.4, -7.5)], 3.7),
    ([(7.2, 8.3), (7.2, 18.3), (-8.3, 18.3), (-8.3, 16.0), (-9.5, 16.0), (-9.5, 13.1), (-8.3, 13.1), (-8.3, 8.3)], 3.7),
    ([(5.4, 7.4), (5.4, -7.4), (11.6, -7.4), (11.6, -3.7), (13.0, -3.7), (13.0, 3.8), (11.5, 3.8), (11.5, 7.4)], 3.7),
]
# Open corners framed by beams: two u and two d each. The last three run on along the edge as a single beam.
FRAMES = [(11.5, 15.3, 3.1, 7.4), (-17.9, -14.4, 2.9, 7.4), (11.6, 15.3, -7.4, -3.7)]
BEAMS = [(15.1, 15.35, -3.7, 3.1), (-17.95, -17.7, -7.5, 2.9), (11.0, 11.25, -17.5, -14.7)]
THROUGH = [(-6.0, -20.3, -22.9, -21.7), (12.2, -2.1, -22.8, -21.7), (-5.5, -20.4, -8.4, -7.4), (-5.5, -17.9, 7.3, 8.4), (16.2, 5.5, 7.35, 8.4),
           (16.3, 5.5, -8.25, -7.25), (8.2, 0.5, 18.2, 19.0), (-5.4, -11.1, 18.15, 19.0)]
SILL = 0.62


def spot(b, u, d):
    f = b.place(*CENTRE, 330, y=0.0)
    x, _, z = f.at(u, 0, d)
    return x, z


def panels(cell):
    if cell.wall.b.level == 2:
        cell.fill()
    elif cell.w > 0.05:
        cell.panels(PANEL, 3.2, 0.46, gap=0.022, depth=0.03)


def room(b, wall):
    """Block base with a metal sill, then panels and tall windows set back between dark upright returns."""
    base, body = wall.cell.rows(SILL - wall.bottom, None)
    base.fill(BLOCKWORK)
    wall.box(0, wall.width, SILL - 0.04, SILL + 0.02, 0, 0.07, WHITE)
    count = round(wall.width / 2.75)
    if not count:
        panels(body)
    else:
        for part in body.bays(wall.width / count):
            wide = min(1.3, part.w - 0.7)
            left, middle, right = part.cols((part.w - wide) / 2, wide, None)
            panels(left)
            panels(right)
            glazed, over = middle.rows(2.0, None)
            panels(over)
            glazed.recess(0.16, FIN).window(GLASS, WHITE, cols=1, rows=[0.3, 0.7], bar=0.06, inset=0.03)
            for u in (middle.u0 - 0.05, middle.u1 + 0.05) if b.level < 2 else ():
                wall.box(u - 0.05, u + 0.05, SILL + 0.02, wall.top - 0.24, 0, 0.13, FIN)
    wall.box(0, wall.width, wall.top - 0.24, wall.top + 0.02, 0, 0.1, TEAL)


def vault(b, f, middle, d0, d1, wide, ends):
    """A barrel vault in pale green metal over a passage, with a raised turquoise rim at each open end."""
    low, rise, n = 3.6, 2.0, 12 if b.level == 0 else 6
    arc = [(middle + wide * math.cos(math.pi * i / n), low + rise * math.sin(math.pi * i / n)) for i in range(n + 1)]
    seams = round((d1 - d0) / 0.6)
    for (ua, va), (ub, vb) in zip(arc, arc[1:]):
        f.plate([(ua, va, d1), (ua, va, d0), (ub, vb, d0), (ub, vb, d1)], GREEN, body=True, dirt=0.25)
    if b.level == 0:
        for i in range(1, seams):
            d = d0 + (d1 - d0) * i / seams
            for (ua, va), (ub, vb) in zip(arc, arc[1:]):
                out = [(middle + (u - middle) * 1.012, low + (v - low) * 1.015) for u, v in ((ua, va), (ub, vb))]
                f.plate([(out[0][0], out[0][1], d + 0.02), (out[0][0], out[0][1], d - 0.02), (out[1][0], out[1][1], d - 0.02), (out[1][0], out[1][1], d + 0.02)], GREEN, dirt=0.7)
    for d, way, glazed in ends:
        shape = arc if way > 0 else arc[::-1]
        f.plate([(u, v, d) for u, v in shape], GLASS if glazed else PANEL)
        f.tube([(u, v, d + 0.04 * way) for u, v in arc], 0.13, TEAL, 6 if b.level == 0 else 4)
        if glazed and b.level < 2:
            for k in (-0.5, 0.0, 0.5):
                f.tube([(middle + wide * k, low, d + 0.03 * way), (middle + wide * k, low + rise * math.sqrt(1 - k * k) - 0.05, d + 0.03 * way)], 0.035, TEAL, 4)


def hip(b, f):
    """The hall's roof over a strip of glass."""
    low, high, a, c = 5.4, 9.15, 5.55, 8.5
    e = [(a, low, c), (a, low, -c), (-a, low, -c), (-a, low, c)]
    p, q = (0, high, 3.0), (0, high, -3.0)
    for face in ([e[0], e[1], q, p], [e[1], e[2], q], [e[2], e[3], p, q], [e[3], e[0], p]):
        f.plate(face, TILES, body=True, dirt=0.3)
    if b.level == 2:
        return
    for s, t in ((e[0], p), (e[3], p), (e[1], q), (e[2], q), (p, q)):
        f.tube([(s[0], s[1] + 0.02, s[2]), (t[0], t[1] + 0.02, t[2])], 0.06, TILES, 5)
    f.box(-a - 0.06, a + 0.06, low - 0.2, low + 0.02, c - 0.02, c + 0.08, TEAL)
    f.box(-a - 0.06, a + 0.06, low - 0.2, low + 0.02, -c - 0.08, -c + 0.02, TEAL, back=True)
    f.box(a - 0.02, a + 0.08, low - 0.2, low + 0.02, -c, c, TEAL, back=True)
    f.box(-a - 0.08, -a + 0.02, low - 0.2, low + 0.02, -c, c, TEAL, back=True)


def porch(b, f, lobby):
    """A gabled porch: a pale front wall with a round arch, and the glazed lobby behind it."""
    middle, wide, low, high, d0, d1 = -2.55, 3.85, 4.3, 7.0, 18.3, 23.4
    foot = min(f.ground(u, 23.2) for u in (-6, -2.5, 1)) - 0.3
    half, spring, n = 1.75, 2.35, 16 if b.level == 0 else 8
    arch = [(middle + half * math.cos(math.pi * i / n), spring + half * math.sin(math.pi * i / n)) for i in range(n + 1)]
    left, right = middle - wide + 0.12, middle + wide - 0.12
    front, back = 23.2, 22.7
    face = [(right, foot), (right, low - 0.05), (middle, high - 0.15), (left, low - 0.05), (left, foot), (middle - half, foot), *arch[::-1], (middle + half, foot)]
    f.plate([(u, v, front) for u, v in face], PALE)
    f.plate([(u, v, back) for u, v in face[::-1]], PALE)
    for (ua, va), (ub, vb) in zip([(middle + half, foot), *arch], [*arch, (middle - half, foot)]):
        f.plate([(ua, va, back), (ua, va, front), (ub, vb, front), (ub, vb, back)], WHITE)
    for u, way in ((left, -1), (right, 1)):
        side = [(u, foot, back), (u, foot, front), (u, low, front), (u, low, back)]
        f.plate(side[::-way], PALE)
        f.box(min(u, u - 1.1 * way), max(u, u - 1.1 * way), foot, low, 20.7, back, PALE, back=True)
    for side in (1, -1):
        u0 = middle + wide * side
        near, far = (d1, d0) if side > 0 else (d0, d1)
        f.plate([(u0, low, near), (u0, low, far), (middle, high, far), (middle, high, near)], TILES, body=True, dirt=0.3)
        f.plate([(u0, low - 0.12, far), (u0, low - 0.12, near), (middle, high - 0.12, near), (middle, high - 0.12, far)], WHITE)
        f.box(min(u0, u0 + 0.08 * side), max(u0, u0 + 0.08 * side), low - 0.14, low + 0.04, d0, d1, TEAL, back=True)
        for d, way in ((d1, 1), (d0, -1)):  # Barge boards.
            board = [(middle, high - 0.16, d + 0.02 * way), (u0, low - 0.16, d + 0.02 * way), (u0, low + 0.04, d + 0.02 * way), (middle, high + 0.04, d + 0.02 * way)]
            f.plate(board if side * way > 0 else board[::-1], TEAL)
    # The back of the gable stands over the lower roof behind it.
    f.plate([(middle + wide, low, d0 + 0.05), (middle - wide, low, d0 + 0.05), (middle, high - 0.05, d0 + 0.05)], PANEL)
    if b.level == 0:
        for u in (-1.2, 1.2):
            f.light(middle + u, low + 0.6, 21.7, 0.4, 0.4)
    for wall in lobby.walls:
        if wall.width > 4:
            low_row, glazed = wall.cell.rows(0.03 - wall.bottom, None)
            low_row.fill(BLOCKWORK)
            left, door, right = glazed.cols(None, 1.9, None)
            for part in (left, right):
                part.curtain(GLASS, TEAL, cols=part.w / 2, rows=(2.3,), cap=0.06)
            leaves, over = door.rows(2.3, None)
            leaves.doors(WHITE, GLASS)
            over.curtain(GLASS, TEAL, cols=0.95, cap=0.06)
        else:
            room(b, wall)
        if wall.width > 4:
            top = lambda u: high - 0.2 - abs(u - wall.width / 2) * (high - low) / wide
            wall.plate([(0, lobby.top, 0), (wall.width, lobby.top, 0), (wall.width, top(wall.width), 0), (wall.width / 2, top(wall.width / 2), 0), (0, top(0), 0)], GLASS)


def build(b):
    b.ground, b.material = -1.4, PANEL
    f = b.place(*CENTRE, 330, y=0.0)
    wings = [b.block([spot(b, *p) for p in outline], height, parapet=0.12) for outline, height in WINGS]
    walls = [b.block([spot(b, *p) for p in ((u0, d0), (u0, d1), (u1, d1), (u1, d0))], 4.2, parapet=0.0, material=PALE) for u0, u1, d0, d1 in THROUGH]
    hall = b.block([spot(b, *p) for p in ((5.5, 8.4), (5.5, -8.4), (-5.5, -8.4), (-5.5, 8.4))], 5.2, parapet=0.0)
    lobby = b.block([spot(b, *p) for p in ((0.6, 18.4), (0.6, 20.75), (-5.5, 20.75), (-5.5, 18.4))], 4.1, parapet=0.0)
    hall.roofed = lobby.roofed = True
    for wing in wings:
        for wall in wing.walls:
            if wall.facing in ("S", "SE") and 5 < wall.width < 9 and abs(wall.at(0, 0)[0] - 325.5) < 9 and wall.at(0, 0)[2] > -30:
                # The garden end of the passage: all glass below the gable.
                base, glazed = wall.cell.rows(0.03 - wall.bottom, None)
                base.fill(BLOCKWORK)
                left, door, right = glazed.cols(None, 1.9, None)
                for part in (left, right):
                    part.curtain(GLASS, TEAL, cols=part.w / 2, rows=(2.3,), cap=0.06)
                leaves, over = door.rows(2.3, None)
                leaves.doors(WHITE, GLASS)
                over.curtain(GLASS, TEAL, cols=0.95, cap=0.06)
            else:
                room(b, wall)
        wing.roof(GRAVEL, coping=TEAL, inside=PANEL)
        if wing.top > 3.5:
            wing.clutter(seed=round(wing.outline[0][0]), count=3)
    for block in walls:
        for wall in block.walls:
            wall.cell.fill(PALE)
        block.roofed = True
    for u0, u1, d0, d1 in THROUGH:  # Their thick caps.
        f.box(min(u0, u1) - 0.08, max(u0, u1) + 0.08, 4.0, 4.4, d0 - 0.08, d1 + 0.08, TEAL, bevel=0.1, back=True, body=True)
    for u0, u1, d0, d1 in FRAMES:
        for a in ((u0, u1, d0, d0 + 0.25), (u0, u1, d1 - 0.25, d1), (u0, u0 + 0.25, d0 + 0.25, d1 - 0.25), (u1 - 0.25, u1, d0 + 0.25, d1 - 0.25)):
            f.box(a[0], a[1], 3.05, 3.4, a[2], a[3], TEAL, back=True, body=True)
        out = u1 if u1 > 0 else u0
        for d in (d0 + 0.13, d1 - 0.13):
            u = out - math.copysign(0.13, out)
            f.box(u - 0.1, u + 0.1, f.ground(u, d) - 0.2, 3.05, d - 0.1, d + 0.1, TEAL, back=True)
    for u0, u1, d0, d1 in BEAMS:
        f.box(u0, u1, 3.05, 3.4, d0, d1, TEAL, back=True)
    for wall in hall.walls:
        low, strip, top = wall.cell.rows(4.15 - wall.bottom, 0.85, None)
        low.fill()
        top.fill()
        strip.recess(0.05).window(GLASS, TEAL, cols=round(wall.width / 1.8), bar=0.07)
    hip(b, f)
    vault(b, f, -2.6, 10.7, 18.3, 2.5, [(10.7, -1, False)])
    vault(b, f, -4.3, -19.9, -10.7, 2.35, [(-10.7, 1, False), (-19.9, -1, True)])
    porch(b, f, lobby)
    # Over the door on the east side: a small flat canopy and a lamp.
    door = b.place(335.14, -43.85, 62, y=0.0)
    door.canopy(-1.6, 1.6, 2.85, 1.3, 0.14, TEAL, lights=2.0)
    b.rest()


VIEWS = {
    "porch": ((297, 1.7, -82), (308, 3, -62)),
    "east": ((352, 1.7, -56), (330, 2, -45)),
    "garden": ((334, 1.7, -8), (325, 2.5, -30)),
    "rooms": ((294, 1.7, -28), (307, 1.5, -38)),
    "air": ((350, 32, -105), (314, 0, -44)),
}
