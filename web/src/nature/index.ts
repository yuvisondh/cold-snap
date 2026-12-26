import type { Mesh } from "three/webgpu";
import groundUrl from "../../../data/osm/ground.json?url";
import plantingUrl from "../../../data/osm/planting.json?url";
import osmUrl from "../../../data/osm/trees.json?url";
import treesUrl from "../../../data/city/trees.json?url";
import { shared } from "../world/shared";
import type { Module, World } from "../world/world";
import { Planted, type GroundFile } from "./areas";
import { Grass } from "./grass";
import { Impostors } from "./impostors";
import { Litter } from "./litter";
import { sprigSheet } from "./pictures";
import { hedges, plant, withMapped, without, type OsmFile, type PlantingFile, type TreeFile } from "./place";
import { cost, Library, photographTwigs, PlantField } from "./plants";
import { Rocks } from "./rocks";
import { straw } from "./season";
import { growAll, growSprays } from "./species";
import { Tussocks } from "./tussocks";

const load = <T>(url: string) => fetch(url).then((r) => r.json() as Promise<T>);

/** Trees, shrubs, grass, rocks and leaves. */
export async function create(world: World): Promise<Module> {
  const [all, osm, planting, outlines] = await Promise.all([
    load<TreeFile>(treesUrl), load<OsmFile>(osmUrl), load<PlantingFile>(plantingUrl), load<GroundFile>(groundUrl),
  ]);
  const city = without(all, planting.gone);
  const planted = new Planted(outlines, planting.rounds);
  const library = new Library(growAll(), growSprays());
  const rows = [...withMapped(city, osm, (x, z) => world.ground.kindAt(x, z) === "grass"), ...planting.rows, ...hedges(planting.hedges, city.kinds.length)];
  // Plain terrain: streets' `heightAt` builds a detailed map tile per call, 11 s for every plant, and differs by 1 cm on lawns.
  const plants = plant(rows, (x, z) => world.terrain.heightAt(x, z), (kind, height, luck) => {
    const known = library.names.indexOf(city.kinds[kind] ?? "clipped");
    if (known < 0) return null;
    const shape = library.shapeFor(known, height, luck);
    const { height: tall, spread } = library.shapes[shape]!;
    return { shape, height: tall, spread, evergreen: library.kinds[library.names[known]!]!.evergreen };
  });
  for (const p of plants) if (p.trunk > 0) world.posts.push([p.x, p.z, p.trunk]);
  const twigs = photographTwigs(world, library);
  const field = new PlantField(world, library, plants, twigs.target.texture);
  const far = new Impostors(world, library, plants, twigs.target.texture);
  const rocks = new Rocks(world, city);
  const grass = new Grass(world, [...plants, ...rocks.stones], planted);
  const tussocks = new Tussocks(world, planted);
  const litter = new Litter(world, library, plants, planted);
  const seen = new Float64Array(34).fill(Infinity);
  /** Whether view, season or snow changed since the last frame. A still view keeps its lists and uploads nothing. */
  const changed = () => {
    const { camera } = world;
    camera.updateMatrixWorld();
    const now = [...camera.matrixWorld.elements, ...camera.projectionMatrix.elements, shared.leaves.value, shared.snowDepth.value];
    if (now.every((v, i) => Math.abs(v - seen[i]!) < 1e-5)) return false;
    seen.set(now);
    return true;
  };
  let pictured = false;
  const others = [...far.objects, ...grass.objects, tussocks.mesh, litter.mesh, ...rocks.objects] as Mesh[];
  return {
    objects: [...field.objects, ...others],
    update() {
      shared.straw.value = straw(world.time);
      if (!pictured) {
        const sprigs = sprigSheet(world);
        if (!sprigs) return;
        // The far plants are made of whole twigs, so those come first.
        for (const pictures of [twigs, far.pictures]) pictures.take(sprigs);
        pictured = true;
      }
      const moved = changed();
      // The field first: it tells the others where the viewer is.
      if (moved || field.settling) field.update(others.reduce((sum, o) => sum + cost(o), 0));
      far.update(world.camera.position);
      if (moved) grass.update();
      tussocks.update();
      litter.update();
      rocks.update();
    },
  };
}
