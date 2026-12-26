"""Rebuild every campus data file from its public source."""
import fetch_buildings
import fetch_distance
import fetch_paths
import fetch_streets
import fetch_surfaces
import fetch_terrain
import fetch_transit
import fetch_trees

for step in (fetch_buildings, fetch_terrain, fetch_surfaces, fetch_transit, fetch_paths, fetch_trees, fetch_streets, fetch_distance):
    step.main()
