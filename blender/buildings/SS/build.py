"""Social Sciences: a 14-storey tower of precast window frames, 15 to a row, with a wall of solar panels at its south-east end."""
import math

FRAME, PANEL, SOLAR, LINE, DARK, RUST = "precast#c0aa9f", "concrete#d8cfc2", "metal#1a202c", "metal#aab0b6", "metal#2c2a29", "metal#7b3b22"
ROUGH, GLASS, BAR, ROOF, SILVER = "concrete#b4a893", "glass#2f3b40", "metal#3a322d", "gravel#a89684", "metal#c3c7ca"

# The tower's own axes: s runs along the south-east end, t along the sides towards the north-west.
CORNER, ACROSS, ALONG = (162.0, -101.6), (0.8713, -0.4908), (-0.4886, -0.8725)
WIDE, LONG, PIER, SET = 24.0, 56.2, 3.1, 0.45
TOP, EDGE = 61.1, 61.7
BAYS, ROWS, STOREY, FIRST = 15, 14, 4.25, 0.25


def spot(s, t):
    return CORNER[0] + ACROSS[0] * s + ALONG[0] * t, CORNER[1] + ACROSS[1] * s + ALONG[1] * t


def frames(b, wall, aside):
    """The grid of one long side. Every window pair sits in a precast frame of its own, with a dark joint around it.
    `aside`: how far the first bay at the ground gives way to the door in it. The second bay is that much narrower."""
    wall.material = FRAME
    base, *rows, band = wall.cell.rows(FIRST - wall.bottom, *[STOREY] * (ROWS - 1), STOREY * 1.24, None)
    base.fill()
    band.fill(step=8)
    bay = wall.width / BAYS
    for k, row in enumerate(rows):
        h = row.h - 0.75
        if b.level:
            row.openings(bay / 2, 1.0, h, 0.4, GLASS, BAR, recess=0.5, per_bay=1)
            continue
        if k == 0 and aside:
            end, *cells = row.cols(aside, bay, bay - aside, *["1x"] * (BAYS - 2))
            end.fill()
        else:
            cells = row.bays(bay)
        for cell in cells:
            frame = cell.hole(cell.w - 0.07, cell.h - 0.07, material=DARK)
            if not frame.w:
                continue
            inner = frame.hole(min(2.66, cell.w - 0.67), h, 0.36).recess(0.5, slope=0.3, splay=0.13)
            left, post, right = inner.cols(None, 0.42, None)
            post.fill()
            for side in (left, right):
                side.window(GLASS, BAR, rows=(2, 1), bar=0.06, inset=0)
    if b.level == 0:
        # The frames are thicker at their feet: a lip under every row catches the light.
        for row in rows[1:]:
            seen = [(a, c) for a, c, v0, v1 in b.visible(wall.cell) if v0 < row.v0 - 0.2 and v1 > row.v0 + 0.2]
            for a, c in seen:
                wall.run(a, c, [(row.v0 + 0.05, 0), (row.v0 + 0.05, 0.07), (row.v0 + 0.3, 0)], FRAME, edge=(0.0, 0.7))


def solar(b, wall, glassy):
    """Strips of panels between pale upright channels. Widths counted from the left: three panels, six pairs, one."""
    strips = [(0.05, 3), (3.85, 2), (6.6, 2), (9.35, 2), (12.1, 2), (14.95, 2), (17.9, 2), (20.85, 1)]
    if not glassy:
        strips = [(wall.width - u - n * 1.1, n) for u, n in reversed(strips)]
    base, field, band = wall.cell.rows(10.3 - wall.bottom, 49.85, None)
    base.panels(PANEL, 1.05, 2.3, gap=0.02)
    band.panels(PANEL, 3.3, band.h, gap=0.02)
    field.fill(PANEL)
    v0, v1 = field.v0, field.v1
    whole = [(a, c) for a, c, low, high in b.visible(wall.cell) if low < v0 and high > v1]
    for k, (u, n) in enumerate(strips):
        u1 = u + n * 1.1
        if not any(a - 0.01 <= u and u1 <= c + 0.01 for a, c in whole):
            continue
        wall.run(u, u1, [(v0, 0), (v0, 0.16), (v1, 0.16), (v1, 0)], SOLAR, caps=b.level == 0)
        if b.level == 0:
            for i in range(n + 1):
                x = u + i * 1.1
                x = min(max(x, u + 0.025), u1 - 0.025)
                wall.sheet(x - 0.02, x + 0.02, v0, v1, 0.205, LINE, body=False)
            for j in range(23):
                v = v0 + (v1 - v0 - 0.04) * j / 22
                wall.sheet(u, u1, v, v + 0.04, 0.183, LINE, body=False)
                if j < 22:
                    wall.sheet(u, u1, v + 1.12, v + 1.14, 0.183, LINE, body=False)
        if k + 1 < len(strips) and b.level < 2:
            # Two thin upstands make the channel beside each strip.
            for x in (u1 + 0.05, strips[k + 1][0] - 0.17):
                wall.post(v0, v1, [(x, 0), (x, 0.22), (x + 0.12, 0.22), (x + 0.12, 0)], PANEL, top=b.level == 0, bottom=b.level == 0)


def rust(b, wall):
    """Upright rust-brown steel fins in front of the base, with waves cut into their edges."""
    if b.level == 2:
        return
    n = 46 if b.level == 0 else 23
    step = (wall.width - 4.0) / n
    for i in range(n + 1):
        u = 1.9 + i * step
        wave = math.sin(i * 0.55 * 46 / n) * 0.9 + math.sin(i * 0.21 * 46 / n + 1) * 0.7
        low, high, bend = 1.3, 7.9 + wave * 0.5, 5.6 + wave
        w = 0.24
        if b.level:
            wall.post(low, high, [(u, 0.32), (u, 0.5), (u + w, 0.5), (u + w, 0.32)], RUST)
            continue
        left = [(u, low), (u, bend - 0.6), (u + 0.09, bend), (u - 0.03, bend + 0.7), (u, high - 0.4), (u + 0.05, high)]
        right = [(x + w, v) for x, v in left[:-1]] + [(u + w - 0.05, high)]
        for d, sign in ((0.42, 1), (0.40, -1)):
            for (a, c), (e, g) in zip(zip(left, left[1:]), zip(right, right[1:])):
                p = [(*a, d), (*e, d), (*g, d), (*c, d)]
                wall.plate(p if sign > 0 else p[::-1], RUST, dirt=0.3, rnd=b.chance(i))
        for v in (2.6, 6.6):
            wall.box(u + 0.09, u + 0.14, v, v + 0.14, 0.0, 0.4, RUST)


def pier(wall):
    wall.cell.panels(PANEL, 1.0, 2.3, gap=0.02)


def build(b):
    b.material = FRAME
    podium = [b.block(outline, top, parapet=0.4, material=ROUGH) for outline, top in (
        ([(133.68, -153.15), (119.6, -145.3), (122.5, -137.2), (123.2, -137.6), (133.4, -134.8), (153.4, -98.9), (161.5, -103.4), (135.1, -150.6)], 8.6),
        ([(154.2, -164.6), (133.68, -153.15), (135.1, -150.6), (155.6, -162.1)], 8.6),
        ([(120.4, -145.3), (114.3, -142.0), (119.3, -133.3), (123.4, -135.6)], 11.2))]
    ring = [(SET, 0), (WIDE - SET, 0), (WIDE - SET, PIER), (WIDE, PIER), (WIDE, LONG - PIER), (WIDE - SET, LONG - PIER), (WIDE - SET, LONG),
            (SET, LONG), (SET, LONG - PIER), (0, LONG - PIER), (0, PIER), (SET, PIER)]
    tower = b.block([spot(s, t) for s, t in ring], TOP, parapet=EDGE - TOP)
    plant = b.block([(149.2, -159.0), (140.2, -153.9), (147.1, -141.6), (156.2, -146.8)], 66.5, foot=TOP, parapet=0.2)

    for wall in tower.walls:
        if wall.width > 40:
            frames(b, wall, 0.7 if wall.facing == "NE" else 0)
        elif wall.width > 20:
            solar(b, wall, wall.facing in ("SE", "S"))
            if wall.facing in ("SE", "S"):
                rust(b, wall)
        elif wall.width > 1:
            pier(wall)
        else:
            wall.cell.fill(FRAME)
        if 1 < wall.width < 40 and wall.width < 20 and b.level < 2:
            # The black slot where the pier meets the frames.
            at_left = (wall.facing == "NE") == (wall.points[0][0] < 170)
            u = 0.0 if at_left else wall.width - 0.35
            for a, c, v0, v1 in b.visible(wall.cell):
                if a <= u + 0.1 <= c:
                    wall.sheet(u, u + 0.35, v0, v1, 0.025, DARK, body=False)
    tower.roof(ROOF, coping=PANEL)

    # Plant and lift room with its row of short fat vents, silver ducts and a cleaning rig.
    for wall in plant.walls:
        wall.cell.panels(FRAME, 3.0, 5.4, gap=0.03)
    plant.roof(ROOF, coping=FRAME)
    for i in range(6):
        x, z = 143.4 + i * 1.02, -152.0 + i * 1.75
        b.stack(x, z, 1.1, 0.42, "metal#d5d2cb", cone=False)
    g = b.ground
    for k in range(2):
        x, z = 158.0 + k * 1.6, -137.5 + k * 2.8
        b.tube([(x, g + TOP, z), (x, g + TOP + 2.2, z), (x - 2.6, g + TOP + 2.2, z - 4.6), (x - 2.6, g + TOP, z - 4.6)], 0.45, SILVER, 10)
    b.unit(164, -119, 3.0, 4.5, 2.2, 60)
    b.unit(154.5, -127, 2.4, 3.4, 1.8, 60)
    for s, t, h in ((1.4, 1.2, 1.4), (4.4, 1.4, 1.2), (10, 1.4, 1.1), (22.6, 1.2, 1.5)):
        b.stack(*spot(s, t), h + 0.6, 0.12, SILVER, cone=False)

    # Podium: one line of dark glass set back under a deep rough concrete band. The doors are on the bent part of the south side.
    for block in podium:
        for wall in block.walls:
            if wall.width < 5 or b.share(wall.cell) < 0.3:
                wall.cell.fill()
                continue
            low = max(wall.ground(wall.width * t, 0.5) for t in (0, 0.5, 1)) + 0.1
            entrance = wall.facing == "S"
            base, glass, band = wall.cell.rows(low - wall.bottom, None, 2.7)
            base.fill(step=3)
            band.fill(step=3)
            left, field, right = glass.cols(0.7, None, 0.7)
            left.fill()
            right.fill()
            pane = field.recess(1.1 if entrance else 0.6)
            if not entrance:
                pane.window(GLASS, BAR, cols=max(2, round(pane.w / 2.4)), rows=(2, 1), bar=0.07, inset=0)
                continue
            lower, upper = pane.rows(2.7, None)
            upper.window(GLASS, BAR, cols=6, bar=0.07, inset=0)
            a, *doors, c = lower.cols(None, 1.9, 1.9, 1.9, None)
            for side in (a, c):
                side.window(GLASS, BAR, bar=0.07, inset=0)
            for pair in doors:
                pair.doors(BAR, GLASS)
            v = band.v0
            wall.box(2.2, 7.3, v + 0.75, v + 1.35, 0.0, 0.1, "metal#1f262c")
            wall.sign("SOCIAL SCIENCES", 2.45, v + 0.92, 0.28, "metal#e6e4de", d=0.105)
            wall.box(8.45, 8.55, v + 0.75, v + 1.7, 0.0, 0.05, DARK)
            wall.box(8.25, 8.75, v + 0.7, v + 0.78, 0.0, 0.4, DARK)
            wall.light(8.5, v + 0.695, 0.2, 0.3, 0.12)
        block.roof(ROOF, coping=DARK)
        if block is podium[0]:
            block.clutter(seed=4, count=5)
    b.rest()


VIEWS = {
    "sw": ((92, 1.7, -78), (148, 30, -126)),
    "se": ((206, 1.7, -40), (165, 28, -115)),
    "ne": ((235, 1.7, -165), (165, 28, -130)),
    "nw": ((110, 1.7, -215), (150, 30, -145)),
    "close": ((196, 1.7, -100), (180, 6, -114)),
    "door": ((119, 1.7, -112), (131, 6, -137)),
    "air": ((90, 105, -60), (150, 25, -130)),
    "far": ((60, 1.7, 40), (150, 30, -130)),
}
