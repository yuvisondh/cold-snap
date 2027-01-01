import { globSync, readFileSync } from "node:fs";
import { expect, test, vi } from "vitest";
import { credits } from "./credits";
import places from "../../../data/campus/places.json";
import { COLOURS, paintLabels, widthOf, type Painter } from "./map/paint";
import { readSaved } from "./state";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

test("damaged or old settings fall back to the defaults, one by one", () => {
  const first = readSaved(null);
  expect(readSaved("{not json")).toEqual(first);
  expect(readSaved("null")).toEqual(first);
  expect(readSaved('{"sound": 7, "camera": "drone", "quality": "low", "options": {"stepFree": true}}'))
    .toEqual({ ...first, quality: "low", options: { indoors: null, stepFree: true } });
  expect(readSaved('{"options": {"indoors": false}}').options.indoors).toBe(false);
  // Settings from before the weather had a say: "on" was chosen, "off" was only never touched.
  expect(readSaved('{"options": {"preferIndoor": true}}').options.indoors).toBe(true);
  expect(readSaved('{"options": {"preferIndoor": false}}').options.indoors).toBe(null);
});

test("every asset in ASSETS.md reaches the credits, without markdown", () => {
  const list = credits(read("../../../ASSETS.md"));
  expect(list.length).toBeGreaterThan(8);
  for (const { what, source, licence } of list) {
    expect(what && source && licence).toBeTruthy();
    expect(`${what}${source}${licence}`).not.toMatch(/[`|]|\*\*/);
  }
  expect(list.some((c) => c.source.includes("OpenStreetMap") && c.licence.includes("ODbL"))).toBe(true);
});

test("the map can outline every building that has a place", () => {
  const map = JSON.parse(read("./map/campus.json")) as { campus: Record<string, string> };
  const missing = places.flatMap((p) => p.shapes).filter((id) => !map.campus[id]);
  expect(missing).toEqual([]);
});

test("from far away the map shows codes only where they fit, and more of them closer up", () => {
  const { unit, campus } = JSON.parse(read("./map/campus.json")) as { unit: number; campus: Record<string, string> };
  expect(widthOf("M10 0l-4 3 9 0-1 2z M2 0l1 1z")).toEqual([2, 15]);
  const widths = new Map(places.map((p) => {
    const sides = p.shapes.flatMap((id) => widthOf(campus[id]!));
    return [p.id, (Math.max(...sides) - Math.min(...sides)) * unit];
  }));
  vi.stubGlobal("document", {});
  vi.stubGlobal("getComputedStyle", () => ({ getPropertyValue: () => "sans-serif" }));
  const codes = (scale: number) => {
    const seen: string[] = [];
    const g = new Proxy({ measureText: (text: string) => ({ width: text.length * 9 }), fillText: (text: string) => void seen.push(text) } as Record<string, unknown>, { get: (o, key: string) => o[key] ?? (() => {}) });
    paintLabels({ g, w: 1e5, h: 1e5, c: COLOURS, scale, mini: false, width: (id: string) => widths.get(id) ?? 0, state: { selected: null }, at: (x: number, z: number) => [5e4 + x * scale, 5e4 + z * scale] } as unknown as Painter);
    return seen.filter((text) => widths.has(text));
  };
  expect(codes(0.6)).toEqual(expect.arrayContaining(["OO", "TFDL", "ICT"]));
  // The seven small residences at the western edge used to write over each other.
  expect(codes(0.6).filter((id) => /^VC/.test(id)).length).toBeLessThan(2);
  expect(codes(6).length).toBe(places.length);
  vi.unstubAllGlobals();
});

type Rgb = [number, number, number];
const rgb = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;
const light = (colour: Rgb) => {
  const [r, g, b] = colour.map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const contrast = (a: Rgb, b: Rgb) => { const [x, y] = [light(a), light(b)].sort((p, q) => q - p); return (x! + 0.05) / (y! + 0.05); };

test("the shell asks for nothing that Safari lacked before 17.4", () => {
  const files = globSync("**/*.ts", { cwd: new URL(".", import.meta.url) }).filter((file) => !file.endsWith(".test.ts"));
  expect(files.length).toBeGreaterThan(20);
  for (const file of files) expect(read(`./${file}`), file).not.toMatch(/\b(?:Map|Object)\.groupBy|withResolvers/);
});

test("codes and names on the map reach WCAG AA, and ways, people and buildings stand out from the ground", () => {
  const c = COLOURS;
  expect(contrast(rgb(c.code), rgb(c.campus))).toBeGreaterThanOrEqual(4.5);
  expect(contrast(rgb(c.ground), rgb(c.chosen))).toBeGreaterThanOrEqual(4.5);
  for (const under of [c.ground, c.city, c.road]) expect(contrast(rgb(c.name), rgb(under))).toBeGreaterThanOrEqual(4.5);
  for (const line of [c.way, c.inside, c.me, c.end, c.bus]) expect(contrast(rgb(line), rgb(c.road))).toBeGreaterThanOrEqual(3);
});
