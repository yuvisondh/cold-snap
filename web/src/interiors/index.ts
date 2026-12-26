import { Group, Mesh, type Material } from "three/webgpu";
import { attribute, texture, uv } from "three/tsl";
import planUrl from "../../../data/osm/indoor.json?url";
import type { SurfaceMaterial, V3 } from "../materials/surface";
import type { Module, World } from "../world/world";
import { join, type Baked, type Light, type Part } from "./build";
import { Leaves } from "./doors";
import { Floors, type Plan } from "./plan";
import { Sheet } from "./sheet";
import { CELL, cellOf, Shell } from "./shell";
import { solidsOf } from "./solids";

/** What other modules may ask about rooms. */
export interface Indoor {
  /** Height of the indoor floor at most 0.4 m above or 1 m below y, or null where there is none. */
  floorAt(x: number, z: number, y: number): number | null;
  /** Light at a person's place: red, green and blue of lamps and walls, and the share of the sky that gets in. */
  lightAt(x: number, y: number, z: number): Light;
}

/** Metres that rooms and the things in them are drawn, by tier; and from outside, near a door. */
const REACH = { laptop: { shell: 72, details: 44 }, phone: { shell: 40, details: 18 } };
const DOORSTEP = 16;

/**
 * The connected corridors, bridges and halls. Illustrative: lines come from OpenStreetMap; widths, heights, rooms and
 * looks are our own. Everything near the person is one mesh per material, put together again in every new cell.
 */
export async function create(world: World): Promise<Module> {
  const plan: Plan = await fetch(planUrl).then((r) => r.json());
  const floors = new Floors(plan.pieces);
  const simple = world.tier === "phone";
  const names = new Map(world.places.map((p) => [p.id, p.name]));
  const signed = [...new Set(plan.signs.flatMap((s) => s.lines.map(([, place]) => names.get(place)!)))];
  const sheet = new Sheet(simple ? 0.5 : 1, signed);
  let slush = 0;
  const shell = new Shell(plan, floors, { ground: (x, z) => world.terrain.heightAt(x, z), sheet, names, simple, slush: () => slush });
  world.solids.push(...solidsOf(plan, shell.blocks()));
  world.indoor = { floorAt: floors.floorAt, lightAt: (x, y, z) => shell.light.at(x, y + 1.2, z, 0, 1, 0) };

  const picture = texture(sheet.texture, uv()).rgb.mul(attribute<"vec4">("tint", "vec4").rgb) as unknown as V3;
  const material = (family: string): Material => {
    if (family === "print") return (world.material("paint") as SurfaceMaterial).with({ tint: picture });
    // Pictures with a lamp behind them. The lamp material glows at five times its colour.
    if (family === "show") return (world.material("light") as SurfaceMaterial).with({ tint: picture.mul(0.32) as unknown as V3 });
    return world.material(`${family}#vertex`);
  };

  const group = new Group();
  const leaves = new Leaves(plan.doors, world.material("metal#83888c"));
  const meshes = new Map<string, Mesh>();
  const made = { shell: new Map<string, Baked>(), details: new Map<string, Baked>() };
  let shown = "";

  const show = (parts: Baked[]) => {
    const byFamily = new Map<string, Part[]>();
    for (const baked of parts) {
      for (const [family, part] of baked) {
        const list = byFamily.get(family);
        if (list) list.push(part);
        else byFamily.set(family, [part]);
      }
    }
    for (const mesh of meshes.values()) mesh.visible = false;
    for (const [family, list] of byFamily) {
      let mesh = meshes.get(family);
      if (!mesh) {
        mesh = new Mesh(undefined, material(family));
        mesh.receiveShadow = true;
        mesh.frustumCulled = false;
        meshes.set(family, mesh);
        group.add(mesh);
      }
      mesh.geometry.dispose();
      mesh.geometry = join(list);
      mesh.visible = true;
    }
  };

  /** Cells within reach, nearest first. */
  const around = (x: number, z: number, reach: number): string[] => {
    const [column, row] = [Math.floor(x / CELL), Math.floor(z / CELL)];
    const cells = Math.ceil(reach / CELL);
    const found: [number, string][] = [];
    for (let c = -cells; c <= cells; c++) {
      for (let r = -cells; r <= cells; r++) {
        const distance = Math.hypot(c, r) * CELL;
        const name = cellOf((column + c + 0.5) * CELL, (row + r + 0.5) * CELL);
        if (distance <= reach && shell.has(name)) found.push([distance, name]);
      }
    }
    return found.sort((a, b) => a[0] - b[0]).map(([, name]) => name);
  };

  return {
    objects: [group, ...leaves.objects],
    update(dt) {
      const { x, y, z } = world.camera.position;
      const { player, weather } = world;
      const inside = player.indoors || floors.floorAt(x, z, y - 1.6) !== null;
      const door = leaves.update(dt, player, world.camera.position, inside ? 45 : DOORSTEP);
      group.visible = inside || door;
      if (!group.visible) return;

      // Snow on the ground means salt and slush on the floors. Rooms are made again when that changes.
      const now = weather.snowDepth > 0.02 ? 0.85 : weather.wetness > 0.3 ? 0.4 : 0.12;
      if (now !== slush) {
        slush = now;
        made.shell.clear();
        shown = "";
      }

      const reach = REACH[world.tier];
      const wanted = [
        ...around(x, z, inside ? reach.shell : DOORSTEP + CELL).map((name) => ["shell", name] as const),
        ...around(x, z, inside ? reach.details : DOORSTEP).map((name) => ["details", name] as const),
      ];
      // One new cell a frame keeps walking smooth. After a jump everything has to be there at once.
      let budget = shown ? 1 : Infinity;
      let ready = true;
      for (const [kind, name] of wanted) {
        if (made[kind].has(name)) continue;
        if (budget-- <= 0) {
          ready = false;
          break;
        }
        made[kind].set(name, shell[kind](name));
      }
      const key = wanted.map(([kind, name]) => kind + name).join();
      if (!ready || key === shown) return;
      shown = key;
      show(wanted.map(([kind, name]) => made[kind].get(name)!));
    },
  };
}
