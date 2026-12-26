import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { challengeFor, dayOf, FIRST_DAY, MAX_METRES, MIN_METRES, NO_REPEAT_DAYS, raceBetween, racePairs } from "./challenge";

const HOUR = 3_600_000;
const midnight = Date.UTC(2027, 0, 15, 6); // Alberta is UTC-6 all year, so 06:00 UTC is midnight.
const year = (pairs?: ReturnType<typeof racePairs>) =>
  Array.from({ length: 365 }, (_, i) => challengeFor(Date.parse(FIRST_DAY) + (i * 24 + 12) * HOUR, pairs));

test("the race changes at midnight in Calgary and at no other time", () => {
  const today = challengeFor(midnight);
  expect(today.date).toBe("2027-01-15");
  for (const hours of [0, 1, 7, 18, 23.999]) expect(challengeFor(midnight + hours * HOUR)).toEqual(today);
  expect(dayOf(midnight - 1)).toBe("2027-01-14");
  expect(challengeFor(midnight - 1).number).toBe(today.number - 1);
  expect(challengeFor(midnight + 24 * HOUR).number).toBe(today.number + 1);
  // July: clocks no longer change, so midnight is still 06:00 UTC.
  expect([dayOf(Date.UTC(2027, 6, 1, 5, 59)), dayOf(Date.UTC(2027, 6, 1, 6))]).toEqual(["2027-06-30", "2027-07-01"]);
});

test("asking for days in any order gives the same races", () => {
  const forwards = year().slice(100, 120);
  const backwards = Array.from({ length: 20 }, (_, i) => challengeFor(Date.parse(FIRST_DAY) + ((119 - i) * 24 + 12) * HOUR));
  expect(backwards.reverse()).toEqual(forwards);
});

test("a year of races never repeats a pair within 60 days and stays within the distance band", () => {
  const races = year();
  const pair = (i: number) => [races[i]!.from.id, races[i]!.to.id].sort().join();
  races.forEach((race, i) => {
    expect(race.number).toBe(i + 1);
    expect(race.metres).toBeGreaterThanOrEqual(MIN_METRES);
    expect(race.metres).toBeLessThanOrEqual(MAX_METRES);
    for (let back = 1; back <= Math.min(i, NO_REPEAT_DAYS); back++) expect(pair(i - back)).not.toBe(pair(i));
    if (i) expect(race.to.id).not.toBe(races[i - 1]!.to.id);
  });
  const fromStation = races.filter((r) => r.from.id === "STATION").length;
  expect(fromStation).toBeGreaterThan(40);
  expect(fromStation).toBeLessThan(140);
  expect(new Set(races.flatMap((r) => [r.from.id, r.to.id])).size).toBeGreaterThan(20);
});

test("a route-length function decides which pairs are the right length", () => {
  const all = racePairs(() => 700);
  expect([racePairs(() => 400), racePairs(() => 1200)]).toEqual([[], []]);
  const some = racePairs((a, b) => (a === "OO" || b === "OO" ? null : 700));
  expect(some.length).toBeLessThan(all.length);
  expect(some.length).toBeGreaterThan(NO_REPEAT_DAYS);
  expect(year(some).some((r) => r.from.id === "OO" || r.to.id === "OO")).toBe(false);
});

test("any two places make a practice race, unknown ones do not", () => {
  expect(raceBetween("STATION", "ICT")).toMatchObject({ number: 0, from: { id: "STATION" }, to: { id: "ICT" } });
  expect(raceBetween("ICT", "ICT")).toBeNull();
  expect(raceBetween("ICT", "NOPE")).toBeNull();
});

test("station races start on the bridge deck, in front of the doors where every route from the station begins", () => {
  const { nodes, places } = JSON.parse(readFileSync(new URL("../../../data/osm/paths.json", import.meta.url), "utf8"));
  const doors = nodes[places.STATION.entrances[0].node];
  const { from } = raceBetween("STATION", "ICT")!;
  expect(Math.hypot(from.x - doors.x, from.z - doors.z)).toBeLessThan(3);
  expect(from.y).toBe(10);
  // Everywhere else the ground decides the height.
  expect(raceBetween("ICT", "STATION")!.from.y).toBeUndefined();
});
