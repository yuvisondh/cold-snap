import { readFileSync } from "node:fs";
import { beforeAll, expect, test, vi } from "vitest";
import { makeNav } from "../nav";
import type { Face } from "./screen";
import { STATION, spotById } from "./search";
import { fakePage, Tag } from "./page.testkit";

/** What the guide shows and says, instead of a screen. */
const shown = vi.hoisted(() => ({ face: null as unknown, said: "" }));
vi.mock("./screen", () => ({
  map: { state: {}, draw: () => {}, fit: () => {} }, open: (face: unknown) => { shown.face = face; }, say: (text: string) => { shown.said = text; },
  reshape: (change: () => void) => change(), refresh: () => (shown.face as Face | null)?.refresh?.(), showRoute: () => {},
  close: () => {}, sheet: () => {}, trouble: () => {}, view: () => {}, inWorld: () => false,
}));
const nav = makeNav(JSON.parse(readFileSync(new URL("../../../data/osm/paths.json", import.meta.url), "utf8")));
vi.mock("../nav", async (load) => ({ ...(await load<typeof import("../nav")>()), loadNav: async () => nav }));

beforeAll(() => {
  fakePage();
  // What the panels ask of a page beyond what the other tests need.
  const all = (tag: Tag, name: string): Tag[] => tag.children.flatMap((c) => (c instanceof Tag ? [...(c.tagName === name ? [c] : []), ...all(c, name)] : []));
  Object.defineProperties(Tag.prototype, {
    childNodes: { get(this: Tag) { return this.children; } },
    querySelectorAll: { value(this: Tag, name: string) { return all(this, name); } },
  });
  Object.assign(globalThis, { history: { replaceState: () => {} }, location: { pathname: "/", search: "" } });
});

const HINTS = /Steep part|Curbs not checked/;
const text = (face: unknown) => ((face as Face).body as unknown as Tag).textContent;

/** The first panel, the sheet behind it and the words for a screen reader, on the way from the station. */
async function ways(to: string, stepFree: boolean) {
  const { choose, plan } = await import("./guide");
  const { placeSheet } = await import("./sheets/place");
  const { saved, state } = await import("./state");
  saved.options = { preferIndoor: false, stepFree };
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
