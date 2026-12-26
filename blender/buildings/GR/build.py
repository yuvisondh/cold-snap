"""Grounds Building: low L-shaped workshops of 1964 round a yard, with roller doors towards the yard."""
WALL, TRIM, DOOR, FRAME, GLASS, ROOF = "metal#b9b3a4", "metal#8f9493", "metal#a7a89f", "metal#5a5d5c", "glass#59656a", "gravel#b3aa99"
BASE = "concrete#a49d90"


def sheet(cell):
    """Beige sheet with upright ribs."""
    if cell.w < 0.4 or cell.h < 0.3 or cell.wall.b.level:
        cell.fill(WALL)
    else:
        cell.fins(WALL, 0.3, width=0.05, depth=0.025, back=WALL)


def shutter(cell):
    cell.recess(0.15, FRAME).louvres(DOOR, pitch=0.3, depth=0.015)


def window(cell):
    cell.recess(0.1, FRAME).window(GLASS, FRAME, cols=2, bar=0.05)


def steel(cell):
    cell.steel_doors(FRAME, 1)


def dress(b, wall, yard):
    """Small high windows on the outer sides; roller doors and steel doors with lamps on the yard side."""
    foot = lambda u: wall.ground(u, 0.3) + 0.03
    places, lamps = [], []
    if wall.width > 5:
        count = round(wall.width / 6)
        for i in range(count):
            middle = wall.width * (i + 0.5) / count
            if yard and i % 3 < 2:
                places.append((middle - 1.8, foot(middle), 3.6, 3.0, shutter))
                lamps.append((middle, foot(middle) + 3.3))
            elif yard:
                places.append((middle - 0.5, foot(middle), 1.0, 2.15, steel))
                lamps.append((middle, foot(middle) + 2.5))
            else:
                places.append((middle - 0.9, 1.5, 1.8, 1.0, window))
    wall.cell.fit(places, sheet)
    for u, v in lamps:
        wall.wall_light(u, min(v, wall.top - 0.25), 0.32, 0.14, 0.28, FRAME)
    if wall.width > 14:
        for u in (0.6, wall.width - 0.6):
            wall.downpipe(u, wall.bottom, wall.top - 0.1, TRIM)


def build(b):
    b.ground, b.material = 6.0, WALL
    main = b.block([(-832.5, -201.2), (-832.6, -151.6), (-817.8, -151.6), (-817.8, -148.3), (-783.0, -148.1), (-783.0, -164.9), (-815.75, -164.85),
                    (-815.75, -201.1)], 3.6, parapet=0.2)
    store = b.block([(-796.0, -172.8), (-796.0, -164.6), (-783.8, -164.6), (-783.8, -172.8)], 3.0, parapet=0.2)
    porch = b.block([(-792.9, -148.4), (-792.9, -145.9), (-787.85, -145.9), (-787.85, -148.4)], 2.7, parapet=0.15)
    for block in (main, store):
        for wall in block.walls:
            dress(b, wall, wall.width > 30 and wall.facing in ("N", "E") or block is store and wall.facing == "W")
        block.roof(ROOF, coping=TRIM, inside=WALL, lip=0.045)
        block.clutter(seed=len(block.outline), count=9 if block is main else 1)
    for wall in porch.walls:  # A glazed porch round the map's door.
        if wall.facing == "S":
            low, pane, over = wall.cell.rows(0.05 - wall.bottom, 2.4, None)
            low.fill(BASE)
            over.fill()
            pane.curtain(GLASS, FRAME, cols=1.2, rows=(2.1,), cap=0.05, out=0.04)
        else:
            wall.cell.fill(WALL)
    porch.roof(ROOF, coping=TRIM, inside=WALL)
    b.unit(-824, -170, 1.7, 2.6, 1.3, "E")
    b.unit(-802, -157, 1.7, 2.6, 1.3, "S")
    for x, z in ((-821, -190), (-821, -184), (-808, -161)):
        b.stack(x, z, 1.6, 0.16)


VIEWS = {
    "yard": ((-790, 1.7, -196), (-812, 2, -168)),
    "porch": ((-778, 1.7, -132), (-792, 2, -148)),
    "west": ((-852, 1.7, -146), (-832, 2, -170)),
    "air": ((-768, 28, -214), (-810, 0, -170)),
}
