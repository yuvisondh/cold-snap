"""Glacier Hall: three storeys all round, with a small flat porch on the north-west wing."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parents[1]))
from gabled_halls import hall


def build(b):
    hall(b, "Glacier Hall", -0.55, lambda eaves: 1 if eaves < 4 else 3, [(-499.3, 262.9, 2.4)],
         [(-501.7, 262.5), (-496.9, 262.5), (-496.9, 265.9), (-501.7, 265.9)], 2.1, (-494.5, 268.5, "S"))
