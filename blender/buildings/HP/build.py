"""Heating Plant: a high turbine hall and lower halls in green and red metal panels, a band of silver louvres,
very large red doors at the east end, and a two-storey office part with a black entrance box."""
GREEN, RED, DOOR, PALE, SILVER = "plastic#2c5b48", "plastic#a01730", "plastic#8a3038", "plastic#c9ccbf", "metal#c0c4c4"
SLATE, BLACK, GLASS, ROOF, STEEL = "plastic#8b949c", "plastic#1d1f20", "glass#4f6f70", "roof#b7b5ae", "metal#b9bcbd"
SILL = "concrete#b5ada0"

LOUVRES, OVER = 4.6, 7.4  # Bottom and top of the louvre band.


def panels(cell, material, w=1.25, h=0.62):
    """Smooth coated panels with dark joints."""
    if cell.wall.b.level == 2:
        cell.fill(material)
    elif cell.wall.b.level == 1:
        cell.panels(material, 5.0, 2.5)
    elif cell.w > 0.03 and cell.h > 0.03:
        gap = [BLACK]  # The kit asks for the sheet behind the joints first.
        cell.panels(lambda i, j: gap.pop() if gap else material, w, h, gap=0.022, depth=0.025)


def band(cell, bay=1.35):
    """Silver blades between slim posts, with the dark behind them."""
    inner = cell.recess(0.12, SILVER)
    if inner.wall.b.level:
        return inner.fill("metal#6d7274")
    wall, d = inner.wall, inner.d
    inner.fill(BLACK)
    count = max(1, round(inner.w / bay))
    blades = round(inner.h / 0.2)
    for i in range(blades):
        v = inner.v0 + inner.h * i / blades
        wall.run(inner.u0, inner.u1, [(v + 0.02, d + 0.1), (v + 0.05, d + 0.1), (v + 0.13, d + 0.015)], SILVER, dirt=0.25)
        wall.run(inner.u0, inner.u1, [(v + 0.12, d + 0.013), (v + 0.02, d + 0.1)], SILVER, dirt=0.6)
    for i in range(count + 1):
        u = min(max(inner.u0 + inner.w * i / count, inner.u0 + 0.04), inner.u1 - 0.04)
        wall.box(u - 0.035, u + 0.035, inner.v0, inner.v1, d, d + 0.14, SILVER)


def door(cell, foot, high, leaves, around=RED, above=None):
    """A steel door at the ground in a cell of panels; `foot` is the ground there. With `above`, only a
    strip over the door has the colour `around`."""
    low, leaf, over = cell.rows(foot - cell.v0, high, None)
    if above:
        over, rest = over.rows(0.4, None)
        panels(rest, above)
    low.fill(SILL)
    leaf.steel_doors(DOOR, leaves)
    panels(over, around, 2.0)


def east_end(b, wall):
    """The photographed end, left to right: green, small door, green, the large doors among red panels, green."""
    foot = wall.ground(9, 0.3) + 0.05
    low, louvres, over = wall.cell.rows(LOUVRES - wall.bottom, OVER - LOUVRES, None)
    parts = low.cols(1.2, 0.35, 1.5, 0.35, 0.8, 0.4, 4.5, 1.2, 1.1, 0.7, None)
    for part, look in zip(parts, (GREEN, RED, None, RED, GREEN, RED, None, RED, None, RED, GREEN)):
        if look in (GREEN, RED) and part.w > 0.6:
            panels(part, look, 1.25 if look == GREEN else 1.2)
        elif look:
            jamb, over_it = part.rows(foot - part.v0 + 2.55, None)
            panels(jamb, look)
            panels(over_it, GREEN if part.u0 < 4 else RED)
    door(parts[2], foot, 2.15, 2, above=GREEN)
    door(parts[6], foot, 4.4, 2)
    door(parts[8], foot, 2.15, 1)
    vents, red, green = louvres.cols(9.6, 2.45, None)
    band(vents)
    panels(red, RED, 1.2)
    panels(green, GREEN)
    panels(over, PALE)
    if b.level == 0:  # The big hinges.
        for u in (parts[6].u0 + 0.02, parts[6].u1 - 0.12):
            for v in (0.4, 1.7, 3.0, 4.0):
                wall.box(u, u + 0.1, foot + v, foot + v + 0.22, -0.09, 0.03, DOOR)
    for u, v in ((2.3, 3.1), (10.9, 3.4)):
        wall.box(u - 0.22, u + 0.22, v, v + 0.12, 0, 0.3, BLACK, bevel=0.04)
        wall.light(u, v - 0.005, 0.18, 0.3, 0.14)


def offices(b, wall):
    """Two storeys of green-tinted windows between slate piers and narrow red panels, under a green band."""
    foot = wall.ground(wall.width / 2) + 0.05
    base, lower, middle, upper, top = wall.cell.rows(foot + 0.75 - wall.bottom, 2.2, 1.9, 2.2, None)
    for part in (base, middle, top):
        panels(part, GREEN)
    count = round(wall.width / 3.0)
    for row in (lower, upper):
        for i, bay in enumerate(row.bays(wall.width / count)):
            pier, pane = bay.cols(0.62, None)
            panels(pier, RED if i % 2 else SLATE, 0.62, 2.2)
            pane.recess(0.12, SILVER).window(GLASS, SILVER, cols=2, rows=[0.3, 0.7], bar=0.06)
    wall.downpipe(wall.width - 0.3, wall.bottom, wall.top, GREEN)


def entrance(b, block):
    """The black box: plain sides, and glass doors under a thin canopy towards the car park."""
    for wall in block.walls:
        if wall.facing != "E":
            panels(wall.cell, BLACK, 0.4, 5.0)
            continue
        foot = -0.02
        low, glazed, over = wall.cell.rows(foot - wall.bottom, 3.1, None)
        low.fill(BLACK)
        panels(over, BLACK, 0.4, 5.0)
        left, pane, right = glazed.cols(0.35, wall.width - 0.7, None)
        left.fill(BLACK)
        right.fill(BLACK)
        pane.recess(0.35, BLACK).curtain(GLASS, SILVER, cols=1.2, rows=(2.3,), cap=0.05, out=0.06)
        wall.canopy(-0.9, 3.6, 2.95, 2.3, 0.14, BLACK, soffit=SILVER, lights=1.8)
        for u in (0.0, 2.9):
            wall.tube([(u, 3.05, 2.1), (u, 4.3, 0.02)], 0.02, SILVER, 5)
        for i in range(5):
            u = 1.4 + i * 1.5
            wall.box(u - 0.12, u + 0.12, 3.9, 3.98, 0, 0.3, BLACK)
            wall.light(u, 3.895, 0.17, 0.16, 0.12)
    block.roof(ROOF, coping=BLACK, inside=BLACK)


def plain(b, wall, louvred, doors=()):
    """Sides no photo shows: green panels, some with a stretch of louvres, and steel doors (u, width, height, leaves)."""
    foot = wall.ground(wall.width / 2) + 0.05
    if wall.width < 3 or wall.top - max(wall.bottom, foot - 0.6) < 3:
        return panels(wall.cell, GREEN)
    low, middle, over = wall.cell.rows(LOUVRES - wall.bottom, OVER - LOUVRES, None)
    u, sizes = 0.0, []
    for a, w, *_ in doors:
        sizes += [a - u, w]
        u = a + w
    for i, part in enumerate(low.cols(*sizes, None)):
        if i % 2:
            _, _, high, leaves = doors[i // 2]
            foot = wall.ground(part.u0 + part.w / 2) + 0.05
            door(part, foot, high, leaves, GREEN)
            wall.wall_light(part.u0 + part.w / 2, foot + high + 0.35, 0.3, 0.14, 0.22, BLACK)
        else:
            panels(part, GREEN, 2.0)
    if louvred:
        a, vents, c = middle.cols((wall.width - louvred) / 2, louvred, None)
        band(vents)
        panels(a, GREEN, 2.0)
        panels(c, GREEN, 2.0)
    else:
        panels(middle, GREEN, 2.0)
    panels(over, GREEN if wall.top < 10 else PALE, 2.0)


def build(b):
    b.ground, b.material = -0.89, GREEN
    hall = b.block([(-698.2, 294.2), (-698.1, 307.0), (-646.55, 307.0), (-646.5, 294.4)], 13.15, parapet=0.4)
    strip = b.block([(-698.1, 306.9), (-698.0, 312.0), (-646.55, 312.4), (-646.55, 306.9)], 9.1, parapet=0.4)
    main = b.block([(-698.0, 311.4), (-698.1, 335.7), (-679.8, 335.6), (-679.1, 335.6), (-659.0, 335.4), (-658.9, 311.4)], 9.35, parapet=0.4)
    east = b.block([(-659.1, 311.4), (-659.1, 335.0), (-662.2, 335.0), (-662.2, 342.2), (-652.2, 342.2), (-652.1, 311.4)], 9.0, parapet=0.4)
    link = b.block([(-679.8, 335.0), (-679.8, 342.2), (-662.0, 342.2), (-662.0, 335.0)], 8.4, parapet=0.4)
    south = b.block([(-682.9, 341.9), (-683.0, 365.7), (-658.2, 365.7), (-658.2, 366.4), (-651.4, 366.4), (-651.4, 341.9)], 9.4, parapet=0.4)
    box = b.block([(-652.4, 333.6), (-652.4, 342.75), (-648.75, 342.75), (-648.65, 333.6)], 4.45, parapet=0.4)
    end = b.wall([(-646.5, 312.4), (-646.5, 294.4)], None, 9.5)

    for block in (hall, strip, main, east, link, south):
        for wall in block.walls:
            if block in (hall, strip) and wall.facing == "E":
                hidden = wall.cell
                if block is hall:
                    hidden, top = wall.cell.rows(9.5 - wall.bottom, None)
                    panels(top, PALE)
                hidden.used = True  # `end` stands here.
            elif block is east and wall.facing == "E":
                offices(b, wall)
            elif block is south and wall.facing == "E":
                low, pale, top = wall.cell.rows(4.0 - wall.bottom, 3.9, None)
                panels(low, GREEN)
                panels(pale, "metal#b3b8ba")
                panels(top, GREEN)
            else:
                doors = {"N": [(6.0, 1.0, 2.15, 1), (30.0, 3.6, 3.8, 2)], "W": [(3.0, 1.0, 2.15, 1)], "S": [(4.0, 3.2, 3.4, 2), (12.0, 1.0, 2.15, 1)]}.get(wall.facing, [])
                fits = [k for k in doors if k[0] + k[1] < wall.width - 1] if wall.width > 10 else []
                plain(b, wall, min(27.0, 1.35 * int(wall.width / 2.7)) if block is hall or wall.width > 18 else 0, fits)
        block.roof(ROOF, coping=GREEN, inside=GREEN)
    east_end(b, end)
    entrance(b, box)

    # Roof machines are not on any photo. A gas-fired plant needs stacks, air handlers and coolers.
    for x in (-690.0, -681.0, -672.0, -663.0):
        b.stack(x, 300.6, 5.2, 0.62, STEEL, cone=False)
        spot = b.place(x, 300.6)
        spot.column(0, 0, 0, 0.5, 0.95, STEEL, sides=12)
        spot.column(0, 0, 5.2, 5.35, 0.72, STEEL, sides=12)
    b.unit(-690, 323, 3.0, 7.0, 2.4, "S", fans=2)
    b.unit(-682, 323, 3.0, 7.0, 2.4, "S", fans=2)
    b.unit(-668, 330, 2.2, 3.4, 1.7, "S")
    b.unit(-670, 353, 2.4, 4.4, 1.9, "S", fans=2)
    if b.level < 2:  # Insulated pipes from the hall to the lower roof.
        run = b.place(-676, 311, "S", y=9.35)
        for u in (0.0, 0.7, 1.4):
            run.tube([(u, 2.2, -3.95), (u, 0.7, -3.3), (u, 0.7, 8.0), (u, 0.0, 8.0)], 0.16, STEEL, 8)
    for seed, block in enumerate((main, south, strip)):
        block.clutter(seed=seed, count=5)


VIEWS = {
    "photo": ((-638.5, 1.7, 297.5), (-647.2, 3.4, 309.5)),
    "east": ((-618, 1.7, 338), (-650, 3.5, 322)),
    "north": ((-640, 1.7, 270), (-672, 5, 296)),
    "west": ((-722, 1.7, 344), (-690, 4, 326)),
    "air": ((-612, 34, 372), (-670, 2, 326)),
}
