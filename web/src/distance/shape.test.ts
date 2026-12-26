import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { Terrain } from "../world/terrain";
import { CAMPUS } from "../world/world";
import { landGeometry, meta, read, roofGeometry, treeGeometry, type Tier } from "./shape";

const file = (path: string) => {
  const bytes = readFileSync(new URL(`../../../data/${path}`, import.meta.url));
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
};
const terrain = new Terrain(new Uint16Array(file("city/terrain.bin")));
const heightAt = (x: number, z: number) => terrain.heightAt(x, z);
const build = (tier: Tier) => {
  const data = read(file(`distance/${tier}.bin`), tier);
  return { data, land: landGeometry(data, heightAt), roofs: roofGeometry(data), trees: treeGeometry(data) };
};

test("the drawn campus and the hole in the land are the same rectangle", () => {
  const [[x, z], [hx, hz]] = [meta.middle, meta.half] as [[number, number], [number, number]];
  expect([x - hx, x + hx, z - hz, z + hz]).toEqual([CAMPUS.minX, CAMPUS.maxX, CAMPUS.minZ, CAMPUS.maxZ]);
});

for (const [tier, most] of [["laptop", 150_000], ["phone", 50_000]] as const) {
  test(`${tier}: few triangles, sound numbers, all facing out`, () => {
    const parts = Object.values(build(tier)).slice(1) as ReturnType<typeof roofGeometry>[];
    let triangles = 0;
    for (const part of parts) {
      const [position, index] = [part.getAttribute("position"), part.index!];
      triangles += index.count / 3;
      expect(position.array.every(Number.isFinite)).toBe(true);
      let highest = 0;
      for (let i = 0; i < index.count; i++) highest = Math.max(highest, index.getX(i));
      expect(highest).toBe(position.count - 1);
    }
    expect(triangles).toBeLessThan(most);
    // Seen from above, ground and roofs must show their front.
    const [land, roofs] = parts as [typeof parts[0], typeof parts[0]];
    const up = land.getAttribute("normal");
    for (let i = 0; i < up.count; i++) expect(up.getY(i)).toBeGreaterThan(0);
    const [at, order, normal] = [roofs.getAttribute("position"), roofs.index!, roofs.getAttribute("normal")];
    for (let i = 0; i < order.count; i += 3) {
      const [a, b, c] = [order.getX(i), order.getX(i + 1), order.getX(i + 2)];
      const u = [at.getX(b) - at.getX(a), at.getY(b) - at.getY(a), at.getZ(b) - at.getZ(a)] as const;
      const v = [at.getX(c) - at.getX(a), at.getY(c) - at.getY(a), at.getZ(c) - at.getZ(a)] as const;
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]] as const;
      expect(n[0] * normal.getX(a) + n[1] * normal.getY(a) + n[2] * normal.getZ(a)).toBeGreaterThanOrEqual(-1e-3);
      expect(normal.getY(a)).toBeGreaterThan(-0.02);
    }
  });

  test(`${tier}: the land starts at the campus edge at the same height, tucked under it`, () => {
    const { land, data } = build(tier);
    const at = land.getAttribute("position");
    const row = data.rings.length + 1;
    for (let i = 0; i < data.spokes.length; i++) {
      const [x, y, z] = [at.getX(i * row + 1), at.getY(i * row + 1), at.getZ(i * row + 1)];
      const inside = Math.max(CAMPUS.minX - x, x - CAMPUS.maxX, CAMPUS.minZ - z, z - CAMPUS.maxZ);
      expect(Math.abs(inside)).toBeLessThan(0.01);
      expect(Math.abs(y - heightAt(x, z))).toBeLessThan(0.01);
      expect(at.getY(i * row)).toBeLessThan(heightAt(at.getX(i * row), at.getZ(i * row)) - 1);
    }
  });
}
