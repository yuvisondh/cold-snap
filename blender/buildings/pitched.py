"""Houses under many small sloping roofs: Olympus, Glacier and the family housing. The City's own faces give the roofs and
where every wall stands; this puts them together into whole walls and adds the roof edges. World heights."""
import math

from kit import city


class Side:
    """An upright City face: the wall up to its eaves, and the points of its upper edge as (u, height)."""

    def __init__(self, a, c, edge, foot, stands):
        self.a, self.c, self.edge, self.width = a, c, edge, math.dist(a, c)
        self.eaves, self.foot = min(edge[0][1], edge[-1][1]), foot
        self.out = (-(c[1] - a[1]) / self.width, (c[0] - a[0]) / self.width)  # Pointing away from the house.
        self.ground = max(city.ground_at(*a), city.ground_at(*c))
        self.stands = stands  # Whether it is an outer wall, or only a step between two roofs.

    def top(self, u):
        """Height of the upper edge at u."""
        for (a, y), (c, z) in zip(self.edge, self.edge[1:]):
            if a <= u <= c:
                return y + (z - y) * (u - a) / (c - a)
        return self.eaves

    def peaks(self):
        """The small gables: (left, middle, right, height)."""
        e = self.edge
        return [(p[0], q[0], r[0], q[1]) for p, q, r in zip(e, e[1:], e[2:]) if q[1] > max(p[1], r[1]) + 0.4]

    def at(self, u, out=0.0):
        t = u / self.width
        return (self.a[0] + (self.c[0] - self.a[0]) * t + self.out[0] * out, self.a[1] + (self.c[1] - self.a[1]) * t + self.out[1] * out)


def sides(b, roofs, porch=()):
    """All upright City faces. Pieces in one line that stand on the ground become one side. The City closes porches down
    to the ground: walls that it starts on the roof of a porch, given as (x, z, radius) spots, stand on the ground too."""
    found = []
    for face in b.faces:
        n, size = city.newell(face)
        if abs(n[1]) > 0.3 or size < 0.05:
            continue
        k = math.hypot(n[0], n[2])
        nx, nz = n[0] / k, n[2] / k
        line = sorted(((p[0] * nz - p[2] * nx, p) for p in face), key=lambda q: q[0])
        mx, mz = (line[0][1][0] + line[-1][1][0]) / 2, (line[0][1][2] + line[-1][1][2]) / 2
        if city.height_at(roofs, mx - nx * 0.2, mz - nz * 0.2) < city.height_at(roofs, mx + nx * 0.2, mz + nz * 0.2) - 0.3:
            nx, nz, line = -nx, -nz, [(-q, p) for q, p in line[::-1]]  # The City drew it facing the higher roof.
        first, last = line[0][0], line[-1][0]
        if last - first < 0.1:
            continue
        foot, tops = min(p[1] for p in face), {}
        for q, p in line:
            u = next((k for k in tops if abs(k - q) < 0.03), q)
            tops[u] = max(tops.get(u, -99), p[1])
        edge = [(u, y) for u, y in sorted(tops.items()) if y > foot + 0.25 or u in (min(tops), max(tops))]  # A wedge has an end of no height.
        if max(y for _, y in edge) > foot + 0.1:
            found.append({"out": (nx, nz), "foot": foot, "edge": [(u - first, y) for u, y in edge], "wide": last - first, "a": line[0][1], "c": line[-1][1]})
    def stands(f):
        x, z = (f["a"][0] + f["c"][0]) / 2, (f["a"][2] + f["c"][2]) / 2
        ground = city.ground_at(x, z)
        return f["foot"] < ground + (4.0 if any(math.dist((x, z), p[:2]) < p[2] for p in porch) else 0.5)

    out = []
    while found:
        f = found.pop(0)
        again = stands(f)
        while again:
            again = False
            for g in list(found):
                if not stands(g) or f["out"][0] * g["out"][0] + f["out"][1] * g["out"][1] < 0.998:
                    continue
                for left, right in ((f, g), (g, f)):
                    if math.dist(left["c"][::2], right["a"][::2]) < 0.1 and abs(left["edge"][-1][1] - right["edge"][0][1]) < 0.3:
                        f = {**left, "edge": left["edge"] + [(u + left["wide"], y) for u, y in right["edge"][1:]], "wide": left["wide"] + right["wide"], "c": right["c"]}
                        found.remove(g)
                        again = True
                        break
                if again:
                    break
        out.append(Side(f["a"][::2], f["c"][::2], f["edge"], f["foot"], stands(f)))
    return out


def roof_edges(b, roofs, walls, surface, board, over=0.35, gable=None, thick=0.2):
    """Lets the roofs stand out over the walls, with a board along the edge. `surface` names the material of a roof, and
    `gable` is how far small gables stand out."""
    if b.level == 2:
        return
    for side in walls:
        pointed = {u for left, middle, right, _ in side.peaks() for u in (left, middle, right)} if gable else set()
        for (u, y), (w, z) in zip(side.edge, side.edge[1:]):
            x0, z0 = side.at((u + w) / 2, -0.15)
            under = [r for r in roofs if city.inside(r["plan"], x0, z0)]
            if w - u < 0.15 or not under:
                continue
            far = gable if u in pointed and w in pointed else over
            top = max(under, key=lambda r: city.height_at([r], x0, z0))
            n = top["normal"]
            drop = -(n[0] * side.out[0] + n[2] * side.out[1]) / n[1] * far
            if abs(city.height_at([top], x0, z0) - drop * -0.15 / far - (y + z) / 2) > 0.3:
                continue  # A step against a higher roof.
            # Over a roof that rises to this one the edge ends where the two come close.
            first, last = (h - city.height_at(roofs, *side.at(min(max(s, 0.1), side.width - 0.1), 0.2)) for s, h in ((u, y), (w, z)))
            if max(first, last) < 0.35:
                continue
            if min(first, last) < 0.35 and max(first, last) < math.inf:
                t = (0.35 - first) / (last - first)
                meet = (u + (w - u) * t, y + (z - y) * t)
                (u, y), (w, z) = (meet, (w, z)) if first < last else ((u, y), meet)
            # Round an outer corner the lower edge runs on; in an inner corner the sloping edge makes room for it.
            slope = math.hypot(n[0], n[2]) / n[1]
            lower = -drop > 0.75 * slope * far and slope > 0.05
            ends = [u, w]
            for k, (at, way, end, h) in enumerate(((u, -1, 0.0, y), (w, 1, side.width, z))):
                if abs(at - end) < 0.05:
                    beyond = city.height_at(roofs, *side.at(at + way * 0.2, 0.2))
                    level = city.height_at(roofs, *side.at(at + way * 0.2, -0.2)) - drop * -0.2 / far
                    if lower and beyond == -math.inf:
                        if abs(level - h) > 0.3:  # Else the same edge goes on in the next wall.
                            ends[k] += way * far
                    elif not lower and beyond > h - 0.6:
                        ends[k] -= way * far
            a, e = ends
            if e - a < 0.1:
                continue
            rise = (z - y) / (w - u)
            p = [(*side.at(s, d), y + rise * (s - u) + (drop if d else 0)) for s, d in ((a, 0), (e, 0), (e, far), (a, far))]
            up, low = ([(x, h + move, q) for x, q, h in p] for move in (0.02, -thick))
            flat, end = [(0, 0), (e - a, 0), (e - a, far), (0, far)], [(0, 0), (far, 0), (far, thick), (0, thick)]
            b.mesh.face(surface(top), up[::-1], flat[::-1], 0.3, 0.1)
            b.mesh.face(board, [low[3], low[2], up[2], up[3]], [(0, 0), (e - a, 0), (e - a, thick), (0, thick)], 0.0, 0.2)
            b.mesh.face(board, low, flat, 0.0, 0.1)
            if b.level == 0:
                b.mesh.face(board, [low[0], low[3], up[3], up[0]], end, 0.0, 0.2)
                b.mesh.face(board, [low[2], low[1], up[1], up[2]], end, 0.0, 0.2)


def above(b, side, material, base):
    """Fills what stands over a level line at `base`, under gables and slopes."""
    ring = [(0.0, base), (side.width, base)] + [p for p in side.edge[::-1] if p[1] > base + 0.01]
    if len(ring) > 2 and max(p[1] for p in ring) > base + 0.03:
        b._raw([(side.at(u)[0], y, side.at(u)[1]) for u, y in ring], (side.out[0], 0.0, side.out[1]), material)
