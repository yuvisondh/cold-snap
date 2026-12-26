import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import type { Building } from "../world/buildings";
import { seeded } from "../world/random";
import { Terrain } from "../world/terrain";
import { Cover, eaves } from "./cover";

const city = new URL("../../../data/city/", import.meta.url);
const bytes = readFileSync(new URL("terrain.bin", city));
const terrain = new Terrain(new Uint16Array(bytes.buffer, bytes.byteOffset, bytes.length / 2));
const buildings: Building[] = JSON.parse(readFileSync(new URL("buildings.json", city), "utf8"));
const area = { minX: -1248, maxX: 600, minZ: -744, maxZ: 848 };
const cover = new Cover(terrain, buildings, area, 1);

test("every roof corner and roof point on campus is under the cover", () => {
  const random = seeded(3);
  let checked = 0;
  for (const { faces } of buildings) for (const face of faces) for (let i = 0; i < face.length; i++) {
    const [ax, ay, az] = face[i]!;
    const [bx, by, bz] = face[(i + 1) % face.length]!;
    const t = random();
    const [x, y, z] = [ax + (bx - ax) * t, ay + (by - ay) * t, az + (bz - az) * t];
    if (x < area.minX || x >= area.maxX || z < area.minZ || z >= area.maxZ) continue;
    checked++;
    // Sloped roofs may rise a little inside one cell.
    if (cover.topAt(x, z) < y - 0.6) throw new Error(`${x} ${z}: roof at ${y}, cover at ${cover.topAt(x, z)}`);
  }
  expect(checked).toBeGreaterThan(50_000);
});

test("the inside of a tower is covered, the lawn beside it is open", () => {
  const tower = buildings.find((b) => b.name === "MACKIMMIE TOWER")!;
  const width = (f: (typeof tower.faces)[number]) => Math.max(...f.map((p) => p[0])) - Math.min(...f.map((p) => p[0]));
  const roof = tower.faces.filter((f) => f.every((p) => p[1] > 45)).reduce((a, b) => (width(b) > width(a) ? b : a));
  const middle = (axis: 0 | 1 | 2) => roof.reduce((sum, p) => sum + p[axis], 0) / roof.length;
  expect(cover.topAt(middle(0), middle(2))).toBeGreaterThan(middle(1) - 0.6);
  expect(cover.topAt(60, -20)).toBeCloseTo(terrain.heightAt(60, -20), 0);
});

test("roofs are never absurdly high, and most of the campus is open", () => {
  let built = 0;
  for (const y of cover.roof) {
    if (y > 90 || Number.isNaN(y)) throw new Error(`roof at ${y}`);
    if (y > -99) built++;
  }
  expect(built / cover.roof.length).toBeGreaterThan(0.05), expect(built / cover.roof.length).toBeLessThan(0.4);
});

test("wind is pushed away from walls and left alone in the open", () => {
  let most = 0;
  for (const v of cover.push) most = Math.max(most, Math.abs(v));
  expect(most).toBeGreaterThan(0.3), expect(most).toBeLessThanOrEqual(1);
  const box = new Cover({ heightAt: () => 0 }, [{ id: "", name: null, faces: [[[-10, 9, -10], [10, 9, -10], [10, 9, 10], [-10, 9, 10]]] }], { minX: -64, maxX: 64, minZ: -64, maxZ: 64 }, 1);
  const at = (x: number, z: number) => (Math.floor((z + 64) / 2) * 64 + Math.floor((x + 64) / 2)) * 2;
  expect(box.push[at(14, 0)]).toBeGreaterThan(0.1), expect(box.push[at(-14, 0)]).toBeLessThan(-0.1);
  expect(Math.abs(box.push[at(50, 0)]!)).toBe(0);
});

test("eaves hang over open air", () => {
  const all = eaves(buildings, cover);
  expect(all.length).toBeGreaterThan(1000);
  for (const e of all) expect(e.y - e.bottom).toBeGreaterThanOrEqual(2.3);
});
