"""Plants placed from photos stand in open ground, and nothing the City data guessed is left where photos show otherwise."""
import json
from pathlib import Path

import shapely
from shapely import STRtree
from shapely.geometry import LineString, Point, Polygon
from shapely.validation import make_valid

DATA = Path(__file__).parents[1]
CITY = json.loads((DATA / "city/trees.json").read_text())
FILE = json.loads((DATA / "osm/planting.json").read_text())
GROUND = json.loads((DATA / "osm/ground.json").read_text())
ROWS = FILE["rows"]
GONE = set(FILE["gone"])
WILLOW = len(CITY["kinds"]) + 1
LEFT = [r for i, r in enumerate(CITY["rows"]) if i not in GONE]


def points(rows):
    return shapely.points([r[:2] for r in rows])


def inside(shapes, rows):
    """How many plants stand inside any of the shapes."""
    return len(set(STRtree(shapes).query(points(rows), predicate="within")[0]))


def areas(name):
    return [make_valid(Polygon(r[0], r[1:])) for r in GROUND[name]]


def test_rows_fit_the_city_file():
    assert FILE["columns"][:6] == CITY["columns"]
    # The willow follows the City's kinds and the clipped hedge, see `plantCampus` in web/src/nature/place.ts.
    assert all(0 <= r[2] < CITY["kinds"].index("boulder") or r[2] == WILLOW for r in ROWS)
    assert FILE["gone"] == sorted(GONE) and FILE["gone"][-1] < len(CITY["rows"])


def test_none_in_a_building():
    buildings = json.loads((DATA / "city/buildings.json").read_text())
    faces = [make_valid(Polygon([(x, z) for x, _, z in f])) for b in buildings for f in b["faces"]]
    assert inside([f for f in faces if f.area > 0.01], ROWS) == 0


def test_none_on_the_new_walks():
    paved = areas("walks") + [make_valid(Polygon(p["rings"][0], p["rings"][1:])) for p in GROUND["pavers"]]
    assert inside(paved, LEFT) == 0
    assert inside(paved, ROWS) == 0


def test_doors_are_free():
    """From every door to the outside, 3 m straight out and half a metre to both sides."""
    doors = [o for o in json.loads((DATA / "osm/openings.json").read_text()) if o["kind"] == "door"]
    assert len(doors) > 100
    ways = [LineString([(d["x"], d["z"]), (d["x"] + 3 * d["ax"], d["z"] + 3 * d["az"])]) for d in doors]
    in_front = [w.buffer(max(1.5, d["width"] / 2 + 0.5), cap_style="flat") for w, d in zip(ways, doors)]
    assert inside(in_front, [*LEFT, *ROWS]) == 0
    assert not any(way.intersects(LineString(h)) for way in in_front for h in FILE["hedges"])


def test_no_conifer_reaches_over_the_way_to_a_door():
    """Their branches come down to the ground. The trunk keeps seven tenths of the crown away from the ground before a door and from the lines there."""
    doors = [o for o in json.loads((DATA / "osm/openings.json").read_text()) if o["kind"] == "door"]
    ways = [LineString([(d["x"], d["z"]), (d["x"] + 3 * d["ax"], d["z"] + 3 * d["az"])]).buffer(max(1.5, d["width"] / 2 + 0.5), cap_style="flat") for d in doors]
    paths = json.loads((DATA / "osm/paths.json").read_text())
    spot = [(n["x"], n["z"]) for n in paths["nodes"]]
    lines = [LineString([spot[e["a"]], *map(tuple, e.get("walk", e.get("pts", []))), spot[e["b"]]]) for e in paths["edges"] if "in" not in e and not e.get("shut")]
    close = shapely.union_all([Point(d["x"], d["z"]).buffer(8) for d in doors])
    ways.append(shapely.union_all(lines).intersection(close))
    needles = {CITY["kinds"].index(k) for k in ("spruce", "bluespruce", "pine")}
    reach = [Point(r[:2]).buffer(r[4] * 0.69) for r in [*LEFT, *ROWS] if r[2] in needles]
    assert len(reach) > 8000
    assert not len(STRtree(reach).query(ways, predicate="intersects")[0])


def test_no_guessed_tree_stands_on_a_line_people_walk():
    """The City's surveyed trees and those of OpenStreetMap keep their places, whatever the line does."""
    first = next(i for i, r in enumerate(CITY["rows"]) if abs(r[5] * 200 - round(r[5] * 200)) > 1e-6)
    assert 1000 < first < 2000
    paths = json.loads((DATA / "osm/paths.json").read_text())
    spot = [(n["x"], n["z"]) for n in paths["nodes"]]
    lines = STRtree([LineString([spot[e["a"]], *map(tuple, e.get("walk", e.get("pts", []))), spot[e["b"]]]) for e in paths["edges"] if "in" not in e and not e.get("shut")])
    trunks = [Point(r[:2]).buffer(r[5] + 0.29) for i, r in enumerate(CITY["rows"]) if i >= first and i not in GONE and r[5] > 0]
    assert not len(lines.query(trunks, predicate="intersects")[0])


def test_stairs_are_free():
    """People walk up and down there, so nothing may grow out of a step."""
    steps = json.loads((DATA / "osm/streets.json").read_text())["steps"]
    flights = [LineString(zip(s["p"][::2], s["p"][1::2])).buffer(s["w"] / 2, cap_style="square") for s in steps]
    assert inside(flights, [*LEFT, *ROWS]) == 0


def test_none_through_the_deck_of_the_solar_house():
    """The rule needs the finished models, which are not in git. These two spruces are the ones it was made for."""
    deck = Polygon([(-324, -196.5), (-308, -196.5), (-308, -193.9), (-324, -193.9)])
    assert inside([deck], [*LEFT, *ROWS]) == 0


def test_no_spruce_left_on_the_prairie():
    needles = [CITY["kinds"].index(k) for k in ("spruce", "bluespruce", "pine")]
    assert inside(areas("prairie"), [r for r in LEFT if r[2] in needles]) == 0


def test_trunks_keep_apart():
    rows = [r for r in [*LEFT, *ROWS] if r[5] > 0]
    trunks = points(rows)
    a, b = STRtree(trunks).query(trunks, predicate="dwithin", distance=1.4)
    # The stems of a thicket of young aspens stand closer, but not in each other.
    young = [r[2] == CITY["kinds"].index("aspen") and r[3] <= 7 for r in rows]
    assert not [(rows[i], rows[j]) for i, j in zip(a, b) if i < j and not (young[i] and young[j] and trunks[i].distance(trunks[j]) > 0.6)]


def test_letters_at_hnsc_stay_in_view():
    letters = LineString([(47, -6), (36.5, 0.5)])
    for row, point in zip(ROWS, points(ROWS)):
        assert point.distance(letters) > (0.5 if row[3] < 0.5 else 1.5)


def test_hedges_are_clear():
    """The mapped hedges cross no building, and nothing else that grows low stands in them."""
    lines = [LineString(h) for h in FILE["hedges"]]
    assert len(lines) == 17
    buildings = json.loads((DATA / "city/buildings.json").read_text())
    faces = [make_valid(Polygon([(x, z) for x, _, z in f])) for b in buildings for f in b["faces"]]
    assert len(STRtree(faces).query([h.buffer(0.5) for h in lines], predicate="intersects")[0]) == 0
    assert inside([h.buffer(1.4) for h in lines], [r for r in LEFT if r[5] == 0]) == 0


def test_student_centre_plaza_as_in_the_photo():
    """A thin willow over juniper in a round island, a willow hedge by the lawn, and nothing in front of the round tower."""
    near = lambda x, z, metres, rows: [r for r in rows if (r[0] - x) ** 2 + (r[1] - z) ** 2 < metres**2]
    island = near(-156.5, 20.4, 1.75, ROWS)
    assert [r[2] for r in island if r[5] > 0] == [WILLOW]
    assert {r[2] for r in island if r[5] == 0} == {CITY["kinds"].index("juniper")}
    for x, z in [(-170, 35), (-170, 30), (-170.5, 27), (-171.5, 21.5)]:
        assert near(x, z, 0.8, [r for r in ROWS if r[2] == WILLOW and 2 <= r[3] <= 2.5])
    assert not [r for r in LEFT if r[2] == CITY["kinds"].index("bluespruce") and -175 < r[0] < -168 and 17 < r[1] < 27]
    assert not near(-151, 12.5, 1.5, [*LEFT, *ROWS])


def near(x, z, metres, rows):
    return [r for r in rows if (r[0] - x) ** 2 + (r[1] - z) ** 2 < metres**2]


def test_mall_has_thickets_and_the_old_elm():
    """Photos of the mall show dense groups of 9 to 15 young aspens and one big elm between the student commons and the tower."""
    aspen, elm = CITY["kinds"].index("aspen"), CITY["kinds"].index("elm")
    for x, z in [(46, 6.5), (52.3, 9.6), (67.4, 34.9), (78.4, 26)]:
        stems = near(x, z, 1.8, [r for r in ROWS if r[2] == aspen])
        assert 8 <= len(stems) <= 15, (x, z, len(stems))
        assert all(3 < r[3] <= 7 for r in stems)
    assert [r[3] for r in near(43.47, 14.71, 1, [*LEFT, *ROWS]) if r[2] == elm and r[3] > 9]


def test_library_glass_has_low_shrubs():
    """Low silvery shrubs stand along the glass at the west corner, with lower, looser juniper before them."""
    juniper = CITY["kinds"].index("juniper")
    glass = LineString([(-104.6, 22.5), (-95.8, 43.6), (-72, 48.4)])
    by = [r for r in ROWS if glass.distance(shapely.Point(r[:2])) < 2.6]
    back, front = ([r for r in by if r[2] == kind] for kind in (WILLOW, juniper))
    assert len(back) > 70 and 25 < len(front) < 45
    mean = lambda rows, value: sum(map(value, rows)) / len(rows)
    out = lambda r: glass.distance(shapely.Point(r[:2]))
    assert mean(back, out) < mean(front, out) and mean(back, lambda r: r[3]) > mean(front, lambda r: r[3]) + 0.2
