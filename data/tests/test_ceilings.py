"""Rooms must fit under the roofs of the City's shapes."""
import json
from pathlib import Path

import pytest
from shapely import STRtree
from shapely.geometry import Point, Polygon

DATA = Path(__file__).parents[1]
PIECES = json.loads((DATA / "osm" / "indoor.json").read_text())["pieces"]
FACES = [(Polygon([(x, z) for x, _, z in face]).buffer(0), sum(p[1] for p in face) / len(face))
         for b in json.loads((DATA / "city" / "buildings.json").read_text()) for face in b["faces"]]
LEVEL = [(shape, y) for shape, y in FACES if shape.area > 0.05]
TREE = STRtree([shape for shape, _ in LEVEL])


def floor_at(piece, x, z):
    if not piece.get("slope"):
        return piece["y"]
    ax, az, ay, bx, bz, by = piece["slope"]
    t = ((x - ax) * (bx - ax) + (z - az) * (bz - az)) / ((bx - ax) ** 2 + (bz - az) ** 2)
    return ay + min(max(t, 0), 1) * (by - ay)


@pytest.mark.parametrize("place", ["AD", "SS"])
def test_ceilings_of_the_administration_bridge_stay_under_its_roof(place):
    checked = 0
    for piece in (p for p in PIECES if p["place"] == place):
        ring = piece["rings"][0]
        for x, z in Polygon(list(zip(ring[::2], ring[1::2]))).buffer(-0.1).exterior.coords:
            roofs = [LEVEL[k][1] for k in TREE.query(Point(x, z), predicate="within")]
            if roofs:
                checked += 1
                assert floor_at(piece, x, z) + piece["h"] <= max(roofs), f"{piece['kind']} at {x:.1f}, {z:.1f}"
    assert checked > 10


def test_the_corridor_to_mackimmie_tower_stays_under_the_covered_walk():
    """The walk outside lies at 0.92 and higher. A hole that reaches up to it shows as a gap under the wall."""
    holes = json.loads((DATA / "osm" / "openings.json").read_text())
    tops = [o["y"] + o["height"] for o in holes if o["kind"] == "passage" and Point(o["x"], o["z"]).distance(Point(32.2, 67.8)) < 1.5]
    assert len(tops) > 2
    assert max(tops) < 0.9


@pytest.mark.parametrize("spot", [Point(34.3, 69.8), Point(34.3, 71.6)])
def test_the_ramp_and_the_room_beside_that_corridor_stay_under_the_walk_too(spot):
    tops = [floor_at(p, spot.x, spot.y) + p["h"] for p in PIECES if Polygon(list(zip(p["rings"][0][::2], p["rings"][0][1::2]))).contains(spot) and floor_at(p, spot.x, spot.y) < 0]
    assert len(tops) == 1
    assert max(tops) < 0.9
