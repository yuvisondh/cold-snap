"""Ways through an invented building of two floors: every room is reached, no line goes through a wall, and the lift does for wheels."""
import collections
import sys
from pathlib import Path

import pytest
from shapely.geometry import LineString, Polygon
from shapely.ops import unary_union

sys.path.insert(0, str(Path(__file__).parents[1]))
from atlas_paths import listed, shortest, with_atlas  # noqa: E402


def box(x1, z1, x2, z2):
    return [x1, z1, x2, z1, x2, z2, x1, z2]


def space(name, use, *rings, y=0):
    return {"id": name, "floor": name[0], "use": use, "rings": list(rings), "y": y, "public": True}


def door(name, a, b, *joins, y=0, kind="door", **more):
    return {"id": name, "a": a, "b": b, "kind": kind, "joins": list(joins), "y": y, **more}


# A corridor with a bend round the block at 3..20, 3..20. Walls are 0.2 thick. West of it stairs, in the south a hall with the lift.
BENT = [0, 0, 20, 0, 20, 3, 3, 3, 3, 14, 0, 14]
STAIRS = box(-6.2, 4, -0.2, 8)
SHED = {
    "spaces": [
        space("1.100Z", "hall", BENT), space("1.101Z", "hall", box(0, 14, 9, 20)), space("1.10", "room", box(12, 3.2, 20, 9)),
        space("1.11", "front", box(12, 9.2, 20, 14)), space("1.01Y", "stairs", STAIRS), space("1.12", "room", box(20.2, 3.2, 24, 9)),
        {**space("1.102Z", "hall", box(9.2, 14.2, 20, 20), y=-1), "parts": [{"what": "steps", "line": [10, 17, 0, 12, 17, -1], "wide": 5.6}]},
        space("1.13", "room", box(20.2, 14.2, 24, 20), y=-1), space("1.14", "room", box(-6, 14.2, 0, 20)),
        space("2.200Z", "hall", BENT, y=4), space("2.20", "room", box(12, 3.2, 20, 9), y=4), space("2.21", "room", box(3.2, 3.2, 11.8, 9), y=4),
        space("2.01Y", "stairs", STAIRS, y=4),
    ],
    "openings": [
        door("1a", [3, 20.1], [5, 20.1], "1.101Z", "outside"), door("1b", [0, 14], [3, 14], "1.100Z", "1.101Z", kind="open"),
        door("1c", [18, 3.1], [19, 3.1], "1.100Z", "1.10"), door("1d", [-0.1, 5], [-0.1, 6], "1.100Z", "1.01Y"),
        door("1e", [13, 9.1], [14, 9.1], "1.10", "1.11", closed=True), door("1f", [20.1, 5], [20.1, 6], "1.10", "1.12"),
        door("1g", [9.1, 15], [9.1, 16], "1.101Z", "1.102Z"), door("1h", [20.1, 15], [20.1, 16], "1.102Z", "1.13", y=-1),
        door("1i", [0, 15], [0, 19], "1.101Z", "1.14", kind="open"),
        door("2a", [18, 3.1], [19, 3.1], "2.200Z", "2.20", y=4, closed=True), door("2b", [-0.1, 5], [-0.1, 6], "2.200Z", "2.01Y", y=4),
        door("2c", [3.1, 5], [3.1, 6], "2.200Z", "2.21", y=4), door("2d", [11.9, 5], [11.9, 6], "2.21", "2.20", y=4),
    ],
    "stairs": [{"id": "up", "foot": "1.01Y", "top": "2.01Y", "flights": [
        {"line": [-2, 4.9, 0, -5, 4.9, 2], "wide": 1.6}, {"line": [-5, 7.1, 2, -2, 7.1, 4], "wide": 1.6}]},
        # In the atlas, but nobody knows its steps.
        {"id": "unknown", "foot": "1.101Z", "top": "2.200Z"}],
    "lifts": [{"id": "L", "kind": "people", "stops": [
        {"floor": "1", "y": 0, "space": "1.100Z", "door": [0, 12, 0, 13]}, {"floor": "2", "y": 4, "space": "2.200Z", "door": [0, 12, 0, 13]}]}],
}
# The public map: a path that ends at the door of the shed, one line through the shed that the atlas replaces, and the house next door.
MAP = {
    "nodes": [{"x": 4, "z": 40}, {"x": 5, "z": 21}, {"x": 5, "z": 15, "y": 0.5}, {"x": 30, "z": 15, "y": 0}],
    "edges": [{"a": 0, "b": 1, "m": 19, "kind": "outdoor", "on": "path"}, {"a": 1, "b": 2, "m": 6, "kind": "indoor", "on": "corridor", "in": "SHED"},
              {"a": 2, "b": 3, "m": 25, "kind": "indoor", "on": "corridor", "in": "NEXT"}],
    "places": {"SHED": {"entrances": [{"node": 1, "kind": "yes", "wall": [5, 20.2], "facing": 180}]}},
}


@pytest.fixture(scope="module")
def paths():
    return with_atlas(MAP, {"SHED": SHED}, [])


def line(paths, e):
    at = lambda i: (paths["nodes"][i]["x"], paths["nodes"][i]["z"])
    return [at(e["a"]), *map(tuple, e.get("pts", [])), at(e["b"])]


def reached(paths, usable=lambda e: True):
    near = collections.defaultdict(set)
    for e in paths["edges"]:
        if usable(e):
            near[e["a"]].add(e["b"]), near[e["b"]].add(e["a"])
    seen, todo = {0}, [0]
    while todo:
        new = near[todo.pop()] - seen
        seen |= new
        todo += new
    return seen


def rooms(paths):
    return {name: [d["node"] for d in place["entrances"]] for name, place in paths["places"].items() if " " in name}


def test_every_room_is_reached_from_outside(paths):
    assert set(rooms(paths)) == {"SHED 10", "SHED 12", "SHED 13", "SHED 14", "SHED 20", "SHED 21"}
    assert all(node in reached(paths) for nodes in rooms(paths).values() for node in nodes)


def test_wheels_take_the_lift_and_no_steps(paths):
    """Room 13 lies behind a few steps inside one hall."""
    level = reached(paths, lambda e: e["kind"] != "stairs" and not e.get("noWheels"))
    assert {name for name, nodes in rooms(paths).items() if not level & set(nodes)} == {"SHED 13"}
    upper = reached(paths, lambda e: e["on"] != "elevator")
    assert all(node in upper for nodes in rooms(paths).values() for node in nodes)
    assert not any(node in reached(paths, lambda e: e["kind"] != "stairs" and e["on"] != "elevator") for node in rooms(paths)["SHED 20"])


def test_no_line_goes_through_a_wall(paths):
    for floor, y in (("1", 0), ("2", 4)):
        free = [Polygon(list(zip(s["rings"][0][::2], s["rings"][0][1::2]))) for s in SHED["spaces"] if s["floor"] == floor and s["use"] in ("hall", "stairs") or s["id"] in ("1.10", "2.21")]
        holes = [LineString([o["a"], o["b"]]).buffer(0.25) for o in SHED["openings"] if o["id"][0] == floor and not o.get("closed")]
        inside = unary_union([*free, *holes, Polygon([(3, 20.1), (5.5, 20.1), (5.5, 22), (3, 22)])]).buffer(0.01)
        for e in paths["edges"]:
            if e.get("in") == "SHED" and e["kind"] == "indoor" and y in (paths["nodes"][e[end]].get("y") for end in "ab") and e["on"] == "corridor":
                assert inside.covers(LineString(line(paths, e))), line(paths, e)


def test_a_way_bends_round_the_corner_and_stays_off_it(paths):
    [[node]] = [rooms(paths)["SHED 10"]]
    lines = [LineString(line(paths, e)) for e in paths["edges"] if node in (e["a"], e["b"])]
    block = Polygon([(3, 3), (20, 3), (20, 14), (3, 14)])
    assert lines and all(l.distance(block) > 0.4 for l in lines if l.length > 10)


def small(*rings, extra=(), **more):
    """A building of one floor: a hall with a door to the street at 1, 0 and a room behind a door at 19, 9."""
    spaces = [{**space("1.1Z", "hall", *rings), **more}, space("1.2", "room", box(20.2, 6, 24, 10)), space("1.3", "front", box(0, 10.2, 20, 12))]
    openings = [door("1a", [0.5, -0.1], [1.5, -0.1], "1.1Z", "outside"), door("1b", [20.1, 8.5], [20.1, 9.5], "1.1Z", "1.2"), *extra]
    there = {"nodes": [{"x": 1, "z": -1}], "edges": [], "places": {"SHED": {"entrances": [{"node": 0, "kind": "yes", "wall": [1, -0.2], "facing": 0}]}}}
    return with_atlas(there, {"SHED": {"spaces": spaces, "openings": openings, "stairs": [], "lifts": []}}, [])


def test_one_door_in_a_niche_draws_no_other_line_to_the_wall():
    """The door of the room lies at the end of a niche half a metre wide. The corner of the hall, at 10, 4, still keeps its distance."""
    made = small([0, 0, 14, 0, 14, 8.75, 20, 8.75, 20, 9.25, 14, 9.25, 14, 12, 10, 12, 10, 4, 0, 4])
    [e] = [e for e in made["edges"] if e.get("in") == "SHED"]
    assert LineString(line(made, e)).distance(Polygon([(0, 4), (10, 4), (10, 12), (0, 12)])) > 0.4


@pytest.mark.parametrize("about", [{"closed": True}, {"shut": True}, {}])
def test_a_line_goes_round_a_shut_door_and_the_front_of_a_closed_part_in_the_hall(about):
    made = small(box(0, 0, 20, 10), extra=[door("1c", [9, 2], [9, 6], "1.1Z", "1.3", **about)])
    [e] = [e for e in made["edges"] if e.get("in") == "SHED"]
    assert LineString(line(made, e)).distance(LineString([(9, 2), (9, 6)])) > 0.4


def test_a_hall_too_narrow_to_walk_in_has_no_line():
    assert not [e for e in small([0, 0, 20, 0, 20, 0.2, 0, 0.2])["edges"] if e.get("in") == "SHED"]


def test_steps_of_unknown_width_take_the_whole_hall():
    made = small(box(0, 0, 20, 10), parts=[{"what": "steps", "line": [9, 5, 0, 10, 5, 0]}])
    assert [e["noWheels"] for e in made["edges"] if e.get("in") == "SHED"] == [True]


def test_a_room_says_where_its_door_is(paths):
    [there] = paths["places"]["SHED 10"]["entrances"]
    node = paths["nodes"][there["node"]]
    assert there["wall"] == [18.5, 3.1] and there["facing"] == 0 and node["x"] == 18.5 and 2 < node["z"] < 2.7 and node["y"] == 0


def test_a_room_without_a_wall_to_the_hall_is_reached_in_the_middle_of_its_opening(paths):
    [there] = paths["places"]["SHED 14"]["entrances"]
    assert there["wall"] == [0, 17] and there["facing"] == 90


def test_a_room_is_a_passage_only_to_a_room_inside_it(paths):
    """Room 21 has a second door, into room 20, whose own door to the corridor stays shut. Room 12 is only reached through room 10."""
    assert [d["wall"] for d in paths["places"]["SHED 21"]["entrances"]] == [[3.1, 5.5]]
    assert [d["wall"] for d in paths["places"]["SHED 12"]["entrances"]] == [[20.1, 5.5]]


@pytest.mark.parametrize("long, wide", [(3, 0.6), (0.1, 0.6), (0.1, 0.8), (0.1, 0.35)])
def test_only_a_narrow_spot_brings_a_line_close_to_the_walls(long, wide):
    """A corridor with a bend, and far behind it a gap to a second hall: a passage, or between two door posts."""
    floor = unary_union([Polygon(list(zip(f[::2], f[1::2]))) for f in (BENT, box(20, 1, 20 + long, 1 + wide), box(20 + long, 0, 26, 3))])
    found = shortest(floor, [(1.5, 13), (19, 1.5), (25, 1.5)])
    assert LineString(found[0, 1]).distance(floor.boundary) > 0.4
    through = LineString(found[0, 2])
    assert floor.covers(through) and through.difference(Polygon([(19.4, 0), (20.6 + long, 0), (20.6 + long, 3), (19.4, 3)])).distance(floor.boundary) > 0.4


@pytest.mark.parametrize("gap", [0.8, 0.55])
def test_a_line_leads_through_between_two_pointed_corners(gap):
    """They pinch the floor at one point only."""
    posts = [Polygon([(4, z), (6, z), (5, 1.5 + side * gap / 2)]) for z, side in ((0, -1), (3, 1))]
    floor = Polygon([(0, 0), (10, 0), (10, 3), (0, 3)]) - unary_union(posts)
    assert floor.covers(LineString(shortest(floor, [(0.5, 1), (9.5, 1)])[0, 1]))


def test_the_landing_over_the_first_of_three_flights_is_floor():
    """The last flight arrives on the other side of it, and a door stands there."""
    flights = [{"line": f, "wide": 1.6} for f in ([-2, 4.9, 0, -4, 4.9, 1.3], [-5, 5.2, 1.3, -5, 6.8, 2.7], [-4, 7.1, 2.7, -2, 7.1, 4])]
    spaces, openings = SHED["spaces"] + [space("2.22", "room", box(-6, 0, -1, 3.8), y=4)], SHED["openings"] + [door("2x", [-5, 3.9], [-4, 3.9], "2.01Y", "2.22", y=4)]
    made = with_atlas(MAP, {"SHED": {**SHED, "spaces": spaces, "openings": openings, "stairs": [{**SHED["stairs"][0], "flights": flights}]}}, [])
    assert set(rooms(made)["SHED 22"]) <= reached(made)


def test_a_door_counts_as_the_public_one_if_the_path_ends_at_it():
    """The public map may draw the door some metres beside the one its path leads to."""
    beside = {"SHED": {"entrances": [{"node": 1, "kind": "yes", "wall": [10, 20.2], "facing": 180}]}}
    made = with_atlas({**MAP, "places": beside}, {"SHED": SHED}, [])
    assert set(rooms(made)["SHED 10"]) <= reached(made)


def test_a_door_under_a_flight_of_stairs_leads_nowhere():
    """Nobody can stand there, so no line may cut through the stairs to it."""
    spaces, openings = SHED["spaces"] + [space("1.15", "room", box(-6, 0, -1, 3.8))], SHED["openings"] + [door("1x", [-5, 3.9], [-4, 3.9], "1.01Y", "1.15")]
    assert "SHED 15" not in with_atlas(MAP, {"SHED": {**SHED, "spaces": spaces, "openings": openings}}, [])["places"]


def test_no_way_leads_through_a_room_closed_to_visitors():
    spaces = [{**s, "public": s["id"] != "1.10"} for s in SHED["spaces"]]
    places = with_atlas(MAP, {"SHED": {**SHED, "spaces": spaces}}, [])["places"]
    assert "SHED 10" in places and "SHED 12" not in places


def test_no_line_crosses_the_stairs():
    """A door behind the landing: the gap between the two flights is no way to it, neither below them nor above."""
    far = [door(f"{n}x", [-6.3, 5], [-6.3, 6], f"{n}.01Y", f"{n}.15", y=y) for n, y in ((1, 0), (2, 4))]
    spaces = [space(f"{n}.15", "room", box(-9, 4, -6.4, 8), y=y) for n, y in ((1, 0), (2, 4))]
    made = with_atlas(MAP, {"SHED": {**SHED, "spaces": SHED["spaces"] + spaces, "openings": SHED["openings"] + far}}, [])
    lines = [LineString(line(made, e)) for e in made["edges"] if e.get("in") == "SHED" and e["kind"] == "indoor" and e["on"] == "corridor"]
    assert lines and not any(l.intersects(Polygon([(-4.9, 4), (-2.1, 4), (-2.1, 8), (-4.9, 8)])) for l in lines)


def test_a_shut_door_makes_no_line_and_leads_to_no_room(paths):
    assert not any(n["x"] == 13.5 and n["z"] == 9.1 for n in paths["nodes"])
    assert [d["wall"] for d in paths["places"]["SHED 20"]["entrances"]] == [[11.9, 5.5]]


def test_nobody_goes_through_a_pane_or_over_a_counter():
    """The atlas calls them lines: something stands there, and it is no door."""
    spaces = [space("1.1Z", "hall", box(0, 0, 10, 20)), space("1.2Z", "hall", box(10.2, 0, 20, 20)), space("1.3", "room", box(20.2, 0, 24, 9)), space("1.4", "room", box(20.2, 10, 24, 20))]
    openings = [door("1a", [3, 20.1], [5, 20.1], "1.1Z", "outside"), door("1b", [10.1, 8], [10.1, 12], "1.1Z", "1.2Z", kind="line"), door("1c", [10.1, 1], [10.1, 2], "1.1Z", "1.2Z"),
                door("1d", [20.1, 4], [20.1, 5], "1.2Z", "1.3"), door("1e", [20.1, 14], [20.1, 15], "1.2Z", "1.4", kind="line")]
    made = with_atlas(MAP, {"SHED": {"spaces": spaces, "openings": openings, "stairs": [], "lifts": []}}, [])
    assert made["places"]["SHED 3"]["entrances"][0]["node"] in reached(made) and "SHED 4" not in made["places"]
    assert not any(LineString(line(made, e)).intersects(LineString([(10.1, 8), (10.1, 12)])) for e in made["edges"] if e.get("in") == "SHED")


@pytest.mark.parametrize("shut", [False, True])
def test_halls_meet_along_a_bent_border_unless_it_is_shut(shut):
    """The ends of the border lie on one side only, so the straight line between them joins nothing."""
    spaces = [space("1.1Z", "hall", [0, 0, 10, 0, 10, 10, 6, 10, 6, 4, 0, 4]), space("1.2Z", "hall", [0, 4.2, 5.8, 4.2, 5.8, 10, 0, 10]), space("1.3", "room", box(-4, 4.2, -0.2, 10))]
    openings = [door("1a", [4, -0.1], [6, -0.1], "1.1Z", "outside"), door("1b", [1, 4.1], [5.9, 9], "1.1Z", "1.2Z", kind="open", line=[[1, 4.1], [5.9, 4.1], [5.9, 9]], shut=shut),
                door("1c", [-0.1, 6], [-0.1, 7], "1.2Z", "1.3")]
    there = {**MAP, "places": {"SHED": {"entrances": [{"node": 1, "kind": "yes", "wall": [5, -0.2], "facing": 0}]}}}
    made = with_atlas(there, {"SHED": {"spaces": spaces, "openings": openings, "stairs": [], "lifts": []}}, [])
    assert (made["places"].get("SHED 3", {"entrances": [{"node": None}]})["entrances"][0]["node"] in reached(made)) != shut


def two_halls(parts=(), stairs=(), low=-1):
    """A hall, one beside it that lies lower behind an open edge at x = 10, and a room off the lower one."""
    spaces = [space("1.1Z", "hall", box(0, 10, 10, 20)), {**space("1.2Z", "hall", box(10, 10, 20, 20), y=low), "parts": list(parts)}, space("1.3", "room", box(20.2, 10, 24, 20), y=low)]
    openings = [door("1a", [3, 20.1], [5, 20.1], "1.1Z", "outside"), door("1b", [10, 10], [10, 20], "1.1Z", "1.2Z", kind="open", y_other=low), door("1c", [20.1, 18], [20.1, 19], "1.2Z", "1.3", y=low)]
    made = with_atlas(MAP, {"SHED": {"spaces": spaces, "openings": openings, "stairs": list(stairs), "lifts": []}}, [])
    return made, [LineString(line(made, e)) for e in made["edges"] if e.get("in") == "SHED" and e["kind"] != "stairs"]


# The atlas may have steps or a ramp a little way from the edge.
@pytest.mark.parametrize("what, off", [("steps", 0), ("ramp", 0), ("ramp", 0.25), (None, 0)])
def test_an_edge_between_two_heights_is_only_crossed_on_its_steps_or_its_ramp(what, off):
    made, lines = two_halls([{"what": what, "line": [10 + off, 11, 0, 12, 11, -1], "wide": 2, "sure": 1}] if what else [])
    crossed = [p.intersection(LineString([(10, 10), (10, 20)])) for p in lines]
    assert [p.y < 12.4 for p in crossed if not p.is_empty] == ([True] if what else [])


@pytest.mark.parametrize("shape", [{"wide": 2}, {"rings": [[10, 14, 14, 14, 14, 16, 10, 16]]}])
def test_nobody_leaves_a_ramp_over_its_sides(shape):
    made, lines = two_halls([{"what": "ramp", "line": [10, 15, 0, 14, 15, -1], "sure": 1, **shape}])
    assert made["places"]["SHED 3"]["entrances"][0]["node"] in reached(made)
    assert not any(p.intersects(LineString([(10.1, z), (13.8, z)])) for p in lines for z in (14, 16))
    assert all(14 < p.intersection(LineString([(10, 10), (10, 20)])).y < 16 for p in lines)


@pytest.mark.parametrize("long, sure, wheels", [(7, 0.8, True), (7, 0.7, False), (5, 1, False), (5.9, 1, True)])
def test_a_ramp_is_for_wheels_only_if_it_is_gentle_and_known(long, sure, wheels):
    """Half a metre down: 1 in 14, 1 in 10, and 1 in 11.8, which is 1 in 12 with its heights rounded to a centimetre."""
    made, _ = two_halls([{"what": "ramp", "line": [10, 15, 0, 10 + long, 15, -0.5], "wide": 2, "sure": sure}], low=-0.5)
    [door] = [d["node"] for d in made["places"]["SHED 3"]["entrances"]]
    assert door in reached(made)
    assert (door in reached(made, lambda e: not e.get("noWheels"))) == wheels


def test_a_door_of_the_map_gets_its_height_from_the_atlas():
    """The ramp ends 30 cm too high, and the door the line comes from has no height on the map."""
    made, _ = two_halls([{"what": "ramp", "line": [10, 15, 0, 14, 15, -0.2], "wide": 2, "sure": 1}], low=-0.5)
    assert made["nodes"][1]["y"] == 0 and "y" not in MAP["nodes"][1]
    assert all(e["noWheels"] for e in made["edges"] if e.get("in") == "SHED")


def test_nobody_goes_out_of_the_door_again_where_the_way_of_the_map_ends_behind_it():
    there = {**MAP, "nodes": [{**n, "z": 19} if i == 1 else n for i, n in enumerate(MAP["nodes"])]}
    made = with_atlas(there, {"SHED": {"spaces": [space("1.1Z", "hall", box(0, 10, 10, 20)), space("1.3", "room", box(10.2, 10, 14, 20))], "stairs": [], "lifts": [],
                                       "openings": [door("1a", [3, 20.1], [5, 20.1], "1.1Z", "outside"), door("1b", [10.1, 11], [10.1, 12], "1.1Z", "1.3")]}}, [])
    [inside] = [line(made, e) for e in made["edges"] if e.get("in") == "SHED"]
    assert max(z for _, z in inside) == 19


def test_a_door_that_the_map_has_a_little_higher_is_no_step():
    there = {**MAP, "nodes": [{**n, "y": 0.09} if i == 1 else n for i, n in enumerate(MAP["nodes"])]}
    made = with_atlas(there, {"SHED": {"spaces": [space("1.1Z", "hall", box(0, 10, 10, 20)), space("1.3", "room", box(10.2, 10, 14, 20))], "stairs": [], "lifts": [],
                                       "openings": [door("1a", [3, 20.1], [5, 20.1], "1.1Z", "outside"), door("1b", [10.1, 11], [10.1, 12], "1.1Z", "1.3")]}}, [])
    assert made["places"]["SHED 3"]["entrances"][0]["node"] in reached(made, lambda e: not e.get("noWheels"))


def test_wheels_take_the_longer_way_over_the_gentle_ramp():
    made, lines = two_halls([{"what": "ramp", "line": [10, z, 0, x, z, -0.5], "wide": 2, "sure": 1} for z, x in ((18, 13), (12, 17))], low=-0.5)
    gentle, steep = sorted((e for e in made["edges"] if e.get("in") == "SHED"), key=lambda e: e.get("noWheels", False))
    assert "noWheels" not in gentle and steep["noWheels"] and steep["m"] < gentle["m"]


@pytest.mark.parametrize("long, sure, slope", [(5, 1, 10), (5, 0.7, None), (7, 0.7, None), (7, 1, None)])
def test_a_ramp_too_steep_for_wheels_is_not_the_same_as_steps(long, sure, slope):
    """Its slope in percent, if it is known. The steps beside it are nearer to both doors."""
    made, _ = two_halls([{"what": "ramp", "line": [10, 11, 0, 10 + long, 11, -0.5], "wide": 1.5, "sure": sure}, {"what": "steps", "line": [10, 18, 0, 11, 18, -0.5], "wide": 3}], low=-0.5)
    inside = [e for e in made["edges"] if e.get("in") == "SHED"]
    assert [e.get("ramp") for e in inside if e.get("steps")] == [None]
    assert [(e.get("noWheels", False), e.get("ramp")) for e in inside if not e.get("steps")] == ([(True, slope)] if slope else [(False, None)] if sure == 1 else [])


def test_nobody_is_told_of_a_steep_ramp_beside_a_gentle_one():
    made, _ = two_halls([*({"what": "ramp", "line": [10, z, 0, x, z, -0.5], "wide": 1.5, "sure": 1} for z, x in ((14, 13), (11, 17))), {"what": "steps", "line": [10, 18, 0, 11, 18, -0.5], "wide": 3}], low=-0.5)
    assert sorted((bool(e.get("steps")), e.get("noWheels", False), e.get("ramp")) for e in made["edges"] if e.get("in") == "SHED") == [(False, False, None), (True, True, None)]


def test_a_door_that_wheels_cannot_pass_gets_no_second_line_round_the_steps():
    steps = {"what": "steps", "line": [4, 5, 0, 5, 5, 0], "rings": [box(4, 0, 5, 8)]}
    made = with_atlas({**MAP, "places": {"SHED": {"entrances": [{"node": 1, "kind": "yes", "wall": [1.5, -0.2], "facing": 0}]}}}, {"SHED": {"spaces": [{**space("1.1Z", "hall", box(0, 0, 10, 10)), "parts": [steps]}, space("1.3", "room", box(10.2, 0, 14, 4)), space("1.4", "room", box(10.2, 5, 14, 9))], "stairs": [], "lifts": [],
        "openings": [door("1a", [1, -0.1], [2, -0.1], "1.1Z", "outside"), door("1b", [10.1, 1], [10.1, 2], "1.1Z", "1.3", y_other=-0.3), door("1c", [10.1, 6], [10.1, 7], "1.1Z", "1.4")]}}, [])
    lines = {room: [bool(e.get("steps")) for e in made["edges"] if {1, made["places"][room]["entrances"][0]["node"]} == {e["a"], e["b"]}] for room in ("SHED 3", "SHED 4")}
    assert lines == {"SHED 3": [True], "SHED 4": [True, False]}


@pytest.mark.parametrize("head", [10.2, 10.4])
def test_stairs_that_end_at_an_edge_lead_over_it(head):
    made, lines = two_halls(stairs=[{"id": "up", "foot": "1.2Z", "top": "1.2Z", "flights": [{"line": [13, 15, -1, head, 15, 0], "wide": 2}]}])
    assert made["places"]["SHED 3"]["entrances"][0]["node"] in reached(made)
    assert all(14 < p.intersection(LineString([(10, 10), (10, 20)])).y < 16 for p in lines if p.intersects(LineString([(10, 10), (10, 20)])))
    assert all(made["nodes"][e["a"]]["y"] == made["nodes"][e["b"]]["y"] for e in made["edges"] if e.get("in") == "SHED" and e["kind"] != "stairs")


def raised(stairs=()):
    """A hall with a platform a metre higher in its corner, and the back door of a room on it."""
    spaces = [{**space("1.1Z", "hall", box(0, 10, 10, 20)), "parts": [{"what": "platform", "rings": [box(6, 10, 10, 14)], "y": 1}]}, space("1.3", "room", box(10.2, 10, 14, 20))]
    openings = [door("1a", [3, 20.1], [5, 20.1], "1.1Z", "outside"), door("1b", [10.1, 11], [10.1, 12], "1.3", "1.1Z", y=0.6, y_other=1)]
    return with_atlas(MAP, {"SHED": {"spaces": spaces, "openings": openings, "stairs": list(stairs), "lifts": []}}, [])


def test_nobody_climbs_a_platform_without_steps():
    made = raised()
    [door] = [d["node"] for d in made["places"].get("SHED 3", {"entrances": [{"node": None}]})["entrances"]]
    assert door not in reached(made)


def test_the_door_on_a_platform_is_reached_by_its_steps():
    """The room lies lower than the platform. The way ends before the door, on the platform."""
    made = raised([{"id": "up", "foot": "1.1Z", "top": "1.1Z", "flights": [{"line": [4.5, 12, 0, 6.1, 12, 1], "wide": 2}]}])
    [door] = [d["node"] for d in made["places"]["SHED 3"]["entrances"]]
    assert door in reached(made) and door not in reached(made, lambda e: e["kind"] != "stairs")
    assert made["nodes"][door]["y"] == 1


def test_nobody_jumps_over_steps_that_fill_their_space():
    """A door, and right behind it five steps down into a hall: nobody gets to the hall but by the steps, however close it is."""
    spaces = [space("1.1Y", "stairs", box(2, 18.5, 6, 19.9)), space("1.2Z", "hall", box(0, 8, 10, 18.5), y=-0.87), space("1.3", "room", box(10.2, 8, 14, 18), y=-0.87)]
    openings = [door("1a", [3, 19.7], [5, 19.7], "1.1Y", "outside"), door("1b", [2, 18.5], [6, 18.5], "1.1Y", "1.2Z", kind="open", y_other=-0.87), door("1c", [10.1, 10], [10.1, 11], "1.2Z", "1.3", y=-0.87)]
    down = {"id": "five", "foot": "1.2Z", "top": "1.1Y", "flights": [{"line": [4, 18.54, -0.87, 4, 19.65, 0], "wide": 4}]}
    made = with_atlas(MAP, {"SHED": {"spaces": spaces, "openings": openings, "stairs": [down], "lifts": []}}, [])
    assert made["places"]["SHED 3"]["entrances"][0]["node"] in reached(made)
    assert made["places"]["SHED 3"]["entrances"][0]["node"] not in reached(made, lambda e: e["kind"] != "stairs")


@pytest.mark.parametrize("inside", [0, 0.6])
def test_a_door_with_a_drop_behind_it_is_not_for_wheels(inside):
    """The hall is level up to the door of the room. What leads down behind it, nobody knows."""
    spaces = [space("1.1Z", "hall", box(0, 10, 10, 20)), space("1.3", "room", box(10.2, 10, 14, 20), y=-inside)]
    openings = [door("1a", [3, 20.1], [5, 20.1], "1.1Z", "outside"), door("1b", [10.1, 11], [10.1, 12], "1.3", "1.1Z", y=-inside, **({"y_other": 0} if inside else {}))]
    made = with_atlas(MAP, {"SHED": {"spaces": spaces, "openings": openings, "stairs": [], "lifts": []}}, [])
    [door_] = [d["node"] for d in made["places"]["SHED 3"]["entrances"]]
    assert door_ in reached(made) and made["nodes"][door_]["y"] == 0
    assert (door_ in reached(made, lambda e: not e.get("noWheels"))) == (not inside)


@pytest.mark.parametrize("behind, through", [(0, True), (1.2, False)])
def test_nobody_goes_through_a_gap_to_another_height(behind, through):
    """Two halls with a gap in the wall between them. If the floor behind it lies higher, somebody would need steps that the atlas does not have."""
    spaces = [space("1.1Z", "hall", box(0, 10, 10, 20)), space("1.2Z", "hall", box(10.2, 10, 20, 20), y=behind), space("1.3", "room", box(20.2, 10, 24, 20), y=behind)]
    openings = [door("1a", [3, 20.1], [5, 20.1], "1.1Z", "outside"), door("1b", [10.1, 12], [10.1, 13], "1.1Z", "1.2Z", kind="opening", y_other=behind), door("1c", [20.1, 18], [20.1, 19], "1.2Z", "1.3", y=behind)]
    made = with_atlas(MAP, {"SHED": {"spaces": spaces, "openings": openings, "stairs": [], "lifts": []}}, [])
    assert (made["places"].get("SHED 3", {"entrances": [{"node": None}]})["entrances"][0]["node"] in reached(made)) == through


def test_stairs_climb_by_their_flights(paths):
    [stairs] = [e for e in paths["edges"] if e["kind"] == "stairs"]
    assert [paths["nodes"][stairs[end]]["y"] for end in "ab"] == [0, 4] and stairs["up"]
    # Only the flights climb, not the landing between them.
    assert stairs["steps"] == [[[-2, 4.9], [-5, 4.9]], [[-5, 7.1], [-2, 7.1]]]
    # Round the end of the wall between the two flights, which ends with them.
    assert LineString(line(paths, stairs)).distance(LineString([(-2, 6), (-5, 6)])) > 0.4 and stairs["m"] == pytest.approx(9, abs=0.1)


def test_the_atlas_replaces_the_lines_of_the_map_and_shuts_what_led_on(paths):
    """The joint to the house next door lies on another height there, so its line ends at the shed until that house is true as well."""
    assert not any({e["a"], e["b"]} == {1, 2} for e in paths["edges"])
    assert [e["in"] for e in paths["edges"] if 2 in (e["a"], e["b"])] == ["NEXT"]


def test_a_link_that_nobody_checked_is_not_for_wheels_and_a_shut_one_for_nobody():
    def link(stepfree, **about):
        other = {"spaces": [space("1.1Z", "hall", box(20.2, 0, 30, 3))], "openings": [], "stairs": [], "lifts": []}
        links = [{"id": "x", "a": "SHED:1.100Z", "b": "BARN:1.1Z", "kind": "doors", "y": 0, "ways": [[[20.1, 1], [20.1, 2]]], "sure": 1, "stepfree": stepfree, **about}]
        made = with_atlas({**MAP, "places": {**MAP["places"], "BARN": {"entrances": []}}}, {"SHED": SHED, "BARN": other}, links)
        return [e.get("noWheels", False) for e in made["edges"] if {(made["nodes"][e[end]]["x"], made["nodes"][e[end]]["z"]) for end in "ab"} & {(20.1, 1.5)}]
    assert set(link(True)) == {False} and set(link(None)) == {True}
    assert link(True, closed=True) == link(True, shut=True) == []


def next_door(**about):
    """A line of the map leads through the east wall of the shed and down a ramp to the house next door, which the atlas has no spaces of."""
    nodes = [*MAP["nodes"][:2], {"x": 5, "z": 15, "y": 0}, {"x": 30, "z": 2, "y": -0.5}, {"x": 50, "z": 2, "y": -0.5}]
    edges = [*MAP["edges"][:2], {"a": 2, "b": 3, "m": 42, "kind": "indoor", "on": "corridor", "in": "SHED", "pts": [[2, 13], [2, 2]]},
             {"a": 3, "b": 4, "m": 20, "kind": "indoor", "on": "corridor", "in": "NEXT"}]
    link = {"id": "x", "a": "NEXT:1.hub", "b": "SHED:1.100Z", "kind": "doors", "y": 0, "ways": [[[20.1, 1], [20.1, 2]]], "sure": 1, "stepfree": True, **about}
    return with_atlas({**MAP, "nodes": nodes, "edges": edges}, {"SHED": SHED}, [link])


def test_the_way_of_the_map_to_a_house_without_spaces_stays_from_the_door_on():
    made = next_door()
    beyond, = [e for e in made["edges"] if 3 in (e["a"], e["b"]) and e["in"] == "SHED"]
    assert sorted(line(made, beyond)) == [(20.1, 1.5), (20.1, 2), (30, 2)] and beyond["m"] == 10.4 and "noWheels" not in beyond
    assert {3, 4} <= reached(made, lambda e: not e.get("noWheels"))
    assert 4 in reached(next_door(stepfree=None)) - reached(next_door(stepfree=None), lambda e: not e.get("noWheels"))


@pytest.mark.parametrize("about, told", [({"sure": 0.8}, False), ({"sure": 0.79}, True), ({"sure": 0.9, "unsolved": "where it climbs"}, True)])
def test_the_lines_on_both_sides_of_a_link_that_is_not_sure_say_that_nobody_checked_them(about, told):
    """Also the first line of the house next door, from where the line of the map ends."""
    made = next_door(**about)
    at, = [i for i, n in enumerate(made["nodes"]) if (n["x"], n["z"]) == (20.1, 1.5)]
    over = [bool({at, 3} & {e["a"], e["b"]}) for e in made["edges"]]
    assert {e["in"] for e, is_over in zip(made["edges"], over) if is_over} == {"SHED", "NEXT"}
    assert [e.get("byHand", False) for e in made["edges"]] == [told and is_over for is_over in over]


@pytest.mark.parametrize("about", [{"shut": True}, {"b": "SHED:2.200Z", "y": 4}, {"ways": [[[20.1, 8], [20.1, 9]]]}])
def test_a_shut_link_and_one_that_the_line_of_the_map_does_not_come_by_open_no_way(about):
    """By another floor, or 6 m beside it."""
    assert not {3, 4} & reached(next_door(**about))


def test_the_stairs_and_the_lift_of_the_map_to_a_house_that_no_link_names_stay_up_to_the_floor():
    """Under the hall of the shed a tunnel leads to the house next door. The atlas knows neither the tunnel nor what goes down to it."""
    at = [(7, 18, -3), (7, 30, -3), (3, 16, -1.5), (2, 18, 0), (8, 18, -3), (8, 18, 0), (2, 1, 0)]
    nodes = [*MAP["nodes"][:2], *({"x": x, "z": z, "y": y} for x, z, y in at)]
    inside = lambda a, b, m, kind="indoor", on="corridor", where="SHED", **about: {"a": a, "b": b, "m": m, "kind": kind, "on": on, "in": where, **about}
    kept = [inside(2, 4, 5, "stairs", up=True), inside(4, 5, 2, "stairs", up=True), inside(2, 6, 1), inside(6, 7, 0, on="elevator")]
    paths = {**MAP, "nodes": nodes, "edges": [MAP["edges"][0], inside(2, 3, 12, on="tunnel", where="NEXT"), *kept, inside(5, 8, 17)]}
    made = with_atlas(paths, {"SHED": SHED}, [])
    assert all(made["edges"].count(e) == 1 for e in kept) and not any({e["a"], e["b"]} == {5, 8} for e in made["edges"])
    assert 3 in reached(made, lambda e: e["kind"] != "stairs" and not e.get("noWheels")) and 3 in reached(made, lambda e: e["on"] != "elevator")
    # Of a house that a link names, the links say where one comes in.
    link = {"id": "x", "a": "SHED:1.100Z", "b": "NEXT:1.hub", "kind": "doors", "y": 0, "ways": [[[20.1, 1], [20.1, 2]]], "stepfree": True, "shut": True}
    assert 3 not in reached(with_atlas(paths, {"SHED": SHED}, [link]))


@pytest.mark.parametrize("use", ["corridor", "gallery", "food", "bridge"])
def test_some_spaces_are_walked_through_like_halls_where_visitors_may(use, paths):
    shed = lambda public: {**SHED, "spaces": [{**s, "use": use, "public": public} if s["id"] == "1.101Z" else s for s in SHED["spaces"]]}
    assert with_atlas(MAP, {"SHED": shed(True)}, []) == paths
    assert "SHED 14" not in with_atlas(MAP, {"SHED": shed(False)}, [])["places"]


def test_a_use_that_nobody_knows_stops_the_work():
    with pytest.raises(ValueError, match="SHED 1.14: nobody knows the use 'pool'"):
        with_atlas(MAP, {"SHED": {**SHED, "spaces": [{**s, "use": "pool"} if s["id"] == "1.14" else s for s in SHED["spaces"]]}}, [])


@pytest.mark.parametrize("name, on", [("Bridge to the Shed", {"bridge"}), ("Hall", {"corridor"})])
def test_a_way_over_a_bridge_to_another_building_says_so(name, on):
    """Also where the bridge runs into the hall behind it without a door."""
    barn = {"spaces": [{**space("1.1Z", "hall", box(20.2, 0, 50, 3)), "name": name}, space("1.2Z", "hall", box(50, 0, 60, 9)), space("1.3", "room", box(60.2, 0, 66, 9))],
            "openings": [door("a", [50, 0], [50, 3], "1.1Z", "1.2Z", kind="open"), door("b", [60.1, 6], [60.1, 7], "1.2Z", "1.3")], "stairs": [], "lifts": []}
    links = [{"id": "x", "a": "SHED:1.100Z", "b": "BARN:1.1Z", "kind": "doors", "y": 0, "ways": [[[20.1, 1], [20.1, 2]]], "sure": 1, "stepfree": True}]
    made = with_atlas({**MAP, "places": {**MAP["places"], "BARN": {"entrances": []}}}, {"SHED": SHED, "BARN": barn}, links)
    lines = [(e["on"], line(made, e)) for e in made["edges"] if e.get("in") == "BARN"]
    assert {o for o, l in lines if max(x for x, _ in l) < 51} == on - {"corridor"} and {o for o, l in lines if max(x for x, _ in l) > 51} == {"corridor"}
    assert rooms(made)["BARN 3"][0] in reached(made, lambda e: not e.get("noWheels"))


def test_a_room_says_on_which_floor_it_is(paths):
    assert {name: place["floor"] for name, place in paths["places"].items() if " " in name} == {"SHED 10": "1", "SHED 12": "1", "SHED 13": "1", "SHED 14": "1", "SHED 20": "2", "SHED 21": "2"}


def test_a_list_of_rooms_knows_a_floor_or_guesses_it():
    row = lambda floor, guess, x="": {"building": "SHED", "room": "7", "floor": floor, "floor_guess": guess, "x": x, "z": x}
    assert list(listed([row("05", "5", "1.5"), row("10", "10"), row("B1", "lower"), row("", "lower"), row("", "2")])) == [
        ("SHED", "7", "5", (1.5, 1.5)), ("SHED", "7", "10", None), ("SHED", "7", "B1", None), ("SHED", "7", "B1", None), ("SHED", "7", "2", None)]


def test_a_room_without_a_known_door_leads_to_the_hall_beside_it_or_to_its_floor_or_to_the_house():
    known = [("SHED", "15", "1", (19, 21)), ("SHED", "29", "2", None), ("SHED", "19", "1", None), ("SHED", "99", "9", None), ("SHED", "10", "1", None), ("BARN", "1", "1", None)]
    made = with_atlas(MAP, {"SHED": SHED}, [], known)
    about = lambda room: (made["places"][room].get("floor"), made["places"][room].get("door"))
    ends = lambda room: [(made["nodes"][d["node"]]["x"], made["nodes"][d["node"]]["z"], made["nodes"][d["node"]].get("y")) for d in made["places"][room]["entrances"]]
    assert about("SHED 15") == ("1", False) and ends("SHED 15") == ends("SHED 13")
    # On that floor the way ends wherever one comes to it, by the lift or by the stairs.
    assert about("SHED 29") == ("2", False) and {(0, 12.5, 4), (-0.1, 5.5, 4)} <= set(ends("SHED 29")) and {y for *_, y in ends("SHED 29")} == {4}
    assert ends("SHED 19") and not {(n["x"], n["z"]) for n in MAP["nodes"]} & {(x, z) for x, z, _ in ends("SHED 19")}, "not before the door of the house"
    assert about("SHED 99") == (None, False) and made["places"]["SHED 99"]["entrances"] == [{**MAP["places"]["SHED"]["entrances"][0], "kind": "inside"}]
    # A door that is known stays as it is, and of a house that is not built from the atlas nothing is said.
    assert made["places"]["SHED 10"] == with_atlas(MAP, {"SHED": SHED}, [])["places"]["SHED 10"] and "BARN 1" not in made["places"]


def test_a_lift_can_open_into_a_room():
    """As the lift of a library does: then its door is one of the room's, and the only one without stairs."""
    lift = {"id": "M", "kind": "people", "stops": [{"floor": "1", "y": 0, "space": "1.101Z", "door": [9, 17, 9, 18]}, {"floor": "2", "y": 4, "space": "2.21", "door": [9, 9, 10, 9]}], "x": 9.5, "z": 10}
    made = with_atlas(MAP, {"SHED": {**SHED, "lifts": [lift], "openings": [o for o in SHED["openings"] if o["id"] != "2d"]}}, [])
    doors = made["places"]["SHED 21"]["entrances"]
    assert [d["facing"] for d in doors if d["wall"] == [9.5, 9]] == [180]
    assert {d["node"] in reached(made, lambda e: e["kind"] != "stairs") for d in doors} == {True, False}


@pytest.mark.parametrize("steps", [
    {"line": [10, 17, 0, 12, 17, -1], "wide": 4}, {"line": [10, 17, 12, 17], "wide": 4, "up": None}, {"line": [10, 17, None, 12, 17, None], "wide": 4}, {"across": [[11, 15], [11.3, 17], [11, 19]]},
])
def test_wheels_go_round_steps_that_leave_room_beside_them(steps):
    """With heights, without, or only as an edge, between two doors at one height. The shorter line over the steps stays for everybody else."""
    spaces = [{**s, "y": 0, "parts": [{"what": "steps", **steps}]} if s["id"] == "1.102Z" else s for s in SHED["spaces"]]
    openings = [{**o, "y": 0} if "1.13" in o["joins"] else o for o in SHED["openings"]]
    made = with_atlas(MAP, {"SHED": {**SHED, "spaces": spaces, "openings": openings}}, [])
    [door] = [d["node"] for d in made["places"]["SHED 13"]["entrances"]]
    assert door in reached(made, lambda e: e["kind"] != "stairs" and not e.get("noWheels"))
    level, over = sorted((e for e in made["edges"] if door in (e["a"], e["b"])), key=lambda e: e.get("noWheels", False))
    assert over["m"] < level["m"] and len(over["steps"]) == 1 and "steps" not in level


@pytest.mark.parametrize("low, level", [(0, False), (-0.1, False), (-0.2, True), (-0.4, True)])
def test_a_door_at_another_height_is_free_of_steps_only_over_a_ramp_that_goes_so_far(low, level):
    spaces = [{**s, "y": low, "parts": [{"what": "ramp", "line": [10, 17, 0, 18, 17, low], "wide": 6, "sure": 1}]} if s["id"] == "1.102Z" else s for s in SHED["spaces"]]
    openings = [{**o, "y": -0.2} if "1.13" in o["joins"] else o for o in SHED["openings"]]
    made = with_atlas(MAP, {"SHED": {**SHED, "spaces": spaces, "openings": openings}}, [])
    [door] = [d["node"] for d in made["places"]["SHED 13"]["entrances"]]
    assert made["nodes"][door]["y"] == -0.2
    assert door in reached(made, lambda e: True)
    assert (door in reached(made, lambda e: e["kind"] != "stairs" and not e.get("noWheels"))) == level
