"""The walking graph must be one connected piece that agrees with the City's own maps."""
import collections
import json
import math
import sys
from pathlib import Path

import numpy as np
import pytest
import shapely
from shapely import STRtree
from shapely.geometry import LineString, Point, Polygon
from shapely.ops import unary_union

DATA = Path(__file__).parents[1]
sys.path.insert(0, str(DATA))
import door_lines  # noqa: E402
from fetch_paths import Graph, footprint  # noqa: E402

GRAPH = json.loads((DATA / "osm" / "paths.json").read_text())
RAIL = json.loads((DATA / "osm" / "rail.json").read_text())
ROADS = json.loads((DATA / "osm" / "roads.json").read_text())
PLACES = json.loads((DATA / "campus" / "places.json").read_text())
CITY = {b["id"]: b for b in json.loads((DATA / "city" / "buildings.json").read_text())}
NODES, EDGES = GRAPH["nodes"], GRAPH["edges"]
# Where a model is closed and nobody gets by. Every line there is shut. The list may only get shorter: spot, metres around it and how many corners there.
LOST = {
    "Science Theatres, a small lift that the rooms leave out": (123.74, -147.91, 0.1, 2),
    "CCIT, a staircase that ends behind the walls of its porch": (-323.6, -220.5, 0.5, 1),
    "MacEwan, a walk above the outdoor stairs, inside the model": (-136, -31, 10.3, 6),
    "St. David's United Church, steps inside the City's shape of it": (435, -418, 4, 3),
}


def xz(node):
    return NODES[node]["x"], NODES[node]["z"]


def walked(e):
    """The line that people follow along an edge."""
    return [xz(e["a"]), *map(tuple, e.get("walk", e.get("pts", []))), xz(e["b"])]


def reach(start, usable=lambda e: True):
    """Every node that can be walked to from `start` using only usable edges."""
    near = collections.defaultdict(list)
    for e in EDGES:
        if usable(e) and not e.get("shut"):
            near[e["a"]].append(e["b"])
            near[e["b"]].append(e["a"])
    seen, todo = {start}, [start]
    while todo:
        for n in near[todo.pop()]:
            if n not in seen:
                seen.add(n)
                todo.append(n)
    return seen


def places_reached(place, usable):
    """Places with a usable edge that can be walked to from inside this place."""
    seen = set().union(*(reach(e["a"], usable) for e in EDGES if e.get("in") == place))
    return {e["in"] for e in EDGES if e.get("in") and e["a"] in seen}


def test_graph_is_one_piece():
    assert len(NODES) > 1500 and len(EDGES) > 2000
    alone = set(range(len(NODES))) - {n for e in EDGES if not e.get("shut") for n in (e["a"], e["b"])}
    named = {why: {n for n in alone if math.dist(xz(n), (x, z)) < metres} for why, (x, z, metres, _) in LOST.items()}
    assert {why: len(there) for why, there in named.items()} == {why: corners for why, (*_, corners) in LOST.items()}
    assert not (more := alone - set().union(*named.values())), [xz(n) for n in more]
    assert len(reach(0)) == len(NODES) - len(alone)


def test_edges_are_as_long_as_their_drawing():
    for e in EDGES:
        assert e["kind"] in ("outdoor", "indoor", "stairs") and e["a"] != e["b"]
        line = np.array(walked(e))
        length = np.linalg.norm(np.diff(line, axis=0), axis=1).sum()
        assert e["m"] == pytest.approx(length, abs=0.1 + 0.01 * len(line)), e


def test_a_line_split_at_one_of_its_bends_has_that_bend_once():
    graph = Graph()
    graph.at = {"a": (0, 0), "b": (10, 0.003)}
    graph.add("a", "b", {"on": "path"}, [(3, 4), (6, 0.001)])
    # The nearest place on the line is a hair before the bend, not the bend itself.
    graph.split(graph.edges[0], (5.9995, 0.001), "n")
    assert [len(e["line"]) for e in graph.edges] == [3, 2]
    assert sum(e["m"] for e in graph.edges) == pytest.approx(14, abs=0.01)


def test_every_place_and_the_station_has_a_way_in():
    assert set(GRAPH["places"]) == {p["id"] for p in PLACES} | {"STATION"}
    for place, value in GRAPH["places"].items():
        assert value["entrances"], place


def test_entrances_sit_on_the_walls_of_the_city_shapes():
    """Entrances come from OpenStreetMap and walls from the City, so agreement checks both."""
    distance = []
    for place in PLACES:
        shape = [footprint(CITY[s]) for s in place["shapes"]]
        for door in GRAPH["places"][place["id"]]["entrances"]:
            if "guess" not in door:
                x, z = xz(door["node"])
                distance.append(min(f.boundary.distance(Point(x, z)) for f in shape))
    print(f"{len(distance)} entrances, median {np.median(distance):.2f} m from a wall, 90% within {np.percentile(distance, 90):.2f} m")
    assert np.median(distance) < 0.8 and np.percentile(distance, 90) < 4


def test_doors_of_shared_buildings_match_the_graph():
    doors = json.loads((DATA / "osm" / "doors.json").read_text())
    shared = {p["id"] for p in PLACES if any(set(p["shapes"]) & set(q["shapes"]) for q in PLACES if q is not p)}
    assert set(doors) == shared
    for place, spots in doors.items():
        nodes = [GRAPH["nodes"][d["node"]] for d in GRAPH["places"][place]["entrances"]]
        assert spots == [[n["x"], n["z"]] for n in nodes]


def test_paths_run_on_paved_ground_in_the_city_map():
    """Our outdoor paths are from OpenStreetMap; the City surveyed paving on its own."""
    kinds = ("sidewalk", "path", "concrete", "road", "paved")
    paved = [Polygon(s["rings"][0], s["rings"][1:]).buffer(0)
             for s in json.loads((DATA / "city" / "surfaces.json").read_text()) if s["kind"] in kinds]
    tree = STRtree(paved)
    middles = [np.mean([xz(e["a"]), xz(e["b"])], axis=0)
               for e in EDGES if e["kind"] == "outdoor" and "pts" not in e and e["m"] > 5]
    on = sum(len(tree.query(Point(m), predicate="within")) > 0 for m in middles)
    print(f"{on} of {len(middles)} path middles are on paved ground")
    assert on / len(middles) > 0.8


# From the university's public Indoor Routes information.
CONNECTED = [
    "BI SS ST MS ES ICT ENA ENB ENC END ENE ENF ENG CCIT",
    "SS SA SB MH MSC KNA KNB OO",
    "SS AD PF MFH MT HNSC TFDL",
    "MFH CHC CHD CHE CHF CHG",
    "PF EDC EDT SH MTH",
]


@pytest.mark.parametrize("group", CONNECTED)
def test_known_indoor_connections(group):
    ids = group.split()
    reached = places_reached(ids[0], lambda e: "in" in e)
    assert set(ids) <= reached, f"not connected indoors: {sorted(set(ids) - reached)}"


def test_eeel_and_ti_are_not_connected_indoors():
    reached = places_reached("ICT", lambda e: "in" in e)
    assert not reached & {"EEEL", "TI"}


def test_hand_added_links_are_marked_and_stay_inside_buildings():
    hand = [e for e in EDGES if e.get("byHand")]
    listed = json.loads((DATA / "osm" / "links_by_hand.json").read_text())
    assert len(hand) >= len(listed["links"]) + len(listed["enclosedWays"]) and "not verified on site" in GRAPH["about"]["byHand"]
    inside = unary_union([footprint(b) for b in CITY.values()]).buffer(0.5)
    for e in hand:
        line = LineString(walked(e))
        assert e["kind"] == "indoor" and line.length - line.intersection(inside).length < 1.5, e


def test_no_hole_in_a_wall_leads_into_the_open():
    """Holes for corridors join buildings or rooms. A corridor that only ends at a wall must not open it."""
    known = [("MH", -60.58, -103.047)]  # the mouth of a tunnel, all of it under the lawn
    built = unary_union([footprint(b) for b in CITY.values()])
    pieces = json.loads((DATA / "osm" / "indoor.json").read_text())["pieces"]
    rooms = [(p["slope"][2] if "slope" in p else p["y"], Polygon(zip(p["rings"][0][::2], p["rings"][0][1::2]))) for p in pieces]
    holes = [o for o in json.loads((DATA / "osm" / "openings.json").read_text()) if o["kind"] == "passage"]
    sides = [(o, Point(o["x"] + m * o["ax"], o["z"] + m * o["az"])) for o in holes for m in (-0.6, 0.6)]
    found = [(o["place"], o["x"], o["z"]) for o, p in sides if not built.contains(p) and not any(abs(y - o["y"]) < 0.5 and r.contains(p) for y, r in rooms)]
    assert found == known


def test_no_open_air_copy_of_an_enclosed_bridge():
    """The City has one shape there, so a second path beside it would hang in the air."""
    def line(e):
        return LineString([xz(e["a"]), *e.get("pts", []), xz(e["b"])])

    enclosed = unary_union([line(e) for e in EDGES if e["on"] == "bridge" and "in" in e]).buffer(2.5)
    for e in EDGES:
        # A square keeps the layer of its upper end, but lies on the ground: the footbridge to the library passes over one.
        if "in" not in e and e["on"] != "plaza" and (e["on"] == "bridge" or "layer" in e):
            assert line(e).intersection(enclosed).length < 3, e
    upper = [i for i, n in enumerate(NODES) if n.get("level") == 1 and np.hypot(n["x"] - 159.4, n["z"] + 99.2) < 0.5]
    assert upper and all("in" in e for e in EDGES if {e["a"], e["b"]} & set(upper))


def test_rail_has_the_station_platform_and_both_tracks():
    platform = Polygon(RAIL["platforms"][0]["ring"])
    assert 300 < platform.area < 3000
    close = [t for t in RAIL["tracks"] if min(np.hypot(*(np.array(p) - platform.centroid.coords[0])) for p in t["points"]) < 80]
    assert len(close) >= 2
    assert {r["kind"] for r in ROADS} >= {"service", "tertiary", "motorway"}


def test_outdoor_lines_enter_buildings_through_the_middle_of_a_door():
    load = door_lines.load
    paths = load("osm/paths.json")
    before = json.dumps(paths)
    openings, ground = load("osm/openings.json"), door_lines.Terrain()
    walls = door_lines.Walls(load("campus/fronts.json"), openings, load("city/buildings.json"), ground)
    changed, left = door_lines.through_doors(paths, openings, load("osm/indoor.json"), walls, ground)
    assert not changed and json.dumps(paths) == before
    assert len(left) <= 2  # a stub at MSC and one at ST end in a room without a door


@pytest.mark.parametrize("guess, ways, goes", [(True, 2, True), (True, 1, True), (False, 2, False)])
def test_a_guessed_end_follows_its_door_along_the_wall(guess, ways, goes):
    """One that the map has stays where it is, as long as a way goes on from there."""
    nodes = [{"x": 2, "z": 0}, {"x": 9, "z": -9}, {"x": -9, "z": -9}]
    edges = [{"a": 0, "b": 1, "m": 11.4}, {"a": 2, "b": 0, "m": 14.21}][:ways]
    end = {"node": 0, "kind": "yes", "wall": [2, 0], "facing": 0} | ({"guess": True} if guess else {})
    door = {"kind": "door", "x": 0, "z": 0, "ax": 0, "az": -1}
    door_lines.to_doors({"nodes": nodes, "edges": edges, "places": {"A": {"entrances": [end]}}}, [door], type("Rooms", (), {"near": lambda *_: False}))
    assert (nodes[0] == {"x": 0, "z": 1.5}) == goes and (nodes[0] == {"x": 2, "z": 0}) != goes


def test_only_known_ends_of_the_map_stand_behind_another_spot_of_their_door():
    """Dead ends that the map leaves in the middle or at the corner of a building, in no room."""
    joined = collections.Counter(n for e in EDGES for n in (e["a"], e["b"]))
    behind = {place for place, p in GRAPH["places"].items() for d in p["entrances"] if not d.get("guess") and joined[d["node"]] == 1
              for x, z, way in [d.get("door", [*d["wall"], d["facing"]])] for a in [math.radians(way)]
              if math.dist(xz(d["node"]), (x - 1.5 * math.sin(a), z + 1.5 * math.cos(a))) < 0.02}
    assert behind == {"CD", "ES", "SS", "ST"}


def test_every_place_has_a_way_in():
    """Aurora Hall had none for a while: its door had moved, and the end of its path had not."""
    there, places = reach(next(d["node"] for d in GRAPH["places"]["MSC"]["entrances"])), GRAPH["places"]
    assert len(places) > 60 and not [place for place, p in places.items() if not {d["node"] for d in p["entrances"]} & there]


def test_entrances_stand_at_their_modelled_doors():
    doors = [(o["x"], o["z"]) for o in door_lines.load("osm/openings.json") if o["kind"] == "door"]
    spots = [d.get("door", d["wall"])[:2] for p in GRAPH["places"].values() for d in p["entrances"]]
    beside = [s for s in spots if 0.31 < min(np.hypot(*np.subtract(s, d)) for d in doors) < 3]
    assert not beside
    # The City's wall can be far from a door in a recess. Then the spot where the path ends says which door it is.
    other = [(place, d["node"]) for place, p in GRAPH["places"].items() for d in p["entrances"]
             for near in [min(doors, key=lambda o: np.hypot(*np.subtract(o, xz(d["node"]))))]
             if np.hypot(*np.subtract(near, xz(d["node"]))) < 2 and np.hypot(*np.subtract(near, d.get("door", d["wall"])[:2])) > 0.31]
    assert not other


def test_nobody_is_led_to_the_doors_behind_the_link_of_scurfield_hall():
    assert not [d["wall"] for d in GRAPH["places"]["SH"]["entrances"] if Point(d["wall"]).distance(Point(325.8, 83.3)) < 6]


def test_step_free_routes_never_cross_a_modelled_flight():
    """Checks every line that is not mapped as stairs against the flights in the rooms and outdoors. `usable` in
    web/src/nav says which of them a step-free route may take."""
    rooms = [p for p in door_lines.load("osm/indoor.json")["pieces"] if p["kind"] == "stairs"]
    shapes = [Polygon(list(zip(p["rings"][0][::2], p["rings"][0][1::2]))) for p in rooms]
    outside = [(LineString(list(zip(s["p"][::2], s["p"][1::2]))), s["w"]) for s in door_lines.load("osm/streets.json")["steps"] if not s.get("ramp")]
    ways = [axis.buffer(w / 2, cap_style="flat") for axis, w in outside]
    indoors, outdoors = STRtree(shapes), STRtree(ways)
    found, unnamed = set(), []
    for e in EDGES:
        if e["kind"] == "stairs" or e["on"] == "elevator":
            continue
        line = LineString(walked(e))
        floors = [NODES[e[k]]["y"] for k in "ab" if "y" in NODES[e[k]]] or [-99, 99]
        # Only flights that begin or end on the floors of this line, not those one storey away.
        near = lambda i: min(rooms[i]["slope"][2::3]) < max(floors) + 0.3 and max(rooms[i]["slope"][2::3]) > min(floors) - 0.3
        inside = any(near(i) and shapes[i].intersection(line).length > 0.4 for i in indoors.query(line, predicate="intersects"))
        # Beside the end of a flight a line may touch it. Further along it goes up or down. Bridges pass over flights.
        climbs = lambda axis, way: np.ptp([axis.project(Point(p)) for p in shapely.get_coordinates(line.intersection(way))]) > 0.2 * axis.length
        crossed = (not e.get("layer") or e["on"] == "plaza") and any(climbs(outside[i][0], ways[i]) for i in outdoors.query(line, predicate="intersects"))
        name = (e.get("in", "outdoors"), xz(e["a"]), xz(e["b"]))
        if (inside or crossed) != ("steps" in e):
            unnamed.append(name)
        if (inside or crossed) and not e.get("noWheels") and not e.get("byHand"):
            found.add(name)
    assert not unnamed, "directions name stairs by `steps`: run data/door_lines.py"
    assert not found, "build a ramp or a level floor there, or close the line to wheels (noWheels in links_by_hand.json)"


def test_nodes_indoors_have_the_height_of_their_floor():
    """After every change of indoor.json, door_lines.py writes these heights again."""
    old = [n for n, y in door_lines.load("osm/indoor.json")["nodes"] if GRAPH["nodes"][n].get("y") != y]
    assert not old, f"{len(old)} heights are out of date: run data/door_lines.py"


def test_no_outdoor_line_crosses_an_upright_side_of_a_ramp():
    """Ways cut into the ground have walls or drops at their sides: people walk round the open end. Corridors may pass above."""
    walls = []
    for r in json.loads((DATA / "osm" / "streets.json").read_text())["ramps"]:
        middle = np.array(r["p"]).reshape(-1, 2)
        for (a, b), sides in zip(zip(middle, middle[1:]), zip(*(zip(r[k], r[k][1:]) for k in "flr"))):
            # Left of a way going along (dx, dz) is (dz, -dx).
            left = np.array([b[1] - a[1], a[0] - b[0]]) / np.hypot(*(b - a)) * (r["w"] / 2 + 0.15)
            floor, *rims = sides
            walls += [LineString([a + side * left, b + side * left]) for side, rim in zip((1, -1), rims)
                      if max(rim[0] - floor[0], rim[1] - floor[1]) > 0.35]
    assert len(walls) > 50
    tree = STRtree(walls)
    lines = {i: LineString([xz(e["a"]), *e.get("pts", []), xz(e["b"])]) for i, e in enumerate(EDGES) if e["kind"] != "indoor"}
    crossed = [(EDGES[i]["a"], EDGES[i]["b"]) for i, line in lines.items() if len(tree.query(line, predicate="intersects"))]
    assert not crossed, crossed


def test_leading_lines_round_walls_again_changes_nothing():
    paths = json.loads(json.dumps(GRAPH))
    openings, buildings, ground = door_lines.load("osm/openings.json"), list(CITY.values()), door_lines.Terrain()
    walls = door_lines.Walls(door_lines.load("campus/fronts.json"), openings, buildings, ground)
    rooms = door_lines.Rooms(door_lines.load("osm/indoor.json"), ground)
    assert not any(door_lines.round_walls(paths, walls, rooms)) and not door_lines.cut_off(paths)


def test_no_outdoor_line_goes_through_a_drawn_wall():
    """The walls that the building models draw where people stand, cut open at every door, and the City's where there is no
    model. Bridges pass over them. A line that ends at a closed door ends in front of it."""
    fronts, ground = door_lines.load("campus/fronts.json"), door_lines.Terrain()
    walls = [(LineString([row[1:3], row[3:5]]), *row[5:7]) for row in fronts["walls"]]
    for b in CITY.values():
        if "over" not in b and b["id"] not in fronts["shapes"]:
            walls += [(LineString([(p[0], p[2]) for p in face]), min(p[1] for p in face), max(p[1] for p in face))
                      for face in b["faces"] if Polygon([(p[0], p[2]) for p in face]).area < 0.01]
    tree = STRtree([w for w, *_ in walls])
    through = []
    for e in EDGES:
        if "in" in e or e.get("shut") or (e.get("layer") and e["on"] != "plaza"):
            continue
        line = LineString(walked(e))
        for i in tree.query(line, predicate="intersects"):
            wall, low, high = walls[i]
            spot = line.intersection(wall).representative_point()
            if low < ground(spot.x, spot.y) + 2 and high > ground(spot.x, spot.y) + 0.6:
                through.append((e["on"], xz(e["a"]), xz(e["b"]), (round(spot.x, 1), round(spot.y, 1))))
    assert not through, f"{len(through)}: {through[:20]}"


def test_outdoor_lines_keep_clear_of_the_open_doors():
    """A leaf stands 1.14 m beside the middle of its door and reaches 1.2 m out."""
    doors = [o for o in door_lines.load("osm/openings.json") if o["kind"] == "door" and not o.get("inwards")]
    leaves = [(o["place"], LineString([(o["x"] + o["az"] * s + o["ax"] * d, o["z"] - o["ax"] * s + o["az"] * d) for d in (0, 1.2)])) for o in doors for s in (1.143, -1.143)]
    lines = [LineString(walked(e)) for e in EDGES if "in" not in e and not e.get("shut") and (not e.get("layer") or e["on"] == "plaza")]
    tree = STRtree(lines)
    beside = [(place, round(leaf.centroid.x, 1), round(leaf.centroid.y, 1)) for place, leaf in leaves if len(tree.query(leaf, predicate="dwithin", distance=0.27))]
    assert len(leaves) > 200 and not beside, beside


def test_a_line_that_runs_past_its_bend_and_back_loses_the_hook():
    door, porch = (0, 0), (0, 1.75)
    assert door_lines.without_hooks([(0.1, 0.5), door, porch, (6, 4)]) == [(0.1, 0.5), porch, (6, 4)]
    assert door_lines.without_hooks([(0, 9), (0.1, -2), (0, 0), (-3, 0)]) == [(0, 9), (0, 0), (-3, 0)]
    # A sharp turn round a corner is none.
    corner = [(0, 0), (0, 5), (0.8, 2)]
    assert door_lines.without_hooks(corner) == corner


def test_no_outdoor_line_has_a_hook():
    hooks = [(xz(e["a"]), xz(e["b"])) for e in EDGES if "in" not in e and not e.get("shut") and len(door_lines.without_hooks(walked(e))) < len(walked(e))]
    assert not hooks
