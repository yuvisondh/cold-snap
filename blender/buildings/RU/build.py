"""Rundle Hall: see ../twin_halls.py. A thin wall screens its roof terrace on the west side."""
from buildings.twin_halls import HIGH, hall


def build(b):
    hall(b, "RUNDLE HALL", extra=[([(-263.6, 319.3), (-265.9, 327.3), (-265.1, 327.5), (-262.8, 319.5)], HIGH)])
