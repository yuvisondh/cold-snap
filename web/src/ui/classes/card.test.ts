import { beforeAll, expect, it } from "vitest";
import { fakePage, look, pressed, type Tag } from "../page.testkit";
import { rooms, search } from "../search";
import { card } from "./card";
import type { Class } from "./classes";
import { offers } from "./offers";

beforeAll(fakePage);

const at = (wall: string) => Date.parse(`${wall}:00-06:00`);
const one: Class = { course: "ZQZQ 301", spot: "EDC", room: "281", days: [1], time: "09:00", from: "2027-01-11", until: "2027-04-09", every: 1, except: [] };
const other: Class = { ...one, course: "ZQZQ 302", spot: "ST", room: "148" };
const done: string[] = [];
const show = (change: Partial<Parameters<typeof card>[0]> = {}) =>
  card({ at: at("2027-01-11T09:00"), now: at("2027-01-11T08:30"), one, seconds: 400, start: "University Station", go: () => done.push("go"), swap: null, hush: () => done.push("hush"), ...change }) as unknown as Tag;

it("says course, room, hour and when to leave from where", () => {
  const text = show().textContent;
  for (const part of ["ZQZQ 301", "EDC 281", "9:00 am", "Leave at 8:53 from University Station."]) expect(text).toContain(part);
  expect(show({ start: null }).textContent).toContain("Leave at 8:53 from here.");
});
it("says that the way ends at the building when there is a room", () => {
  expect(show().textContent).toContain("The way ends at the building.");
  expect(show({ one: { ...one, room: "" } }).textContent).not.toContain("building");
});
it("says nothing of the end when the way leads to the room itself", () => {
  // Invented rooms.
  rooms.known = new Map([["EDC 9901", { floor: "2" }], ["EDC 9902", { floor: "2", door: false }]]);
  expect(show({ one: { ...one, room: "9901" } }).textContent).not.toContain("The way ends");
  expect(show({ one: { ...one, room: "9902" } }).textContent).toContain("The way ends on floor 2.");
  rooms.known = new Map();
});
it("hurries whoever should have left, and waits for the way without a wrong number", () => {
  expect(show({ now: at("2027-01-11T08:53") }).textContent).toContain("Leave now from University Station.");
  expect(show({ seconds: null }).textContent).not.toContain("Leave");
});
it("is called a class where the course has no code", () => {
  expect(show({ one: { ...one, course: "" } }).textContent).toContain("Your class");
});
it("offers the other one when two begin at once, and keeps to few choices and words", () => {
  const two = show({ swap: { to: other, run: () => done.push("swap") } });
  for (const words of ["Go", "Or ST 148"]) pressed(two, words);
  expect(done).toEqual(["go", "swap"]);
  const seen = look(two);
  expect(seen.controls).toBeLessThanOrEqual(3);
  expect(seen.words.length, seen.words.join(" ")).toBeLessThanOrEqual(12);
});

it("is offered in the search for a class, and for a room until there are classes", () => {
  const line = (typed: string, kept: boolean) => offers(typed, search(typed)[0]?.room != null, kept);
  for (const typed of ["classes", "my classes", "Timetable", "time table", "schedule", "zqzq 301", "ZQZ301"]) expect([line(typed, false), line(typed, true)], typed).toEqual([true, true]);
  for (const typed of ["EDC 281", "st148", "Science Theatres 148"]) expect([line(typed, false), line(typed, true)], typed).toEqual([true, false]);
  for (const typed of ["", "library", "EDC", "food", "gym", "SW 68"]) expect(line(typed, false), typed).toBe(false);
});
