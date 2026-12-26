"""Rebuild every campus data file from its public source."""
import fetch_buildings
import fetch_paths
import fetch_surfaces
import fetch_terrain

for step in (fetch_buildings, fetch_terrain, fetch_surfaces, fetch_paths):
    step.main()
