import cityUrl from "../../../data/city/streets.json?url";
import frame from "../../../data/city/terrain.json";
import { seeded } from "../world/random";
import { shared } from "../world/shared";
import type { Module, World } from "../world/world";
import { Barriers } from "./barriers";
import { plates, signals } from "./crossings";
import { Curbs } from "./curbs";
import type { Thing } from "./furniture";
import { createGround } from "./ground";
import { createHeaps } from "./heaps";
import { Heights, type CityStreets, type LampRow, type MappedStreets, type Tracks } from "./heights";
import { Landmarks } from "./landmarks";
import { Marks } from "./marks";
import { Props } from "./props";
import { pack, Shape } from "./shape";
import { Steps } from "./steps";
import { chunkOf, Stream, type Made } from "./stream";

export async function create(world: World): Promise<Module> {
  const optional = import.meta.glob("../../../data/osm/{streets,rail}.json", { query: "?url", import: "default", eager: true }) as Record<string, string>;
  const [city, mapped, tracks] = await Promise.all([
    fetch(cityUrl).then((r) => r.json() as Promise<CityStreets>),
    fetch(optional["../../../data/osm/streets.json"]!).then((r) => r.json() as Promise<MappedStreets>),
    fetch(optional["../../../data/osm/rail.json"]!).then((r) => r.json() as Promise<Tracks>),
  ]);
  const heights = new Heights(world.terrain, frame, city, mapped, tracks, world.tier === "phone" ? 2 : 4);
  const steps = new Steps(mapped.steps, heights);
  heights.cover(steps.holes, steps.heightAt);
  world.heightAt = heights.heightAt;
  world.snowAt = (x, z) => heights.snowAt(x, z, shared.snowDepth.value);
  world.stalls.push(...city.stalls.map(([x, z, heading]) => ({ x, z, heading })));

  // Some lamps on the main walks carry banners.
  const banner = (x: number, z: number) => (x > -330 && x < 240 && z > -280 && z < 230 ? ["#c63a22", "#d9731e", "#dba21c"][Math.abs(Math.floor(x * 1.7 + z * 3.3)) % 9] : undefined);
  const lamp = ([x, z, h, n, kind, green]: LampRow): Thing => ({ k: `lamp_${kind}`, x, z, h, n, c: green ? "green" : kind === "path" ? banner(x, z) : undefined });
  const at = (k: string) => ([x, z, h]: [number, number, number]): Thing => ({ k, x, z, h });
  const landmarks = new Landmarks(heights, chunkOf);
  const props = new Props([
    ...city.lamps.map(lamp), ...mapped.lamps.map(lamp), ...mapped.things, ...signPosts(city.signs),
    ...city.hydrants.map(at("hydrant")), ...city.drains.map(at("grate")), ...city.manholes.map(at("manhole")),
    ...plates(mapped.crossings, heights), ...signals(city, heights), ...landmarks.flags(),
  ], heights);
  const curbs = new Curbs(mapped.curbs, heights, chunkOf);
  const barriers = new Barriers(mapped, heights, chunkOf);
  const marks = new Marks(city, mapped.crossings, heights, chunkOf);
  props.register(world);
  world.solids.push(...steps.solids(), ...barriers.solids(), ...landmarks.solids());

  const flights = new Map<string, typeof steps.stairs>();
  for (const stair of steps.stairs) {
    const { x, z } = stair.line.spot(stair.line.length / 2);
    flights.set(chunkOf(x, z), [...(flights.get(chunkOf(x, z)) ?? []), stair]);
  }

  const stream = new Stream(world, (chunk, near) => {
    const made: Made = new Map();
    const shape = new Shape(near, seeded(chunk.split(",").reduce((sum, v) => sum * 311 + Number(v) + 99, 7)));
    curbs.build(chunk, shape);
    barriers.build(chunk, shape);
    marks.build(chunk, shape);
    landmarks.build(chunk, shape);
    for (const stair of flights.get(chunk) ?? []) steps.build(stair, shape);
    for (const [look, packed] of pack(shape)) made.set(look, [packed]);
    props.build(chunk, near, made);
    return made;
  });
  const ground = createGround(world, heights, frame);
  const heaps = createHeaps(world, city.heaps, heights);
  stream.update(1500);
  const debug: Record<string, unknown> = { heights, ground, steps, stream };
  if (new URLSearchParams(location.search).has("check")) {
    const { check } = await import("./check");
    debug.check = (spots: [number, number][]) => check(world, ground, heights, spots);
  }
  Object.assign(window, { streets: debug });

  return {
    objects: [...ground.objects, heaps.mesh],
    update() {
      ground.update();
      heaps.update();
      stream.update(3);
    },
  };
}

/** Joins the City's sign blades into posts: the first blade gives the post its direction. */
function signPosts(signs: CityStreets["signs"]): Thing[] {
  const posts = new Map<string, CityStreets["signs"]>();
  for (const sign of signs) posts.set(`${sign[0]},${sign[1]}`, [...(posts.get(`${sign[0]},${sign[1]}`) ?? []), sign]);
  return [...posts.values()].map((blades) => {
    blades.sort((a, b) => a[4] - b[4]);
    const [x, z, h] = blades[0]!;
    // Turning right by the compass is turning left around y.
    const t = blades.map(([, , heading, kind, , words]) => `${kind}:${(((h - heading) * Math.PI) / 180).toFixed(3)}:${words ?? ""}`).join("|");
    return { k: "sign", x, z, h, t };
  });
}
