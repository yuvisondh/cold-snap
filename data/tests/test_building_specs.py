"""Every place has a building spec the modellers can rely on."""
import json
import re
from pathlib import Path

import pytest

ROOT = Path(__file__).parents[2]
FAMILIES = set("brick concrete precast metal glass curtainwall roof stone wood stucco tile paint asphalt "
               "paving rubber plastic fabric ground grass bark leaf snow ice water".split())
SIDES = {"N", "NE", "E", "SE", "S", "SW", "W", "NW"}
WINDOWS = {"punched", "strip", "curtainwall", "slot", "none"}
SPECS = {p.parent.name: json.loads(p.read_text()) for p in sorted((ROOT / "blender/buildings").glob("*/spec.json"))}
CITY = {b["id"]: b for b in json.loads((ROOT / "data/city/buildings.json").read_text())}
PLACES = json.loads((ROOT / "data/campus/places.json").read_text())


def materials(node):
    if isinstance(node, dict):
        return set().union(*map(materials, node.values()), set())
    if isinstance(node, list):
        return set().union(*map(materials, node), set())
    return {node} if isinstance(node, str) and re.fullmatch(r"[a-z]+#\w+", node) else set()


def test_every_city_shape_has_one_spec():
    used = [s for spec in SPECS.values() for s in spec["shapes"]]
    assert len(used) == len(set(used))
    assert set(used) == {s for p in PLACES for s in p["shapes"]}


def test_shared_shapes_describe_every_block():
    for spec in SPECS.values():
        ids = {p["id"] for p in PLACES if set(p["shapes"]) & set(spec["shapes"])}
        assert ids == set(spec.get("blocks", [spec["id"]])), spec["id"]


@pytest.mark.parametrize("name", SPECS)
def test_spec(name):
    spec = SPECS[name]
    assert spec["id"] == name
    assert spec["sources"] and all(s.startswith("https://") for s in spec["sources"])
    assert isinstance(spec["assumptions"], list) and isinstance(spec["unseen"], list)

    used = materials(spec)
    assert used and len(used) <= 6, used
    for material in used:
        family, colour = material.split("#")
        assert family in FAMILIES and re.fullmatch(r"[0-9a-f]{6}", colour), material

    parts = {p["name"]: p for p in spec["parts"]}
    for part in parts.values():
        total = part["ground_floor_m"] + (part["storeys"] - 1) * part["floor_m"]
        assert abs(total - part["roof_m"]) <= 0.15 * part["roof_m"] or part.get("height_note"), part["name"]
    city = max(CITY[s]["height"] for s in spec["shapes"])
    tallest = max(p["roof_m"] for p in parts.values())
    assert abs(tallest - city) <= 0.15 * city or spec.get("height_note"), (tallest, city)

    assert {f["part"] for f in spec["facades"]} == set(parts)
    for facade in spec["facades"]:
        assert set(facade["sides"]) <= SIDES and facade["sides"]
        assert facade["confidence"] in range(1, 6)
        window = facade["window"]
        assert window["type"] in WINDOWS
        if window["type"] != "none":
            assert all(window[k] > 0 for k in ("bay_m", "per_bay", "w_m", "h_m"))
            assert window["w_m"] * window["per_bay"] <= window["bay_m"] + 0.01
    for entrance in spec["entrances"]:
        assert entrance["side"] in SIDES
