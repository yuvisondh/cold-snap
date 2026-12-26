"""Art Building and parkade: open parking decks between beige concrete bands, glazed stair shafts, two brown studio
storeys set back on top and a group of saw-tooth roof lights. Heights here are world heights."""
BEIGE, BROWN, SOFT, DARK = "concrete#c3b59d", "metal#75665b", "metal#8b7c70", "metal#3f3a36"
INSIDE, GLASS, SHAFT, FRAME = "concrete#4a463f", "glass#454d51", "glass#5c5c4c", "metal#55504a"
ROOF, SAW, PANE = "gravel#c0b7a6", "metal#8c6656", "glass#54605f"
GAPS = (-1.5, 1.5, 4.5, 7.5)  # Undersides of the open strips; a parking deck every 3 m.
OPEN, BAY = 1.4, 8.2


def cut(cell, *heights):
    """Rows between world heights, bottom to top; rows outside the cell come back empty."""
    marks = [min(max(h, cell.v0), cell.v1) for h in heights]
    return cell.rows(*[b - a for a, b in zip([cell.v0, *marks], marks)], None)


def decks(cell, base=-9.0):
    """Concrete bands with dark open strips between flush piers. `base` hides strips below it."""
    wall, b = cell.wall, cell.wall.b
    if cell.w < 4.5:
        return cell.fill()
    gaps = [g for g in GAPS if g >= base and g > cell.v0 + 0.3 and g + OPEN < cell.v1 - 0.4]
    rows = cut(cell, *[v for g in gaps for v in (g, g + OPEN + 0.06)])
    for band in rows[::2]:
        band.panels(BEIGE, BAY / 3, 9.0, gap=0.018) if b.level == 0 else band.fill()
    n = max(1, round(cell.w / BAY))
    for g, row in zip(gaps, rows[1::2]):
        row.openings(cell.w / n, (cell.w - 3.42 - 0.65 * (n - 1)) / n, OPEN, 0, INSIDE, INSIDE, recess=1.5, cols=1, rows=1, bar=0.02, inset=0)
        if b.level < 2:
            for u0, u1, v0, v1 in b.visible(cell):  # Cool white tubes under the deck above.
                if v0 < g < v1:
                    for i in range(n):
                        u = cell.u0 + cell.w * (i + 0.5) / n
                        if u0 < u < u1:
                            wall.light(u, g + OPEN - 0.03, -0.9, 2.4, 0.16, material="lamp#eaf2ff")


def gate(wall, u, width=6.5):
    """The decks with a way in for cars at `u`: a deep dark opening and a clearance bar."""
    left, middle, right = wall.cell.cols(u - width / 2, width, None)
    decks(left)
    decks(right)
    way, above = cut(middle, -1.9)
    way.recess(1.2, BEIGE).fill(INSIDE)
    decks_above = cut(above, -1.5, -0.04)
    decks_above[0].fill()
    decks_above[1].recess(1.2, BEIGE).fill(INSIDE)
    decks_above[2].fill()
    wall.tube([(u - 2.6, -2.35, 0.25), (u + 2.6, -2.35, 0.25)], 0.07, "metal#d8b23a")
    wall.sign("PARKING", u, -1.78, 0.24, "metal#eceae4", d=0.02, align="CENTER")


def shaft(cell, foot=-4.0):
    """A glazed stair shaft in dark frames between concrete edges."""
    if cell.w < 3.2:
        return cell.fill()
    base, glass, top = cut(cell, foot, cell.wall.top - 0.5)
    base.fill()
    top.fill(FRAME)
    a, middle, c = glass.cols(0.35, None, 0.35)
    a.fill()
    c.fill()
    middle.curtain(SHAFT, FRAME, cols=1.3, rows=[1.5 * i for i in range(1, 16) if 1.5 * i < middle.h - 0.6], cap=0.07)


def studios(wall, floor, foot, sill):
    """A brown storey: a window strip or soft brown panels under a deep fascia. `foot` is the edge of the roof in front
    and `sill` where the fascia starts."""
    hidden, low, fascia = cut(wall.cell, foot, sill)
    hidden.fill()
    fascia.panels(BROWN, 5.4, 3.0, gap=0.025)
    # Stairs and steps in front hide some stretches, so take each clear stretch on its own.
    marks = []
    for u in sorted(u for u0, u1, _, _ in wall.b.visible(low) for u in (u0, u1) if 0.05 < u < wall.width - 0.05):
        if not marks or u - marks[-1] > 0.05:
            marks.append(u)
    for part in low.cols(*[q - p for p, q in zip([0.0] + marks, marks)], None):
        if part.w < 2.5:
            part.fill(BROWN)
            continue
        left, part, right = part.cols(0.5, None, 0.5)  # Solid corners, or the recess would come out of the next side.
        left.fill(BROWN)
        right.fill(BROWN)
        if floor == 1:
            part.recess(0.45, BROWN).window(GLASS, DARK, cols=max(1, round(part.w / 1.6)), bar=0.07)
        else:
            part.recess(0.45, BROWN).panels(SOFT, 2.7, 2.6, gap=0.025)


def build(b):
    b.ground, b.material = 0.0, BEIGE
    main = b.block([(-54.4, 315.1), (-54.0, 315.9), (-12.8, 292.2), (-15.2, 288.0), (-9.4, 284.7), (-39.6, 233.1), (-44.6, 236.0), (-47.1, 231.7), (-51.4, 234.1), (-55.2, 236.2),
                    (-88.3, 254.9), (-86.4, 258.3), (-93.0, 262.1), (-94.9, 258.8), (-125.1, 275.9), (-122.7, 280.2), (-128.5, 283.5), (-99.1, 335.5), (-93.3, 332.2),
                    (-90.8, 336.8), (-60.3, 319.3), (-62.3, 316.0), (-55.8, 312.3)], 11.3, parapet=0.35)
    west = [b.block([(-130.0, 284.2), (-100.3, 336.2), (-99.1, 335.5), (-128.5, 283.5)], 4.4, parapet=0.1),
            b.block([(-131.1, 284.8), (-101.5, 336.9), (-100.3, 336.2), (-130.0, 284.2)], 1.4, parapet=0.1)]
    east = [b.block([(-37.8, 232.0), (-8.4, 284.2), (-9.4, 284.7), (-39.6, 233.1)], 4.4, parapet=0.1),
            b.block([(-36.3, 231.1), (-6.7, 283.4), (-8.4, 284.2), (-37.8, 232.0)], 1.4, parapet=0.1)]
    shafts = [b.block(o, 14.6, parapet=0.2) for o in ([(-62.3, 316.0), (-60.5, 318.6), (-54.4, 315.1), (-55.8, 312.3)], [(-13.5, 290.9), (-8.4, 288.0), (-10.1, 285.1), (-15.2, 288.0)],
                                                      [(-129.4, 280.3), (-127.8, 283.1), (-122.7, 280.2), (-124.2, 277.4)], [(-44.6, 236.0), (-39.6, 233.1), (-41.1, 230.3), (-46.3, 233.1)],
                                                      [(-94.6, 259.3), (-93.0, 262.1), (-86.4, 258.3), (-88.0, 255.6)])]
    tower = b.block([(-51.4, 234.1), (-52.5, 232.1), (-51.4, 231.4), (-56.3, 222.7), (-65.1, 227.6), (-60.1, 236.4), (-56.3, 234.3), (-55.2, 236.2)], 15.8, parapet=0.35)
    first = b.block([(-89.6, 331.8), (-67.5, 319.2), (-68.2, 318.0), (-51.2, 308.4), (-50.5, 309.7), (-17.4, 290.9), (-48.3, 236.4), (-49.6, 237.1), (-51.4, 234.1), (-55.2, 236.2),
                     (-53.5, 239.3), (-81.4, 255.1), (-80.6, 256.4), (-97.6, 266.0), (-98.4, 264.7), (-120.5, 277.2)], 15.85, foot=11.25, parapet=0.3, material=BROWN)
    step = b.block([(-113.5, 289.4), (-96.4, 319.8), (-89.9, 316.1), (-106.7, 286.5), (-109.1, 287.9), (-109.5, 287.2)], 16.55, foot=15.8, parapet=0.2, material=BROWN)
    second = b.block([(-66.7, 249.5), (-112.8, 275.5), (-108.8, 282.6), (-111.3, 284.0), (-109.1, 287.9), (-106.7, 286.5), (-84.2, 326.2), (-38.1, 300.1)], 20.3, foot=15.8, parapet=0.35, material=BROWN)

    for wall in main.walls:
        if wall.facing in ("SE", "S") and 6 < wall.width < 7.2 and wall.points[0][0] < -90:
            shaft(wall.cell)  # The dark stair at the south-west corner.
        else:
            decks(wall.cell)
    for wall in west[0].walls + east[0].walls:
        decks(wall.cell, base=1.5)
    for wall in west[1].walls:
        gate(wall, 22.0) if wall.width > 30 and wall.facing in ("SW", "W") else decks(wall.cell)
    for wall in east[1].walls:
        if wall.width > 30 and wall.facing in ("NE", "E"):
            door, rest = wall.cell.cols(3.0, None)
            foot, way, high = cut(door, -4.5, -2.1)
            foot.fill()
            high.fill()
            a, leaf, c = way.cols(0.75, 1.3, None)
            a.fill()
            c.fill()
            leaf.recess(0.2, BEIGE).doors(DARK, SHAFT, leaves=1)
            wall.wall_light(1.4, -2.0, w=0.4, h=0.16, out=0.2, material=DARK)
            decks(rest)
        else:
            decks(wall.cell)
    for block in shafts:
        for wall in block.walls:
            shaft(wall.cell)
    for wall in tower.walls:
        if wall.facing in ("NW", "N") and wall.width > 9:  # The walkway from Craigie Hall lands here, under a tall window.
            a, middle, c = wall.cell.cols(1.73, 4.1, None)
            a.panels(BEIGE, 2.7, 3.0)
            c.panels(BEIGE, 2.7, 3.0)
            foot, way, band, glass, top = cut(middle, 0.72, 3.65, 4.1, 14.6)
            foot.fill()
            way.recess(0.3, BEIGE).fill(BEIGE)
            band.fill()
            glass.recess(0.3, BEIGE).curtain(SHAFT, FRAME, cols=1.35, rows=[1.5 * i for i in range(1, 7)], cap=0.07)
            top.fill()
        elif wall.width > 5:
            wall.cell.panels(BEIGE, 2.7, 3.0)
        else:
            wall.cell.fill()
    for wall in first.walls:
        studios(wall, 1, 11.7, 13.7)
    for wall in step.walls:
        wall.cell.fill()
    for wall in second.walls:
        studios(wall, 2, 16.25 if wall.facing not in ("SW", "W") else 16.8, 18.3)

    for block in b.blocks:
        block.roof(ROOF, coping=BROWN if block in (first, second, step) else "concrete#d0c4ad")
    main.clutter(seed=1, count=4, keep=2)
    first.clutter(seed=2, count=10, keep=3)
    # Saw-tooth roof lights as the City measured them: brown metal to the south, glass to the north.
    b.city_faces(lambda kind, n, f: kind == "roof" and n[1] > 0.7 and n[1] < 0.95 and min(p[1] for p in f) > 20.4, SAW, SAW)
    b.city_faces(lambda kind, n, f: (kind == "wall" or n[1] < 0.7) and max(p[1] for p in f) > 20.9 and min(p[1] for p in f) > 17.5, PANE, PANE)
    for x, z, r in ((-73.0, 316.0, 1.3), (-66.0, 311.5, 1.3), (-58.5, 296.0, 1.5)):  # White round air scoops.
        spot = b.place(x, z, 150, y=20.3)
        spot.column(0, 0, 0, 1.4, r * 0.7, "metal#d9d9d4", sides=16)
        spot.column(0, 0, 1.4, 2.4, r, "metal#d9d9d4", sides=16, top=r * 0.55)
    b.unit(-51.0, 297.0, 3.0, 3.6, 2.0, facing=150, y=20.3, material=SAW)
    b.unit(-50.0, 288.5, 2.0, 5.0, 1.6, facing=60, y=20.3, material=SAW)
    b.unit(-22.5, 288.0, 2.6, 2.6, 1.8, facing=150, y=15.85, material=SAW)
    b.rest()
