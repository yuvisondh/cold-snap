"""Earth Sciences: a square precast tower with rows of deep windows, black slots and a stack of glass boxes."""
CONCRETE, DARK, BLACK = "precast#b9a792", "glass#2a3338", "metal#23211f"
BLUE, GRAVEL, STEEL = "glass#3f6e8c", "gravel#8b8983", "metal#8d9091"
FLOOR, BAND = 4.05, 2.1


def windows(bay):
    """One 9.6 m bay on one floor: a plain band below, then two groups of three deep windows."""
    band, row = bay.rows(BAND, None)
    band.fill(dirt=(0.15, 0.45))
    left, middle, right = row.cols(None, 0.9, None)
    middle.fill()
    for group in (left, right):
        for part in group.bays(group.w / 3):
            part.hole(part.w - 0.4, part.h - 0.15, sill=0.0).recess(0.5, slope=0.4, bevel=0.02) \
                .window(DARK, BLACK, bar=0.045, inset=0.03)


def boxes(cell):
    """The middle of a side: one projecting box per floor, precast tray below and blue glass above."""
    band, row = cell.rows(1.5, None)
    front = band.raised(1.2, bevel=0.03)
    front.fill(dirt=(0.2, 0.5))
    bay, gap = row.rows(1.9, None)
    gap.recess(0.3, BLACK).fill(BLACK)
    glass = bay.raised(1.0, BLUE)
    glass.window(BLUE, BLACK, cols=3, bar=0.05)


def tower_side(wall, stack):
    floors, top = wall.storeys(4.8, FLOOR, count=10)
    top.fill()
    for floor in floors:
        width = (wall.width - 2 * 1.6 - 4 * 0.6 - (4.0 if stack else 0)) / 4
        parts = floor.cols(1.6, 0.6, width, 0.6, width, *([4.0] if stack else []), width, 0.6, width, 0.6, 1.6)
        parts[0].fill()
        parts[-1].fill()
        middle = parts.pop(5) if stack else None
        for slot in (parts[1], parts[3], parts[6], parts[8]):
            slot.recess(0.5, BLACK).fill(BLACK)
        for bay in (parts[2], parts[4], parts[5], parts[7]):
            if floor.level == 0:
                bay.recess(1.4).curtain(DARK, BLACK, cols=1.6, rows=(2.4,))
            else:
                windows(bay)
        if middle:
            (boxes if floor.level else lambda c: c.recess(1.4).doors(BLACK, DARK, leaves=4))(middle)


def build(b):
    b.material = CONCRETE
    tower, plant, podium, link, *rest = b.city_blocks(parapet=0.9)
    for wall in tower.walls:
        if wall.width > 20:
            tower_side(wall, stack=wall.facing != "S")
    for block in (podium, link, *rest):
        for wall in block.walls:
            floors, top = wall.storeys(4.8, 4.2)
            top.fill()
            for floor in floors:
                for bay in floor.bays(9.6):
                    if bay.w > 7:
                        windows(bay)
    for block in b.blocks:
        block.roof(GRAVEL, coping=STEEL)
    tower.clutter(seed=1, count=8)
    plant.clutter(seed=2, count=6)
