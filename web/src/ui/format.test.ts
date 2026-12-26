import { expect, test } from "vitest";
import { ago, calgaryAt, clock, compass, day, degrees, due, gap, metres, minutes, raceTime, thenDue } from "./format";

const noon = Date.parse("2026-12-25T12:00:00-06:00");

test("Calgary time is six hours behind UTC in every season", () => {
  expect(clock(noon)).toBe("12:00 pm");
  expect(clock(Date.parse("2026-07-01T06:05:00Z"))).toBe("12:05 am");
  expect(day(noon)).toBe("Friday, December 25");
});

test("moving the clock keeps the day, and short months never spill over", () => {
  expect(calgaryAt(noon, 8.5)).toBe(Date.parse("2026-12-25T08:30:00-06:00"));
  const last = Date.parse("2026-01-31T12:00:00-06:00");
  expect(day(calgaryAt(last, 12, 1))).toBe("Saturday, February 28");
});

test("walking time and distance are rounded the way people say them", () => {
  expect(minutes(20)).toBe("Under 1 min");
  expect(minutes(545)).toBe("9 min");
  expect(minutes(3900)).toBe("1 h 5 min");
  expect(metres(0.4)).toBe("1 m");
  expect(metres(733)).toBe("730 m");
  expect(metres(996)).toBe("1.0 km");
});

test("race times are cut to tenths and gaps carry a sign", () => {
  expect(raceTime(108_399)).toBe("1:48.3");
  expect(raceTime(59_999)).toBe("0:59.9");
  expect(raceTime(-5)).toBe("0:00.0");
  expect(gap(840)).toBe("+0.8");
  expect(gap(-1250)).toBe("−1.2");
});

test("temperatures use a real minus sign and never show minus zero", () => {
  expect(degrees(-18.6)).toBe("−19°");
  expect(degrees(-0.3)).toBe("0°");
});

test("departures and ages", () => {
  expect(due(noon + 30_000, noon)).toBe("Now");
  expect(due(noon + 4.9 * 60_000, noon)).toBe("4 min");
  expect(due(noon + 2 * 3_600_000, noon)).toBe("2:00 pm");
  expect(ago(noon - 60_000, noon)).toBe("just now");
  expect(ago(noon - 12 * 60_000, noon)).toBe("12 min ago");
  expect(ago(noon - 5 * 3_600_000, noon)).toBe("5 h ago");
  expect(compass(292)).toBe("west");
  expect(compass(-10)).toBe("north");
});

test("later departures read as one phrase", () => {
  const at = (m: number) => noon + m * 60_000 + 1000;
  expect(thenDue([], noon)).toBe("");
  expect(thenDue([at(25)], noon)).toBe("then 25 min");
  expect(thenDue([at(25), at(40)], noon)).toBe("then 25 and 40 min");
  expect(thenDue([at(38), at(75)], noon)).toMatch(/^then 38 min and \d+:\d\d [ap]m$/);
});
