import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { credits } from "./credits";
import places from "../../../data/campus/places.json";
import { readSaved } from "./state";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

test("damaged or old settings fall back to the defaults, one by one", () => {
  const first = readSaved(null);
  expect(readSaved("{not json")).toEqual(first);
  expect(readSaved("null")).toEqual(first);
  expect(readSaved('{"sound": 7, "camera": "drone", "quality": "low", "options": {"stepFree": true}}'))
    .toEqual({ ...first, quality: "low", options: { preferIndoor: false, stepFree: true } });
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

test("the page stays readable: text colours reach WCAG AA on their plates", () => {
  const css = read("./style.css");
  const block = (start: string) => css.slice(css.indexOf(start), css.indexOf("}", css.indexOf(start)));
  const colour = (text: string, name: string) => text.match(new RegExp(`--${name}: (#[0-9a-f]{6})`))![1]!;
  const light = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const contrast = (a: string, b: string) => { const [x, y] = [light(a), light(b)].sort((p, q) => q - p); return (x! + 0.05) / (y! + 0.05); };
  const day = block(":root {"), night = block('[data-theme="night"] {');
  for (const theme of [day, night]) {
    const pairs = [["ink", "plate"], ["ink", "field"], ["mute", "plate"], ["mute", "field"], ["accent", "plate"], ["live", "plate"], ["on-accent", "accent"]];
    for (const [text, plate] of pairs) expect(contrast(colour(theme, text!), colour(theme, plate!)), `${text} on ${plate}`).toBeGreaterThanOrEqual(4.5);
    for (const plate of ["outside", "inside"]) expect(contrast("#ffffff", colour(theme, plate)), `white on ${plate}`).toBeGreaterThanOrEqual(4.5);
  }
  expect(contrast(colour(day, "ember"), colour(day, "black"))).toBeGreaterThanOrEqual(4.5);
  expect(contrast(colour(day, "black-mute"), colour(day, "black"))).toBeGreaterThanOrEqual(4.5);
});
