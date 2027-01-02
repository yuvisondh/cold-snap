"""Floors that others take away, on buildings that do not exist."""

import sys
from pathlib import Path

from shapely.geometry import LineString

sys.path.insert(0, str(Path(__file__).parents[1]))
import build_interiors  # noqa: E402


def test_two_floors_whose_lines_run_on_into_each_other():
    """For such a pair the geometry library gives the first strip back as a hole outside the second."""
    first, second = LineString([(0, 0), (1.5, 1)]), LineString([(1.5, 1), (6, 4)])
    long = LineString([(0, 0), (1.916, 1.277)])
    a = build_interiors.Piece("X", "floor", long.buffer(1, cap_style="flat"), 0.0, core=first)
    b = build_interiors.Piece("X", "floor", second.buffer(1, cap_style="flat"), 0.0, core=second)
    assert [round(p.shape.area, 2) for p in build_interiors.apart([a, b])] == [3.86, 10.57]
