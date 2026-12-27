# Working rules

## Four principles

1. **Think before coding.** State assumptions. If something is ambiguous, name it and ask. Say so when a simpler approach exists.
2. **Simplicity first.** Write the minimum that solves the problem. No speculative features, options or abstractions. A new shared kit part needs two buildings that use it.
3. **Surgical changes.** Touch only what the task needs. Match the existing style. Mention unrelated problems instead of fixing them.
4. **Goal-driven execution.** Write the check before the work, then loop until it passes. Report failures with their output.

## Structure and ownership

The site is a list of modules started by `web/src/world/app.ts`. Each folder in `web/src/` has one owner and one entry, `index.ts`, whose `create(world)` returns a `Module` (see `web/src/world/world.ts`). Work inside your own folder. Modules never import each other's internals; they share only:

- `web/src/contracts.ts`: data shapes such as `Route`, `Weather`, `Departure`.
- `web/src/world/world.ts`: the `World` object. Each field names its owner.
- `web/src/world/shared.ts`: shader values. Each has one writer, everyone reads.
- `world.material(name)`: every surface look. Nobody else defines surface shaders.
- `web/src/nav`, `web/src/transit`, `web/src/game`: plain logic without 3D, imported through their `index.ts`.

Adding a field is fine if you are its only writer. Renaming or removing one goes through the lead.

| Folder | Holds |
|---|---|
| `web/src/materials` | Surfaces: textures, wear, wetness, snow on things, puddles, glass |
| `web/src/lighting` | Sun, sky, clouds, shadows, bounce light, haze, exposure, final image |
| `web/src/weather` | Real and chosen weather, snow and rain, writes `shared` weather values |
| `web/src/buildings`, `blender/` | Building models, the kit they are made from, loading them |
| `web/src/streets` | Ground mesh, curbs, stairs, markings, lamps, furniture, snowbanks |
| `web/src/nature` | Trees, shrubs, grass, rocks, leaves |
| `web/src/dressing` | What people use and leave behind: seats, tables, rails, fences, flags, bikes, planters, sculptures |
| `web/src/vehicles` | Trains, buses, cars, tracks, the station |
| `web/src/crowd` | People and animals |
| `web/src/player` | Physics, walking, camera, touch controls |
| `web/src/interiors` | Connected indoor routes |
| `web/src/sound` | Steps, wind, trains, rooms, breath; made in code, with short recorded cuts |
| `web/src/ui` | Everything drawn in HTML |
| `qa/` | Pictures, speed and geometry checks. The reviewer never approves its own work |

`TECHNIQUES.md` lists every rendering technique, its owner and its purpose. Keep the state column honest.

### Material names

`family` or `family#rrggbb`, for example `brick#8a5a44`. Families: `brick concrete precast metal glass curtainwall roof stone wood stucco tile paint asphalt paving rubber plastic fabric ground grass bark leaf snow ice water`. Models use the same names. UVs are in metres. Vertex colour, when present, carries wear: red = openness to the sky (0 in corners), green = exposed edges, blue = dirt and streaks, alpha = a random number per panel or window.

### Limits for one frame

| | Laptop | Phone |
|---|---|---|
| Draws, shadows included | 500 | 150 |
| Triangles, shadows included | 3 million | 0.8 million |
| First load | 25 MB | 10 MB |
| Speed on an M2 MacBook Air | 60 fps, never under 30 | 30 fps |

## Checking your work

- `npm run check` runs types, tests and build. `npm run test:data` checks the data.
- `node qa/shot.mjs out.jpg "view=mall&weather=snowy"` takes a picture. Look at it before saying something works.
- `node qa/bench.mjs` measures speed on the test page.

## Coordinates

One metre-based space, defined in `data/geo.py`. The data scripts convert everything, so the website only ever sees world metres.

- Source projection: NAD83 / Alberta 3TM, reference meridian 114 W (EPSG:3776), the grid the City of Calgary uses.
- World: +X east, +Y up, +Z south. Blender: +X east, +Y north, +Z up. The glTF exporter converts between them.

## Sources

- Never model from, trace or screenshot Google Maps, Google Earth, Street View, Bing or Apple imagery.
- University photos, map data and floor plans are reference only. Keep them in `data/private/` (ignored by git), never in a commit.
- Every shipped asset needs a row in `ASSETS.md`. Allowed: CC0, MIT, Apache-2.0, credited CC BY, and the open data licences listed there.
- OpenStreetMap-derived files stay in `data/osm/` under the ODbL.

## Buildings

`blender/buildings/<id>/spec.json` and `build.py` are the source. The models in `web/public/models/` are outputs, never edited by hand and not in git. Each spec lists assumptions and walls no reference shows.

## Machine limits

The main development machine has 8 GB of memory and little free disk. Run one Blender process at a time and avoid bulk downloads. Final bakes run on rented GPUs, only after the owner approves the spend.

## Commits

Imperative mood, first line under 72 characters, no tool or AI attribution.
