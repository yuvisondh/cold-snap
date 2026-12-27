"""Kinesiology B: three blank gym halls with two long box beams between them, a tower at each end of every beam,
and office wings of concrete bands and dark window strips under glazed roof lights."""
import math

CONCRETE, FOOT, TRIM = "concrete#b5ab9b", "concrete#a39a8b", "metal#a9a9a6"
RIBBED, RIB, WHITE, DARK = "metal#6d747e", "metal#7b828b", "metal#dcddda", "metal#3b3f42"
GLASS, FRAME, ROOFGLASS = "glass#454f55", "metal#4a4d4e", "glass#8398a0"
CREAM, PALE, SILVER = "gravel#c5bba7", "gravel#d0cfca", "metal#c3c6c7"

FLOOR = 4.3
# Directions along and across the building.
ALONG, ACROSS = (0.87, -0.493), (0.493, 0.87)


def banded(wall):
    """Offices: one dark strip of windows in every storey, wide concrete bands between them."""
    if wall.width < 2.5:
        return wall.cell.fill()
    count, room = max(1, round((wall.top - 0.4) / FLOOR)), wall.width - 1.2  # Clear of the corners.
    floors, crown = wall.storeys((wall.top - 0.4) / count, count=count)
    crown.fill()
    bay = room / max(1, round(room / 6))
    for i, floor in enumerate(floors):
        floor.openings(bay, bay - 0.35, 1.35 if i else 1.6, 0.95 if i else 0.75, GLASS, FRAME, recess=0.4, slope=0.06, cols=max(1, round(bay / 1.5)))
    wall.plinth(0.35, FOOT, out=0.05)


def glazed(wall):
    """Lobbies and links: glass over a low concrete base."""
    if wall.width < 1.2:
        return wall.cell.fill()
    base, glass, edge = wall.cell.rows(0.2 - wall.bottom, None, 0.75)
    base.fill(FOOT)
    glass.curtain(GLASS, SILVER, cols=1.5, rows=(2.45,), cap=0.07, plate=True)
    edge.fill()


def hall(wall):
    """Gym halls: tall concrete panels, nothing else."""
    if wall.width < 3:
        return wall.cell.fill()
    base, face = wall.cell.rows(0.6 - wall.bottom, None)
    base.fill(FOOT)
    face.panels(CONCRETE, 3.0, FLOOR, gap=0.025, depth=0.03)


def prism(b, x, z, long, wide, foot, eaves, ridge, bars, hip=0.0, turn=0.0):
    """A glazed roof light with its ridge along the building: upright sides up to `eaves`, then two slopes. `hip`
    draws in the ends of the ridge. All heights are over the floor."""
    f = b.place(x, z, 330 + turn, y=0.0)  # u runs along the building, towards the south-west.
    a, w = long / 2, wide / 2
    f.box(-a - 0.12, a + 0.12, foot, eaves, -w - 0.12, w + 0.12, WHITE, back=True, under=False)
    rise = math.hypot(w, ridge - eaves)
    for side in (1, -1):
        front = [(-a * side, eaves, w * side), (a * side, eaves, w * side), ((a - hip) * side, ridge, 0), ((hip - a) * side, ridge, 0)]
        f.plate(front, ROOFGLASS, body=True, dirt=0.3)
        end = [(a * side, eaves, w * side), (a * side, eaves, -w * side), ((a - hip) * side, ridge, 0)]
        f.plate(end, ROOFGLASS, body=hip > 0.5, dirt=0.3)
        if b.level == 2:
            continue
        n = max(2, round(long / bars))
        for i in range(n + 1):
            u = -a + long * i / n
            t = 1.0 if abs(u) <= a - hip else (a - abs(u)) / hip
            if t > 0.03:
                f.tube([(u, eaves + 0.03, w * side), (u, eaves + 0.03 + (ridge - eaves) * t, w * side * (1 - t))], 0.045, WHITE, 4)
        for t in ([0.35, 0.68] if rise > 2 else [0.5]):
            reach = a - hip * t
            f.tube([(-reach, eaves + 0.03 + (ridge - eaves) * t, w * side * (1 - t)), (reach, eaves + 0.03 + (ridge - eaves) * t, w * side * (1 - t))], 0.03, WHITE, 4)
        for corner in (w, -w):
            f.tube([(a * side, eaves + 0.03, corner), ((a - hip) * side, ridge + 0.03, 0)], 0.055, WHITE, 5)
    f.tube([(hip - a, ridge + 0.03, 0), (a - hip, ridge + 0.03, 0)], 0.06, WHITE, 5)


def on(x, z, s, t):
    """A point `s` metres along and `t` across from (x, z)."""
    return x + ALONG[0] * s + ACROSS[0] * t, z + ALONG[1] * s + ACROSS[1] * t


def build(b):
    b.ground, b.material = 1.76, CONCRETE
    blocks = b.city_blocks(parapet=0.4, level=True)
    beams, towers, lobbies, halls = [], [], [], []
    for block in blocks:
        x, z = [sum(p[k] for p in block.outline) / len(block.outline) for k in (0, 1)]
        if 14.2 < block.top < 14.9:
            beams.append(block)
            block.material, block.parapet = RIBBED, 0.12
        elif 11 < block.top < 11.8 or 9.2 < block.top < 9.5:
            halls.append(block)
        elif block.top < 4.2 and x > -262:
            lobbies.append(block)
    # The towers at the ends of the beams stand a little over them.
    for x, z in ((-374.5, -10.7), (-343.4, -28.0), (-315.8, 19.4), (-347.0, 37.6)):
        w, l = (3.3, 3.3) if z < 0 else (3.35, 3.2)
        towers.append(b.block([on(x, z, s, t) for s, t in ((-w, -l), (w, -l), (w, l), (-w, l))], 15.1, parapet=0.3))
    for block in b.blocks:
        for wall in block.walls:
            if block in beams:
                wall.cell.fins(RIB, 0.9, 0.06, 0.06, back=RIBBED) if wall.width > 3 else wall.cell.fill()
            elif block in halls or block in towers:
                hall(wall)
            elif block in lobbies:
                glazed(wall)
            else:
                banded(wall)
    for i, block in enumerate(blocks):
        if block in beams:
            block.roof(PALE, coping=WHITE, inside=WHITE)
            continue
        block.roof(CREAM if block in halls or block.top < 9 else PALE, coping=TRIM, inside=CONCRETE)
        block.clutter(seed=i, count=min(7, round(len(block.outline) / 2)))
    for tower in towers:
        tower.roof(PALE, coping=TRIM, inside=CONCRETE)
        x, z = [sum(p[k] for p in tower.outline) / 4 for k in (0, 1)]
        prism(b, x, z, 4.2, 4.2, 15.1, 15.5, 16.3, 1.05, hip=2.0)
    # Roof lights: the glass house over the low block, one over the offices, and a long low one on the north-east hall.
    prism(b, -272.45, 1.8, 15.4, 12.2, 8.4, 9.15, 12.2, 1.3, hip=0.1)
    prism(b, -293.9, -51.2, 14.9, 6.0, 17.2, 17.75, 19.5, 1.25, hip=0.1)
    prism(b, -313.0, -8.5, 20.0, 3.6, 11.4, 11.6, 12.0, 1.4, hip=0.3, turn=90)
    # The white strip at the end of the first hall, with its air units.
    top = max(b.height_at(-363, 50), 11.3)
    strip = [on(-371.0, 60.0, 0.6, -0.8), on(-371.0, 60.0, 24.5, -0.8), on(-371.0, 60.0, 24.5, -10.5), on(-371.0, 60.0, 0.6, -10.5)]
    b.flat(strip, top + 0.03, PALE)
    for i in range(6):
        x, z = on(-371.0, 60.0, 4.0 + 3.6 * i, -4.0 - 3.6 * (i % 2))
        b.unit(x, z, 1.5, 1.5, 0.9, facing=60, material="metal#5c6063", y=top + 0.03)
    # Silver stacks and units beside the plant room on the north wing.
    for x, z, high in ((-322.6, -65.6, 3.4), (-321.2, -66.4, 3.4), (-323.8, -63.4, 2.4)):
        b.stack(x, z, high, 0.42, SILVER, cone=False)
    b.unit(-325.6, -66.6, 2.2, 2.8, 1.5, facing=60)
    b.unit(-309.5, -72.0, 2.0, 2.6, 1.3, facing=60)
    b.slopes("metal#a7abac")
    b.rest()
    # The lane at the south corner lies lower than the survey says, so the walls go on down there.
    left, right = [max(blocks[0].side(way), key=lambda w: w.width) for way in ("SW", "SE")]
    b.wall([wall.at(u, 0)[::2] for wall, u in ((left, 57.0), (right, 0), (right, 1.0))], -3.8, left.bottom, FOOT).cell.fill()


VIEWS = {
    "oval": ((-372, 1.7, 98), (-352, 5, 62)),
    "north": ((-372, 1.7, -78), (-330, 6, -55)),
    "yard": ((-240, 1.7, -65), (-275, 6, -25)),
    "lobby": ((-238, 1.7, -8), (-256, 3, -10)),
    "air": ((-450, 80, 80), (-315, 4, -5)),
    "back": ((-230, 80, -110), (-315, 4, -5)),
}
