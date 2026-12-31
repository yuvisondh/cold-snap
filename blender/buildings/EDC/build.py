"""Education classroom block: a blank pale box with close upright ribs, a white plant room on its roof, and a dark glass
piece that joins it to the Education Tower. Heights here are world heights."""
PALE, DARK, GLASS = "precast#cbbfa8", "metal#4a4744", "glass#3f484d"
BAND, FOOT, STEP = 11.9, 0.45, 1.5  # Bottom of the plain top band, top of the dark foot, distance between ribs.


def cut(cell, *heights):
    """Rows between world heights, bottom to top; rows outside the cell come back empty."""
    marks = [min(max(h, cell.v0), cell.v1) for h in heights]
    return cell.rows(*[b - a for a, b in zip([cell.v0, *marks], marks)], None)


def ribs(cell):
    """Ribs in front of a slightly darker wall, between a dark foot and a plain band."""
    foot, face, band = cut(cell, FOOT, BAND)
    foot.fill(DARK)
    face.fins(PALE, STEP, 0.42, 0.32, back="precast#b9ad97")
    band.raised(0.34, PALE).fill(PALE)


def build(b):
    b.ground, b.material = 0.0, PALE
    box = b.block([(182.5, 96.8), (145.9, 117.7), (181.1, 179.3), (217.7, 158.4)], 12.8, parapet=0.3)
    plant = b.block([(182.5, 156.3), (186.5, 163.2), (201.1, 154.8), (197.2, 147.9)], 16.0, parapet=0.15)
    stair = b.block([(188.4, 106.9), (193.0, 115.0), (207.0, 107.1), (202.3, 98.9)], 12.0, parapet=0.15)
    canopy = b.block([(193.8, 116.4), (207.8, 108.5), (207.0, 107.1), (193.0, 115.0)], 3.44, foot=2.9, parapet=0.05)

    for wall in box.walls:
        if wall.facing in ("SW", "W"):  # The west doors, in a dark opening between the ribs.
            at = 16.15  # Distance from the north-west corner.
            before, door, after = wall.cell.cols(at - 2.25, 4.5, None)
            ribs(before)
            ribs(after)
            foot, way, face, band = cut(door, -0.16, 3.1, BAND)
            foot.fill(DARK)
            way.recess(0.5, DARK).doors(DARK, GLASS, leaves=4)
            face.fins(PALE, STEP, 0.42, 0.32, back="precast#b9ad97")
            band.raised(0.34, PALE).fill(PALE)
            wall.box(at - 2.7, at + 2.7, 3.05, 3.4, 0.3, 1.9, PALE, back=True)
            wall.light(at, 3.04, 1.1, 2.0, 0.3)
        elif wall.facing in ("NE", "E"):  # The stair piece covers part of this side.
            left, middle, right = wall.cell.cols(None, 10.4, 11.0)
            ribs(left)
            middle.fill()
            ribs(right)
        else:
            ribs(wall.cell)
    for wall in stair.walls:
        foot, ground, first, upper, top = cut(wall.cell, -0.1, 4.1, 8.0, 11.2)
        foot.fill(DARK)
        top.fill()
        for floor in (first, upper):
            band, glass = floor.rows(0.7, None)
            band.fill()
            glass.curtain(GLASS, DARK, cols=1.55, rows=(), cap=0.09, out=0.12)
        if wall.width < 12:
            ground.curtain(GLASS, DARK, cols=1.55, rows=(2.5,), cap=0.09, out=0.12)
            continue
        spots = [(8.3, 2.6)] if wall.facing in ("N", "NW") else [(2.72, 2.6), (13.55, 2.6)]  # The public doors, where they are mapped.
        sizes, u = [], 0.0
        for middle, wide in spots:
            sizes += [middle - wide / 2 - u, wide]
            u = middle + wide / 2
        for i, part in enumerate(ground.cols(*sizes, None)):
            if i % 2:
                part.doors(DARK, GLASS)
            elif part.w > 0.5:
                part.curtain(GLASS, DARK, cols=1.55, rows=(2.5,), cap=0.09, out=0.12)
            else:
                part.fill(DARK)
    for wall in canopy.walls:
        wall.cell.fill()
    canopy.soffit(PALE)
    canopy.roof("gravel#a9a598")
    porch = b.place(193.8, 116.4, 150, y=0)  # u runs north-east along the canopy's outer edge.
    for u in (0.4, 5.5, 10.6, 15.7):
        porch.box(u - 0.15, u + 0.15, -0.6, 2.9, -0.45, -0.15, PALE, back=True)
    for wall in plant.walls:
        wall.cell.panels("metal#dcdcd6", 2.4, 3.2, gap=0.02)
    plant.roof("gravel#a8a59b")

    box.roof("gravel#bbae98", coping=PALE)
    stair.roof("gravel#bbb19f", coping=PALE)
    roof = b.place(182.5, 156.3, 150, y=12.8)
    roof.box(4.0, 14.5, 0.0, 0.25, 7.6, 12.0, "metal#54524c", back=True)  # The dark square beside the plant room.
    for u in (4.6, 8.0, 11.4):
        roof.box(u, u + 2.2, 0.25, 1.0, 8.3, 10.6, "metal#a9adae", back=True, bevel=0.03)
    for z0, x0, z1, x1 in ((128.6, 164.7, 107.7, 201.3),):  # The step across the roof.
        seam = b.place(x0 + 0.4, z0 + 0.8, 150, y=12.8)
        seam.run(0.4, 41.0, [(0, 0.12), (0.12, 0.12), (0.12, -0.12), (0, -0.12)], "metal#8d867a", caps=True)
    box.clutter(seed=5, count=8)
    b.rest()
