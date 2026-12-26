"""Olympus Hall: two to four storeys that step down to the south, with the arched porch in the eastern corner."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parents[1]))
from gabled_halls import hall


def build(b):
    hall(b, "Olympus Hall", -1.6, lambda eaves: round((eaves + 1.6) / 2.75), [(-453.0, 305.3, 4.5)],
         [(-456.6, 306.6), (-450.9, 302.9), (-444.0, 305.3), (-445.4, 311.2), (-454.5, 310.0)], 0.85, (-438.0, 312.5, "E"))
