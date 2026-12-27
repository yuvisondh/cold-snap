"""Rows of small windows cut into a smooth metal skin, for halls with hundreds of rooms: Crowsnest and Aurora. They are
drawn straight onto the wall, so use them only where nothing else stands in front."""
import math

from kit.wall import PANE

DEEP = 0.12


def window(wall, a, e, low, high, glass, frame, shares):
    """One room's window: panes in a flat frame, set back in the wall. `shares` divides it from left to right."""
    room = dict(edge=PANE, dirt=(0.35, 0.1), rnd=wall.b.chance(wall.points[0][0], a, low), uv=(a, low))
    if wall.b.level:
        wall.sheet(a, e, low, high, 0, glass, **room)
        return
    for points in ([(a, low, 0), (a, low, -DEEP), (a, high, -DEEP), (a, high, 0)], [(e, low, -DEEP), (e, low, 0), (e, high, 0), (e, high, -DEEP)],
                   [(a, low, 0), (e, low, 0), (e, low, -DEEP), (a, low, -DEEP)], [(a, high, -DEEP), (e, high, -DEEP), (e, high, 0), (a, high, 0)]):
        wall.plate(points, frame)
    wall.sheet(a, e, low, high, -DEEP, frame)
    u, wide = a, (e - a - 0.06) / sum(shares)
    for share in shares:
        wall.sheet(u + 0.06, u + share * wide, low + 0.06, high - 0.06, 0.03 - DEEP, glass, **room)
        u += share * wide


def skin(wall, u0, u1, v0, v1, rows, material, glass, frame, seam=0.45, line="metal#84888a", shares=(1.0, 0.35), length=0.0):
    """Fills a part of a wall. `rows` go from bottom to top: (sill, head, [(from, to, what)]). `what` is a material for
    a coloured panel, or None for a window. A window may bring its own `shares` as a tuple. `seam` is the height of a
    plank and `length` its length, 0 for planks without ends."""
    level, v = wall.b.level, v0
    wall.cell.used = True
    lines = []
    for low, high, parts in [*rows, (v1, v1, [])]:
        if low - v > 0.01:
            wall.sheet(u0, u1, v, low, 0, material, step=12 if level == 0 else None)
            lines.append((v, low, [(u0, u1)]))
        gaps, u = [], u0
        for a, e, what in [*sorted(parts, key=lambda p: p[0]), (u1, u1, None)]:
            if high > low and a - u > 0.01:
                wall.sheet(u, a, low, high, 0, material)
                gaps.append((u, a))
            if e > a:
                if isinstance(what, str):
                    wall.sheet(a, e, low, high, 0, what)
                else:
                    window(wall, a, e, low, high, glass, frame, what or shares)
            u = max(u, e)
        lines.append((low, high, gaps))
        v = high
    if level:
        return
    for low, high, gaps in lines:  # Joints between the planks.
        k = int(low / seam) + 1
        while k * seam < high - 0.03:
            for a, e in gaps:
                wall.sheet(a + 0.01, e - 0.01, k * seam - 0.007, k * seam + 0.007, 0.023, line, body=False)
                if length:  # Ends of planks, in other places from row to row.
                    u = (k * 0.382 % 1 + math.floor(a / length)) * length
                    while u < e - 0.3:
                        if u > a + 0.3:
                            wall.sheet(u - 0.006, u + 0.006, k * seam + 0.007, min((k + 1) * seam - 0.007, high), 0.023, line, body=False)
                        u += length
            k += 1


def rail(wall, a, e, low, high, material, out=0.09, thick=0.12):
    """A thin metal edge round a group of windows and panels."""
    if wall.b.level:
        return
    for v in (low - thick, high):
        wall.box(a - thick, e + thick, v, v + thick, 0, out, material)
    for u in (a - thick, e):
        wall.box(u, u + thick, low, high, 0, out, material)
