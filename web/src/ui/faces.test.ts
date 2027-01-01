import { beforeAll, expect, test } from "vitest";
import type { Route } from "../contracts";
import { search, STATION, spotById } from "./search";
import { fakePage, look, type Tag } from "./page.testkit";
import * as faces from "./faces";
import { momentOf, type Now } from "./moments";

/** Hick's law: the more there is to choose from and to read, the longer it takes. These are the most any moment may ask. */
const CHOICES = 3;
const WORDS = 12;
/** Six pictures, as the owner chose them: pictures are told apart faster than lines of words. */
const HITS = 6;

const nothing = () => {};
const tfdl = spotById("TFDL")!;
const ict = spotById("ICT")!;
const train = { route: "201", headsign: "Tuscany", stopId: "6816", at: 240_000, source: "scheduled" as const };
const field = () => faces.field().row;
const trip = (...above: unknown[]) => faces.trip({ spot: ict, room: "121", seconds: 240, end: nothing }, ...(above as HTMLElement[]));
/** A step-free way with both hints. */
const doubtful: Route = { metres: 400, seconds: 360, indoorShare: 0, steps: [{ kind: "outdoor", text: "", metres: 400, seconds: 360, points: [], steep: true }], curbs: true };

/** Every state of the table in the brief, at its fullest. */
const STATES: Record<string, () => unknown[]> = {
  "reading the map": () => [field()],
  "passing a stop": () => [faces.departure({ next: train, now: 0, open: nothing })],
  "nothing found": () => [field(), faces.hits([], nothing)],
  "a place chosen": () => [faces.place({ spot: tfdl, room: null, seconds: 360, route: null, go: nothing, more: nothing })],
  "a place chosen, on a step-free way with both hints": () => [faces.place({ spot: tfdl, room: null, seconds: 360, route: doubtful, go: nothing, more: nothing })],
  "a room chosen": () => [faces.place({ spot: ict, room: "121", seconds: 360, route: null, go: nothing, more: nothing })],
  "the station chosen": () => [faces.place({ spot: STATION, room: null, seconds: 360, route: null, trains: [train, train], now: 0, go: nothing, more: nothing })],
  "no way found": () => [faces.problem({ text: "No way without stairs.", fix: "Allow stairs", run: nothing })],
  "guided, at a turn": () => [trip(faces.cue({ glyph: "left", words: "Left", name: null, metres: 12 }, nothing))],
  "guided, at a door": () => [trip(faces.cue({ glyph: "enter", words: "Enter", name: "Science Theatres", metres: 12 }))],
  "guided, at an elevator": () => [trip(faces.cue({ glyph: "down", words: "Down 1", name: null, metres: 8 }))],
  "guided, between turns": () => [trip(faces.way({ metres: 65, then: "enter ICT", open: nothing }))],
  "guided, at a door on a new way with both hints": () => [trip(faces.cue({ glyph: "enter", words: "Enter", name: "Science Theatres", metres: 12 }), faces.caveat(doubtful))],
  "guided, standing still on a new way with both hints": () => [trip(faces.way({ metres: 65, then: "left" }), faces.caveat(doubtful), faces.choices({ walking: false, walk: nothing, more: nothing }))],
  "guided, standing still": () => [trip(faces.way({ metres: 65, then: "stairs down" }), faces.choices({ walking: false, walk: nothing, more: nothing }))],
  "guided before 3D is ready": () => [faces.byHand({ cue: { glyph: "left", words: "Left", name: null, metres: 85 }, first: false, last: false, back: nothing, next: nothing, end: nothing })],
  "arrived": () => [faces.arrived(ict, "121")],
  "off the way": () => [trip(faces.lost(25))],
  "how loud": () => [faces.loudness({ level: 0.6, change: nothing }).body],
  "paused": () => [faces.paused({ on: nothing, start: nothing, settings: nothing })],
  "running slowly": () => [faces.slow({ fast: nothing, no: nothing })],
  "loading failed": () => [faces.problem({ text: "3D did not start. The map still works.", fix: "Try again", run: nothing })],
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

test("search shows six places at most, each with a name and room for the minutes", () => {
  const hit = (id: string) => ({ spot: spotById(id)!, score: 1, via: null, room: null });
  const list = faces.hits(["ICT", "TFDL", "AD", "MFH", "SS", "SH", "OO", "SA"].map(hit), nothing);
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

test("a way to a room says that it ends at the building", () => {
  const card = (room: string | null) => (faces.place({ spot: ict, room, seconds: 360, route: doubtful, go: nothing, more: nothing }) as unknown as Tag).textContent;
  expect(card("121")).toContain("The way ends at the building.");
  expect(card(null)).not.toContain("building");
  expect(faces.told("ICT", "121", doubtful)).toMatch(/^ICT, 121\. .*The way ends at the building\./);
  expect(faces.told("ICT", null, doubtful)).toMatch(/^ICT\. (?!.*building)/);
});

test("buttons have one or two words", () => {
  const buttons = (part: unknown): unknown[] => {
    const { tagName, className = "", children = [] } = part as { tagName?: string; className?: string; children?: unknown[] };
    // The line that says what comes next can be pressed as well, but it is there to be read.
    if (className.split(" ").includes("cue")) return [];
    return tagName === "button" ? [part] : children.flatMap(buttons);
  };
  for (const [name, show] of Object.entries(STATES)) {
    for (const { words } of show().flatMap(buttons).map((b) => look(b))) expect(words.length, `"${words.join(" ")}" in ${name}`).toBeLessThanOrEqual(2);
  }
});

test("the weather is seven pictures with a word each, and one press is all it takes", () => {
  const { controls, words } = look(faces.kinds({ chosen: "now", pick: nothing }));
  expect(controls).toBe(7);
  expect(words).toEqual(["Now", "Summer", "Rain", "Snow", "Cold", "Blizzard", "Chinook"]);
});

const calm: Now = { ride: false, lost: false, turning: false, note: false, guided: false, gone: false, byHand: false, still: 0, atStart: false, onMap: false, lesson: false, stop: false };

test("the moment brings what is needed, and nothing else", () => {
  // The row of controls is always there, so standing still brings nothing more.
  for (const still of [0, 9]) expect(momentOf({ ...calm, still })).toBe("clear");
  expect(momentOf({ ...calm, stop: true })).toBe("stop");
  expect(momentOf({ ...calm, onMap: true, stop: true })).toBe("find");
  // A class counts for more than a train, and for less than the map or a note.
  expect(momentOf({ ...calm, lesson: true, stop: true })).toBe("class");
  expect([momentOf({ ...calm, lesson: true, onMap: true }), momentOf({ ...calm, lesson: true, note: true }), momentOf({ ...calm, lesson: true, atStart: true })]).toEqual(["find", "note", "clear"]);
  expect(momentOf({ ...calm, onMap: true, note: true })).toBe("note");
  // The first page holds all there is to choose.
  expect(momentOf({ ...calm, atStart: true, stop: true, note: true })).toBe("clear");
  // A trip waits there until somebody is back on campus.
  expect(momentOf({ ...calm, atStart: true, guided: true, gone: true, still: 9 })).toBe("clear");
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
  // Trains and notes can wait until one has arrived.
  expect(momentOf({ ...guided, stop: true, note: true })).toBe("way");
});
