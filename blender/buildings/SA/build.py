"""Science A: two storeys of pale panels and blue-grey strips under a thin brown roof that sails out past the walls."""
from kit import city

PALE, BLUE, GREY, RUST = "precast#c9c9c5", "metal#7d929b", "metal#75787a", "metal#6d4238"
WHITE, GLASS, DARK = "metal#dcdcd6", "glass#4b5753", "glass#2f3a3b"
BROWN, OLIVE = "metal#3d322c", "concrete#6b6c5a"
ROOF = "gravel#ab9b8b"
STRIP, PANEL, OUT = 2.6, 3.0, 1.2
PANES, SHADE, TIN, CREAM, SILVER = "glass#8fb0b8", "glass#3a4351", "metal#9aa0a2", "metal#cfc9b8", "metal#bcc2c6"
COLOURS = ["metal#d9d3bd", "metal#1b6f82", "metal#9c3f35", "metal#93a83a", "metal#d9d3bd"]


def strip(cell, stairs=False):
    """A strip from ground to roof, split by a grey upright: windows and blue-grey panels, or stairwell glass."""
    left, post, right = cell.cols(None, 0.15, None)
    post.raised(0.12, GREY).fill(GREY)
    for side in (left, right):
        if stairs:
            side.recess(0.18, RUST).window(DARK, WHITE, rows=6, bar=0.06)
            continue
        low, first, spandrel, second, high = side.rows(0.77, 2.25, 2.07, 2.3, None)
        for panel in (low, spandrel, high):
            panel.recess(0.05).fill(BLUE)
        for opening in (first, second):
            opening = opening.recess(0.18, RUST)
            window, jamb = opening.cols(None, 0.12)
            window.window(GLASS, WHITE, rows=[1.0, 1.15, 0.7], bar=0.055, inset=0.03)
            jamb.fill(RUST)


def entrance(cell, b):
    """A coloured screen of upright strips between white fins, over dark doors and a dark canopy."""
    doors, band, screen = cell.rows(2.4, 0.6, None)
    colours, rng = {}, b.rng("screen")
    for i in range(10):
        for j in range(6):
            pick = rng.random()
            if not (j == 2 and i in (1, 3, 5)) and pick < 0.9:
                colours[i, j] = COLOURS[int(pick / 0.9 * len(COLOURS))]
    screen.window(GLASS, WHITE, cols=10, rows=[1.15, 1.1, 0.8, 0.9, 1.0, 0.9], bar=0.07, inset=0.12, blind=colours)
    band.fill(BROWN)
    # The middle is the public door that opens; its place is mapped, see data/osm/openings.json.
    left, door, right = doors.recess(0.12, BROWN).cols(None, 2.4, None)
    door.doors(BROWN, DARK)
    for part in (left, right):
        part.curtain(DARK, BROWN, cols=1.5, rows=(2.1,))
    # The canopy runs on to the left past the next strip, with the name on its end.
    cell.wall.canopy(cell.u0 - 7.5, cell.u1 + 0.3, 2.68, 1.9, 0.32, BROWN, soffit=OLIVE, lights=2.0)
    cell.wall.sign("SCIENCE A", cell.u0 - 7.2, 2.74, 0.2, WHITE, d=1.92)


def side(wall, b, doors):
    n = int((wall.width - 1.2) / (STRIP + PANEL))
    sizes = [None] + [STRIP, PANEL] * (n - 1) + [STRIP, None]
    if doors:
        # The screen takes the place of the third strip and of half the panels beside it, over the mapped door.
        sizes = [1.4] + [STRIP, PANEL] * n + [STRIP, None]
        sizes[4:7] = [1.65, 5.3, 1.65]
    face, edge = wall.cell.rows(None, 0.3)
    edge.fill(BROWN)
    for i, cell in enumerate(face.cols(*sizes)):
        if i % 2 == 0:
            cell.panels(PALE, 1.5, 2.4)
        elif doors and i == 5:
            entrance(cell, b)
        else:
            strip(cell, stairs=doors and i == 7)
    wall.box(0, wall.width, -1.2, 0.18, 0, 0.35, "concrete#a9a69c", bevel=0.02)


def glasshouse(b, x, z, length, section, deck, shade=None):
    """Glass between pale bars on a low kerb. It starts at the left end (x, z) of its south-east side and `section` is
    the (height, distance) line over the glass from front to back. `shade` is where the sunshades begin, if it has any;
    that one also ends in a pale gable wall with a vent."""
    f, kerb, back = b.place(x, z, 149.9, y=deck), 0.45, section[-1][1]
    ring = [(kerb, 0.0), *section, (kerb, back)]
    line = ring if len(section) > 2 else ring[:-1]
    n = [round(length / 0.75), round(length / 3), 2][b.level]
    bays = [length * i / n for i in range(n + 1)]
    for i, (u0, u1) in enumerate(zip(bays, bays[1:])):
        if shade is None or u1 <= shade + 0.1:
            f.run(u0, u1, line, PANES, rnd=b.chance(i, x))
    if shade is not None:
        shade = max(u for u in bays if u <= shade + 0.1)
        f.run(shade, length, line[:2], PANES)
        f.run(shade, length, section, SHADE)
        f.run(shade, length, line[-2:], PANES)
    f.end(0, ring, PANES, -1)
    f.end(length, ring, PANES if shade is None else CREAM, 1)
    f.box(-0.06, length + 0.06, 0, kerb, back - 0.06, 0.06, TIN, back=True)
    if b.level == 2:
        return
    for u in bays:
        if shade is None or u <= shade or u == length:
            f.tube([(u, v, d) for v, d in line], 0.03 if 0 < u < length else 0.06, WHITE, 4)
    for v, d in section:
        f.tube([(0, v, d), (length, v, d)], 0.07, WHITE, 4)
    if b.level == 0:
        for (v0, d0), (v1, d1) in zip(section, section[1:]):
            f.tube([(0, (v0 + v1) / 2, (d0 + d1) / 2), (shade or length, (v0 + v1) / 2, (d0 + d1) / 2)], 0.028, WHITE, 4)
    if shade is not None:
        f.plate([(length + 0.03, v, d) for v, d in ((3.6, -4.2), (3.6, -5.4), (4.1, -5.4), (4.1, -4.2))], DARK, both=True)


def build(b):
    b.ground = 1.3  # The path along the south-east side; the north-east end is lower.
    main, *plant = b.city_blocks(parapet=0)
    monitor, rooms, lean = [next(p for p in plant if city.inside(p.outline, *spot)) for spot in ((39.5, -114.2), (93, -150), (100.3, -135.1))]
    plant.remove(lean)  # Sloping glass, see below.
    b.blocks.remove(lean)
    top = main.top
    main.top -= 0.3  # The slab below makes up the rest.
    for wall in main.walls:
        side(wall, b, wall.facing == "SE")
    main.roof(ROOF)
    b.slab(city.offset(main.outline, OUT), top - 0.3, top, BROWN, soffit=OLIVE, upper=ROOF)
    for block in plant:
        for wall in block.walls:
            if block is monitor and wall.facing == "SW":
                low, glass, high = wall.cell.rows(top + 0.5 - wall.bottom, None, 0.3)
                low.fill(CREAM)
                glass.curtain(DARK, WHITE, cols=1.5, out=0.05)
                high.fill(CREAM)
            elif block is rooms and wall.facing == "NE" and wall.width > 20:
                hidden, face = wall.cell.rows(top - wall.bottom, None)
                hidden.fill()
                plain, grille, glass = face.cols("4x", "3x", "2x")
                plain.panels(TIN, 2.0, 3.0)
                grille.louvres(GREY, pitch=0.25)
                glass.curtain(GLASS, WHITE, cols=1.5, rows=(1.4,), out=0.05)
            else:
                wall.cell.panels(CREAM if block is monitor else TIN, 2.0, 3.0)
        block.roof("metal#a9b5bd" if block is monitor else "gravel#9a958a", coping=TIN)
    # Two heated glasshouses and a glass lean-to, as the City measured them and the official photo from above shows them.
    glasshouse(b, 53.9, -117.5, 35.25, [(2.56, 0.0), (5.23, -4.97), (2.57, -9.95)], top, shade=17.6)
    glasshouse(b, 48.8, -135.4, 37.97, [(2.69, 0.0), (4.7, -3.81), (2.21, -7.84)], top)
    glasshouse(b, 96.0, -130.8, 11.82, [(1.74, 0.0), (3.24, -3.28)], top)
    # A row of coolers in front, and the silver duct from the gable over the plant rooms and down behind them.
    row = b.place(53.9, -117.5, 149.9, y=top)
    for i in range(10):
        x, _, z = row.at(2.2 + i * 3.4, 0, 1.0)
        b.unit(x, z, 1.1, 0.9, 1.0 + 0.35 * b.chance(i, 5), facing=149.9, material=WHITE if i % 3 else TIN, y=top)
    end = 35.25 + 27.0
    row.box(35.25, end, 3.68, 4.58, -6.1, -5.1, SILVER, back=True)
    row.box(end - 1.0, end, 0, 3.68, -6.1, -5.1, SILVER, back=True)
    for i in range(9):
        b.stack(100 + i * 1.1, -160 + i * 1.9 + (i % 2) * 1.6, 1.8 + b.chance(i) * 1.2, radius=0.3, y=top)
