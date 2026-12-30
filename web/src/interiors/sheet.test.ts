import { readdirSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { Sheet } from "./sheet";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

/** Every text that is written on the picture sheet, with a pen that only takes notes. */
function written(names: string[]): string[] {
  const texts: string[] = [];
  const pen = new Proxy({} as Record<string, unknown>, {
    get: (own, key: string) => own[key] ?? (key === "fillText" ? (text: string) => texts.push(text) : key === "measureText" ? (text: string) => ({ width: text.length * 20 }) : () => {}),
  });
  const { OffscreenCanvas: real } = globalThis;
  globalThis.OffscreenCanvas = class { getContext() { return pen; } } as unknown as typeof OffscreenCanvas;
  try {
    new Sheet(1, names);
  } finally {
    globalThis.OffscreenCanvas = real;
  }
  return texts;
}

test("no number, day or hour is written indoors that no list gives", () => {
  const places: { name: string }[] = JSON.parse(read("../../../data/campus/places.json"));
  const names = places.map((p) => p.name);
  const texts = written(names);
  expect(texts.length).toBeGreaterThan(names.length + 20);
  // Names of buildings are the only writing that comes from a list. Numbers of rooms need one of their own before they come back.
  const made = texts.filter((text) => !names.includes(text));
  expect(made.filter((text) => /\d|day\b|\b(mon|tue|wed|thu|fri|sat|sun)\b|tonight|tomorrow|free|sale/i.test(text))).toEqual([]);
});

test("nothing but the picture sheet writes indoors", () => {
  const files = readdirSync(new URL(".", import.meta.url)).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
  expect(files.filter((f) => /fillText|strokeText|TextGeometry/.test(read(f)))).toEqual(["sheet.ts"]);
});
