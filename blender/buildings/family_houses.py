"""Varsity Courts, the family housing: row houses with green boards over red-brown brick, small shingled lean-tos and
one-sided roofs. All seven blocks are the same type; only the City faces make them differ. World heights."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from kit import city
from pitched import above, roof_edges, sides

BRICK, BOARDS, WHITE, DOOR = "brick#8f5b3e", "wood#474a31", "paint#dcdad2", "wood#7d6650"
SHINGLE, GREY, GLASS, FLUE = "roof#6a5c4f", "roof#676561", "glass#59656a", "metal#b4b7b8"
GROUND, BAY = 2.6, 3.3  # Height of the brick, and the width of one room.


def pane(cell):
    cell.recess(0.07, WHITE).window(GLASS, WHITE, cols=2, bar=0.07, inset=0.02)


def openings(row, kinds, low, tall, material=None):
    """One window or door per room. `low` and `tall` are the height of the sill and of the window."""
    each = row.w / len(kinds)
    cells = row.cols(*[each] * (len(kinds) - 1), None)
    for cell, kind in zip(cells, kinds):
        wide = 0.95 if kind == "door" else min(1.75, each - 0.8)
        a, middle, c = cell.cols((each - wide) / 2, wide, None)
        a.fill(material)
        c.fill(material)
        if kind == "door":
            leaf, top = middle.rows(low + 1.05, None)
            leaf.recess(0.12, WHITE).fill(DOOR)
        else:
            foot, glass, top = middle.rows(low, tall, None)
            foot.fill(material)
            pane(glass)
        top.fill(material)


def lines(wall, low, high):
    """The shadow under every third board, close up."""
    if wall.b.level == 0:
        for i in range(1, int((high - low) / 0.6)):
            wall.sheet(0, wall.width, low + 0.6 * i, low + 0.6 * i + 0.014, 0.022, "wood#33361f", body=False)


def dress(b, side):
    ground = side.ground
    rooms = max(1, round(side.width / BAY)) if side.width > 1.9 else 0
    wall = b.wall([side.a, side.c], None if side.stands else side.foot, side.eaves, BOARDS)
    split = ground + GROUND
    if side.stands and side.eaves < ground + 3.6:  # A lean-to or a low end.
        openings(wall.cell, ["window"] * rooms, ground + 1.0 - wall.bottom, 1.2, BRICK) if rooms and side.eaves > ground + 2.3 else wall.cell.fill(BRICK)
        return
    upper = wall.cell
    if side.stands:
        lower, upper = wall.cell.rows(split - wall.bottom, None)
        if rooms:
            openings(lower, ["door" if i % 3 == 1 else "window" for i in range(rooms)], ground + 1.0 - wall.bottom, 1.2, BRICK)
        else:
            lower.fill(BRICK)
    sill = min(side.eaves - 1.65, ground + 3.8)
    if rooms and upper.v0 + 0.15 < sill and side.eaves > ground + 4.3:
        openings(upper, ["window"] * rooms, sill - upper.v0, 1.2)
        lines(wall, upper.v0, sill)
        lines(wall, sill + 1.25, side.eaves)
    else:
        upper.fill()
        lines(wall, upper.v0, side.eaves)
        if b.level == 0 and not side.stands and side.width > 3 and side.eaves - side.foot > 1.2:
            for i in range(round(side.width / 2.4)):  # Small white vents under the ridge.
                wall.box(1.1 + 2.4 * i, 1.4 + 2.4 * i, side.eaves - 0.75, side.eaves - 0.45, 0, 0.03, WHITE)


def houses(b):
    b.ground = 0.0
    roofs = city.roofs(b.faces, 0.05)
    surface = lambda r: GREY if r["area"] < 9 and r["top"] < city.ground_at(*r["plan"][0]) + 4.5 else SHINGLE
    for r in roofs:
        b._raw(r["face"], r["normal"], surface(r))
        if r["area"] > 35 and b.level < 2:  # Two flues near the high edge.
            x, z = (sum(p[i] for p in r["plan"]) / len(r["plan"]) for i in (0, 1))
            spot = b.place(x, z, y=city.height_at(roofs, x, z))
            for u in (-0.25, 0.25):
                spot.column(u, 0, -0.2, 1.5, 0.09, FLUE, sides=8)
    walls = sides(b, roofs)
    for side in walls:
        if side.eaves > side.foot + 0.1:
            dress(b, side)
        above(b, side, BRICK if side.stands and side.eaves < side.ground + 3.6 else BOARDS, side.eaves)
    roof_edges(b, roofs, walls, surface, WHITE, over=0.3, thick=0.16)
