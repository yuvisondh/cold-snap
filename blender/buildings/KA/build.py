"""Kananaskis Hall: see ../twin_halls.py. Rundle turned half way round, with a small plant room on the roof terrace."""
from buildings.twin_halls import hall


def build(b):
    hall(b, "KANANASKIS HALL", porch=7.35, at=lambda x, z: (round(-649.6 - x, 2), round(613.4 - z, 2)),
         extra=[([(-259.9, 325.0), (-264.0, 324.4), (-264.5, 327.6), (-262.9, 328.6), (-260.5, 328.5)], 22.8)])
