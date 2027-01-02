"""No room reaches out of its building: every floor above the ground ends behind the City's outline."""
import json
import sys
from pathlib import Path

from shapely import STRtree
from shapely.geometry import LineString, Point, Polygon
from shapely.ops import unary_union

DATA = Path(__file__).parents[1]
sys.path.insert(0, str(DATA))
from build_interiors import PORCH, Terrain, footprint  # noqa: E402

PLAN = json.loads((DATA / "osm" / "indoor.json").read_text())
SHAPES = [g for g in map(footprint, json.loads((DATA / "city" / "buildings.json").read_text())) if not g.is_empty]
FAR = 0.3  # metres that a floor may reach out of the City's line
CRUMB = 0.05  # square metres
GLASS = ("IH", Point(-271, 194).buffer(6), 1.0)
"""International House: the glass that the model draws stands this much outside the City's line, and the room ends behind that glass."""


def ring(row):
    return list(zip(row[::2], row[1::2]))


def shape(rings):
    return Polygon(ring(rings[0]), [ring(r) for r in rings[1:]]).buffer(0)


def ends(piece):
    """The lowest and the highest floor of a piece."""
    s = piece.get("slope")
    return (min(s[2], s[5]), max(s[2], s[5])) if s else (piece["y"], piece["y"])


def test_no_floor_reaches_out_of_the_citys_outline():
    """Bridges with a skin of their own, the steps before doors and what lies under the ground are left out."""
    ground, tree, found = Terrain(), STRtree(SHAPES), []
    steps = [(d["y"], LineString([(d["x"] - 0.5 * d["ax"], d["z"] - 0.5 * d["az"]), (d["x"] + (PORCH + 0.05) * d["ax"], d["z"] + (PORCH + 0.05) * d["az"])]).buffer(1.35, cap_style="flat")) for d in PLAN["doors"]]
    skins = [(o["y"], Polygon(ring(o["ring"])).buffer(0.05)) for o in PLAN["outsides"]]
    for p in PLAN["pieces"]:
        floor, (low, high) = shape(p["rings"]), ends(p)
        near = unary_union([SHAPES[i] for i in tree.query(floor.buffer(1), "intersects")])
        over = floor.difference(near.buffer(FAR, join_style="mitre"))
        if p["place"] == GLASS[0]:
            over = over.difference(near.buffer(GLASS[2]).intersection(GLASS[1]))
        for y, cover in steps + skins:
            if low - 0.3 < y < high + 0.3 and over.intersects(cover):
                over = over.difference(cover)
        for g in getattr(over, "geoms", [over]):
            spot = g.representative_point()
            if g.area > CRUMB and high + p["h"] > ground(spot.x, spot.y) + 0.5:
                found.append((p["place"], p["kind"], round(low, 2), round(spot.x, 1), round(spot.y, 1), round(g.area, 2)))
    assert not found


def test_the_windows_at_the_planted_corner_of_science_theatres_stay_behind_its_wall():
    """The model's wall stands up to 0.19 m inside the City's line there and a window frame reaches 0.18 m out of the room."""
    wall = LineString([(145.7, -223.37), (149.14, -224.45)])
    near = [shape(p["rings"]).distance(wall) for p in PLAN["pieces"] if p["place"] == "ST" and ends(p)[0] < 0 and shape(p["rings"]).distance(wall) < 1]
    assert near
    assert min(near) > 0.37
