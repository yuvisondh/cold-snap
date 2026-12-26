"""Checks against values the City publishes separately from the shapes themselves."""
import json
import sys
from pathlib import Path

import numpy as np
import pytest

sys.path.insert(0, str(Path(__file__).parents[1]))
from fetch_buildings import normal  # noqa: E402
from geo import grid_to_world  # noqa: E402

ALL = json.loads((Path(__file__).parents[1] / "city" / "buildings.json").read_text())
BUILDINGS = {b["name"]: b for b in ALL if b["name"]}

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


def test_buildings_are_right_way_out():
    """Seen from above, at least 90% of a building must be faces that point up."""
    wrong = []
    for b in ALL:
        up = down = 0
        for face in b["faces"]:
            area = np.linalg.norm(np.cross(face, np.roll(face, -1, axis=0)).sum(axis=0)) / 2
            flat = normal(face)[1] * area
            up, down = up + max(flat, 0), down + max(-flat, 0)
        if up < 0.9 * (up + down) and up < 0.9 * b["footprint_area"]:
            wrong.append((b["id"], b["name"], round(up), round(down), round(b["footprint_area"])))
    assert len(wrong) <= 0.01 * len(ALL), wrong


def test_tower_walls_point_away_from_its_middle():
    tower = [f for f in BUILDINGS["MACKIMMIE TOWER"]["faces"] if abs(normal(f)[1]) < 0.3]
    middle = np.mean([p for f in tower for p in f], axis=0)
    size = [np.linalg.norm(np.cross(f, np.roll(f, -1, axis=0)).sum(axis=0)) / 2 for f in tower]
    outward = sum(a for f, a in zip(tower, size) if normal(f) @ (np.mean(f, axis=0) - middle) > 0)
    assert outward > 0.9 * sum(size)
