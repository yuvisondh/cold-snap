"""The terrain and the building file come from separate City datasets, so they check each other."""
import json
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).parents[1]))
import lay_plaza  # noqa: E402
from geo import grid_to_world  # noqa: E402

CITY = Path(__file__).parents[1] / "city"
META = json.loads((CITY / "terrain.json").read_text())
GRID = np.fromfile(CITY / "terrain.bin", "<u2").reshape(META["rows"], META["cols"]) * META["scale"] + META["base"]


def terrain_height(x, z):
    """Height of the nearest terrain cell, or None outside the grid."""
    row, col = round((z - META["z"]) / META["cell"]), round((x - META["x"]) / META["cell"])
    return GRID[row, col] if 0 <= row < META["rows"] and 0 <= col < META["cols"] else None


def test_terrain_agrees_with_building_ground_heights():
    errors = []
    for building in json.loads((CITY / "buildings.json").read_text()):
        heights = [terrain_height(x, z) for face in building["faces"] for x, _, z in face]
        if building["footprint_area"] < 200 or None in heights:
            continue
        errors.append(min(heights) - grid_to_world(0, 0, building["ground"])[1])
    print(f"{len(errors)} buildings, median {np.median(errors):.2f} m, 90% within {np.percentile(np.abs(errors), 90):.2f} m")
    assert len(errors) > 100
    assert abs(np.median(errors)) < 0.3


def test_surfaces_cover_the_expected_kinds():
    kinds = {s["kind"] for s in json.loads((CITY / "surfaces.json").read_text())}
    assert {"road", "sidewalk", "path", "paved", "concrete", "gravel"} <= kinds


def test_the_plaza_under_the_feet_is_the_one_that_is_drawn():
    """If this fails, plaza() of Murray Fraser Hall or the terrain changed: run data/lay_plaza.py again."""
    kept, drawn = json.loads(lay_plaza.OUT.read_text()), lay_plaza.floor()
    corners = [sorted(zip(*[iter(plaza["v"])] * 3)) for plaza in (kept, drawn)]
    assert np.allclose(*corners, atol=0.011)
