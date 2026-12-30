import { readdirSync, readFileSync, statSync } from "node:fs";
import { Color, DataArrayTexture, DataTexture } from "three/webgpu";
import { float, texture, vec2, vec4 } from "three/tsl";
import { expect, test } from "vitest";
import { createLibrary, FAMILIES, LOOKS } from ".";
import { Terrain } from "../world/terrain";
import { groundMaterial } from "./ground";
import { box, courts, half, heightReader, laneMap, sink } from "./maps";
import { coverageMips, LAYERS } from "./textures";

const picture = () => texture(new DataTexture(new Uint8Array(4), 1, 1));
const depth = Object.keys(LAYERS).length;
const layers = texture(new DataArrayTexture(new Uint8Array(4 * depth), 1, 1, depth));
const textures = { layers, leaves: picture(), cover: picture(), around: picture(), across: picture(), lanes: picture() };
const rect = { minX: 0, maxX: 8, minZ: 0, maxZ: 8 };
const library = createLibrary(textures, true, (tex) => groundMaterial(tex, textures, rect, true));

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

test("walls, ceilings and floor tiles of rooms share one shader and pipeline, which nothing outdoors uses", () => {
  const state = ({ colorNode, maskNode, side, transparent, polygonOffset }: ReturnType<typeof library>) => ({ colorNode, maskNode, side, transparent, polygonOffset });
  for (const family of ["wallpaint", "floortile"]) {
    expect(FAMILIES).toContain(family);
    expect(state(library(`${family}#vertex`)), family).toEqual(state(library("ceiling#vertex")));
  }
  const shader = library("ceiling").colorNode;
  const others = FAMILIES.filter((family) => LOOKS[family]?.kind !== "room");
  for (const family of others) expect(library(family).colorNode, family).not.toBe(shader);
  expect(library("floortile#8f6d55").color.getHex()).toBe(0x8f6d55);
});

test("only three looks are made for rooms, and the older ones keep their numbers", () => {
  const even = Object.keys(LOOKS).filter((family) => LOOKS[family]!.kind === "room");
  expect(even.sort()).toEqual(["ceiling", "floortile", "wallpaint"]);
  for (const family of even) expect(LOOKS[family]!.blotch + LOOKS[family]!.streak, family).toBe(0);
  // Outdoors `tile` clads walls and `paint` marks the ground.
  expect(LOOKS["tile"]!.units).toEqual([0.2, 0.1, 0.004, 0]);
  expect(LOOKS["paint"]!.kind).toBe("paint");
  const [width, height, joint] = LOOKS["floortile"]!.units!;
  expect([width, height]).toEqual([0.3, 0.3]);
  expect(joint).toBeLessThanOrEqual(0.003);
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
  const dry = float(0.5);
  expect(library("grass").with({ dry }).dryNode).toBe(dry);
  expect(library("grass").dryNode).toBeNull();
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

test("wheel tracks follow mapped lanes and leave open lots alone", () => {
  // One metre per cell; a two-lane road along z at x = 16, 24 m long, in a wide lot.
  const area = { minX: 0, maxX: 32, minZ: 0, maxZ: 32 };
  const map = laneMap([{ kind: "residential", points: [[16, 4], [16, 28]] }], () => 0, area, 32, 32);
  const at = (x: number, z: number) => ({ across: (map[(z * 32 + x) * 4]! - 128) / 12, use: map[(z * 32 + x) * 4 + 1]! / 255 });
  expect(Math.abs(at(17, 16).across)).toBeCloseTo(1.5, 1);
  expect(at(14, 16).across).toBeCloseTo(-at(17, 16).across, 1);
  expect(at(17, 16).use).toBe(1);
  expect(at(25, 16).use).toBe(0);
  expect(at(16, 1).use).toBe(0);
  // A single lane runs in the middle of its line instead of beside it.
  const single = laneMap([{ kind: "service", points: [[16.5, 0], [16.5, 32]] }], () => 0, area, 32, 32);
  expect((single[(16 * 32 + 16) * 4]! - 128) / 12).toBeCloseTo(1.75, 1);
});

test("water runs down along the road, whichever way it was drawn", () => {
  const area = { minX: 0, maxX: 32, minZ: 0, maxZ: 32 };
  const down = (x: number, z: number) => 5 - z * 0.03 + x * 0;
  const flow = (points: [number, number][], heightAt: (x: number, z: number) => number) => {
    const map = laneMap([{ kind: "residential", points }], heightAt, area, 32, 32);
    return [2, 3].map((c) => (map[(16 * 32 + 17) * 4 + c]! - 128) / 127);
  };
  for (const points of [[[16, 4], [16, 28]], [[16, 28], [16, 4]]] as [number, number][][]) {
    const [x, z] = flow(points, down) as [number, number];
    expect(x).toBeCloseTo(0, 1);
    expect(z).toBeGreaterThan(0.6);
  }
  expect(flow([[16, 4], [16, 28]], () => 5)).toEqual([0, 0]);
});

test("the ground dips only next to a drain", () => {
  const plane = new Float32Array(25);
  sink(plane, 5, 5, [[2, 1.5], [0, 4], [-9, 40]]);
  expect(plane[1 * 5 + 2]).toBeCloseTo(30);
  expect(plane[2 * 5 + 2]).toBeCloseTo(30);
  expect(plane[4 * 5]).toBeCloseTo(60);
  expect(plane.reduce((sum, v) => sum + v)).toBeCloseTo(120);
});

test("texture files fit the download limits", () => {
  for (const [tier, limit] of [["laptop", 8e6], ["phone", 3e6]] as const) {
    const folder = new URL(`textures/${tier}/`, import.meta.url);
    const files = readdirSync(folder);
    for (const name of [...Object.keys(LAYERS), "leaves"]) expect(files).toContain(`${name}.webp`);
    expect(files.reduce((sum, file) => sum + statSync(new URL(file, folder)).size, 0)).toBeLessThan(limit);
  }
});

test("the worker reads the same heights as the terrain", () => {
  const { buffer, byteOffset, byteLength } = readFileSync(new URL("../../../data/city/terrain.bin", import.meta.url));
  const samples = new Uint16Array(buffer.slice(byteOffset, byteOffset + byteLength) as ArrayBuffer);
  const [terrain, heightAt] = [new Terrain(samples), heightReader(samples)];
  for (const [x, z] of [[0, 0], [-1249.3, -749.9], [59.7, -22.1], [-2000, 900], [599, 847.5]] as const) expect(heightAt(x, z)).toBeCloseTo(terrain.heightAt(x, z), 9);
});

test("halving a picture keeps its mean", () => {
  const data = Uint8Array.from({ length: 4 * 4 * 4 }, (_, i) => (i % 4 === 0 ? (i >> 2) * 4 : 40));
  const small = half(data, 4, 4);
  expect([small.width, small.height, small.data.length]).toEqual([2, 2, 16]);
  expect([...small.data.filter((_, i) => i % 4 === 0)]).toEqual([10, 18, 42, 50]);
  expect(small.data[1]).toBe(40);
});

test.each([0, 10, 20, 30, 45])("a court turned by %i degrees has one direction, along its walls, and a narrow walk keeps its own", (degrees) => {
  const size = 48;
  const turn = (degrees / 180) * Math.PI;
  const paved = new Uint8Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const [dx, dy] = [x - 24, y - 24];
      const [along, over] = [dx * Math.cos(turn) + dy * Math.sin(turn), dy * Math.cos(turn) - dx * Math.sin(turn)];
      // Soft edges about a cell wide, as in the real map.
      paved[y * size + x] = 255 * Math.min(Math.max(12.5 - Math.abs(along), 0), Math.max(7.5 - Math.abs(over), 0), 1);
      if (y === 1) paved[y * size + x] = 255;
    }
  }
  const angle = courts(new Uint8Array(size * size).fill(77), paved, size, size);
  const inside = [[24, 24], [15, 19], [33, 29], [24, 30]].map(([x, y]) => angle[y! * size + x!]!);
  expect(new Set(inside).size).toBe(1);
  // 256 steps for a half turn; a quarter turn makes no difference.
  const off = (((inside[0]! / 256) * 180 - degrees + 45 + 180) % 90) - 45;
  expect(Math.abs(off)).toBeLessThan(2);
  // A cell whose middle lies just under the wall still holds the last strip of paving.
  const [x, y] = [24 - 8.5 * Math.sin(turn), 24 + 8.5 * Math.cos(turn)].map(Math.round) as [number, number];
  expect(paved[y * size + x]).toBeLessThan(20);
  expect(angle[y * size + x]).toBe(inside[0]);
  expect(angle[size + 24]).toBe(77);
});
