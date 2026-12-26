"""Material Handling: a plain block-walled store for hazardous waste under a very low gable, with a raised roof unit."""
WALL, BAND, DOOR, GLASS, ROOF = "concrete#b5afa3", "metal#6c6f70", "metal#9a9d9b", "glass#59656a", "metal#b9b6ad"
STEEL, YELLOW = "metal#b9bcbd", "paint#d8b23a"

WEST, RIDGE, EAST, NORTH, SOUTH = -1000.0, -988.4, -976.75, 158.8, 181.3
EAVES, TOP = 4.1, 5.1


def block(cell):
    """Painted concrete blocks: a joint every course close up."""
    cell.fill(WALL)
    if cell.wall.b.level == 0 and cell.w > 0.3:
        v = cell.v0 + 0.8
        while v < cell.v1 - 0.1:
            cell.wall.plate([(cell.u0, v, cell.d + 0.012), (cell.u1, v, cell.d + 0.012), (cell.u1, v + 0.01, cell.d + 0.012), (cell.u0, v + 0.01, cell.d + 0.012)], WALL, dirt=0.9)
            v += 0.8


def shutter(cell):
    cell.recess(0.18, BAND).louvres(DOOR, pitch=0.3, depth=0.015)


def window(cell):
    cell.recess(0.1, BAND).window(GLASS, BAND, cols=1, bar=0.05)


def vent(cell):
    cell.recess(0.06, BAND).louvres(DOOR, pitch=0.12, depth=0.05)


def steel(cell):
    cell.steel_doors(DOOR, round(cell.w), BAND)


def build(b):
    b.ground, b.material = 4.35, WALL
    south, east = b.wall([(WEST, SOUTH), (EAST, SOUTH)], None, EAVES), b.wall([(EAST, SOUTH), (EAST, NORTH)], None, EAVES)
    north, west = b.wall([(EAST, NORTH), (WEST, NORTH)], None, EAVES), b.wall([(WEST, NORTH), (WEST, SOUTH)], None, EAVES)
    foot = lambda wall, u: wall.ground(u, 0.3) + 0.03
    plans = [
        (south, [(3.0, None, 3.4, 3.0, shutter), (9.0, None, 1.0, 2.15, steel), (12.6, None, 3.4, 3.0, shutter), (17.6, 2.0, 1.2, 0.8, window)]),
        (east, [(6.0, 2.0, 1.2, 0.8, window), (13.0, None, 1.0, 2.15, steel), (17.0, 2.4, 1.4, 1.0, vent)]),
        (north, [(4.0, 2.4, 1.4, 1.0, vent), (10.4, None, 1.9, 2.15, steel), (17.0, 2.4, 1.4, 1.0, vent)]),
        (west, [(4.0, 2.0, 1.2, 0.8, window), (11.0, 2.0, 1.2, 0.8, window), (17.6, 2.0, 1.2, 0.8, window)]),
    ]
    for wall, places in plans:
        body, band = wall.cell.rows(EAVES - 0.55 - wall.bottom, None)
        body.fit([(u, foot(wall, u + w / 2) if sill is None else sill, w, h, look) for u, sill, w, h, look in places], block)
        band.raised(0.04, BAND).fill(BAND)
        for u, sill, w, h, look in places:
            if sill is None:
                wall.wall_light(u + w / 2, min(foot(wall, u) + h + 0.3, EAVES - 0.75), 0.3, 0.14, 0.25, BAND)
            if look is steel and b.level == 0:  # A small warning sign without words.
                wall.box(u + w + 0.25, u + w + 0.55, 1.4, 1.7, 0.012, 0.03, YELLOW)
            if look is shutter and b.level == 0:  # Guard posts.
                for side in (u - 0.3, u + w + 0.3):
                    wall.column(side, 0.55, foot(wall, side) - 0.3, foot(wall, side) + 1.0, 0.08, YELLOW, sides=10)
    for wall in (east, west):
        wall.box(-0.08, wall.width + 0.08, EAVES - 0.08, EAVES + 0.08, 0.04, 0.2, BAND, back=True)
        for u in (0.7, wall.width - 0.7):
            wall.downpipe(u, wall.bottom, EAVES - 0.05, BAND, d=0.13)
    for wall, u in ((south, RIDGE - WEST), (north, EAST - RIDGE)):
        wall.plate([(0, EAVES, 0.04), (wall.width, EAVES, 0.04), (wall.width, EAVES + 0.02, 0.04), (u, TOP + 0.02, 0.04), (0, EAVES + 0.02, 0.04)], BAND, body=True)

    f = b.place(RIDGE, NORTH, "S", y=0.0)
    long, a, c = SOUTH - NORTH, WEST - RIDGE - 0.05, EAST - RIDGE + 0.05
    slope = lambda u: TOP - (TOP - EAVES) * u / (a if u < 0 else c)
    f.plate([(a, EAVES + 0.02, long + 0.04), (0, TOP + 0.02, long + 0.04), (0, TOP + 0.02, -0.04), (a, EAVES + 0.02, -0.04)], ROOF, body=True)
    f.plate([(0, TOP + 0.02, long + 0.04), (c, EAVES + 0.02, long + 0.04), (c, EAVES + 0.02, -0.04), (0, TOP + 0.02, -0.04)], ROOF, body=True)
    # The roof unit in the middle, 7 m over the yard.
    f.box(-2.8, -0.55, slope(-2.8) - 0.1, 6.85, 7.6, 14.1, DOOR, back=True, body=True)
    if b.level == 0:
        for i in range(1, round(long / 0.6)):
            for u0, u1 in ((a, -0.05), (0.05, c)):
                if u0 < 0 and 7.4 < 0.6 * i < 14.3:
                    u1 = -2.85
                f.tube([(u0, slope(u0) + 0.03, 0.6 * i), (u1, slope(u1) + 0.03, 0.6 * i)], 0.022, ROOF, 4)
        side = b.place(-991.2, 169.65, "W", y=0.0)
        for i in range(12):
            v = 5.25 + i * 0.12
            side.plate([(-2.6, v, 0.02), (2.6, v, 0.02), (2.6, v + 0.1, 0.05), (-2.6, v + 0.1, 0.05)], BAND, dirt=0.5)
    for u, d, high in ((4.0, 5.0, 2.6), (4.0, 6.4, 2.6), (6.5, 16.0, 1.4), (-6.0, 18.5, 1.4)):
        f.column(u, d, slope(u) - 0.1, slope(u) + high, 0.16, STEEL, sides=10)


VIEWS = {
    "south": ((-972, 1.7, 204), (-989, 2.4, 181)),
    "north": ((-1012, 1.7, 138), (-990, 2.4, 159)),
    "air": ((-960, 22, 206), (-989, 2, 170)),
}
