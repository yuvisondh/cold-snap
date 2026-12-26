import { readFileSync } from "node:fs";
import { Matrix4, PerspectiveCamera, Vector3, Vector4 } from "three";
import { describe, expect, test, vi } from "vitest";
import frame from "../../../data/city/terrain.json";
import { seeded } from "../world/random";
import { Terrain } from "../world/terrain";
import { Decks } from "./decks";
import { KINDS } from "./furniture";
import { ringGrid } from "./ground";
import { gridOf, Heights, kerb, lying, noiseTile, type CityStreets, type MappedStreets, type Tracks } from "./heights";
import { Line } from "./lines";
import { Maker } from "./maker";
import { sectorsSeen, SECTORS } from "./sectors";
import { pack, Shape } from "./shape";
import { SIGN_KINDS } from "./signs";
import { Runs } from "./stage";
import { Tiles } from "./tiles";

// The first test of a file builds many ground tiles.
vi.setConfig({ testTimeout: 30000 });

const data = new URL("../../../data/", import.meta.url);
const read = <T>(path: string) => JSON.parse(readFileSync(new URL(path, data), "utf8")) as T;
const bytes = readFileSync(new URL("city/terrain.bin", data));
const terrain = new Terrain(new Uint16Array(bytes.buffer, bytes.byteOffset, bytes.length / 2));
const mapped = read<MappedStreets>("osm/streets.json");
const tiles = new Tiles(read<CityStreets>("city/streets.json"), mapped, read<Tracks>("osm/rail.json"));
const rough = tiles.rough();
const grid = gridOf(terrain, frame);
const maker = new Maker(read<CityStreets>("city/streets.json"), mapped, tiles, frame, grid, 4);
const { heights, steps } = maker;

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

describe("ground slices", () => {
  test("hold every point a camera can see", () => {
    const random = seeded(5);
    const camera = new PerspectiveCamera(62, 1.75, 0.1, 6000);
    const { position, index } = ringGrid(32, 0.25, 6);
    const hole = 16 * 0.25;
    let least = SECTORS;
    for (let i = 0; i < 300; i++) {
      const [x, z] = [random() * 2 - 1, random() * 2 - 1];
      camera.position.set(x, 1.7, z);
      const [yaw, pitch] = [random() * 7, (random() ** 2) * 1.5 * (i & 1 ? 1 : -1)];
      camera.lookAt(x + Math.sin(yaw) * Math.cos(pitch), 1.7 + Math.sin(pitch), z + Math.cos(yaw) * Math.cos(pitch));
      camera.updateMatrixWorld();
      const [first, count] = sectorsSeen(camera, 0, 0, hole, 3 / 32);
      least = Math.min(least, count);
      const drawn = new Set(Array.from({ length: count }, (_, k) => (first + k) % SECTORS));
      const view = new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      index.slice(1).forEach((list, sector) => {
        if (drawn.has(sector)) return;
        for (const corner of list) {
          const p = new Vector4(position[corner * 3]!, 0, position[corner * 3 + 1]!, 1).applyMatrix4(view);
          expect(p.w > 0 && Math.abs(p.x) < p.w && Math.abs(p.y) < p.w, `slice ${sector} of picture ${i}`).toBe(false);
        }
      });
    }
    // Looking ahead, most of the circle is left out.
    expect(least).toBeLessThan(SECTORS / 2);
  });
});

describe("heights", () => {
  test("a full curb is about 15 cm and a ramp nearly none", () => {
    expect(kerb(-0.15, 1) - kerb(0.02, 1)).toBeCloseTo(0.145, 1);
    expect(Math.abs(kerb(-0.15, 0.5) - kerb(0.02, 0.5))).toBeLessThan(0.035);
    expect(kerb(-0.15, 0)).toBeCloseTo(0);
  });

  test("stay close to the City's terrain away from stairs and holes", () => {
    const off: number[] = [];
    for (let x = -500; x < 400; x += 17.3) {
      for (let z = -400; z < 400; z += 16.1) {
        const s = heights.sample(x, z)!;
        if (s.sink > 0.004 || steps.heightAt(x, z) !== null) continue;
        off.push(Math.abs(heights.heightAt(x, z) - terrain.heightAt(x, z)));
      }
    }
    off.sort((a, b) => a - b);
    // Smoothing rounds off sharp banks in the 2 m grid, so single points may be further away.
    expect(off[Math.floor(off.length * 0.95)]).toBeLessThan(0.16);
    expect(off.at(-1)).toBeLessThan(0.7);
  });

  test("have no steps higher than a person can climb on walks and roads", () => {
    const random = seeded(3);
    for (let i = 0; i < 4000; i++) {
      const [x, z, a] = [random() * 320 - 160, random() * 320 - 160, random() * 6.28];
      const s = heights.sample(x, z)!;
      if (s.wall < 0.5 || s.sink > 0.004 || steps.heightAt(x, z) !== null) continue;
      const [x2, z2] = [x + Math.cos(a) * 0.1, z + Math.sin(a) * 0.1];
      if (heights.sample(x2, z2)!.sink > 0.004 || steps.heightAt(x2, z2) !== null) continue;
      expect(Math.abs(heights.heightAt(x2, z2) - heights.heightAt(x, z))).toBeLessThan(0.35);
    }
  });

  test("are nearly the same from the rough map, which never waits for a tile", () => {
    const page = new Heights(frame, grid, noiseTile(), 4);
    page.rough = rough;
    page.over = heights.over;
    expect(page.sample(0, 0)).toBeNull();
    const random = seeded(8);
    const off: number[] = [];
    for (let i = 0; i < 3000; i++) {
      const [x, z] = [random() * 320 - 160, random() * 320 - 160];
      if (heights.sample(x, z)!.sink < 0.004) off.push(Math.abs(page.heightAt(x, z) - heights.heightAt(x, z)));
    }
    off.sort((a, b) => a - b);
    expect(off[Math.floor(off.length * 0.95)]).toBeLessThan(0.05);
    expect(off.at(-1)).toBeLessThan(0.16);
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

test("runs of a list are handed out, taken back and joined", () => {
  const runs = new Runs(100);
  const [a, b, c] = [runs.take(40), runs.take(30), runs.take(20)];
  expect([a, b, c, runs.take(20), runs.end]).toEqual([0, 40, 70, -1, 90]);
  runs.give(b!, 30);
  runs.give(a!, 40);
  expect(runs.take(70)).toBe(0);
  runs.give(c!, 20);
  expect([runs.end, runs.take(30)]).toEqual([70, 70]);
});

test("lines know their own points", () => {
  const line = new Line([0, 0, 10, 0, 10, 5]);
  const q = line.spot(12);
  expect([q.x, q.z]).toEqual([10, 2]);
  expect(line.near(10.5, 2)).toMatchObject({ s: 12 });
  // Walking east, left is north, which is negative z.
  expect(line.spot(3)).toMatchObject({ lx: 0, lz: -1 });
});

test("the bridge walk rises evenly to the terrace, faces up and out, and people stand on it", () => {
  const [{ p, y, w }] = mapped.decks as [{ p: number[]; y: number; w: number }];
  const [ax, az, bx, bz] = p as [number, number, number, number];
  const at = (t: number) => heights.heightAt(ax + (bx - ax) * t, az + (bz - az) * t);
  expect(at(0.999)).toBeCloseTo(y, 1);
  for (let t = 0.05; t < 0.95; t += 0.05) expect(at(t + 0.05) - at(t)).toBeCloseTo((y - at(0.01)) / 20, 1);
  // Level with the paving in front of it.
  const long = Math.hypot(bx - ax, bz - az);
  const before = heights.heightAt(ax - (bx - ax) / long, az - (bz - az) / long);
  expect(Math.abs(at(0.01) - before)).toBeLessThan(0.12);
  for (const near of [true, false]) {
    const shape = new Shape(near, seeded(3));
    new Decks(mapped.decks, heights, () => "0,0").build("0,0", shape);
    const { position, normal, index } = shape.parts.get("concrete")!;
    for (let i = 0; i < index.length; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => new Vector3().fromArray(position, index[i + k]! * 3)) as [Vector3, Vector3, Vector3];
      const face = b.clone().sub(a).cross(c.clone().sub(a)).normalize();
      const middle = a.clone().add(b).add(c).divideScalar(3);
      const out = new Vector3(middle.x - (ax + bx) / 2, 0, middle.z - (az + bz) / 2);
      const across = Math.abs(out.x * (bz - az) - out.z * (bx - ax)) / long;
      if (across > w / 2 - 0.01) expect(face.dot(out)).toBeGreaterThan(0);
      else expect(face.y).toBeGreaterThan(0.99);
      expect(face.dot(new Vector3().fromArray(normal, index[i]! * 3))).toBeGreaterThan(0.99);
    }
  }
});

test("chunks have one part per look, near and far", () => {
  for (const near of [true, false]) {
    const parts = maker.chunk("3,4", near);
    expect(new Set(parts.map(([look]) => look)).size).toBe(parts.length);
    expect(parts.length).toBeGreaterThan(1);
    for (const [, { position, index }] of parts) expect(index.reduce((most, i) => Math.max(most, i), 0)).toBeLessThan(position.length / 3);
  }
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
