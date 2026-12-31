"""Professional Faculties: a long brick bar set askew over stepped wings, a pale precast frame round its south
corner, a glazed wedge at the east end and two teal glass prisms on the roof. Heights here are world heights."""
import math

BRICK, PALE = "brick#b58b76", "precast#cfc6b4"
GLASS, SKY, FRAME, TEAL = "glass#47757c", "glass#8fbcbd", "metal#c3cfcf", "metal#3f8a88"
ROOF, CAP, JOINT = "gravel#b9bab8", "metal#d2cdc2", "precast#cdb7a4"
HEADS, TALL = (15.9, 11.5, 7.1, 2.7), 2.65  # Tops of the four window rows, and how high a window is.
BAY = 5.9
TOP = 8.6  # Top of the precast frame.
# Outline and height of the low terrace. data/lay_plaza.py makes the floor for people from it. Its long side lies 5 cm under the
# edge of the round plaza of Murray Fraser Hall, so that no gap shows between them.
TERRACE = [(107.2, 96.0), (111.4, 92.0), (100.2, 72.7), (101.5, 71.8), (100.91, 70.58), (93.58, 74.80), (104.46, 93.23)], 1.42


def cut(cell, *heights):
    """Rows between world heights, bottom to top; rows outside the cell come back empty."""
    marks = [min(max(h, cell.v0), cell.v1) for h in heights]
    return cell.rows(*[b - a for a, b in zip([cell.v0, *marks], marks)], None)


def windows(cell, wide):
    """One row of windows: narrow ones every 3 m, or three-part ones every 6 m. The upper third is paler."""
    b = cell.wall.b
    w, cols = (4.5, [1.7, 1, 1.7]) if wide else (2.0, [1])
    blind = {(i, 1): SKY for i in range(len(cols))} if b.level == 0 else None
    cell.openings(BAY if wide else BAY / 2, w, TALL, 0, GLASS, FRAME, recess=0.22, cols=cols, rows=[2, 1], bar=0.07, inset=0.03, blind=blind)


def brick(cell, pattern="n", low=-9):
    """Brick with rows of windows. `pattern` is one letter per bay group: n narrow, w wide, - blank, with a width."""
    wall, u0, u1 = cell.wall, cell.u0, cell.u1
    marks = [m for h in reversed(HEADS) for m in (h - TALL, h + 0.1) if h - TALL > max(low, cell.v0) + 0.1 and h < cell.v1]
    parts = cut(cell, *marks)
    for part in parts[::2]:
        part.fill()
    for part in parts[1::2]:
        pieces = [pattern] if isinstance(pattern, str) else [p[0] for p in pattern]
        spans = part.cols(*[None] if isinstance(pattern, str) else [p[1] for p in pattern])
        for kind, span in zip(pieces, spans):
            span.fill() if kind == "-" else windows(span, kind == "w")
    if wall.b.level == 0:  # Pale joints at every sill and head.
        for v in marks:
            for a, e, low_v, high_v in wall.b.visible(cell):
                if low_v < v < high_v:
                    wall.run(a, e, [(v - 0.015, 0.022), (v + 0.015, 0.022)], JOINT)


def frame(cell, deep=0.85):
    """The precast frame: a band over tall openings, one per bay, with green glass set back."""
    front = cell.raised(0.4, PALE)
    legs, band = cut(front, 7.4)
    band.panels(PALE, BAY / 2, 1.45, gap=0.02)
    for bay in legs.bays(BAY):
        left, middle, right = bay.cols(0.6, None, 0.6)
        left.fill(PALE)
        right.fill(PALE)
        inner = middle.recess(0.25, PALE)
        left, middle, right = inner.cols(0.45, None, 0.45)
        left.fill(PALE)
        right.fill(PALE)
        glass, lintel = cut(middle, 6.7)
        lintel.fill(PALE)
        glass.recess(deep, PALE).curtain(GLASS, FRAME, cols=glass.w / 2, rows=[6.7 - glass.v0 - d for d in (6.0, 5.0, 3.4, 0.9)], cap=0.08, out=0.08)


def bar(b, south, north):
    for wall in south.walls:
        if wall.facing == "SW":
            left, right = wall.cell.cols(BAY, None)
            low, high = cut(left, 7.0)
            brick(high)
            hole = low.hole(3.6, 7.0 - low.v0 - 0.2, sill=0)
            hole.recess(1.2, "brick#8d6353").curtain(GLASS, FRAME, cols=1.8, rows=(3.0, 5.0))
            low, high = cut(right, TOP)
            brick(high)
            frame(low)
            wall.box(wall.width, wall.width + 0.4, wall.bottom, TOP, 0, 0.4, PALE)
        elif wall.facing in ("SE", "S", "E"):
            free, rest = wall.cell.cols(17.7, None)
            low, high = cut(free, TOP)
            brick(high)
            frame(low)
            brick(rest)
        elif wall.width < 30:
            wall.cell.fill()
        else:  # North-west: blank, one pair, blank, then an even row; the way in is where the wings leave a gap.
            before, gap, after = wall.cell.cols(13.2, 4.0, None)
            brick(before, [("-", 6.9), ("n", None)])
            door, above, high = cut(gap, 6.6, 12.2)
            low, door = cut(door, 3.75)
            low.fill()
            door.recess(0.25, PALE).doors(FRAME, GLASS)
            above.recess(0.25, PALE).curtain(GLASS, FRAME, cols=1.3, rows=(1.4, 2.8, 4.2))
            brick(high)
            brick(after, [("-", 5.6), ("n", None)])
    for wall in north.walls:
        if wall.facing == "NE":  # Four wide windows over four tall glazed openings.
            low, band, high = cut(wall.cell, 12.4, 12.8)
            brick(high, "w")
            band.raised(0.12, PALE).fill(PALE)
            for i, bay in enumerate(low.bays(BAY)):
                pier, middle, end = bay.cols(0.75, None, 0.75)
                pier.raised(0.12, PALE).fill(PALE)
                end.raised(0.12, PALE).fill(PALE)
                foot, glass, lintel = cut(middle, 3.15, 11.9)
                foot.fill(PALE)
                lintel.fill(PALE)
                glass = glass.recess(0.6, PALE)
                if i == 1:
                    door, glass = cut(glass, 5.9)
                    door.doors(FRAME, GLASS, leaves=4)
                glass.curtain(GLASS, FRAME, cols=1.5, rows=[r for r in (2.2, 4.4, 6.6) if r < glass.h - 1], cap=0.08)
        elif wall.facing in ("NW", "N"):
            brick(wall.cell, [("n", 3.2), ("w", None)])
        else:
            brick(wall.cell)


def prism(b, faces, slopes):
    """A glass roof light as the City measured it, with teal glazing bars. `slopes` are its big sloping sides, each as
    (four world corners, bars along, bars up)."""
    b.city_faces(lambda kind, n, f: any(all(math.dist(p, q) < 0.01 for p, q in zip(f, g)) for g in faces), "glass#4d8f95", "glass#4d8f95")
    if b.level == 2:
        return
    mix = lambda p, q, t: tuple(p[k] + (q[k] - p[k]) * t + (0.04 if k == 1 else 0) for k in range(3))
    for (a, c, d, e), n, m in slopes:
        n, m = (n, m) if b.level == 0 else (max(1, n // 3), 1)
        for i in range(n + 1):
            b.tube([mix(a, c, i / n), mix(e, d, i / n)], 0.06, TEAL, 4)
        for j in range(m + 1):
            b.tube([mix(a, e, j / m), mix(c, d, j / m)], 0.06, TEAL, 4)


def build(b):
    b.ground, b.material = 0.0, BRICK
    south = b.block([(124.0, 113.1), (175.5, 62.7), (171.2, 54.3), (163.0, 41.4), (107.3, 96.1)], 17.12, parapet=0.3)
    north = b.block([(163.0, 41.4), (171.2, 54.3), (175.5, 62.7), (207.2, 31.8), (190.7, 14.7)], 18.66, parapet=0.3)
    west_low = b.block([(104.8, 80.8), (148.8, 55.4), (150.7, 53.5), (146.4, 46.0), (100.2, 72.7)], 8.31, parapet=0.3)
    west_mid = b.block([(148.1, 56.0), (104.7, 80.6), (111.4, 92.0)], 12.7, parapet=0.3)
    south_mid = b.block([(163.1, 74.9), (136.7, 100.7), (167.6, 82.9)], 12.73, parapet=0.3)
    east_mid = b.block([(165.7, 72.6), (189.2, 60.1), (206.6, 50.0), (200.7, 37.9), (190.3, 48.2)], 12.72, parapet=0.3)
    east_low = b.block([(167.6, 82.9), (211.2, 58.1), (206.6, 50.0), (189.2, 60.1), (165.7, 72.6), (163.1, 75.0)], 8.3, parapet=0.3)
    north_mid = b.block([(153.7, 50.8), (175.0, 29.9), (149.9, 44.0)], 12.71, parapet=0.3)
    north_low = b.block([(161.2, 37.7), (175.4, 29.6), (183.4, 21.8), (178.4, 13.2), (154.9, 26.9)], 7.55, parapet=0.3)
    porch = b.block([(210.9, 49.1), (209.0, 45.8), (205.1, 47.2), (207.1, 50.8), (208.1, 49.9), (209.3, 50.1)], 4.3, parapet=0.2)
    # The bridge walk that climbs to the terrace from Swann Mall belongs to the streets.
    terrace = b.block(*TERRACE, parapet=0, material=PALE)
    link = b.block([(167.6, 83.0), (177.2, 99.8), (180.6, 97.9), (171.0, 81.1)], 8.83, foot=4.3, parapet=0.2)

    bar(b, south, north)
    for wall in south_mid.walls:
        if wall.width > 30 and wall.facing in ("S", "SE"):
            pier, first, rest = wall.cell.cols(1.4, 3.0, None)
            low, high = cut(pier, TOP)
            high.fill()
            low.raised(0.4, PALE).fill(PALE)
            brick(first)
            brick(rest, "w")
        else:
            brick(wall.cell)
    for wall in east_low.walls + east_mid.walls:
        if wall.facing in ("SE", "S") and wall.block is east_low:
            brick(wall.cell)
        elif wall.facing in ("NE", "E", "SE", "S") and wall.width > 5:  # Green glass over a pale base with deep openings.
            low, high = cut(wall.cell, 4.1)
            low.openings(BAY, 4.4, 2.6, max(0.2, 0.9 - low.v0), GLASS, FRAME, recess=0.6, cols=3)
            low.wall.material = PALE
            glass, edge = cut(high, wall.top - 0.55)
            glass.curtain("glass#569a9d", TEAL, cols=1.5, rows=(1.6, 3.0, 4.4, 5.8, 7.2), cap=0.07, out=0.07)
            edge.fill(CAP)
        else:
            brick(wall.cell)
    for block in (west_low, west_mid, north_mid, north_low):
        for wall in block.walls:
            brick(wall.cell) if wall.width > 4 else wall.cell.fill()
    for wall in porch.walls:
        low, high = cut(wall.cell, 3.7)
        low.fill()
        high.fill(PALE)
    for wall in terrace.walls:
        if wall.width > 20 and wall.facing in ("W", "SW"):
            windows, way = wall.cell.cols(None, 7.6)  # An indoor route passes through the plain part.
            windows.openings(6.0, 4.6, 1.9, -0.83 - wall.bottom, GLASS, FRAME, recess=0.5, cols=3)
            way.fill()
            # The court lies lower than the survey says. Close the corner beside Murray Fraser Hall, up to the indoor passage
            # and to the frame of the door. It stands flush under the walls above it, or one sees the sky between them from below.
            b.wall([(93.7, 74.41), (93.43, 74.6), (93.58, 74.8), (94.65, 76.62)], -3.2, wall.bottom, PALE).cell.fill()
            # Over that, close the side between the frame, the terrace wall of web/src/streets/decks.ts and this wall, up to the terrace.
            b.wall([(93.7, 74.41), (93.43, 74.6), (93.58, 74.8)], wall.bottom, wall.top, PALE).cell.fill()
            # The terrace wall stands up to 14 cm before the frame and is hollow: an underside over the door.
            b.flat([(92.166, 72.481), (92.2, 72.4), (93.55, 74.5), (93.361, 74.562)], 0.38, PALE, down=True)
        elif 8 < wall.width < 9:  # Under the walk, an indoor corridor runs along here. It has its own walls.
            a, way, c = wall.cell.cols(2.7, 5.45, None)
            foot, corridor, top = way.rows(-2.12 - wall.bottom, 2.8, None)
            corridor.used = True
            for part in (a, c, foot, top):
                part.fill()
        else:
            wall.cell.fill()
    for wall in link.walls:
        beam, glass, high = cut(wall.cell, 5.4, 7.75)
        beam.fill(PALE)
        glass.openings(3.3, 2.1, 2.2, 0, GLASS, FRAME, recess=0.18, rows=[2, 1])
        high.fill()
    link.soffit(PALE)

    # Where a court or lane lies lower than the survey says, the wall goes on down, so that nobody sees below it.
    corner = min(terrace.side("NE"), key=lambda w: w.width)
    for wall, u0, u1, foot, material in ((south.side("SW")[0], 6.0, 14.1, -3.2, BRICK), (north.side("NE")[0], 0, 2.4, 0.5, PALE), (corner, 0, corner.width, -2.8, PALE),
                                         (west_low.side("NE")[0], 7.2, 8.6, 2.4, BRICK), (west_low.side("NW")[0], 40.5, west_low.side("NW")[0].width, -2.8, BRICK)):
        b.wall([wall.at(u, 0)[::2] for u in (u0, u1)], foot, wall.bottom, material).cell.fill()

    corner.railing([(0.05, terrace.top, -0.12), (corner.width - 0.05, terrace.top, -0.12)], "metal#b9bfc0")
    b.flat(terrace.outline, terrace.top, PALE)
    terrace.roofed = True
    for block in b.blocks:
        if block is not terrace:
            block.roof(ROOF, coping=CAP)
    for block, count in ((south, 9), (north, 5), (west_low, 3), (east_low, 3)):
        block.clutter(seed=count, count=count)
    lights = [[tuple(p) for p in f] for f in b.faces if max(p[1] for p in f) > 18.8 and len(f) < 9 and min(p[1] for p in f) > 17]
    prism(b, lights, [(((121.3, 17.7, 82.5), (137.2, 18.6, 68.9), (139.9, 22.2, 74.6), (122.7, 19.0, 84.1)), 14, 4),
                      (((140.8, 20.9, 76.0), (123.7, 18.0, 85.8), (122.7, 19.0, 84.1), (139.9, 21.8, 74.6)), 14, 1),
                      (((175.5, 19.2, 62.6), (190.3, 18.9, 47.8), (188.9, 20.2, 46.4), (171.8, 23.9, 55.7)), 15, 5),
                      (((188.0, 19.1, 44.4), (171.2, 22.1, 54.3), (171.8, 23.0, 55.7), (188.9, 20.3, 46.4)), 15, 1)])
    plant = b.place(163.5, 54.5, 315, y=17.12)
    plant.box(-3, 3, 0, 2.6, -2.2, 2.2, BRICK, back=True)
    for u, d in ((-5.0, -2.5), (-5.2, 2.0), (5.0, 0.5)):  # White air scoops.
        plant.column(u, d, 0, 1.6, 1.15, "metal#d6d8d6", sides=16)
        plant.column(u, d, 1.6, 2.1, 1.15, "metal#d6d8d6", sides=16, top=0.6)
    b.unit(151.0, 72.5, 9.0, 2.2, 1.7, facing=315, y=17.12)

    # The brown and white name board by the south corner.
    board = b.place(127.8, 115.0, 225, y=-1.5)
    board.box(-0.85, 0.85, -0.5, 2.1, -0.15, 0.15, "metal#b9bdbb", back=True)
    board.box(-0.72, 0.72, 0.2, 1.9, 0.15, 0.17, "metal#4a2c1f")
    board.sign("Professional", -0.65, 1.62, 0.12, "metal#eeeeea", d=0.17, depth=0.01)
    board.sign("Faculties", -0.65, 1.4, 0.12, "metal#eeeeea", d=0.17, depth=0.01)
    b.rest()
