"""Checks against values the City publishes separately from the shapes themselves."""
import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).parents[1]))
from geo import grid_to_world  # noqa: E402

BUILDINGS = {b["name"]: b for b in json.loads((Path(__file__).parents[1] / "city" / "buildings.json").read_text()) if b["name"]}

# Published heights in metres, read from the City dataset on 2026-12-25.
HEIGHTS = {
    "MACKIMMIE TOWER": 69.28,
    "TAYLOR FAMILY DIGITAL LIBRARY": 35.13,
    "TAYLOR INSTITUTE FOR TEACHING AND LEARNING": 15.15,
}


@pytest.mark.parametrize("name", HEIGHTS)
def test_highest_point_lands_on_the_surveyed_position(name):
    """The City gives each roof's highest point in grid metres. Our converted lon/lat shape must agree."""
    building = BUILDINGS[name]
    x, y, z = grid_to_world(*building["top"])
    points = [p for face in building["faces"] for p in face]
    error = min(((px - x) ** 2 + (py - y) ** 2 + (pz - z) ** 2) ** 0.5 for px, py, pz in points)
    assert error < 0.5


@pytest.mark.parametrize("name,height", HEIGHTS.items())
def test_shape_height_matches_published_height(name, height):
    building = BUILDINGS[name]
    top = max(p[1] for face in building["faces"] for p in face)
    ground = grid_to_world(0, 0, building["ground"])[1]
    assert top - ground == pytest.approx(height, abs=0.5)
