import { existsSync, readdirSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";
import type { Building } from "../world/buildings";
import { Terrain } from "../world/terrain";
import openings from "../../../data/osm/openings.json";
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

test("no City wall stands in a door or an indoor walk", () => {
  const near = buildings.filter((b) => b.faces.some((f) => f.some(([x, , z]) => openings.some((o) => Math.hypot(o.x - x, o.z - z) < 150))));
  const triangles: number[][] = [];
  for (const building of near) {
    for (const { position: p, normal, index } of cityParts(building, terrain)) {
      // Upright faces only: CSSH's sloping roof really does come down over its door.
      for (let i = 0; i < index.length; i += 3) if (Math.abs(normal[index[i]! * 4 + 1]!) < 40) triangles.push([0, 1, 2].flatMap((k) => [...p.subarray(index[i + k]! * 3, index[i + k]! * 3 + 3)]));
    }
  }
  const blocked = openings.filter((o) => triangles.some((t) => {
    if (Math.min(t[0]!, t[3]!, t[6]!) > o.x + 30 || Math.max(t[0]!, t[3]!, t[6]!) < o.x - 30 || Math.min(t[2]!, t[5]!, t[8]!) > o.z + 30 || Math.max(t[2]!, t[5]!, t[8]!) < o.z - 30) return false;
    // Level lines through the box, from its outer to its inner side. Some openings end below the highest of them.
    return [-0.45, 0, 0.45].some((s) => [0.2, 1.2, 2.3].filter((h) => h < o.height).some((h) => {
      const from = [o.x + o.az * s * o.width + (o.ax * o.depth) / 2.1, o.y + h, o.z - o.ax * s * o.width + (o.az * o.depth) / 2.1];
      return crosses(from, [(-o.ax * o.depth) / 1.05, 0, (-o.az * o.depth) / 1.05], t);
    }));
  }));
  expect(blocked.map((o) => o.id)).toEqual([]);
}, 60_000);

/** Whether the line from `o` to `o + d` goes through a triangle. */
function crosses(o: number[], d: number[], t: number[]): boolean {
  const minus = (a: number[], b: number[]) => a.map((v, i) => v - b[i]!);
  const cross = (a: number[], b: number[]) => [a[1]! * b[2]! - a[2]! * b[1]!, a[2]! * b[0]! - a[0]! * b[2]!, a[0]! * b[1]! - a[1]! * b[0]!];
  const dot = (a: number[], b: number[]) => a.reduce((sum, v, i) => sum + v * b[i]!, 0);
  const [a, e, f] = [t.slice(0, 3), minus(t.slice(3, 6), t.slice(0, 3)), minus(t.slice(6), t.slice(0, 3))];
  const p = cross(d, f);
  const size = dot(e, p);
  if (Math.abs(size) < 1e-9) return false;
  const s = minus(o, a);
  const q = cross(s, e);
  const [u, v, w] = [dot(s, p) / size, dot(d, q) / size, dot(f, q) / size];
  return u >= 0 && v >= 0 && u + v <= 1 && w >= 0 && w <= 1;
}
