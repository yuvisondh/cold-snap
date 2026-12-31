"""Mathison Hall: a two-storey box of tilted grey glass and metal panels that floats over a glazed ground floor on round
columns, a bronze and glass saw-tooth wall to the west, and near-black brick ends. Heights here are world heights."""
import math

from kit.building import Block

BRICK, DARK, GREY, BRONZE = "brick#2f2c2c", "metal#25282a", "metal#56646b", "metal#a99770"
SLATE, COPPER = "metal#3d4650", "metal#6e4229"
GLASS, CLEAR, WOOD, PALE = "glass#4f6b80", "glass#5d6f74", "wood#b9793f", "concrete#b9b6ae"
ROOF, WHITE = "concrete#a3a19a", "metal#e8e8e4"
TOP, ABOVE, LOW, STEP = 17.7, 1.15, 10.9, 1.5  # Roof, parapet, underside of the box, panel width.


def cut(cell, *heights):
    """Rows between world heights, bottom to top; rows outside the cell come back empty."""
    marks = [min(max(h, cell.v0), cell.v1) for h in heights]
    return cell.rows(*[b - a for a, b in zip([cell.v0, *marks], marks)], None)


def sawtooth(cell, metal, share, bars, out=0.28, fin=DARK, thick=0.07, closed=()):
    """Upright panels, each turned a few degrees, with a dark fin at its outer edge. `share` of them are ribbed metal,
    the others glass divided at the heights in `bars`; the parts numbered in `closed` are slate instead of glass."""
    wall, b = cell.wall, cell.wall.b
    if cell.hidden:
        return
    n = round(cell.w / STEP)
    if b.level == 2:
        cell.used = True
        for i in range(n):
            u, solid = cell.u0 + cell.w * i / n, b.chance(wall.points[0][0], i) < share
            wall.sheet(u, u + cell.w / n, cell.v0, cell.v1, 0, metal if solid else SLATE if closed else GLASS, rnd=b.chance(i, 7))
        return
    cell.used = True
    w, v0, v1 = cell.w / n, cell.v0, cell.v1
    for i in range(n):
        u, e = cell.u0 + w * i, cell.u0 + w * (i + 1) - thick
        solid, rnd = b.chance(wall.points[0][0], i) < share, b.chance(i // 2, 7)
        marks = [v0, v1] if solid or b.level and not closed else [v0, *[v for v in bars if v0 < v < v1], v1]
        for j, (low, high) in enumerate(zip(marks, marks[1:])):
            points = [wall.at(u, low, 0), wall.at(e, low, out), wall.at(e, high, out), wall.at(u, high, 0)]
            left, floor = cell.u0 + w * (i - i % 2), max(f for f in (-99, 3.4, 8.0, 10.95, 14.9) if f <= low + 0.05)
            b.mesh.face(metal if solid else SLATE if j in closed else GLASS, points, ((u - left, low - floor), (e - left, low - floor), (e - left, high - floor), (u - left, high - floor)),
                        0, 0.2, rnd, None, True)
        if b.level == 0:
            wall.post(v0, v1, [(e, 0), (e, out + 0.1), (e + thick, out + 0.1), (e + thick, 0)], fin, top=True, bottom=True)
            tilt = lambda v, d: [(u, v, d), (e, v, out + d), (e, v + 0.05, out + d), (u, v + 0.05, d)]
            for v in marks[1:-1]:
                wall.plate(tilt(v - 0.025, 0.02), DARK)
            if solid:  # Fine ribs.
                for k in range(1, 6):
                    t = k / 6
                    x, d = u + (e - u) * t, out * t
                    wall.post(v0, v1, [(x - 0.03, d - 0.006), (x, d + 0.035), (x + 0.03, d + 0.006)], metal)
        else:
            wall.post(v0, v1, [(e, out), (e + thick, out), (e + thick, 0)], fin, body=True)
        wall.plate([(u, v1, 0), (e, v1, out), (e, v1, 0)], DARK)
        wall.plate([(u, v0, 0), (e, v0, 0), (e, v0, out)], DARK)


def lobby(cell, glass, solid):
    """Clear glass with thin dark bars between blocks of dark brick."""
    sizes, left = [], cell.w
    while left > glass + solid + 2:
        sizes += [glass, solid]
        left -= glass + solid
    for i, part in enumerate(cell.cols(*sizes, None)):
        part.fill(BRICK) if i % 2 else part.curtain(CLEAR, DARK, cols=1.25, rows=(2.6, 4.9), cap=0.05, out=0.12)
        if i == 1:  # The one lamp the photo shows.
            part.wall.wall_light((part.u0 + part.u1) / 2, 9.2, w=0.45, h=0.55, out=0.25, material=DARK)


def round_column(spot, u, d):
    """A pale round concrete column with a dark foot, from the ground to the timber ceiling."""
    v = spot.ground(u, d)
    spot.pillar(u, d, v - 0.3, LOW + 0.05, 0.76, PALE)
    if spot.b.level == 0:
        spot.pillar(u, d, v - 0.3, v + 0.451, 0.76, DARK, base=(0.75, 0.81))


def build(b):
    b.ground, b.material = 0.0, BRICK
    # The south corner is open below the upper floors: a covered walk leads to the west door, 4.5 m inside.
    inner, west, tip = (310.78, 165.38), (304.58, 168.88), (307.6, 174.3)
    core = b.block([(313.9, 97.9), (346.5, 152.05), (324.2, 164.9), (324.9, 169.1), (315.7, 174.2), (313.8, 170.8), inner, west,
                    (274.6, 115.1), (289.1, 106.6), (288.1, 104.9), (308.0, 93.5), (312.6, 98.7)], TOP, parapet=ABOVE)
    corner = b.block([(313.8, 170.8), tip, west, inner], TOP, foot=3.3, parapet=ABOVE)
    box = b.block([(317.4, 95.9), (351.7, 154.4), (337.8, 162.4), (335.5, 158.4), (346.5, 152.05), (313.9, 97.9)], TOP, foot=LOW, parapet=ABOVE)
    link = b.block([(308.0, 93.5), (312.6, 98.7), (337.6, 84.3), (334.2, 78.4)], 8.2, parapet=0.25, material=DARK)
    plant = [b.block([(314.9, 140.0), (324.8, 134.4), (307.0, 103.1), (297.1, 108.7)], 20.7, parapet=0.1),
             b.block([(328.9, 141.5), (324.8, 134.4), (314.9, 140.0), (319.0, 147.1)], 21.6, parapet=0.1),
             b.block([(292.0, 119.3), (298.8, 115.4), (296.8, 111.8), (290.2, 116.1)], 19.8, parapet=0.1)]

    for wall in core.walls:
        if wall.width > 60 and wall.facing in ("SW", "W"):  # Bronze and glass over a set-back glazed ground storey.
            end, front = wall.cell.cols(6.5, None)
            end.fill()
            low, high = cut(front, 3.3)
            sawtooth(high, BRONZE, 0.28, (4.3, 6.9, 8.0, 9.0, 11.6, 12.6, 13.7, 16.3, 17.4))
            foot, glass = cut(low, -1.0)
            foot.fill(PALE)
            glass.recess(1.3, WOOD).curtain(CLEAR, DARK, cols=1.5, rows=(2.6,), cap=0.05)
        elif wall.width > 55:  # Under the box, towards the street.
            low, high = cut(wall.cell, LOW)
            high.fill()
            foot, glass = cut(low, 3.5)
            foot.fill()
            lobby(glass, 9.2, 2.6)
        elif 20 < wall.width < 30 and wall.facing in ("SE", "S"):  # The four-storey glass wall, partly under the box.
            left, right = wall.cell.cols(13.0, None)
            foot, glass, top = cut(left, -0.6, TOP + ABOVE - 0.4)
            foot.fill()
            glass.curtain(CLEAR, DARK, cols=1.5, rows=[1.0 + 2.05 * i for i in range(9)], cap=0.06, out=0.14)
            top.fill(DARK)
            low, high = cut(right, LOW)
            high.fill()
            foot, glass = cut(low, 0.6)
            foot.fill()
            glass.curtain(CLEAR, DARK, cols=1.5, rows=(2.6, 5.0, 7.4), cap=0.06, out=0.14)
        elif 6 < wall.width < 8:  # Under the open corner: glass, and the west door in the side of the brick end.
            foot, glass, high = cut(wall.cell, -1.1, 3.3)
            foot.fill(PALE)
            high.used = high.hidden = True  # Inside the building, and no rim across its roof.
            if math.dist(wall.points[0], inner) < 0.1:
                a, way, glass = glass.cols(0.53, 2.4, None)
                a.fill()
                way.doors(DARK, CLEAR, leaves=2, height=2.4)
            glass.curtain(CLEAR, DARK, cols=1.5, rows=(2.6,), cap=0.05)
        else:
            wall.cell.fill()
            if wall.facing in ("SE", "S") and wall.width > 8:
                wall.sign("Mathison Hall", 1.5, 15.9, 0.62, WHITE, d=0.0, depth=0.05)
                wall.sign("Haskayne School of Business", 1.5, 15.05, 0.4, WHITE, d=0.0, depth=0.05)
                wall.box(0.95, 1.12, 15.05, 16.5, 0, 0.05, "metal#b8261f")
    for wall in corner.walls:
        if min(math.dist(p, tip) for p in wall.points) > 0.1:
            wall.cell.used = wall.cell.hidden = True
            continue
        sawtooth(wall.cell, BRONZE, 0.28, (4.3, 6.9, 8.0, 9.0, 11.6, 12.6, 13.7, 16.3, 17.4))
    corner.soffit(WOOD)
    for wall in box.walls:
        if b.share(wall.cell) > 0.5 and wall.facing in ("NE", "E", "SE", "S") and wall.width > 10:
            sawtooth(wall.cell, GREY, 0.5, (12.2, 15.2, 16.9), fin=COPPER, thick=0.16, closed=(0, 2, 3))
        else:
            wall.cell.fill(GREY)
    box.soffit(WOOD)
    street = b.place(351.7, 154.4, 59.6, y=0)  # u runs from the south-east corner towards Scurfield Hall.
    for i in range(8):
        round_column(street, 3.9 + 8.7 * i, -1.1)
    for i in range(22 if b.level == 0 else 0):  # Small square lights in pairs, one row at the edge and one further in.
        for d in (-0.65, -2.7):
            for u in (1.9, 2.1):
                street.light(u + 3.0 * i, LOW - 0.022, d, 0.12, 0.12)
    for u in (6.5, 14.0):
        x, _, z = b.place(337.8, 162.4, 150, y=0).at(u, 0, -1.2)
        round_column(b.place(x, z, y=0), 0, 0)

    for wall in link.walls:
        if wall.facing in ("SE", "S"):
            low, band = cut(wall.cell, 6.9)
            foot, glass = cut(low, 3.45)
            foot.fill(PALE)
            a, doors, c = glass.cols(15.5, 7.2, None)
            for side in (a, c):
                side.curtain(CLEAR, DARK, cols=1.5, rows=(2.4,), cap=0.06)
            door, over = doors.rows(2.4, None)
            door.doors(DARK, CLEAR, leaves=8)
            over.window(CLEAR, DARK, cols=4)
            band.fill()
        else:
            low, band = cut(wall.cell, 6.9)
            low.curtain(CLEAR, DARK, cols=1.5, rows=(2.6, 4.4), cap=0.06)
            band.fill()

    whole = Block(b, [(312.6, 98.7), (308.0, 93.5), (288.1, 104.9), (289.1, 106.6), (274.6, 115.1), (307.6, 174.3), (313.8, 170.8), (315.7, 174.2),
                      (324.9, 169.1), (324.2, 164.9), (335.5, 158.4), (337.8, 162.4), (351.7, 154.4), (317.4, 95.9)], TOP, parapet=ABOVE)
    whole.roof(ROOF, coping=DARK)
    core.roofed = corner.roofed = box.roofed = True
    whole.clutter(seed=4, count=12)
    link.roof("metal#3b3f41", coping=DARK)
    for block in plant:
        for wall in block.walls:
            wall.cell.fins(BRONZE, 0.6, 0.05, 0.08) if wall.width > 5 else wall.cell.fill(BRONZE)
        block.roof("metal#9b978c")
    b.unit(309.5, 118.5, 4.5, 6.0, 1.8, facing=60, y=20.7, fans=2)
    b.unit(313.5, 127.0, 4.5, 6.0, 1.8, facing=60, y=20.7, fans=2)
    b.rest()
