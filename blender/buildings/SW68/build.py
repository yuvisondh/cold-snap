"""Electrical Switch Station 2: a small closed brick box with steel double doors, louvres and cable pipes."""
BRICK, TRIM, DOOR, ROOF, BASE, YELLOW = "brick#94796a", "metal#8d9192", "metal#6b6f70", "gravel#aaa69c", "concrete#a39d92", "paint#d8b23a"


def louvre(cell):
    cell.recess(0.1, TRIM).louvres(TRIM, pitch=0.12, depth=0.07)


def steel(cell):
    cell.steel_doors(DOOR, 2)


def build(b):
    b.ground, b.material = 3.1, BRICK
    box = b.block([(-388.4, -347.15), (-388.4, -335.35), (-376.8, -335.35), (-376.75, -347.2)], 5.0, parapet=0.2)
    for wall in box.walls:
        foot = lambda u: wall.ground(u, 0.3) + 0.03
        places = {"S": [(4.8, foot(5.8), 1.9, 2.3, steel)], "W": [(5.0, 2.9, 1.5, 1.5, louvre)], "N": [(5.0, 2.9, 1.5, 1.5, louvre)], "E": []}[wall.facing]
        wall.cell.fit(places, lambda cell: cell.brick(BRICK))
        for u, sill, w, h, look in places:
            if look is steel:
                wall.wall_light(u + w / 2, sill + h + 0.35, 0.3, 0.14, 0.25, TRIM)
                if b.level == 0:
                    wall.box(u + 0.3, u + 0.6, sill + 1.45, sill + 1.75, -0.08, -0.05, YELLOW)  # Warning sign, no words.
        if wall.facing == "N" and b.level < 2:  # Cable pipes into the ground.
            for i in range(4):
                u = 1.4 + 0.28 * i
                wall.tube([(u, 3.6, -0.05), (u, 3.6, 0.16), (u, foot(u) - 0.4, 0.16)], 0.055, TRIM, 8)
            wall.box(1.2, 2.45, 2.7, 2.76, 0, 0.12, TRIM, back=True)
        wall.downpipe(0.5, wall.bottom, wall.top - 0.05, TRIM) if wall.facing == "W" else None
    box.roof(ROOF, coping=TRIM, inside=BRICK)
    b.stack(-385, -344, 0.7, 0.18)
    b.stack(-380, -339, 0.7, 0.18)


VIEWS = {
    "door": ((-368, 1.7, -320), (-380, 2.2, -337)),
    "back": ((-402, 1.7, -362), (-386, 2.4, -345)),
}
