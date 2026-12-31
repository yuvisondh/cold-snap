"""Murray Fraser Hall: salmon brick with teal windows, curved in plan, stepping down in terraces to a round plaza. A
pale precast frame stands in front of the two lowest storeys on the outer sides, and a paved deck joins it to the
Professional Faculties building."""
import math

from kit import city
from kit.wall import PANE

GLASS, STRIP, FRAME = "glass#3f7078", "glass#86c4c8", "metal#c9d2d2"
BRICK, PALE, SHADE = "brick#c98d7a", "precast#d3c8b8", "precast#8f877b"
ROOF, PAVER, BAND, STEEL = "roof#b9bab8", "paving#aaa49b", "paving#77736d", "metal#a9aeb0"
DARK, LENS = "metal#3d4245", "metal#ded9cb"
FLOOR = -0.6  # World height that everything counts from: the ground at the main front.
DECK = 1.46
# Rim of the round plaza, with a window recess of the Professional Faculties building at (109, 97), and the lines of the
# railings along its two sunken courts. data/lay_plaza.py makes the floor and the barriers for people from the same lines.
EDGE = [(82.0, 118.3), (87.5, 118.3), (88.0, 121.4), (88.8, 123.6), (90.6, 126.5), (93.4, 125.3), (113.3, 116.9), (115.1, 116.1), (114.4, 112.8),
        (113.4, 110.6), (111.6, 107.9), (109.3, 105.9), (107.4, 104.9), (111.6, 100.5), (110.65, 99.52), (111.5, 98.69), (108.98, 96.1), (108.13, 96.93),
        (104.4, 93.1), (94.4, 76.1), (92.5, 77.0), (88.7, 78.6), (86.6, 79.3), (82.7, 79.6), (76.0, 78.9), (75.7, 88.2), (75.7, 111.3), (82.0, 111.3)]
OPEN = {5: -1.7, 13: -2.8, 17: -2.8, 18: 9}  # Sides of EDGE without a wall or railing, and how deep their curb reaches.
GUARDS = ([(87.5, 118.4), (87.9, 121.4), (88.7, 123.6), (90.1, 125.9), (90.6, 126.5), (93.4, 125.3)],
          [(113.3, 116.9), (115.1, 116.1), (114.5, 112.8), (113.5, 110.6), (111.7, 107.9), (109.4, 105.9), (107.5, 104.9)])
# World heights of the window sills and heads, storey by storey.
SECOND, THIRD, FOURTH = (4.62, 7.3), (8.7, 11.4), (13.0, 15.75)
FRAME_TOP, BEAM, GROOVE = 8.55, 6.65, 7.3


def block(b, points, top, parapet=0.0, material=BRICK, foot=None):
    return b.block(points, top - FLOOR, None if foot is None else foot - FLOOR, parapet, material)


def bricks(b, cell):
    """Brick with the thin recessed joints that run along sills, heads and window edges."""
    if b.level or cell.w < 0.4 or cell.h < 0.4:
        cell.fill(BRICK)
    else:
        cell.panels(BRICK, 2.8, 3.0, gap=0.02, depth=0.025)


def teal(cell, panes):
    """A window with a pale strip over the top third, a metal sill, and blinds that hang lower in some."""
    wall, near = cell.wall, cell.wall.b.level == 0
    if near and cell.v0 > 0.3:
        cell.sill(FRAME, out=0.05, thick=0.05, over=0.03)
    low, high = cell.recess(0.14, FRAME).rows(cell.h * 0.68, None)
    low.window(GLASS, FRAME, cols=panes, bar=0.06, inset=0.03)
    pick = wall.b.chance(cell.u0, cell.v0, wall.points[0][0])
    if near and pick < 0.35:
        wall.sheet(low.u0 + 0.06, low.u1 - 0.06, low.v1 - 0.06 - low.h * (0.15 + 2 * pick), low.v1 - 0.06, low.d - 0.016, STRIP, edge=PANE, dirt=(0.35, 0.1), body=False)
    high.window(STRIP, FRAME, cols=panes, bar=0.06, inset=0.03)


def split(cell, spots):
    """Cuts a cell at `spots`, a list of (start, width). Returns the parts between them and the parts at them."""
    sizes, u = [], 0.0
    for start, width in spots:
        sizes += [start - u, width]
        u = start + width
    parts = cell.cols(*sizes, None)
    return parts[::2], parts[1::2]


def storeys(b, cell, levels, spots):
    """Brick storeys with windows. `spots` lists (start, width, panes) from the left."""
    sizes, v = [], cell.v0 + FLOOR
    for sill, head in levels:
        sizes += [sill - v, head - sill]
        v = head
    rows = cell.rows(*sizes, None)
    for row in rows[::2]:
        bricks(b, row)
    for row in rows[1::2]:
        walls, windows = split(row, [s[:2] for s in spots])
        for part in walls:
            bricks(b, part)
        for part, spot in zip(windows, spots):
            teal(part, spot[2])


def even(width, bay, window, panes, margin=0.0):
    """Windows in the middle of equal bays, as spots."""
    n = max(1, round((width - 2 * margin) / bay))
    bay = (width - 2 * margin) / n
    return [(margin + bay * i + (bay - window) / 2, window, panes) for i in range(n)]


def frame(b, wall, spots, deep, inside):
    """The precast frame: piers, a beam with a groove, and openings filled by `inside(cell, number)`."""
    lower, beam = wall.cell.rows(GROOVE + 0.08 - FLOOR - wall.bottom, None)
    beam.panels(PALE, 4.9, 1.3, gap=0.025, depth=0.03) if b.level == 0 else beam.fill(PALE)
    piers, openings = split(lower, spots)
    for pier in piers:
        pier.fill(PALE)
    for i, cell in enumerate(openings):
        low, second, groove = cell.recess(0.12, PALE).rows(None, GROOVE - BEAM, 0.08)
        groove.recess(0.2, SHADE).fill(SHADE)
        second.fill(PALE)
        left, middle, right = low.recess(deep, PALE).cols(0.5, None, 0.5)
        left.fill(PALE)
        right.fill(PALE)
        inside(middle, i)


def reader(wall, u, v):
    """A card reader beside a door."""
    if wall.b.level == 0:
        wall.box(u - 0.04, u + 0.04, v, v + 0.13, 0, 0.03, DARK)


def tall_glass(cell, i=0):
    """Two storeys of glass with a pale band at the floor between them."""
    foot, low, band, high = cell.rows(0.25 - FLOOR - cell.v0, 2.7, 1.0, None)
    foot.fill(PALE)
    inner = low.recess(0.1, FRAME)
    inner.window(GLASS, FRAME, cols=max(2, round(cell.w / 1.5)), rows=(1.0, 2.0), bar=0.07, inset=0.03)
    band.recess(0.06, FRAME).window(STRIP, FRAME, cols=max(2, round(cell.w / 1.5)), bar=0.07, inset=0.02)
    teal(high, max(2, round(cell.w / 1.5)))


def mall(b, wall):
    """The front to the mall: four tall windows between broad piers under one deep beam, with a door in the third."""
    lower, beam = above(wall, 3.2)
    bay = (wall.width - 2.0) / 4
    piers, openings = split(lower, [(2.0 + bay * i, bay - 2.0) for i in range(4)])
    for part in beam.cols(1.0 + bay / 2, *[bay / 2] * 7, None) if b.level == 0 else [beam]:
        part.panels(PALE, 9.0, 9.0, gap=0.02, depth=0.025)
    for pier in piers:
        pier.fill(PALE)
    for i, cell in enumerate(openings):
        body, lintel = cell.recess(0.14, PALE).rows(2.6 - FLOOR - cell.v0, None)
        lintel.fill(PALE)
        left, middle, right = body.cols(0.32, None, 0.32)
        left.fill(PALE)
        right.fill(PALE)
        floor = -2.46 - FLOOR  # The paving, level as far as the door; then the lawn rises.
        rise = max(floor, *(wall.ground(cell.u0 + cell.w * t, 1.0) for t in (0.5, 1.0))) + 0.33 if i > 1 else floor + 0.33
        if i == 2:
            floor = wall.ground(cell.u0 + 0.9, 0.5) + 0.02
            foot, glass = middle.rows(floor - middle.v0, None)
            foot.fill(PALE)
            door, window = glass.recess(0.42, PALE).cols(1.1, None)
            leaf, over = door.rows(2.2, None)
            leaf.doors(FRAME, GLASS, leaves=1)
            over.curtain(GLASS, FRAME, cols=1, rows=(1.4,), out=0.08, plate=True)
            reader(wall, cell.u0 - 0.35, floor + 1.05)
        else:
            foot, window = middle.rows(rise - middle.v0, None)
            foot.fill(PALE)
            window = window.recess(0.42, PALE)
        base, window = window.rows(rise - floor if i == 2 else 0.14, None)
        base.fill(BRICK)
        window.curtain(GLASS, FRAME, cols=2, rows=[window.h * t for t in (0.2, 0.4, 0.82)], cap=0.07, out=0.08, plate=True)
        if b.level == 0 and i != 2:  # Blinds behind the upper panes, let down to different heights.
            for k in range(2):
                if b.chance(i, k) < 0.6:
                    u = window.u0 + window.w / 2 * k
                    wall.sheet(u + 0.06, u + window.w / 2 - 0.06, window.v1 - window.h * (0.18 + 0.3 * b.chance(k, i)), window.v1 - 0.05, window.d - 0.02, STRIP, edge=PANE, dirt=(0.35, 0.1), body=False)


def pale(b, cell, windows=0, sill=1.5, head=3.6):
    """The lowest storey in pale precast, with a groove under its cap and wide deep-set windows."""
    low, groove, cap = cell.rows(3.72 - FLOOR - cell.v0, 0.06, None)
    groove.recess(0.05, SHADE).fill(SHADE)
    cap.fill(PALE)
    if not windows:
        return low.panels(PALE, 3.0, 6.0, gap=0.02, depth=0.025)
    foot, strip, lintel = low.rows(sill - FLOOR - low.v0, head - sill, None)
    foot.fill(PALE)
    lintel.fill(PALE)
    bay = strip.w / windows
    piers, openings = split(strip, [(bay * i + 0.55, bay - 1.1) for i in range(windows)])
    for pier in piers:
        pier.fill(PALE)
    for cell in openings:
        teal(cell.recess(0.4, PALE), max(1, round(cell.w / 1.5)))


def above(wall, *tops):
    """Cuts a wall at the world heights `tops`, where the roofs in front of it end."""
    v, sizes = wall.bottom, []
    for top in tops:
        sizes.append(top - FLOOR - v)
        v = top - FLOOR
    return wall.cell.rows(*sizes, None)


def starts(wall, x, z, reach=1.0):
    """Does this wall start at the plan point (x, z)?"""
    return abs(wall.points[0][0] - x) < reach and abs(wall.points[0][1] - z) < reach


def build(b):
    b.ground, b.material = FLOOR, BRICK
    outer = [(16.3, 93.2), (20.6, 100.8), (38.8, 118.1), (48.9, 124.1), (58.0, 127.4), (64.4, 129.2), (74.1, 131.4), (82.0, 131.4)]
    inner = [(75.8, 107.6), (69.2, 106.3), (60.1, 103.0), (48.5, 95.5), (40.9, 87.1), (37.1, 81.1), (26.2, 87.8)]
    main = block(b, [*outer, (82.3, 107.6), *inner], 16.85, 0.35, foot=BEAM)
    base = block(b, [*outer, (82.25, 111.0), (76.0, 111.0), *inner], BEAM)
    main.bend = base.bend = 11.5
    south = block(b, [(48.6, 122.0), (48.6, 131.4), (74.1, 131.4), (74.1, 126.0)], 12.55, 0.3)
    west = block(b, [(20.6, 100.8), (30.1, 117.7), (33.0, 122.3), (39.1, 118.5), (32.0, 106.0)], 12.7, 0.6)
    front = block(b, [(48.55, 131.75), (82.4, 131.75), (82.55, 112.1), (80.0, 112.1), (79.0, 128.0), (48.55, 121.8)], FRAME_TOP, 0, PALE)
    side = block(b, [(20.25, 101.0), (32.65, 122.5), (37.0, 119.0), (24.0, 101.5)], FRAME_TOP, 0, PALE)
    third = block(b, [(75.9, 97.8), (71.4, 97.0), (67.0, 95.7), (60.2, 92.4), (54.8, 88.5), (49.1, 82.0), (48.7, 82.3), (40.9, 87.1), (44.0, 95.0), (58.0, 106.0), (75.8, 107.7)], 12.45, 0.3)
    second = block(b, [(76.0, 88.0), (69.5, 86.3), (62.6, 82.3), (57.2, 77.2), (51.4, 80.5), (48.7, 82.3), (44.9, 76.2), (37.1, 81.1), (40.0, 90.0), (57.0, 96.0), (75.85, 98.2)], 8.05, 0.3)
    first = block(b, [(76.3, 78.2), (71.7, 76.4), (67.9, 73.9), (65.0, 71.2), (58.1, 59.8), (41.4, 70.1), (40.58, 68.8), (21.61, 79.5), (26.2, 87.8), (42.0, 90.0), (58.0, 82.0), (75.95, 88.4)], 3.97, 0.53, PALE)
    # A public walk runs under this edge of the low roof, along MacKimmie Tower.
    porch = block(b, [(40.58, 68.8), (38.2, 65.0), (36.8, 64.5), (18.9, 74.6), (21.61, 79.5), (21.9, 80.0), (40.9, 69.3)], 3.97, 0.53, PALE, foot=3.5)
    low = block(b, [(33.0, 122.3), (37.9, 131.7), (48.6, 131.7), (48.9, 124.1), (44.0, 117.0), (38.0, 117.0)], 3.9, 0.6, PALE)
    pylon = block(b, [(36.95, 81.05), (40.95, 87.35), (39.0, 88.7), (35.0, 82.3)], 17.0, 1.2)
    link = block(b, [(18.1, 124.8), (19.3, 127.1), (32.2, 119.8), (30.9, 117.5)], 8.3, 0.13, PALE, foot=3.9)
    rim = block(b, [(76.2, 78.2), (81.2, 78.9), (83.5, 79.0), (85.2, 78.8), (87.5, 78.3), (90.6, 77.1), (93.9, 75.4), (94.4, 76.1), (92.5, 77.1), (88.7, 78.7), (86.6, 79.4), (82.7, 79.7), (76.2, 79.0)], 1.69, 0, PALE, foot=-3.0)
    court = block(b, ledge([(82.48, 118.35), (87.5, 118.4)]), 1.6, 0, PALE, foot=-3.3)
    yard = block(b, ledge([(111.6, 100.5), (107.5, 104.9)]), 1.6, 0, PALE, foot=-3.3)
    first.bend = second.bend = third.bend = rim.bend = 25

    # The outer sides: the frame with glass or brick between its piers, and the two brick storeys over it.
    def panel(cell, i):
        if i == 0:
            tall_glass(cell)
        else:
            bricks(b, cell.recess(0.08, PALE))

    for wall in front.walls:
        if wall.facing == "S":
            bay = (wall.width - 1.2) / 5
            frame(b, wall, [(1.2 + bay * i, bay - 1.2) for i in range(5)], 0.9, tall_glass)
        elif wall.facing == "E" and wall.width > 10:
            frame(b, wall, [(0.95, 4.7), (6.95, 5.1), (13.35, 5.1)], 0.3, panel)
        else:
            wall.cell.fill()
    for wall in side.walls:
        if wall.width > 20 and wall.facing in ("SW", "W"):
            plain = wall.width - 18.6
            piers, rest = wall.cell.cols(18.6, None)
            for part in rest.rows(link.foot - wall.bottom, link.top - link.foot, None):
                part.fill(PALE)
            bay = (18.6 - 1.2) / 3
            lower, beam = piers.rows(GROOVE + 0.08 - FLOOR - wall.bottom, None)
            beam.fill(PALE)
            solid, openings = split(lower, [(1.2 + bay * i, bay - 1.2) for i in range(3)])
            for pier in solid:
                pier.fill(PALE)
            for cell in openings:
                tall_glass(cell.recess(0.6, PALE))
        else:
            wall.cell.fill()
    for wall in south.walls:
        if wall.facing == "S":
            hidden, upper = above(wall, FRAME_TOP)
            hidden.fill()
            bay = (front.side("S")[0].width - 1.2) / 5
            storeys(b, upper, [THIRD], [(bay * i + (1.2 + bay - 3.7) / 2, 3.7, 4) for i in range(4)])
        else:
            wall.cell.fill()
    for wall in west.walls:
        if wall.width > 5 and wall.facing in ("SW", "W"):
            hidden, upper = above(wall, FRAME_TOP)
            hidden.fill()
            storeys(b, upper, [THIRD], even(wall.width, 6.0, 3.4, 3) if wall.width > 12 else [])
        else:
            wall.cell.fill()

    ends = [(0.7, 1.9, 1), (3.45, 1.95, 1), (9.7, 1.85, 1), (12.9, 1.85, 1), (20.5, 2.7, 2)]
    for wall in main.walls:
        if starts(wall, 82.0, 131.4):  # The end wall: two pairs of windows and a wide one.
            hidden, upper = above(wall, FRAME_TOP)
            for part in hidden.cols(19.3, None):
                bricks(b, part)
            storeys(b, upper, [THIRD, FOURTH], ends)
        elif starts(wall, 74.1, 131.4):
            hidden, upper = above(wall, FRAME_TOP)
            hidden.fill()
            storeys(b, upper, [THIRD, FOURTH], [(2.4, 3.7, 4)])
        elif starts(wall, 38.8, 118.1):  # The curve over the low wing and behind the straight front.
            left, right = wall.cell.cols(11.75, None)
            storeys(b, left, [THIRD, FOURTH], even(left.w, 5.9, 3.0, 3))
            hidden, upper = right.rows(south.top - right.v0, None)
            hidden.fill()
            storeys(b, upper, [FOURTH], even(right.w, 6.4, 3.4, 3))
        elif starts(wall, 20.6, 100.8):
            hidden, upper = above(wall, 12.7)
            hidden.fill()
            storeys(b, upper, [FOURTH], even(wall.width, 6.2, 3.4, 3))
        elif starts(wall, 16.3, 93.2):
            storeys(b, wall.cell, [THIRD, FOURTH], [(3.4, 1.9, 1)])
        elif starts(wall, 82.3, 107.6):  # The inner curve, over the terraces.
            corner, rest = wall.cell.cols(6.35, None)
            storeys(b, corner, [THIRD, FOURTH], [(1.7, 2.7, 2)])
            hidden, upper = rest.rows(third.top - rest.v0, None)
            hidden.fill()
            storeys(b, upper, [FOURTH], even(rest.w, 3.1, 1.95, 1))
        elif starts(wall, 60.1, 103.0):
            hidden, upper = above(wall, 12.45)
            hidden.fill()
            storeys(b, upper, [FOURTH], even(wall.width, 3.1, 1.95, 1))
        elif starts(wall, 48.5, 95.5):
            hidden, upper = above(wall, 12.45)
            hidden.fill()
            storeys(b, upper, [FOURTH], [s for s in even(wall.width, 3.1, 1.95, 1) if s[0] < 8.5])
        else:
            for part in wall.cell.rows(None):
                bricks(b, part)
    main.soffit(PALE)
    for wall in base.walls:
        if starts(wall, 82.25, 111.0):  # The back of the corner porch.
            hidden, open_ = above(wall, DECK)
            hidden.fill()
            left, glass, right = open_.cols(0.5, None, 0.3)
            bricks(b, left)
            bricks(b, right)
            inside = glass.recess(0.2, FRAME)
            one, door, two = inside.cols((inside.w - 2.2) / 2, 2.2, None)
            leaf, over = door.rows(2.4, None)
            leaf.doors(FRAME, GLASS)
            reader(wall, 0.32, door.v0 + 1.05)
            if b.level == 0:
                b.place(79.1, 109.3, 180, y=BEAM - FLOOR).downlights(-2.4, 2.4, -0.8, 0.8, -0.002, 1.7, 0.2, LENS)
            for part in (one, over, two):
                part.curtain(GLASS, FRAME, cols=1.4, rows=(2.4, 3.6) if part.h > 4 else (1.2,), out=0.1, plate=True)
        elif wall.facing == "E":
            bricks(b, wall.cell)
        elif starts(wall, 38.8, 118.1):
            hidden, upper = above(wall, low.top + FLOOR)
            hidden.fill()
            left, right = upper.cols(11.75, None)
            storeys(b, left, [(4.7, 6.4)], even(left.w, 5.9, 3.0, 3))
            right.fill()
        elif starts(wall, 16.3, 93.2) or starts(wall, 26.2, 87.8):
            lower, upper = above(wall, 4.5)
            pale(b, lower)
            bricks(b, upper)
        else:
            wall.cell.fill()
    b.place(81.95, 107.95, 90, y=DECK - FLOOR).box(-0.32, 0.32, -0.3, BEAM - DECK, -0.32, 0.32, BRICK, bevel=0.02)

    # The terraces towards the round plaza.
    for wall in third.walls:
        if wall.facing == "E":
            hidden, lower, upper = above(wall, DECK, 4.5)
            hidden.fill()
            pale(b, lower)
            storeys(b, upper, [SECOND, THIRD], [(1.4, 2.7, 2), (6.2, 2.7, 2)])
        elif wall.width > 3:
            hidden, upper = above(wall, second.top + FLOOR)
            hidden.fill()
            spots = even(wall.width, 3.1, 1.95, 1)
            storeys(b, upper, [THIRD], spots[:4] + spots[6:] if wall.width > 20 else even(wall.width, 4.6, 3.2, 2))
        else:
            wall.cell.fill()
    for wall in second.walls:
        if wall.facing == "E" and starts(wall, 75.85, 98.2):
            hidden, lower, upper = above(wall, DECK, 4.5)
            hidden.fill()
            pale(b, lower)
            storeys(b, upper, [SECOND], [(1.5, 7.0, 5)])
        elif wall.width > 2:
            hidden, upper = above(wall, first.top + FLOOR)
            hidden.fill()
            spots = even(wall.width, 3.1, 1.95, 1)
            storeys(b, upper, [(4.8, 7.2)], spots[:2] + spots[4:] if wall.width > 20 else even(wall.width, 5.0, 3.4, 3) if wall.width > 5 else [])
        else:
            wall.cell.fill()
    for wall in first.walls:
        if starts(wall, 76.3, 78.2):  # The lowest curved front, on the plaza.
            mall(b, wall)
        elif starts(wall, 21.61, 79.5):  # The west doors, in a glass bay.
            left, glass, right = wall.cell.cols(3.8, 5.2, None)
            pale(b, left)
            right.fill(PALE)
            foot, bay, lintel = glass.rows(0.55 - FLOOR - glass.v0, 2.9, None)
            foot.fill(PALE)
            lintel.fill(PALE)
            reader(wall, bay.u1 + 0.3, bay.v0 + 1.05)
            one, door, two = bay.recess(0.5, PALE).cols(2.45, 2.4, None)
            leaf, over = door.rows(2.4, None)
            leaf.doors(FRAME, GLASS)
            for part in (one, over, two):
                part.curtain(GLASS, FRAME, cols=1.2, rows=(2.4,) if part.h > 2.5 else (), out=0.1, plate=True)
        else:
            pale(b, wall.cell, 3 if wall.width > 14 else 0)
    for wall in porch.walls:
        wall.cell.fill(PALE)
        if starts(wall, 36.8, 64.5):  # Posts between the notches of the City's roof edge. No photo shows them.
            for u in (2.2, 8.4, 14.5, 19.9):
                wall.pillar(u, -0.5, wall.ground(u, -0.5) - 0.3, porch.foot, 0.5, PALE)
    porch.soffit(PALE)
    for wall in low.walls:
        pale(b, wall.cell, 2 if wall.width > 8 else 0, 0.7, 3.4)
    for wall in pylon.walls:
        bricks(b, wall.cell)
    for wall in link.walls:
        foot, strip, lintel = wall.cell.rows(0.9, 2.3, None)
        for part in (foot, lintel):
            part.fill(PALE)
        if wall.width < 8:
            strip.fill(PALE)
            continue
        start, glass, end = strip.cols(*((0.8, None, 1.5) if wall.facing in ("S", "SE") else (1.5, None, 0.8)))
        start.fill(PALE)
        end.fill(PALE)
        teal(glass, 8)
    link.soffit(PALE)

    # The paved deck: solid walls down to the lower courts, a rim to the plaza and steel rails.
    for wall in rim.walls:
        if wall.facing in ("N", "NE", "NW") and wall.width > 10:
            lower, groove, cap = wall.cell.rows(wall.cell.h - 0.75, 0.06, None)
            plain, opening, end = lower.cols(lower.w - 5.9, 4.4, None)
            plain.panels(PALE, 2.6, 6.0, gap=0.025, depth=0.03)
            end.fill(PALE)
            foot, open_, lintel = opening.rows(-2.44 - FLOOR - opening.v0, 2.9, None)
            foot.fill(PALE)
            lintel.fill(PALE)
            open_.recess(0.35, PALE).curtain(GLASS, FRAME, cols=1.47, rows=(2.2,), cap=0.07, out=0.08, plate=True)
            groove.recess(0.05, SHADE).fill(SHADE)
            cap.fill(PALE)
            for i in range(3):  # Round wall lamps.
                u = wall.width * (i + 0.5) / 3
                wall.wall_light(u, cap.v0 + 0.22, 0.24, out=0.09, material=DARK, lamp=LENS, disc=True)
            rail(wall, 0.2, wall.width - 0.2, 0.55, -0.35)
        else:
            wall.cell.fill()
    for part, floor in ((court, -2.42), (yard, -2.4)):  # Doors of the lower storey, down in the sunken courts.
        for wall in part.walls:
            if wall.facing not in ("S", "SE", "E") or wall.width < 3:
                wall.cell.fill()
                continue
            wall.ground = lambda u, d=0.0, floor=floor: floor - FLOOR  # The site levels the courts; the survey does not.
            at = 3.55 if part is court else 2.1
            left, glass, right = wall.cell.cols(at - 1.4, 2.8, None)
            for cell in (left, right):
                cell.panels(PALE, 2.6, 6.0, gap=0.025, depth=0.03)
            foot, bay, lintel = glass.rows(floor - FLOOR - glass.v0, 2.5, None)
            foot.fill(PALE)
            lintel.fill(PALE)
            reader(wall, bay.u1 + 0.3, bay.v0 + 1.05)
            one, door, two = bay.recess(0.18, PALE).cols(0.5, 1.8, None)
            door.doors(FRAME, GLASS, height=2.1)
            for cell in (one, two):
                cell.curtain(GLASS, FRAME, cols=1, out=0.08, plate=True)
            rail(wall, 0.1, wall.width - 0.1, 1.07, -0.15)
    for line in GUARDS:
        guard(b, line)

    main.roof(ROOF, coping=PALE)
    for part in (south, west, third, second, first, porch, low, link):
        part.roof(ROOF, coping=PALE, drop=0.2)
    pylon.roof(BRICK, coping=PALE)
    for part in (front, side, rim, court, yard):
        part.roof(PALE)
    plaza(b)
    main.clutter(seed=2, count=9, keep=2.5)
    fan = b.place(42.6, 81.8, 0, y=second.top)  # The one round fan, on the north-west balcony.
    fan.column(0, 0, 0, 0.5, 0.5, STEEL, sides=14)
    fan.column(0, 0, 0.5, 0.75, 1.05, STEEL, sides=18, top=0.7)


def rail(wall, u0, u1, height=1.07, d=-0.2):
    """A handrail of level steel tubes along the top of a wall."""
    n = max(1, round((u1 - u0) / 3))
    points = [(u0 + (u1 - u0) * i / n, wall.top, d) for i in range(n + 1)]
    wall.railing(points, STEEL, height, posts=1.6, rails=(0.27, 0.54, 0.81) if height > 1 else (0.28,), radius=0.024)


def ledge(points, thick=0.3):
    """Outline of a wall that stands on the inner side of `points` (listed like an outline, outside on the right)."""
    inner = []
    for i, (x, z) in enumerate(points):
        (ax, az), (cx, cz) = points[max(i - 1, 0)], points[min(i + 1, len(points) - 1)]
        length = math.dist((ax, az), (cx, cz))
        inner.append((x + (cz - az) / length * thick, z - (cx - ax) / length * thick))
    return points + inner[::-1]


def paving_at(x, z):
    """World height of the plaza: the surveyed ground, without the sunken courts beside it and the planted mounds."""
    return min(DECK, 0.02 + max(city.ground_at(x + dx, z + dz) for dx in (-1.6, 0, 1.6) for dz in (-1.6, 0, 1.6)))


def dotted(points, step=1.6):
    """The same line with more points on it, about `step` metres apart."""
    line = [points[0]]
    for a, c in zip(points, points[1:]):
        n = max(1, round(math.dist(a, c) / step))
        line += [(a[0] + (c[0] - a[0]) * i / n, a[1] + (c[1] - a[1]) * i / n) for i in range(1, n + 1)]
    return line


def guard(b, points):
    """A low wall with a rail along the edge of a sunken court. Its top follows the paving."""
    line = dotted(points) if b.level == 0 else points
    ring = ledge(line)
    inner = ring[len(line):][::-1]
    tops = [paving_at(*p) + 0.2 for p in line]
    feet = [min(-3.1, min(city.ground_at(p[0] + dx, p[1] + dz) for dx in (-2, 0, 2) for dz in (-2, 0, 2)) - 0.5) for p in line]
    along = 0.0
    for i in range(len(line) - 1):
        (ax, az), (cx, cz), (dx, dz), (ex, ez) = line[i], line[i + 1], inner[i + 1], inner[i]
        step, (t0, t1), (f0, f1) = math.dist(line[i], line[i + 1]), tops[i:i + 2], feet[i:i + 2]
        u0, u1 = along, along + step
        b.mesh.face(PALE, [(ax, f0, az), (cx, f1, cz), (cx, t1, cz), (ax, t0, az)], [(u0, f0), (u1, f1), (u1, t1), (u0, t0)], 0, 0.2, 0.5, None, False)
        b.mesh.face(PALE, [(ax, t0, az), (cx, t1, cz), (dx, t1, dz), (ex, t0, ez)], [(u0, 0), (u1, 0), (u1, 0.3), (u0, 0.3)], 0.5, 0.2, 0.5, None, False)
        b.mesh.face(PALE, [(dx, t1 - 0.6, dz), (ex, t0 - 0.6, ez), (ex, t0, ez), (dx, t1, dz)], [(u1, 0), (u0, 0), (u0, 0.6), (u1, 0.6)], 0, 0.2, 0.5, None, False)
        along = u1
    for i, turn in ((0, 1), (-1, -1)):
        (ax, az), (ex, ez), t, f = line[i], inner[i], tops[i], feet[i]
        face = [(ex, f, ez), (ax, f, az), (ax, t, az), (ex, t, ez)][::turn]
        b.mesh.face(PALE, face, [(0, f), (0.3, f), (0.3, t), (0, t)][::turn], 0, 0.2, 0.5, None, False)
    if b.level < 2:
        middle = [((p[0] + q[0]) / 2, t, (p[1] + q[1]) / 2) for p, q, t in zip(line, inner, tops)]
        for h in (0.27, 0.54, 0.81, 1.07) if b.level == 0 else (1.07,):
            b.tube([(x, y + h, z) for x, y, z in middle], 0.024, STEEL)
        for x, y, z in middle:
            b.tube([(x, y - 0.02, z), (x, y + 1.07, z)], 0.024, STEEL)
            if b.level == 0:  # The post's foot plate.
                b.place(x, z, 0, y=y - b.ground).box(-0.06, 0.06, 0.0, 0.012, -0.06, 0.06, STEEL)


def cut(points, a, c):
    """The part of a polygon on the left of the line a-c."""
    side = lambda p: (c[0] - a[0]) * (p[1] - a[1]) - (c[1] - a[1]) * (p[0] - a[0])
    out = []
    for p, q in zip(points, points[1:] + points[:1]):
        s, t = side(p), side(q)
        if s >= 0:
            out.append(p)
        if (s > 0 > t) or (s < 0 < t):
            out.append((p[0] + (q[0] - p[0]) * s / (s - t), p[1] + (q[1] - p[1]) * s / (s - t)))
    return out


def plaza(b):
    """The paved plaza over the lower storey, draped over the surveyed ground, with dark bands around the middle of the
    round court, and a curb where it meets the street."""
    x0, z0 = 82.0, 56.7
    turn = math.radians(6 if b.level == 0 else 12)
    rings = [21.0]
    while rings[-1] < 74:
        rings += [rings[-1] + 0.8, rings[-1] + 5.0]
    spot = lambda r, k: (x0 + r * math.cos(turn * k), z0 + r * math.sin(turn * k))
    at = lambda x, z: (round(x, 2), round(z, 2))
    faces, lean = [], {}
    for n, (r0, r1) in enumerate(zip(rings, rings[1:])):
        for k in range(round(math.pi / turn)):
            quad = [spot(r0, k), spot(r1, k), spot(r1, k + 1), spot(r0, k + 1)]
            piece = EDGE
            for a, c in zip(quad, quad[1:] + quad[:1]):
                piece = cut(piece, a, c)
                if len(piece) < 3:
                    break
            else:
                for tri in b.triangulate([(x, -z) for x, z in piece]):
                    (ax, ay, az), (cx, cy, cz), (ex, ey, ez) = points = [(x, paving_at(x, z), z) for x, z in (piece[i] for i in tri)]
                    out = ((cy - ay) * (ez - az) - (cz - az) * (ey - ay), (cz - az) * (ex - ax) - (cx - ax) * (ez - az), (cx - ax) * (ey - ay) - (cy - ay) * (ex - ax))
                    smooth = out[1] > 0.8 * math.hypot(*out)
                    faces.append((PAVER if n % 2 else BAND, points, smooth))
                    for x, _, z in points if smooth else ():
                        lean[at(x, z)] = [a + b for a, b in zip(lean.get(at(x, z), (0, 0, 0)), out)]
    # Shaded like the pieces around each corner, so that low winter sun shows no lines between them.
    for material, points, smooth in faces:
        ups = [lean[at(x, z)] for x, _, z in points] if smooth else ()
        b.mesh.face(material, points, [(x, z) for x, _, z in points], 0, 0.15, 0.5, [[v / math.hypot(*up) for v in up] for up in ups] or None, True)
    for i, foot in OPEN.items():  # The curb on the open sides, down into the sunken ground beside it.
        (ax, az), (cx, cz) = EDGE[i], EDGE[i + 1]
        n = max(1, round(math.dist(EDGE[i], EDGE[i + 1])))
        line = [(ax + (cx - ax) * k / n, az + (cz - az) * k / n) for k in range(n + 1)]
        for k, ((px, pz), (qx, qz)) in enumerate(zip(line, line[1:])):
            t0, t1 = paving_at(px, pz) - 0.005, paving_at(qx, qz) - 0.005
            f0, f1 = min(t0 - 0.8, foot), min(t1 - 0.8, foot)
            b.mesh.face(PALE, [(px, f0, pz), (qx, f1, qz), (qx, t1, qz), (px, t0, pz)], [(k, f0), (k + 1, f1), (k + 1, t1), (k, t0)], 0.3, 0.2, 0.5, None, False)
