import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { buildingGeometry, type Building } from "./buildings";
import { Terrain } from "./terrain";

const city = new URL("../../../data/city/", import.meta.url);
const bytes = readFileSync(new URL("terrain.bin", city));
const terrain = new Terrain(new Uint16Array(bytes.buffer, bytes.byteOffset, bytes.length / 2));
const buildings: Building[] = JSON.parse(readFileSync(new URL("buildings.json", city), "utf8"));
const tower = buildings.find((b) => b.name === "MACKIMMIE TOWER")!;

test("terrain stays inside the range the City measured on campus", () => {
  const heights = [terrain.heightAt(0, 0), terrain.heightAt(-1250, -750), terrain.heightAt(5000, 5000)];
  for (const height of heights) expect(height).toBeGreaterThan(-18.1), expect(height).toBeLessThan(12.8);
});

test("terrain mesh leaves out the hole", () => {
  const area = { minX: -8, maxX: 8, minZ: -8, maxZ: 8 };
  const hole = { minX: -4, maxX: 4, minZ: -4, maxZ: 4 };
  expect(terrain.geometry(area, 2).index!.count).toBe(8 * 8 * 6);
  expect(terrain.geometry(area, 2, hole).index!.count).toBe((8 * 8 - 4 * 4) * 6);
});

test("a triangulated building keeps the surveyed roof height", () => {
  const geometry = buildingGeometry([tower]);
  geometry.computeBoundingBox();
  const top = Math.max(...tower.faces.flat().map((p) => p[1]));
  expect(geometry.boundingBox!.max.y).toBeCloseTo(top, 3);
  expect(top - terrain.heightAt(22, 80)).toBeGreaterThan(60);
});

test("the largest roof is covered exactly once by its triangles", () => {
  const planArea = (points: [number, number, number][]) =>
    Math.abs(points.reduce((sum, [x, , z], i) => {
      const [nx, , nz] = points[(i + 1) % points.length]!;
      return sum + x * nz - nx * z;
    }, 0) / 2);
  const roof = tower.faces.reduce((a, b) => (planArea(b) > planArea(a) ? b : a));
  const p = buildingGeometry([{ id: "", name: null, faces: [roof] }]).getAttribute("position");
  let area = 0;
  for (let i = 0; i < p.count; i += 3) {
    area += planArea([0, 1, 2].map((k) => [p.getX(i + k), p.getY(i + k), p.getZ(i + k)]));
  }
  expect(planArea(roof)).toBeGreaterThan(100);
  expect(area).toBeCloseTo(planArea(roof), 1);
});
