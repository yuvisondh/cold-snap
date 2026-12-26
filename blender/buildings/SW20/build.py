"""Electrical Switch Station 1: a small closed brick box with steel double doors, louvres and cable pipes."""
BRICK, TRIM, DOOR, ROOF, BASE, YELLOW = "brick#94796a", "metal#8d9192", "metal#6b6f70", "gravel#aaa69c", "concrete#a39d92", "paint#d8b23a"


def louvre(cell):
    cell.recess(0.1, TRIM).louvres(TRIM, pitch=0.12, depth=0.07)


def steel(cell):
    cell.steel_doors(DOOR, 2)


def build(b):
    b.ground, b.material = -2.2, BRICK
    box = b.block([(-179.35, 367.8), (-191.3, 367.7), (-191.3, 377.8), (-179.35, 377.9)], 4.6, parapet=0.2)
    for wall in box.walls:
        foot = lambda u: wall.ground(u, 0.3) + 0.03
        places = {"E": [(4.0, foot(5), 1.9, 2.3, steel)], "W": [(4.2, 2.2, 1.5, 1.5, louvre)], "N": [(5.2, 2.2, 1.5, 1.5, louvre)], "S": []}[wall.facing]
        wall.cell.fit(places, lambda cell: cell.brick(BRICK))
        for u, sill, w, h, look in places:
            if look is steel:
                wall.wall_light(u + w / 2, sill + h + 0.35, 0.3, 0.14, 0.25, TRIM)
                if b.level == 0:
                    wall.box(u + 0.3, u + 0.6, sill + 1.45, sill + 1.75, -0.08, -0.05, YELLOW)  # Warning sign, no words.
        if wall.facing == "N" and b.level < 2:  # Cable pipes into the ground.
            for i in range(4):
                u = 1.4 + 0.28 * i
                wall.tube([(u, 2.6, -0.05), (u, 2.6, 0.16), (u, foot(u) - 0.4, 0.16)], 0.055, TRIM, 8)
            wall.box(1.2, 2.45, 1.5, 1.56, 0, 0.12, TRIM, back=True)
        wall.downpipe(0.5, wall.bottom, wall.top - 0.05, TRIM) if wall.facing == "W" else None
    box.roof(ROOF, coping=TRIM, inside=BRICK)
    b.stack(-188, 371, 0.7, 0.18)
    b.stack(-183, 374.5, 0.7, 0.18)


VIEWS = {
    "door": ((-162, 1.7, 384), (-180, 2, 373)),
    "back": ((-206, 1.7, 356), (-188, 2, 369)),
}
