import { readFileSync } from "node:fs";
import { beforeEach, expect, test } from "vitest";
import type { Weather } from "../contracts";
import type { Building } from "../world/buildings";
import { seeded } from "../world/random";
import { Around, survey } from "./around";
import { shelf, Studio } from "./context.testkit";
import { Mixer, sizeOf, VOICES } from "./mixer";
import { footfall, lifeAt, Scene, type Air, type Heard } from "./scene";

const read = <T>(file: string): T => JSON.parse(readFileSync(new URL(`../../../data/${file}`, import.meta.url), "utf8")) as T;
const buildings = read<Building[]>("city/buildings.json");
const places = read<{ id: string; x: number; z: number }[]>("campus/places.json");
const area = { minX: -1248, maxX: 600, minZ: -744, maxZ: 848 };
const fixed = survey({ trees: read("city/trees.json"), indoor: read("osm/indoor.json"), roads: read("osm/roads.json") }, area);

const JULY = Date.parse("2026-07-15T15:00-06:00");
const JANUARY = Date.parse("2026-01-14T12:30-06:00");
const OCTOBER = Date.parse("2026-10-14T16:30-06:00");
const calm: Weather = { temperature: 21, feelsLike: 21, windSpeed: 4, windFrom: 290, cloudCover: 0.2, precipitation: "none", intensity: 0, snowDepth: 0, wetness: 0 };
const cold: Weather = { ...calm, temperature: -14, feelsLike: -20, snowDepth: 0.2 };
const rainy: Weather = { ...calm, temperature: 8, feelsLike: 5, precipitation: "rain", intensity: 0.6, wetness: 1 };
const airs: Record<string, Air> = {
  july: { wind: 4, leaves: 1, autumn: 0, straw: 0.3, night: 0, snowCover: 0 },
  january: { wind: 4, leaves: 0, autumn: 0, straw: 1, night: 0, snowCover: 1 },
  october: { wind: 5, leaves: 0.4, autumn: 1, straw: 0.8, night: 0, snowCover: 0 },
};

let studio: Studio;
let world: Heard & { trains: NonNullable<Heard["trains"]>; player: { indoors: boolean } };
let mixer: Mixer;
let scene: Scene;
const kinds = { kind: "concrete" as ReturnType<Heard["ground"]["kindAt"]> };

beforeEach(() => {
  studio = new Studio();
  world = {
    camera: { position: { x: 20, y: 1.7, z: 20 }, matrixWorld: { elements: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] } },
    player: { x: 20, y: 0, z: 17, heading: 0, speed: 0, indoors: false },
    weather: { ...calm }, time: JULY, traffic: [], trains: [], doors: [], platform: null, race: null, ground: { kindAt: () => kinds.kind },
  };
  kinds.kind = "concrete";
  const random = seeded(4);
  mixer = new Mixer(studio as unknown as BaseAudioContext, shelf(), random);
  const around = new Around(buildings, places);
  around.fixed = fixed;
  scene = new Scene(world, mixer, around, random);
});

/** Lets the scene run and answers the largest size of every sound heard meanwhile. */
function listen(seconds: number, air: Air, each: (t: number) => void = () => {}): Map<string, number> {
  const most = new Map<string, number>();
  for (let t = 0; t < seconds; t += 1 / 60) {
    each(t);
    studio.currentTime += 1 / 60;
    scene.update(1 / 60, air);
    for (const [name, size] of studio.heard()) most.set(name, Math.max(most.get(name) ?? 0, size));
    expect(studio.voices).toBeLessThanOrEqual(VOICES);
  }
  return most;
}
const stand = (x: number, z: number) => { Object.assign(world.camera.position, { x, z }); Object.assign(world.player, { x, z }); };

test("July: leaves, traffic, voices and birds; no snow, no rain", () => {
  world.weather = calm;
  stand(-60, 0);
  const heard = listen(90, airs.july!);
  for (const name of ["wind", "leaves", "traffic", "voices"]) expect(heard.get(name), name).toBeGreaterThan(sizeOf(30));
  expect(["feebee", "dee", "sparrow", "robin", "magpie", "crow"].filter((n) => heard.has(n)).length).toBeGreaterThan(1);
  for (const name of ["rain", "hood", "flakes", "drip", "vent"]) expect(heard.has(name), name).toBe(false);
});

test("January: twigs instead of leaves, a softer trail, fewer birds", () => {
  const july = listen(5, airs.july!);
  world.weather = cold, world.time = JANUARY;
  const heard = listen(40, airs.january!);
  expect(heard.has("boughs")).toBe(true);
  listen(4, airs.january!);
  expect(studio.heard().has("leaves")).toBe(false);
  expect(studio.heard().get("traffic")!).toBeLessThan(july.get("traffic")! * 0.85);
});

test("October rain: on paving, on leaves and on the hood, but not on the hood under a roof", () => {
  world.weather = rainy, world.time = OCTOBER;
  const heard = listen(4, airs.october!);
  for (const name of ["rain", "canopy", "hood"]) expect(heard.get(name), name).toBeGreaterThan(0);
  scene.covered = () => true;
  listen(4, airs.october!);
  expect(studio.heard().has("hood")).toBe(false);
  expect(studio.heard().has("rain")).toBe(true);
});

test("drips fall near walls after rain and in a thaw, never in frost", () => {
  kinds.kind = "building";
  world.weather = { ...cold, temperature: 5, wetness: 0.6 };
  expect(listen(8, airs.january!).has("drip")).toBe(true);
  world.weather = cold;
  studio.currentTime += 5;
  expect(listen(8, airs.january!).has("drip")).toBe(false);
});

test("steps follow the ground, the temperature and the pace", () => {
  expect(footfall("snow", { ...cold, temperature: -15 }, airs.january!)[0]).toBe("snow@-16");
  expect(footfall("snow", { ...cold, temperature: 3 }, airs.january!)[0]).toBe("slush");
  expect(footfall("snow", { ...cold, temperature: -20 }, airs.january!)[1]).toBeGreaterThan(footfall("snow", { ...cold, temperature: -6 }, airs.january!)[1] + 4);
  expect(footfall("concrete", rainy, airs.october!)[0]).toBe("wet");
  expect(footfall("concrete", calm, airs.july!)[0]).toBe("concrete");
  expect(footfall("grass", calm, airs.july!)[0]).toBe("grass");
  expect(footfall("grass", { ...calm, wetness: 0 }, airs.october!)[0]).toBe("drygrass");
  scene.step("concrete", 0.55, true, airs.july!);
  scene.step("concrete", 1, false, airs.july!);
  expect([...studio.heard().keys()].sort()).toEqual(["concrete", "concrete+"]);
});

test.each([["tile", 0.55, 0.49, "tile"], ["concrete", 0.85, 0.33, "concrete+"]])("steps on %s are uneven, as people walk", (surface, strength, beat, name) => {
  for (let i = 0; i < 80; i++) {
    studio.currentTime = i * beat;
    mixer.tidy();
    scene.step(surface, strength, i % 2 === 0, airs.july!);
  }
  const spread = (all: number[]) => {
    const mean = all.reduce((sum, v) => sum + v, 0) / all.length;
    return [mean, Math.sqrt(all.reduce((sum, v) => sum + (v - mean) ** 2, 0) / all.length)] as const;
  };
  const steps = studio.begun.filter((b) => b.name === name);
  expect(steps.length).toBe(80);
  const [mean, off] = spread(steps.slice(1).map((s, i) => s.at - steps[i]!.at));
  expect(off / mean).toBeGreaterThan(0.025);
  expect(off / mean).toBeLessThan(0.06);
  // sizeOf() turns 1 dB on campus into 0.55 dB here.
  const [, louder] = spread(steps.map((s) => (20 * Math.log10(s.size)) / 0.55));
  expect(louder).toBeGreaterThan(1);
  expect(louder).toBeLessThan(3);
});

test("every ground the player reports has a sound", () => {
  for (const surface of ["grass", "asphalt", "concrete", "gravel", "water", "tile", "deck", "snow", "ice"]) {
    for (const weather of [calm, cold, rainy]) expect(footfall(surface, weather, airs.july!)[1]).toBeGreaterThan(40);
  }
});

test("a train rings on arrival, opens and closes its doors, and hums away", () => {
  const along = { x: 0.4433, z: 0.8964 };
  world.platform = { start: -41, end: 63.8, west: -2.82, east: 5.45, point: (a: number) => ({ x: 434.5 + along.x * a, y: 5, z: -226.5 + along.z * a }), things: [], closed: [] };
  stand(436, -216);
  const middle = world.platform.point(11.4, 0);
  const train = { id: "7", x: 0, y: 4, z: 0, heading: 153.7, length: 104, speed: 14, doors: 0 };
  world.trains = [train];
  let s = -260;
  const order: string[] = [];
  const heard = listen(75, airs.july!, (t) => {
    const stopped = s >= -0.05 && t < 55;
    train.speed = stopped ? 0 : t < 55 ? Math.min(14, Math.sqrt(2 * Math.max(-s, 0) * 1)) : Math.min(14, train.speed + 1 / 60);
    s += train.speed / 60;
    if (stopped) train.doors = Math.min(Math.max(train.doors + (t < 48 ? 1 : -1) / 60 / 1.6, 0), 1);
    Object.assign(train, { x: middle.x + along.x * s, z: middle.z + along.z * s });
    for (const name of ["gong", "dooropen", "doorshut", "chime"]) if (studio.heard().has(name) && order.at(-1) !== name) order.push(name);
  });
  for (const name of ["rail", "drive", "fans", "gong", "dooropen", "doorshut", "chime"]) expect(heard.has(name), name).toBe(true);
  expect(order[0]).toBe("gong");
  expect(order.indexOf("dooropen")).toBeLessThan(order.indexOf("chime"));
  // One door close by, then others along the train: softer and later.
  const shut = studio.begun.filter((b) => b.name === "doorshut");
  expect(shut.length).toBe(3);
  expect(shut[1]!.size).toBeLessThan(shut[0]!.size * 0.8);
  expect(shut[1]!.at).toBeGreaterThan(shut[0]!.at);
  expect(heard.get("rail")!).toBeLessThan(sizeOf(80));
});

test("beside open train doors the road steps back by 3 to 4 dB, and returns", () => {
  stand(437, -212);
  const traffic = () => (20 * Math.log10(studio.heard().get("traffic")!)) / 0.55;
  listen(4, airs.july!);
  const before = traffic();
  const train = { id: "7", x: 440.6, y: 4, z: -218.7, heading: 153.7, length: 104, speed: 0, doors: 1 };
  world.trains = [train];
  listen(3, airs.july!);
  expect(before - traffic()).toBeGreaterThan(3);
  expect(before - traffic()).toBeLessThan(4);
  train.doors = 0;
  listen(4, airs.july!);
  expect(Math.abs(before - traffic())).toBeLessThan(0.3);
});

test("indoors the outside is dull and soft, and a corridor hums", () => {
  world.player.indoors = true;
  stand(-179, -29);
  const heard = listen(4, airs.july!);
  expect(heard.get("vent")!).toBeGreaterThan(sizeOf(35));
  const filters = studio.nodes.filter((n) => n.type === "lowpass");
  expect(Math.min(...filters.map((n) => n.frequency.value))).toBeLessThan(1500);
});

test("the race: one tick a second, breath and heart only when warmth is low, shivering only in the cold", () => {
  world.race = { phase: "countdown", count: 3, warmth: 1 };
  let ticks = 0;
  let before = false;
  listen(3.5, airs.january!, () => {
    world.race!.count = Math.max(world.race!.count - 1 / 60, 0);
    if (world.race!.count === 0) world.race!.phase = "running";
    const now = studio.heard().has("tick");
    if (now && !before) ticks++;
    before = now;
  });
  expect(ticks).toBe(4);
  world.weather = cold;
  world.race.warmth = 0.9;
  let heard = listen(5, airs.january!);
  expect(heard.has("breathin") || heard.has("heart")).toBe(false);
  world.race.warmth = 0.25;
  heard = listen(8, airs.january!);
  expect(heard.has("breathout") || heard.has("shiver")).toBe(true);
  expect(heard.has("heart")).toBe(false);
  world.race.warmth = 0.1;
  heard = listen(40, airs.january!);
  for (const name of ["shiver", "breathout", "breathin", "heart"]) expect(heard.has(name), name).toBe(true);
  world.weather = { ...calm, temperature: 33, feelsLike: 36 };
  studio.currentTime += 3;
  heard = listen(12, airs.july!);
  expect(heard.has("shiver")).toBe(false);
  expect(heard.has("breathout") && heard.has("heart")).toBe(true);
  world.race.phase = "finished";
  expect(listen(1, airs.july!).has("finish")).toBe(true);
});

test("a runner breathes once in 4 to 6 steps, and nothing chops the breath into a beat", () => {
  world.weather = cold;
  world.race = { phase: "running", count: 0, warmth: 0.1 };
  let steps = 0;
  const at: number[] = [];
  let seen = 0;
  listen(40, airs.january!, (t) => {
    if (Math.floor(t * 3) !== Math.floor((t - 1 / 60) * 3)) scene.step("snow", 0.85, steps++ % 2 === 0, airs.january!);
    const count = studio.begun.filter((b) => b.name === "breathin").length;
    if (count > seen) at.push(steps), seen = count;
  });
  const gaps = at.slice(1).map((s, i) => s - at[i]!);
  expect(Math.min(...gaps)).toBeGreaterThanOrEqual(4);
  expect(Math.max(...gaps)).toBeLessThanOrEqual(6);
  expect(new Set(gaps).size).toBeGreaterThan(1);
  const [plain, caught] = ["breathout", "shiver"].map((name) => studio.begun.filter((b) => b.name === name).length) as [number, number];
  expect(plain).toBeGreaterThan(caught * 0.5);
  expect(caught).toBeGreaterThan(2);
});

test("a storm with buses, cars, trains and a race stays within the voices, and steps are never dropped", () => {
  world.weather = { ...rainy, windSpeed: 14 }, world.time = OCTOBER;
  world.race = { phase: "running", count: 0, warmth: 0.1 };
  kinds.kind = "building";
  stand(430, -200);
  world.traffic = Array.from({ length: 30 }, (_, i) => ({ x: 440 + i * 6, y: 0, z: -200 + i, heading: 150, length: i % 5 ? 4.6 : 12, width: 2, speed: 12 }));
  world.trains = [0, 1, 2].map((i) => ({ id: `t${i}`, x: 440 + i * 5, y: 4, z: -210, heading: 150, length: 104, speed: 10, doors: 0 }));
  let steps = 0;
  let heard = 0;
  listen(20, { ...airs.october!, wind: 14 }, (t) => {
    for (const v of world.traffic) v.z += v.speed / 60;
    if (Math.floor(t * 3) !== Math.floor((t - 1 / 60) * 3)) {
      scene.step("concrete", 1, true, airs.october!);
      steps++;
      if (studio.heard().has("wet+")) heard++;
    }
  });
  expect(heard).toBe(steps);
});

test("volume 0 lets nothing through, and full volume stays below the ceiling", () => {
  mixer.loud(0, 0.1);
  const master = studio.nodes.find((n) => n.to?.to?.curve)!;
  expect(master.gain.value).toBe(0);
  mixer.loud(1, 0.1);
  expect(master.gain.value).toBe(1);
  expect(Math.max(...studio.nodes.find((n) => n.curve)!.curve!)).toBeLessThanOrEqual(0.65);
});

test("campus is fullest at noon in term, empty at night and quiet in July", () => {
  expect(lifeAt(Date.parse("2026-10-14T12:00-06:00"))).toBe(1);
  expect(lifeAt(Date.parse("2026-10-14T03:00-06:00"))).toBeLessThan(0.02);
  expect(lifeAt(JULY)).toBeLessThan(0.5);
});

test("standing still leaves little garbage and takes little time", () => {
  stand(-60, 0);
  world.traffic = Array.from({ length: 60 }, (_, i) => ({ x: i * 6, y: 0, z: 100 + i, heading: 150, length: i % 5 ? 4.6 : 12, width: 2, speed: 12 }));
  listen(3, airs.july!);
  const quiet = new Mixer(studio as unknown as BaseAudioContext, () => null);
  const around = new Around(buildings, places);
  around.fixed = fixed;
  const other = new Scene(world, quiet, around, seeded(1));
  for (let i = 0; i < 20_000; i++) other.update(1 / 60, airs.july!);
  // Rounds too short for a clean-up of the memory to fall into, which would hide what the frames leave behind.
  const grown: number[] = [];
  const start = performance.now();
  for (let round = 0; round < 60; round++) {
    const before = process.memoryUsage().heapUsed;
    for (let i = 0; i < 250; i++) other.update(1 / 60, airs.july!);
    grown.push((process.memoryUsage().heapUsed - before) / 250);
  }
  const each = (performance.now() - start) / 15_000;
  const garbage = grown.sort((x, y) => x - y)[30]!;
  console.log(`a frame of the scene: ${(each * 1000).toFixed(1)} microseconds, ${garbage.toFixed(0)} bytes`);
  expect(each).toBeLessThan(0.05);
  // 90 KB a second at 60 frames.
  expect(garbage).toBeLessThan(1500);
});
