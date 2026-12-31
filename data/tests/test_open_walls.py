"""What the holes for public doors take away from the real buildings, compared with the City's own walls. The building
scripts run here without Blender: only the letters on signs need it. LONG=1 for all buildings, a minute; without it a few."""
import importlib.util
import json
import math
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
FRAME = 1.25  # Half the width of a door's frame, 5 cm before the wall and 20 cm deep, as web/src/interiors/doors.ts draws it.
SLIT = 0.02  # Metres that one may look past the frame. The lowest 20 cm do not count: at 14 doors the base of the wall leaves a hole of up to 4 cm there.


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


def deck_walls():
    """The upright sides of the decks that web/src/streets/decks.ts draws, with their holes for doors: points and normal."""
    out = []
    for deck in json.loads((ROOT / "data/osm/streets.json").read_text())["decks"]:
        ax, az, bx, bz = deck["p"]
        long, top = math.hypot(bx - ax, bz - az), deck["y"]
        dx, dz = (bx - ax) / long, (bz - az) / long
        for nx, nz in ((-dz, dx), (dz, -dx)):
            def put(a, b, low, high):
                (x, z), (u, w) = [(ax + dx * s + nx * deck["w"] / 2, az + dz * s + nz * deck["w"] / 2) for s in (a, b)]
                out.append(([(x, low, z), (u, low, w), (u, high, w), (x, high, z)], (nx, 0, nz)))
            done = 0
            for x, z, floor, wide, tall in deck["doors"]:
                if (x - ax) * nx + (z - az) * nz > 0:
                    s = (x - ax) * dx + (z - az) * dz
                    put(done, s - wide / 2, top - 6, top)
                    put(s - wide / 2, s + wide / 2, floor + tall, top)
                    done = s + wide / 2
            put(done, long, top - 6, top)
    return out


def before(o, walls, front, side=4, top=2.5):
    """The walls near a door as (outline, normal) in the door's own directions: right, outwards and up from its sill."""
    out = []
    for points, (nx, _, nz) in walls:
        ring = [(*openings._local(o, p[0], p[2]), p[1] - o["y"]) for p in points]
        us, ns, hs = zip(*ring)
        if min(us) < side and max(us) > -side and min(ns) < front + 5 and max(ns) > front - 1 and min(hs) < top and max(hs) > 0:
            out.append((ring, (nx * o["az"] - nz * o["ax"], nx * o["ax"] + nz * o["az"])))
    return out


def level(near, height):
    """A level cut through walls: (from, to, normal)."""
    out = []
    for ring, normal in near:
        ends = [(a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f) for a, b in zip(ring, ring[1:] + ring[:1])
                if (a[2] < height) != (b[2] < height) for f in [(height - a[2]) / (b[2] - a[2])]]
        out += [(*ends[k:k + 2], normal) for k in range(0, len(ends) - 1, 2)]
    return out


def slits(o, walls, depth):
    """Where one looks past the frame of a door between it and the wall: {side: [widest, lowest, highest]} in metres over the
    sill. Level looks from ten places outside, every 10 cm up to the top of the frame. A wall counts up to a metre behind
    the frame, and only from its front."""
    front, found = 0.05 - depth, {}
    near = before(o, walls, front)
    frame = [((-FRAME, front), (FRAME, front), (0, 1)), ((FRAME, front), (FRAME, front - 0.2), (1, 0)), ((-FRAME, front), (-FRAME, front - 0.2), (-1, 0))]
    for step in range(23):
        height = 0.25 + step * 0.1
        lines = [(*f, True) for f in frame] + [(*w, False) for w in level(near, height)]
        for away in (2.5, 5):
            for eye in (-3, -1.5, 0, 1.5, 3):
                spans = []
                for a, b, n, framed in lines:
                    if n[0] * (eye - a[0]) + n[1] * (front + away - a[1]) <= 0:
                        continue
                    for limit, sign in ((front - 1, 1), (front + away - 0.2, -1)):
                        s, t = sign * (a[1] - limit), sign * (b[1] - limit)
                        if s < 0 and t < 0:
                            break
                        cross = (a[0] + (b[0] - a[0]) * s / (s - t), limit) if s * t < 0 else None
                        a, b = cross if s < 0 else a, cross if t < 0 else b
                    else:
                        spans.append((*sorted(math.atan2(p[0] - eye, front + away - p[1]) for p in (a, b)), framed))
                spans.sort()
                end, last = spans[0][1], spans[0][2]
                for start, stop, framed in spans[1:]:
                    wide = (start - end) * away / math.cos((start + end) / 2)
                    if SLIT < wide < 0.35 and last != framed:
                        side = "left" if eye + math.tan(start) * away < 0 else "right"
                        old = found.get(side, [0, height, height])
                        found[side] = [max(old[0], round(wide, 3)), min(old[1], round(height, 2)), max(old[2], round(height, 2))]
                    if stop > end:
                        end, last = stop, framed
    return found


@pytest.fixture(scope="module")
def made():
    return {}


def with_holes(name, near_model, made):
    """The faces of a building that are not level, after its doors are cut, and how deep each door's frame stands."""
    if name not in made:
        building = near_model(name)
        depths = {(x, z): depth for x, z, depth, *_ in openings.cut(building)}
        made[name] = [(f[1], n) for f in building.mesh.faces for n in [openings.newell(f[1])[0]] if abs(n[1]) < 0.99], depths
    return made[name]


def test_the_wall_beside_a_door_reaches_its_frame_up_to_the_top(near_model, made):
    doors = {}
    for name in EVERY:
        for o in openings._holes(Building(ROOT / "blender/buildings" / name, 0)):
            if o["kind"] == "door":
                doors.setdefault((o["x"], o["z"]), (o, []))[1].append(name)
    decks, found = deck_walls(), {}
    for place, (o, names) in doors.items():
        if not os.environ.get("LONG") and o["place"] != "PF":
            continue
        near = [with_holes(name, near_model, made) for name in names]
        depth = next((depths[place] for _, depths in near if place in depths), 0)
        open_sides = slits(o, [*decks, *(w for walls, _ in near for w in walls)], depth)
        if open_sides:
            found[f"{o['place']} {place}"] = open_sides
    assert found == {}


AHEAD, ASIDE = [(0, 5)], [(0, 5), (2, 2.2), (2.2, 3)]  # Metres to the right of the door and before it.


@pytest.mark.parametrize("name, door, spot, eyes, top", [
    ("MFH", (86.037, 118.2), (82.65, 118.35), AHEAD, 2.4), ("MH", (-91.267, -52.388), (-95.14, -50.25), AHEAD, 2.4),
    ("PF", (92.87, 73.46), (93.55, 74.82), ASIDE, 3.5)])  # The terrace wall of the streets meets the building's.
def test_two_walls_that_meet_leave_no_gap(name, door, spot, eyes, top, near_model, made):
    o = next(o for o in openings._holes(near_model(name)) if (o["x"], o["z"]) == door)
    walls = [*with_holes(name, near_model, made)[0], *(deck_walls() if name == "PF" else [])]
    near, (u, n) = before(o, walls, 0, side=6, top=top), openings._local(o, *spot)
    for height, (right, away) in ((h, e) for h in (0.6, 1.6, 2.4, 3.0, 3.5) if h <= top for e in eyes):
        for aside in range(-40, 41):  # Every 5 mm across the corner.
            dx, dy, seen = u + aside * 0.005 - right, n - away, math.inf
            for a, b, (nu, nn) in level(near, height):
                along, across = (b[0] - a[0], b[1] - a[1]), dx * (b[1] - a[1]) - dy * (b[0] - a[0])
                if nu * dx + nn * dy < 0 and abs(across) > 1e-9:
                    far = ((a[0] - right) * along[1] - (a[1] - away) * along[0]) / across
                    part = ((a[0] - right) * dy - (a[1] - away) * dx) / across
                    if far > 0 and -1e-6 <= part <= 1 + 1e-6:
                        seen = min(seen, far)
            assert (seen - 1) * math.hypot(dx, dy) < 1, (height, right, aside)


def test_no_sky_shows_round_the_lower_door_from_below(near_model):
    """The terrace wall of the streets is hollow and stands before the frame. Whoever looks up from 50 cm over the sill,
    as the camera behind a walker does, must meet the front of something, over the door and in the corner beside it."""
    building = near_model("PF")
    o = next(o for o in openings._holes(building) if (o["x"], o["z"]) == (92.87, 73.46))
    openings.cut(building)
    decks = [points if openings.newell(points)[0][0] * n[0] + openings.newell(points)[0][2] * n[2] > 0 else points[::-1] for points, n in deck_walls()]
    rings = [[(*openings._local(o, p[0], p[2]), p[1] - o["y"]) for p in points] for points in [*(f[1] for f in building.mesh.faces), *decks]]
    rings.append([(-FRAME, 0.05, 0), (FRAME, 0.05, 0), (FRAME, 0.05, 2.5), (-FRAME, 0.05, 2.5)])
    near = lambda ring: all(min(p[k] for p in ring) < b and max(p[k] for p in ring) > a for k, (a, b) in enumerate(((-3, 4), (-3, 3), (0, 4))))
    minus, dot = lambda a, b: [p - q for p, q in zip(a, b)], lambda a, b: sum(p * q for p, q in zip(a, b))
    cross = lambda a, b: (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])
    fans = [(r[0], minus(r[k], r[0]), minus(r[k + 1], r[0])) for r in rings if near(r) for k in range(1, len(r) - 1)]

    def met(eye, spot):
        way = minus(spot, eye)
        for a, e, f in fans:
            back = cross(e, f)  # Right, outwards and up turn the other way round than x, y and z.
            facing, size = dot(back, way), dot(back, back)
            if facing > 1e-9:
                far = dot(back, minus(a, eye)) / facing
                p = minus([q + w * far for q, w in zip(eye, way)], a)
                u, v = dot(cross(p, f), back) / size, dot(cross(e, p), back) / size
                if 0 < far < 1.6 and min(u, v, 1 - u - v) >= -1e-6:
                    return True
        return False
    over = [(u / 20, n, 2.5) for u in range(-23, 24) for n in (0.07, 0.12, 0.17) if n < 0.12 + u / 20 * 0.055]
    beside = [(1.3 + k * 0.05, 0.1, 1.2 + s * 0.02) for k in range(8) for s in range(16)]
    for name, spots in (("over", over), ("beside", beside)):
        assert [(eye, s) for eye in ((-1, 1.5, 0.5), (0.5, 1.2, 0.5), (0.5, 2.5, 0.5)) for s in spots if not met(eye, s)] == [], name
