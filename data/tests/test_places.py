"""Every campus building must point at real City shapes and sit where those shapes are."""
import json
from pathlib import Path

DATA = Path(__file__).parents[1]
SHAPES = {b["id"]: b for b in json.loads((DATA / "city" / "buildings.json").read_text())}
PLACES = json.loads((DATA / "campus" / "places.json").read_text())


def test_places_sit_inside_their_city_shapes():
    assert len(PLACES) == 69 and len({p["id"] for p in PLACES}) == 69
    for place in PLACES:
        points = [p for shape in place["shapes"] for face in SHAPES[shape]["faces"] for p in face]
        xs, zs = [p[0] for p in points], [p[2] for p in points]
        assert min(xs) <= place["x"] <= max(xs) and min(zs) <= place["z"] <= max(zs), place["id"]
