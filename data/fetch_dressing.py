"""Ground outlines and everything people sit on, lean on and walk round -> three files, in world metres.

data/osm/ground.json     lawns, prairie, beds, paver courts, plain walks and ponds, newer than the City's surfaces
data/osm/dressing.json   things with a position in OpenStreetMap
data/city/dressing.json  things placed from a study of photographs, or by rule where nothing is known

OpenStreetMap data is under the ODbL, see data/osm/LICENSE.md.
"""
import json
from pathlib import Path

import requests
from shapely import make_valid
from shapely.geometry import Polygon
from shapely.ops import unary_union

from fetch_paths import SHIFT_X, SHIFT_Z, URL
from geo import campus_lonlat_bounds, lonlat_to_world

HERE = Path(__file__).parent
RAW = HERE / "raw" / "dressing.json"
QUERY = """[out:json][timeout:50][bbox:{1},{0},{3},{2}];
(way[highway~"^(footway|path|pedestrian|steps|cycleway)$"];relation[highway=pedestrian];relation[landuse];
nwr[natural~"^(water|wetland|scrub)$"];nwr[landuse~"^(grass|meadow)$"];nwr[leisure~"^(garden|outdoor_seating)$"];
nwr[man_made~"^(bridge|ventilation_shaft|flagpole)$"];nwr[tourism~"^(artwork|information)$"];nwr[historic=memorial];nwr[barrier];
nwr[amenity~"^(bench|waste_basket|bicycle_parking|bicycle_repair_station|smoking_area|post_box)$"];
nwr[leisure=picnic_table];nwr[emergency=phone];);out body geom;"""

# Paved areas drawn after the City's survey: Swann Mall with the court by the student commons, Taylor Quad, the walk south of EEEL.
# The number is half the width below which a strip is a plain concrete walk instead of pavers.
PAVED = {18157471: 1.6, 18112239: 2.3, 18376160: 1.6}
# All bands of dark pavers run the same way, square to the long side of the library (aerial photo of 2011, photos of 2021 to 2025).
BANDS = {"along": 150.2, "band": 0.85, "gap": 0.9}
# Lawns left to grow long.
PRAIRIE = {666661612, 666439763, 1323366083, 1323366084, 1323366085, 1323366086, 1323366087, 1323366088}


def elements():
    """OpenStreetMap elements around campus with their shapes. Cached in data/raw (not in git)."""
    if not RAW.exists():
        reply = requests.post(URL, data={"data": QUERY.format(*campus_lonlat_bounds())}, headers={"User-Agent": "campus-map/1.0"}, timeout=55)
        reply.raise_for_status()
        RAW.parent.mkdir(exist_ok=True)
        RAW.write_text(reply.text)
    return json.loads(RAW.read_text())["elements"]


def world(points):
    out = []
    for p in points:
        x, _, z = lonlat_to_world(p["lon"], p["lat"])
        out.append((round(x + SHIFT_X, 2), round(z + SHIFT_Z, 2)))
    return out


def area(points):
    return make_valid(Polygon(points)) if len(points) > 3 else Polygon()


def polygons(shape):
    return [p for p in getattr(shape, "geoms", [shape]) if isinstance(p, Polygon) and p.area > 0.5]


def rings(shape):
    """Every polygon as [outline, hole, ...], each a closed list of [x, z]."""
    return [[[[round(x, 2), round(z, 2)] for x, z in r.coords] for r in (p.exterior, *p.interiors)] for p in polygons(shape)]


def ground(parts):
    ways = {e["id"]: e for e in parts if e["type"] == "way"}
    shape = lambda key, *values: [(e["id"], area(world(e["geometry"]))) for e in ways.values()
                                  if e.get("tags", {}).get(key) in values and e["geometry"][0] == e["geometry"][-1] and e["tags"].get("indoor") != "yes"]
    beds, ponds, reeds = shape("leisure", "garden"), shape("natural", "water"), shape("natural", "wetland")
    planted = unary_union([s for _, s in beds])
    lawns, pavers, walks = [], [], []
    for e in parts:
        if e["type"] != "relation" or e["id"] not in PAVED:
            continue
        lines = {role: [area(world(m["geometry"])) for m in e["members"] if m["role"] == role and "geometry" in m] for role in ("outer", "inner")}
        holes = unary_union(lines["inner"])
        paved = unary_union(lines["outer"]).difference(holes)
        half = PAVED[e["id"]]
        wide = paved.buffer(-half).buffer(half * 1.02, join_style="mitre").intersection(paved)
        pavers += [{"rings": r, **BANDS} for r in rings(wide)]
        walks += rings(paved.difference(wide.buffer(0.02)))
        water = unary_union([s for _, s in ponds])
        lawns += [p for p in polygons(holes.difference(planted).difference(water)) if p.area > 2]
    prairie = unary_union([area(world(ways[i]["geometry"])) for i in PRAIRIE])
    mown = unary_union([p for p in lawns if p.intersection(prairie).area < p.area / 2])
    return {
        "source": "OpenStreetMap contributors, ODbL 1.0",
        "prairie": rings(prairie), "lawns": rings(mown), "beds": rings(planted), "reeds": rings(unary_union([s for _, s in reeds])),
        "ponds": rings(unary_union([s for _, s in ponds])), "pavers": pavers, "walks": walks,
    }


def write(path, data):
    path.write_text(json.dumps(data, separators=(",", ":")) + "\n")
    print(f"{path.name}: {path.stat().st_size / 1e3:.0f} kB, " + ", ".join(f"{k} {len(v)}" for k, v in data.items() if isinstance(v, list)))


def main():
    parts = elements()
    write(HERE / "osm" / "ground.json", ground(parts))


if __name__ == "__main__":
    main()
