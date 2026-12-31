"""The engineering complex: brown stone-and-rib blocks of the 1960s, the glass and fin building of 2016 with its
entrance cube, the dark blue mirror box of CCIT, and ICT with its silver blades."""
import math

from kit import city
from kit.openings import doors_on

BROWN, PALE, STONE, CONCRETE = "precast#a48b7b", "precast#cdb9a6", "precast#8d877f", "precast#bfbcb4"
SILVER, WHITE, DARK, GOLD, PURPLE, RED = "metal#bfc3c8", "metal#e2e5e4", "metal#262c33", "metal#dda62e", "metal#5b5566", "metal#a93a33"
TEAL, SKIRT, BLUE, BLOCK = "glass#5b8a83", "glass#476a66", "glass#1f3d63", "brick#a3917a"
TAN, LIGHT = "gravel#b3a28d", "gravel#d3d3ce"


def seen(wall, u, v):
    """True where nothing hides this spot of the wall."""
    return any(a < u < b and c < v < d for a, b, c, d in wall.b.visible(wall.cell))


def clear(cell, material):
    """Cuts a cell where a neighbouring block starts or ends in front of it, so that windows beside it stay.
    `material` fills what is left of a storey that is half hidden."""
    wall = cell.wall
    wall.material = material
    cuts = [cell.u0]
    for u in sorted({u for a, c, _, _ in wall.b.visible(wall.cell) for u in (a, c)}):
        if cuts[-1] + 0.3 < u < cell.u1 - 0.3:
            cuts.append(u)
    sizes = [c - a for a, c in zip(cuts, cuts[1:])]
    return cell.cols(*sizes, None) if sizes else [cell]


def glass_floors(cell, heights, count, band=0.5, cols=1.5, rows=(), band_colour=DARK, frame=SILVER):
    """Storeys of clear glass with an opaque strip at each floor. Returns what is left above."""
    floors, top = cell.storeys(*heights, count=count)
    for floor in floors:
        strip, pane = floor.rows(band, None)
        strip.fill(band_colour, step=50)
        pane.curtain(TEAL, frame, cols=cols, rows=rows, out=0.06)
    return top


# --- Blocks A to F: rough brown stone sheets between pale ribs that jump half a bay at every storey ---

BASE, COURSE, BAY = 3.7, 4.4, 3.3


def ribs(cell, base=None, share=0.45):
    """`base` is the material of a plain, set-back ground floor; without it the pattern runs to the ground.
    `share` is the chance that a bay has a pair of windows."""
    wall, b, w, left = cell.wall, cell.wall.b, cell.w, cell.u0
    wall.material = base or BROWN
    n = max(1, round(w / BAY))
    s = w / n
    floors, top = cell.storeys(BASE, COURSE, count=4)
    top.fill(BROWN)
    for k, floor in enumerate(floors):
        if k == 0 and base:
            floor.fill(base)
            continue
        joint, sheet = floor.rows(0.12, None)
        joint.fill(DARK if b.level == 0 else BROWN)
        # A public door takes the place of the windows and ribs that it would cut in two.
        doors = [u for u, v in doors_on(wall) if floor.v0 < v + 1 < floor.v1]
        taken = lambda u, half: any(abs(u - d) < 1.25 + half for d in doors)
        # Neighbouring half bays without a window are one sheet.
        windows = set()
        for i in range(n):
            pick = b.chance(wall.points[0][0], left + i * 7.3, k)
            windows |= {2 * i, 2 * i + 1} if pick < share else {2 * i + 1} if pick < share + 0.12 else set()
        windows = {j for j in windows if not taken(left + (j + 0.5) * s / 2, 0.55)}
        row, blank = [], 0
        for j in range(2 * n):
            if j in windows:
                row += [(blank * s / 2, False)] if blank else []
                row, blank = row + [(s / 2, True)], 0
            else:
                blank += 1
        row += [(blank * s / 2, False)] if blank else []
        for part, (_, glazed) in zip(sheet.cols(*[r[0] for r in row]), row):
            if glazed and b.level < 2:
                part.hole(1.0, 2.35, 1.0, BROWN).recess(0.16, DARK).window(TEAL, DARK, bar=0.07, inset=0.03)
            else:
                part.fill(BROWN, dirt=(0.1, 0.5))
                if glazed and seen(wall, (part.u0 + part.u1) / 2, part.v0 + 2):
                    u = (part.u0 + part.u1) / 2
                    wall.sheet(u - 0.5, u + 0.5, part.v0 + 1, part.v0 + 3.35, 0.06, TEAL)
        if b.level < 2:
            for i in range(n + 1):
                u = left + (i + (0.5 if k % 2 == 0 else 0.0)) * s
                if u > left + w - 0.1:
                    continue
                u = max(u, left + 0.16)
                if taken(u, 0.15):
                    continue
                if seen(wall, u, floor.v0 + 0.5) and seen(wall, u, floor.v1 - 0.5):
                    rib(wall, u, floor.v0 - 0.3, floor.v1 + 0.02)
                    if k == 3:
                        stub = min(u + s / 2, left + w - 0.16)
                        rib(wall, stub, floor.v1 - 0.95, wall.top - 0.05, 0.42)


def rib(wall, u, v0, v1, depth=0.34):
    section = [(u - 0.15, 0.0), (u - 0.11, depth), (u + 0.11, depth), (u + 0.15, 0.0)]
    near = wall.b.level == 0
    wall.post(v0, v1, section, PALE, 0.0, 0.3, wall.b.chance(u, v0), top=near, bottom=near)


def vent(wall, u0, u1, v0, v1, slats=8):
    """A framed wall louvre with sloping blades."""
    if wall.b.level:
        return wall.sheet(u0, u1, v0, v1, 0.05, WHITE, body=False)
    wall.sheet(u0, u1, v0, v1, 0.025, DARK, body=False)
    for a, c, e, f in ((u0, u1, v0, v0 + 0.06), (u0, u1, v1 - 0.06, v1), (u0, u0 + 0.06, v0, v1), (u1 - 0.06, u1, v0, v1)):
        wall.box(a, c, e, f, 0.0, 0.07, WHITE)
    step = (v1 - v0 - 0.12) / slats
    for i in range(slats):
        v = v0 + 0.06 + i * step
        wall.run(u0 + 0.06, u1 - 0.06, [(v + 0.02, 0.06), (v + step * 0.75, 0.015)], WHITE, dirt=0.3)


def blank(cell, w=3.0, h=4.4):
    cell.panels(PALE, w, h, gap=0.02)


def old_blocks(b, at):
    a, bb, de, f = at(-150, -240, 16.9), at(-150, -305, 16.8), at(-240, -290, 16.9), at(-250, -155, 17.0)
    # Block A: blank towards the plaza, ribs towards ICT.
    for wall in a.side("E"):
        ribs(wall.cell)
    for wall in a.side("S", "W"):
        blank(wall.cell)
    stair = at(-160, -226, 21.1)
    wall = max(stair.side("S"), key=lambda w: w.width)
    for other in stair.walls:
        if other is not wall:
            other.cell.fill(PALE)
    blank(wall.cell, 2.8, 5.0)
    wall.sign("SCHULICH", 5.2, 17.6, 0.75, DARK, d=0.02, bold=False)
    wall.sign("School of Engineering", 5.2, 16.8, 0.37, DARK, d=0.02, bold=False)
    vent(wall, 4.3, 5.5, 6.2, 7.5)
    # Block B: ribs on a concrete base to the north, one row of four small windows to the east.
    for wall in [w for w in bb.side("N") if w.width > 30]:
        free, link, low = wall.cell.cols(17.9, 11.3, None)
        for part in (free, link, low):
            ribs(part, base=STONE, share=0.55)
    for wall in [w for w in bb.side("E") if w.width > 20]:
        low, row, high = wall.cell.rows(9.4 - wall.cell.v0, 1.8, None)
        blank(low)
        left, four, right = row.cols(9.0, 5.6, None)
        blank(left)
        four.openings(1.4, 0.75, 1.8, 0.0, TEAL, DARK, recess=0.18, bar=0.06)
        blank(right)
        blank(high, h=2.4)
        wall.sign("SCHULICH", wall.width - 7.0, 14.6, 0.7, DARK, d=0.02, bold=False)
        wall.sign("School of Engineering", wall.width - 7.0, 13.9, 0.345, DARK, d=0.02, bold=False)
    # Block D and the long Block E share one shape.
    for wall in de.walls:
        x, z = wall.points[0]
        if x < -254 or (wall.facing == "N" and z < -290):
            ribs(wall.cell)
        elif z > -215 and wall.facing in "EW" and wall.width > 30:
            new_cladding(wall)
        elif wall.facing == "E" and z > -221:
            blank(wall.cell)
    # The blank pier and the glass link between Block E and the 2016 building.
    for wall in at(-219, -216, 18.8).side("E"):
        if wall.points[0][1] > -215:
            blank(wall.cell, 3.0, 5.0)
        else:
            glass_floors(wall.cell, (4.6,), 4, band=0.9, cols=1.45, rows=(1.4, 2.8), frame=DARK).fill(DARK)
    # Block F: two dark slots beside the stair towards the lawn, ribs on the other sides.
    for wall in f.walls:
        x, z = wall.points[0]
        if wall.facing == "E" and x > -211:
            if wall.width > 10:
                panel, slot = wall.cell.cols(None, 0.9)
            elif wall.width > 7:
                slot, panel = wall.cell.cols(0.9, None)
            else:
                panel, slot = wall.cell, None
            blank(panel, 2.7, 8.5)
            if slot:
                shaft, cap = slot.rows(None, 1.0)
                shaft.recess(0.6, DARK).fill(DARK)
                cap.fill(PALE)
        elif wall.width > 7 and (wall.facing == "S" and z > -153 or wall.facing == "W" and x < -264 or wall.facing == "N" and z < -173):
            ribs(wall.cell)
        elif x < -264 or x > -211:
            blank(wall.cell)
    # A rim stands round the roof room of Block F. Their outer faces are the same, so only the rim's are drawn.
    for wall in at(-250, -161, 20.5).walls:
        wall.cell.used = wall.facing != "E"
        if wall.facing == "E":
            wall.cell.fill(PALE)
    for x, z, top in ((-230, -180, 20.6), (-230, -165, 22.7), (-250, -165.1, 21.6), (-160, -233, 19.9)):
        plant = at(x, z, top)
        for wall in plant.walls:
            wall.cell.panels(PALE, 1.6, 7.0, gap=0.05)
    # The stair head beside that room, with its steep west side.
    head = lambda f: all(-264.7 < p[0] < -259.5 and 20.5 < p[1] < 23.7 and -167.7 < p[2] < -162.9 for p in f)
    b.city_faces(lambda kind, n, f: head(f) and kind == "wall", PALE, PALE)
    # Its slope in strips, so that the shade at the foot stays there.
    foot, end, ridge, back = next(f for f in b.faces if head(f) and 0.3 < city.newell(f)[0][1] < 0.95)
    strips = [[tuple(p[k] + (q[k] - p[k]) * t for k in range(3)) for p, q in ((foot, back), (end, ridge))] for t in (0, 0.12, 0.3, 0.7, 1)]
    for (a, c), (d, e) in zip(strips, strips[1:]):
        b.mesh.face(PALE, (a, c, e, d), [(p[2], p[1] * 1.4) for p in (a, c, e, d)], 0, 0.2, 0.5, None, True)
    b.city_faces(lambda kind, n, f: head(f) and n[1] > 0.95, TAN, PALE)
    # Lecture theatres and cafe between D and E: a sawtooth of blank panels and tall glass.
    for wall in at(-240, -245, 13.4).walls:
        if wall.facing == "NW":
            low, pane, top = wall.cell.rows(2.6 - wall.bottom, 6.4, None)
            low.fill(STONE)
            pane.curtain(TEAL, DARK, cols=1.5, rows=(2.4,))
            top.panels(PALE, 2.4, 4.0, gap=0.02)
        elif wall.facing == "SW":
            blank(wall.cell, 2.4, 3.6)
    # Workshop with its sawtooth west side.
    for wall in at(-190, -340, 4.0).walls:
        if wall.width > 7 and wall.facing in ("NW", "N"):
            low, row, top = wall.cell.rows(1.2 - wall.bottom, 1.5, None)
            low.fill(BROWN)
            row.openings(2.4, 1.6, 1.5, 0.0, TEAL, DARK, recess=0.15)
            top.fill(PALE)
        elif wall.facing in ("SW", "W"):
            wall.cell.panels(BROWN, 2.0, 5.0, gap=0.03)


def new_cladding(wall):
    """Guess: Block E was stripped for new cladding in 2019 and no photo shows the result.
    Smooth pale panels with the windows of the old wall in regular pairs."""
    floors, top = wall.storeys(BASE, COURSE, count=4)
    top.fill(SILVER)
    for floor in floors:
        low, row = floor.rows(0.9, None)
        low.panels(PALE, 1.65, 0.9, gap=0.02)
        row.openings(3.3, 1.15, 2.4, 0.0, TEAL, DARK, per_bay=2, recess=0.18, bar=0.06)


# --- The 2016 building ---

FLOORS = (4.6, 4.45)


def finned(cell, spacing=1.2, depth=0.45, count=5):
    """Glass from floor to floor behind upright silver fins that run past every storey."""
    wall, b = cell.wall, cell.wall.b
    u0, u1 = cell.u0, cell.u1
    for part in clear(cell, TEAL):
        floors, top = part.storeys(*FLOORS, count=count)
        top.fill(WHITE, step=50)
        for floor in floors:
            strip, pane = floor.rows(0.45, None)
            strip.fill(DARK, step=50)
            if b.level < 2:
                for bay in pane.bays(spacing * 3):
                    bay.window(TEAL, DARK, cols=1, rows=(2, 1), bar=0.05, inset=0)
            else:
                pane.glass(TEAL)
    n = round((u1 - u0) / spacing)
    v1 = wall.top - 0.15
    for i in range(0, n + 1, 1 if b.level < 2 else 4):
        u = min(max(u0 + (u1 - u0) * i / n, u0 + 0.06), u1 - 0.06)
        open_at = [d for a, c, _, d in b.visible(wall.cell) if a <= u <= c]
        low = [c for a, e, c, _ in b.visible(wall.cell) if a <= u <= e]
        if not open_at:
            continue
        v0 = max(min(low), 0.15)
        if b.level == 0:
            wall.post(v0, v1, [(u - 0.06, 0), (u - 0.06, depth), (u + 0.06, depth), (u + 0.06, 0)], SILVER, 0.0, 0.2, b.chance(u), top=True, bottom=True)
        else:
            wall.post(v0, v1, [(u - 0.05, 0), (u, depth), (u + 0.05, 0)], SILVER)


def cube(b, at):
    """The entrance: a glass box three panes high over a set-back lobby, white slanting columns behind the glass."""
    box = at(-172, -225, 18.5)
    box.material = PALE
    floor, lobby, top = 4.0, 3.9, 0.45
    # The white edge under the box, thinner at its foot.
    for out, low, high in ((0.12, 0.02, 0.09), (0.2, 0.09, 0.28)):
        b.slab(wider(box.outline, out), floor + lobby + low, floor + lobby + high, WHITE)
    for wall in box.side("S", "E", "W"):
        south, west = wall.facing == "S", wall.facing == "W"
        shown, *behind = clear(wall.cell, PALE)
        for part in behind:
            part.fill()
        low, hall, edge, box_, cap = shown.rows(floor - wall.bottom, lobby, 0.3, None, top + 0.5)
        cap.fill(WHITE)
        edge.fill(WHITE)
        columns = round(shown.w / 2.55)
        if west:
            # The ground falls one storey here, and the glass follows it.
            stone, steps, glazed = low.rows(0.2 - wall.bottom, 0.3, None)
            stone.fill(STONE)
            steps.fill(DARK)
            glazed.window(TEAL, DARK, cols=columns, rows=2, bar=0.05, inset=0)
            hall.window(TEAL, DARK, cols=columns, rows=2, bar=0.05, inset=0)
        else:
            low.fill(STONE)
            if south:
                # The ground drops away at the west corner.
                wall.sheet(0, wall.width, 1.5, wall.bottom, 0.0, STONE)
                side, entrance, other = hall.cols(1.0, None, 1.0)
                for part in (side, other):
                    part.window(TEAL, SILVER, cols=1, rows=(2.5, 1.4))
                doors(entrance)
            else:
                hall.curtain(TEAL, SILVER, cols=1.8, rows=(2.5,), out=0.05)
        # The floor of the box shows as a denser strip of glass, held by pairs of round fixings.
        skirt, panes = box_.rows(0.8, None)
        skirt.window(SKIRT, DARK, cols=columns, bar=0.05, inset=0)
        panes.window(TEAL, DARK, cols=columns, rows=(2.6, 3.4, 3.4), bar=0.05, inset=0)
        for i in range(columns + 1) if b.level == 0 else ():
            for side in (-0.11, 0.11):
                u = skirt.u0 + skirt.w * i / columns + side
                if skirt.u0 < u < skirt.u1:
                    wall.column(u, 0.02, skirt.v0 + 0.22, skirt.v0 + 0.29, 0.035, SILVER, 6)
        # The columns, faint through the glass.
        v0, v1 = floor + lobby + 0.4, box.top
        spans = [(0.05, 0.42), (0.55, 0.42), (0.6, 0.95)] if west else [(0.12, 0.62), (0.95, 0.62)]
        for a, c in spans if b.level < 2 else []:
            bar(wall, a * shown.w, c * shown.w, v0, v1)
        if west:
            bar(wall, 0.45 * wall.width, 0.75 * wall.width, 0.6, floor + lobby)
            bar(wall, 0.8 * wall.width, 0.5 * wall.width, 0.6, floor + lobby)
        if south:
            for text, v, size in (("Canadian Natural Resources Limited", 9.75, 0.34), ("Engineering Complex", 9.2, 0.34), ("Schulich School of Engineering", 8.72, 0.24)):
                wall.sign(text, 0.45, v, size, WHITE, d=0.03, depth=0.02)
            for i in range(4):
                wall.light(1.4 + i * 2.5, floor + lobby - 0.03, -0.7, 0.5, 0.5)
            if b.level < 2:
                wall.box(0.2, 0.32, 9.72, 10.12, 0.0, 0.03, RED)
            if b.level == 0:
                # Beside the doors: a post with the opener button, a number plate and a notice.
                u = shown.w - 0.45
                foot = wall.ground(u, 0.6)
                wall.box(u - 0.08, u + 0.08, foot, foot + 1.1, 0.5, 0.66, SILVER, back=True)
                wall.box(u - 0.05, u + 0.05, foot + 0.86, foot + 0.96, 0.66, 0.685, DARK)
                wall.box(u - 0.3, u + 0.25, floor + 2.55, floor + 2.75, 0.0, 0.03, DARK)
                wall.box(u - 0.2, u + 0.1, floor + 1.3, floor + 1.7, 0.0, 0.03, DARK)


def wider(outline, out):
    """The outline moved outwards by `out` metres."""
    points = []
    for (ax, az), (bx, bz), (cx, cz) in zip(outline[-1:] + outline[:-1], outline, outline[1:] + outline[:1]):
        (ux, uz), (vx, vz) = [((qx - px) / math.dist((px, pz), (qx, qz)), (qz - pz) / math.dist((px, pz), (qx, qz))) for (px, pz), (qx, qz) in (((ax, az), (bx, bz)), ((bx, bz), (cx, cz)))]
        k = out / (1 + ux * vx + uz * vz)
        points.append((bx - (uz + vz) * k, bz + (ux + vx) * k))
    return points


def bar(wall, ua, ub, v0, v1, half=0.2):
    """A slanting steel column just behind the glass."""
    if wall.b.level < 2:
        wall.plate([(ua - half, v0, 0.03), (ua + half, v0, 0.03), (ub + half, v1, 0.03), (ub - half, v1, 0.03)], "glass#a9c4bf")


def doors(cell):
    inner = cell.recess(1.3, WHITE)
    cell.wall.plate([(cell.u0, cell.v0 + 0.03, 0.0), (cell.u1, cell.v0 + 0.03, 0.0), (cell.u1, cell.v0 + 0.03, -1.3), (cell.u0, cell.v0 + 0.03, -1.3)], CONCRETE)
    for pair in inner.cols("1x", "1x", "1x", "1x"):
        pair.doors(SILVER, TEAL)


def new_building(b, at):
    main = at(-222, -300, 22.3)
    for wall in main.walls:
        if wall.width < 7:
            finned(wall.cell)
        else:
            finned(wall.cell)
    cube(b, at)
    # Rooftop: a gold plant room to the south, a white one to the north, and the sloping atrium glass between them.
    for x, z, top, colour in ((-200, -250, 30.5, GOLD), (-190, -297, 29.4, WHITE)):
        room = at(x, z, top)
        room.material = colour
        for wall in room.walls:
            if wall.width > 30:
                left, vent, right = wall.cell.cols("3x", "2x", "2x")
                left.fins(colour, 0.6, 0.06, 0.05, back=colour)
                right.fins(colour, 0.6, 0.06, 0.05, back=colour)
                low, grille, high = vent.rows(main.top + 0.6 - wall.bottom, 1.9, None)
                low.fill(colour)
                grille.louvres("metal#8c8468" if colour == GOLD else "metal#9a9fa2", pitch=0.2)
                high.fins(colour, 0.6, 0.06, 0.05, back=colour)
            else:
                wall.cell.fins(colour, 0.6, 0.06, 0.05, back=colour)
        room.roof(LIGHT, coping=colour)
    atrium = at(-195, -282, 26.6)
    atrium.material = TEAL
    for wall in atrium.walls:
        low, pane = wall.cell.rows(main.top + 0.3 - wall.bottom, None)
        low.fill(WHITE)
        pane.curtain(TEAL, WHITE, cols=1.5, out=0.05)
    atrium.roof("glass#6d97a6", coping=WHITE)
    for i in range(1, 30 if b.level == 0 else 0):
        x = -217.5 + 45.8 * i / 30
        b.tube([(x, b.ground + 26.7, -288), (x, b.ground + 26.7, -276.2)], 0.05, WHITE, 4)
    main.roof(LIGHT, coping=WHITE)
    # Solar panels on the gold plant room.
    if b.level < 2:
        for i in range(7):
            for j in range(3):
                spot = b.place(-196 + i * 2.9, -246 - j * 4.2, "S")
                spot.plate([(-1.3, 0.25, 0.9), (1.3, 0.25, 0.9), (1.3, 1.1, -0.9), (-1.3, 1.1, -0.9)], "metal#1f3d63", both=True)
    b.unit(-180, -256, 3.2, 5.0, 2.2)
    b.unit(-214, -252, 3.2, 5.0, 2.2)


def north_theatre(b, at, base):
    """The lecture theatre at the north end: a glass box on a set-back dark base, fins across its north face."""
    hall = at(-160, -350, 9.3)
    foot, inner = hall.foot, base.walls
    for wall in inner:
        wall.cell.fill(BLOCK if wall.facing == "N" else STONE)
    hall.soffit(WHITE)
    for wall in hall.walls:
        body, cap = wall.cell.rows(None, 0.4)
        cap.fill(WHITE)
        if wall.facing == "N":
            body.glass(TEAL)
            n = 36 if b.level < 2 else 12
            for i in range(n + 1):
                u = 0.05 + (wall.width - 0.1) * i / n
                section = [(u - 0.05, 0), (u - 0.05, 0.4), (u + 0.05, 0.4), (u + 0.05, 0)] if b.level == 0 else [(u - 0.05, 0), (u, 0.4), (u + 0.05, 0)]
                wall.post(foot, wall.top - 0.1, section, SILVER, top=b.level == 0, bottom=b.level == 0)
        else:
            body.curtain(TEAL, SILVER, cols=1.8, rows=(3.8,), out=0.28, cap=0.08)
    hall.roof(LIGHT, coping=WHITE)
    link = at(-170, -325, 7.7)
    link.material = TEAL
    for wall in link.walls:
        low, pane, cap = wall.cell.rows(0.2 - wall.bottom, None, 0.8)
        low.fill(STONE)
        pane.curtain(TEAL, DARK, cols=1.5, rows=(2.6, 5.0))
        cap.fill(DARK)
    link.roof(LIGHT, coping=DARK)


# --- CCIT ---

def mirror(cell, first=0.0):
    """Dark blue mirror glass with thin bright lines, a wider one at every floor."""
    wall, b = cell.wall, cell.wall.b
    u0, u1 = cell.u0, cell.u1
    for part in clear(cell, BLUE):
        low, pane = part.rows(first - part.v0, None)
        low.fill(STONE)
        floors = pane.lines(4.4)
        for floor in floors:
            line, *rows = floor.rows(0.32, None, None, None)
            line.fill(WHITE, step=50)
            for row in rows:
                for bay in row.bays(4.5) if b.level < 2 else [row]:
                    bay.glass(BLUE)
    for floor in floors:
        for v in (floor.v0 + 0.32 + (floor.h - 0.32) * t / 3 for t in (1, 2)) if b.level < 2 else []:
            if seen(wall, (u0 + u1) / 2, v):
                wall.run(u0, u1, [(v - 0.05, 0), (v - 0.05, 0.05), (v + 0.05, 0.05), (v + 0.05, 0)], WHITE)
    if b.level == 0:
        n = round((u1 - u0) / 1.5)
        for i in range(1, n):
            u = u0 + (u1 - u0) * i / n
            if seen(wall, u, floors[0].v0 + 1):
                wall.post(floors[0].v0, floors[-1].v1, [(u - 0.015, 0), (u - 0.015, 0.025), (u + 0.015, 0.025), (u + 0.015, 0)], DARK)


def ccit(b, at):
    east, west, plant = at(-313, -245, 17.5), at(-331, -240, 17.5), at(-322, -245, 22.4)
    for wall in east.side("E", "S", "N"):
        mirror(wall.cell, 1.2)
    for wall in west.side("W", "N"):
        mirror(wall.cell, 1.0)
    for wall in west.side("S"):
        slot, panel = wall.cell.cols(0.9, None)
        slot.louvres(DARK, pitch=0.3)
        panel.panels(SILVER, 2.6, 1.5, gap=0.02)
    plant.material = SILVER
    for wall in plant.walls:
        if wall.facing == "S" and wall.width > 9:
            left, middle, right = wall.cell.cols(2.2, 7.4, None)
            left.panels(SILVER, 2.2, 1.5, gap=0.02)
            right.panels(SILVER, 1.0, 1.5, gap=0.02)
            low, big, high = middle.rows(7.2 - wall.bottom, 6.6, None)
            low.panels(SILVER, 2.4, 1.5, gap=0.02)
            big.recess(0.12, DARK).window(BLUE, WHITE, cols=1, rows=5, bar=0.1, inset=0)
            body, vent, cap = high.rows(None, 0.9, 1.2)
            body.panels(SILVER, 2.4, 1.5, gap=0.02)
            vent.louvres("metal#8f959a")
            cap.panels(SILVER, 2.4, 1.2, gap=0.02)
        elif wall.width > 3:
            body, vent, cap = wall.cell.rows(None, 0.9, 1.2)
            body.panels(SILVER, 3.0, 1.5, gap=0.02)
            vent.louvres("metal#8f959a")
            cap.fill(SILVER)
        else:
            wall.cell.fill()
    for wall in west.side("E", "NE", "SE") + east.side("W", "NW", "SW"):
        wall.cell.fill(SILVER)
    for x, z, top in ((-315, -295, 17.5), (-285, -285, 11.1)):
        part = at(x, z, top)
        part.material = SILVER
        for wall in part.walls:
            if wall.width < 6:
                wall.cell.fill()
                continue
            floors, rest = wall.storeys(5.0, 4.4)
            rest.panels(SILVER, 3.0, 1.5, gap=0.02)
            for floor in floors:
                low, row, high = floor.rows(1.1, 1.8, None)
                low.panels(SILVER, 3.0, 1.1, gap=0.02)
                row.openings(6.0, 5.4, 1.8, 0.0, BLUE, WHITE, recess=0.1, cols=4, bar=0.05, inset=0)
                high.panels(SILVER, 3.0, 1.5, gap=0.02)
    # South entrance: a smooth white box up a flight of steps, with dark red railings and a ramp to the west.
    floor = 0.55
    front = max((w for w in plant.side("S") if w.points[0][1] > -230), key=lambda w: w.width)
    left, right = 1.9, front.width - 0.3
    front.run(left, right, [(-1.5, 0.05), (-1.5, 1.8), (floor, 1.8)], WHITE)
    door = left + 1.9, right - 2.8
    for u0, u1, v0 in ((left, door[0], floor), (door[1], right, floor), (*door, floor + 3.0)):
        front.box(u0, u1, v0, 7.0, 0.0, 1.8, WHITE, bevel=0.02)
    if b.level < 2:
        front.plate([(door[0], floor, 0.75), (door[1], floor, 0.75), (door[1], floor + 3.0, 0.75), (door[0], floor + 3.0, 0.75)], BLUE)
        for t in (0, 0.33, 0.67, 1):
            u = door[0] + (door[1] - door[0] - 0.07) * t
            front.box(u, u + 0.07, floor, floor + 3.0, 0.75, 0.83, SILVER)
        front.box(*door, floor + 2.3, floor + 2.38, 0.75, 0.83, SILVER)
    if b.level == 0:
        for v in (1.6, 3.1, 5.0, 6.0):
            for u0, u1 in ((left, right),) if v > floor + 3 else ((left, door[0]), (door[1], right)):
                front.sheet(u0, u1, v, v + 0.02, 1.825, DARK, body=False)
        for u in [left + 1.5 * i for i in range(1, 6)]:
            front.sheet(u, u + 0.02, floor + 3.05 if door[0] < u < door[1] else floor, 7.0, 1.825, DARK, body=False)
        # Door leaves in the middle: rails, stiles and pull bars.
        a, c = (door[0] + (door[1] - door[0]) * t for t in (0.33, 0.67))
        m = (a + c) / 2 + 0.035
        front.box(a, c + 0.07, floor, floor + 0.25, 0.75, 0.81, SILVER)
        front.box(m - 0.1, m + 0.1, floor + 0.25, floor + 2.3, 0.75, 0.81, SILVER)
        for u in (m - 0.07, m + 0.07):
            front.tube([(u, floor + 0.85, 0.81), (u, floor + 0.85, 0.88), (u, floor + 1.4, 0.88), (u, floor + 1.4, 0.81)], 0.014, SILVER, 5)
        # Right of the doors: a small deep window, two round vents above it and an entry panel.
        u = door[1] + 1.35
        front.sheet(u, u + 0.42, floor + 1.35, floor + 2.25, 1.825, BLUE, body=False)
        for a, c, e, f in ((u - 0.05, u, 1.3, 2.3), (u + 0.42, u + 0.47, 1.3, 2.3), (u, u + 0.42, 1.3, 1.35), (u, u + 0.42, 2.25, 2.3)):
            front.box(a, c, floor + e, floor + f, 1.8, 1.84, SILVER)
        for a in (u - 0.55, u - 0.3):
            front.column(a, 1.8, floor + 3.3, floor + 3.42, 0.06, DARK, 8)
        front.box(door[1] + 0.35, door[1] + 0.75, floor + 0.75, floor + 1.05, 1.8, 1.86, SILVER)
        front.box(door[1] + 0.4, door[1] + 0.7, floor + 0.8, floor + 1.0, 1.86, 1.885, DARK)
    front.box(left, right, -1.4, floor, 1.8, 4.2, STONE)
    stair = left + 1.4, right - 1.6
    front.steps(*stair, floor, 9, 4.2, STONE)
    for u in stair:
        front.railing([(u, floor, 4.2), (u, floor - 1.48, 7.1)], RED, infill="bars")
    front.railing([(right - 0.1, floor, 1.9), (right - 0.1, floor, 4.1), (stair[1], floor, 4.1)], RED, infill="bars")
    end = left - 13.0
    foot = front.ground(end, 5.0) + 0.03
    front.plate([(end, foot, 5.4), (left, floor, 5.4), (left, floor, 3.9), (end, foot, 3.9)], STONE)
    front.plate([(end, -1.6, 5.4), (left, -1.6, 5.4), (left, floor, 5.4), (end, foot, 5.4)], STONE)
    front.plate([(left, -1.6, 5.4), (left, -1.6, 4.2), (left, floor, 4.2), (left, floor, 5.4)], STONE)
    front.railing([(end, foot, 5.35), (left, floor, 5.35), (stair[0], floor, 4.15)], RED, infill="bars")


# --- ICT ---

LOBBY, STOREY, FIRST = 4.7, 3.85, 1.0


def bands(floor):
    """One storey from the dark ledge up: purple strip, silver strip, windows."""
    purple, silver, glazed, ledge = floor.rows(0.5, 0.95, None, 0.08)
    if floor.wall.b.level == 0:
        for i, part in enumerate(silver.rows(0.29, 0.04, 0.29, 0.04, None)):
            part.fill(WHITE if i % 2 else "glass#9db3bd", step=50)
        ledge.raised(0.12, DARK).fill(DARK, step=50)
    else:
        silver.fill("glass#9db3bd")
        ledge.fill(DARK)
    purple.fill(PURPLE, step=50)
    return glazed


def office_floor(floor):
    """Bays of a pale panel, a slim pane over a small red opening window, and a wide pane."""
    glazed, level = bands(floor), floor.wall.b.level
    if level == 2:
        return glazed.fill(TEAL)
    for bay in glazed.bays(3.2):
        panel, slim, wide = bay.cols(0.95, 0.7, None)
        panel.fill(WHITE, step=50)
        if level:
            slim.glass(TEAL)
        else:
            vent, pane = slim.rows(0.68, None)
            vent.window(TEAL, RED, bar=0.07, inset=0.02)
            pane.glass(TEAL)
        wide.glass(TEAL)


def ict_storeys(cell, fill, count=7):
    """The upper storeys of one side. Returns (what is below them, what is above)."""
    low, body, top = cell.rows(FIRST + LOBBY - cell.v0, STOREY * count, None)
    for floor in body.rows(*[STOREY] * count):
        fill(floor)
    return low, top


def mullions(wall, us, v0, v1, material=WHITE):
    if wall.b.level == 0:
        for u in us:
            if seen(wall, u, (v0 + v1) / 2) and seen(wall, u, v0 + 0.5):
                wall.post(v0, v1, [(u - 0.03, 0), (u - 0.03, 0.06), (u + 0.03, 0.06), (u + 0.03, 0)], material)


def stair_glass(floor):
    glazed = bands(floor)
    glazed.glass(TEAL)


def glass_bay(cell, ground=False, count=7):
    """A glass bay at the end of ICT. With `ground` it runs down to the lawn, otherwise it hangs over the base."""
    wall, u0, u1 = cell.wall, cell.u0, cell.u1
    v0 = FIRST + 0.2 if ground else FIRST + LOBBY
    for part in clear(cell, TEAL):
        low, top = ict_storeys(part, stair_glass, count)
        top.fill(WHITE)
        if ground:
            foot, pane = low.rows(FIRST + 0.15 - low.v0, None)
            foot.fill(STONE)
            pane.curtain(TEAL, WHITE, cols=1.2, rows=(1.5, 3.0), out=0.06)
        else:
            low.panels(SILVER, 1.6, 2.4, gap=0.02)
    wall.material = SILVER
    v1 = v0 + STOREY * count + (LOBBY if ground else 0)
    n = max(1, round((u1 - u0) / 1.25))
    mullions(wall, [min(max(u0 + (u1 - u0) * i / n, u0 + 0.03), u1 - 0.03) for i in range(n + 1)], v0, v1)


def blade(cell):
    cell.panels(SILVER, 1.4, STOREY / 2, gap=0.025)


def long_side(b, wall, cut, open_part):
    """East or west side: `cut` is where the lecture hall in front begins or ends, `open_part` which half stands free."""
    parts = wall.cell.cols(cut, None)
    for i, part in enumerate(parts):
        u0, u1 = part.u0, part.u1
        low, top = ict_storeys(part, office_floor)
        top.fill(WHITE)
        n = round((u1 - u0) / 3.2)
        s = (u1 - u0) / n
        mullions(wall, [u0 + j * s + x for j in range(n) for x in (0.0 if j else 0.03, 0.95, 1.65)], FIRST + LOBBY, wall.top - 0.4)
        if i != open_part:
            low.fill(SILVER)
            continue
        # The ground floor stands back behind round columns.
        edge, hall, end = low.cols(1.6 if i else 2.2, None, 2.2 if i else 1.6)
        edge.fill(SILVER)
        end.fill(SILVER)
        foot, pane = hall.rows(FIRST + 0.1 - hall.v0, None)
        foot.fill(STONE)
        inner = pane.recess(1.5, WHITE)
        v = pane.v0 + 0.03
        wall.plate([(pane.u0, v, 0.0), (pane.u1, v, 0.0), (pane.u1, v, -1.5), (pane.u0, v, -1.5)], CONCRETE)
        if wall.facing == "W":
            side, entrance = inner.cols(None, 5.4)
            left, right = entrance.rows(2.9, None)
            for k, part in enumerate(left.cols(None, 1.9, 0.5, 1.9, None)):
                part.doors(WHITE, TEAL) if k % 2 else part.glass(TEAL)
            right.curtain(TEAL, WHITE, cols=1.8, out=0.05)
            wall.sign("856", u1 - 4.7, FIRST + 3.61, 0.2, WHITE, d=-1.36, depth=0.02, align="CENTER")
            wall.sign("Campus Place", u1 - 4.7, FIRST + 3.35, 0.2, WHITE, d=-1.36, depth=0.02, align="CENTER")
            wall.sign("ICT", u1 - 4.7, FIRST + 3.11, 0.18, WHITE, d=-1.36, depth=0.02, align="CENTER")
        else:
            side = inner
        side.curtain(TEAL, WHITE, cols=1.2, rows=(1.4, 2.8), out=0.12, plate=True)
        m = 3
        for j in range(m):
            u = u0 + (u1 - u0) * (j + 0.5) / m
            wall.column(u, -0.55, FIRST - 0.4, FIRST + LOBBY, 0.34, CONCRETE)
            if b.level == 0:
                wall.column(u, -0.55, FIRST - 0.4, FIRST + 0.14, 0.38, CONCRETE)
                wall.column(u, -0.55, FIRST + 2.4, FIRST + 2.42, 0.345, DARK)
        n = round((u1 - u0 - 4) / 2.4)
        for j in range(n + 1):
            wall.light(u0 + 2.4 + (u1 - u0 - 4.8) * j / n, FIRST + LOBBY - 0.03, -0.95, 0.22, 0.22)


def slanted(b, outline, foot, inner, outer):
    """An upright slab whose top edge climbs from `inner` to `outer`, both (z, height)."""
    (za, ha), (zb, hb) = inner, outer
    top = lambda z: ha + (hb - ha) * (z - za) / (zb - za)
    for (ax, az), (cx, cz) in zip(outline, outline[1:] + outline[:1]):
        w, low, high = math.dist((ax, az), (cx, cz)), top(az), top(cz)
        b.mesh.face(SILVER, [(ax, b.ground + foot, az), (cx, b.ground + foot, cz), (cx, b.ground + high, cz), (ax, b.ground + low, az)],
                    [(0, foot), (w, foot), (w, high), (0, low)], 0, 0.2)
    for t in b.triangulate([(x, -z) for x, z in outline]):
        b.mesh.face(SILVER, [(outline[i][0], b.ground + top(outline[i][1]), outline[i][1]) for i in t], [outline[i] for i in t], 0, 0.2)


def ict(b, at):
    east, west, spine = at(-70, -250, 32.5), at(-95, -250, 32.5), at(-84, -250, 38.2)
    for block in (east, west, spine, at(-77, -280.5, 36.6), at(-99, -229, 37.1), at(-90, -214, 36.5), at(-120, -275, 12.1), at(-50, -235, 7.6)):
        block.material = SILVER
    at(-22, -238, 4.0).material = TEAL
    for block in (east, west):
        for wall in block.walls:
            f, w = wall.facing, wall.width
            x, z = wall.points[0]
            north = z < -250
            if w > 30 and f in "EW" and (x < -100 or x > -66):
                long_side(b, wall, 16.9 if f == "W" else 24.0, 1)
            elif f in "NS":
                corner = max(abs(x + 83.5), abs(wall.points[1][0] + 83.5)) > 18
                if corner:
                    blade(wall.cell)
                else:
                    glass_bay(wall.cell, ground=not north)
            elif w > 1.2:
                # Short returns: glass at the outer corner, silver panels further in.
                outer = min(w - 0.4, 1.5)
                if (f == "W") == north:
                    pane, panel = wall.cell.cols(outer, None)
                else:
                    panel, pane = wall.cell.cols(None, outer)
                blade(panel)
                glass_bay(pane, ground=not north)
        block.roof("gravel#a9abab", coping=DARK)
    for wall in spine.walls:
        if wall.facing == "S" and wall.points[0][1] > -230:
            pane, panel = wall.cell.cols(4.7, None)
            glass_bay(pane, ground=True, count=8)
            blade(panel)
        else:
            low, vent, cap = wall.cell.rows(None, 1.3, 1.6)
            low.panels(SILVER, 1.6, STOREY / 2, gap=0.025)
            cap.panels(SILVER, 1.6, 1.6, gap=0.025)
            if wall.width > 40:
                for i, part in enumerate(vent.bays(7)):
                    part.louvres("metal#7d8387", pitch=0.18) if i % 3 == 1 else part.fill(SILVER)
            else:
                vent.panels(SILVER, 1.6, 1.3, gap=0.025)
    spine.roof("gravel#a9abab", coping=SILVER)
    # Glass stair tower at the north end.
    for wall in at(-77, -280.5, 36.6).side("N", "E", "W"):
        glass_bay(wall.cell, ground=False, count=8)
    for x0, x1, z0, z1, low, high in ((-81.2, -79.9, -281.8, -271.0, 38.4, 41.6), (-74.1, -73.0, -279.6, -273.0, 36.0, 38.6)):
        slanted(b, [(x0, z1), (x1, z1), (x1, z0), (x0, z0)], -1.0, (z1, low), (z0, high))
    # South-west stair: white frame around green glass, blank towards the south.
    for wall in at(-99, -229, 37.1).walls:
        if wall.facing == "W":
            left, pane, right = wall.cell.cols(0.55, None, 0.55)
            left.fill(WHITE)
            right.fill(WHITE)
            glass_bay(pane, ground=True)
        else:
            blade(wall.cell)
    # The south slab climbs on above its flat roof, with a glass lantern in the corner towards the plaza.
    slab = at(-90, -214, 36.5)
    for wall in slab.walls:
        blade(wall.cell)
    (x0, z0), (x1, z1) = (min(p[i] for p in slab.outline) for i in (0, 1)), (max(p[i] for p in slab.outline) for i in (0, 1))
    slanted(b, slab.outline, slab.top + slab.parapet, (z0, 41.6), (z1, 44.2))
    if b.level < 2:
        spot = b.place((x0 + x1) / 2, z1, "S", y=0)
        half = (x1 - x0) / 2
        for v in (37.9, 39.4, 40.9):
            spot.box(-half - 0.12, half * 0.2, v, v + 1.15, -2.4, 0.12, DARK, front=TEAL)
            spot.plate([(-half - 0.13, v, -2.3), (-half - 0.13, v, 0.05), (-half - 0.13, v + 1.15, 0.05), (-half - 0.13, v + 1.15, -2.3)], TEAL)
    # Lecture halls: buff block and silver panels, with a tall glass lobby on the slanting south side of the west one.
    for wall in at(-120, -275, 12.1).walls:
        if wall.facing == "S" and wall.width > 5:
            low, pane, cap = wall.cell.rows(FIRST + 0.2 - wall.bottom, None, 1.0)
            low.fill(STONE)
            pane.curtain(TEAL, SILVER, cols=1.5, rows=(2.6, 5.2, 7.8), out=0.12, plate=True)
            cap.fill(DARK)
        elif wall.width > 3:
            low, high = wall.cell.rows(7.2 - wall.bottom, None)
            low.fill(BLOCK)
            high.panels(SILVER, 3.0, 1.8, gap=0.02)
    for wall in at(-50, -235, 7.6).walls:
        if wall.width > 1.5:
            low, high = wall.cell.rows(4.4 - wall.bottom, None)
            low.fill(BLOCK)
            high.panels(SILVER, 2.4, 1.6, gap=0.02)
    for wall in at(-22, -238, 4.0).walls:
        low, pane, cap = wall.cell.rows(0.3 - wall.bottom, None, 0.6)
        low.fill(STONE)
        pane.curtain(TEAL, SILVER, cols=1.5, rows=(1.1,), out=0.06)
        cap.fill(DARK)


def build(b):
    b.material = PALE
    blocks = b.city_blocks(parapet=0.5)

    def at(x, z, top):
        """The block over a spot whose roof is nearest to `top`."""
        return min((k for k in blocks if city.inside(k.outline, x, z)), key=lambda k: abs(k.top - top))

    # The north lecture theatre stands on a smaller base.
    hall = at(-160, -350, 9.3)
    hall.foot = 1.9
    x0, x1 = min(p[0] for p in hall.outline), max(p[0] for p in hall.outline)
    z0, z1 = min(p[1] for p in hall.outline), max(p[1] for p in hall.outline)
    base = b.block([(x0 + 1, z1 - 1), (x1 - 1, z1 - 1), (x1 - 1, z0 + 1), (x0 + 1, z0 + 1)], hall.foot, parapet=0)
    base.roofed = True

    old_blocks(b, at)
    new_building(b, at)
    north_theatre(b, at, base)
    ccit(b, at)
    ict(b, at)
    for block in blocks:
        for wall in block.walls:
            if block.material != PALE and not wall.cell.used:
                wall.cell.fill()
        if not block.roofed:
            silver = block.outline[0][0] < -300 or block.outline[0][0] > -110
            block.roof("gravel#a9abab" if silver else TAN, coping=SILVER if silver else DARK)
            block.clutter(seed=round(block.top * 10), count=min(12, round(abs(block.outline[0][0] - block.outline[2][0]) / 6)))
    b.unit(-160, -302, 3.0, 4.5, 2.0)
    b.stack(-150, -300, 2.4, 0.45, cone=False)
    b.stack(-318, -240, 3.0, 0.5, "metal#d8d2c4", cone=False)
    b.stack(-318, -236, 3.0, 0.5, "metal#d8d2c4", cone=False)
    b.rest()


VIEWS = {
    "cube": ((-164, 1.7, -190), (-195, 11, -245)),
    "dusk": ((-140, 1.7, -160), (-200, 9, -225)),
    "north": ((-118, 1.7, -372), (-165, 8, -325)),
    "ccit": ((-296, 1.7, -196), (-320, 9, -230)),
    "ict-sw": ((-122, 1.7, -178), (-85, 19, -230)),
    "ict-ne": ((-28, 1.7, -310), (-80, 17, -262)),
    "ict-w": ((-150, 1.7, -215), (-95, 16, -235)),
    "ict-nw": ((-112, 1.7, -305), (-88, 18, -272)),
    "west": ((-330, 1.7, -190), (-240, 8, -230)),
    "south": ((-235, 1.7, -105), (-235, 8, -165)),
    "air-e": ((60, 95, -215), (-150, 5, -245)),
    "air-w": ((-400, 95, -330), (-200, 5, -250)),
}
