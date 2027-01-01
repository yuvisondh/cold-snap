import { calgary } from "../format";
import { spotById } from "../search";
import { KEY } from "./offers";

/** One class, as it is kept on the device. All times are Calgary's wall clock. */
export interface Class {
  /** "CPSC 331", or empty where a file names none. */
  course: string;
  /** Id of the building. */
  spot: string;
  /** Empty when only the building is known. */
  room: string;
  /** 0 is Sunday. */
  days: number[];
  /** "09:00" */
  time: string;
  /** "2027-01-11" */
  from: string;
  /** The last day, or empty when it keeps coming. */
  until: string;
  /** 2 for every second week. */
  every: number;
  /** Days on which it does not take place. */
  except: string[];
}

const DAY = 86_400_000;
/** How long somebody who is late is still shown the way to a class that has begun. */
const LATE = 15 * 60_000;

/** Days since 1970, which began on a Thursday. */
export const dayOf = (date: string): number => Date.parse(date) / DAY;
export const dateOf = (day: number): string => new Date(day * DAY).toISOString().slice(0, 10);
export const weekday = (day: number): number => (day + 4) % 7;
/** Weeks begin on Monday. Ones that begin on Sunday only differ for classes on a Sunday. */
const week = (day: number): number => Math.floor((day + 3) / 7);

/** Whether a class takes place on a day. */
export function meets({ days, from, until, every, except }: Class, day: number): boolean {
  const date = dateOf(day);
  return days.includes(weekday(day)) && date >= from && (!until || date <= until) && (week(day) - week(dayOf(from))) % every === 0 && !except.includes(date);
}

/** The class that begins next, or all of them when more begin at once. `at` is a moment, like `now`. */
export function next(classes: Class[], now: number, days = 366): { at: number; classes: Class[] } | null {
  const wall = calgary(now).getTime(), today = Math.floor(wall / DAY);
  // A year ahead reaches over every holiday.
  for (let day = today; day < today + days; day++) {
    const start = (c: Class) => day * DAY + Date.parse(`1970-01-01T${c.time}Z`);
    const open = classes.filter((c) => meets(c, day) && start(c) + LATE > wall);
    if (!open.length) continue;
    const first = Math.min(...open.map(start));
    return { at: first - wall + now, classes: open.filter((c) => start(c) === first) };
  }
  return null;
}

/** The last whole minute to leave at for a walk of so many seconds. */
export const leaveAt = (at: number, seconds: number): number => Math.floor((at - seconds * 1000) / 60_000) * 60_000;

/** The same class, however many dates or days it stands in the file with. */
export const sameAs = ({ course, spot, room, time }: Class): string => [course, spot, room, time].join();

/** Read from the device once, because the card asks every second. */
let list: Class[] | null = null;
export const kept = (): Class[] => (list ??= stored());
function stored(): Class[] {
  try {
    const found = JSON.parse(localStorage.getItem(KEY) ?? "[]") as Class[];
    return found.filter((c) => spotById(c.spot) && Array.isArray(c.days) && Array.isArray(c.except));
  } catch { return []; }
}
export function keep(classes: Class[]): void {
  if (!classes.length) return forget();
  list = classes;
  try { localStorage.setItem(KEY, JSON.stringify(classes)); } catch { /* private browsing: for this visit only */ }
}
export function forget(): void {
  list = [];
  try { localStorage.removeItem(KEY); } catch { /* nothing was kept */ }
}
