import { readdirSync, readFileSync, statSync } from "node:fs";
import { Color, DataArrayTexture, DataTexture } from "three/webgpu";
import { vec2, vec4 } from "three/tsl";
import { expect, test } from "vitest";
import { createLibrary, FAMILIES, LOOKS } from ".";
import { box, distanceInside, groundMaterial } from "./ground";
import { sampler } from "./surface";
import { coverageMips, LAYERS } from "./textures";

const picture = () => new DataTexture(new Uint8Array(4), 1, 1);
const layers = new DataArrayTexture(new Uint8Array(4 * Object.keys(LAYERS).length), 1, 1, Object.keys(LAYERS).length);
const rect = { minX: 0, maxX: 8, minZ: 0, maxZ: 8 };
const library = createLibrary({ layers, leaves: picture() }, true, () =>
  groundMaterial(sampler(layers), { cover: picture(), around: picture(), across: picture() }, rect, true).material);

const rules = readFileSync(new URL("../../../CLAUDE.md", import.meta.url), "utf8");
const promised = rules.match(/Families: `([^`]+)`/)![1]!.split(" ");

test("every family in CLAUDE.md has a material", () => {
  expect(promised.length).toBeGreaterThan(20);
  for (const family of [...promised, ...FAMILIES]) expect(library(family).isMaterial, family).toBe(true);
});

test("unknown names fail loudly", () => {
  expect(() => library("marble")).toThrow(/Unknown material family "marble"/);
  expect(() => library("brick#red")).toThrow(/Bad colour/);
  expect(() => library("")).toThrow();
});

test("the same name gives the same object, and tints share one shader", () => {
  expect(library("brick#8a5a44")).toBe(library("brick#8a5a44"));
  expect(library("brick#8a5a44")).not.toBe(library("brick#aa5a44"));
  expect(library("brick#8a5a44").colorNode).toBe(library("paving#vertex").colorNode);
  expect(library("metal#c8102e").color.getHex()).toBe(0xc8102e);
  expect(library("brick").color.getHex()).toBe(LOOKS["brick"]!.colour);
});

test("there are fewer than 25 shader programs", () => {
  const graphs = new Set(FAMILIES.map((family) => {
    const { colorNode, maskNode } = library(family);
    return `${colorNode!.id} ${maskNode?.id}`;
  }));
  expect(graphs.size).toBeLessThan(25);
});

test("base colours stay between fresh asphalt and fresh snow", () => {
  for (const [family, { colour, edge }] of Object.entries(LOOKS)) {
    for (const hex of [colour, edge ?? colour]) {
      const { r, g, b } = new Color(hex);
      const light = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      expect(light, family).toBeGreaterThan(0.03);
      expect(light, family).toBeLessThan(0.8);
    }
  }
});

test("clones read their own nodes and keep the family's numbers", () => {
  const [uv, wear, leaf] = [vec2(0), vec4(1, 0, 0, 0), vec4(1)];
  const copy = library("leaf").with({ uv, wear });
  expect(copy.uvNode).toBe(uv);
  expect(copy.wearNode).toBe(wear);
  expect(copy.maskNode).not.toBe(library("leaf").maskNode);
  expect(library("leaf").with({ leaf }).leafNode).toBe(leaf);
  expect(library("brick").clone().a.toArray()).toEqual(library("brick").a.toArray());
});

test("shrunken leaf pictures keep their share of solid pixels", () => {
  const [w, h] = [128, 64];
  const data = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) data[i * 4 + 3] = (i * 7919) % 10 < 3 ? 255 : 0;
  const share = (level: { data: Uint8Array }) => { let n = 0; for (let i = 3; i < level.data.length; i += 4) n += level.data[i]! > 127 ? 1 : 0; return n / (level.data.length / 4); };
  const mips = coverageMips(data, w, h);
  expect(mips.at(-1)!.width).toBe(4);
  for (const level of mips.slice(0, 4)) expect(share(level)).toBeCloseTo(0.3, 0);
  expect(Math.abs(share(mips[2]!) - 0.3)).toBeLessThan(0.12);
});

test("blurring keeps a flat field flat and spreads a point", () => {
  const flat = new Float32Array(64).fill(3);
  box(flat, 8, 8, 1);
  for (const value of flat) expect(value).toBeCloseTo(3, 5);
  const point = new Float32Array(64);
  point[27] = 9;
  box(point, 8, 8, 1);
  expect(point[27]).toBeCloseTo(1, 5);
  expect(point[18]).toBeCloseTo(1, 5);
  expect(point[0]).toBeCloseTo(0, 5);
});

test("road depth is measured from the nearest edge", () => {
  const inside = (i: number) => i % 9 > 0 && i % 9 < 8 && i > 8 && i < 72;
  const far = distanceInside(81, 9, inside, 0.5);
  expect(far[0]).toBe(0);
  expect(far[4 * 9 + 1]).toBeCloseTo(0.5, 5);
  expect(far[4 * 9 + 4]).toBeCloseTo(2, 5);
});

test("texture files fit the download limits", () => {
  for (const [tier, limit] of [["laptop", 8e6], ["phone", 3e6]] as const) {
    const folder = new URL(`textures/${tier}/`, import.meta.url);
    const files = readdirSync(folder);
    for (const name of [...Object.keys(LAYERS), "leaves"]) expect(files).toContain(`${name}.webp`);
    expect(files.reduce((sum, file) => sum + statSync(new URL(file, folder)).size, 0)).toBeLessThan(limit);
  }
});
