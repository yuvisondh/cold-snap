"""Craigie Hall G: a blank drum of grey concrete marked by upright boards, two plain halls beside it marked by level
boards, a glazed lobby, and a higher strip of the library's white concrete along the north-east. Heights here are world heights."""
import random

WALL, DRUMS, WHITE, DARK, GLASS = "concrete#8b867d", "concrete#807c75", "concrete#c4c2bd", "metal#4d4a46", "glass#4e585c"
EDGE, SLOT, WOOD = "metal#cbc9c2", "glass#8fa9b4", "wood#9c6236"
TONES = {WALL: ("concrete#8b867d", "concrete#918c83", "concrete#847f77", "concrete#8f8980", "concrete#7e7a72"),
         DRUMS: ("concrete#807c75", "concrete#85817a", "concrete#7b7770", "concrete#837f77", "concrete#76726c")}
ROOF = "gravel#b9b2a3"
DRUM = [(-82.6, 83.1), (-70.2, 90.0), (-61.9, 104.2), (-61.7, 105.1), (-61.7, 119.5), (-62.6, 120.0), (-67.0, 121.0), (-71.0, 121.4), (-74.6, 120.7),
        (-80.0, 119.2), (-84.1, 116.5), (-87.7, 112.6), (-90.0, 109.2), (-91.3, 104.7), (-91.3, 98.0), (-89.4, 91.2), (-86.7, 86.9), (-83.3, 83.5)]


def cut(cell, *heights):
    """Rows between world heights, bottom to top; rows outside the cell come back empty."""
    marks = [min(max(h, cell.v0), cell.v1) for h in heights]
    return cell.rows(*[b - a for a, b in zip([cell.v0, *marks], marks)], None)


def marks(start, end, seed, low, high):
    """Uneven steps from `start` up to `end`."""
    dice, out = random.Random(seed), [start]
    while end - out[-1] > high * 1.5:
        out.append(round(out[-1] + dice.uniform(low, high), 3))
    return out


SEAMS = marks(-1.5, 15.0, 7, 0.14, 0.26)  # The level boards run round all halls.


def split(low, high, at):
    """The pieces between `low` and `high` cut at the marks: (index of the mark below, size)."""
    ends = [low] + [m for m in at if low + 0.03 < m < high - 0.03] + [high]
    return [(sum(m < (a + c) / 2 for m in at), c - a) for a, c in zip(ends, ends[1:])]


def boards(cell, upright=False):
    """Concrete with the marks of its form boards, each a little lighter or darker than the next. The boards belong to the
    wall, so they go on behind doors and windows."""
    wall, base = cell.wall, DRUMS if upright else WALL
    if wall.b.level or min(cell.w, cell.h) < 0.05:
        return cell.fill(base)

    def paint(part, *board):
        part.fill(random.Random(f"{wall.compass:.0f} {board}").choice(TONES[base]), dirt=(0.12, 0.12), step=20.0)

    def lay(parts, pieces, name):
        for part, (i, _) in zip(parts, pieces):
            paint(part, *name, i)

    if upright:
        pieces = split(cell.u0, cell.u1, marks(0.0, wall.width, wall.compass, 0.18, 0.34))
        return lay(cell.cols(*[w for _, w in pieces[:-1]], None), pieces, ())
    rows = split(cell.v0, cell.v1, SEAMS)
    for row, (k, _) in zip(cell.rows(*[h for _, h in rows[:-1]], None), rows):
        pieces = split(cell.u0, cell.u1, marks(-3.0 * random.Random(k).random(), wall.width, k, 2.5, 6.0))
        lay(row.cols(*[w for _, w in pieces[:-1]], None), pieces, (k,))


def pale(wall):
    """The library's smooth white concrete, in large sheets."""
    wall.cell.panels(WHITE, 3.0, 2.35, gap=0.02) if wall.width > 1.5 else wall.cell.fill(WHITE)


def court(wall):
    """The wall towards the library court: blank, with a wooden double door and a small lamp beside it."""
    sill = max(wall.ground(4.4), wall.ground(3.5), wall.ground(5.3)) + 0.02
    wall.cell.fit([(3.45, sill, 1.9, 2.45, lambda c: c.recess(0.12).steel_doors(WOOD, leaves=2, frame="wood#8b5427"))], boards)
    wall.wall_light(6.1, sill + 2.35, w=0.26, h=0.12, out=0.22, material=DARK)


def lobby(wall):
    """Dark-framed glass under the deep concrete edge."""
    foot, glass, above = cut(wall.cell, 0.95, 4.3)
    boards(foot)
    left, glass, right = glass.cols(0.45, None, 0.45)
    boards(left)
    boards(right)
    glass.recess(0.8, WALL).curtain(GLASS, DARK, cols=1.5, rows=(2.4,), cap=0.07)
    boards(above)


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
            low, high, over = cut(wall.cell, 7.4, 8.9)
            left, high, right = high.cols(0.2, None, 0.2)
            for cell in (low, left, right, over):
                boards(cell, True)
            high.recess(0.35, DRUMS).window(GLASS, DARK, cols=max(2, round(wall.width / 1.1)), bar=0.07)
        else:
            boards(wall.cell, True)
    for wall in south.walls + link.walls:
        lobby(wall) if wall.facing in ("S", "SE") and wall.width > 8 else boards(wall.cell)
    for wall in north.walls:
        court(wall) if wall.facing == "NW" and wall.width > 12 else boards(wall.cell)
    for wall in middle.walls:
        boards(wall.cell)
    for i, wall in enumerate(strip.walls):
        if i == 0:  # A glass slot where the white concrete meets the old wall.
            wall.cell.recess(0.06, WHITE).window(SLOT, "metal#c9ccce", cols=1, rows=5, bar=0.05)
        else:
            pale(wall)
    for i, block in enumerate(b.blocks):
        block.roof(ROOF, coping=EDGE, inside=WHITE if block is strip else None, drop=0.45 if block is drum else 0.25)
        if block is not strip:
            block.clutter(seed=i, count=(6, 3, 3, 2, 1)[i], keep=2.0)
    for x, z in ((-76.0, 97.0), (-80.0, 101.5), (-82.5, 107.5)):  # Round white roof lights over the lobby inside.
        b.place(x, z, y=10.2).column(0, 0, 0, 0.7, 1.3, "metal#dcdcd6", sides=20)
    b.place(-67.3, 81.9, y=8.4).column(0, 0, 0, 4.6, 0.4, "metal#d6d6d1", sides=16)  # The pale flue in front of the white wall.
    b.rest()
