import json
from pathlib import Path

from shapely import STRtree
from shapely.geometry import LineString, Polygon

DATA = Path(__file__).parents[1]
PIECES = json.loads((DATA / "osm" / "indoor.json").read_text())["pieces"]
FRONTS = json.loads((DATA / "campus" / "fronts.json").read_text())["walls"]


def test_no_wall_of_a_building_model_stands_on_the_floor_of_an_open_hall():
    """Where a hall goes on through a hole in its wall, it is no wider than the hole."""
    walls = [(LineString([(ax, az), (bx, bz)]), low, high) for _, ax, az, bx, bz, low, high in FRONTS]
    tree = STRtree([line for line, _, _ in walls])
    halls = [p for p in PIECES if p.get("use")]
    stand = []
    for p in halls:
        rings = [list(zip(r[::2], r[1::2])) for r in p["rings"]]
        # Rooms end 0.3 m behind the City's line and the models follow it by a few centimetres.
        floor = Polygon(rings[0], rings[1:]).buffer(-0.4)
        for i in tree.query(floor, "intersects"):
            line, low, high = walls[i]
            on = line.intersection(floor)
            if low < p["y"] + 1.2 < high and on.length > 0.1:
                stand.append((p["place"], p["use"], round(on.centroid.x, 1), round(on.centroid.y, 1), round(on.length, 2)))
    assert len(halls) > 6
    assert not stand, stand
