import { readFileSync } from "node:fs";
import { beforeAll, expect, it } from "vitest";
import frame from "../../../data/city/terrain.json";
import { gridOf, type CityStreets, type Heights, type MappedStreets, type Tracks } from "../streets/heights";
import { Maker } from "../streets/maker";
import { Tiles } from "../streets/tiles";
import { seeded } from "../world/random";
import { Terrain } from "../world/terrain";
import { kindAt } from "./ground.testkit";
import { sceneAt, stage } from "./stage.testkit";
import { STAIRS } from "./ways";
import { Wildlife, type Bone, type Kind } from "./wildlife";

const data = (path: string) => readFileSync(new URL(`../../../data/${path}`, import.meta.url));
const json = <T>(path: string) => JSON.parse(data(path).toString()) as T;

let heights: Heights;
beforeAll(() => {
  // The real ground with its curbs, ramps and steps.
  const bytes = data("city/terrain.bin");
  const terrain = new Terrain(new Uint16Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer));
  const city = json<CityStreets>("city/streets.json"), mapped = json<MappedStreets>("osm/streets.json");
  heights = new Maker(city, mapped, new Tiles(city, mapped, json<Tracks>("osm/rail.json")), frame, gridOf(terrain, frame), 4).heights;
}, 120_000);

/** The value that `part` of a list stays below. */
const share = (list: number[], part: number) => list.sort((a, b) => a - b)[Math.floor(list.length * part)]!;

it.each([[0, 9], [0.2, -8]])("people stand on the ground with %s m of snow, though they rarely look at it", (snowDepth, feelsLike) => {
  let asked = 0;
  const heightAt = (x: number, z: number) => (asked++, heights.heightAt(x, z));
  const snowAt = (x: number, z: number) => heights.snowAt(x, z, snowDepth);
  const crowd = stage(90, 5, { heightAt, snowAt });
  const scene = sceneAt("2026-10-07T10:51:00-06:00", -150, 10, 90, { reach: 80 });
  Object.assign(scene.weather, { snowDepth, feelsLike, temperature: feelsLike });
  const off = { flat: [] as number[], stairs: [] as number[] };
  let seconds = 0;
  for (let f = 0; f < 60 * 40; f++) {
    crowd.update(1 / 60, scene);
    scene.time += 1000 / 60;
    if (f === 300) asked = 0;
    if (f < 300) continue;
    seconds += crowd.people.length / 60;
    if (f % 10) continue;
    for (const p of crowd.people) {
      if (p.seated || p.deck || p.track?.y) continue;
      const { x, y, z, snow } = p.pose;
      const steps = p.track && [-1, 0, 1].some((k) => (p.track!.flags[Math.round(p.s) + k] ?? 0) & STAIRS);
      off[steps ? "stairs" : "flat"].push(Math.abs(y + snow - heights.heightAt(x, z) - snowAt(x, z)));
    }
  }
  const found = `flat ${off.flat.length}: ${[0.5, 0.95, 0.99].map((s) => share(off.flat, s).toFixed(3))}; stairs ${off.stairs.length}: ${[0.5, 0.95, 0.99].map((s) => share(off.stairs, s)?.toFixed(3))}; ${(asked / seconds).toFixed(1)} looks a second`;
  expect(off.flat.length).toBeGreaterThan(5000);
  expect(off.stairs.length).toBeGreaterThan(50);
  expect(share(off.flat, 0.95), found).toBeLessThan(0.02);
  expect(share(off.flat, 0.99), found).toBeLessThan(0.05);
  expect(share(off.stairs, 0.95), found).toBeLessThan(0.17);
  expect(asked / seconds, found).toBeLessThan(8);
}, 120_000);

it.each([[0, 7, 18], [0.2, 1, -8]])("animals do too, with %s m of snow", (snowDepth, month, temperature) => {
  const kinds = JSON.parse(readFileSync(new URL("../../public/people/animals.json", import.meta.url), "utf8")) as { name: Kind; bones: Bone[] }[];
  const surface = (x: number, z: number) => heights.heightAt(x, z) + heights.snowAt(x, z, snowDepth);
  const wildlife = new Wildlife({ kindAt, heightAt: surface, posts: [[70, -30, 0.2]] }, Object.fromEntries(kinds.map((k) => [k.name, k.bones])) as Record<Kind, Bone[]>, "laptop", seeded(3));
  const around = { x: 60, z: -20, hidden: () => true, people: [], month, day: true, temperature, snowDepth, rain: false };
  const off: number[] = [];
  for (let f = 0; f < 60 * 90; f++) {
    wildlife.update(1 / 60, around);
    if (f < 300 || f % 10) continue;
    for (const b of wildlife.beasts) if (b.shown && b.mood !== "fly" && b.mood !== "up") off.push(Math.abs(b.y - surface(b.x, b.z)));
  }
  const found = `${off.length}: ${[0.5, 0.95, 0.99].map((s) => share(off, s).toFixed(3))}`;
  expect(off.length, found).toBeGreaterThan(1000);
  expect(share(off, 0.95), found).toBeLessThan(0.02);
  expect(share(off, 0.99), found).toBeLessThan(0.05);
}, 60_000);
