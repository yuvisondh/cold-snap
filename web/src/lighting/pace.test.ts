import { afterEach, expect, test, vi } from "vitest";
import { Pace } from "./pace";

afterEach(() => { vi.restoreAllMocks(); });

/** Runs a page for some seconds and gives the sizes it drew at. `gap` says how many milliseconds a picture of that size takes. */
function run(seconds: number, gap: (scale: number, second: number) => number, seen?: (pace: Pace, second: number) => void): number[] {
  let clock = 0;
  vi.spyOn(performance, "now").mockImplementation(() => clock);
  const pace = new Pace(false, 2);
  const sizes: number[] = [];
  for (let scale = 0.75; clock < seconds * 1000;) {
    clock += gap(scale, clock / 1000);
    sizes.push((scale = pace.scale("auto")));
    seen?.(pace, clock / 1000);
  }
  return sizes;
}
/** What a chip needs that draws the full size in `full` ms, on a screen of 60 pictures a second. */
const chip = (full: number) => (scale: number) => Math.max(full * scale * scale, 1000 / 60);
/** How much of the last ten seconds was drawn at a size. */
const share = (sizes: number[], size: number) => sizes.slice(-300).filter((s) => s === size).length / 300;

test("a quick chip keeps the best size, a slow one gets the largest that holds 60 pictures a second", () => {
  expect(share(run(30, chip(20)), 0.75)).toBe(1);
  expect(new Set(run(30, chip(36)).slice(-60))).toEqual(new Set([0.65]));
});

test("a browser that holds the page at 30 pictures a second does not cost sharpness", () => {
  const held = (scale: number) => Math.max(chip(20)(scale), 1000 / 30);
  expect(share(run(40, held), 0.75)).toBe(1);
  // Also when the page was slow for another reason first, as while it loads.
  expect(share(run(60, (scale, second) => (second < 8 ? 70 : held(scale))), 0.75)).toBe(1);
});

test("a chip that is slow at any size stays at the smallest and is hardly ever tried with more", () => {
  const sizes = run(120, chip(100));
  expect(sizes.filter((s) => s === 0.55).length / sizes.length).toBeGreaterThan(0.85);
});

test("when the browser lets go again, the size follows the chip as before", () => {
  const sizes = run(90, (scale, second) => (second < 45 ? Math.max(chip(36)(scale), 1000 / 30) : chip(36)(scale)));
  expect(new Set(sizes.slice(-60))).toEqual(new Set([0.65]));
});

test("a machine that cannot keep up is known after half a minute, and only then", () => {
  const known = (gap: Parameters<typeof run>[1]) => {
    let since = Infinity;
    run(60, gap, (pace, second) => { if (pace.slow) since = Math.min(since, second); });
    return since;
  };
  expect(known(() => 80)).toBeGreaterThan(29);
  expect(known(() => 80)).toBeLessThan(32);
  // Slow while loading, held at 30 by the browser, or hidden for a while: all fine.
  expect(known((_, second) => (second < 25 ? 90 : 17))).toBe(Infinity);
  expect(known(() => 1000 / 30)).toBe(Infinity);
  expect(known((_, second) => (second > 30 && second < 31 ? 20_000 : 17))).toBe(Infinity);
});
