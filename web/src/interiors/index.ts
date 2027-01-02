import { Group, Mesh, MeshBasicNodeMaterial, type Material, type Vector3 } from "three/webgpu";
import { attribute, texture, uv } from "three/tsl";
import planUrl from "../../../data/osm/indoor.json?url";
import type { SurfaceMaterial, V3 } from "../materials/surface";
import { loadNav } from "../nav";
import type { Module, World } from "../world/world";
import { Barriers, type Barrier } from "./barriers";
import { SHADE, type Light } from "./build";
import { Leaves, type Box, type Leaf } from "./doors";
import { Lifts } from "./lifts";
import { BRIGHT, SKY } from "./lightsheet";
import { Lines } from "./lines";
import { LAMPS } from "./looks";
import { doorsteps, outside } from "./outside";
import { Floors, sight, type Door, type Plan } from "./plan";
import { Rooms, type Wish } from "./rooms";
import { Sheet } from "./sheet";
import { CELL, Shell } from "./shell";
import { solidsOf } from "./solids";
import { REACH, View } from "./view";

/** What other modules may ask about rooms. */
export interface Indoor {
  /** Height of the indoor floor at most 0.4 m above or 1 m below y, or null where there is none. */
  floorAt(x: number, z: number, y: number): number | null;
  /** Light at a person's place: red, green and blue of lamps and walls, and the share of the sky that gets in. */
  lightAt(x: number, y: number, z: number): Light;
  /** The first solid wall, or with `things` also the first piece of furniture, across the straight way between two places, for feet at height y, or null. */
  between(x1: number, z1: number, x2: number, z2: number, y: number, things?: boolean): Barrier | null;
  /** The solid walls within `reach` metres of a place, for feet at height y. */
  near(x: number, z: number, y: number, reach: number): Barrier[];
  /** The public doors that are drawn now, and how far each is open, 0 to 1. Always the same list. */
  readonly swings: Leaves["shown"];
  /** The leaves of public doors beside the visitor, where they stand now. Always the same list; empty until the doors are there. */
  readonly leaves: readonly Leaf[];
  /** All public doors. */
  readonly doors: readonly Door[];
}

/** From outside, rooms show only this close to a door. */
const DOORSTEP = 16;
/** Metres from a door at which the rooms behind it are made, so that nobody waits for them at the door. */
const PREPARE = 60;
/** Metres in one frame that nobody walks. */
const JUMP = 8;
/** Metres around a person within which no rooms may be missing. */
const CLOSE = 1.5 * CELL;

/**
 * The connected corridors, bridges and halls. Illustrative: lines come from OpenStreetMap; widths, heights, rooms and
 * looks are our own. Everything loads after the first frame; until then `world.indoor` knows no floors.
 */
export async function create(world: World): Promise<Module> {
  const group = new Group();
  world.indoor = { floorAt: () => null, lightAt: () => [0, 0, 0, 1], between: () => null, near: () => [], swings: [], leaves: [], doors: [] };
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
  // The map only keeps furniture off its lines: without it there are rooms all the same.
  const [plan, nav] = await Promise.all([fetch(planUrl).then((r) => r.json() as Promise<Plan>), loadNav().catch(() => null)]);
  const floors = new Floors(plan.pieces);
  const simple = world.tier === "phone";
  const names = new Map(world.places.map((p) => [p.id, p.name]));
  await breathe();
  let slush = 0;
  const shell = new Shell(plan, floors, { ground: (x, z) => world.terrain.heightAt(x, z), names, simple, slush: () => slush, lines: nav ? new Lines(nav) : undefined });
  await breathe();
  const things = [...shell.blocks()];
  world.solids.push(...solidsOf(plan, things));
  const { between, near } = new Barriers(plan, things);
  const leaves = new Leaves(plan.doors, world.material("metal"), world.material("glass"));
  void fitDoors(leaves, plan);
  world.indoor = { floorAt: floors.floorAt, lightAt: (x, y, z) => shell.light.at(x, y + 1.2, z, 0, 1, 0), between, near, swings: leaves.shown, leaves: leaves.solid, doors: plan.doors };

  const skins: { mesh: Mesh; middle: Vector3; seen: number }[] = [];
  for (const { material, geometry, seen } of outside(plan, shell.panes(), (x, z) => world.terrain.heightAt(x, z))) {
    const mesh = new Mesh(geometry, world.material(material));
    mesh.castShadow = mesh.receiveShadow = true;
    geometry.computeBoundingSphere();
    skins.push({ mesh, middle: geometry.boundingSphere!.center, seen });
    group.add(mesh);
    world.solids.push(mesh);
  }
  const { material: stone, geometry: before } = doorsteps(plan.doors, shell.doorsteps());
  const steps = new Mesh(before, world.material(stone));
  steps.receiveShadow = true;
  group.add(steps);
  void world.prepare(steps);

  let picture: V3;
  const paint = () => {
    const signed = new Set(plan.signs.flatMap((s) => [...s.lines, ...s.back].map(([, place]) => names.get(place)!)));
    shell.sheet = new Sheet(simple ? 0.5 : 1, [...signed]);
    picture = texture(shell.sheet.texture, uv()).rgb.mul(attribute<"vec4">("tint", "vec4").rgb) as unknown as V3;
  };
  const material = (family: string): Material => {
    // The paint of road lines is drawn towards the viewer, the more the flatter one looks at it. Down a corridor that would be too much.
    if (family === "print") return Object.assign((world.material("paint") as SurfaceMaterial).with({ tint: picture }), { polygonOffsetFactor: 0 });
    if (family === "paint") return world.material("wallpaint#vertex");
    // Pictures with a lamp behind them. The lamp material glows at five times its colour.
    if (family === "show") return (world.material("light") as SurfaceMaterial).with({ tint: picture.mul(0.32) as unknown as V3 });
    return family === SHADE ? new MeshBasicNodeMaterial() : world.material(`${family}#vertex`);
  };

  const lamps = LAMPS.map((colour) => [16, 8, 0].map((shift) => (((colour >> shift) & 255) / 255) ** 2.2 * BRIGHT) as unknown as V3);
  const inner = new Group();
  group.add(inner, ...leaves.objects);
  const lifts = new Lifts(plan, floors, shell.lifts);
  const meshes = new Map<string, Mesh>();
  const ready = new Set<string>();
  /** Everything near the person is one mesh per material. */
  const rooms = new Rooms((kind, name) => shell.make(kind, name), (family, geometry, visible) => {
    let mesh = meshes.get(family);
    const fresh = !mesh;
    if (!mesh) {
      mesh = new Mesh(undefined, material(family));
      // Shadow cameras see layer 1 and the main camera does not.
      if (family === SHADE) mesh.layers.set(1);
      mesh.castShadow = family === SHADE;
      mesh.receiveShadow = family !== SHADE;
      mesh.frustumCulled = false;
      meshes.set(family, mesh);
      inner.add(mesh);
    }
    mesh.visible = visible;
    mesh.geometry.dispose();
    mesh.geometry = geometry;
    if (family !== SHADE) geometry.userData.rooms = { picture: shell.lights.texture, lamps, sky: SKY };
    if (fresh) void world.prepare(mesh).then(() => ready.add(family));
  }, (family) => ready.has(family), (names) => shell.keep(names));
  const list = (near: string[], seen: string[], things: string[]): Wish[] => [
    ...near.map((name) => ["shell", name] as const),
    ...seen.filter((name) => !near.includes(name)).map((name) => ["far", name] as const),
    ...things.map((name) => ["details", name] as const),
  ];

  const view = new View(plan, floors, (name) => shell.has(name));
  /** What someone in the nearest doorway will see. */
  const beyond = new View(plan, floors, (name) => shell.has(name));
  const last = { x: Infinity, z: 0 };

  return (dt) => {
    const { x, z } = world.camera.position;
    const { player, weather } = world;
    const reach = REACH[world.tier];
    const where = sight(floors, plan.doors, world.camera.position, player.indoors, DOORSTEP);
    const inside = where === "room";
    leaves.update(dt, player, world.people, world.camera.position, reach.doors, inside ? 45 : DOORSTEP);
    const ride = lifts.update(dt, player, world.route?.steps.flatMap((step) => step.points));
    if (ride) world.teleport = ride;
    inner.visible = steps.visible = where !== "street";
    for (const { mesh, middle, seen } of skins) mesh.visible = middle.distanceTo(world.camera.position) < seen;
    const jump = Math.hypot(x - last.x, z - last.z) > JUMP;
    [last.x, last.z] = [x, z];
    const away = (d: Door) => Math.hypot(d.x - x, d.z - z);
    const door = inside ? null : plan.doors.reduce((a, b) => (away(b) < away(a) ? b : a));
    if (door && !inner.visible && away(door) > PREPARE) return rooms.update([], [], false);
    if (!shell.sheet) paint();

    // Snow on the ground means salt and slush on the floors. Rooms are made again when that changes.
    const now = weather.snowDepth > 0.02 ? 0.85 : weather.wetness > 0.3 ? 0.4 : 0.12;
    if (now !== slush) {
      slush = now;
      rooms.renew();
    }

    if (door) {
      const eye = { x: door.x - door.ax, y: door.y + 1.65, z: door.z - door.az };
      rooms.update(
        list(view.around(door.x, door.z, DOORSTEP + CELL), view.through(plan.doors.filter((d) => d === door || away(d) < DOORSTEP), { x, z }), view.around(door.x, door.z, DOORSTEP)),
        list(view.around(eye.x, eye.z, reach.shell), beyond.inside(eye, false), view.around(eye.x, eye.z, reach.details)),
        jump && inner.visible,
      );
    } else {
      // First come the rooms someone stands in and those straight ahead, then all close by, all in sight, and what lies behind walls.
      const [turn, pace] = [(player.heading * Math.PI) / 180, player.speed > 0.1 ? CELL : 0];
      const own = view.around(player.x, player.z, 0);
      const ahead = view.around(player.x + Math.sin(turn) * pace, player.z - Math.cos(turn) * pace, 0);
      const way = [...new Set([...own, ...ahead])];
      const close = [...new Set([...way, ...view.around(player.x, player.z, CLOSE)])];
      const near = view.around(x, z, reach.shell);
      const seen = view.inside(world.camera.position, jump);
      const first = new Set([...close, ...near.filter((name) => seen.includes(name))]);
      const sight = list([...first], seen, []);
      rooms.update(
        [...sight, ...list(near.filter((name) => !first.has(name)), [], view.around(x, z, reach.details))],
        list(view.around(x, z, reach.shell + CELL), [], view.around(x, z, reach.details + CELL)),
        jump,
        [own.length, way.length, close.length, sight.length],
      );
    }
  };
}

/** Many entrances stand back from the City's wall. Each finished building model lists by how much, and the metal of its frames. */
async function fitDoors(leaves: Leaves, { doors }: Plan): Promise<void> {
  const read = async (name: string) => {
    const reply = await fetch(`${import.meta.env.BASE_URL}models/${name}.json`).catch(() => null);
    return reply?.ok && reply.headers.get("content-type")?.includes("json") ? reply.json() : null;
  };
  const models: ({ id: string } & Box)[] = (await read("index")) ?? [];
  const near = models.filter(({ low, high }) => doors.some((d) => d.x > low[0]! - 2 && d.x < high[0]! + 2 && d.z > low[2]! - 2 && d.z < high[2]! + 2));
  for (const { id, low, high } of near) {
    const model: { doors?: [x: number, z: number, metres: number, metal?: string][] } | null = await read(id);
    for (const [x, z, metres, metal] of model?.doors ?? []) leaves.fit(x, z, metres, metal, { low, high });
  }
}
