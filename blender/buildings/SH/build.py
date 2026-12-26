"""Scurfield Hall: pale precast bands and dark window strips behind round columns, and a long dark glass roof light along
the middle. The old south entrance with its red columns is gone: the glass link to Mathison Hall stands there now.
Heights here are world heights."""
PALE, DARK = "precast#d3c4b1", "metal#3a3532"
GLASS, BLIND = "glass#39454b", "glass#8d8873"
ROOF, LIGHT, BAR = "gravel#c0bcb2", "glass#2b3338", "metal#4c5152"
HEADS, STRIP = (16.1, 11.7, 7.3, 2.9), 2.8  # Tops of the four dark strips and how high a strip is.
END, HALF, BAY, ROUND = 7.3, 3.8, 11.4, 0.6  # A long side: blank end, short bay, five bays, short bay, blank end.
DEEP = 0.75


def cut(cell, *heights):
    """Rows between world heights, bottom to top; rows outside the cell come back empty."""
    marks = [min(max(h, cell.v0), cell.v1) for h in heights]
    return cell.rows(*[b - a for a, b in zip([cell.v0, *marks], marks)], None)


def strip(cell, columns=()):
    """A dark strip set back behind the columns: a low panel, a row of panes with some blinds down, a high panel."""
    wall = cell.wall
    inner = cell.recess(DEEP, PALE)
    low, middle, high = inner.rows(0.75, 1.2, None) if inner.h > 2.5 else inner.rows(0.05, None, 0.05)
    n = max(1, round(cell.w / 2.75))
    for panel in (low, high):
        panel.panels(DARK, cell.w / n, 0.42, gap=0.03, depth=0.03)
    if wall.b.level:
        middle.glass(GLASS)
    else:
        for pane in middle.bays(cell.w / n):
            pane.window(BLIND if pane.chance > 0.55 else GLASS, DARK, rows=1, bar=0.05, inset=0.04)
        for i in range(n + 1):
            u = min(max(cell.u0 + cell.w * i / n, cell.u0 + 0.05), cell.u1 - 0.05)
            wall.box(u - 0.045, u + 0.045, cell.v0, cell.v1, -DEEP, -DEEP + 0.07, DARK)
    for u in columns:
        wall.column(u, -ROUND + 0.02, cell.v0, cell.v1, ROUND, PALE, sides=20, cap=False)


def blank(cell, slots=()):
    """Smooth precast with square joints. `slots` are the middles of small upright windows, two floors of them."""
    if not slots:
        return cell.panels(PALE, 2.4, 2.2, gap=0.016)
    sizes, u = [], cell.u0
    for s in slots:
        sizes += [s - 0.45 - u, 0.9]
        u = s + 0.45
    for i, part in enumerate(cell.cols(*sizes, None)):
        if i % 2 == 0:
            part.panels(PALE, 2.4, 2.2, gap=0.016)
        else:
            rows = cut(part, 9.4, 11.2, 13.8, 15.6)
            for wide in rows[::2]:
                wide.fill()
            for hole in rows[1::2]:
                hole.recess(0.25, PALE).window(GLASS, DARK, bar=0.05)


def bands(cell, draw):
    """Pale bands with `draw` called for each dark strip that stands clear of the ground."""
    wall = cell.wall
    marks = [m for h in reversed(HEADS) for m in (h - STRIP, h) if h - 1 > wall.bottom + 1.2 and h - STRIP > cell.v0]
    rows = cut(cell, *marks)
    for band in rows[::2]:
        band.fill()
    for row in rows[1::2]:
        draw(row)


def joints(wall, us):
    """Fine upright joints in the bands."""
    if wall.b.level == 0:
        for u in us:
            for v0, v1 in ((2.9, 4.5), (7.3, 8.9), (11.7, 13.3), (16.1, 17.95)):
                wall.post(v0, v1, [(u - 0.012, 0.022), (u + 0.012, 0.022)], "precast#8f8475")


def long_side(wall, entrance=False):
    left, middle, right = wall.cell.cols(END, None, END)
    blank(left)
    blank(right)
    columns = [END + HALF + BAY * i for i in range(6)]
    if not entrance:
        bands(middle, lambda row: strip(row, columns))
    else:
        before, door, after = middle.cols(HALF + 3 * BAY, BAY, None)
        bands(before, lambda row: strip(row, columns[:4]))
        bands(after, lambda row: strip(row, columns[4:]))
        porch, rest = cut(door, 7.3)
        bands(rest, strip)
        way_in(porch)
    joints(wall, columns + [u + BAY / 2 for u in columns[:5]])


def way_in(cell):
    """Black glazed doors that open into the glass link to Mathison Hall."""
    foot, glazed = cut(cell, 3.25)
    foot.fill()
    a, doors, c = glazed.recess(DEEP, PALE).cols(None, 5.6, None)
    for side in (a, c):
        side.window(GLASS, DARK, cols=2, rows=[3, 1], bar=0.07)
    doors.doors(DARK, GLASS, leaves=4)


def end_side(wall, start, stop, slots, door):
    """An end of the hall: blank walls with small slots, dark strips where the roof light comes through."""
    left, middle, right = wall.cell.cols(start, stop - start, None)
    blank(left, [s for s in slots if s < start])
    blank(right, [s for s in slots if s > stop])
    low, high = cut(middle, 2.9)
    bands(high, strip)
    foot, low = cut(low, -1.1)
    foot.fill()
    a, way, c = low.cols(door - 1.3 - start, 2.6, None)
    for side in (a, c):
        side.recess(DEEP, PALE).window(GLASS, DARK, cols=max(1, round(side.w / 2.4)), rows=[3, 1], bar=0.07)
    way.recess(DEEP, PALE).doors(DARK, GLASS)


def build(b):
    b.ground, b.material = 0.0, PALE
    corners = [(260.1, 64.1), (284.6, 106.8), (353.4, 67.6), (328.9, 24.9)]
    hall = b.block(corners, 17.4, parapet=0.6)
    porch = b.block([(335.5, 36.6), (336.7, 36.1), (338.6, 39.5), (337.6, 40.2)], 2.5, parapet=0.1, material=DARK)
    for wall in hall.walls:
        if wall.width > 60:
            long_side(wall, wall.facing in ("S", "SE"))
        elif wall.facing in ("W", "SW"):
            end_side(wall, 12.4, 24.5, (5.2, 39.7), 15.7)
        else:
            end_side(wall, 24.6, 36.8, (9.5, 44.0), 27.5)
    for wall in porch.walls:
        if wall.width > 3 and wall.facing in ("NE", "E"):
            low, glass, high = cut(wall.cell, -1.1, 2.1)
            low.fill()
            glass.doors(DARK, GLASS)
            high.fill()
        else:
            wall.cell.fill()
    porch.roof("metal#4a4643")
    hall.roof(ROOF, coping="metal#cfc6b8")
    hall.clutter(seed=3, count=8, keep=5)

    # The roof light, as the City measured it, with dark ribs.
    b.city_faces(lambda kind, n, f: max(p[1] for p in f) > 19 and min(p[1] for p in f) > 17, LIGHT, LIGHT)
    mix = lambda p, q, t: tuple(p[k] + (q[k] - p[k]) * t + (0.05 if k == 1 else 0) for k in range(3))
    ridge = ((270.1, 21.8, 79.8), (337.5, 21.8, 41.5))
    for low in (((273.5, 18.1, 84.9), (340.4, 18.0, 46.8)), ((267.5, 18.0, 74.3), (334.3, 18.0, 36.3))):
        n = (48, 12, 0)[b.level]
        for i in range(1, n):
            foot, top = mix(*low, i / n), mix(*ridge, i / n)
            b.tube([foot, top], 0.07, BAR, 4)
        if n:
            b.tube([mix(*low, 0), mix(*low, 1)], 0.09, BAR, 4)
    if b.level < 2:
        b.tube([mix(*ridge, 0), mix(*ridge, 1)], 0.1, BAR, 4)
    # Dark panels over the four stairs.
    for x, z in ((264.2, 66.4), (285.0, 101.6), (349.0, 66.1), (328.7, 30.2)):
        spot = b.place(x, z, 150.3, y=17.4)
        spot.box(-2.0, 2.0, 0, 0.35, -2.9, 2.9, "metal#42474a", back=True)
    b.unit(330.0, 62.0, 2.0, 1.6, 1.4, facing=150, y=17.4)
    b.rest()
