import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/url\([^)]*\)|"[^"]*"/g, "");
/** Every class a style sheet speaks of. */
const classes = (path: string) => new Set([...read(path).matchAll(/\.([a-zA-Z][\w-]*)/g)].map(([, name]) => name!));

/** The switch and the quiet line are the same thing in both. The other two only count inside their own row, card or evening. */
const BOTH = ["toggle", "quiet", "first", "word"];

it("shares no class between the pages and the daily round that means something else in each", () => {
  const look = classes("./look/look.css"), round = classes("./ranked/ranked.css");
  expect([...classes("./style.css")].filter((name) => round.has(name) && !look.has(name) && !BOTH.includes(name))).toEqual([]);
});
