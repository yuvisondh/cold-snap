"""General Services: a prefabricated warehouse of ribbed metal sheet under a very low gable."""
SHEET, TRIM, DOOR, FRAME, GLASS, ROOF = "metal#c4c0b2", "metal#7b6f5e", "metal#9a9d9b", "metal#5f574b", "glass#59656a", "metal#bdbab0"

WEST, RIDGE, EAST, NORTH, SOUTH = -1059.5, -1044.05, -1028.4, 166.15, 212.2
EAVES, TOP = 3.6, 4.9


def sheet(cell):
    """Upright ribs every 30 cm."""
    if cell.w < 0.4 or cell.h < 0.2 or cell.wall.b.level:
        cell.fill(SHEET)
    else:
        cell.fins(SHEET, 0.3, width=0.06, depth=0.03, back=SHEET)


def shutter(cell):
    cell.recess(0.12, FRAME).louvres(DOOR, pitch=0.3, depth=0.015)


def window(cell):
    cell.recess(0.05, FRAME).window(GLASS, FRAME, cols=2, bar=0.05)


def build(b):
    b.ground, b.material = 5.45, SHEET
    west, east = b.wall([(WEST, NORTH), (WEST, SOUTH)], None, EAVES), b.wall([(EAST, SOUTH), (EAST, NORTH)], None, EAVES)
    south, north = b.wall([(WEST, SOUTH), (EAST, SOUTH)], None, EAVES), b.wall([(EAST, NORTH), (WEST, NORTH)], None, EAVES)
    foot = lambda wall, u: wall.ground(u, 0.3) + 0.03
    steel = lambda cell: cell.steel_doors(DOOR, 1, FRAME)
    south.cell.fit([(3.4, foot(south, 5), 3.6, 3.3, shutter), (9.6, foot(south, 11), 3.6, 3.3, shutter)], sheet)
    north.cell.fit([(8.0, foot(north, 9), 3.6, 3.3, shutter), (17.0, foot(north, 17), 1.0, 2.15, steel)], sheet)
    for wall in (west, east):
        wall.cell.fit([(u, 1.4, 1.6, 1.0, window) for u in (6, 16, 26, 36)] + [(41.0, foot(wall, 41.5), 1.0, 2.15, steel)], sheet)
        wall.wall_light(41.5, foot(wall, 41.5) + 2.5, 0.3, 0.14, 0.25, TRIM)
        for u in (0.5, 11.5, 23.0, 34.5, wall.width - 0.5) if b.level < 2 else ():
            wall.downpipe(u, wall.bottom, EAVES - 0.05, TRIM, d=0.12)
        wall.box(-0.1, wall.width + 0.1, EAVES - 0.12, EAVES + 0.06, 0, 0.2, TRIM, back=True)  # Gutter.
    for wall, u in ((south, RIDGE - WEST), (north, EAST - RIDGE)):
        slope = lambda at: TOP - (TOP - EAVES) * (1 - at / u if at < u else (at - u) / (wall.width - u))
        # The gable in strips, with the ribs running on up: one large face would take its shade from under the trim.
        count, rib = (round(wall.width / 0.3), 0.03) if b.level == 0 else (8, 0.0)
        spots = sorted({wall.width * i / count for i in range(count + 1)} | {u})
        for a, c in zip(spots, spots[1:]):
            a, c = a + rib, c - rib
            if c - a > 0.02 and max(slope(a), slope(c)) > EAVES + 0.2:
                wall.plate([(a, EAVES, 0), (c, EAVES, 0), (c, max(slope(c) - 0.19, EAVES), 0), (a, max(slope(a) - 0.19, EAVES), 0)], SHEET)
        for at in spots[1:-1] if b.level == 0 else ():
            if slope(at) > EAVES + 0.25:
                wall.box(at - rib, at + rib, EAVES, slope(at) - 0.19, 0, 0.03, SHEET)
        for a, c in ((0, u), (u, wall.width)):  # Edge trim along the gable.
            va, vc = slope(a), slope(c)
            wall.plate([(a, va - 0.2, 0), (c, vc - 0.2, 0), (c, vc - 0.2, 0.05), (a, va - 0.2, 0.05)], TRIM)
            wall.plate([(a, va - 0.2, 0.05), (c, vc - 0.2, 0.05), (c, vc + 0.04, 0.05), (a, va + 0.04, 0.05)], TRIM)
            wall.plate([(a, va + 0.04, 0.05), (c, vc + 0.04, 0.05), (c, vc + 0.04, -0.15), (a, va + 0.04, -0.15)], TRIM)
        for u in (0.0, wall.width - 0.14):
            wall.box(u, u + 0.14, wall.bottom, EAVES - 0.15, 0, 0.05, TRIM)
    for u in (5.2, 11.4):
        south.wall_light(u, foot(south, u) + 3.75, 0.36, 0.14, 0.3, TRIM)
    # The map's door near the south-east corner gets a small canopy.
    door = b.place(-1038.19, SOUTH, "S", y=0.0)
    door.canopy(-1.5, 1.5, 2.85, 1.0, 0.1, TRIM, lights=2.0)

    f = b.place(RIDGE, NORTH, "S", y=0.0)
    long, a, c = SOUTH - NORTH, WEST - RIDGE, EAST - RIDGE
    f.plate([(a, EAVES, long), (0, TOP, long), (0, TOP, 0), (a, EAVES, 0)], ROOF, body=True)
    f.plate([(0, TOP, long), (c, EAVES, long), (c, EAVES, 0), (0, TOP, 0)], ROOF, body=True)
    if b.level < 2:
        f.plate([(-0.25, TOP - 0.005, long), (0, TOP + 0.03, long), (0, TOP + 0.03, 0), (-0.25, TOP - 0.005, 0)], TRIM)
        f.plate([(0, TOP + 0.03, long), (0.25, TOP - 0.005, long), (0.25, TOP - 0.005, 0), (0, TOP + 0.03, 0)], TRIM)
        for z in (8, 19, 30, 40):  # Ridge ventilators.
            f.box(-0.3, 0.3, TOP - 0.05, TOP + 0.35, z - 1.0, z + 1.0, ROOF, back=True)
            f.box(-0.45, 0.45, TOP + 0.35, TOP + 0.42, z - 1.1, z + 1.1, TRIM, back=True)
    if b.level == 0:
        for i in range(1, round(long / 0.6)):  # Standing seams.
            d = 0.6 * i
            for u0, u1 in ((a, -0.3), (0.3, c)):
                v = lambda u: TOP - (TOP - EAVES) * u / (a if u < 0 else c)
                f.tube([(u0, v(u0) + 0.01, d), (u1, v(u1) + 0.01, d)], 0.022, ROOF, 4)
        for u, d in ((-8, 12), (6, 25), (-5, 36)):
            f.column(u, d, 4.0, 5.2, 0.12, DOOR, sides=8)


VIEWS = {
    "south": ((-1024, 1.7, 236), (-1043, 2.4, 211)),
    "east": ((-1006, 1.7, 172), (-1029, 2, 190)),
    "air": ((-1010, 26, 236), (-1044, 2, 190)),
}
