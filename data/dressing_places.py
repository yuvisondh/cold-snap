"""Things around campus that were placed by hand, from a study of photographs. World metres, compass degrees.

Every row: kind, x, z, the direction it faces, and how sure the place is, 1 (a guess) to 5 (seen in two pictures that
agree, or on the map). Kinds are those of web/src/dressing. Extra values: n and w sizes, y height where the ground
below is not what it stands on, c colour or version, t words.

Only positions were read off the pictures. No picture, or part of one, is in this repository.
"""

# Rules place nothing inside these circles: here everything is known, or looked at and left out on purpose.
STUDIED = [
    (76, 34, 17), (40, -1, 13), (57, -16, 9), (72, 60, 15), (86, 60, 17), (72, -42, 13), (51, -49, 7), (113, 10, 12), (115, -77, 10),
    (-118, 71, 13), (-192, 64, 9), (-168, 21, 9), (-150, 27, 11), (-171, -213, 14), (-208, -66, 10),
]

# The rules know nothing of slopes. What they put on a bank is left out again at the end, so that nothing else moves.
ON_A_BANK = {(144.2, 43.94)}

SWANN_MALL = [
    # Gathering place: flag on a low timber platform, long block benches in the notch west of the walk.
    ("platform", 77.2, 33.2, 62, 4, dict(n=4, w=2.2)),
    ("flagpole", 77.2, 33.2, 62, 5, dict(n=11, c="canada")),
    ("block_bench", 71.45, 35.6, 62, 4, dict(n=4, w=0.6)),
    ("block_bench", 69.35, 31.7, 62, 4, dict(n=4, w=0.6)),
    ("block_bench", 81.4, 30.35, 199, 4, dict(n=4.6, w=0.55)),
    # Banners hang on the path lamps, which belong to streets.
    ("banner", 74.8, 35.8, 62, 4, dict(c="red")),
    ("banner", 63.2, 17.4, 62, 4, dict(c="red")),
    ("banner", 67.8, -6.8, 80, 2, dict(c="gold")),
    ("banner", 88, 32, 20, 2, dict(c="gold")),
    ("slab", 70, 50, 62, 3, dict(t="MACKIMMIE|HUNTER COMMONS|SWANN MALL")),
    ("block_bench", 100, -10, 262, 3, dict(n=3)),
    ("bins", 48.4, -10.3, 150, 3, dict(c="black")),
    # Court by the student commons: low timber platforms beside the letters.
    ("platform", 43.7, 2.0, 150, 3, dict(n=5, w=1.8)),
    ("platform", 37.4, 5.6, 150, 3, dict(n=5, w=1.8)),
    ("bollard", 47.3, 0.4, 0, 3, dict(c="dark")),
    ("bins", 27.2, 12.1, 335, 2, dict(c="black")),
    # Beside the bridge: benches on the zigzag path, blocks to sit on in the lower court.
    ("block_bench", 63.6, 61.9, 65, 4, dict(n=3)),
    ("block_bench", 68.6, 66.2, 65, 4, dict(n=3)),
    ("grit", 93.3, 72.4, 60, 3, dict(y=1.42)),
    ("cube", 78.6, 74.6, 150, 2, {}), ("cube", 79.7, 75.1, 158, 2, {}), ("cube", 82.4, 75.4, 172, 2, {}), ("cube", 83.6, 75.3, 180, 2, {}),
]

LANDMARKS = [
    ("bin", 48.6, -50.6, 200, 3, {}),
    ("stone", 110.9, -73.4, 40, 3, dict(n=1.2, c="#c2a883")), ("stone", 112.5, -71.6, 130, 3, dict(n=0.9, c="#b89f7c")),
    ("stone", 121.6, -72.4, 80, 3, dict(n=1.4, c="#c2a883")), ("stone", 123.4, -75.2, 200, 3, dict(n=1.0, c="#ad9574")), ("stone", 109.6, -76.3, 300, 3, dict(n=0.8, c="#b89f7c")),
]

QUAD = [
    # A row of benches between the court by the student centre and the lawn.
    ("quad_bench", -155.9, 30.6, 330, 4, dict(c="back")), ("quad_bench", -152.2, 28.4, 330, 4, {}),
    ("quad_bench", -148.4, 26.2, 330, 4, {}), ("quad_bench", -144.7, 24.0, 330, 4, dict(c="back")),
]

ENGINEERING = [
    ("bins", -176.4, -214.8, 180, 4, dict(c="black")),
    ("block_bench", -177.6, -211.6, 90, 3, dict(n=2.4, w=0.5)), ("block_bench", -177.6, -206.6, 90, 3, dict(n=2.4, w=0.5)), ("block_bench", -177.6, -201.6, 90, 3, dict(n=2.4, w=0.5)),
    ("rack", -161.2, -220.4, 180, 3, dict(n=7, c="black")),
    ("grit", -164.4, -219.4, 180, 4, {}),
]

STUDENT_CENTRE = [
    # North door: long low benches by the road, a bollard at their end, boxes and an ash can by the round glass front.
    ("quad_bench", -215.6, -71.0, 150, 3, {}), ("quad_bench", -210.4, -73.6, 150, 3, {}),
    ("bollard", -208.6, -73.2, 0, 3, dict(c="dark")),
    ("bins", -209.8, -62.6, 300, 4, dict(c="black")), ("bins", -198.9, -67.6, 330, 3, dict(c="black")),
    ("ash", -216.9, -60.4, 0, 3, {}),
]

SCIENCE = [
    # Walk along Science A: two bicycle racks by the wall, low lights along the juniper bed on the other side.
    ("rack", 60.0, -96.85, 152, 3, dict(n=4, c="black")), ("rack", 74.0, -104.2, 152, 3, dict(n=4, c="black")),
    ("bollard_lit", 63.2, -92.2, 332, 3, {}), ("bollard_lit", 75.5, -99.2, 332, 3, {}), ("bollard_lit", 88.5, -107.0, 332, 3, {}), ("bollard_lit", 101.5, -114.4, 332, 3, {}),
]

THINGS = [*SWANN_MALL, *LANDMARKS, *QUAD, *ENGINEERING, *STUDENT_CENTRE, *SCIENCE]

# Positions of these come from OpenStreetMap and are written to data/osm/, some moved up to a metre off a walking line.
# How they look and which way they face was studied.
MAPPED = [
    ("bird", 72.28, -42.28, 180, 5, {}),
    ("painted_rock", 50.6, -48.75, 200, 4, {}),
    ("garden_ring", 112.8, 9.65, 0, 5, {}),
    ("colonnade", 115.42, -77.54, 200, 4, {}),
    ("olympic_arch", -192.1, 64.24, 90, 5, {}),
    ("deck_bench", -110.82, 73.29, 335, 5, {}), ("deck_bench", -114.0, 75.09, 335, 5, {}), ("deck_bench", -122.98, 80.36, 335, 5, {}),
    ("deck_bench", -107.2, 66.4, 270, 5, {}), ("deck_bench", -116.4, 64.75, 180, 5, {}), ("deck_bench", -118.81, 64.7, 180, 5, {}),
]

# Rails and fences: kind, points, how sure, extra. `y` is the height of what they stand on at every point.
RUNS = [
    # Sides of the raised walk to Professional Faculties, along the City's parapets, standing on its paving (`decks` in data/osm/streets.json).
    ("bridge", [(78.4, 47.55), (91.7, 70.74)], 5, dict(y=[0.1, 1.23])),
    ("bridge", [(85.0, 43.9), (98.4, 66.95)], 5, dict(y=[0.1, 1.23])),
    # Yellow rope behind the bicycles by the engineering doors.
    ("rope", [(-164.8, -221.9), (-157.0, -221.9)], 3, {}),
]

# The same, with lines from OpenStreetMap: the pool in the quad and the foot bridge over it.
MAPPED_RUNS = [
    # Boards 3 to 7 cm above the ground, so that no grass comes through.
    ("deck", [(-125.93, 80.37), (-109.63, 71.18)], 4, dict(w=3, y=[0.745, 0.61])),
    ("rim", [(-125.93, 80.37), (-109.63, 71.18), (-109.5, 65.02), (-122.19, 65.67)], 4, {}),
    ("cable", [(-122.85, 66.31), (-126.05, 80.25)], 5, {}),
    ("cable", [(-127.35, 66.01), (-129.9, 77.34)], 3, {}),
]

# Mapped fences that look different from what the map says: a point near their start, and the style.
RESTYLED = [((75.8, 78.3), "guard"), ((83.2, 68.9), "hand"), ((-179.2, -225.9), "guard"), ((-221.8, -225.8), "guard"), ((-173.8, -190.3), "guard"), ((-206.8, -179.0), "guard")]

# Handrails on mapped steps that are not the usual painted ones: middle of the steps, colour ("" is bare steel), or None for none.
STAIRS = [(76, 51, None), (78, 55, None), (81, 61, None), (82, 64, None), (73, 43, "")]
