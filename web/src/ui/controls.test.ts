import { readFileSync } from "node:fs";
import { expect, test, vi } from "vitest";

// The page itself is not needed here, only what is drawn.
vi.mock("./screen", () => ({ close: () => {} }));
const { USED, WORDS } = await import("./sheets/controls");
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

test("the drawing shows every key that does something, and no other", () => {
  const moving = read("../player/controls.ts").match(/\(Key\[([A-Z]+)\]\|Arrow\\w\+\|Space\|Shift\\w\+\)/)![1]!;
  const page = read("./screen.ts").match(/const KEYS: .*?> = \{(.*)\};/)![1]!;
  const letters = [...page.matchAll(/(?:^|, )\s*"?([a-z/])"?: /g)].map((m) => m[1]!.toUpperCase());
  expect(letters.length).toBeGreaterThan(4);
  expect(Object.keys(USED).sort()).toEqual([...moving, "Shift", "Space", ...letters].sort());
});

test("a key without a colour says what it does, and all of them stand in the list for screen readers", () => {
  for (const [name, [cap, does]] of Object.entries(USED)) {
    if (!cap) expect(does, name).toBeTruthy();
    expect(WORDS.some(([keys]) => keys.split(/[ ,]+/).includes(name)), name).toBe(true);
  }
});
