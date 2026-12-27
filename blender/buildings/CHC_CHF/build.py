"""Craigie Hall C to F: pale exposed-aggregate panels between smooth white fins, small upright windows, a dark glass slot
beside the tall slab, a brown west end and long low wings. Heights here are world heights."""
from kit import city

PANEL, FIN, DARK = "precast#d8cdb4", "precast#ece7db", "metal#46484a"
GLASS, FRAME, BROWN = "glass#56686f", "metal#cdd0cd", "metal#66523f"
ROOF = "gravel#bcb4a4"
FLOOR, FIRST, TALL, STEP = 3.9, 20.3, 1.75, 1.75  # Storey, top of the highest windows, window height, fin spacing.
DOORS = [(-17.48, 147.65), (25.76, 143.37), (15.74, 125.85), (-8.84, 163.27), (-83.0, 145.29), (-56.65, 171.05), (-112.6, 124.0),
         (-118.96, 91.39)]
FLOOR_0 = 0.72


def cut(cell, *heights):
    """Rows between world heights, bottom to top; rows outside the cell come back empty."""
    marks = [min(max(h, cell.v0), cell.v1) for h in heights]
    return cell.rows(*[b - a for a, b in zip([cell.v0, *marks], marks)], None)


def door_in(wall):
    """Distance along the wall of a public door, if it has one."""
    (ax, az), (bx, bz) = wall.points[0], wall.points[-1]
    for x, z in DOORS:
        u = ((x - ax) * (bx - ax) + (z - az) * (bz - az)) / wall.width
        off = abs((x - ax) * (bz - az) - (z - az) * (bx - ax)) / wall.width
        if off < 0.9 and 0.3 < u < wall.width - 0.3:
            return u
    return None


def face(cell, attic=None):
    """Panels between fins with a window in every second bay. `attic` is the row of narrow openings under the tower's roof."""
    wall, b = cell.wall, cell.wall.b
    if cell.w < 2.2:
        return cell.fill()
    tops = [FIRST - FLOOR * k for k in range(6) if FIRST - FLOOR * k < wall.top - 0.7 and FIRST - FLOOR * k - TALL > max(cell.v0, 0.9)]
    n = 2 * round((cell.w / STEP - 1) / 2) + 1
    step = cell.w / n
    top = wall.top - (0.9 if attic else 0.45)
    rows = cut(cell, *[m for t in reversed(tops) for m in (t - TALL, t + 0.1)], *(attic or ()))
    for k, row in enumerate(rows):
        if attic and k == len(rows) - 2:  # A close row of narrow dark openings.
            if b.level < 2:
                row.recess(0.45, PANEL).fill(DARK)
                for i in range(2 * n + 1):
                    u = min(max(cell.u0 + step * i / 2, cell.u0 + 0.16), cell.u1 - 0.16)
                    wall.box(u - 0.13, u + 0.13, row.v0, row.v1, -0.44, 0.13, FIN, under=False)
            else:
                row.fill(DARK)
        elif n < 3 and b.level:
            row.fill()
        elif b.level == 0:  # Bay by bay from fin to fin, so that the shade beside a fin stays there.
            ends = [e for i in range(n) for e in (max(step * i + 0.18, 0.38), min(step * (i + 1) - 0.18, cell.w - 0.38))]
            parts = row.cols(*[q - p for p, q in zip([0.0] + ends, ends)], None)
            for i, part in enumerate(parts):
                if i % 4 == 3 and k % 2:
                    part.openings(part.w, min(1.15, part.w - 0.05), TALL, 0, GLASS, FRAME, recess=0.2, rows=[1, 1], bar=0.06, inset=0.02)
                elif i % 2 or row.v1 > top:
                    part.fill()
                else:
                    part.used = True  # Behind a fin.
        elif k % 2 == 0:
            row.fill()
        else:
            first, middle, last = row.cols(step / 2, (n - 1) * step, None)
            first.fill()
            last.fill()
            middle.openings(2 * step, min(1.15, step - 0.42), TALL, 0, GLASS, FRAME)
    seen = b.visible(cell) if b.level < 2 else []
    for i in range(n + 1):  # White fins over the full height.
        u = min(max(cell.u0 + step * i, cell.u0 + 0.2), cell.u1 - 0.2)
        for u0, u1, v0, v1 in seen:
            if u0 <= u <= u1 and v1 - v0 > 1:
                wall.post(v0, min(v1, top), [(u - 0.19, 0), (u - 0.19, 0.17), (u + 0.19, 0.17), (u + 0.19, 0)], FIN, top=b.level == 0)
    for i in range(0, n if b.level == 0 else 0, 2):  # A joint in each bay without windows.
        u = cell.u0 + step * i
        for t in tops:
            v = t - TALL - 0.45
            if any(u0 <= u + 0.1 and u + step - 0.1 <= u1 and v0 < v < v1 for u0, u1, v0, v1 in seen):
                wall.run(u, u + step, [(v - 0.035, 0.022), (v + 0.035, 0.022)], "precast#6f6858")


def groove(cell):
    """The pale south-west corner with a dark brown groove."""
    left, middle, right = cell.cols(1.5, 1.7, None)
    left.fill()
    right.fill()
    middle.recess(0.9, PANEL).panels(BROWN, 0.85, 3.9, gap=0.04)


def slot(cell):
    """Dark glass from the ground to the roof. The next block covers the last half metre."""
    cell, rest = cell.cols(cell.w - 0.6, None)
    rest.fill()
    foot, glass, top = cut(cell, FLOOR_0, cell.wall.top - 0.6)
    foot.fill()
    top.fill(FIN)
    glass.recess(0.35, FIN).curtain(GLASS, DARK, cols=1.4, rows=[1.95 * i for i in range(1, 13) if 1.95 * i < glass.h - 0.5], cap=0.08)


def side(wall, attic=None):
    """A wall in the usual pattern, with a glazed way in where the map has a public door."""
    u = door_in(wall)
    if u is None or wall.width < 3.4:
        return face(wall.cell, attic)
    u = min(max(u, 1.6), wall.width - 1.6)
    left, middle, right = wall.cell.cols(u - 1.5, 3.0, None)
    for part in (left, right):
        if part.w > 0.01:
            face(part, attic)
    foot, way, high = cut(middle, FLOOR_0, 3.6)
    foot.fill()
    way.recess(0.4, FIN).doors(DARK, GLASS)
    high.fill()
    wall.box(u - 2.0, u + 2.0, 3.6, 3.9, 0, 1.5, FIN, back=True)
    wall.light(u, 3.59, 0.8, 1.4, 0.25)


def build(b):
    b.ground, b.material = 0.0, PANEL
    slab = b.block([(-4.8, 158.0), (-6.5, 155.0), (-16.3, 160.6), (-20.2, 153.8), (-51.0, 171.4), (-52.5, 168.8), (-59.1, 172.6), (-52.3, 184.5),
                    (-48.1, 182.1), (-46.1, 185.5), (-10.2, 165.1), (-10.6, 164.4), (-6.2, 161.9), (-7.6, 159.6)], 26.4, parapet=0.6)
    lift = b.block([(-6.5, 155.0), (-11.2, 146.8), (-21.0, 152.3), (-16.3, 160.6)], 30.7, parapet=0.2)
    plant = b.block(city.offset([(4.8, 150.0), (2.4, 151.5), (0.7, 148.8), (-7.3, 153.6), (-4.7, 158.0), (-7.6, 159.7), (-6.1, 162.0), (7.2, 153.9)], 0.15), 18.5, parapet=0.2, material=FIN)
    east = b.block([(-5.7, 164.0), (25.0, 146.5), (23.9, 144.4), (27.8, 142.2), (20.8, 129.7), (16.8, 132.0), (18.0, 134.1), (-9.5, 149.8), (-7.3, 153.5),
                    (0.8, 148.8), (2.3, 151.5), (4.9, 150.0), (7.3, 154.1), (-6.7, 162.1)], 13.6, parapet=0)
    back = b.block([(17.9, 124.6), (11.2, 128.4), (13.6, 132.6), (-11.2, 146.8), (-9.5, 149.8), (18.0, 134.1), (16.8, 132.0), (20.8, 129.7)], 8.3, parapet=0.4)
    low = b.block([(-18.5, 150.9), (13.6, 132.6), (11.2, 128.4), (13.8, 126.9), (7.7, 116.2), (-22.9, 133.7), (-15.6, 146.6), (-19.7, 148.9)], 4.6, parapet=0.3)
    wing = b.block([(-52.9, 182.3), (-75.2, 143.0), (-82.1, 146.9), (-115.0, 89.1), (-128.6, 96.9), (-97.2, 151.9), (-93.3, 149.6), (-69.5, 191.3)], 9.1, parapet=0.4)
    stage = b.block([(-79.2, 159.3), (-65.0, 183.9), (-55.9, 178.7), (-70.1, 154.0)], 13.6, foot=9.0, parapet=0.3, material=FIN)

    for wall in slab.walls:
        if wall.facing in ("SE", "S") and wall.width > 30:
            face(wall.cell, attic=(23.0, 25.2))
        elif wall.facing in ("NW", "N") and wall.width > 30:
            face(wall.cell, attic=(23.0, 25.2))
        elif wall.facing in ("SE", "S") and wall.width > 4:
            slot(wall.cell) if wall.points[0][0] > -30 or wall.points[-1][0] > -30 else groove(wall.cell)
        elif wall.facing in ("SW", "W") and wall.width > 10:  # The brown west end between two pale piers.
            left, middle, right = wall.cell.cols(2.6, None, 1.0)
            left.fill()
            right.fill()
            foot, brown, top = cut(middle, 9.6, 26.2)
            foot.fill()
            top.fill()
            brown.recess(0.3, PANEL).panels(BROWN, 1.7, 1.95, gap=0.05, depth=0.05)
        elif wall.facing in ("NW", "N") and wall.width > 7:
            side(wall)
        else:
            wall.cell.fill()
    for wall in lift.walls:
        if wall.facing in ("SE", "S"):  # A dark slot in the middle.
            a, middle, c = wall.cell.cols(None, 1.6, None)
            a.fill()
            c.fill()
            low_part, dark, top = cut(middle, 27.4, 30.0)
            low_part.fill()
            top.fill()
            dark.recess(0.3, FIN).louvres(DARK, pitch=0.25)
        elif door_in(wall):
            side(wall)
        else:
            wall.cell.panels(PANEL, 3.3, 3.9, gap=0.02)
    for block in (east, back, wing):
        for wall in block.walls:
            side(wall)
    for wall in low.walls:
        if door_in(wall):
            side(wall)
        elif wall.width > 8:  # A single glazed storey under a deep white edge.
            foot, glass, edge = cut(wall.cell, 0.9, 3.7)
            foot.fill()
            glass.recess(0.4, FIN).window(GLASS, DARK, cols=round(wall.width / 1.75), rows=[1, 3], bar=0.09, inset=0)
            edge.fill(FIN)
        else:
            wall.cell.fill()
    for block in (plant, stage):
        for wall in block.walls:
            wall.cell.panels(FIN, 3.5, 2.4, gap=0.015)

    for block in b.blocks:
        block.roof(ROOF, coping=FIN)
    for wall in east.walls:  # This roof is too narrow beside the plant room for a parapet of its own.
        if b.level < 2 and wall.width > 2:
            for u0, u1, _, v1 in b.visible(wall.cell):
                if v1 > 13.5 and u1 - u0 > 1:
                    wall.box(u0, u1, 13.35, 13.8, -0.3, 0.05, FIN, back=True)
    for i, (block, count) in enumerate(((slab, 6), (east, 5), (wing, 14), (low, 5), (stage, 2))):
        block.clutter(seed=i, count=count, keep=2.2)
    top = b.place(-46.1, 185.5, 150, y=26.4)  # The long low strip on the slab's roof.
    top.box(7, 33, 0, 0.7, -8.2, -7.2, "metal#77726a", back=True)
    top.box(3.5, 8, 0, 1.0, -12.5, -10.0, "metal#a9a69c", back=True)
    b.unit(-55.0, 176.5, 3.0, 2.2, 1.6, facing=240, y=26.4)
    b.unit(12.0, 147.5, 2.6, 2.2, 1.4, facing=150, y=13.3)
    b.rest()
