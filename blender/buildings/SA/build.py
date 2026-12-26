"""Science A: two storeys of pale panels and blue-grey strips under a thin brown roof that sails out past the walls."""
from kit import city

PALE, BLUE, GREY, RUST = "precast#c9c9c5", "metal#7d929b", "metal#75787a", "metal#6d4238"
WHITE, GLASS, DARK = "metal#dcdcd6", "glass#4b5753", "glass#2f3a3b"
BROWN, OLIVE = "metal#3d322c", "concrete#6b6c5a"
STRIP, PANEL, OUT = 2.6, 3.0, 1.2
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


def build(b):
    b.ground = 1.3  # The path along the south-east side; the north-east end is lower.
    main, *plant = b.city_blocks(parapet=0)
    top = main.top
    main.top -= 0.3  # The slab below makes up the rest.
    for wall in main.walls:
        side(wall, b, wall.facing == "SE")
    main.roof("gravel#4a4a45")
    b.slab(city.offset(main.outline, OUT), top - 0.3, top, BROWN, soffit=OLIVE, upper="gravel#4a4a45")
    for block in plant:
        for wall in block.walls:
            wall.cell.panels("metal#9aa0a2", 2.0, 3.0)
        block.roof("gravel#4a4a45", coping="metal#9aa0a2")
    for i in range(9):
        b.stack(100 + i * 1.1, -160 + i * 1.9 + (i % 2) * 1.6, 1.8 + b.chance(i) * 1.2, radius=0.3, y=top)
