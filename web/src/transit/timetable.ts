import type { Live } from "../../../api/live";
import json from "../../../data/city/transit.json";
import type { Departure } from "../contracts";

/** Part of a route line near campus. `from` is metres from the start of the whole line. */
export interface Path {
  from: number;
  points: [x: number, z: number][];
}

interface Profile {
  /** Minutes from each departure to the next. */
  gaps: number[];
  /** Minutes a bus stands at a stop before leaving, by index in the stop list. */
  waits?: Record<string, number>;
}

/** One route in one direction along one line. */
export interface Pattern {
  route: string;
  direction: number;
  headsign: string;
  shape: string;
  stops: string[];
  /** Metres along the line for each stop. */
  at: number[];
  profiles: Profile[];
}

/** The shape of data/city/transit.json, explained in data/fetch_transit.py. */
interface File {
  from: string;
  to: string;
  routes: Record<string, { name: string; colour: string; text: string }>;
  stops: Record<string, { name: string; at: [number, number]; campus?: 1; train?: 1 }>;
  blue: Record<string, { name: string; at: [number, number]; headsign: string; minutes: number }>;
  shapes: Record<string, Path[]>;
  patterns: Pattern[];
  dates: Record<string, number[]>;
  trips: { pattern: number; service: number; starts: number[]; ids: number[]; profiles: number[]; after?: number[] }[];
}

export const file = json as unknown as File;

export interface Trip {
  id: number;
  pattern: Pattern;
  /** Minutes after midnight of the first departure. May pass 24 hours. */
  start: number;
  /** Minutes from the first departure to the departure at each stop. */
  minutes: number[];
  waits: Record<string, number>;
  /** The trip this same bus arrives with, or 0. */
  after: number;
}

/** A trip on one day. */
export interface Run {
  trip: Trip;
  /** Unix milliseconds of midnight on the service day. */
  midnight: number;
}

const MINUTE = 60_000;
const DAY = 86_400_000;
/** Alberta stays on UTC-6 all year. Fixed here because older phones still expect a winter change. */
const OFFSET = -6 * 3600_000;
/** Live data older than this says nothing about where a bus is now. */
export const LIVE_FOR = 3 * MINUTE;
/** Same trip number, other day: a prediction further off than this is not about this run. */
const MAX_DELAY = 90 * MINUTE;

export const tripById = new Map<number, Trip>();
const groups = file.trips.map((group) => {
  const pattern = file.patterns[group.pattern];
  const profiles = pattern.profiles.map((profile) => {
    const minutes = [0];
    for (const gap of profile.gaps) minutes.push(minutes.at(-1)! + gap);
    return { minutes, waits: profile.waits ?? {} };
  });
  let start = 0, id = 0;
  const trips = group.starts.map((step, i): Trip => {
    start += step;
    id += group.ids[i];
    const trip = { id, pattern, start, ...profiles[group.profiles[i]], after: group.after?.[i] ?? 0 };
    tripById.set(id, trip);
    return trip;
  });
  return { pattern, service: group.service, trips };
});

/** The day number of a moment in Calgary. */
export const dayOf = (now: number): number => Math.floor((now + OFFSET) / DAY);

/**
 * Services on a day. Outside the feed's dates it borrows the same weekday from the nearest week
 * the feed knows, and `known` is false.
 */
function servicesOn(day: number): { services: number[]; known: boolean } {
  const [first, last] = [file.from, file.to].map((date) => Date.parse(date) / DAY);
  let near = day;
  if (day > last) near = last - ((((last - day) % 7) + 7) % 7);
  if (day < first) near = first + ((((day - first) % 7) + 7) % 7);
  return { services: file.dates[new Date(near * DAY).toISOString().slice(0, 10)], known: near === day };
}

/** Every campus trip of one service day, grouped by pattern. */
export function runsOn(day: number): { pattern: Pattern; midnight: number; known: boolean; trips: Trip[] }[] {
  const { services, known } = servicesOn(day);
  const midnight = day * DAY - OFFSET;
  return groups.filter((g) => services.includes(g.service)).map((g) => ({ pattern: g.pattern, midnight, known, trips: g.trips }));
}

export const isFresh = (live: Live | null | undefined, now: number): live is Live => !!live && Math.abs(now - live.at) <= LIVE_FOR;

export const isCancelled = (run: Run, live: Live): boolean =>
  live.cancelled.includes(run.trip.id) && Math.abs(run.midnight + run.trip.start * MINUTE - live.at) < DAY / 2;

/** Predicted departure times at every stop, and which stops the City itself predicted. Null without a prediction. */
export function predictions(run: Run, live: Live): { times: number[]; first: number; last: number } | null {
  const row = live.trips[run.trip.id];
  if (!row) return null;
  const planned = run.trip.minutes.map((m) => run.midnight + (run.trip.start + m) * MINUTE);
  const first = row[0] - 1;
  if (!(first in planned) || Math.abs(row[1] * 1000 - planned[first]) > MAX_DELAY) return null;
  const last = Math.min(first + row.length - 2, planned.length - 1);
  const times: number[] = [];
  for (let i = first, seconds = row[1]; i <= last; i++) {
    if (i > first) seconds += row[i - first + 1];
    times[i] = seconds * 1000;
  }
  for (let i = 0; i < first; i++) times[i] = planned[i] + times[first] - planned[first];
  for (let i = last + 1; i < planned.length; i++) times[i] = planned[i] + times[last] - planned[last];
  return { times, first, last };
}

export interface Upcoming extends Departure {
  run: Run;
  /** Where the stop comes in the trip. */
  index: number;
}

const patternsAt = new Map<string, { pattern: Pattern; index: number }[]>();
for (const pattern of file.patterns) {
  // Nobody boards at the last stop.
  pattern.stops.slice(0, -1).forEach((stop, index) => {
    if (!patternsAt.has(stop)) patternsAt.set(stop, []);
    patternsAt.get(stop)!.push({ pattern, index });
  });
}

/** Every departure from a stop until the end of tomorrow, soonest first. */
export function upcoming(stopId: string, now: number, live: Live | null): Upcoming[] {
  const here = patternsAt.get(stopId);
  if (!here) return [];
  const fresh = isFresh(live, now) ? live : null;
  const found: Upcoming[] = [];
  // Yesterday's service still runs after midnight.
  for (const day of [-1, 0, 1].map((n) => dayOf(now) + n)) {
    for (const { pattern, midnight, known, trips } of runsOn(day)) {
      for (const { index } of here.filter((h) => h.pattern === pattern)) {
        for (const trip of trips) {
          const run = { trip, midnight };
          let at = midnight + (trip.start + trip.minutes[index]) * MINUTE;
          let source: Departure["source"] = known ? "scheduled" : "estimated";
          if (at < now - MAX_DELAY) continue;
          if (fresh) {
            if (isCancelled(run, fresh)) continue;
            const predicted = predictions(run, fresh);
            if (predicted) {
              at = predicted.times[index];
              source = index >= predicted.first && index <= predicted.last ? "live" : "estimated";
            }
          }
          if (at >= now) found.push({ route: pattern.route, headsign: pattern.headsign, stopId, at, source, run, index });
        }
      }
    }
  }
  return found.sort((a, b) => a.at - b.at);
}
