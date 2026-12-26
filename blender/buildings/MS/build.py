"""Mathematical Sciences: a slab of deep precast window frames between blank end walls split by one dark slot, with a low white-roofed wing."""
import math

FRAME, PANEL, ROOF, LINE = "precast#d0b9a8", "precast#d8c3b3", "gravel#a3988a", "gravel#ddd8cf"
GLASS, BAR, DARK, WHITE, SHEET = "glass#444c4e", "metal#554c46", "metal#3b3733", "metal#d9d9d5", "metal#c9ced0"

TOP, CORE, WING, LINK = 30.8, 35.8, 4.7, 4.3
BAY, ROW, TALL = 3.29, 3.72, 5.2  # The top six rows are alike, the two below are taller.


def grid(b, wall, tall):
    """Deep square frames, each with a pair of upright dark panes in a flat back panel."""
    a, c, *_ = max(b.visible(wall.cell), key=lambda r: (r[1] - r[0]) * (r[3] - r[2]))
    left, field, right = wall.cell.cols(a + 0.02, None, wall.width - c + 0.02)
    left.fill()
    right.fill()
    base = TOP - 0.55 - 6 * ROW - tall * TALL
    parts = field.rows(base - wall.bottom, *[TALL] * tall, *[ROW] * 6, None)
    parts[0].fill()
    parts[-1].fill(step=8)
    n = round(field.w / BAY)
    for row in parts[1:-1]:
        h = min(row.h * 0.64, 3.2)
        if b.level:
            row.openings(field.w / n, 1.85, h, (row.h - h) / 2, GLASS, BAR, recess=0.45)
            continue
        for cell in row.bays(field.w / n):
            back = cell.hole(cell.w - 0.4, cell.h - 0.4, 0.2).recess(0.38, slope=0.1)
            back.hole(1.85, h, (back.h - h) / 2).recess(0.12).window(GLASS, BAR, cols=2, bar=0.07, inset=0)


def smooth(wall, wide=2.2, high=8.3):
    wall.cell.panels(PANEL, wide, high, gap=0.02)


def slot(b, wall):
    """The full-height dark slot with a bar at every floor."""
    wall.cell.fill(DARK)
    a, c, v0, v1 = max(b.visible(wall.cell), key=lambda r: (r[1] - r[0]) * (r[3] - r[2]))
    wall.sheet(a, c, v0, v1, 0.025, GLASS, body=False)
    if b.level == 0:
        v = TOP - 1.2
        while v > v0 + 1:
            wall.box(a, c, v, v + 0.5, 0.0, 0.12, DARK)
            v -= ROW


def strip_windows(b, wall, bay, door=None):
    """A band of windows straight under the white roof edge."""
    low = max(max(wall.ground(wall.width * t, 0.4) for t in (0.05, 0.5, 0.95)) + 1.0, wall.bottom + 0.3)
    base, glass, head = wall.cell.rows(low - wall.bottom, None, 0.45)
    base.fill(step=6)
    head.fill(WHITE, step=8)
    left, field, right = glass.cols(0.5, None, 0.5)
    left.fill()
    right.fill()
    field.openings(field.w / max(1, round(field.w / bay)), bay - 0.35, field.h - 0.1, 0.02, GLASS, BAR, recess=0.18, cols=2, bar=0.07)
    if door and b.level < 2:
        (x, z), (x1, z1) = wall.points[0], wall.points[-1]
        u = ((door[0] - x) * (x1 - x) + (door[1] - z) * (z1 - z)) / wall.width
        v = wall.ground(u, 0.5) + 0.04
        wall.sheet(u - 1.5, u + 1.5, v, v + 2.7, 0.03, GLASS, body=False)
        for s in (-1.6, 1.5):
            wall.box(u + s, u + s + 0.1, v, v + 2.8, 0.0, 0.12, BAR)
        wall.box(u - 1.9, u + 1.9, v + 2.8, v + 3.0, 0.0, 1.4, WHITE)
        for x in (u - 0.8, u + 0.8):
            wall.light(x, v + 2.795, 0.12, 0.5, 0.7)


def build(b):
    b.material = FRAME
    main = b.block([(56.0, -209.2), (125.1, -209.2), (125.1, -235.05), (85.9, -235.05), (85.9, -224.2), (65.9, -224.2), (65.9, -235.05), (56.0, -235.05)], TOP, parapet=0.5)
    core = b.block([(86.1, -223.9), (86.1, -234.4), (65.7, -234.4), (65.7, -223.9)], CORE, parapet=0.2, material=PANEL)
    ends = []
    for x, out, away in ((125.1, 1, 128.1), (56.0, -1, 53.2)):
        for z0, z1, d, top in ((-213.1, -221.9, 0.0, 0.7), (-222.8, -231.5, 0.4, 1.2)):
            ring = [(x, z0), (away + out * d, z0), (away + out * d, z1), (x, z1)]
            ends.append(b.block(ring if out > 0 else ring[::-1], TOP + top, parapet=0, material=PANEL))
        ring = [(x, -221.9), (away - out * 0.8, -221.9), (away - out * 0.8, -222.8), (x, -222.8)]
        ends.append(b.block(ring if out > 0 else ring[::-1], TOP - 0.2, parapet=0, material=DARK))
    wing = b.block([(134.4, -209.3), (134.5, -231.7), (132.9, -240.2), (85.5, -240.2), (85.5, -235.1), (125.2, -235.1), (125.2, -231.5), (128.5, -231.5), (128.5, -213.1), (125.1, -213.1), (125.1, -209.3)], WING, parapet=0.25)
    porch = b.block([(92.4, -240.2), (94.8, -246.7), (88.2, -248.3), (86.6, -240.2)], WING - 0.3, parapet=0.2)
    north = b.block([(85.5, -234.4), (85.5, -241.1), (66.3, -241.1), (66.3, -234.4)], 5.7, parapet=0.3, material=PANEL)
    link = b.block([(66.3, -235.1), (66.3, -240.2), (24.7, -240.2), (24.7, -235.1)], LINK, foot=0.75, parapet=0.2)
    knob = b.block([(24.7, -235.1), (24.7, -239.9), (21.5, -239.9), (21.4, -235.1)], 5.9, parapet=0.2, material=PANEL)

    for wall in main.walls:
        if wall.width > 60:
            grid(b, wall, 2)
        elif wall.width > 9 and wall.facing == "N" and b.share(wall.cell) > 0.4:
            grid(b, wall, 1 if wall.width < 20 else 0)
        else:
            wall.cell.fill(PANEL, step=8)
    for block in ends:
        for wall in block.walls:
            if block.material == DARK:
                slot(b, wall) if wall.facing in ("E", "W") and b.share(wall.cell) > 0.5 else wall.cell.fill(DARK)
            elif wall.width > 8 and b.share(wall.cell) > 0.5:
                smooth(wall)
            else:
                wall.cell.fill(PANEL, step=8)
        block.roof(ROOF, coping=PANEL)
    for wall in core.walls:
        smooth(wall, 3.4, 5.2) if wall.facing == "N" else wall.cell.fill(PANEL)

    # Roofs: pale joints across, one dark joint along, a green unit and two vents on the plant room.
    main.roof(ROOF, coping=FRAME)
    core.roof(ROOF, coping=PANEL)
    if b.level < 2:
        for x in (60.5, 69.5, 78.5, 87.5, 96.8, 106.2, 115.6):
            z1 = -223.6 if 65.0 < x < 86.5 else -234.4
            b.flat([(x, -209.9), (x + 0.3, -209.9), (x + 0.3, z1), (x, z1)], TOP + 0.03, LINE)
        b.flat([(86.4, -222.5), (124.4, -222.5), (124.4, -222.8), (86.4, -222.8)], TOP + 0.035, "gravel#5f5850")
    b.unit(84.4, -225.4, 1.3, 1.7, 1.3, 90)
    g = b.ground
    b.tube([(81.6, g + CORE, -225.0), (81.6, g + CORE + 1.0, -225.0)], 0.45, "metal#2f8f78", 8)
    b.stack(76.0, -230.0, 1.1, 0.6, "metal#cfd4d6")
    b.stack(73.6, -231.0, 0.9, 0.45, "metal#cfd4d6")
    for x, z in ((62, -214), (74, -218), (91, -230), (101, -215), (111, -229), (120, -214)):
        b.stack(x, z, 0.8, 0.16, BAR, cone=False)

    # Low wing with a white metal roof; its corner to the north-east is blank.
    for wall in wing.walls:
        if wall.facing == "E" and wall.width > 20:
            strip_windows(b, wall, 1.75, (134.4, -216.3))
        elif wall.facing == "N" and wall.width > 30:
            a, c, *_ = max(b.visible(wall.cell), key=lambda r: (r[1] - r[0]) * (r[3] - r[2]))
            low = max(wall.ground(wall.width * t, 0.4) for t in (0.05, 0.5, 0.95)) + 1.0
            first, field, rest = wall.cell.cols(max(a, 0) + 0.8, None, wall.width - c + 0.8)
            first.fill()
            rest.fill()
            base, glass, head = field.rows(low - wall.bottom, None, 0.45)
            base.fill(step=6)
            head.fill(WHITE, step=8)
            glass.openings(glass.w / round(glass.w / 4), 3.4, glass.h - 0.15, 0.05, GLASS, BAR, recess=0.2, cols=3, bar=0.07)
        elif 8 < wall.width < 9:
            smooth(wall, 2.1, 4.0)
        else:
            wall.cell.fill(step=8)
    wing.roof(SHEET, coping=WHITE)
    if b.level == 0:
        for i in range(1, 12):
            x = 86.5 + i * 3.7
            b.flat([(x, -235.5), (x + 0.08, -235.5), (x + 0.08, -239.8), (x, -239.8)], WING + 0.03, "metal#8f9598")
        for i in range(1, 6):
            z = -210.0 - i * 3.6
            b.flat([(128.8, z), (134.0, z), (134.0, z - 0.08), (128.8, z - 0.08)], WING + 0.03, "metal#8f9598")

    # Glazed porch at the north door.
    for wall in porch.walls:
        if wall.width > 5 and b.share(wall.cell) > 0.5:
            low = wall.ground(wall.width / 2, 0.4) + 0.05
            base, glass, head = wall.cell.rows(low - wall.bottom, None, 0.5)
            base.fill()
            head.fill(WHITE)
            left, field, right = glass.cols(0.35, None, 0.35)
            left.fill()
            right.fill()
            field.recess(0.15).window(GLASS, BAR, cols=3, rows=(3, 1), bar=0.08, inset=0)
        else:
            wall.cell.fill()
    porch.roof(SHEET, coping=WHITE)
    for wall in north.walls:
        if wall.facing == "N":
            smooth(wall, 2.4, 3.1)
            v = max(wall.ground(4.0, 0.4), wall.ground(7.5, 0.4)) + 0.05
            wall.box(3.6, 7.6, v, v + 3.0, 0.0, 0.03, DARK)
            wall.box(12.0, 13.1, v, v + 2.2, 0.0, 0.03, DARK)
            wall.box(3.2, 8.0, v + 3.1, v + 3.3, 0.0, 1.2, WHITE)
        else:
            wall.cell.fill(PANEL)
    north.roof(ROOF, coping=PANEL)

    # Walkway to Earth Sciences: raised where the ground falls away, a line of windows on both sides.
    for wall in link.walls:
        if wall.width < 10:
            wall.cell.fill()
            continue
        base, glass, head = wall.cell.rows(1.35, 1.45, None)
        base.fill(step=6)
        head.fill(WHITE, step=8)
        left, field, right = glass.cols(0.6, None, 0.6)
        left.fill()
        right.fill()
        field.openings(field.w / round(field.w / 3), 2.65, field.h, 0, GLASS, BAR, recess=0.12, cols=2, bar=0.07)
    link.soffit(FRAME)
    link.roof(SHEET, coping=WHITE)
    for x in (29.0, 36.5, 44.0, 51.5, 59.0):
        b.slab([(x + 0.25, -235.6), (x + 0.25, -239.7), (x - 0.25, -239.7), (x - 0.25, -235.6)], -5.0, 0.78, FRAME)
    for wall in knob.walls:
        wall.cell.fill(PANEL)
    knob.roof(ROOF, coping=PANEL)
    b.rest()


VIEWS = {
    "aerial": ((235, 58, -245), (100, 14, -224)),
    "sw": ((20, 1.7, -150), (85, 16, -212)),
    "south": ((75, 1.7, -178), (82, 16, -210)),
    "east": ((172, 1.7, -240), (128, 14, -222)),
    "ne": ((150, 1.7, -275), (110, 12, -236)),
    "nw": ((40, 1.7, -285), (75, 14, -236)),
    "link": ((40, 1.7, -218), (45, 2, -236)),
}
