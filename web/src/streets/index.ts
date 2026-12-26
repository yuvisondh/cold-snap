import cityUrl from "../../../data/city/streets.json?url";
import frame from "../../../data/city/terrain.json";
import type { Module, World } from "../world/world";
import { createGround } from "./ground";
import { Heights, type CityStreets, type MappedStreets, type Tracks } from "./heights";

export async function create(world: World): Promise<Module> {
  const optional = import.meta.glob("../../../data/osm/{streets,rail}.json", { query: "?url", import: "default", eager: true }) as Record<string, string>;
  const [city, mapped, tracks] = await Promise.all([
    fetch(cityUrl).then((r) => r.json() as Promise<CityStreets>),
    fetch(optional["../../../data/osm/streets.json"]!).then((r) => r.json() as Promise<MappedStreets>),
    fetch(optional["../../../data/osm/rail.json"]!).then((r) => r.json() as Promise<Tracks>),
  ]);
  const heights = new Heights(world.terrain, frame, city, mapped, tracks, [], world.tier === "phone" ? 2 : 4);
  world.heightAt = heights.heightAt;
  const ground = createGround(world, heights, frame);
  Object.assign(window, { streets: { heights, ground } });
  return { objects: ground.objects, update: ground.update };
}
