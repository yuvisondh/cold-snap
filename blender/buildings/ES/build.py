"""Earth Sciences: a square precast tower with rows of deep windows, black slots and a stack of glass boxes."""
CONCRETE, DARK, BLACK, BLUE = "precast#b9a792", "glass#2a3338", "metal#23211f", "glass#3f6e8c"
GROUND, FLOOR, SLOT = 4.8, 4.05, 0.6


def bay(floor, groups="ww"):
    """One bay on one floor: a plain band that stands out a little, then groups of three deep windows.
    `groups` has a w for each group and a - for a blank half."""
    band, row = floor.rows(2.0, None)
    band.raised(0.09).fill(dirt=(0.15, 0.45))
    for kind, half in zip(groups, row.cols(*[None] * len(groups))):
        if kind == "w":
            half.openings(half.w, 0.85, 2.05, 0.0, DARK, BLACK, per_bay=min(3, int(half.w / 1.25)), recess=0.45, slope=0.4, bar=0.045, inset=0)
        else:
            half.fill()


def box(floor):
    """A glass box that sticks out between a precast tray and a hood, with a black gap above."""
    tray, glass, hood, gap = floor.rows(0.8, 1.55, 1.2, None)
    tray.raised(1.2, bevel=0.03).fill(dirt=(0.2, 0.5))
    glass.raised(1.0, BLUE).window(BLUE, BLACK, cols=3, bar=0.05, inset=0)
    hood.raised(1.2, bevel=0.03).fill(dirt=(0.2, 0.5))
    gap.recess(0.3, BLACK).fill(BLACK)


def slot(cell):
    """Runs unbroken from the ground to just under the parapet."""
    dark, top = cell.rows(None, 1.1)
    dark.recess(0.5, BLACK).fill(BLACK)
    top.fill()


def column(cell, fill):
    """Everything between two slots: dark glass set back at the ground, then `fill(floor)` on every floor."""
    floors, top = cell.storeys(GROUND, FLOOR, count=10)
    top.fill()
    floors.pop(0).recess(1.4).curtain(DARK, BLACK, cols=1.6, rows=(2.4,))
    for floor in floors:
        fill(floor)


def middle(floor):
    left, centre, right = floor.cols(None, 3.0, None)
    bay(left)
    box(centre)
    bay(right)


def build(b):
    b.ground = 2.1  # The plaza at the north and west; the south side is lower.
    b.material = CONCRETE
    tower = b.city_blocks(parapet=0.9)[0]
    for wall in tower.walls:
        if wall.width > 40:
            pier, s1, one, s2, two, s3, three, s4, end = wall.cell.cols(1.6, SLOT, 8.6, SLOT, None, SLOT, 8.6, SLOT, 1.6)
            column(one, bay)
            column(two, middle)
            column(three, bay)
        elif wall.facing == "S" and wall.width > 12 and wall.points[0][0] < 0:
            pier, s1, one, s2, end = wall.cell.cols(1.6, SLOT, 8.6, SLOT, None)
            s3 = s4 = None
            column(one, lambda floor: bay(floor, "-w"))
        elif wall.facing == "S" and wall.width > 12:
            stack, s1, one, end = wall.cell.cols(3.6, SLOT, 8.0, None)
            pier = s2 = s3 = s4 = None
            column(stack, box)
            column(one, lambda floor: bay(floor, "w-"))
        else:
            continue
        for part in (pier, end):
            if part:
                part.fill()
        for part in (s1, s2, s3, s4):
            if part:
                slot(part)
    north = tower.side("N")[0]
    north.sign("EARTH SCIENCES", north.width / 2 - 1.9, 4.25, 0.3, "metal#e8e8e4", d=0.12)
    b.slopes(b.spec["roof"]["material"])
    b.rest()
