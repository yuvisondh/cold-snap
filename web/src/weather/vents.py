"""Where warm, damp air leaves the campus -> vents.json, for steam in the cold.

Runs every building's own build.py, without Blender, and notes where it puts stacks and small roof vents. Manholes come from
data/city/streets.json. The round tunnel vents are not copied here: the page reads them from the two dressing.json files.

uv run -q --python 3.13 --with-requirements data/requirements.txt python web/src/weather/vents.py [--check]
"""
import importlib.util
import json
import random
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
sys.path.insert(0, str(ROOT / "blender"))
sys.dont_write_bytecode = True

from kit import Building, building as parts, city  # noqa: E402

# Only some of them breathe warm air, so this many per building. The Heating Plant uses all of its stacks.
STACKS, ROOF_VENTS = 4, 2
MANHOLES = 26


def look():
    """Building id -> its stacks and roof vents as (x, height, z, radius), by running its build.py."""
    found, now = {}, []

    def stack(self, x, z, height, radius=0.25, material=None, cone=True, y=None):
        now.append(("stack", x, self.ground + (self.height_at(x, z) if y is None else y) + height, z, radius * (0.55 if cone else 1)))

    clutter = parts.Block.clutter

    def small(self, *arguments, **named):
        """The same dice as the kit's own function, with a look at every column it stands on the roof."""
        columns, place = [], self.b.place

        def watched(x, z, facing="S", y=None):
            spot = place(x, z, facing, y=y)
            column = spot.column
            spot.column = lambda u, d, low, high, radius, *a, **k: (columns.append((x, y + high, z, radius)), column(u, d, low, high, radius, *a, **k))
            return spot

        self.b.place = watched
        try:
            clutter(self, *arguments, **named)
        finally:
            del self.b.place
        # The highest piece on each spot is its mouth. Drains lie flat and are left out.
        mouths = {}
        for x, y, z, radius in columns:
            if y > mouths.get((x, z), (self.b.ground + self.top + 0.2, 0))[0]:
                mouths[(x, z)] = (y, radius)
        now.extend(("vent", x, y, z, radius) for (x, z), (y, radius) in mouths.items())

    Building.stack, parts.Block.clutter = stack, small
    # Only places matter here: no surfaces, no lettering.
    Building.triangulate = lambda *_, **__: []
    Building.lettering = lambda *_, **__: None
    for folder in sorted((ROOT / "blender/buildings").iterdir()):
        script = folder / "build.py"
        if not script.exists():
            continue
        spec = importlib.util.spec_from_file_location(f"building_{folder.name}", script)
        module = importlib.util.module_from_spec(spec)
        now = []
        spec.loader.exec_module(module)
        module.build(Building(folder, 0))
        found[folder.name] = now
    return found


def choose(found):
    """Rows of kind, x, y, z, radius."""
    rows = []
    for name, things in found.items():
        # A rim round a stack is a second piece on the same spot: the highest one is the mouth.
        mouths = {}
        for _, x, y, z, radius in (t for t in things if t[0] == "stack"):
            if y > mouths.get((x, z), (-1e9, 0))[0]:
                mouths[(x, z)] = (y, radius)
        stacks = sorted(("plant" if name == "HP" else "stack", x, y, z, radius) for (x, z), (y, radius) in mouths.items())
        rows += stacks if name == "HP" else random.Random(name).sample(stacks, min(STACKS, len(stacks)))
        small = sorted(t for t in things if t[0] == "vent")
        rows += random.Random(name).sample(small, min(ROOF_VENTS, len(small)))
    # Manholes near the middle of campus, well apart, the same ones every time.
    holes = json.loads((ROOT / "data/city/streets.json").read_text())["manholes"]
    chosen = []
    for x, z, _ in sorted(holes, key=lambda h: h[2]):
        if -1000 < x < 500 and -600 < z < 650 and all((x - a) ** 2 + (z - b) ** 2 > 90 ** 2 for a, b in chosen):
            chosen.append((x, z))
    rows += [("manhole", x, city.ground_at(x, z), z, 0.36) for x, z in chosen[:MANHOLES]]
    return [[kind, *(round(float(v), 2) for v in rest)] for kind, *rest in rows]


if __name__ == "__main__":
    text = "[\n" + ",\n".join(json.dumps(row) for row in choose(look())) + "\n]\n"
    file = HERE / "vents.json"
    if "--check" in sys.argv:
        sys.exit(0 if file.read_text() == text else "vents.json no longer fits the buildings: run vents.py again")
    file.write_text(text)
    print(text.count('"plant"'), "plant stacks,", text.count('"stack"'), "other stacks,", text.count('"vent"'), "roof vents,", text.count('"manhole"'), "manholes")
