import { afterEach, beforeAll, expect, test } from "vitest";
import type { Route } from "../contracts";
import { rooms, search, STATION, spotById } from "./search";
import { fakePage, look, Tag } from "./page.testkit";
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

/** The only way without steps, which has a steep part and unchecked curbs outside as well. */
const ramped: Route = { ...doubtful, ramp: 11.5 };

/** The same to a door that nobody has checked, with a step at the other one: all that a step-free way can hold at once. */
const unchecked: Route = { ...doubtful, unchecked: true }, fullest: Route = { ...unchecked, doorstep: true };

/** Invented rooms: with a door, in the basement, and with a door that nobody has on the map. */
const know = () => { rooms.known = new Map([["ICT 9901", { floor: "1" }], ["ICT 9902", { floor: "B1" }], ["ICT 9903", { floor: "1", door: false }]]); rooms.read = true; };
afterEach(() => { rooms.known = new Map(); rooms.read = false; });
const chosen = (room: string, route: Route, longer = 0) => { know(); return faces.place({ spot: ict, room, seconds: 360, route, longer, go: nothing, more: nothing }); };

/** Every state of the table in the brief, at its fullest. */
const STATES: Record<string, () => unknown[]> = {
  "reading the map": () => [field()],
  "passing a stop": () => [faces.departure({ next: train, now: 0, open: nothing })],
  "nothing found": () => [field(), faces.hits([], nothing)],
  "a place chosen": () => [faces.place({ spot: tfdl, room: null, seconds: 360, route: null, go: nothing, more: nothing })],
  "a place chosen, on a step-free way with both hints": () => [faces.place({ spot: tfdl, room: null, seconds: 360, route: doubtful, go: nothing, more: nothing })],
  "a place chosen, on a step-free way to an unchecked door": () => [faces.place({ spot: tfdl, room: null, seconds: 360, route: unchecked, go: nothing, more: nothing })],
  "a place chosen, on a step-free way with every doubt there is": () => [faces.place({ spot: tfdl, room: null, seconds: 360, route: fullest, longer: 5, go: nothing, more: nothing })],
  "a place chosen, without stairs only over a steep ramp": () => [faces.place({ spot: tfdl, room: null, seconds: 360, route: ramped, go: nothing, more: nothing })],
  "a room chosen, while its way is looked for": () => { know(); return [faces.place({ spot: ict, room: "9901", seconds: null, route: null, go: null, more: nothing })]; },
  "a room chosen": () => [faces.place({ spot: ict, room: "121", seconds: 360, route: null, go: nothing, more: nothing })],
  "a known room, without stairs only over a steep ramp": () => [chosen("9901", ramped)],
  "a known room, with every doubt there is": () => [chosen("9901", { ...ramped, doorstep: true }, 5)],
  "a room without a known door, with both hints": () => [chosen("9903", doubtful, 5)],
  "a room that nobody knows, without stairs only over a steep ramp": () => { know(); return [faces.place({ spot: ict, room: null, missing: "8801", seconds: 360, route: { ...ramped, doorstep: true }, go: nothing, more: nothing })]; },
  "no such room": () => { know(); return [field(), faces.hits(search("ICT 8801"), nothing)]; },
  "the station chosen": () => [faces.place({ spot: STATION, room: null, seconds: 360, route: null, trains: [train, train], now: 0, go: nothing, more: nothing })],
  "no way found": () => [faces.problem({ text: "No way without stairs.", fix: "Allow stairs", run: nothing })],
  "guided, at a turn": () => [trip(faces.cue({ glyph: "left", words: "Left", name: null, metres: 12 }, nothing))],
  "guided, at a door": () => [trip(faces.cue({ glyph: "enter", words: "Enter", name: "Science Theatres", metres: 12 }))],
  "guided, at an elevator": () => [trip(faces.cue({ glyph: "lift", words: "Elevator", to: "down 1 floor", name: null, metres: 8 }, nothing))],
  "guided, between turns": () => [trip(faces.way({ metres: 65, then: { words: "bridge to", name: "Science Theatres" }, open: nothing }))],
  "guided, at a door on a new way with both hints": () => [trip(faces.cue({ glyph: "enter", words: "Enter", name: "Science Theatres", metres: 12 }), faces.hint(doubtful))],
  "guided, at a door on a new way with every doubt there is": () => [trip(faces.cue({ glyph: "enter", words: "Enter", name: "Science Theatres", metres: 12 }), faces.hint(fullest, 5))],
  "guided, standing still on a new way with every doubt there is": () => [trip(faces.way({ metres: 65, then: { words: "left", name: null } }), faces.hint(fullest, 5), faces.choices({ walking: false, walk: nothing, more: nothing }))],
  "guided, standing still on a new way with both hints": () => [trip(faces.way({ metres: 65, then: { words: "left", name: null } }), faces.hint(doubtful), faces.choices({ walking: false, walk: nothing, more: nothing }))],
  "guided, standing still before an elevator": () => [trip(faces.cue({ glyph: "lift", words: "Elevator", to: "down to the basement", name: null, metres: 8 }, undefined, true), faces.choices({ walking: false, walk: nothing, more: nothing }))],
  "guided, standing still": () => [trip(faces.way({ metres: 65, then: { words: "the next building", name: null } }), faces.choices({ walking: false, walk: nothing, more: nothing }))],
  "guided before 3D is ready": () => [faces.byHand({ cue: { glyph: "left", words: "Left", name: null, metres: 85 }, first: false, last: false, back: nothing, next: nothing, end: nothing })],
  "arrived": () => [faces.arrived(ict, null, nothing)],
  "arrived, looking for a room that nobody knows": () => [faces.arrived(ict, "121", nothing)],
  "arrived at the door, looking for a room that nobody knows": () => [faces.arrived(ict, "121", nothing, true)],
  "arrived at a room": () => { know(); return [faces.arrived(ict, "9901", nothing)]; },
  "arrived where the door is not known": () => { know(); return [faces.arrived(ict, "9903", nothing)]; },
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
  expect(shown("ict 121")).toEqual([`ICT${ict.name}`]);
  expect(shown("tower")[0]).toBe("EDT Education Tower");
  // Both halls are known as Mac Hall, so their own names tell them apart.
  expect(shown("mac hall")).toEqual(expect.arrayContaining(["MH MacEwan Hall", "MSC MacEwan Student Centre"]));
});

test("a room that we do not know is never a title, on a map without any room either: list, card and voice say so in the same words", () => {
  const card = (room: string | null, missing: string | null) => (faces.place({ spot: ict, room, missing, seconds: 360, route: null, go: nothing, more: nothing }) as unknown as Tag).textContent;
  const list = (typed: string) => (faces.hits(search(typed), nothing) as unknown as Tag).textContent;
  // As long as the rooms are not here, nobody can tell.
  expect([list("ict 9999"), card("9999", null)]).toEqual([`ICT${ict.name}`, `${ict.name}6 minGoMore`]);
  rooms.read = true;
  expect(list("ict 9999")).toBe(`Room 9999 is not mapped.ICT${ict.name}`);
  expect(card(null, "9999")).toBe(`${ict.name}6 minRoom 9999 is not mapped.GoMore`);
  expect(faces.heard(search("ict 9999"))).toBe(`Room 9999 is not mapped. First: ${ict.name}`);
  // It may well exist.
  for (const words of [list("ict 9999"), card(null, "9999"), faces.there(ict, "9999")]) expect(words).not.toMatch(/not found|no such|exist/i);
});

test("a known room shows its number, building and floor, and the list says once that some are missing", () => {
  know();
  const list = (typed: string) => (faces.hits(search(typed), nothing) as unknown as Tag).textContent;
  const open = "Still in development. Some rooms are missing.";
  expect(list("ict 9901")).toBe(`ICT 9901${ict.name}, floor 1${open}`);
  expect(list("ict9902")).toContain(`${ict.name}, basement`);
  expect(list("ict 8801")).toBe(`Room 8801 is not mapped.ICT${ict.name}${open}`);
  expect(["ict 9901", "ict 8801", "ict", "zzzz"].map((typed) => faces.heard(search(typed)))).toEqual(["1 found. First: ICT 9901", `Room 8801 is not mapped. First: ${ict.name}`, `1 found. First: ${ict.name}`, "Nothing found"]);
  // A place without a number is as it was.
  expect(list("ict")).toBe(`ICT${ict.name}`);
});

test("the way to a known room ends at its door, and without one the card says where", () => {
  const card = (room: string) => (chosen(room, doubtful) as unknown as Tag).textContent;
  expect(card("9901")).toContain(`ICT 9901`);
  expect(card("9901")).toContain(`${ict.name}, floor 1`);
  expect(card("9901")).not.toContain("The way ends");
  expect(card("9903")).toContain("The way ends on floor 1.");
  expect(card("9903")).not.toContain("This door");
  expect(faces.told(ict, "9901", doubtful)).toMatch(/, 9901, floor 1\. (?!.*The way ends)/);
  expect(faces.told(ict, "9903", doubtful)).toContain("This door is not on the map yet. The way ends on floor 1.");
  expect([faces.there(ict, "9901"), faces.there(ict, "9902"), faces.there(ict, "9903")]).toEqual(["You are at ICT 9901.", "You are at ICT 9902.", "You are on floor 1. Look for ICT 9903."]);
  expect(faces.there(ict, "121")).toBe(`You are at ${ict.name}. Room 121 is not mapped.`);
  expect(faces.there(ict, null)).toBe(`You have arrived at ${ict.name}`);
});

test("somebody is at a building from some way off, but at a room only before its door", () => {
  know();
  const time = (room: string | null, seconds: number) => (faces.trip({ spot: ict, room, seconds, end: nothing }) as unknown as Tag).textContent;
  expect(time(null, 15)).toContain("Here");
  expect(time("9901", 15)).toContain("1 min");
  expect(time("9901", 1)).toContain("Here");
});

test("what does not fit on the card is still read out, and the steep ramp comes first", () => {
  const all: Route = { ...ramped, doorstep: true }, card = (chosen("9901", all, 5) as unknown as Tag).textContent, said = faces.told(ict, "9901", all, 5);
  expect(card).toContain("Only a steep ramp avoids stairs.");
  for (const part of ["Only a steep ramp avoids stairs.", "5 min longer to stay warm.", "Step at the door.", "Curbs not checked."]) expect(said).toContain(part);
});

test("where not every doubt fits, the card says what can stop somebody, and the voice says it all", () => {
  const card = (room: string | null, route: Route) => (know(), faces.place({ spot: ict, room, seconds: 360, route, longer: 5, go: nothing, more: nothing }) as unknown as Tag).textContent;
  const all = "Step at the door. Door not checked. Steep part. Curbs not checked. 5 min longer to stay warm.";
  expect(faces.told(ict, null, fullest, 5)).toContain(all);
  expect(card(null, fullest)).toContain("Step at the door. Door not checked. Steep part.");
  expect(card(null, unchecked)).toContain("Door not checked. Steep part. Curbs not checked.");
  // This one has to say where the way ends as well. Staying warm stops nobody.
  expect(card("9903", unchecked)).toContain("Door not checked.");
  expect(card("9903", doubtful)).toContain("Steep part.");
});

test("the line on the way shows that it can be opened, and only where a tap does that", () => {
  const signs = (part: unknown) => (part as Tag).children.filter((c) => c instanceof Tag && c.className.includes("opens")).length;
  const at = { glyph: "left", words: "Left", name: null, metres: 12 } as const;
  expect([faces.cue(at, nothing), faces.way({ metres: 65, then: null, open: nothing })].map(signs)).toEqual([1, 1]);
  expect([faces.cue(at), faces.way({ metres: 65, then: null })].map(signs)).toEqual([0, 0]);
});

test("stairs and lifts keep the arrow beside their picture, where there is a campus to point into", () => {
  const arrows = (part: unknown) => (part as Tag).children.filter((c) => c instanceof Tag && c.className.includes("steer")).length;
  const at = (glyph: "stairs" | "stairsDown" | "lift" | "left") => ({ glyph, words: "", name: null, metres: 12 });
  expect((["stairs", "stairsDown", "lift"] as const).map((glyph) => arrows(faces.cue(at(glyph), nothing)))).toEqual([1, 1, 1]);
  // A turn is an arrow itself.
  expect(arrows(faces.cue(at("left"), nothing))).toBe(0);
  expect(arrows(faces.cue(at("stairs")))).toBe(0);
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
  // Whoever has yet to set off sees where to go and that they can be walked there, also where the way begins with a turn or a lift.
  for (const first of [{}, { turning: true }, { ride: true }]) expect(momentOf({ ...guided, gone: false, still: 0, ...first })).toBe("pause");
  expect(momentOf({ ...guided, gone: false, still: 9, byHand: true })).toBe("cue");
  expect(momentOf(guided)).toBe("way");
  expect(momentOf({ ...guided, turning: true })).toBe("cue");
  expect(momentOf({ ...guided, turning: true, ride: true })).toBe("ride");
  // Whoever stops before a turn or a lift may not know how to go on either.
  for (const here of [{}, { turning: true }, { ride: true }]) expect(momentOf({ ...guided, still: 2.1, ...here })).toBe("pause");
  expect(momentOf({ ...guided, lost: true, turning: true })).toBe("lost");
  // Trains and notes can wait until one has arrived.
  expect(momentOf({ ...guided, stop: true, note: true })).toBe("way");
});
