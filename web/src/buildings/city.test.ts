import { existsSync, readdirSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";
import type { Building } from "../world/buildings";
import { Terrain } from "../world/terrain";
import { cityParts } from "./city";

const root = new URL("../../../", import.meta.url);
const buildings = JSON.parse(readFileSync(new URL("data/city/buildings.json", root), "utf8")) as Building[];
const bytes = readFileSync(new URL("data/city/terrain.bin", root));
const terrain = new Terrain(new Uint16Array(bytes.buffer, bytes.byteOffset, bytes.length / 2));
/** Shapes that get a model of their own. */
const modelled = new Set(readdirSync(new URL("blender/buildings/", root)).flatMap((id) => {
  const spec = new URL(`blender/buildings/${id}/spec.json`, root);
  return existsSync(spec) ? (JSON.parse(readFileSync(spec, "utf8")) as { shapes: string[] }).shapes : [];
}));

test("every City building gets finite geometry within the budget", () => {
  const triangles: Record<string, number> = {};
  for (const building of buildings) {
    if (!building.faces.length) continue;
    for (const part of cityParts(building, terrain)) {
      if (!modelled.has(building.id)) triangles[part.family] = (triangles[part.family] ?? 0) + part.index.length / 3;
      expect(part.position.every(Number.isFinite), building.id).toBe(true);
      expect(Math.max(...part.index.slice(0, 3000)), building.id).toBeLessThan(part.position.length / 3);
    }
  }
  const total = Object.values(triangles).reduce((a, b) => a + b, 0);
  expect(total, JSON.stringify(triangles)).toBeLessThan(150_000);
}, 60_000);

test("walls face outwards and windows sit in front of them", () => {
  const box = (y: number) => [[0, y + 1.2, 0], [0, y + 1.2, 12], [10, y + 1.2, 12], [10, y + 1.2, 0]] as [number, number, number][];
  const [low, high] = [box(0), box(6)];
  const faces = [high, ...low.map((a, i) => [a, low[(i + 1) % 4]!, high[(i + 1) % 4]!, high[i]!] as [number, number, number][])];
  const parts = cityParts({ id: "7", name: null, faces }, terrain);
  const glass = parts.find((p) => p.family === "glass")!;
  expect(glass.index.length / 6).toBeGreaterThan(4);
  for (let i = 0; i < glass.position.length / 3; i++) {
    const [x, z] = [glass.position[i * 3]!, glass.position[i * 3 + 2]!];
    expect(x < 0 || x > 10 || z < 0 || z > 12).toBe(true);
  }
});
