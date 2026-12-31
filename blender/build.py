"""Runs inside Blender: builds every level of the named buildings and writes plain arrays for pack.mjs.

blender --background --python blender/build.py -- <output folder> [--pictures <folder>] <ID> [<ID> ...]
"""
import importlib.util
import json
import sys
import time
import traceback
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.dont_write_bytecode = True

from check import check  # noqa: E402
from kit import Building  # noqa: E402
from kit.mesh import bake, triangles  # noqa: E402
from kit.openings import cut, lower  # noqa: E402


def write(building, arrays, out):
    """One file of tightly packed arrays, grouped by material, and what is in it."""
    index, face = triangles(arrays)
    origin = [(arrays["pos"][:, 0].min() + arrays["pos"][:, 0].max()) / 2, building.ground,
              (arrays["pos"][:, 2].min() + arrays["pos"][:, 2].max()) / 2]
    parts, blob = [], bytearray()
    for m, name in enumerate(arrays["names"]):
        corners = index[arrays["mat"][face] == m]
        if not len(corners):
            continue
        used, order = np.unique(corners, return_inverse=True)
        for data in ((arrays["pos"][used] - origin).astype("<f4"), arrays["nor"][used].astype("<f4"), arrays["uv"][used].astype("<f4"),
                     (np.round(arrays["colour"][used] * 31) * 255 / 31).round().astype("u1"), order.reshape(-1).astype("<u4")):
            blob += data.tobytes()
        parts.append({"material": name, "vertices": len(used), "indices": corners.size})
    out.with_suffix(".bin").write_bytes(blob)
    out.with_suffix(".json").write_text(json.dumps({"origin": [round(float(v), 3) for v in origin], "parts": parts}))
    return len(index)


def build(name, out, pictures):
    folder = HERE / "buildings" / name
    script, module = folder / "build.py", None
    if script.exists():
        spec = importlib.util.spec_from_file_location(f"building_{name}", script)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
    result = {"id": name, "triangles": []}
    for level in (0, 1, 2):
        building = Building(folder, level)
        if module:
            module.build(building)
        else:
            building.rest()
        building.finish()
        if level == 1:
            lower(building)
        arrays = building.mesh.arrays()
        if level == 0:
            result["numbers"], result["problems"] = check(building, arrays)
            result["warnings"] = building.warnings
            result["shapes"] = building.spec["shapes"]
            result["ground"] = building.ground
            result["low"], result["high"] = arrays["pos"].min(0).round(2).tolist(), arrays["pos"].max(0).round(2).tolist()
            # After the checks, which take a look through an open door for a hole.
            result["doors"] = cut(building)
            arrays = building.mesh.arrays()
        result["triangles"].append(write(building, bake(arrays, level), out / f"{name}-{level}"))
        if pictures and level == 0:
            import preview
            preview.pictures(building, arrays, pictures, getattr(module, "VIEWS", None))
    near, middle, far = result["triangles"]
    if middle > 6000 and middle > 0.3 * near:
        result["problems"].append(f"the middle level has {middle} triangles, over 30% of the near level ({near}); aim for 15%")
    if far > 6000:
        result["problems"].append(f"the far level has {far} triangles (at most 6000)")
    return result


def main():
    out, *names = sys.argv[sys.argv.index("--") + 1:]
    pictures = None
    if names[0] == "--pictures":
        pictures, names = names[1], names[2:]
    for name in names:
        start = time.time()
        try:
            result = build(name, Path(out), pictures)
        except Exception:
            result = {"id": name, "error": traceback.format_exc(limit=-4)}
        result["seconds"] = round(time.time() - start, 1)
        (Path(out) / f"{name}.result.json").write_text(json.dumps(result))


main()
