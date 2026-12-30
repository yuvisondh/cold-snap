/** The day in Calgary. It decides which round is played, when it closes and when it is final. Only the server's clock is asked. */
import type { Day } from "./contract";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** From a moment on, Calgary is this many hours away from world time. Newest last. */
export interface Offset { from: number; hours: number }
/**
 * Alberta stays on UTC-6 all year: the clocks were last changed in March 2026, and not in November 2026.
 * If a new law changes that, add a row here; nothing else knows the number.
 */
export const OFFSETS: Offset[] = [{ from: 0, hours: -6 }];

/** After midnight, a round that was begun may still be played for this long. */
export const LATE_FINISH = HOUR;

export function dayOf(now: number, table = OFFSETS): Day {
  const { hours } = table.findLast((row) => row.from <= now) ?? table[0]!;
  return new Date(now + hours * HOUR).toISOString().slice(0, 10);
}

/** The moment when a clock in Calgary shows this day and hour. */
export function momentOf(day: Day, hour = 0, table = OFFSETS): number {
  const wall = Date.parse(day) + hour * HOUR;
  const row = table.findLast((row) => wall - row.hours * HOUR >= row.from) ?? table[0]!;
  return wall - row.hours * HOUR;
}

export const addDays = (day: Day, days: number): Day => new Date(Date.parse(day) + days * DAY).toISOString().slice(0, 10);

/** Midnight at the end of the day. */
export const closesAt = (day: Day, table = OFFSETS): number => momentOf(addDays(day, 1), 0, table);
/** Nine the next morning. The hours between give a person time to read what was refused. */
export const finalAt = (day: Day, table = OFFSETS): number => momentOf(addDays(day, 1), 9, table);

/** 1 Monday to 7 Sunday. */
export const weekday = (day: Day): number => new Date(day).getUTCDay() || 7;
export const mondayOf = (day: Day): Day => addDays(day, 1 - weekday(day));
/** A week belongs to the term in which its Monday lies. */
const TERMS = ["01-01", "05-01", "09-01"];
/** The first Monday of the term that this day belongs to. */
export function termOf(day: Day): Day {
  const monday = mondayOf(day), year = monday.slice(0, 5);
  return mondayOf(addDays(TERMS.map((start) => year + start).findLast((start) => start <= monday)!, 6));
}
export const isDay = (text: string): boolean => /^20\d\d-\d\d-\d\d$/.test(text) && !Number.isNaN(Date.parse(text)) && addDays(text, 0) === text;
