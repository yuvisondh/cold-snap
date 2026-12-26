"""Trailer B: a portable office of three joined units in pale ribbed metal on a skirt, with a small roof over the door."""
SHEET, TRIM, GLASS, ROOF, TIMBER = "metal#cfccc1", "metal#7e8385", "glass#59656a", "roof#c4c3bd", "wood#a08562"

FLOOR = 0.4  # The top of the skirt over the ground at the door.


def sheet(cell):
    if cell.w < 0.3 or cell.h < 0.2 or cell.wall.b.level:
        cell.fill(SHEET)
    else:
        cell.fins(SHEET, 0.22, width=0.05, depth=0.02, back=SHEET)


def window(cell):
    """A small sliding window."""
    cell.raised(0.03, TRIM).window(GLASS, TRIM, cols=2, bar=0.05, inset=0.03)


def build(b):
    b.ground, b.material = 2.1, SHEET
    office = b.block([(64.4, -268.5), (64.3, -253.8), (82.7, -253.8), (82.7, -268.5)], 3.8, parapet=0.0)
    for wall in office.walls:
        skirt, body, edge = wall.cell.rows(FLOOR - 0.05 - wall.bottom, 3.2, None)
        skirt.fill(TRIM)
        edge.raised(0.05, TRIM).fill(TRIM)
        count = 6 if wall.facing in ("N", "S") else 4  # Two windows for each of the three units.
        middles = [wall.width * (i + 0.5) / count for i in range(count)]
        if wall.facing == "E":
            middles = [u for u in middles if abs(u - 7.7) > 2.2]  # The map's door stands here.
        body.fit([(u - 0.6, FLOOR + 1.0, 1.2, 1.0, window) for u in middles], sheet)
        if b.level == 0:
            for i in range(1, round(wall.width / 1.2)):  # Joints and vents in the skirt.
                u = 1.2 * i
                wall.plate([(u - 0.008, wall.bottom, 0.012), (u + 0.008, wall.bottom, 0.012), (u + 0.008, FLOOR - 0.06, 0.012), (u - 0.008, FLOOR - 0.06, 0.012)], TRIM, dirt=0.9)
        if wall.facing in ("N", "S"):  # The units meet every 6 m.
            for u in (wall.width / 3, wall.width * 2 / 3):
                wall.box(u - 0.07, u + 0.07, FLOOR, 3.55, 0, 0.045, TRIM)
        wrap = 0.05 if wall.facing in ("E", "W") else 0.0  # Corner trim; one of the two walls covers the edge.
        for u in (-wrap, wall.width - 0.1):
            wall.box(u, u + 0.1 + wrap, FLOOR, 3.55, 0, 0.05, TRIM)
    office.roof(ROOF)
    for x in (69, 78):
        b.unit(x, -261, 1.0, 1.5, 0.9, "E")

    # The map's door stands at the ground, so the units sit low: a timber sill and a flat metal roof over it.
    f = b.place(82.7, -261.47, "E", y=0.0)
    f.canopy(-1.7, 1.7, 2.95, 1.6, 0.1, TRIM, lights=2.0)
    for u in (-1.6, 1.6):
        f.tube([(u, f.ground(u, 1.5) - 0.2, 1.5), (u, 2.95, 1.5)], 0.035, TRIM, 8)
        f.box(u - 0.12, u + 0.12, f.ground(u, 1.5) - 0.2, f.ground(u, 1.5) + 0.06, 1.38, 1.62, TIMBER)


VIEWS = {
    "door": ((95, 1.7, -250), (83, 1.8, -262)),
    "south": ((60, 1.7, -238), (72, 1.8, -254)),
    "air": ((104, 16, -240), (74, 1, -261)),
}
