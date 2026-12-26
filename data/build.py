"""Rebuild every campus data file from its public source."""
import fetch_buildings
import fetch_paths
import fetch_streets
import fetch_surfaces
import fetch_terrain
import fetch_transit

for step in (fetch_buildings, fetch_terrain, fetch_surfaces, fetch_transit, fetch_paths, fetch_streets):
    step.main()
