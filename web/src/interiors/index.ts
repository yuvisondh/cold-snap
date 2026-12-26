import { Group, Mesh, type Material } from "three/webgpu";
import { attribute, texture, uv } from "three/tsl";
import planUrl from "../../../data/osm/indoor.json?url";
import type { SurfaceMaterial, V3 } from "../materials/surface";
import type { Module, World } from "../world/world";
import { join, type Baked, type Light, type Part } from "./build";
import { Leaves } from "./doors";
import { Lifts } from "./lifts";
import { outside } from "./outside";
import { Floors, sight, type Plan } from "./plan";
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

/** Metres that rooms and the things in them are drawn, by tier. Doors are drawn as far away as building models have holes. */
const REACH = { laptop: { shell: 72, details: 44, doors: 75 }, phone: { shell: 40, details: 18, doors: 22 } };
/** From outside, rooms show only this close to a door. */
const DOORSTEP = 16;
/** Metres from a door at which the pictures for posters and signs are painted, so that nobody waits for them at the door. */
const PREPARE = 60;

/**
 * The connected corridors, bridges and halls. Illustrative: lines come from OpenStreetMap; widths, heights, rooms and
 * looks are our own. Everything loads after the first frame; until then `world.indoor` knows no floors.
 */
export async function create(world: World): Promise<Module> {
  const group = new Group();
  world.indoor = { floorAt: () => null, lightAt: () => [0, 0, 0, 1] };
  let update: ((dt: number) => void) | null = null;
  let asked = false;
  return {
    objects: [group],
    update(dt) {
      update?.(dt);
      if (asked) return;
      asked = true;
      void open(world, group).then((ready) => { update = ready; });
    },
  };
}

/** Gives the page a moment between two pieces of work. */
const breathe = () => new Promise((go) => setTimeout(go));

async function open(world: World, group: Group): Promise<(dt: number) => void> {
  const plan: Plan = await fetch(planUrl).then((r) => r.json());
  const floors = new Floors(plan.pieces);
  const simple = world.tier === "phone";
  const names = new Map(world.places.map((p) => [p.id, p.name]));
  await breathe();
  let slush = 0;
  const shell = new Shell(plan, floors, { ground: (x, z) => world.terrain.heightAt(x, z), names, simple, slush: () => slush });
  await breathe();
  world.solids.push(...solidsOf(plan, shell.blocks()));
  world.indoor = { floorAt: floors.floorAt, lightAt: (x, y, z) => shell.light.at(x, y + 1.2, z, 0, 1, 0) };

  for (const [name, geometry] of outside(plan, shell.panes(), (x, z) => world.terrain.heightAt(x, z))) {
    const mesh = new Mesh(geometry, world.material(name));
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
    world.solids.push(mesh);
  }

  let picture: V3;
  const paint = () => {
    const signed = new Set(plan.signs.flatMap((s) => s.lines.map(([, place]) => names.get(place)!)));
    shell.sheet = new Sheet(simple ? 0.5 : 1, [...signed]);
    picture = texture(shell.sheet.texture, uv()).rgb.mul(attribute<"vec4">("tint", "vec4").rgb) as unknown as V3;
  };
  const material = (family: string): Material => {
    if (family === "print") return (world.material("paint") as SurfaceMaterial).with({ tint: picture });
    // Pictures with a lamp behind them. The lamp material glows at five times its colour.
    if (family === "show") return (world.material("light") as SurfaceMaterial).with({ tint: picture.mul(0.32) as unknown as V3 });
    return world.material(`${family}#vertex`);
  };

  const rooms = new Group();
  // The dim box behind far doors glows a little, like a lit hall seen from the street.
  const leaves = new Leaves(plan.doors, world.material("metal"), world.material("light#2b241b"));
  void fitDoors(leaves, plan);
  group.add(rooms, ...leaves.objects);
  const lifts = new Lifts(plan, floors, shell.lifts);
  const meshes = new Map<string, Mesh>();
  const made = { shell: new Map<string, Baked>(), details: new Map<string, Baked>() };
  let shown = "";

  /** Everything near the person is one mesh per material, put together again in every new cell. */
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
        rooms.add(mesh);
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

  return (dt) => {
    const { x, z } = world.camera.position;
    const { player, weather } = world;
    const reach = REACH[world.tier];
    const where = sight(floors, plan.doors, world.camera.position, player.indoors, DOORSTEP);
    const inside = where === "room";
    leaves.update(dt, player, world.camera.position, reach.doors, inside ? 45 : DOORSTEP);
    const ride = lifts.update(dt, player, world.route?.steps.flatMap((step) => step.points), world.race !== null);
    if (ride) world.teleport = ride;
    rooms.visible = where !== "street";
    if (!shell.sheet && (rooms.visible || plan.doors.some((d) => Math.hypot(d.x - x, d.z - z) < PREPARE))) paint();
    if (!rooms.visible) return;

    // Snow on the ground means salt and slush on the floors. Rooms are made again when that changes.
    const now = weather.snowDepth > 0.02 ? 0.85 : weather.wetness > 0.3 ? 0.4 : 0.12;
    if (now !== slush) {
      slush = now;
      made.shell.clear();
      shown = "";
    }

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
  };
}

/** Many entrances stand back from the City's wall. Each finished building model lists by how much, and the metal of its frames. */
async function fitDoors(leaves: Leaves, { doors }: Plan): Promise<void> {
  const read = async (name: string) => {
    const reply = await fetch(`${import.meta.env.BASE_URL}models/${name}.json`).catch(() => null);
    return reply?.ok && reply.headers.get("content-type")?.includes("json") ? reply.json() : null;
  };
  const models: { id: string; low: number[]; high: number[] }[] = (await read("index")) ?? [];
  const near = models.filter(({ low, high }) => doors.some((d) => d.x > low[0]! - 2 && d.x < high[0]! + 2 && d.z > low[2]! - 2 && d.z < high[2]! + 2));
  for (const { id } of near) {
    const model: { doors?: [x: number, z: number, metres: number, metal?: string][] } | null = await read(id);
    for (const [x, z, metres, metal] of model?.doors ?? []) leaves.fit(x, z, metres, metal);
  }
}
