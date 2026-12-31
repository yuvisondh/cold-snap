import { readFileSync } from "node:fs";
import places from "../../../data/campus/places.json";
import { seeded } from "../world/random";
import type { Figure } from "./figures";
import { kindAt, nav } from "./ground.testkit";
import { Motion } from "./motion";
import { Crowd, type Ground, type Scene } from "./sim";
import { Ways } from "./ways";

/** A crowd on the real campus map without a browser. For tests only. */
const file = (name: string) => readFileSync(new URL(`../../public/people/${name}`, import.meta.url));
const raw = file("motion.bin");
export const motion = new Motion(JSON.parse(file("motion.json").toString()), new Int16Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength)));

const all = [...places.map(({ id, use, x, z }) => ({ id, use, x, z })), { id: "STATION", use: "station", x: 434, z: -226 }];
const benches = (JSON.parse(readFileSync(new URL("../../../data/osm/streets.json", import.meta.url), "utf8")) as { things: { k: string; x: number; z: number; h: number }[] }).things.filter((t) => t.k.startsWith("bench"));
const seats = benches.map(({ x, z, h }) => ({ x, y: 0.46, z, heading: h, table: false }));
let ways: Ways | null = null;

export function stage(most: number, seed = 5, land: Partial<Ground> = {}, map = nav): Crowd {
  const make = () => new Ways(map, kindAt, all.map((p) => p.id));
  const known = map === nav ? (ways ??= make()) : make();
  const figures = Array.from({ length: 64 }, (_, i) => ({ sex: i % 2 ? "f" : "m", person: `${i % 2 ? "f" : "m"}${i % 20}`, wears: [], jacket: null, bag: false, phone: i % 5 === 0, umbrella: false, arms: null, lists: [] }) as Figure);
  return new Crowd(known, all, { kindAt, heightAt: () => 0, snowAt: () => 0, posts: [], seats, ...land }, { figures, clip: (s, n) => motion.clip(s, n), landingOf: (c) => motion.landingOf(c), dress: () => {} }, most + 8, seeded(seed));
}

export function sceneAt(when: string, x: number, z: number, most: number, more: Partial<Scene> = {}): Scene {
  return {
    time: Date.parse(when), x, z, reach: 130, most, hidden: () => true, player: null, traffic: [],
    weather: { temperature: 8, feelsLike: 8, windSpeed: 2, windFrom: 270, cloudCover: 0.3, precipitation: "none", intensity: 0, snowDepth: 0, wetness: 0 },
    ...more,
  };
}
