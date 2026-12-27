import { readFileSync } from "node:fs";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import { makeNav } from "../nav";
import type { Face } from "./screen";
import { STATION, spotById } from "./search";
import { fakePage, Tag } from "./page.testkit";

/** What the guide shows and says, instead of a screen. `passing` is what the moment brings to somebody on the way. */
const shown = vi.hoisted(() => ({ face: null as unknown, passing: null as unknown, key: "", said: "" }));
vi.mock("./screen", () => ({
  map: { state: {}, draw: () => {}, fit: () => {} }, open: (face: unknown) => { shown.face = face; }, say: (text: string) => { shown.said = text; },
  reshape: (change: () => void) => change(), refresh: () => (shown.face as Face | null)?.refresh?.(), showRoute: () => {},
  close: () => {}, sheet: () => {}, trouble: () => {}, view: () => {}, inWorld: () => true, opened: () => null,
  bring: (key: string, make?: () => unknown) => { if (key !== shown.key) shown.passing = make?.() ?? null; shown.key = key; },
}));
vi.mock("./race", () => ({ openToday: () => {}, raceFace: () => null }));
vi.mock("../weather/live", () => ({ liveWeather: async () => ({ weather: { feelsLike: 15, precipitation: "none" } }) }));
vi.mock("../transit", () => ({ nextDepartures: () => [], stopsNear: () => [], vehiclesAt: () => [], watchLive: () => {} }));
const nav = makeNav(JSON.parse(readFileSync(new URL("../../../data/osm/paths.json", import.meta.url), "utf8")));
vi.mock("../nav", async (load) => ({ ...(await load<typeof import("../nav")>()), loadNav: async () => nav }));

beforeAll(() => {
  fakePage();
  // What the panels ask of a page beyond what the other tests need.
  const all = (tag: Tag, name: string): Tag[] => tag.children.flatMap((c) => (c instanceof Tag ? [...(c.tagName === name ? [c] : []), ...all(c, name)] : []));
  const every = (tag: Tag): Tag[] => tag.children.flatMap((c) => (c instanceof Tag ? [c, ...every(c)] : []));
  Object.defineProperties(Tag.prototype, {
    childNodes: { get(this: Tag) { return this.children; } },
    querySelectorAll: { value(this: Tag, name: string) { return all(this, name); } },
    remove: { value(this: Tag) { const body = (shown.passing as Face).body as unknown as Tag; for (const tag of [body, ...every(body)]) tag.children = tag.children.filter((c) => c !== this); } },
    querySelector: { value(this: Tag, name: string) { return every(this).find((t) => `${t.className} ${t.getAttribute("class") ?? ""}`.split(" ").includes(name.replace(/^.*\./, ""))) ?? null; } },
  });
  Object.assign(globalThis, { history: { replaceState: () => {} }, location: { pathname: "/", search: "" } });
});

const HINTS = /Steep part|Curbs not checked/;
const text = (face: unknown) => ((face as Face | null)?.body as unknown as Tag | undefined)?.textContent ?? "";

/** The first panel, the sheet behind it and the words for a screen reader, on the way from the station. */
async function ways(to: string, stepFree: boolean) {
  const { choose, plan } = await import("./guide");
  const { placeSheet } = await import("./sheets/place");
  const { saved, state } = await import("./state");
  saved.options = { indoors: null, stepFree };
  state.from = STATION;
  const spot = spotById(to)!;
  await choose(spot);
  const panel = text(shown.face);
  const sheet = text(await placeSheet(spot));
  await plan();
  return { route: state.route!, panel, sheet, said: shown.said };
}

test("a step-free way says at once what it cannot promise, in all three places", async () => {
  const { route, panel, sheet, said } = await ways("ICT", true);
  expect([route.steps.some((s) => s.steep), route.curbs]).toEqual([true, true]);
  for (const words of [panel, sheet, said]) expect(words).toContain("Steep part. Curbs not checked.");
  // Before the button that sets off, not behind it.
  expect(panel.indexOf("Steep part.")).toBeLessThan(panel.indexOf("Go"));
  expect(sheet.indexOf("Steep part.")).toBeLessThan(sheet.indexOf("Go"));
});

test("a step that is steep and not checked on site says both", async () => {
  const { route, sheet } = await ways("GR", true);
  expect(route.steps.some((s) => s.steep && s.unsure)).toBe(true);
  expect(sheet).toContain("Steep part. Not checked on site");
});

test("the same way without that wish says nothing of it", async () => {
  const { panel, sheet, said } = await ways("ICT", false);
  for (const words of [panel, sheet, said]) expect(words).not.toMatch(HINTS);
  expect(said).toMatch(/^Information and Communication Technology\. \d+ min, [\d.]+ k?m\.$/);
});

afterEach(() => { vi.useRealTimers(); });

/** Somebody sets off, loses the way and gets another one. Answers what shows before that, after it, and once they have walked on. */
async function stray(stepFree: boolean) {
  vi.useFakeTimers();
  Object.assign(document, { hidden: false, body: { dataset: {} }, getElementById: () => ({ addEventListener: () => {} }) });
  vi.stubGlobal("window", globalThis);
  const guide = await import("./guide");
  const { startAmbient } = await import("./ambient");
  const { saved, state } = await import("./state");
  saved.options = { indoors: null, stepFree };
  const player = { x: 340, y: 0, z: -240, speed: 0 };
  state.world = { player, heightAt: () => 0, teleport: null, camera: { matrixWorld: { elements: Array(16).fill(1) } }, time: 0 } as never;
  state.from = "here";
  let offRoute = false;
  guide.walker.progress = () => ({ along: 0, left: 500, secondsLeft: 400, step: 0, offRoute, arrived: false, next: { metres: 100 } });
  await guide.choose(spotById("GS")!);
  guide.startGuide();
  startAmbient();
  await vi.advanceTimersByTimeAsync(1000);
  const before = text(shown.passing);
  offRoute = true;
  await vi.advanceTimersByTimeAsync(3000);
  const lost = text(shown.passing);
  await vi.advanceTimersByTimeAsync(3500);
  offRoute = false;
  await vi.advanceTimersByTimeAsync(1000);
  const { said } = shown;
  const after = text(shown.passing);
  // Whoever stands still has all the time they need to read it.
  await vi.advanceTimersByTimeAsync(20_000);
  const later = text(shown.passing);
  player.speed = 5;
  await vi.advanceTimersByTimeAsync(9000);
  const gone = text(shown.passing);
  guide.clearRoute();
  vi.clearAllTimers();
  return { before, lost, after, later, gone, said };
}

test("whoever strays sees the hints of the new way, until they have walked a little of it", async () => {
  const { before, lost, after, later, gone, said } = await stray(true);
  // Before Go they were told about the first way.
  expect(before).not.toMatch(HINTS);
  expect(lost).toContain("Back this way");
  for (const words of [after, later, said]) expect(words).toContain("Steep part. Curbs not checked.");
  expect(gone).not.toMatch(HINTS);
  expect(gone).toMatch(/\d+ min/);
});

test("whoever strays without that wish sees no hints", async () => {
  const { lost, ...rest } = await stray(false);
  expect(lost).toContain("Back this way");
  for (const words of Object.values(rest)) expect(words).not.toMatch(HINTS);
});
