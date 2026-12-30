import json
import math
from pathlib import Path

from shapely import STRtree
from shapely.geometry import LineString, Point, Polygon

PLAN = json.loads((Path(__file__).parents[1] / "osm" / "indoor.json").read_text())
PIECES = PLAN["pieces"]


def pairs(ring):
    return list(zip(ring[::2], ring[1::2]))


SHAPES = [Polygon(pairs(p["rings"][0]), [pairs(r) for r in p["rings"][1:]]).buffer(0) for p in PIECES]
TREE = STRtree(SHAPES)
FEW = [i for i, p in enumerate(PIECES) if p["kind"] == "stairs" and abs(p["slope"][2] - p["slope"][5]) < 0.6]


def height(p, spot):
    if "y" in p:
        return p["y"]
    ax, az, low, bx, bz, high = p["slope"]
    ux, uz = bx - ax, bz - az
    return low + (high - low) * min(max(((spot.x - ax) * ux + (spot.y - az) * uz) / (ux * ux + uz * uz), 0), 1)


def test_steps_do_not_lie_in_a_floor_as_a_trench():
    """Beyond the end of a few steps lies another floor than the one they came from."""
    trenches = []
    for n in FEW:
        ax, az, top, bx, bz, foot = PIECES[n]["slope"]
        for x, z, came, sign in ((ax, az, foot, -1), (bx, bz, top, 1)):
            m = math.hypot(bx - ax, bz - az) * sign
            ux, uz = (bx - ax) / m, (bz - az) / m
            for k in range(-60, 61):
                spot = Point(x - uz * k / 10, z + ux * k / 10)
                if not SHAPES[n].contains(Point(spot.x - 0.05 * ux, spot.y - 0.05 * uz)):
                    continue
                beyond = Point(spot.x + 0.06 * ux, spot.y + 0.06 * uz)
                if any(abs(PIECES[i].get("y", 99) - came) < 0.02 for i in TREE.query(beyond, "intersects")):
                    trenches.append((PIECES[n]["place"], round(spot.x, 1), round(spot.y, 1)))
    assert len(FEW) > 5
    assert not trenches, trenches


def test_no_floor_drops_beside_a_few_steps_without_a_wall():
    """Whoever walks beside the steps meets a wall or a rail, not an edge of more than 3 cm."""
    solid = [(LineString([w[1:3], w[3:5]]), PIECES[w[0]]) for w in PLAN["walls"] if w[5] in (0, 1, 3, 5)]
    walls = STRtree([line for line, _ in solid])
    bare = {}
    for n in FEW:
        ax, az, _, bx, bz, _ = PIECES[n]["slope"]
        near = [i for i in TREE.query(SHAPES[n].buffer(0.03)) if SHAPES[i].distance(SHAPES[n]) < 0.03]
        for a, b in [(a, b) for a in near for b in near if a < b]:
            edge = SHAPES[a].boundary.intersection(SHAPES[b].buffer(0.02)).intersection(SHAPES[n].buffer(0.6))
            for line in [g for g in getattr(edge, "geoms", [edge]) if g.length > 0.05]:
                for k in range(round(line.length / 0.1)):
                    spot = line.interpolate(0.05 + 0.1 * k)
                    levels = [height(PIECES[i], spot) for i in (a, b)]
                    # Where the steps begin and end, one steps from the last one onto the floor.
                    end = n in (a, b) and min(abs((spot.x - x) * (bx - ax) + (spot.y - z) * (bz - az)) for x, z in ((ax, az), (bx, bz))) < 0.05 * math.dist((ax, az), (bx, bz))
                    if end or not 0.03 < abs(levels[0] - levels[1]) < 2:
                        continue
                    if not any(solid[w][0].distance(spot) < 0.04 and abs(height(solid[w][1], spot) - max(levels)) < 1.6 for w in walls.query(spot.buffer(0.04))):
                        place = (PIECES[n]["place"], round(spot.x), round(spot.y))
                        bare[place] = round(bare.get(place, 0) + 0.1, 1)
    # A corner of some centimetres is no edge that anybody steps over.
    assert not {place: m for place, m in bare.items() if m > 0.15}
