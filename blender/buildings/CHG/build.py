"""Craigie Hall G: a blank drum of beige aggregate concrete with a low glazed lobby, two plain halls beside it and a
slightly higher strip along the north-east. Heights here are world heights."""
WALL, EDGE, DARK, GLASS = "concrete#b8ab95", "concrete#c6bba6", "metal#4d4a46", "glass#4e585c"
ROOF = "gravel#b9b2a3"
DRUM = [(-82.6, 83.1), (-70.2, 90.0), (-61.9, 104.2), (-61.7, 105.1), (-61.7, 119.5), (-62.6, 120.0), (-67.0, 121.0), (-71.0, 121.4), (-74.6, 120.7),
        (-80.0, 119.2), (-84.1, 116.5), (-87.7, 112.6), (-90.0, 109.2), (-91.3, 104.7), (-91.3, 98.0), (-89.4, 91.2), (-86.7, 86.9), (-83.3, 83.5)]


def cut(cell, *heights):
    """Rows between world heights, bottom to top; rows outside the cell come back empty."""
    marks = [min(max(h, cell.v0), cell.v1) for h in heights]
    return cell.rows(*[b - a for a, b in zip([cell.v0, *marks], marks)], None)


def blank(wall, board=2.4):
    """Rough concrete with the joints of its forms and a smooth band at the top."""
    low, band = cut(wall.cell, wall.top - 0.75)
    low.panels(WALL, board, 2.35, gap=0.02) if wall.width > 1.5 else low.fill()
    band.fill(EDGE)


def lobby(wall):
    """Dark-framed glass under the deep concrete edge."""
    foot, glass, above, band = cut(wall.cell, 0.95, 4.3, wall.top - 0.75)
    foot.fill()
    left, glass, right = glass.cols(0.45, None, 0.45)
    left.fill()
    right.fill()
    glass.recess(0.8, WALL).curtain(GLASS, DARK, cols=1.5, rows=(2.4,), cap=0.07)
    above.panels(WALL, 2.4, 2.35, gap=0.02)
    band.fill(EDGE)


def build(b):
    b.ground, b.material = 0.0, WALL
    drum = b.block(DRUM, 10.2, parapet=0.4)
    north = b.block([(-72.8, 69.7), (-86.8, 77.3), (-83.3, 83.5), (-82.6, 83.1), (-70.2, 90.0), (-63.2, 87.4)], 8.4, parapet=0.4)
    south = b.block([(-55.4, 100.6), (-61.7, 105.1), (-61.7, 119.5), (-62.6, 120.0), (-59.2, 126.0), (-45.5, 118.1)], 8.4, parapet=0.4)
    link = b.block([(-84.1, 116.5), (-87.7, 112.6), (-90.0, 109.2), (-91.3, 104.7), (-91.3, 103.7), (-103.0, 110.4), (-95.6, 123.1)], 8.5, parapet=0.4)
    middle = b.block([(-70.2, 90.0), (-61.9, 104.2), (-55.0, 98.9), (-61.4, 87.6), (-63.2, 87.4)], 9.8, parapet=0.2)
    strip = b.block([(-72.2, 69.3), (-72.8, 69.7), (-63.2, 87.4), (-61.4, 87.6), (-55.0, 98.9), (-55.4, 100.6), (-45.5, 118.1), (-44.8, 117.7), (-46.2, 115.0),
                     (-54.8, 99.9), (-53.6, 98.8), (-56.3, 95.5), (-58.5, 91.6), (-60.4, 86.7), (-62.1, 87.2)], 12.6, parapet=0.3)
    for wall in drum.walls:  # Blank, with a row of high windows towards the south.
        if wall.facing in ("S", "SW") and wall.width > 3:
            low, high, band = cut(wall.cell, 7.4, 8.9)
            low.panels(WALL, 2.2, 2.35, gap=0.02)
            left, high, right = high.cols(0.2, None, 0.2)
            left.fill()
            right.fill()
            high.recess(0.35, WALL).window(GLASS, DARK, cols=max(2, round(wall.width / 1.1)), bar=0.07)
            band.fill(EDGE)
        else:
            blank(wall)
    for wall in south.walls + link.walls:
        lobby(wall) if wall.facing in ("S", "SE") and wall.width > 8 else blank(wall)
    for wall in north.walls:
        blank(wall)
    for block in (middle, strip):
        for wall in block.walls:
            blank(wall, 1.8)
    for i, block in enumerate(b.blocks):
        block.roof(ROOF, coping="metal#a9a498")
        if block is not strip:
            block.clutter(seed=i, count=(6, 3, 3, 2, 1)[i], keep=2.0)
    for x, z in ((-76.0, 97.0), (-80.0, 101.5), (-82.5, 107.5)):  # Round white roof lights over the lobby inside.
        b.place(x, z, y=10.2).column(0, 0, 0, 0.7, 1.3, "metal#dcdcd6", sides=20)
    b.rest()
