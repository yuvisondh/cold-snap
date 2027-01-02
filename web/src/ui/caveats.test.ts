import { readFileSync } from "node:fs";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import { makeNav, type PathsFile } from "../nav";
import type { Face } from "./screen";
import { STATION, spotById } from "./search";
import { fakePage, Tag } from "./page.testkit";

/** What the guide shows and says, instead of a screen. `passing` is what the moment brings to somebody on the way, `held` what they opened themselves. */
const shown = vi.hoisted(() => ({ face: null as unknown, passing: null as unknown, held: null as unknown, key: "", said: "", trouble: "" }));
vi.mock("./screen", () => ({
  map: { state: {}, draw: () => {}, fit: () => {} }, open: (face: unknown) => { shown.face = face; }, say: (text: string) => { shown.said = text; void import("./voice").then(({ say }) => say(text)); },
  reshape: (change: () => void) => change(), refresh: () => (shown.face as Face | null)?.refresh?.(), showRoute: () => {},
  close: () => {}, sheet: () => {}, trouble: (text: string) => { shown.trouble = text; }, view: () => {}, inWorld: () => true, inMap: () => false, inStart: () => false, explore: () => {}, opened: () => shown.held, pauseFace: () => null, moved: () => {},
  bring: (key: string, make?: () => unknown) => { if (key !== shown.key) shown.passing = make?.() ?? null; shown.key = key; },
}));
vi.mock("../weather/live", () => ({ liveWeather: async () => ({ weather: { feelsLike: 15, precipitation: "none" }, state: "typical", source: "", at: 0 }) }));
vi.mock("../transit", () => ({ nextDepartures: () => [], stopsNear: () => [], vehiclesAt: () => [], watchLive: () => {}, alertsNow: () => [], liveAge: () => null, stops: [], validTo: "2099-01-01" }));
const paths: PathsFile = JSON.parse(readFileSync(new URL("../../../data/osm/paths.json", import.meta.url), "utf8"));
// The map has hardly any steps at doors. Here the Grounds Building has one at every door.
for (const door of paths.places.GR!.entrances) door.step = 8;
// It has no rooms either. These two are invented: one at the end of a corridor, and one whose door nobody knows.
const hall = paths.edges.findLast((e) => e.in === "ICT" && e.kind === "indoor")!.b;
const spot = { node: hall, kind: "inside" as const, wall: [0, 0] as [number, number], facing: 0 };
paths.places["ICT 9901"] = { floor: "1", entrances: [spot] };
paths.places["ICT 9902"] = { floor: "1", door: false, entrances: [spot] };
const nav = makeNav(paths);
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

const HINTS = /Steep part|Step at the door|Door not checked|Curbs not checked/;
const text = (face: unknown) => ((face as Face | null)?.body as unknown as Tag | undefined)?.textContent ?? "";

/** The first panel, the sheet behind it and the words for a screen reader, on the way from the station. */
async function ways(to: string, stepFree: boolean, room: string | null = null) {
  const { choose, plan } = await import("./guide");
  const { placeSheet } = await import("./sheets/place");
  const { saved, state } = await import("./state");
  saved.options = { indoors: null, stepFree };
  state.from = STATION;
  const spot = spotById(to)!;
  await choose(spot, room);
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

test("a way to a building whose doors all have a step says so in all three places", async () => {
  const { route, panel, sheet, said } = await ways("GR", true);
  expect(route.doorstep).toBe(true);
  for (const words of [panel, sheet, said]) expect(words).toContain("Step at the door.");
});

test("a step-free way to a door that nobody has checked says so before Go, in all three places", async () => {
  const { route, panel, sheet, said } = await ways("EEEL", true);
  expect(route.steps.at(-1)!.unsure).toBe(true);
  for (const words of [panel, sheet, said]) expect(words).toContain("Door not checked.");
  expect(panel.indexOf("Door not checked.")).toBeLessThan(panel.indexOf("Go"));
  expect(sheet.indexOf("Door not checked.")).toBeLessThan(sheet.indexOf("Go"));
  // Every door on this one is on the map.
  const known = await ways("ICT", true);
  for (const words of [known.panel, known.sheet, known.said]) expect(words).not.toContain("Door not checked.");
});

test("whoever takes stairs reads of an unchecked door in the list of steps only", async () => {
  const { route, panel, sheet, said } = await ways("EEEL", false);
  expect(route.steps.at(-1)!.unsure).toBe(true);
  for (const words of [panel, sheet, said]) expect(words).not.toMatch(HINTS);
  expect(sheet).toContain("Not checked on site");
});

test("a step that is steep and not checked on site says both", async () => {
  const { route, sheet } = await ways("GR", true);
  expect(route.steps.some((s) => s.steep && s.unsure)).toBe(true);
  expect(sheet).toContain("Steep part. Not checked on site");
  // How far stands beside each step, once.
  expect(sheet).toMatch(/Walk (north|south|east|west)/);
  expect(sheet).not.toMatch(/Walk \d/);
});

test("a building behind a steep ramp gets its way drawn with the ramp named, one behind steps gets none", async () => {
  // An invented ramp at every door of Family Housing Block D.
  const ramps = paths.places.VCD!.entrances.flatMap(({ node }) => paths.edges.filter((e) => e.a === node || e.b === node));
  for (const e of ramps) Object.assign(e, { noWheels: true, ramp: 11.5 });
  const { route, panel, sheet, said } = await ways("VCD", true);
  expect(route.ramp).toBe(11.5);
  for (const words of [panel, sheet, said]) expect(words).toContain("Only a steep ramp avoids stairs.");
  expect(panel.indexOf("steep ramp")).toBeLessThan(panel.indexOf("Go"));
  expect(sheet).toMatch(/Family Housing Block D, (up|down|over) a steep ramp/);
  for (const e of ramps) delete e.ramp;
  const none = await ways("VCD", true);
  expect(none.route).toBeNull();
  expect(none.said).toBe("No way without stairs is known.");
});

test("the same way without that wish says nothing of it", async () => {
  const { panel, sheet, said } = await ways("ICT", false);
  for (const words of [panel, sheet, said]) expect(words).not.toMatch(HINTS);
  expect(said).toMatch(/^Information and Communication Technology\. \d+ min, [\d.]+ k?m\.$/);
});

test("the way to a room that we know ends at its door, and card, sheet and voice name it", async () => {
  const { route, panel, sheet, said } = await ways("ICT", false, "9901");
  expect(route.steps.at(-1)!.text).toMatch(/ICT 9901$/);
  expect(route.steps.at(-1)!.points.at(-1)).toMatchObject({ x: nav.nodes[hall]!.x, z: nav.nodes[hall]!.z });
  for (const words of [panel, sheet]) expect(words).toContain("Information and Communication Technology, floor 1");
  expect(said).toMatch(/^Information and Communication Technology, 9901, floor 1\. /);
  for (const words of [panel, sheet, said]) expect(words).not.toContain("The way ends");
});

test("without a known door the card says in few words where the way ends, sheet and voice say why", async () => {
  const { panel, sheet, said } = await ways("ICT", false, "9902");
  expect(panel).toContain("The way ends on floor 1.");
  expect(panel).not.toContain("This door");
  for (const words of [sheet, said]) expect(words).toContain("This door is not on the map yet. The way ends on floor 1.");
});

test("a room that we do not know is no title: the card is that of its building, and says so", async () => {
  const { route, panel, sheet, said } = await ways("ICT", false, "8801");
  expect(route.steps.at(-1)!.text).not.toContain("8801");
  expect(panel).toMatch(/^Information and Communication Technology\d+ minRoom 8801 is not mapped\./);
  expect(said).toMatch(/^Information and Communication Technology\. Room 8801 is not mapped\. \d+ min/);
  for (const words of [panel, sheet, said]) expect(words).not.toMatch(/ICT 8801|The way ends/);
  // The sheet has a Go of its own.
  expect(sheet.indexOf("Room 8801 is not mapped.")).toBeLessThan(sheet.indexOf("Go"));
  expect(sheet).toContain("Room 8801 is not mapped.");
});

test("while the way out of a room is looked for, card and sheet say so, and who asks in between only makes it begin again", async () => {
  const { choose } = await import("./guide"), { placeSheet } = await import("./sheets/place"), { state } = await import("./state");
  const ict = spotById("ICT")!, answers: ((found: "open" | "closed" | null) => void)[] = [];
  const ready = vi.spyOn(nav, "ready").mockImplementation(() => new Promise((answer) => answers.push(answer)));
  state.from = STATION;
  const done = choose(ict);
  await vi.waitFor(() => expect(answers).toHaveLength(1));
  for (const words of [text(shown.face), text(await placeSheet(ict))]) expect(words).toContain("Finding the way.");
  // Nobody can set off on a way that is not there yet.
  expect(text(shown.face)).not.toContain("Go");
  answers[0]!(null);
  await vi.waitFor(() => expect(answers).toHaveLength(2));
  answers[1]!("open");
  await done;
  ready.mockRestore();
  expect(state.route).not.toBeNull();
  for (const words of [text(shown.face), text(await placeSheet(ict))]) expect(words).not.toContain("Finding the way.");
  expect(text(shown.face)).toContain("Go");
});

test("a room whose way out nobody knows says so on foot, and without stairs it offers the stairs", async () => {
  const { choose } = await import("./guide"), { saved, state } = await import("./state");
  const spies = [vi.spyOn(nav, "ready").mockResolvedValue("closed"), vi.spyOn(nav, "route").mockReturnValue(null)];
  const said = async (stepFree: boolean) => { saved.options = { indoors: null, stepFree }; await choose(spotById("ICT")!); return [state.problem!.text, state.problem!.fix]; };
  expect(await said(false)).toEqual(["The way out of this room is not on the map yet.", "From station"]);
  expect(await said(true)).toEqual(["No way without stairs is known.", "Allow stairs"]);
  spies[0]!.mockResolvedValue("open" as never);
  expect(await said(false)).toEqual(["No path from here is known.", "From station"]);
  for (const spy of spies) spy.mockRestore();
});

test("a way begins exactly where `ready` looked round, for the same wishes, though somebody walks on meanwhile", async () => {
  const guide = await import("./guide"), { saved, state } = await import("./state");
  vi.stubGlobal("window", globalThis);
  vi.stubGlobal("requestAnimationFrame", (draw: () => void) => setTimeout(draw));
  const player = { x: 340, y: 0, z: -240 }, route = nav.route.bind(nav), heights: number[] = [];
  let looked = "";
  const spies = [
    vi.spyOn(nav, "ready").mockImplementation(async (from, { stepFree }) => {
      looked = JSON.stringify([from, stepFree]);
      // Up a flight of stairs, and the switch turned.
      Object.assign(player, { x: player.x + 1, y: player.y + 4 });
      saved.options = { indoors: null, stepFree: !stepFree };
      return "open";
    }),
    vi.spyOn(nav, "route").mockImplementation((from, to, wish, heightAt) => {
      if (typeof from === "object") expect(JSON.stringify([from, wish.stepFree]), String(to)).toBe(looked);
      return route(from, to, wish, heightAt);
    }),
  ];
  state.world = { player, heightAt: () => 0, buildings: [], terrain: { heightAt: () => 0 }, indoor: null, teleport: null } as never;
  state.from = "here";
  guide.walker.followFloor = (_, start) => { heights.push(start); return []; };
  await guide.choose(spotById("ICT")!);
  expect(heights).toEqual([0]);
  expect(await guide.secondsTo(spotById("ICT")!, "", { ...player })).toBeGreaterThan(0);
  for (const from of ["here", spotById("SS")!] as const) {
    state.from = from;
    const boxes = ["SS", "ICT"].map((to) => ({ dataset: { to }, isConnected: true, textContent: "" }));
    guide.showTimes({ querySelectorAll: () => boxes } as never, 0);
    await vi.waitFor(() => expect(boxes.every((b) => b.textContent)).toBe(true));
  }
  for (const spy of spies) spy.mockRestore();
  guide.walker.followFloor = () => [];
  saved.options = { indoors: null, stepFree: false };
  state.world = null;
  state.from = STATION;
  guide.clearRoute();
});

test("the lift to a room says the floor by its name, where its height alone would count wrong", async () => {
  const guide = await import("./guide"), { state } = await import("./state");
  await ways("ICT", false);
  // Eight floors that are lower than others: 25.5 m are counted as six.
  let end = 0;
  guide.walker.followFloor = (route) => {
    end = route.steps.at(-1)!.points.at(-1)!.y;
    route.steps[0]!.text = "Take the elevator up 6 floors";
    return [{ step: 0, x: 0, z: 0, from: end - 25.5, to: end }];
  };
  state.world = { player: { x: 340, y: 0, z: -240 }, heightAt: () => 0, buildings: [], terrain: { heightAt: () => 0 }, indoor: null, teleport: null } as never;
  const first = async (room: string) => { await guide.choose(spotById("ICT")!, room); return state.route!.steps[0]!.text; };
  expect(await first("9901")).toBe("Take the elevator up to floor 1");
  expect(await first("8801")).toBe("Take the elevator up 6 floors");
  guide.walker.followFloor = () => [];
  state.world = null;
  guide.clearRoute();
});

test("whoever asks to be walked in the middle of a step goes on from there", async () => {
  const guide = await import("./guide"), { state } = await import("./state"), { routeProgress } = await import("../player/route");
  await ways("ICT", false);
  const step = state.route!.steps.findIndex((s) => s.metres > 30), own = state.route!.steps[step]!.points, all = state.route!.steps.slice(step).flatMap((s) => s.points);
  const length = (points: { x: number; z: number }[]) => points.slice(1).reduce((sum, p, i) => sum + Math.hypot(p.x - points[i]!.x, p.z - points[i]!.z), 0);
  // Two thirds down its longest straight.
  const k = own.slice(1).map((p, i) => length([own[i]!, p])).reduce((best, d, i, every) => (d > every[best]! ? i : best), 0), [a, b] = [own[k]!, own[k + 1]!];
  const player = { x: a.x + ((b.x - a.x) * 2) / 3, y: a.y, z: a.z + ((b.z - a.z) * 2) / 3 };
  let line: { x: number; z: number }[] = [];
  state.world = { player } as never;
  state.step = step;
  Object.assign(guide.walker, { walking: () => false, walkTo: (points: typeof line) => { line = points; }, progress: (x: number, z: number) => routeProgress(state.route!, x, z) });
  guide.walkForMe();
  expect(line[0]).toMatchObject({ x: player.x, z: player.z });
  expect(line.at(-1)).toEqual(all.at(-1));
  expect(length(line)).toBeCloseTo(length(all) - length([...own.slice(0, k + 1), player]), 0);
  state.world = null;
  guide.clearRoute();
});

test("whoever is led and gets no further has a new way from there, and is told once that brings them no nearer", async () => {
  const guide = await import("./guide"), { state } = await import("./state");
  await ways("ICT", false);
  const player = { x: 340, y: 0, z: -240, speed: 0 };
  let led = false, walks = 0, secondsLeft = 300;
  state.world = { player, heightAt: () => 0, buildings: [], terrain: { heightAt: () => 0 }, indoor: null, teleport: null } as never;
  state.from = "here";
  state.following = true;
  Object.assign(guide.walker, {
    walking: () => led, stopWalking: () => { led = false; }, stuck: () => true, walkTo: () => { led = true; walks++; },
    progress: () => ({ along: 0, left: 100, secondsLeft, step: 0, offRoute: false, arrived: false, next: null }),
  });
  /** They are led for a moment and then get no further. */
  const stuck = async () => {
    const { ways } = guide.anew, before = walks;
    guide.follow(0.1);
    led = false;
    guide.follow(0.1);
    await new Promise((done) => setTimeout(done, 50));
    return { ways: guide.anew.ways - ways, walks: walks - before };
  };
  guide.walkForMe();
  expect(await stuck()).toEqual({ ways: 1, walks: 1 });
  secondsLeft = 200;
  expect(await stuck(), "further on").toEqual({ ways: 1, walks: 1 });
  expect(shown.trouble).toBe("");
  expect(await stuck(), "no nearer").toEqual({ ways: 0, walks: 0 });
  expect(shown.trouble).toMatch(/Something is in the way/);
  expect(state.following).toBe(true);

  // Who walks on by hand is left alone.
  shown.trouble = "";
  guide.walkForMe();
  guide.walker.stuck = () => false;
  expect(await stuck()).toEqual({ ways: 0, walks: 0 });
  expect(shown.trouble).toBe("");
  state.world = null;
  guide.clearRoute();
});

test("somebody has arrived at a room before its door and on its floor, and who was led there looks at the door", async () => {
  const guide = await import("./guide"), { state } = await import("./state"), looks: number[] = [];
  await ways("ICT", false, "9901");
  const end = state.route!.steps.at(-1)!.points.at(-1)!, player = { x: end.x + 4, y: end.y, z: end.z, speed: 0, indoors: true };
  state.world = { player, teleport: null } as never;
  state.following = true;
  Object.assign(guide.walker, { progress: () => ({ along: 0, left: 0, secondsLeft: 0, step: 0, offRoute: false, arrived: true, next: null }), face: (heading: number) => looks.push(heading) });
  expect(guide.follow(0.1), "down the corridor").not.toBe("arrived");
  Object.assign(player, { x: end.x, y: end.y + 4 });
  expect(guide.follow(0.1), "a floor above").not.toBe("arrived");
  player.y = end.y;
  expect(guide.follow(0.1)).toBe("arrived");
  expect(looks, "by their own hand").toEqual([]);
  // Led there: not before the last step is done.
  guide.walker.walking = () => true;
  expect(guide.follow(0.1)).not.toBe("arrived");
  guide.walker.walking = () => false;
  expect(guide.follow(0.1)).toBe("arrived");
  expect(looks).toEqual([180]);
  state.world = null;
  guide.clearRoute();
});

afterEach(() => { vi.useRealTimers(); shown.held = null; });

/** What a screen reader takes up from a box: words that stand in it for half a second. */
function listen(box: unknown): string[] {
  const heard: string[] = [];
  let [words, since] = [(box as Tag).textContent, Infinity];
  setInterval(() => {
    const now = (box as Tag).textContent;
    if (now !== words) [words, since] = [now, Date.now()];
    else if (words && Date.now() - since >= 500 && heard.at(-1) !== words) heard.push(words);
  }, 10);
  return heard;
}

test("whoever is led to a building is led to where the way ends, and is told that this is its door if it is one from outside", async () => {
  const guide = await import("./guide"), faces = await import("./faces"), { state } = await import("./state"), ends: unknown[] = [];
  let walking = true;
  Object.assign(guide.walker, { walking: () => walking, progress: () => ({ along: 96, left: 4, secondsLeft: 3, step: 0, offRoute: false, arrived: true, next: null }) });
  for (const room of ["9904", null]) {
    await ways("GL", false, room);
    const last = state.route!.steps.at(-1)!, end = last.points.at(-1)!;
    expect(last.kind).toBe("outdoor");
    state.world = { player: { x: end.x + 4, y: end.y, z: end.z, speed: 1.4, indoors: false }, teleport: null } as never;
    state.following = walking = true;
    guide.follow(0.1);
    ends.push(guide.follow(0.1) === "arrived");
    walking = false;
    ends.push(guide.follow(0.1), state.atDoor);
    state.world = null;
    guide.clearRoute();
  }
  expect(ends).toEqual([false, "arrived", true, false, "arrived", true]);
  const at = spotById("GL")!;
  expect(faces.there(at, "9904", true)).toBe(`You are at the door of ${at.name}. Room 9904 is not mapped.`);
  // Through the buildings there is no door to speak of. A door that was only guessed is none either.
  await ways("ICT", false, "9904");
  expect([state.route!.steps.at(-1)!.kind === "outdoor", state.atDoor]).toEqual([false, false]);
  for (const door of nav.entrances("GL")) door.guess = true;
  await ways("GL", false, "9904");
  expect(state.atDoor).toBe(false);
  for (const door of nav.entrances("GL")) delete door.guess;
  guide.clearRoute();
});

/** Somebody is led to a building, and maybe looks for a room in it. Answers what shows at once, after half a minute of standing there, and when they walk on. */
async function arrive(room: string | null) {
  vi.useFakeTimers();
  Object.assign(document, { hidden: false, body: { dataset: {} }, getElementById: () => ({ addEventListener: () => {} }) });
  vi.stubGlobal("window", globalThis);
  const guide = await import("./guide"), { startAmbient } = await import("./ambient"), { saved, state } = await import("./state");
  saved.options = { indoors: null, stepFree: false };
  const player = { x: 340, y: 0, z: -240, speed: 1.4 };
  state.world = { player, heightAt: () => 0, buildings: [], teleport: null, camera: { matrixWorld: { elements: Array(16).fill(1) } }, time: 0 } as never;
  state.from = "here";
  guide.walker.progress = () => ({ along: 0, left: 0, secondsLeft: 0, step: 0, offRoute: false, arrived: true, next: null });
  await guide.choose(spotById("ICT")!, room);
  Object.assign(player, state.route!.steps.at(-1)!.points.at(-1));
  guide.startGuide();
  startAmbient();
  await vi.advanceTimersByTimeAsync(1000);
  player.speed = 0;
  const { said } = shown, at = text(shown.passing);
  await vi.advanceTimersByTimeAsync(30_000);
  const later = text(shown.passing), close = (shown.passing as Face | null)?.body.querySelectorAll("button")[0];
  return { said, at, later, player, close, now: async (ms: number) => { await vi.advanceTimersByTimeAsync(ms); return text(shown.passing); } };
}

test("at the building of a room that nobody knows it says so until somebody walks on or closes it", async () => {
  const words = "You are at Information and Communication Technology. Room 9904 is not mapped.";
  const first = await arrive("9904");
  expect([first.said, first.at, first.later]).toEqual([words, words, words]);
  first.player.speed = 1.4;
  expect(await first.now(500)).toBe("");
  vi.clearAllTimers();
  const second = await arrive("9904");
  expect(second.later).toBe(words);
  (second.close as unknown as Tag).listeners.click!();
  expect(await second.now(500)).toBe("");
  vi.clearAllTimers();
});

test("who came for the building alone, or for a room that is known, is told so for a moment only", async () => {
  for (const [room, words] of [[null, "ICT"], ["9902", "Look for ICT 9902"]] as const) {
    const { at, later } = await arrive(room);
    expect(at).toContain(words);
    expect(later).toBe("");
    vi.clearAllTimers();
  }
});

test("after Go the two buttons are there at once, leave when somebody sets off, and come back when they stand still", async () => {
  vi.useFakeTimers();
  Object.assign(document, { hidden: false, body: { dataset: {} }, getElementById: () => ({ addEventListener: () => {} }) });
  vi.stubGlobal("window", globalThis);
  const guide = await import("./guide"), { startAmbient } = await import("./ambient"), { state } = await import("./state");
  const player = { x: 340, y: 0, z: -240, speed: 0 };
  state.world = { player, heightAt: () => 0, buildings: [], teleport: null, camera: { matrixWorld: { elements: Array(16).fill(1) } }, time: 0 } as never;
  state.from = "here";
  let walking = false;
  Object.assign(guide.walker, { walking: () => walking, walkTo: () => { walking = true; }, stopWalking: () => { walking = false; }, progress: () => ({ along: 0, left: 500, secondsLeft: 400, step: 0, offRoute: false, arrived: false, next: { metres: 100 } }) });
  await guide.choose(spotById("GS")!);
  guide.startGuide();
  startAmbient();
  const shows = async (ms: number) => { await vi.advanceTimersByTimeAsync(ms); return text(shown.passing); };
  const go = async (metres: number) => { player.speed = 1.4; for (let i = 0; i < metres; i++) { player.x += 1; await vi.advanceTimersByTimeAsync(150); } };
  expect(await shows(200)).toMatch(/^100 m.*Walk meSteps/);
  await go(3);
  expect(text(shown.passing)).not.toMatch(/Walk me|Steps/);
  player.speed = 0;
  expect(await shows(1000)).not.toContain("Walk me");
  expect(await shows(1500)).toMatch(/Walk meSteps/);
  // Whoever is walked from where they stand has set off as well.
  guide.startGuide();
  state.following = false;
  await shows(200);
  state.following = true;
  expect(await shows(200)).toContain("Walk me");
  const press = [...(shown.passing as Face).body.querySelectorAll("button")].find((b) => b.textContent === "Walk me");
  (press as unknown as Tag).listeners.click!();
  player.speed = 1.4;
  expect(await shows(200)).not.toMatch(/Walk me|Stop|Steps/);
  guide.walker.walking = () => false;
  state.world = null;
  guide.clearRoute();
  vi.clearAllTimers();
});

test("whatever somebody opens on the way stays as it is, while the card below it goes on counting", async () => {
  vi.useFakeTimers();
  Object.assign(document, { hidden: false, body: { dataset: {} }, getElementById: () => ({ addEventListener: () => {} }) });
  vi.stubGlobal("window", globalThis);
  const guide = await import("./guide"), { startAmbient } = await import("./ambient"), { state } = await import("./state"), { DAYS } = await import("./sky");
  const sheets: Record<string, () => Face | Promise<Face>> = {
    place: async () => (await import("./sheets/place")).placeSheet(spotById("GS")!),
    weather: async () => (await import("./sheets/weather")).weatherFace(),
    trains: async () => (await import("./sheets/trains")).trainsSheet(),
    settings: async () => (await import("./sheets/settings")).settingsSheet(),
    controls: async () => (await import("./sheets/controls")).controlsFace(),
    classes: async () => (await import("./classes/sheet")).classesSheet(),
  };
  state.world = { weather: Object.values(DAYS)[0]!.weather, settings: {}, player: { x: 340, y: 0, z: -240, speed: 0 }, heightAt: () => 0, buildings: [], teleport: null, camera: { matrixWorld: { elements: Array(16).fill(1) } }, time: 0 } as never;
  state.from = "here";
  let left = 500;
  Object.assign(guide.walker, { walking: () => false, progress: () => ({ along: 0, left, secondsLeft: left, step: 0, offRoute: false, arrived: false, next: { metres: left } }) });
  await guide.choose(spotById("GS")!);
  guide.startGuide();
  startAmbient();
  for (const [name, make] of Object.entries(sheets)) {
    left = 500;
    shown.held = await make();
    const before = text(shown.held);
    await vi.advanceTimersByTimeAsync(300);
    expect(text(shown.passing), name).toContain("500 m");
    left = 300;
    await vi.advanceTimersByTimeAsync(300);
    expect([name, text(shown.held)]).toEqual([name, before]);
    expect(text(shown.passing), name).toContain("300 m");
  }
  state.world = null;
  guide.clearRoute();
  vi.clearAllTimers();
});

test("the arrow stays until somebody stands before the stairs or the lift, and points to them, not to where the way goes from there", async () => {
  vi.useFakeTimers();
  Object.assign(document, { hidden: false, body: { dataset: {} }, getElementById: () => ({ addEventListener: () => {} }) });
  vi.stubGlobal("window", globalThis);
  const guide = await import("./guide"), { startAmbient } = await import("./ambient"), { state } = await import("./state"), { routeProgress } = await import("../player/route");
  const player = { x: 0, y: 0, z: 0, speed: 1.4, indoors: true };
  state.world = { player, heightAt: () => 0, buildings: [], teleport: null, camera: { matrixWorld: { elements: Array(16).fill(1) } }, time: 0 } as never;
  state.from = "here";
  await guide.choose(spotById("GS")!);
  // Ten metres east, then ten south to the foot of a flight that goes back north. The lengths are not round: what is left over when they are added up must not lead past the foot.
  const step = (kind: "indoor" | "stairs", said: string, seconds: number, ...points: number[][]) => ({ kind, text: said, metres: 10, seconds, points: points.map(([x, z, y = 0]) => ({ x: x!, y, z: z! })) });
  const way = (last: ReturnType<typeof step>) => ({ metres: 30, seconds: 60, indoorShare: 1, steps: [step("indoor", "Go through Science B", 20, [0, 0], [10.1, 0], [10, 10]), last] });
  const arrow = () => (shown.passing as Face).body.querySelector(".steer") as unknown as Tag | null;
  const points = async (x: number, z: number) => { Object.assign(player, { x, z }); await vi.advanceTimersByTimeAsync(300); return { says: text(shown.passing), turned: Number.parseFloat(String(arrow()?.style.rotate)), there: !!arrow() && arrow()!.style.display !== "none" }; };
  Object.assign(guide.walker, { walking: () => false, progress: (x: number, z: number) => routeProgress(state.route!, x, z) });
  for (const [last, rides, words] of [
    [step("stairs", "Take the stairs down", 10, [10, 10], [10, 0, -4]), [], "Stairs down"],
    [step("indoor", "Take the elevator down 1 floor", 60, [10, 10], [10, 11, -4], [10, 31, -4]), [{ step: 1, x: 10, z: 11, from: 0, to: -4 }], "Elevatordown 1 floor"],
  ] as const) {
    Object.assign(player, { x: 0, z: 0, speed: 1.4 });
    guide.walker.followFloor = () => [...rides];
    await guide.plan();
    state.route = way(last) as never;
    guide.startGuide();
    startAmbient();
    for (const x of [1, 2, 3]) await points(x, 0);
    const near = await points(10.04, 6.5), straight = guide.turnTo({ x: 10, z: 10 });
    expect(near.says).toContain(words);
    expect([near.there, near.turned]).toEqual([true, expect.closeTo(straight, -1)]);
    // Whoever stops on the way there keeps it, beside what they can press.
    player.speed = 0;
    await vi.advanceTimersByTimeAsync(2500);
    expect(text(shown.passing)).toMatch(new RegExp(`${words}.*Steps`));
    expect([!!arrow() && arrow()!.style.display !== "none", Number.parseFloat(String(arrow()?.style.rotate))]).toEqual([true, expect.closeTo(straight, -1)]);
    player.speed = 1.4;
    const foot = await points(10.01, 8.5);
    expect([foot.says.includes(words), foot.there]).toEqual([true, false]);
    // Whoever stops there is offered the same as anywhere else, under the picture.
    player.speed = 0;
    await vi.advanceTimersByTimeAsync(2500);
    expect(text(shown.passing)).toContain(words);
    expect(text(shown.passing)).toContain("Steps");
    vi.clearAllTimers();
  }
  guide.walker.followFloor = () => [];
  state.world = null;
  guide.clearRoute();
});

/** Somebody sets off, loses the way and gets another one. Answers what shows before that, after it, and once they have walked on. */
async function stray(stepFree: boolean, turn = 100) {
  vi.useFakeTimers();
  Object.assign(document, { hidden: false, body: { dataset: {} }, getElementById: () => ({ addEventListener: () => {} }) });
  vi.stubGlobal("window", globalThis);
  const guide = await import("./guide");
  const { startAmbient } = await import("./ambient");
  const { saved, state } = await import("./state");
  saved.options = { indoors: null, stepFree };
  const player = { x: 340, y: 0, z: -240, speed: 0 };
  state.world = { player, heightAt: () => 0, buildings: [], teleport: null, camera: { matrixWorld: { elements: Array(16).fill(1) } }, time: 0 } as never;
  state.from = "here";
  let offRoute = false;
  let first: typeof state.route = null;
  // Nobody is off a way that begins where they stand.
  guide.walker.progress = () => ({ along: 0, left: 500, secondsLeft: 400, step: 0, offRoute: offRoute && state.route === first, arrived: false, next: { metres: state.route === first ? 100 : turn } });
  await guide.choose(spotById("GS")!);
  first = state.route;
  guide.startGuide();
  startAmbient();
  await vi.advanceTimersByTimeAsync(1000);
  const before = text(shown.passing);
  // Nobody strays who has not walked.
  Object.assign(player, { x: player.x + 2, speed: 1.4 });
  await vi.advanceTimersByTimeAsync(150);
  player.speed = 0;
  offRoute = true;
  await vi.advanceTimersByTimeAsync(3000);
  const lost = text(shown.passing);
  const heard = listen((await import("./voice")).polite);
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
  return { before, lost, after, later, gone, said, heard: heard.join(" | ") };
}

test("whoever strays sees the hints of the new way, until they have walked a little of it", async () => {
  const { before, lost, after, later, gone, said } = await stray(true);
  // Before Go they were told about the first way.
  expect(before).not.toMatch(HINTS);
  expect(lost).toContain("Back this way");
  expect(said).toContain("Door not checked. Steep part. Curbs not checked.");
  // On the way there is no room for all of it.
  for (const words of [after, later]) expect(words).toContain("Door not checked. Steep part.");
  expect(gone).not.toMatch(HINTS);
  expect(gone).toMatch(/\d+ min/);
});

test("whoever strays without that wish sees no hints", async () => {
  const { lost, ...rest } = await stray(false);
  expect(lost).toContain("Back this way");
  for (const words of Object.values(rest)) expect(words).not.toMatch(HINTS);
});

test("a turn right at the start of the new way does not cut off its hints for a screen reader", async () => {
  const { state } = await import("./state");
  const { heard } = await stray(true, 5);
  expect(state.route).toBeNull();
  expect(heard).toMatch(/General Services Building\. \d+ min, [\d.]+ k?m\. Door not checked\. Steep part\. Curbs not checked\. (Turn|Take|Go|Walk|Continue|Cross|Enter|Leave|Head)/);
});
