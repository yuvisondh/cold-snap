import { beforeAll, expect, test } from "vitest";
import type { Route, Weather } from "../contracts";
import { warmthChange } from "../game/warmth";
import { refuge } from "./words";
import { search, STATION, spotById } from "./search";
import { fakePage, look, type Tag } from "./page.testkit";
import * as faces from "./faces";
import { momentOf, type Now } from "./moments";

/** Hick's law: the more there is to choose from and to read, the longer it takes. These are the most any moment may ask. */
const CHOICES = 3;
const WORDS = 12;
const HITS = 4;

const nothing = () => {};
const tfdl = spotById("TFDL")!;
const ict = spotById("ICT")!;
const train = { route: "201", headsign: "Tuscany", stopId: "6816", at: 240_000, source: "scheduled" as const };
const pill = (face = "rest", onMap = false) => {
  const made = faces.pill({ menu: nothing, campus: nothing, race: nothing });
  made.set(face, onMap);
  return made.row;
};
const mild: Weather = { temperature: 10, feelsLike: 10, windSpeed: 2, windFrom: 290, cloudCover: 0.2, precipitation: "none", intensity: 0, snowDepth: 0, wetness: 0 };
/** A step-free way with both hints. */
const doubtful: Route = { metres: 400, seconds: 360, indoorShare: 0, steps: [{ kind: "outdoor", text: "", metres: 400, seconds: 360, points: [], steep: true }], curbs: true };
const race = { number: 1, date: "2026-12-26", from: ict, to: tfdl, metres: 420 };

/** Every state of the table in the brief, at its fullest. */
const STATES: Record<string, () => unknown[]> = {
  "arriving on the site": () => [pill("arrive"), faces.arrive(true)],
  "standing still": () => [pill()],
  "standing still, reading the map": () => [pill("rest", true)],
  "standing near the station": () => [pill(), faces.departure({ next: train, now: 0, open: nothing })],
  "passing a stop": () => [faces.departure({ next: train, now: 0, open: nothing })],
  "about to type": () => [pill("search"), faces.openers({ race, next: train, now: 0, openRace: nothing, openTrain: nothing })],
  "nothing found": () => [pill("search"), faces.hits([], nothing)],
  "a place chosen": () => [faces.place({ spot: tfdl, room: null, seconds: 360, route: null, go: nothing, race: nothing, more: nothing })],
  "a place chosen, on a step-free way with both hints": () => [faces.place({ spot: tfdl, room: null, seconds: 360, route: doubtful, go: nothing, race: nothing, more: nothing })],
  "a room chosen": () => [faces.place({ spot: ict, room: "121", seconds: 360, route: null, go: nothing, race: nothing, more: nothing })],
  "the station chosen": () => [faces.place({ spot: STATION, room: null, seconds: 360, route: null, trains: [train, train], now: 0, go: nothing, race: null, more: nothing })],
  "no way found": () => [faces.problem({ text: "No way without stairs.", fix: "Allow stairs", run: nothing })],
  "guided, at a turn": () => [faces.cue({ glyph: "left", words: "Left", name: null, metres: 12 }, nothing)],
  "guided, at a door": () => [faces.cue({ glyph: "enter", words: "Enter", name: "Science Theatres", metres: 12 })],
  "guided, at an elevator": () => [faces.cue({ glyph: "down", words: "Down 1", name: null, metres: 8 })],
  "guided, between turns": () => [faces.way({ seconds: 240, open: nothing })],
  "guided, at a door on a new way with both hints": () => [faces.cue({ glyph: "enter", words: "Enter", name: "Science Theatres", metres: 12 }), faces.caveat(doubtful)],
  "guided, standing still on a new way with both hints": () => [faces.pause({ seconds: 240, spot: tfdl, hints: faces.caveat(doubtful), walking: false, walk: nothing, more: nothing, end: nothing })],
  "guided, standing still": () => [faces.pause({ seconds: 240, spot: tfdl, walking: false, walk: nothing, more: nothing, end: nothing })],
  "guided before 3D is ready": () => [faces.byHand({ cue: { glyph: "left", words: "Left", name: null, metres: 85 }, first: false, last: false, back: nothing, next: nothing, end: nothing })],
  "arrived": () => [faces.arrived(ict, "121")],
  "off the way": () => [faces.lost(25)],
  "today's race": () => [faces.today({ race, ranked: true, weather: { ...mild, feelsLike: -4 }, start: nothing, practise: nothing, board: nothing })],
  "today's race on a mild day": () => [faces.today({ race, ranked: true, weather: mild, start: nothing, practise: nothing, board: nothing })],
  "today's race, used up": () => [faces.today({ race, ranked: false, weather: mild, start: nothing, practise: nothing, board: nothing })],
  "countdown": () => [faces.count(race).body],
  "in a race": () => [faces.clock(nothing).body],
  "in a race, about to stop": () => [faces.stop({ stop: nothing, stay: nothing })],
  "finish, time not sent": () => [faces.finish({ time: 126_500, before: null, blocks: ["🟧", "🟦"], inside: 0.4, rank: null, send: nothing, share: nothing, again: nothing, board: nothing })],
  "finish, sent": () => [faces.finish({ time: 126_500, before: 128_000, blocks: ["🟧", "🟦"], inside: 0.4, rank: 3, send: null, share: nothing, again: nothing, board: nothing })],
  "sending a time": () => [faces.nickname({ value: "", max: 16, send: async () => null }).body],
  "sharing without a share sheet": () => [faces.keep({ copy: nothing, save: nothing })],
  "a place entered for the first time": () => [faces.stamp(tfdl, nothing)],
  "sound switched": () => [faces.plain("Sound off")],
  "menu": () => [faces.menu({ map: nothing, passport: nothing, settings: nothing, keys: true })],
  "loading failed": () => [pill(), faces.problem({ text: "3D did not start. The map still works.", fix: "Try again", run: nothing })],
};

beforeAll(fakePage);

for (const [name, show] of Object.entries(STATES)) {
  test(`${name}: few choices, few words`, () => {
    const seen = { controls: 0, words: [] as string[] };
    for (const part of show()) look(part, seen);
    expect(seen.controls, "choices").toBeLessThanOrEqual(CHOICES);
    expect(seen.words.length, seen.words.join(" ")).toBeLessThanOrEqual(WORDS);
  });
}

test("search shows four places at most, each with a name and room for the minutes", () => {
  const hit = (id: string) => ({ spot: spotById(id)!, score: 1, via: null, room: null });
  const list = faces.hits(["ICT", "TFDL", "AD", "MFH", "SS", "SH"].map(hit), nothing);
  const seen = look(list);
  expect(seen.controls).toBe(HITS);
  // No number of its own: a guess here and the real way on the card would be two answers to one question.
  expect(seen.words).toEqual([]);
});

test("search shows one name for a place, the one people know", () => {
  const shown = (typed: string) => (faces.hits(search(typed), nothing) as unknown as Tag).children.map((line) => (line as Tag).children.map((c) => c.textContent).join(" ").trim());
  expect(shown("library")).toEqual(["TFDL Taylor Family Digital Library", "HNSC MacKimmie Library"]);
  expect(shown("ict 121")).toEqual(["ICT Room 121"]);
  expect(shown("tower")[0]).toBe("EDT Education Tower");
  // Both halls are known as Mac Hall, so their own names tell them apart.
  expect(shown("mac hall")).toEqual(expect.arrayContaining(["MH MacEwan Hall", "MSC MacEwan Student Centre"]));
});

test("buttons have one or two words", () => {
  const buttons = (part: unknown): unknown[] => {
    const { tagName, children = [] } = part as { tagName?: string; children?: unknown[] };
    return tagName === "button" ? [part] : children.flatMap(buttons);
  };
  for (const [name, show] of Object.entries(STATES)) {
    for (const { words } of show().flatMap(buttons).map((b) => look(b))) expect(words.length, `"${words.join(" ")}" in ${name}`).toBeLessThanOrEqual(2);
  }
});

const calm: Now = { racing: false, ride: false, lost: false, turning: false, note: false, guided: false, gone: false, byHand: false, still: 0, stepped: true, stop: false };

test("the moment brings what is needed, and nothing else", () => {
  expect(momentOf({ ...calm, stepped: false })).toBe("arrive");
  // The first step clears the screen.
  expect(momentOf(calm)).toBe("clear");
  expect(momentOf({ ...calm, still: 2.1 })).toBe("rest");
  expect(momentOf({ ...calm, stop: true })).toBe("stop");
  expect(momentOf({ ...calm, stop: true, still: 2.1 })).toBe("rest");
  expect(momentOf({ ...calm, note: true, still: 5 })).toBe("note");
});

test("being guided stays quiet until something changes", () => {
  const guided = { ...calm, guided: true, gone: true };
  // Someone who has yet to set off sees where to go, not what else to press.
  expect(momentOf({ ...guided, gone: false, still: 9 })).toBe("way");
  expect(momentOf({ ...guided, gone: false, still: 9, byHand: true })).toBe("cue");
  expect(momentOf(guided)).toBe("way");
  expect(momentOf({ ...guided, turning: true })).toBe("cue");
  expect(momentOf({ ...guided, turning: true, ride: true })).toBe("ride");
  expect(momentOf({ ...guided, still: 2.1 })).toBe("pause");
  expect(momentOf({ ...guided, lost: true, turning: true })).toBe("lost");
  // Trains and stamps can wait until one has arrived.
  expect(momentOf({ ...guided, stop: true, note: true })).toBe("way");
});

test("the hint before a race fits the weather, all year", () => {
  const felt = (feelsLike: number, precipitation: Weather["precipitation"] = "none"): Weather => ({ ...mild, feelsLike, precipitation, intensity: precipitation === "none" ? 0 : 0.5 });
  expect(refuge(felt(-20))).toBe("Warm up inside");
  expect(refuge(felt(24))).toBe("Cool off inside");
  expect(refuge(felt(10))).toBe("Rest inside");
  expect(refuge(felt(10, "rain"))).toBe("Dry off inside");
  // The words change where the game's own rule does: standing still outside costs nothing on a mild, dry day.
  for (let felts = -30; felts <= 35; felts++) expect(warmthChange(felt(felts), 0, false) < 0, `${felts}`).toBe(refuge(felt(felts)) !== "Rest inside");
});

test("in a race only the clock is on screen", () => {
  expect(momentOf({ racing: true, ride: true, lost: true, turning: true, note: true, guided: false, gone: false, byHand: false, still: 9, stepped: true, stop: true })).toBe("race");
});
