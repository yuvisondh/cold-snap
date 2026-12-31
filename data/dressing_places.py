"""Things around campus that were placed by hand, from a study of photographs. World metres, compass degrees.

Every row: kind, x, z, the direction it faces, and how sure the place is, 1 (a guess) to 5 (seen in two pictures that
agree, or on the map). Kinds are those of web/src/dressing. Extra values: n and w sizes, y height where the ground
below is not what it stands on, c colour or version, t words, s when it is out: "winter" (November to 10 April) or
"warm" (the rest of the year); without it always. web/src/dressing/season.ts has the dates.

Only positions were read off the pictures. No picture, or part of one, is in this repository.
"""

import math

# Rules place nothing inside these circles: here everything is known, or looked at and left out on purpose.
STUDIED = [
    (76, 34, 17), (40, -1, 15), (57, -16, 9), (72, 60, 15), (86, 60, 17), (72, -42, 13), (51, -49, 7), (113, 10, 12), (95, -92, 15),
    (-118, 71, 13), (-192, 64, 9), (-168, 21, 9), (-150, 27, 11), (-160, 12, 8), (-171, -213, 14),
    (-356.5, 226.5, 9), (-587.4, 229, 6), (-448, 304.8, 4), (-321.5, 201, 4.5), (-268, 321.7, 4.4),
    # In front of the wooden doors of Craigie Hall G, and of the main doors of Science B.
    (-77.5, 70.5, 3.5), (-10.4, -133.7, 2),
]

# Stretches of walk that a photograph shows without furniture, and banks too steep for a bench, which the rules know nothing
# of: middle and radius. What the rules put there is left out at the end, so that nothing else moves.
SEEN_EMPTY = [(88, -20.5, 8), (75, -5, 10), (144, 44, 3), (139.5, 37, 2), (-217, -224, 2)]

# Courts that no map shows, worked out from a photograph (University of Calgary, Yamnuska Hall, undated, before 2020).
COURTS = [
    # Between the two western wings of Yamnuska Hall: concrete with a lawn in two pieces, shrubs along both walls. Seen from
    # x = -600 to the glass front, guessed west of that. OpenStreetMap has the two walks through it, at z = 317.4 and 328.5.
    dict(
        paved=[(-607.2, 316.4), (-603, 313.6), (-599.6, 313.7), (-591.8, 314.9), (-577.1, 315.6), (-574.5, 314.8), (-571.1, 314.7), (-571.1, 333.2), (-596, 333.6), (-603, 333), (-607.2, 329.7)],
        lawns=[[(-590.7, 323.4), (-581.0, 322.8), (-580.7, 326.6), (-586.5, 327.2)], [(-601, 323.6), (-592.2, 323.1), (-588.4, 327.3), (-597, 327.4)]],
        beds=[[(-603, 311.9), (-571.1, 311.9), (-571.1, 314.7), (-574.5, 314.8), (-577.1, 315.6), (-591.8, 314.9), (-599.6, 313.7), (-603, 313.6)],
              [(-596, 333.6), (-571.1, 333.2), (-571.1, 335.8), (-596, 335.6)]],
    ),
]

SWANN_MALL = [
    # Gathering place: flag on a low timber platform, long block benches in the notch west of the walk.
    ("platform", 77.2, 33.2, 62, 4, dict(n=4, w=2.2)),
    ("flagpole", 77.2, 33.2, 62, 5, dict(n=11, w=0.9, c="canada")),
    ("block_bench", 71.45, 35.6, 62, 4, dict(n=4, w=0.6)),
    ("block_bench", 69.35, 31.7, 62, 4, dict(n=4, w=0.6)),
    ("block_bench", 81.4, 30.35, 199, 4, dict(n=4.6, w=0.55)),
    # Banners hang on the path lamps, which belong to streets, and face along the walk.
    ("banner", 74.8, 35.8, 150, 5, dict(c="red")),
    ("banner", 63.2, 17.4, 150, 3, dict(c="red")),
    ("banner", 67.8, -6.8, 80, 2, dict(c="gold")),
    ("banner", 88, 32, 20, 2, dict(c="gold")),
    ("slab", 70, 50, 62, 3, dict(t="MACKIMMIE|HUNTER COMMONS|SWANN MALL")),
    ("block_bench", 100, -10, 262, 3, dict(n=3)),
    # Court by the student commons, worked out from two photographs together (within about 0.6 m): low timber platforms
    # beside the letters, boxes round the corner from the wedge door and at the link. A third seat, whose west end is near
    # (56, -2), is left out: two walking lines cross its place.
    ("platform", 45.5, -0.3, 150, 4, dict(n=5.2, w=1.2)),
    ("platform", 38.0, 3.95, 150, 4, dict(n=4.9, w=1.2)),
    ("bollard", 50.55, -1.1, 0, 4, dict(c="dark")),
    ("bins", 58.8, -20.0, 135, 3, dict(c="black")),
    ("bins", 18.5, 10.0, 120, 3, dict(c="pair")),
    # Lamps on four pillars of the raised walk, the two western ones with banners.
    ("pier_lamp", 78.4, 47.55, 150, 5, dict(y=1.32)), ("banner", 78.4, 47.55, 150, 5, dict(y=0.62, c="red")),
    ("pier_lamp", 81.73, 53.35, 150, 5, dict(y=1.6)), ("banner", 81.73, 53.35, 150, 5, dict(y=0.9, c="gold")),
    ("pier_lamp", 88.35, 49.66, 150, 4, dict(y=1.6)), ("pier_lamp", 91.7, 55.43, 150, 4, dict(y=1.88)),
    # Beside the bridge: benches on the zigzag path, blocks to sit on in the lower court.
    ("block_bench", 63.6, 61.9, 65, 4, dict(n=3)),
    ("block_bench", 68.6, 66.2, 65, 4, dict(n=3)),
    # The one sand box that stays all year: it stands at the last pillar of the raised walk in photographs of August and October.
    ("grit", 78.85, 46.6, 61, 4, dict(n=0.75)),
    # Wire flags beside the walk, where something lies under the grass.
    ("wire_flag", 89.2, -32.4, 20, 4, dict(c="#e8316a", s="warm")), ("wire_flag", 86.4, -31.4, 75, 4, dict(c="#c9d63a", s="warm")),
    ("cube", 78.6, 74.6, 150, 2, {}), ("cube", 79.7, 75.1, 158, 2, {}), ("cube", 82.4, 75.4, 172, 2, {}), ("cube", 83.6, 75.3, 180, 2, {}),
]

LANDMARKS = [
    ("bin", 48.6, -50.6, 200, 3, {}),
    # Blocks of sandstone on the plaza with the white columns: before their near end, on the east side, and three small ones north of it.
    ("sandstone", 88.6, -90.0, 40, 3, dict(n=1.1, c="#c2a883")), ("sandstone", 90.4, -90.5, 130, 3, dict(n=1.2, c="#b89f7c")),
    ("sandstone", 92.2, -91.0, 80, 3, dict(n=1.0, c="#c2a883")), ("sandstone", 104.7, -89.7, 200, 3, dict(n=1.3, c="#cbb896")), ("sandstone", 103.4, -87.6, 235, 3, dict(n=1.5, c="#c2a883")),
    ("sandstone", 107.2, -97.0, 20, 3, dict(n=0.9, c="#c2a883")), ("sandstone", 107.0, -98.4, 100, 3, dict(n=1.0, c="#b89f7c")), ("sandstone", 108.3, -97.9, 250, 3, dict(n=0.8, c="#c2a883")),
]

QUAD = [
    # A row of five benches between the court by the student centre and the lawn, each a little further back than the last.
    # Bicycles against the round end of Craigie Hall G.
    ("rack", -86.2, 83.7, 316, 4, dict(n=3, c="black")),
    ("quad_bench", -159.34, 25.94, 330, 4, {}), ("quad_bench", -157.4, 25.0, 330, 4, {}), ("quad_bench", -155.45, 24.06, 330, 4, {}),
    ("quad_bench", -153.52, 23.12, 330, 4, {}), ("quad_bench", -151.57, 22.18, 330, 4, dict(c="back")),
]

ENGINEERING = [
    ("bins", -176.4, -214.8, 180, 4, dict(c="black")),
    ("block_bench", -177.6, -211.6, 90, 3, dict(n=2.4, w=0.5)), ("block_bench", -177.6, -206.6, 90, 3, dict(n=2.4, w=0.5)), ("block_bench", -177.6, -201.6, 90, 3, dict(n=2.4, w=0.5)),
    ("rack", -161.2, -220.4, 180, 3, dict(n=7, c="black")),
    ("grit", -164.4, -219.4, 180, 4, dict(s="winter")),
]

STUDENT_CENTRE = [
    # Court at the south-east door. All places are worked out from one photograph, whose camera stood at (-150, 18):
    # the two doors, the big round vent and the direction of the paving fit within a few pixels.
    ("bollard", -158.6, 24.4, 0, 4, dict(c="cast")), ("ash", -156.4, 11.7, 120, 4, dict(c="grey")), ("pedestal", -155.6, 11.2, 330, 4, {}),
    ("bins", -164.0, 10.0, 118, 4, dict(c="pair")), ("bins", -173.4, 13.6, 150, 4, dict(c="pair")),
    ("vent", -151.0, 12.5, 0, 3, dict(n=2.4)), ("island", -156.3, 20.7, 0, 4, dict(n=3.3)),
    # The words are made up; the chalk is in the photograph.
    ("chalk", -155.1, 15.3, 118, 4, dict(t="YOU GOT|THIS", c="#cf4a63", s="warm")),
]

# The air shaft with two red plates on its side, from the same photograph.
RED_PLATES = (-162.6, 17.5)

# Planted islands in the paving that no map has: x, z, radius. Juniper round a small tree, from the same photograph.
ISLANDS = [(x, z, more["n"] / 2) for k, x, z, _, _, more in STUDENT_CENTRE if k == "island"]

SCIENCE = [
    # Walk along Science A: two bicycle racks by the wall, low lights along the juniper bed on the other side.
    ("rack", 60.23, -96.41, 152, 3, dict(n=4, c="black")), ("rack", 74.0, -104.2, 152, 3, dict(n=4, c="black")),
    ("bollard_lit", 63.2, -92.2, 332, 3, {}), ("bollard_lit", 75.5, -99.2, 332, 3, {}), ("bollard_lit", 88.5, -107.0, 332, 3, {}), ("bollard_lit", 101.5, -114.4, 332, 3, {}),
    # Front of Science B in a photograph of about 2015: a wide square tub before the glass, benches and a rack along the brick wall.
    ("tub", -16.6, -129.8, 161, 3, dict(n=2)), ("bench_back", -6.2, -135.2, 181, 3, dict(c="grey")), ("rack", -2.2, -135.2, 1, 3, dict(n=6, c="black")),
    ("bench_back", 2.0, -135.3, 181, 3, dict(c="grey")),
]

# Forecourt of the energy building (EEEL), from four photographs: about 2011, a summer evening, a winter day and a November day
# after 2018. Two cameras are solved with a free middle of the picture; both put the pale rock at the same place within 0.1 m.
ENERGY = [
    # Pieces of brick vaults in the two beds. Five show in the evening picture. Places within about 2 m, between the City's trees and
    # off the walking lines; how each is turned is mostly a guess.
    ("vault", -59.5, -311.3, 193, 3, dict(n=2.4)), ("vault", -31.2, -312.1, 280, 3, dict(n=2)), ("vault", -30.8, -309.95, 280, 3, dict(n=2)),
    ("vault", -27.4, -311.3, 205, 2, dict(n=2.4)),
    ("stone", -66.9, -319.5, 200, 4, dict(n=1.7, w=1.75, c="#b3a68f")),
    ("stone", -71.2, -311.3, 60, 4, dict(n=1.15, w=0.7, c="#3b4047")), ("stone", -67.4, -310.6, 130, 3, dict(n=1.2, w=0.6, c="#3f444a")),
    # Long benches on both sides of the walk, their backs to the beds. Two more, west of the last one, are left out: a walking line
    # runs through their place.
    ("quad_bench", -69.1, -314.4, 0, 3, {}), ("quad_bench", -66.6, -315.15, 0, 3, dict(c="back")), ("quad_bench", -64.3, -315.7, 0, 3, dict(c="back")),
    ("quad_bench", -69.9, -319.55, 180, 3, dict(c="back")),
    # What grows in it in summer is a guess.
    ("tub", -41.2, -314.5, 75, 3, dict(n=0.96, c="steel")),
]

EDUCATION = [
    # Court between the education blocks, 9 July 2025: red chairs along the wall.
    ("red_chair", 201.4, 122.6, 66, 4, dict(s="warm")), ("red_chair", 202.2, 124.0, 60, 4, dict(s="warm")), ("red_chair", 204.0, 126.6, 330, 4, dict(s="warm")),
]

HOMES = [
    # Cascade Hall: a pair of boxes on each side of the porch, and a name board by the eastern one. The scale is that of the porch,
    # 6 m wide on the plan of the model: within half a metre. Olympus Hall: one bin and a small rack by the porch.
    ("bins", -581.6, 229.5, 180, 4, dict(c="pair")), ("bins", -593.9, 229.7, 180, 4, dict(c="pair")), ("panel", -583.3, 229.0, 180, 4, dict(t="CASCADE HALL")),
    ("bin", -446.5, 304.5, 82, 4, {}), ("rack", -449.0, 310.5, 15, 3, dict(n=3, c="black")),
    # Drums of gravel concrete at the older halls: by the canopy posts of the Dining Centre, and on both sides of the way to Rundle Hall.
    ("bin", -318.1, 198.6, 327, 3, dict(c="cast")), ("bin", -324.89, 204.01, 327, 3, dict(c="cast")),
    ("bin", -268.3, 319.9, 282, 3, dict(c="cast")), ("bin", -269.1, 323.6, 282, 3, dict(c="cast")),
    # Yamnuska Hall, court between the western wings: benches on pale concrete feet, three with a back (camera solved, 1 to 2 m).
    ("quad_bench", -598.1, 314.9, 180, 3, dict(c="back")), ("quad_bench", -582.4, 316.3, 180, 3, dict(c="back")), ("quad_bench", -573.4, 315.8, 270, 3, {}),
    ("quad_bench", -574.2, 331.7, 270, 3, dict(c="back")), ("quad_bench", -581.9, 332.1, 0, 3, {}),
]

# Tennis courts and playing fields west of the Oval, from one photograph taken from the air in summer. Its camera is solved with the
# corners of the courts and the lines of the soccer field: within 3 m. Heights are measured against the hoops, whose rings hang at
# 3.05 m. The courts, nets and soccer field are mapped, see SPORT_RUNS.
HOOPS = [(-600.5, 133.8, 90), (-600.5, 157.0, 90), (-562.4, 133.8, 270), (-562.4, 157.0, 270)]
SPORT = [
    *[("hoop", x, z, h, 4, {}) for x, z, h in HOOPS], *[("lane", x, z, h, 3, {}) for x, z, h in HOOPS],
    # One more behind the northern court and two behind the southern one, without painted lanes. A tree hides the north-west corner.
    ("hoop", -570.0, 117.1, 180, 3, {}), ("hoop", -569.5, 175.5, 0, 3, {}), ("hoop", -589.0, 175.5, 0, 3, {}),
    # Floodlights: three round the courts, one beside the soccer field, three in a row south of it. The photograph cuts off the last one.
    ("mast", -601.7, 176.8, 34, 4, dict(n=10, c="steel")), ("mast", -561.2, 115.9, 214, 4, dict(n=10, c="steel")), ("mast", -594.9, 180.1, 22, 2, dict(n=10, c="steel")),
    ("mast", -622.0, 92.0, 337, 3, dict(n=19)), ("mast", -613.5, 129.0, 180, 4, dict(n=15)), ("mast", -645.6, 129.0, 180, 4, dict(n=15)), ("mast", -675.3, 128.5, 180, 2, dict(n=15)),
    ("bin", -600.35, 136.9, 90, 3, dict(c="drum")), ("bin", -561.5, 168.1, 270, 3, dict(c="drum")),
]

# Red garden chairs, more than 200 of them since April 2026, "in high-traffic areas" (University news, 29 April 2026).
# The photograph (11 April 2026) shows groups of two to five on the lawn beside a walk. Which lawns is not said, so these
# are guesses (2): x, z, how many. The script moves each group to free ground close by and turns it to the walk.
RED_CHAIRS = [
    (-104, 44, 4), (-88, 58, 3), (-122, 40, 3), (-138, 58, 2), (-146, 44, 4), (-100, 28, 2),
    (30, 22, 3), (22, 8, 2), (92, 12, 3), (98, -24, 2), (128, -44, 3),
    (150, -92, 3), (36, -78, 4), (-22, -88, 3), (-160, 40, 3), (-206, 32, 2),
    (-104, -128, 3), (-150, -196, 4), (-92, -210, 3), (-40, -218, 2), (12, -300, 3),
    (300, 62, 3), (196, -14, 2), (-326, 186, 4), (-376, 214, 3), (-214, 96, 2), (-52, 84, 3),
]

THINGS = [*SWANN_MALL, *LANDMARKS, *QUAD, *ENGINEERING, *STUDENT_CENTRE, *SCIENCE, *ENERGY, *EDUCATION, *HOMES, *SPORT]

# Tennis courts: middle of each and direction. Lines and nets have the usual measures. Those west of the Oval show in a photograph, too
# small to measure; of the eight beside the Volleydome only the map tells.
TENNIS = [(-580.1, z, 0) for z in (124.35, 138.55, 152.75, 166.65)] + [(x, z, 62.8) for x, z in (
    (339.52, 460.71), (351.48, 454.64), (363.44, 448.57), (375.4, 442.49), (387.38, 436.4), (399.28, 430.36), (411.21, 424.31), (423.17, 418.24))]


def across(x, z, h):
    """The two posts of a net over the middle of a court."""
    ox, oz = -6.4 * math.sin(math.radians(h)), 6.4 * math.cos(math.radians(h))
    return [(round(x - ox, 2), round(z - oz, 2)), (round(x + ox, 2), round(z + oz, 2))]



def soccer(x, z, h, long, wide):
    """Lines and goals of a soccer field with the usual measures of its areas. h is the direction of its long axis."""
    ex, ez = math.sin(math.radians(h)), -math.cos(math.radians(h))
    on = lambda a, b: (round(x + ex * a - ez * b, 2), round(z + ez * a + ex * b, 2))
    l, w = long / 2, wide / 2
    lines = [[on(-l, w), on(l, w)], [on(-l, -w), on(l, -w)], [on(0, -w), on(0, w)], [on(9.15 * math.cos(math.tau * i / 64), 9.15 * math.sin(math.tau * i / 64)) for i in range(65)]]
    for end in (-1, 1):
        lines.append([on(end * l, -w), on(end * l, w)])
        for deep, half in ((16.5, 20.16), (5.5, 9.16)):
            inner = end * (l - deep)
            lines += [[on(end * l, -half), on(inner, -half)], [on(end * l, half), on(inner, half)], [on(inner, -half), on(inner, half)]]
    return [("field_line", p, 4, dict(s="warm")) for p in lines], [on(l, 0), on(-l, 0)]


# Field 2. The areas and the circle fit the photograph within 2 m. Its touchlines are nearer to the middle than on the map: 58 m apart, not
# 62. No arcs show at the penalty areas. The western goal is outside the picture.
FIELD, GOALS = soccer(-631.4, 57.35, 67, 93.3, 58)

# Positions of these come from OpenStreetMap and are written to data/osm/, some moved up to a metre off a walking line.
# How they look and which way they face was studied.
MAPPED = [
    ("bird", 72.28, -42.28, 180, 5, {}),
    ("painted_rock", 50.6, -48.75, 200, 4, {}),
    ("garden_ring", 112.8, 9.65, 0, 5, {}),
    # The map has the white columns on a lawn 25 m further east. Two photographs (about 2014 and 2016) show them on the round
    # plaza of the City's map, seen from the end in one and from the front in the other.
    ("colonnade", 95.5, -95.0, 148, 4, {}),
    ("olympic_arch", -192.1, 64.24, 90, 5, {}),
    # Two works before the energy building; the map has the vault as one point, about a metre from here. It is the largest.
    ("cloak", -69.1, -312.5, 180, 5, {}), ("vault", -54.0, -312.15, 193, 4, dict(n=2.4, w=2.8)),
    *[("court", x, z, h, 5, {}) for x, z, h in TENNIS],
    ("goal", *GOALS[0], 247, 4, dict(s="warm")), ("goal", *GOALS[1], 67, 2, dict(s="warm")),
    ("deck_bench", -110.82, 73.29, 335, 5, {}), ("deck_bench", -114.0, 75.09, 335, 5, {}), ("deck_bench", -122.98, 80.36, 335, 5, {}),
    ("deck_bench", -107.2, 66.4, 270, 5, {}), ("deck_bench", -116.4, 64.75, 180, 5, {}), ("deck_bench", -118.81, 64.7, 180, 5, {}),
    # Study patio by the Dining Centre (built 2024, photographs of October 2024): stones at its north-east end, two sets
    # of tables, a wave to lie on, lights round the rim, boxes across the walk behind it.
    ("stone_circle", -353.6, 222.6, 216, 4, {}), ("patio_set", -356.13, 226.08, 216, 4, {}), ("patio_set", -357.83, 228.42, 216, 4, {}),
    ("wave", -359.6, 230.85, 36, 4, {}), ("bins", -353.0, 231.2, 315, 4, dict(c="black")),
    ("path_light", -355.7, 219.9, 0, 4, {}), ("path_light", -358.5, 223.7, 0, 4, {}), ("path_light", -361.2, 227.5, 0, 4, {}), ("path_light", -358.6, 232.6, 0, 3, {}),
]

# Mapped things that are something else in photographs: where on the map, kind, extra. The kerb before the energy building has
# three steel posts at the crossing; what the map calls bollards on both sides of it are stones. `at` moves one off a walking line.
KNOWN_AS = [
    ((-66.4, -307.8), "stone", dict(n=1.0, w=0.72, c="#8d857a")), ((-61.8, -307.8), "stone", dict(n=0.85, w=0.6, c="#7d7468")),
    ((-57.0, -307.9), "stone", dict(n=0.95, w=0.68, c="#8a8175")), ((-52.4, -308.0), "stone", dict(at=(-53.3, -307.9), n=0.8, w=0.55, c="#6f675d")),
    ((-47.3, -307.9), "stone", dict(n=0.8, w=0.6, c="#7d7468")), ((-36.7, -307.8), "stone", dict(at=(-37.65, -307.9), n=0.6, w=0.42, c="#66543f")),
    ((-31.6, -307.7), "stone", dict(at=(-30.6, -307.6), n=0.75, w=0.5, c="#4b4a4a")),
    ((-57.6, -319.6), "quad_bench", {}), ((-24.9, -319.6), "quad_bench", {}),
]

# Rails and fences: kind, points, how sure, extra. `y` is the height of what they stand on at every point.
RUNS = [
    # Sides of the raised walk to Professional Faculties, along the City's parapets, standing on its paving (`decks` in data/osm/streets.json).
    ("bridge", [(78.4, 47.55), (91.7, 70.74)], 5, dict(y=[0.1, 1.23])),
    ("bridge", [(85.0, 43.9), (98.4, 66.95)], 5, dict(y=[0.1, 1.23])),
    # Low wall round the north-west side of the plaza with the white columns, along its edge on the City's map.
    ("seat_wall", [(86.25, -92.3), (86.4, -93.0), (87.55, -94.8), (92.4, -99.35), (93.45, -100.0), (96.8, -101.3), (98.95, -102.1)], 3, {}),
    # Wire fence round the tennis courts along the edge of the City's asphalt, open where the path arrives. 3.7 m high in the photograph,
    # so 12 feet. A gate does not show.
    ("tall_link", [(-562.05, 166.95), (-562.05, 175.95), (-600.85, 175.85), (-600.9, 116.65), (-562.05, 116.75), (-562.05, 165.45)], 4, {}),
    # Yellow rope behind the bicycles by the engineering doors.
    ("rope", [(-164.8, -221.9), (-157.0, -221.9)], 3, dict(s="winter")),
]

# The same, with lines from OpenStreetMap: the pool in the quad and the foot bridge over it.
MAPPED_RUNS = [
    *[("tennis_net", across(*court), 5, {}) for court in TENNIS], *FIELD,
    # Boards 3 to 7 cm above the ground, so that no grass comes through.
    ("deck", [(-125.93, 80.37), (-109.63, 71.18)], 4, dict(w=3, y=[0.745, 0.625])),
    ("rim", [(-125.93, 80.37), (-109.63, 71.18), (-109.5, 65.02), (-122.19, 65.67)], 4, {}),
    ("cable", [(-122.85, 66.31), (-126.05, 80.25)], 5, {}),
    ("cable", [(-127.35, 66.01), (-129.9, 77.34)], 3, {}),
    # The pool west of the foot bridge, between its lawn and the water: open like the other one, whose edge photographs show.
    ("rim", [(-127.45, 66.01), (-136.46, 66.53), (-130.01, 77.34)], 3, {}),
    # Sides of the raised walk from the end of its parapets to the terraces of Murray Fraser Hall and Professional Faculties, whose
    # models have the rest of these rails. The map has both, on the east 1 m too far in; how they look there is a guess.
    ("guard", [(94.25, 75.77), (92.71, 73.03), (91.7, 70.74)], 4, dict(y=[1.42, 1.34, 1.23])),
    ("guard", [(98.4, 66.95), (100.86, 70.72)], 3, dict(y=[1.23, 1.42])),
]

# Mapped fences that look different from what the map says: a point near their start, and the style.
RESTYLED = [((83.2, 68.9), "hand"), ((-179.2, -225.9), "guard"), ((-221.8, -225.8), "guard"), ((-173.8, -190.3), "guard"), ((-206.8, -179.0), "guard"),
            ((439.4, 430.1), "tall_link")]  # Round eight tennis courts, as high as the one that a photograph shows.

# Handrails on mapped steps that are not the usual painted ones: middle of the steps, colour ("" is bare steel), or None for none,
# then the colour of wire panels under the rail, then how many metres before the top the left and the right rail end.
STAIRS = [
    (76, 51, None), (78, 55, None), (81, 61, None), (82, 64, None), (73, 43, ""),
    # West entrance of CCIT, dark red with a darker mesh, from the photograph: the steps, and the ramp for wheelchairs beside them. At
    # the top the rail on the outside of the ramp meets the one on the steps, and the inner one ends at the wall of the porch.
    (-336.9, -269.63, "#6e2722", "#45161a", (0.87, 0)), (-335.0, -291.47, "#6e2722", "#45161a", (2.35, -0.14)),
]

# Ground under works that stand in beds, so that nothing is planted through them: x, z, heading, width, length. A little less
# than they cover, because without the bed there is grass.
IN_BEDS = [(x, z, h, more.get("w", 2) - 0.1, more["n"] - 0.1) for k, x, z, h, _, more in (*ENERGY, *MAPPED) if k == "vault"] + [
    (x, z, 0, 1.3, 1.3) for k, x, z, *_ in MAPPED if k == "cloak"]
