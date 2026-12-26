import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import frame from "../../../data/city/terrain.json";
import { seeded } from "../world/random";
import { Terrain } from "../world/terrain";
import { KINDS } from "./furniture";
import { ringGrid } from "./ground";
import { Heights, kerb, lying, type CityStreets, type MappedStreets, type Tracks } from "./heights";
import { Line } from "./lines";
import { pack, Shape } from "./shape";
import { SIGN_KINDS } from "./signs";
import { Steps } from "./steps";

const data = new URL("../../../data/", import.meta.url);
const read = <T>(path: string) => JSON.parse(readFileSync(new URL(path, data), "utf8")) as T;
const bytes = readFileSync(new URL("city/terrain.bin", data));
const terrain = new Terrain(new Uint16Array(bytes.buffer, bytes.byteOffset, bytes.length / 2));
const mapped = read<MappedStreets>("osm/streets.json");
const heights = new Heights(terrain, frame, read<CityStreets>("city/streets.json"), mapped, read<Tracks>("osm/rail.json"));
const steps = new Steps(mapped.steps, heights);
heights.cover(steps.holes, steps.heightAt);

describe("ground grid", () => {
  test("has no gaps between its rings", () => {
    const { position, index } = ringGrid(16, 0.125, 5);
    const at = (i: number) => `${position[i * 3]},${position[i * 3 + 1]}`;
    const open = new Map<string, number>();
    for (const list of index) {
      for (let i = 0; i < list.length; i += 3) {
        const [a, b, c] = [at(list[i]!), at(list[i + 1]!), at(list[i + 2]!)];
        // Rim points folded onto their neighbour leave triangles without an area.
        if (a === b || b === c || a === c) continue;
        for (const [p, q] of [[a, b], [b, c], [c, a]]) {
          if (open.get(`${q}>${p}`)) open.delete(`${q}>${p}`);
          else open.set(`${p}>${q}`, 1);
        }
      }
    }
    const edge = 8 * 0.125 * 2 ** 4;
    for (const name of open.keys()) {
      const [p, q] = name.split(">").map((v) => v.split(",").map(Number)) as [[number, number], [number, number]];
      expect(Math.max(Math.abs(p[0]), Math.abs(p[1])), name).toBe(edge);
      expect(Math.max(Math.abs(q[0]), Math.abs(q[1])), name).toBe(edge);
    }
  });
});

describe("heights", () => {
  test("a full curb is about 15 cm and a ramp nearly none", () => {
    expect(kerb(-0.15, 1) - kerb(0.02, 1)).toBeCloseTo(0.145, 1);
    expect(Math.abs(kerb(-0.15, 0.5) - kerb(0.02, 0.5))).toBeLessThan(0.035);
    expect(kerb(-0.15, 0)).toBeCloseTo(0);
  });

  test("stay close to the City's terrain away from stairs and holes", () => {
    let worst = 0;
    for (let x = -500; x < 400; x += 17.3) {
      for (let z = -400; z < 400; z += 16.1) {
        const s = heights.sample(x, z);
        if (s.sink > 0.004 || steps.heightAt(x, z) !== null) continue;
        worst = Math.max(worst, Math.abs(heights.heightAt(x, z) - terrain.heightAt(x, z)));
      }
    }
    expect(worst).toBeLessThan(0.45);
  });

  test("have no steps higher than a person can climb on walks and roads", () => {
    const random = seeded(3);
    for (let i = 0; i < 4000; i++) {
      const [x, z, a] = [random() * 900 - 500, random() * 800 - 400, random() * 6.28];
      const s = heights.sample(x, z);
      if (s.wall < 0.5 || s.sink > 0.004 || steps.heightAt(x, z) !== null) continue;
      const [x2, z2] = [x + Math.cos(a) * 0.1, z + Math.sin(a) * 0.1];
      if (heights.sample(x2, z2).sink > 0.004 || steps.heightAt(x2, z2) !== null) continue;
      expect(Math.abs(heights.heightAt(x2, z2) - heights.heightAt(x, z))).toBeLessThan(0.35);
    }
  });

  test("snow lies on lawns, not on cleared walks, and banks along full curbs", () => {
    const lawn = { low: -4, clear: -1.6, wall: 1.6, curb: 0 };
    expect(lying(lawn, 0.2, 0, 0, 0)).toBeGreaterThan(0.15);
    expect(lying({ ...lawn, clear: 1.2 }, 0.2, 0, 0, 0)).toBeLessThanOrEqual(0);
    expect(lying({ low: 0.3, clear: 1.2, wall: 1.6, curb: 1 }, 0.2, 0, 0, 0)).toBeGreaterThan(0.25);
    expect(lying({ low: 0.3, clear: 1.2, wall: 1.6, curb: 0.5 }, 0.2, 0, 0, 0)).toBeLessThanOrEqual(0);
  });
});

describe("stairs", () => {
  test("climb evenly from the ground at one end to the ground at the other", () => {
    expect(steps.stairs.length).toBeGreaterThan(25);
    for (const { treads, bottom, line } of steps.stairs) {
      let below = bottom;
      for (const [from, to, y] of treads) {
        expect(to).toBeGreaterThan(from);
        expect(y - below).toBeGreaterThan(0.05);
        expect(y - below).toBeLessThan(0.25);
        below = y;
      }
      expect(treads.at(-1)![1]).toBeCloseTo(line.length);
      const { x, z } = line.spot(line.length / 2);
      expect(heights.heightAt(x, z)).toBeGreaterThan(bottom);
    }
  });
});

test("lines know their own points", () => {
  const line = new Line([0, 0, 10, 0, 10, 5]);
  const q = line.spot(12);
  expect([q.x, q.z]).toEqual([10, 2]);
  expect(line.near(10.5, 2)).toMatchObject({ s: 12 });
  // Walking east, left is north, which is negative z.
  expect(line.spot(3)).toMatchObject({ lx: 0, lz: -1 });
});

describe("furniture", () => {
  const all = { ...KINDS, ...SIGN_KINDS };
  test.each(Object.keys(all))("%s is a clean model that stands on the ground", (k) => {
    for (const near of [true, false]) {
      const shape = new Shape(near, seeded(5));
      all[k]!.make(shape, { k, x: 0, z: 0, h: 0, t: k === "sign" ? "stop:0:|name:1.57:MAIN ST NW" : "Science Theatres", c: k === "monolith" ? "ST" : undefined });
      let [low, corners] = [9, 0];
      for (const part of pack(shape).values()) {
        corners += part.index.length;
        expect(part.position.every(Number.isFinite) && part.normal.every(Number.isFinite)).toBe(true);
        expect(Math.max(...part.index)).toBeLessThan(part.position.length / 3);
        for (let i = 1; i < part.position.length; i += 3) low = Math.min(low, part.position[i]!);
        for (let i = 0; i < part.normal.length; i += 3) expect(Math.hypot(part.normal[i]!, part.normal[i + 1]!, part.normal[i + 2]!)).toBeCloseTo(1, 1);
      }
      expect(corners).toBeGreaterThan(0);
      expect(corners / 3).toBeLessThan(near ? 16000 : 4200);
      expect(low).toBeGreaterThan(-0.2);
      expect(low).toBeLessThan(0.13);
    }
  });
});
