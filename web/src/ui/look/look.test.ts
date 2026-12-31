import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

const css = readFileSync(new URL("./look.css", import.meta.url), "utf8");
const colour = (name: string): string => css.match(new RegExp(`--${name}: (#[0-9a-f]{6})`))![1]!;
const light = (hex: string): number => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string): number => { const [low, high] = [light(colour(a)), light(colour(b))].sort((x, y) => x - y) as [number, number]; return (high + 0.05) / (low + 0.05); };

test("letters reach 4.5 to 1 on every ground they may stand on", () => {
  for (const ground of ["night", "deep", "slate"]) for (const ink of ["cream", "mist", "gold", "ice", "spruce", "straw", "wrong"]) expect(contrast(ink, ground), `${ink} on ${ground}`).toBeGreaterThan(4.5);
  for (const ground of ["gold", "arch", "ice", "spruce", "cream"]) expect(contrast("night", ground), `night on ${ground}`).toBeGreaterThan(4.5);
  for (const kind of ["words", "people", "home", "making", "nature", "body"]) expect(contrast("cream", kind), `cream on ${kind}`).toBeGreaterThan(4.5);
});

test("a second button and a key stand out from the ground by their rim", () => {
  expect(contrast("cream", "night")).toBeGreaterThan(3);
  expect(contrast("frost", "night")).toBeGreaterThan(4.5);
});

test("nothing is blurred", () => {
  expect(css).not.toMatch(/backdrop-filter|blur\(/);
});
