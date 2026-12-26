import { Group, Mesh } from "three/webgpu";
import planUrl from "../../../data/osm/indoor.json?url";
import type { Module, World } from "../world/world";
import { join, type Baked, type Light } from "./build";
import { Floors, type Plan } from "./plan";
import { CELL, cellOf, Shell } from "./shell";
import { solidsOf } from "./solids";

/** What other modules may ask about rooms. */
export interface Indoor {
  /** Height of the indoor floor at most 0.4 m above or 1 m below y, or null where there is none. */
  floorAt(x: number, z: number, y: number): number | null;
  /** Light at a person's place: red, green and blue of lamps and walls, and the share of the sky that gets in. */
  lightAt(x: number, y: number, z: number): Light;
}

/** How far rooms are drawn, from inside and from outside. */
const REACH = { laptop: 72, phone: 36 };
const DOORSTEP = 14;

/**
 * The connected corridors, bridges and halls. Illustrative: lines come from OpenStreetMap, heights and looks are made up.
 * Everything near the person is one mesh per material, put together again when they have walked into another cell.
 */
export async function create(world: World): Promise<Module> {
  const plan: Plan = await fetch(planUrl).then((r) => r.json());
  const floors = new Floors(plan.pieces);
  const light = (_x: number, _y: number, _z: number, _nx: number, ny: number): Light => {
    const strength = ny > 0.5 ? 1.7 : ny < -0.5 ? 0.9 : 1.3;
    return [strength, strength * 0.95, strength * 0.86, 0.02];
  };
  const shell = new Shell(plan, floors, light);
  world.solids.push(...solidsOf(plan));
  world.indoor = { floorAt: floors.floorAt, lightAt: (x, y, z) => light(x, y, z, 0, 0) };

  const group = new Group();
  const meshes = new Map<string, Mesh>();
  const made = new Map<string, Baked>();
  let shown = "";

  const show = (names: string[]) => {
    const byMaterial = new Map<string, Parameters<typeof join>[0]>();
    for (const name of names) {
      for (const [material, part] of made.get(name)!) {
        const list = byMaterial.get(material);
        if (list) list.push(part);
        else byMaterial.set(material, [part]);
      }
    }
    for (const mesh of meshes.values()) mesh.visible = false;
    for (const [material, parts] of byMaterial) {
      let mesh = meshes.get(material);
      if (!mesh) {
        mesh = new Mesh(undefined, world.material(material));
        mesh.receiveShadow = true;
        mesh.frustumCulled = false;
        meshes.set(material, mesh);
        group.add(mesh);
      }
      mesh.geometry.dispose();
      mesh.geometry = join(parts);
      mesh.visible = true;
    }
  };

  return {
    objects: [group],
    update() {
      const { x, y, z } = world.camera.position;
      const inside = world.player.indoors || floors.floorAt(x, z, y - 1.6) !== null;
      const reach = inside ? REACH[world.tier] : DOORSTEP;
      group.visible = inside || plan.doors.some((d) => Math.hypot(d.x - x, d.z - z) < DOORSTEP);
      if (!group.visible) return;

      const near: string[] = [];
      let waiting = false;
      let budget = shown ? 1 : Infinity;
      const cells = Math.ceil(reach / CELL);
      const [column, row] = [Math.floor(x / CELL), Math.floor(z / CELL)];
      const around: [number, string][] = [];
      for (let c = -cells; c <= cells; c++) {
        for (let r = -cells; r <= cells; r++) {
          const name = cellOf((column + c + 0.5) * CELL, (row + r + 0.5) * CELL);
          const distance = Math.hypot(c, r) * CELL;
          if (distance <= reach && shell.has(name)) around.push([distance, name]);
        }
      }
      for (const [distance, name] of around.sort((a, b) => a[0] - b[0])) {
        if (!made.has(name)) {
          // One new cell a frame keeps walking smooth; the closest ones cannot wait.
          if (budget-- <= 0 && distance > CELL * 1.5) {
            waiting = true;
            continue;
          }
          made.set(name, shell.make(name));
        }
        near.push(name);
      }
      const now = near.join(" ");
      if (now !== shown && !(waiting && shown)) {
        shown = now;
        show(near);
      }
    },
  };
}
