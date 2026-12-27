import buildingsUrl from "../../../data/city/buildings.json?url";
import treesUrl from "../../../data/city/trees.json?url";
import places from "../../../data/campus/places.json";
import indoorUrl from "../../../data/osm/indoor.json?url";
import roadsUrl from "../../../data/osm/roads.json?url";
import type { Weather } from "../contracts";
import type { GroundKind } from "../world/ground";
import { gust } from "../weather/state";
import { seeded } from "../world/random";
import { Around, survey } from "./around";
import { RATE } from "./dsp";
import { Mixer } from "./mixer";
import { cook } from "./recipes";
import { open } from "./recorded";
import recordedUrl from "./recorded.bin?url";
import { Scene, type Air, type Heard } from "./scene";

/*
 * Plays short scenes through the real mixer into a buffer instead of a loudspeaker, faster than real time.
 * Started by check.mjs. Nothing on the site loads this.
 */
const PACE = 48_000;
/** One picture of the site every 21 ms. */
const FRAME = 1024 / PACE;

const july: Weather = { temperature: 22, feelsLike: 22, windSpeed: 4, windFrom: 290, cloudCover: 0.2, precipitation: "none", intensity: 0, snowDepth: 0, wetness: 0 };
const january: Weather = { ...july, temperature: -14, feelsLike: -20, windSpeed: 3, snowDepth: 0.2 };
const october: Weather = { ...july, temperature: 8, feelsLike: 5, windSpeed: 4, precipitation: "rain", intensity: 0.6, wetness: 1 };
const AIR: Record<"july" | "january" | "october", Air> = {
  july: { wind: 4, leaves: 1, autumn: 0, straw: 0.3, night: 0, snowCover: 0 },
  january: { wind: 3, leaves: 0, autumn: 0, straw: 1, night: 0, snowCover: 1 },
  october: { wind: 4, leaves: 0.4, autumn: 1, straw: 0.8, night: 0, snowCover: 0 },
};
const TIME = { july: "2026-07-15T15:00-06:00", january: "2026-01-14T12:20-06:00", october: "2026-10-14T16:30-06:00" };
/** The platform's direction and middle, as in vehicles/place.ts. */
const TRACK = { x: 440.6, z: -218.7, ax: 0.4433, az: 0.8964 };

interface Setting {
  seconds: number;
  /** Where the ten seconds worth keeping start. */
  from?: number;
  season: keyof typeof AIR;
  weather?: Partial<Weather>;
  wind?: number;
  at: [number, number];
  /** Walks east with this speed on this surface. */
  walk?: [number, string];
  kind?: GroundKind;
  each?: (world: Live, t: number, dt: number) => void;
}
type Live = Heard & { trains: NonNullable<Heard["trains"]>; surface: string; speed: number; air: Air };

/** A train that comes in, opens its doors, rings and leaves. */
const TRAIN: Setting = {
  seconds: 40, season: "july", at: [437, -212],
  each: (world, t, dt) => {
    const train = world.trains[0] ?? (world.trains.push({ id: "1", x: 0, y: 4.2, z: 0, heading: 153.7, length: 104, speed: 14, doors: 0 }), Object.assign(world.trains[0]!, { s: -230 }));
    const at = train as typeof train & { s: number };
    const stands = at.s > -0.3 && t < 30;
    const before = at.s;
    at.speed = stands ? 0 : t < 30 ? Math.min(14, Math.sqrt(2 * Math.max(-at.s, 0.01) * 1.0)) : Math.min(16, at.speed + dt);
    at.s += at.speed * dt;
    if (stands) at.doors = Math.min(Math.max(at.doors + ((t < 26 ? 1 : -1) * dt) / 1.6, 0), 1);
    if (before !== at.s || t === 0) at.x = TRACK.x + TRACK.ax * at.s, at.z = TRACK.z + TRACK.az * at.s;
  },
};

const SCENES: Record<string, Setting> = {
  "july-mall": { seconds: 16, season: "july", at: [-60, 0], walk: [1.6, "concrete"] },
  "july-lawn": { seconds: 12, season: "july", at: [-20, 60], walk: [1.6, "grass"] },
  "july-still": { seconds: 40, from: 8, season: "july", at: [-60, 0] },
  "january-cold": { seconds: 12, season: "january", at: [-60, 0], walk: [1.6, "snow"] },
  "january-mild": { seconds: 12, season: "january", weather: { temperature: -2, feelsLike: -5 }, at: [-60, 0], walk: [1.6, "snow"] },
  "january-still": { seconds: 40, from: 5, season: "january", at: [-60, 0] },
  "january-snowfall": { seconds: 12, season: "january", weather: { precipitation: "snow", intensity: 0.6, windSpeed: 1.5 }, wind: 1.5, at: [-60, 0], walk: [1.6, "snow"] },
  "january-storm": { seconds: 14, season: "january", wind: 13, at: [22, 45] },
  "october-rain": { seconds: 14, season: "october", at: [-60, 0], walk: [1.6, "concrete"], kind: "building" },
  "october-dry": { seconds: 14, season: "october", weather: { precipitation: "none", intensity: 0, wetness: 0 }, wind: 6, at: [-20, 60], walk: [1.6, "grass"] },
  "thaw": { seconds: 14, season: "january", weather: { temperature: 6, feelsLike: 3, wetness: 0.7, snowDepth: 0.06 }, wind: 6, at: [-60, 0], walk: [1.6, "snow"], kind: "building" },
  train: { ...TRAIN, from: 6 },
  "train-doors": { ...TRAIN, from: 21 },
  road: { seconds: 20, from: 5, season: "july", at: [-100, -290], each: (world, t, dt) => drive(world, t, dt) },
  "road-wet": { seconds: 20, from: 5, season: "october", at: [-100, -290], each: (world, t, dt) => drive(world, t, dt) },
  indoors: {
    seconds: 16, from: 1, season: "july", at: [-140.5, -44.2], walk: [1.6, "concrete"],
    each: (world, t) => {
      world.player.indoors = t > 5;
      world.surface = t > 5 ? "tile" : "concrete";
    },
  },
  "race-cold": {
    seconds: 24, from: 13, season: "january", weather: { temperature: -24, feelsLike: -33 }, at: [-60, 0], walk: [3.8, "snow"],
    each: (world, t) => { world.race = { phase: "running", count: 0, warmth: Math.max(0.62 - t * 0.028, 0.02) }; },
  },
  "race-heat": {
    seconds: 24, from: 13, season: "july", weather: { temperature: 33, feelsLike: 36 }, at: [-60, 0], walk: [3.8, "concrete"],
    each: (world, t) => { world.race = { phase: "running", count: 0, warmth: Math.max(0.62 - t * 0.028, 0.02) }; },
  },
  "race-start-finish": {
    seconds: 12, season: "january", at: [-60, 0], walk: [0, "snow"],
    each: (world, t) => {
      world.race = t < 0.5 ? null : t < 3.5 ? { phase: "countdown", count: 3.5 - t, warmth: 1 } : t < 8 ? { phase: "running", count: 0, warmth: 0.9 } : { phase: "finished", count: 0, warmth: 0.9 };
      world.speed = t > 3.5 && t < 8 ? 3.8 : 0;
    },
  },
  storm: {
    // Everything at once at full volume: the hardest case for the ceiling.
    seconds: 14, season: "october", weather: { intensity: 1, windSpeed: 15 }, wind: 15, at: [430, -205], walk: [5.8, "gravel"], kind: "building",
    each: (world, t, dt) => {
      drive(world, t, dt, 435, -200);
      world.race = { phase: "running", count: 0, warmth: 0.05 };
      if (!world.trains.length) world.trains = [0, 1].map((i) => ({ id: `${i}`, x: 440 + i * 4, y: 4, z: -215, heading: 153, length: 104, speed: 18, doors: 0 }));
    },
  },
};

/** Three cars and a bus on a street 9 m north of the listener. The bus stops for a while. */
function drive(world: Live, t: number, dt: number, x = -100, z = -290): void {
  const { traffic } = world;
  if (!traffic.length) {
    for (const [from, length, speed] of [[-90, 4.6, 12], [-150, 4.4, 13.5], [150, 4.7, -11], [-70, 12.2, 9]] as const) traffic.push({ x: x + from, y: 0, z: z - 9 - (speed < 0 ? 3.5 : 0), heading: speed > 0 ? 90 : 270, length, width: 2, speed: Math.abs(speed) });
  }
  const bus = traffic[3]!;
  bus.speed = t < 7.5 ? Math.min(9, Math.sqrt(Math.max(x + 2 - bus.x, 0) * 2.4)) : t < 13 ? 0 : Math.min(bus.speed + 1.2 * dt, 11);
  for (const v of traffic) v.x += (v.heading === 90 ? 1 : -1) * v.speed * dt;
}

const load = (url: string) => fetch(url).then((r) => r.json());
const recordings = fetch(recordedUrl).then(async (r) => open(new Int8Array(await r.arrayBuffer())));
const ready = Promise.all([load(buildingsUrl), load(treesUrl), load(indoorUrl), load(roadsUrl), recordings]);
const cooked = new Map<string, AudioBuffer[]>();

/** Renders one scene. `volume` is the setting, 0 to 1. Answers both channels one after the other as base64, and what it took. */
async function render(name: string, volume: number): Promise<{ sound: string; voices: number; made: string[]; from: number; cooking: number; updating: number }> {
  const { seconds, from = 1, season, weather, wind, at, walk = [0, "concrete"], kind = "concrete", each } = SCENES[name]!;
  const [buildings, trees, indoor, roads, cuts] = await ready;
  const context = new OfflineAudioContext(2, Math.ceil(seconds * PACE), PACE);
  const random = seeded(name.length * 97 + 5);
  const world: Live = {
    camera: { position: { x: at[0], y: 1.7, z: at[1] }, matrixWorld: { elements: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] } },
    player: { x: at[0], y: 0, z: at[1], heading: 90, speed: 0, indoors: false },
    weather: { ...{ july, january, october }[season], ...weather }, time: Date.parse(TIME[season]), traffic: [], trains: [], doors: [], platform: null, race: null,
    ground: { kindAt: () => kind }, surface: walk[1], speed: walk[0], air: { ...AIR[season], wind: wind ?? AIR[season].wind },
  };
  if (name === "train") world.platform = { start: 0, end: 0, west: 0, east: 0, point: () => ({ x: TRACK.x, y: 5, z: TRACK.z }), things: [], closed: [] };
  let cooking = 0;
  const made = new Set<string>();
  const shelf = (wish: string) => {
    made.add(wish);
    if (!cooked.has(wish)) {
      const start = performance.now();
      cooked.set(wish, cook(wish, cuts).map((x) => {
        const buffer = new AudioBuffer({ length: x.length, sampleRate: RATE });
        buffer.copyToChannel(x as Float32Array<ArrayBuffer>, 0);
        return buffer;
      }));
      cooking += performance.now() - start;
    }
    return cooked.get(wish)!;
  };
  const mixer = new Mixer(context, shelf, random);
  const around = new Around(buildings, places);
  around.fixed = survey({ trees, indoor, roads }, { minX: -1248, maxX: 600, minZ: -744, maxZ: 848 });
  const scene = new Scene(world, mixer, around, random);
  mixer.loud(volume, 0);
  const calm = world.air.wind;
  let [stride, left, voices, updating, frames] = [0, false, 0, 0, 0];
  const frame = (t: number) => {
    // Gusts as in weather/state.ts, where the wind of the site comes from.
    world.air.wind = calm * gust(t + 40, 1.4).factor;
    each?.(world, t, FRAME);
    const { speed } = world;
    world.player.speed = speed;
    world.player.x = world.camera.position.x += speed * FRAME;
    stride += (2 * speed * FRAME) / (0.9 + 0.42 * speed);
    if (stride >= 1) stride -= 1, scene.step(world.surface, 0.35 + speed * 0.13, (left = !left), world.air);
    const [start, before] = [performance.now(), cooking];
    scene.update(FRAME, world.air);
    updating += performance.now() - start - (cooking - before);
    frames++;
    voices = Math.max(voices, mixer.playing);
  };
  frame(0);
  for (let k = 1; k * FRAME < seconds; k++) void context.suspend(k * FRAME).then(() => { frame(k * FRAME); void context.resume(); });
  const out = await context.startRendering();
  const both = new Float32Array(2 * out.length);
  both.set(out.getChannelData(0)), both.set(out.getChannelData(1), out.length);
  const bytes = new Uint8Array(both.buffer);
  let text = "";
  for (let i = 0; i < bytes.length; i += 32_768) text += String.fromCharCode(...bytes.subarray(i, i + 32_768));
  return { sound: btoa(text), voices, made: [...made], from, cooking, updating: updating / frames };
}

Object.assign(window, { render, scenes: Object.keys(SCENES) });
