"""Reeve Theatre: a seven-sided drum of dark ribbed metal that leans inward, on a low brown brick ring under a black
ribbed band, with the glazed foyer and its sign at the south-east. Heights here are world heights."""
import math

BRICK, BAND, DRUM, PALE = "brick#80695a", "metal#35322f", "metal#6d7079", "metal#b4b9be"
GLASS, FRAME, ROOF, DOOR = "glass#4b4f50", "metal#34312f", "gravel#b3b1ac", "metal#6a5445"
LOW, FOOT = 4.3, 0.95  # Roof of the ring, and its floor.
# The drum's corners at the ring roof and at its own roof, clockwise from the north-west: (x, z, top height above the sea of the map).
FEET = [(-131.56, 168.87), (-103.99, 163.72), (-98.84, 168.73), (-95.38, 182.93), (-111.03, 200.57), (-129.13, 200.0), (-138.99, 182.62)]
TOPS = [(-129.7, 15.3, 171.6), (-104.5, 12.1, 166.0), (-100.5, 11.75, 169.8), (-97.6, 12.85, 182.0), (-112.3, 15.0, 197.6), (-127.6, 14.05, 197.4), (-136.1, 13.9, 182.6)]


def cut(cell, *heights):
    """Rows between world heights, bottom to top; rows outside the cell come back empty."""
    marks = [min(max(h, cell.v0), cell.v1) for h in heights]
    return cell.rows(*[b - a for a, b in zip([cell.v0, *marks], marks)], None)


def ring(cell, band):
    """Brown brick under a black ribbed band that starts at height `band`."""
    low, high = cut(cell, band)
    low.brick(BRICK, joint=9)
    ribbed(high)


def ribbed(cell):
    cell.fins(BAND, 0.3, 0.07, 0.06, back=BAND) if cell.wall.b.level == 0 else cell.fill(BAND)


def way_in(cell, leaves=2):
    """Glazed doors with a step, a light over them and brick beside."""
    foot, door = cut(cell, FOOT)
    foot.fill("concrete#a49d92")
    door.recess(0.35, BRICK).doors(FRAME, GLASS, leaves=leaves)


class Lean:
    """One leaning side: `at(u, y, d)` gives world points, u from the left seen from outside, y a world height."""

    def __init__(self, b, i):
        k = (i + 1) % 7
        self.b, (ax, az), (cx, cz), self.left, self.right = b, FEET[k], FEET[i], TOPS[k], TOPS[i]
        self.a, self.c = (ax, LOW, az), (cx, LOW, cz)
        self.w = math.dist((ax, az), (cx, cz))
        x = [(q - p) / self.w for p, q in zip(self.a, self.c)]
        s = [q - p for p, q in zip(self.a, self.left)]
        along = sum(p * q for p, q in zip(s, x))
        s = [p - q * along for p, q in zip(s, x)]  # Straight up the slope.
        self.x, self.s = x, [p / s[1] for p in s]
        n = (x[1] * s[2] - x[2] * s[1], x[2] * s[0] - x[0] * s[2], x[0] * s[1] - x[1] * s[0])
        k = math.sqrt(sum(p * p for p in n))
        self.n = [p / k for p in n]

    def at(self, u, y, d=0.0):
        return tuple(self.a[i] + self.x[i] * u + self.s[i] * (y - LOW) + self.n[i] * d for i in range(3))

    def ends(self, y):
        """The left and right edge at height y."""
        def edge(foot, top):
            t = (y - LOW) / (top[1] - LOW)
            return sum((foot[i] + (top[i] - foot[i]) * t - self.a[i]) * self.x[i] for i in range(3))
        return edge(self.a, self.left), edge(self.c, self.right)

    def top(self, u):
        """Height of the roof edge above u."""
        l, r = self.ends(self.left[1])[0], self.ends(self.right[1])[1]
        return self.left[1] + (self.right[1] - self.left[1]) * (u - l) / (r - l)

    def quad(self, u0, u1, y0, y1, d0, d1, material):
        """A strip that runs from depth d0 at its foot (or left) to d1 at its top (or right)."""
        self.b.mesh.face(material, [self.at(u0, y0, d0), self.at(u1, y0, d0), self.at(u1, y1, d1), self.at(u0, y1, d1)], ((u0, y0), (u1, y0), (u1, y1), (u0, y1)), 0, 0.15, 0.5)

    def draw(self):
        b = self.b
        points = [self.a, self.c, self.right, self.left]
        b.mesh.face(DRUM, points, [(sum((p[i] - self.a[i]) * self.x[i] for i in range(3)), p[1] / 0.966) for p in points], 0, 0.2, 0.5)
        if b.level:
            return
        left, right = self.ends(LOW)
        n = round(self.w / 0.32)
        for i in range(1, n):  # Ribs straight up the slope, cut off by the folds at both sides.
            u, y0, y1 = left + self.w * i / n, LOW, None
            y1 = self.top(u)
            for foot, top in ((self.a, self.left), (self.c, self.right)):
                e0, e1 = (self.ends(y)[0 if foot is self.a else 1] for y in (LOW, top[1]))
                if min(e0, e1) < u < max(e0, e1):
                    y1 = LOW + (top[1] - LOW) * (u - e0) / (e1 - e0)
            if y1 - y0 < 0.4:
                continue
            for s, (p, q) in ((-1, ((-0.05, 0.0), (0.0, 0.045))), (1, ((0.0, 0.045), (0.05, 0.0)))):
                b.mesh.face(DRUM, [self.at(u + p[0], y0, p[1]), self.at(u + q[0], y0, q[1]), self.at(u + q[0], y1, q[1]), self.at(u + p[0], y1, p[1])],
                            ((u, y0), (u + 0.07, y0), (u + 0.07, y1), (u, y1)), 0.2, 0.15, 0.5)

    def louvre(self, u0, u1, y0, y1):
        """A tall dark air grille with sloping blades."""
        self.quad(u0, u1, y0, y1, 0.06, 0.06, "metal#1f2021")
        if self.b.level == 0:
            n = round((y1 - y0) / 0.2)
            for i in range(n):
                y = y0 + (y1 - y0) * i / n
                self.quad(u0, u1, y, y + 0.13, 0.15, 0.075, FRAME)
            for u in (u0 - 0.06, u1 - 0.02):
                self.quad(u, u + 0.08, y0, y1, 0.17, 0.17, FRAME)


def build(b):
    b.ground, b.material = 0.0, BRICK
    drum = b.block(FEET, LOW, parapet=0)
    low = b.block([(-93.2, 149.6), (-96.2, 151.3), (-96.3, 157.3), (-102.5, 160.8), (-103.8, 158.8), (-111.9, 160.4), (-110.8, 164.99), FEET[1], FEET[2], FEET[3], FEET[4],
                   (-116.9, 200.38), (-116.9, 215.0), (-99.5, 215.2), (-99.3, 188.1), (-91.8, 180.1), (-98.8, 167.3), (-87.6, 160.6)], LOW, parapet=0.3)
    lean_to = b.block([(-111.9, 160.4), (-126.6, 163.3), (-125.6, 167.76), (-110.8, 164.99)], 4.05, parapet=0)
    corner = b.block([(-126.6, 163.3), (-132.8, 165.2), FEET[0], (-125.6, 167.76)], LOW, parapet=0.3)
    west = b.block([(-131.2, 169.9), (-145.1, 169.6), (-145.4, 182.4), (-138.0, 182.6)], 7.3, parapet=0.3)
    south = b.block([(-117.0, 210.9), (-116.9, 199.2), (-128.5, 199.1), (-132.0, 193.0), (-134.0, 193.0), (-134.2, 210.7)], 7.75, parapet=0.3)

    for wall in low.walls:
        (ax, az), (cx, cz) = wall.points[0], wall.points[-1]
        if wall.width > 25 and wall.facing == "E":  # The foyer, with the sign over its glass.
            bay, rest = wall.cell.cols(9.2, None)
            ring(rest, 3.05)
            foot, glass, band = cut(bay, FOOT, 3.05)
            foot.fill("concrete#a49d92")
            ribbed(band)
            a, post, c, end = glass.cols(5.2, 0.35, 3.3, None)
            post.fill(FRAME)
            end.fill()
            for part, n in ((a, 4), (c, 2)):
                part.recess(0.3, FRAME).window(GLASS, FRAME, cols=n, rows=2, bar=0.09, inset=0.03)
            wall.box(3.0, 7.0, 3.35, 3.95, 0.05, 0.2, "metal#4c443c")
            wall.sign("REEVE  THEATRE", 3.25, 3.5, 0.32, "metal#eceae4", d=0.2, depth=0.02)
            wall.light(5.0, 3.32, 0.45, 3.6, 0.06)
        elif 10 < wall.width < 12 and wall.facing == "SE" and az > 185:  # Small foyer window and a brown door.
            a, window, pier, door, rest = wall.cell.cols(1.2, 2.5, 0.45, 1.1, None)
            for part in (a, pier, rest):
                ring(part, 3.05)
            foot, glass, band = cut(window, FOOT, 3.05)
            foot.fill("concrete#a49d92")
            glass.recess(0.3, FRAME).window(GLASS, FRAME, cols=2, rows=2, bar=0.09, inset=0.03)
            ribbed(band)
            foot, leaf, over, band = cut(door, FOOT, FOOT + 1.75, 3.05)
            foot.fill("concrete#a49d92")
            leaf.recess(0.12, DOOR).panels(DOOR, 1.1, 1.8, gap=0.02)
            over.recess(0.12, DOOR).window(GLASS, DOOR)
            ribbed(band)
            wall.box(5.05, 5.08, 1.85, 2.0, -0.1, -0.02, PALE)
            wall.wall_light(5.85, 2.72, w=0.5, h=0.2, out=0.22, material=FRAME)
        elif (wall.facing in ("NW", "N") and 6 < wall.width < 8 and az > 155) or (wall.facing in ("SE", "S") and 12 < wall.width < 14):
            u = 13.2 - 7.0 if wall.width > 10 else wall.width - 5.75  # The two ends of the passage to Craigie Hall.
            left, door, right = wall.cell.cols(u - 1.5, 3.0, None)
            ring(left, 3.05)
            ring(right, 3.05)
            way, band = cut(door, 3.05)
            way_in(way, 4)
            ribbed(band)
            wall.light(u, 3.04, 0.35, 1.2, 0.3)
        else:
            ring(wall.cell, 3.05)
    for wall in lean_to.walls + corner.walls:
        ring(wall.cell, 3.05)
    for wall in west.walls:
        ring(wall.cell, 4.6)
    for wall in south.walls:
        if wall.facing == "W" and wall.width > 15:  # The loading door.
            left, door, right = wall.cell.cols(None, 3.6, 5.5)
            ring(left, 6.6)
            ring(right, 6.6)
            foot, way, high = cut(door, 0.75, 4.35)
            foot.fill("concrete#a49d92")
            way.recess(0.25, BAND).panels("metal#9a938a", 3.6, 0.45, gap=0.02)
            ring(high, 6.6)
        else:
            ring(wall.cell, 6.6)
    for wall in drum.walls:
        wall.cell.fill()

    for block in (low, corner, west, south):
        block.roof(ROOF, coping=BAND)
        block.clutter(seed=round(block.top), count=4, keep=1.5)
    drum.roofed = lean_to.roofed = True
    b.city_faces(lambda kind, n, f: kind == "roof" and n[1] < 0.93 and 4.5 < max(p[1] for p in f) < 8, DRUM, DRUM)
    for (ax, az), (cx, cz) in (((-111.9, 160.4), (-110.75, 165.4)), ((-126.6, 163.3), (-125.55, 168.1))):  # Its two ends.
        points = [(ax, 4.0, az), (cx, 4.0, cz), (cx, 7.0, cz)]
        for face in (points, points[::-1]):
            b.mesh.face(DRUM, face, ((0, 0), (5, 0), (5, 3)) if face is points else ((5, 3), (5, 0), (0, 0)), 0, 0.2, 0.5)

    sides = [Lean(b, i) for i in range(7)]
    for side in sides:
        side.draw()
    front = sides[3]  # South-east, over the foyer.
    front.louvre(4.2, 7.2, 4.9, 11.2)
    front.louvre(16.2, 18.8, 4.9, 10.6)
    b.city_faces(lambda kind, n, f: min(p[1] for p in f) > 11.3, ROOF, PALE)
    if b.level < 2:
        for i in range(7):
            (x, z), top = FEET[i], TOPS[i]
            b.tube([(x, LOW, z), top], 0.13, PALE, 6)
            b.tube([top, TOPS[(i + 1) % 7]], 0.09, PALE, 6)
    east = lambda x, z: 14.8 - (0.11 * (x + 129.2) - 0.07 * (z - 172.5)) / 0.99
    for x, z in ((-121.0, 175.5), (-108.0, 172.5), (-116.0, 184.5), (-105.5, 182.0)):  # Four round fans.
        spot = b.place(x, z, y=east(x, z))
        spot.column(0, 0, -0.1, 0.9, 0.75, "metal#8a8c8c", sides=16)
        spot.column(0, 0, 0.9, 1.3, 1.0, "metal#8a8c8c", sides=16, top=0.55)
    for u in (-1.5, 1.3, 4.1):  # Coolers on the west roof.
        b.unit(-142.0 + u * 0.05 + 1.6, 175.0 + u, 2.2, 2.4, 1.5, facing=270, y=7.3, material="metal#cbc0a8")
    b.rest()
