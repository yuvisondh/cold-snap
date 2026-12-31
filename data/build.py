"""Rebuild every campus data file from its public source."""
import os
import subprocess

import build_interiors
import fetch_buildings
import fetch_distance
import fetch_dressing
import fetch_paths
import fetch_streets
import fetch_surfaces
import fetch_terrain
import fetch_transit
import fetch_trees
import lay_ground
import lay_plaza

# Doors are cut where paths enter a building, then paths are led through the middle of their doors: paths run before and after.
# Paving needs the lawns and ponds of fetch_dressing, and its furniture needs the finished paths and streets, so it runs twice.
# The building models read the doors too: run `npm run models` afterwards, then `node data/cut_models.mjs` and
# data/low_walls.py for the walls that they draw.
steps = (
    fetch_buildings, fetch_terrain, lay_plaza, fetch_surfaces, fetch_transit, fetch_paths, build_interiors, fetch_paths,
    fetch_dressing, lay_ground, fetch_trees, fetch_streets, fetch_dressing, fetch_distance,
)
for step in steps:
    step.main()

# Only the page knows the ground that it draws, so its own code marks steep parts and unchecked curbs on the finished paths.
subprocess.run(["npx", "vitest", "run", "web/src/nav/wheels.test.ts"], env=os.environ | {"SAVE": "1"}, check=True)
