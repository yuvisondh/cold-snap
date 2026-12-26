# Working rules

## Four principles

1. **Think before coding.** State assumptions. If something is ambiguous, name it and ask. Say so when a simpler approach exists.
2. **Simplicity first.** Write the minimum that solves the problem. No speculative features, options or abstractions. A new shared kit part needs two buildings that use it.
3. **Surgical changes.** Touch only what the task needs. Match the existing style. Mention unrelated problems instead of fixing them.
4. **Goal-driven execution.** Write the check before the work, then loop until it passes. Report failures with their output.

## Ownership

Shared systems have one owner at a time, because lighting, sky, colour and materials affect each other: `blender/kit`, `blender/materials`, `web/src/lighting`, `web/src/world`.
Everything else can run in parallel, one folder per agent. Do not edit outside your folder; ask the owner.
The reviewer works only in `qa/` and never approves its own work.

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

`blender/buildings/<id>/spec.json` and `build.py` are the source. `.blend` and `.glb` files are outputs; never edit them by hand. Each spec lists assumptions and walls no reference shows.

## Machine limits

The main development machine has 8 GB of memory and little free disk. Run one Blender process at a time and avoid bulk downloads. Final bakes run on rented GPUs, only after the owner approves the spend.

## Commits

Imperative mood, first line under 72 characters, no tool or AI attribution.
