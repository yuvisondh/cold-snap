import { calgary } from "../format";
import { SPOTS, STATION } from "../search";
import { dateOf, dayOf, meets, weekday, type Class } from "./classes";

/*
 * Reads a calendar file (iCalendar, RFC 5545) and keeps of it only what `Class` holds: no name, number, note or other text.
 * A time with a named zone counts as Calgary's clock, as it is written: classes take place here, and programs give this zone
 * many names, some of them with a change of the clock that Calgary no longer has.
 */

const PLACES = SPOTS.filter((spot) => spot !== STATION);
const plain = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const NAMES = PLACES.map(({ id, name }) => ({ id, name: plain(name) })).sort((a, b) => b.name.length - a.name.length);
const CODE = new RegExp(`(?<![A-Za-z0-9])(${PLACES.map(({ id }) => id).join("|")})[ -]{0,3}(\\d{1,4}[A-Z]?)(?![A-Za-z0-9])`);

/** The building and room that a text names, by code ("EDC 281") or full name. Nothing is guessed. */
export function placeOf(text: string): { spot: string; room: string } | null {
  const said = text.replace(/\b(room|rm)\b\.?/gi, " ").replace(/\s+/g, " ").trim();
  const coded = CODE.exec(said);
  if (coded) return { spot: coded[1]!, room: coded[2]! };
  const alone = PLACES.find(({ id }) => id === said);
  if (alone) return { spot: alone.id, room: "" };
  const words = ` ${plain(said)} `, named = NAMES.find(({ name }) => words.includes(` ${name} `));
  return named ? { spot: named.id, room: words.replace(named.name, "").match(/\b\d{1,4}[a-z]?\b/)?.[0].toUpperCase() ?? "" } : null;
}

/** The code of a course, such as "CPSC 331". The code of a building looks the same. */
function courseOf(text: string): string {
  const found = [...text.matchAll(/\b([A-Z]{3,4})[ -]?(\d{3})(?!\d)/g)].find(([, letters]) => !PLACES.some(({ id }) => id === letters));
  return found ? `${found[1]} ${found[2]}` : "";
}

/** "2027-01-11T09:00" on Calgary's clock, only the date for a whole day, or null. */
function wall(value = ""): string | null {
  const [, y, m, d, hour, minute, utc] = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)\d\d(Z)?)?$/.exec(value) ?? [];
  const text = `${y}-${m}-${d}${hour ? `T${hour}:${minute}` : ""}`, at = Date.parse(hour ? `${text}Z` : text);
  return Number.isNaN(at) ? null : utc ? calgary(at).toISOString().slice(0, 16) : text;
}

const WEEKDAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
const WANTED = new Set(["UID", "SUMMARY", "LOCATION", "DTSTART", "RRULE", "EXDATE", "STATUS", "RECURRENCE-ID"]);
type Entry = Map<string, string>;

function entries(text: string): Entry[] {
  const found: Entry[] = [];
  let entry: Entry | null = null, inner = "";
  // A long line goes on in the next one, after a space.
  for (const line of text.replace(/\r?\n[ \t]/g, "").split(/\r?\n/)) {
    const [, name = "", value = ""] = /^([\w-]+)(?:;(?:"[^"]*"|[^":])*)?:(.*)$/.exec(line) ?? [];
    const key = name.toUpperCase(), part = value.toUpperCase();
    if (key === "BEGIN" && part === "VEVENT") entry = new Map(), inner = "";
    else if (key === "END" && part === "VEVENT") { if (entry) found.push(entry); entry = null; }
    // An alarm inside an entry has a title of its own.
    else if (key === "BEGIN") inner = part;
    else if (key === "END") inner = "";
    else if (entry && !inner && WANTED.has(key)) entry.set(key, key === "EXDATE" && entry.has(key) ? `${entry.get(key)},${value}` : value.slice(0, key === "EXDATE" ? undefined : 200));
  }
  return found;
}

/** A class out of one entry, or null for one without a time, a place on campus or a weekly repeat. */
function classOf(entry: Entry): Class | null {
  const start = wall(entry.get("DTSTART")), place = placeOf((entry.get("LOCATION") ?? "").replace(/\\n/gi, " ").replace(/\\(.)/g, "$1"));
  if (!start?.includes("T") || !place || entry.get("STATUS") === "CANCELLED") return null;
  const [from, time] = start.split("T") as [string, string];
  const one: Class = { course: courseOf(entry.get("SUMMARY") ?? ""), ...place, days: [weekday(dayOf(from))], time, from, until: from, every: 1, except: [] };
  if (entry.has("RRULE")) {
    const rule = Object.fromEntries(entry.get("RRULE")!.toUpperCase().split(";").map((part) => part.split("=")));
    if (rule.FREQ !== "WEEKLY") return null;
    if (rule.BYDAY) one.days = WEEKDAYS.flatMap((day, i) => (rule.BYDAY.split(",").includes(day) ? i : []));
    if (!one.days.length) return null;
    one.every = Number(rule.INTERVAL) || 1;
    const end = wall(rule.UNTIL);
    // An end before the hour of the class leaves out the class of that day.
    one.until = !end ? "" : end.includes("T") && end.slice(11) < time ? dateOf(dayOf(end.slice(0, 10)) - 1) : end.slice(0, 10);
    // Two years are more than any term.
    for (let day = dayOf(from), left = Number(rule.COUNT); left > 0 && day < dayOf(from) + 730; day++) if (meets(one, day) && !--left) one.until = dateOf(day);
  }
  one.except = (entry.get("EXDATE") ?? "").split(",").flatMap((value) => wall(value)?.slice(0, 10) ?? []);
  return one;
}

/** The classes that are not over yet, and how many other things the file names. Null for a text that is no calendar. */
export function read(text: string, now: number): { classes: Class[]; left: number; over: number } | null {
  if (!/^\s*BEGIN:VCALENDAR/i.test(text)) return null;
  const all = entries(text), made = all.map(classOf), today = calgary(now).toISOString().slice(0, 10);
  // One date that was moved stands as an entry of its own, so the repeat leaves it out.
  const repeats = new Map(all.flatMap((one, i) => (one.has("UID") && !one.has("RECURRENCE-ID") ? [[one.get("UID"), made[i]]] : [])));
  for (const one of all) {
    const day = wall(one.get("RECURRENCE-ID"))?.slice(0, 10);
    if (day) repeats.get(one.get("UID"))?.except.push(day);
  }
  const found = made.filter((one) => one !== null), classes = found.filter(({ until }) => !until || until >= today);
  // A class may stand in the file once for every date.
  const left = new Set(all.flatMap((one, i) => (made[i] ? [] : one.get("SUMMARY") ?? "")));
  return { classes, left: left.size, over: found.length - classes.length };
}

/** Reads a file that somebody gave. `said` is what to tell them. */
export async function take(file: Blob, now: number): Promise<{ classes: Class[]; said: string }> {
  const no = (said: string) => ({ classes: [], said });
  // A term is far below 1 MB.
  if (file.size > 5_000_000) return no("This file is too large for a class calendar.");
  const found = read(await file.text(), now);
  if (!found) return no("This is not a calendar file. Its name ends in .ics.");
  const { classes, left, over } = found;
  if (!classes.length) return no(over ? "All classes in this file are over." : "No class with a campus room is in this file.");
  const many = new Set(classes.map(({ course, spot, room, time }) => `${course} ${spot} ${room} ${time}`)).size;
  const out = left === 0 ? "" : left === 1 ? " 1 entry left out: not a class on campus." : ` ${left} entries left out: not classes on campus.`;
  return { classes, said: `${many} ${many === 1 ? "class" : "classes"} found.${out}` };
}
