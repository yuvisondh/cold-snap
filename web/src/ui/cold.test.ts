import { readFileSync } from "node:fs";
import { beforeEach, beforeAll, expect, test, vi } from "vitest";
import type { Weather } from "../contracts";
import { seasonFor } from "../crowd/figures";
import { makeNav } from "../nav";
import { anew, choose, clearRoute, plan, startGuide, turnWithWeather, walker, walkForMe, wayWithRides } from "./guide";
import { fakePage, Tag } from "./page.testkit";
import type { Face } from "./screen";
import { STATION, spotById } from "./search";
import { placeSheet } from "./sheets/place";
import { saved, state, wantIndoors, wishes } from "./state";
import { isCold, isSnowy } from "./words";

const shown = vi.hoisted(() => ({ face: null as unknown, said: "" }));
vi.mock("./screen", () => ({
  map: { state: {}, draw: () => {}, fit: () => {} }, open: (face: unknown) => { shown.face = face; }, say: (text: string) => { shown.said = text; },
  reshape: (change: () => void) => change(), refresh: () => (shown.face as Face | null)?.refresh?.(), showRoute: () => {},
  close: () => {}, sheet: () => {}, trouble: () => {}, view: () => {}, inWorld: () => true,
}));
const nav = makeNav(JSON.parse(readFileSync(new URL("../../../data/osm/paths.json", import.meta.url), "utf8")));
vi.mock("../nav", async (load) => ({ ...(await load<typeof import("../nav")>()), loadNav: async () => nav }));

const sky = (feelsLike: number, precipitation: Weather["precipitation"] = "none") => ({ feelsLike, precipitation }) as Weather;
const [WINTER, CHINOOK, SUMMER] = [sky(-14, "snow"), sky(4), sky(26)];
const every = (tag: Tag): Tag[] => tag.children.flatMap((c) => (c instanceof Tag ? [c, ...every(c)] : []));
const text = (face: unknown) => ((face as Face).body as unknown as Tag).textContent;
const DC = spotById("DC")!;
const way = (preferIndoor: boolean, snow = false) => nav.route(STATION.id, DC.id, { preferIndoor, stepFree: false, snow })!;
const clicks = new WeakMap<Tag, () => void>();
const LONGER = /(\d+) min longer to stay warm\./;

beforeAll(() => {
  fakePage();
  const all = (tag: Tag, name: string) => every(tag).filter((t) => t.tagName === name);
  Object.defineProperties(Tag.prototype, {
    childNodes: { get(this: Tag) { return this.children; } },
    addEventListener: { value(this: Tag, name: string, run: () => void) { if (name === "click") clicks.set(this, run); } },
    querySelectorAll: { value(this: Tag, name: string) { return all(this, name); } },
  });
  Object.assign(globalThis, { history: { replaceState: () => {} }, location: { pathname: "/", search: "" } });
});
beforeEach(() => {
  Object.assign(walker, { walking: () => false, stopWalking: () => {}, walkTo: null });
  clearRoute();
  Object.assign(state, { world: null, weather: null, from: STATION });
  saved.options = { indoors: null, stepFree: false };
});

test("ways lead indoors in the weather that people dress for winter in, and while it snows", () => {
  for (let felt = -40; felt < 35; felt += 0.5) expect(isCold(sky(felt)), `${felt}`).toBe(["deep", "cold"].includes(seasonFor(felt)));
  expect(isCold(sky(2, "snow"))).toBe(true);
  expect([CHINOOK, SUMMER, sky(9, "rain")].some(isCold)).toBe(false);
});

test("on a cold day the way leads inside without a tap and says in one line what that costs", async () => {
  expect(way(true).seconds - way(false).seconds).toBeGreaterThan(60);
  state.weather = WINTER;
  await choose(DC);
  expect(state.route!.seconds).toBe(way(true).seconds);
  const minutes = Math.round(way(true).seconds / 60) - Math.round(way(false).seconds / 60);
  for (const words of [text(shown.face), text(await placeSheet(DC)), shown.said]) expect(LONGER.exec(words)?.[1]).toBe(String(minutes));

  for (const mild of [null, CHINOOK, SUMMER]) {
    state.weather = mild;
    await plan();
    expect(state.route!.seconds).toBe(way(false).seconds);
    for (const words of [text(shown.face), shown.said]) expect(words).not.toMatch(LONGER);
  }
});

test("a way that is no longer than the fastest says nothing about it", async () => {
  state.weather = WINTER;
  for (const to of ["TFDL", "KNA", "MSC", "ICT", "ST"]) {
    await choose(spotById(to)!);
    const [warm, fast] = [true, false].map((preferIndoor) => Math.round(nav.route(STATION.id, to, { preferIndoor, stepFree: false })!.seconds / 60));
    expect(LONGER.exec(shown.said)?.[1], to).toBe(warm! > fast! ? String(warm! - fast!) : undefined);
  }
});

test("snow on the ground slows both ways down, so that staying warm costs less", async () => {
  expect([0, 0.01, 0.02, 0.2].map((snowDepth) => isSnowy({ snowDepth }))).toEqual([false, false, true, true]);
  state.weather = { ...WINTER, snowDepth: 0.16 };
  await choose(DC);
  const [warm, fast] = [way(true, true).seconds, way(false, true).seconds];
  expect(state.route!.seconds).toBe(warm);
  expect(warm).toBeGreaterThan(way(true).seconds);
  expect(warm - fast).toBeLessThan(way(true).seconds - way(false).seconds);
  expect(LONGER.exec(shown.said)?.[1]).toBe(String(Math.round(warm / 60) - Math.round(fast / 60)));

  // It melts, and the card counts again.
  state.weather = WINTER;
  turnWithWeather();
  await vi.waitFor(() => expect(state.route?.seconds).toBe(way(true).seconds));
});

test("snow alone turns nobody round who is on the way", async () => {
  const world = { player: { x: 340, y: 0, z: -240, speed: 0 }, heightAt: () => 0, weather: CHINOOK, weatherWish: null as Weather | null, settings: {} };
  state.world = world as never;
  state.from = "here";
  await choose(DC);
  startGuide();
  const { route } = state;
  world.weatherWish = { ...CHINOOK, snowDepth: 0.05 };
  turnWithWeather();
  expect(state.route).toBe(route);
});

test("what somebody chose wins over the weather, both ways, and gives no reasons", async () => {
  const press = async (label: string) => {
    const button = every((await placeSheet(DC)).body as unknown as Tag).find((t) => t.tagName === "button" && t.textContent === label)!;
    clicks.get(button)!();
    await vi.waitFor(() => expect(state.route).not.toBeNull());
    return button.getAttribute("aria-pressed");
  };
  state.weather = WINTER;
  await choose(DC);
  expect(await press("Indoors")).toBe("false");
  expect(saved.options.indoors).toBe(false);
  expect(state.route!.seconds).toBe(way(false).seconds);
  expect(shown.said).not.toMatch(LONGER);

  // Back where the weather has it: the weather decides again.
  expect(await press("Indoors")).toBe("true");
  expect(saved.options.indoors).toBeNull();

  state.weather = SUMMER;
  await plan();
  expect(await press("Indoors")).toBe("true");
  expect(saved.options.indoors).toBe(true);
  expect(state.route!.seconds).toBe(way(true).seconds);
  expect(shown.said).not.toMatch(LONGER);
});

test("the weather somebody picks counts at once, for a way on the card and for one that is being walked", async () => {
  const player = { x: 340, y: 0, z: -240, speed: 0 };
  const world = { player, heightAt: () => 0, weather: SUMMER, weatherWish: null as Weather | null, settings: {} };
  state.world = world as never;
  state.from = "here";
  await choose(DC);
  const [fast, warm] = [false, true].map((preferIndoor) => nav.route({ x: player.x, z: player.z }, DC.id, { preferIndoor, stepFree: false }, () => 0)!.seconds);
  expect(warm).toBeGreaterThan(fast!);
  expect(state.route!.seconds).toBe(fast);
  const same = state.route;
  turnWithWeather();
  expect(state.route).toBe(same);

  world.weatherWish = WINTER;
  turnWithWeather();
  await vi.waitFor(() => expect(state.route?.seconds).toBe(warm));
  expect(text(shown.face)).toMatch(LONGER);

  // Whoever is being walked goes on being walked, on the new way.
  let walked: unknown[] | null = null;
  Object.assign(walker, { walking: () => walked !== null, stopWalking: () => { walked = null; }, walkTo: (points: unknown[]) => { walked = points; } });
  startGuide();
  walkForMe();
  const old = walked;
  const { ways } = anew;
  world.weatherWish = CHINOOK;
  turnWithWeather();
  await vi.waitFor(() => expect(anew.ways).toBe(ways + 1));
  expect(state.following).toBe(true);
  expect(state.route!.seconds).toBe(fast);
  expect(walked).not.toEqual(old);
  expect(walked).toEqual(state.route!.steps.flatMap((s) => s.points));
});

test("a race follows only what somebody chose, never the weather", async () => {
  const world = { player: { x: 0, y: 0, z: 0 }, heightAt: () => 0, weather: { ...WINTER, snowDepth: 0.2 }, weatherWish: null, settings: {} };
  state.world = world as never;
  const points = async () => (await wayWithRides(STATION.id, DC.id))!.points.length;
  expect(wishes()).toMatchObject({ preferIndoor: true, snow: true });
  const cold = await points();
  // Between these two, snow makes another way the fastest. The race keeps the one it had.
  const between = (snow: boolean) => nav.route("AB", "CHF", { preferIndoor: false, stepFree: false, snow })!.steps.flatMap((s) => s.points);
  expect(between(true)).not.toEqual(between(false));
  expect((await wayWithRides("AB", "CHF"))!.points).toEqual(between(false));
  world.weather = { ...SUMMER, snowDepth: 0 };
  expect(await points()).toBe(cold);
  wantIndoors(true);
  expect(await points()).not.toBe(cold);
});
