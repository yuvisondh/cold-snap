import { readFileSync } from "node:fs";
import { DataTexture, NodeMaterial } from "three/webgpu";
import { texture } from "three/tsl";
import { describe, expect, it } from "vitest";
import type { GroundKind } from "../world/ground";
import { growth } from "./grass";
import { sprigSheet } from "./pictures";
import { plant, withMapped, type Plant, type TreeFile } from "./place";
import { growAll, growSprays } from "./species";

const city = JSON.parse(readFileSync(new URL("../../../data/city/trees.json", import.meta.url), "utf8")) as TreeFile;
const kinds = growAll();
const place = () => plant(city.rows.slice(0, 400), () => 3, (kind) => ({ shape: kind, height: 10, spread: 3, evergreen: false }));

describe("shapes", () => {
  it("exist for every kind in the data, in the same order", () => {
    expect([...Object.keys(kinds), "boulder"]).toEqual(city.kinds);
  });

  it("come in at least three sizes per tree", () => {
    for (const name of ["elm", "poplar", "aspen", "birch", "crabapple", "spruce", "pine"]) expect(kinds[name]!.shapes.length, name).toBeGreaterThanOrEqual(3);
  });

  it("have no broken numbers, no wood below the ground and no long stray pieces", () => {
    for (const [name, { shapes }] of Object.entries(kinds)) {
      for (const { wood, leaves, sprays, limbs } of shapes) {
        for (const list of [wood, leaves, sprays, limbs]) expect(list.every(Number.isFinite), name).toBe(true);
        let lowest = 0;
        let longest = 0;
        for (let i = 0; i < wood.length; i += 8) {
          lowest = Math.min(lowest, wood[i + 1]!, wood[i + 5]!);
          longest = Math.max(longest, Math.hypot(wood[i]! - wood[i + 4]!, wood[i + 1]! - wood[i + 5]!, wood[i + 2]! - wood[i + 6]!));
        }
        expect(lowest, name).toBeGreaterThan(-0.35);
        expect(longest, name).toBeLessThan(1.5);
      }
    }
  });

  it("stay within 60,000 triangles for a whole tree", () => {
    for (const [name, { shapes }] of Object.entries(kinds)) {
      for (const { wood, leaves, limbs } of shapes) expect((wood.length / 8 + leaves.length / 12 + (limbs.length / 12) * 12) * 2, name).toBeLessThan(60_000);
    }
  });

  it("grow the same on every visit", () => {
    const again = growAll();
    for (const name of ["elm", "spruce", "dogwood"]) expect(again[name]!.shapes[1]!.wood).toEqual(kinds[name]!.shapes[1]!.wood);
    expect(growSprays()[0]!.leaves).toEqual(growSprays()[0]!.leaves);
  });
});

describe("placement", () => {
  it("is the same on every visit", () => expect(place()).toEqual(place()));

  it("moves a guessed tree onto a mapped one instead of adding a second", () => {
    const file: TreeFile = { kinds: city.kinds, rows: [[10, 10, 0, 9, 3, 0.2]] };
    const rows = withMapped(file, { rows: [[11, 10, 2], [80, 80, 1], [90, 90, 1]] }, (x) => x < 85);
    expect(rows).toHaveLength(2);
    expect(rows[0]!.slice(0, 3)).toEqual([11, 10, city.kinds.indexOf("spruce")]);
  });
});

describe("grass", () => {
  // A road west of 0, a path from 0 to 2, a wall east of 20, lawn between.
  const kindAt = (x: number): GroundKind => (x < 0 ? "road" : x < 2 ? "path" : x < 20 ? "grass" : "building");
  const grow = (x: number, near: Plant[] = []) => growth({ ground: { kindAt } as never }, near, x, 5);
  const average = (x: number) => Array.from({ length: 200 }, (_, i) => growth({ ground: { kindAt } as never }, [], x, i * 1.7).density).reduce((a, b) => a + b) / 200;

  it("never grows on roads or in buildings", () => {
    expect(grow(-3).density).toBe(0);
    expect(grow(25).density).toBe(0);
  });

  it("is thinner beside the path and longer against the wall", () => {
    expect(average(2.2)).toBeLessThan(average(10) * 0.7);
    expect(grow(19.8).long).toBeGreaterThan(grow(10).long);
  });

  it("hardly grows under a spruce", () => {
    const spruce = { x: 10, z: 5, spread: 3, trunk: 0.2, evergreen: true } as Plant;
    expect(grow(10.5, [spruce]).density).toBeLessThan(grow(10.5).density * 0.4);
  });
});

describe("pictures of trees", () => {
  it("wait until the leaves are painted", () => {
    const picture = (size: number) => new DataTexture(new Uint8Array(size * size * 4), size, size);
    const node = texture(picture(1));
    const leaf = new NodeMaterial();
    leaf.maskNode = node.a.greaterThan(0.5) as never;
    const world = { material: () => leaf };
    expect(sprigSheet(world)).toBeNull();
    const painted = picture(4);
    node.value = painted;
    expect(sprigSheet(world)).toBe(painted);
  });
});
