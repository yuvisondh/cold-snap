"""Family housing, block A: see family_houses.py."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parents[1]))
from family_houses import houses


def build(b):
    houses(b)
