"""What the holes for public doors take away from the real buildings, compared with the City's own walls. The building
scripts run here without Blender: only the letters on signs need it. LONG=1 for all buildings, a minute; without it a few."""
import importlib.util
import os
import sys
from pathlib import Path
from types import ModuleType

import pytest

ROOT = Path(__file__).parents[2]
sys.path.insert(0, str(ROOT / "blender"))
openings = pytest.importorskip("kit.openings")
from kit import Building  # noqa: E402

EVERY = sorted(p.parent.name for p in (ROOT / "blender/buildings").glob("*/spec.json"))
SOME = ["AU", "EDC", "KA", "RC"]  # Doors at corners.
NEAR = 0.6  # Metres between a modelled wall and the City's.


@pytest.fixture
def near_model(monkeypatch):
    """Builds the near model of a building up to the point where its doors are cut."""
    flat = ModuleType("mathutils.geometry")
    flat.tessellate_polygon = lambda rings: [(0, i, i + 1) for i in range(1, len(rings[0]) - 1)]  # Roofs may be a little off.
    whole = ModuleType("mathutils")
    whole.Vector, whole.geometry = tuple, flat
    monkeypatch.setitem(sys.modules, "mathutils", whole)
    monkeypatch.setitem(sys.modules, "mathutils.geometry", flat)
    monkeypatch.setattr(Building, "lettering", lambda *a, **k: None)

    def build(name):
        folder = ROOT / "blender/buildings" / name
        building = Building(folder, 0)
        if (folder / "build.py").exists():
            spec = importlib.util.spec_from_file_location(f"building_{name}", folder / "build.py")
            module = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(module)
            module.build(building)
        else:
            building.rest()
        building.finish()
        return building
    return build


def on_city_wall(place, normal, walls):
    """Whether a place on a model's wall lies on a wall that the City maps, facing the same way."""
    for face, n in walls:
        if sum(a * b for a, b in zip(n, normal)) < 0.95 or abs(sum((p - q) * a for p, q, a in zip(place, face[0], n))) > NEAR:
            continue
        along = lambda p: p[0] * n[2] - p[2] * n[0]
        if openings.inside([(along(p), p[1]) for p in face], along(place), place[1]):
            return True
    return False


def taken(faces, o, walls):
    """Square metres that a door's hole takes from the City's walls on other sides of the building. What stands before
    the door, such as the side of a window bar, has to make way."""
    area = 0.0
    for face in faces:
        normal, size = openings.newell(face[1])
        if abs(normal[1]) > 0.3 or normal[0] * o["ax"] + normal[2] * o["az"] > 0.7:
            continue
        kept = openings._outside(face, o, faces)
        if kept is None:
            continue
        _, ring = openings._clip(openings._corners(face, o), (*openings._sides(o, o["depth"] / 2, o["width"] / 2), (2, o["y"], -1), (2, o["y"] + o["height"], 1)))
        if ring and min(c[1] for c in ring) < 0 and on_city_wall([sum(c[k] for c in ring) / len(ring) for k in (3, 4, 5)], normal, walls):
            area += size - sum(openings.newell(k[1])[1] for k in kept)
    return area


@pytest.mark.parametrize("name", EVERY if os.environ.get("LONG") else SOME)
def test_a_door_takes_nothing_from_the_other_walls_of_its_building(name, near_model):
    building = near_model(name)
    walls = [(f, openings.newell(f)[0]) for f in building.faces]
    walls = [(f, n) for f, n in walls if abs(n[1]) < 0.3]
    holes = [o for o in openings._holes(building) if o["kind"] == "door"]
    found = {f"{o['place']} ({o['x']}, {o['z']})": round(taken(building.mesh.faces, o, walls), 2) for o in holes}
    assert {k: v for k, v in found.items() if v > 0.1} == {}


@pytest.mark.parametrize("name, x, z", [("KA", -398.93, 296.63), ("RU", -248.19, 319.15)])
def test_the_canopy_of_a_hall_hangs_over_its_side_door(name, x, z, near_model):
    building = near_model(name)
    o = min(openings._holes(building), key=lambda o: abs(o["x"] - x) + abs(o["z"] - z))
    spans = []
    for face in building.mesh.faces:
        across, out, height = zip(*[c[:3] for c in openings._corners(face, o)])
        if openings.newell(face[1])[0][1] < -0.9 and 2.4 < min(height) - o["y"] and max(height) - o["y"] < 3 and max(out) > 1 and min(out) < 0.2:
            spans.append((min(across), max(across)))
    assert any(left < -1.2 and right > 1.2 for left, right in spans), spans
