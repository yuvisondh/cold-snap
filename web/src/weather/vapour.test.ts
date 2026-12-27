import { readFileSync } from "node:fs";
import { Vector2 } from "three/webgpu";
import { expect, test } from "vitest";
import type { Weather } from "../contracts";
import { Terrain } from "../world/terrain";
import { typicalWeather } from "./climate";
import { mistCells } from "./mist";
import { MARKS, Past, STEP } from "./past";
import { mistiness, steaminess, sunOver } from "./vapour";

const root = new URL("../../../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), "utf8");
const vents = JSON.parse(read("web/src/weather/vents.json")) as [string, number, number, number, number][];
const dressing = ["data/osm/dressing.json", "data/city/dressing.json"].flatMap((p) => (JSON.parse(read(p)) as { things: { k: string; x: number; z: number; n?: number }[] }).things);
const still: Weather = { ...typicalWeather(0), temperature: 4, windSpeed: 0.8, cloudCover: 0.1, precipitation: "none", intensity: 0, snowDepth: 0, wetness: 0.3 };
const october = Date.parse("2026-10-10T08:20-06:00");

test("no steam on a July afternoon, some at -20, more at -30", () => {
  expect(steaminess(typicalWeather(Date.parse("2026-07-15T15:00-06:00")).temperature)).toBe(0);
  expect(steaminess(-6)).toBe(0);
  expect(steaminess(-9)).toBeGreaterThan(0.02);
  expect(steaminess(-20)).toBeGreaterThan(0.4);
  expect(steaminess(-30)).toBeGreaterThan(steaminess(-20) + 0.3);
  expect(steaminess(-45)).toBe(1);
});

test("the sun rises when it does in Calgary", () => {
  // Published sunrise and sunset for Calgary, in UTC.
  for (const [time, name] of [
    ["2026-06-21T11:20Z", "June sunrise"], ["2026-06-22T03:54Z", "June sunset"], ["2026-12-21T15:37Z", "December sunrise"],
    ["2026-12-21T23:32Z", "December sunset"], ["2026-10-10T13:44Z", "October sunrise"],
  ] as const) expect(Math.abs(sunOver(Date.parse(time)).height), name).toBeLessThan(0.05);
  expect(sunOver(Date.parse("2026-06-21T19:38Z")).hour).toBeCloseTo(12, 0);
});

test("mist lies on still, damp autumn mornings and nowhere else", () => {
  expect(mistiness(still, october)).toBeGreaterThan(0.4);
  expect(mistiness(still, october, 0.98)).toBeGreaterThan(0.6);
  expect(mistiness(still, october, 0.6)).toBe(0);
  expect(mistiness({ ...still, windSpeed: 6 }, october)).toBe(0);
  expect(mistiness({ ...still, temperature: -20 }, october)).toBe(0);
  expect(mistiness({ ...still, precipitation: "rain", intensity: 0.4 }, october)).toBe(0);
  for (const time of ["2026-10-10T15:00-06:00", "2026-10-10T23:00-06:00", "2026-07-15T15:00-06:00"]) expect(mistiness(still, Date.parse(time)), time).toBe(0);
  expect(mistiness({ ...still, temperature: 11, wetness: 0 }, Date.parse("2026-07-15T06:30-06:00"))).toBeLessThan(0.15);
  // A usual summer has none at any hour.
  for (let hour = 0; hour < 24 * 90; hour++) {
    const time = Date.parse("2026-06-01T00:00-06:00") + hour * 3600_000;
    if (mistiness(typicalWeather(time), time) > 0) throw new Error(new Date(time).toISOString());
  }
});

test("mist comes and goes without a jump, all year", () => {
  for (let day = 0; day < 365; day += 9) {
    let last = mistiness(still, Date.UTC(2026, 0, 1 + day));
    for (let minute = 1; minute < 1440; minute++) {
      const now = mistiness(still, Date.UTC(2026, 0, 1 + day, 0, minute));
      if (Math.abs(now - last) > 0.04) throw new Error(`day ${day}, minute ${minute}: ${last} to ${now}`);
      last = now;
    }
  }
});

test("steam rises from things that exist", () => {
  const of = (kind: string) => vents.filter((v) => v[0] === kind);
  // The Heating Plant's four stacks, as its own building script places them.
  const script = read("blender/buildings/HP/build.py");
  const [, xs, z, height] = script.match(/for x in \(([-\d., ]+)\):\s+b\.stack\(x, ([\d.]+), ([\d.]+)/)!;
  expect(of("plant").map((v) => v[1]).sort((a, b) => a - b)).toEqual(xs!.split(",").map(Number).sort((a, b) => a - b));
  for (const [, , y, at] of of("plant")) {
    expect(Math.abs(at - Number(z))).toBeLessThan(1);
    expect(y).toBeGreaterThan(Number(height) + 9);
  }
  const { manholes } = JSON.parse(read("data/city/streets.json")) as { manholes: [number, number, number][] };
  const bytes = readFileSync(new URL("data/city/terrain.bin", root));
  const terrain = new Terrain(new Uint16Array(bytes.buffer, bytes.byteOffset, bytes.length / 2));
  for (const [, x, y, at] of of("manhole")) {
    expect(Math.min(...manholes.map((m) => Math.hypot(m[0] - x, m[1] - at)))).toBeLessThan(1);
    expect(Math.abs(terrain.heightAt(x, at) - y)).toBeLessThan(0.1);
  }
  for (const [, x, y, at] of [...of("stack"), ...of("vent")]) expect(y).toBeGreaterThan(terrain.heightAt(x, at) + 2);
  expect(dressing.filter((t) => t.k === "vent").length).toBeGreaterThan(3);
});

test("a plume keeps the shape that past winds gave it", () => {
  const past = new Past();
  // How far the air has come since a puff left, as the shader works it out.
  const gone = (age: number) => {
    const step = age < past.age ? age / past.age : 1 + (age - past.age) / STEP;
    const first = Math.min(Math.floor(step), MARKS - 2);
    return past.since[first]!.clone().lerp(past.since[first + 1]!, step - first);
  };
  const [east, south] = [new Vector2(4, 0), new Vector2(0, 4)];
  past.update(1 / 60, east);
  // Before the first frame the wind blew as it did then.
  for (const age of [0, 1, 10, 34]) expect(gone(age).x).toBeCloseTo(4 * age, 5);
  for (let i = 0; i < 600; i++) past.update(1 / 60, south);
  // Ten seconds after the wind turned, young steam has only gone south; old steam went east first.
  expect(gone(5).x).toBeCloseTo(0, 5);
  expect(gone(5).y).toBeCloseTo(20, 5);
  expect(gone(30).x).toBeCloseTo(80, 0);
  expect(gone(30).y).toBeCloseTo(40, 0);
  // From frame to frame every puff older than the newest mark moves exactly with the wind, marks or no marks.
  for (let i = 0; i < 600; i++) {
    const wind = new Vector2(3 + Math.sin(i / 60), Math.cos(i / 45));
    const last = [4, 9.3, 20, 33].map(gone);
    past.update(1 / 60, wind);
    [4, 9.3, 20, 33].forEach((age, n) => expect(gone(age + 1 / 60).sub(last[n]!).distanceTo(wind.clone().divideScalar(60))).toBeLessThan(0.002));
  }
});

test("mist gathers in low lawns, not on roads or roofs, and creeps downhill", () => {
  const cols = 60;
  // A hollow in the middle of a 120 m field, with a road through the west side.
  const ground = Float32Array.from({ length: cols * cols }, (_, i) => Math.min(Math.hypot((i % cols) - 30, Math.floor(i / cols) - 30) / 8, 3));
  const area = { minX: 0, maxX: 120, minZ: 0, maxZ: 120 };
  const work = mistCells({ ground, wideCols: cols, wideRows: cols, push: new Float32Array(cols * cols * 2) }, (x) => (x < 24 ? "road" : "grass"), area);
  let step = work.next();
  while (!step.done) step = work.next();
  const { data, cols: wide } = step.value;
  const at = (x: number, z: number) => data.subarray((Math.floor(z / 4) * wide + Math.floor(x / 4)) * 4);
  expect(at(60, 60)[2]).toBeGreaterThan(200);
  expect(at(110, 60)[2]).toBeLessThan(at(60, 60)[2]! / 2);
  expect(at(10, 60)[2]).toBeLessThan(15);
  // East of the hollow it runs west, north of it south.
  expect(at(84, 60)[0]).toBeLessThan(110);
  expect(at(60, 36)[1]).toBeGreaterThan(146);
});
