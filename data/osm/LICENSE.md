# Licence for this folder

The files in `data/osm/` are derived from OpenStreetMap and are available under the
[Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/) (ODbL).
The rest of the repository has its own licence, see the main `LICENSE` and `ASSETS.md`.

© OpenStreetMap contributors, <https://www.openstreetmap.org/copyright>

If you publish a changed version of these files, share it under the ODbL as well and keep this credit.
A map or page made with them must show "© OpenStreetMap contributors".

| File | Holds |
|---|---|
| `paths.json` | Walking graph, entrances of every place |
| `doors.json` | Doors of the places that share one building shape |
| `rail.json` | C-Train tracks and platform, foot bridges and stairs near University station |
| `roads.json` | Roads, in one-way order |
| `street.json` | Steps, crossings, walls, benches and other street things with their OpenStreetMap tags |
| `ground.json` | Lawns, prairie, beds, paver courts, plain walks and ponds round Swann Mall and Taylor Quad |
| `dressing.json` | Benches, bins, bike racks, fences and rails, vents, sculptures, and more of them placed by rule along the mapped walks and doors |
| `hours.json` | Opening hours of the four places that have them, in words |
| `links_by_hand.json` | Indoor connections added by hand, not verified on site |

Made by `data/fetch_paths.py` and the other `data/fetch_*.py` scripts, which move everything 1.30 m east and 0.41 m south to match the City of Calgary survey.
