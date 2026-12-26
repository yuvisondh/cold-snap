import osmUrl from "../../../data/osm/trees.json?url";
import treesUrl from "../../../data/city/trees.json?url";
import type { Module, World } from "../world/world";
import { Impostors } from "./impostors";
import { plant, withMapped, type OsmFile, type TreeFile } from "./place";
import { Library, PlantField } from "./plants";
import { growAll, growSprays } from "./species";

const load = <T>(url: string) => fetch(url).then((r) => r.json() as Promise<T>);

/** Trees, shrubs, grass, rocks and leaves. */
export async function create(world: World): Promise<Module> {
  const [city, osm] = await Promise.all([load<TreeFile>(treesUrl), load<OsmFile>(osmUrl)]);
  const library = new Library(growAll(), growSprays());
  const rows = withMapped(city, osm, (x, z) => world.ground.kindAt(x, z) === "grass");
  // Plain terrain: streets' `heightAt` builds a detailed map tile per call, 11 s for every plant, and differs by 1 cm on lawns.
  const plants = plant(rows, (x, z) => world.terrain.heightAt(x, z), (kind, height, luck) => {
    const known = library.names.indexOf(city.kinds[kind]!);
    if (known < 0) return null;
    const shape = library.shapeFor(known, height, luck);
    const { height: tall, spread } = library.shapes[shape]!;
    return { shape, height: tall, spread, evergreen: library.kinds[library.names[known]!]!.evergreen };
  });
  for (const p of plants) if (p.trunk > 0) world.posts.push([p.x, p.z, p.trunk]);
  const field = new PlantField(world, library, plants);
  const far = new Impostors(world, library, plants);
  return {
    objects: [...field.objects, ...far.objects],
    update() {
      field.update();
      far.update(world.camera.position);
    },
  };
}
