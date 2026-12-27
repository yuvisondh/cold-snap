"""Olympus and Glacier, the twin halls of 1987: stepped brown brick under small shingle roofs, with cream bay windows that
end under little gables. Heights and plan come from the City faces. World heights."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from kit import city
from kit.wall import PANE
from pitched import above, roof_edges, sides

BRICK, CREAM, TAN, SHINGLE = "brick#9a7e66", "stucco#cbb99b", "stucco#ad967c", "roof#6d625a"
BROWN, FRAME, GLASS, STONE = "metal#5a4a40", "metal#453b34", "glass#4a5254", "concrete#b5ad9f"
TALL, OUT, SPLAY, BAND = 1.4, 0.55, 0.4, 0.45  # Height of a window, how far a bay stands out and narrows, brick over a window.


def pane(wall, a, c, low, high):
    """A framed pane between two (u, d) points in front of a bay."""
    luck = wall.b.chance(a[0], low)
    if wall.b.level == 0:
        wall.plate([(q[0], h, q[1]) for q, h in ((a, low), (c, low), (c, high), (a, high))], FRAME)
    in_, k = 0.07 if wall.b.level == 0 else 0.0, 0.02
    length = ((c[0] - a[0]) ** 2 + (c[1] - a[1]) ** 2) ** 0.5
    t = in_ / length
    p, q = [(a[0] + (c[0] - a[0]) * s - (c[1] - a[1]) / length * k, a[1] + (c[1] - a[1]) * s + (c[0] - a[0]) / length * k) for s in (t, 1 - t)]
    corners = [(p[0], low + in_, p[1]), (q[0], low + in_, q[1]), (q[0], high - in_, q[1]), (p[0], high - in_, p[1])]
    wall.b.mesh.face(GLASS, [wall.at(*x) for x in corners], [(0, 0), (length, 0), (length, TALL), (0, TALL)], PANE[0], 0.2, luck)


def bay(wall, side, left, right, heads, peak):
    """A cream bay from above the ground floor up to its small gable. `heads` are the tops of its windows."""
    high, middle = (side.top(left), side.top(right)), (left + right) / 2
    eaves = min(high)
    a, c = left + SPLAY, right - SPLAY
    foot = max(heads[-1] - TALL - 0.75, wall.bottom + 0.1)
    wall.post(foot, eaves, [(left, 0.0), (a, OUT), (c, OUT), (right, 0.0)], CREAM, bottom=wall.b.level < 2)
    for u, w, y, z in ((left, middle, high[0], peak), (middle, right, peak, high[1])):
        ring = [(u, eaves), (w, eaves)] + [p for p in ((w, z), (u, y)) if p[1] > eaves + 0.01]
        wall.b.mesh.face(CREAM, [wall.at(*p, OUT) for p in ring], ring, 0.0, 0.12)
    skin = 0.02
    slant = (OUT ** 2 + SPLAY ** 2) ** 0.5
    along = lambda t: (SPLAY * t - skin * OUT / slant, OUT * t + skin * SPLAY / slant)  # A little in front of the splayed side.
    (u0, d0), (u1, d1) = along(0.1), along(0.94)
    for head in heads:
        low = head - TALL
        pane(wall, (a, OUT + skin), (c, OUT + skin), low, head)
        if wall.b.level < 2:
            pane(wall, (left + u0, d0), (left + u1, d1), low, head)
            pane(wall, (right - u1, d1), (right - u0, d0), low, head)
        if wall.b.level == 0:
            wall.box((a + c) / 2 - 0.03, (a + c) / 2 + 0.03, low, head, OUT, OUT + 0.07, FRAME)
            wall.run(a, c, [(low - 0.06, OUT), (low - 0.06, OUT + 0.06), (low, OUT + 0.06), (low, OUT)], BROWN)


def windows(cell, heads, wide, strip):
    """One column of windows in brick. With `strip`, those above the lowest sit in a tan strip."""
    if not heads:
        return cell.fill()
    sizes, at = [], cell.v0
    for head in heads[::-1]:
        sizes += [head - TALL - at, TALL]
        at = head
    for i, part in enumerate(cell.rows(*sizes, None)):
        if i % 2:
            part.recess(0.1, BROWN).window(GLASS, FRAME, cols=3 if wide > 1.5 else 1, bar=0.06, inset=0.03)
        elif i == 2 and strip:
            band, rest = part.rows(BAND, None)
            band.fill()
            rest.fill(TAN)
        else:
            part.fill(TAN if i and strip else None)


def outer(b, side, base, storeys, low=None):
    """A wall with its windows and bays. Below `low`, where given, a porch or a lower roof takes the place of windows."""
    wall = b.wall([side.a, side.c], None if side.stands else side.foot, side.eaves, BRICK)
    step = (side.eaves - base) / storeys
    heads = [h for h in (side.eaves - 0.42 - step * k for k in range(storeys)) if h - TALL > (side.ground + 0.25 if low is None else low + 0.5)]
    whole = wall.cell
    if low is not None and side.stands:
        glass, whole = whole.rows(low - wall.bottom, None)
        glass.curtain(GLASS, FRAME, cols=1.0, rows=(2.6,), cap=0.07, out=0.05)
    upper, under = (heads, []) if low is not None else (heads[:-1], heads[-1:])
    peaks = [(max(p[0], p[1] - 1.35), min(p[2], p[1] + 1.35), p[3]) for p in side.peaks()] if upper else []
    edges = [0.0] + [u for p in peaks for u in p[:2]] + [side.width]
    parts = []  # (width, kind)
    for i, (u, w) in enumerate(zip(edges, edges[1:])):
        if i % 2:
            parts.append((w - u, "bay"))
        elif w - u < 1.7:
            parts.append((w - u, "plain"))
        else:
            n = max(1, round((w - u) / 4.3))
            each = (w - u) / n
            wide = 1.9 if each > 3.0 else 0.9
            rim = 0.45 if each > 3.2 else 0.0
            parts += [((each - wide) / 2 - rim, "plain"), (rim, "rim"), (wide, "wide"), (rim, "rim"), ((each - wide) / 2 - rim, "plain")] * n
    parts = [p for p in parts if p[0] > 0.01]
    cells = whole.cols(*[p[0] for p in parts[:-1]], None) if len(parts) > 1 else [whole]
    ends = iter(peaks)
    for cell, (_, kind) in zip(cells, parts):
        if kind == "bay":
            foot = max(upper[-1] - TALL - 0.75, cell.v0 + 0.1)
            ground, rest = cell.rows(foot - cell.v0, None)
            rest.fill()
            wide = min(1.9, cell.w - 0.2)
            a, middle, c = ground.cols((cell.w - wide) / 2, wide, None)
            a.fill()
            c.fill()
            windows(middle, under, wide, False)
            left, right, peak = next(ends)
            bay(wall, side, left, right, upper, peak)
        elif kind == "rim" and len(heads) > 1:
            brick, tan = cell.rows(heads[-1] + BAND - cell.v0, None)
            brick.fill()
            tan.fill(TAN)
        elif kind == "wide":
            windows(cell, heads, cell.w, cell.w > 1.5 and len(heads) > 1)
        else:
            cell.fill()
    if b.level == 0 and side.stands and side.width > 4:
        wall.downpipe(0.25, side.ground - wall.base, side.eaves - 0.1, BROWN)


def porch(b, roofs, walls, spot, clear):
    """The open porch: cream beams on round columns under its own small roof. The front has an arch."""
    near = [s for s in walls if s.foot < s.ground + 0.5 and s.eaves < 3.0 and city.inside(spot, *s.at(s.width / 2))]
    flat = not any(s.peaks() for s in near)
    for side in near:
        wall = b.wall([side.a, side.c], None, side.eaves)
        wall.cell.used = True
        peaks = side.peaks()
        if peaks:
            m, top = peaks[0][1], peaks[0][3]
            half, crown, n = 1.45, top - 0.45, (10, 6, 2)[b.level]
            high = lambda u: side.eaves + (top - side.eaves) * (1 - abs(u - m) / m)
            arch = [(m - half * c, clear + (crown - clear) * (1 - c * c) ** 0.5) for c in (1 - 2 * i / n for i in range(n + 1))]
            for (u, v), (w, h) in zip(arch, arch[1:]):
                wall.plate([(u, v, 0), (w, h, 0), (w, high(w), 0), (u, high(u), 0)], CREAM)
                if b.level < 2:
                    wall.plate([(w, h, 0), (u, v, 0), (u, v, -4.6), (w, h, -4.6)], CREAM)
            wall.plate([(arch[0][0], clear, -4.6), (arch[-1][0], clear, -4.6), *[(u, v, -4.6) for u, v in arch[-2:0:-1]]], CREAM)
            for a, c in ((0.0, arch[0][0]), (arch[-1][0], side.width)):
                wall.plate([(a, clear, 0), (c, clear, 0), (c, high(c), 0), (a, high(a), 0)], CREAM)
                wall.plate([(c, clear, 0), (a, clear, 0), (a, clear, -4.6), (c, clear, -4.6)], CREAM)
        elif not flat:
            wall.sheet(0, side.width, clear, side.eaves, 0, CREAM, body=False)
        for u in ((0.45, side.width - 0.45) if peaks or flat and side.out[1] > 0.9 else ()):
            wall.column(u, -0.35, wall.ground(u, -0.35), clear, 0.23, STONE, cap=False)
    if flat:  # The City leaves out the flat part of this roof.
        x0, x1 = (f(s.at(0)[0] for s in near) for f in (min, max))
        z0, z1 = (f(s.at(t)[1] for s in near for t in (0, s.width)) for f in (min, max))
        b.slab([(x0, z0 + 0.02), (x1, z0 + 0.02), (x1, z1), (x0, z1)], clear, near[0].eaves - 0.05, CREAM, upper=SHINGLE)
    return near


def hall(b, name, base, rows, spots, spot, clear, sign):
    """`base` and `rows`: the ground and how many storeys stand on it, for each height of the eaves. `spots` are where the
    porch meets the hall, `spot` its outline and `clear` the height of its ceiling."""
    b.ground = 0.0
    roofs = city.roofs(b.faces, 0.05)
    for r in roofs:
        b._raw(r["face"], r["normal"], SHINGLE)
    walls = sides(b, roofs, spots)
    front = porch(b, roofs, walls, spot, clear)
    for side in walls:
        if side in front:
            continue
        beneath = city.inside(spot, *side.at(side.width / 2, 0.15))
        if side.stands and beneath and side.eaves > clear + 3:
            outer(b, side, base, rows(side.eaves), clear)
        elif side.stands and not beneath:
            outer(b, side, base, rows(side.eaves))
        elif not side.stands and side.eaves - side.foot > 2.4:  # Above a lean-to.
            outer(b, side, base, rows(side.eaves), side.foot + 0.6)
        elif side.eaves > side.foot + 0.1:
            b.wall([side.a, side.c], side.foot, side.eaves, CREAM if side.width < 6 else BRICK).cell.fill()
        above(b, side, CREAM, side.eaves)
    for r in roofs:  # The ceiling of the porch, beside the arch.
        x, z = (sum(p[i] for p in r["plan"]) / len(r["plan"]) for i in (0, 1))
        if r["top"] < 3.2 and city.inside(spot, x, z) and any(s.peaks() for s in front) and r["area"] < 6:
            b.flat(r["plan"], clear, CREAM, down=True)
    roof_edges(b, roofs, walls, lambda r: SHINGLE, BROWN, over=0.45, gable=0.95)
    x, z, facing = sign
    stone = b.place(x, z, facing, y=0)
    low = stone.ground(0)
    stone.box(-0.75, 0.75, low - 0.3, low + 1.95, -0.3, 0.3, STONE, bevel=0.03, back=True)
    stone.box(-0.5, 0.62, low + 1.1, low + 1.72, 0.3, 0.33, "metal#e9e8e4")
    if b.level == 0:
        stone.sheet(-0.5, -0.42, low + 1.55, low + 1.64, 0.345, "metal#c8202f", body=False)
        stone.sign(name, -0.36, low + 1.55, 0.09, "metal#33302d", d=0.33, depth=0.012)
