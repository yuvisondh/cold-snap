import { seeded } from "../world/random";
import { hasReached, placeById, startOf } from "./places";

/** Race number 1. Set this to the launch day before going public: it also decides every race after it. */
export const FIRST_DAY = "2026-12-25";
export const NO_REPEAT_DAYS = 60;

/**
 * Straight-line metres from the start to the middle of the finish. Campus paths are about 1.15 times longer (measured
 * on the path graph), so these are runs of 540 to 900 m: 2 to 3 minutes jogging at 3.8 m/s with some 5.8 m/s sprints.
 */
export const MIN_METRES = 470;
export const MAX_METRES = 780;
/** The band measured along the route itself. */
export const MIN_ROUTE = 540;
export const MAX_ROUTE = 900;

export interface Stop {
  id: string;
  name: string;
  /** For `from`, the spot to stand on. For `to`, the middle of the building; any of its walls is the finish. */
  x: number;
  z: number;
  /** Feet height for the teleport, only where the start is above the ground (the station bridge). */
  y?: number;
}

export interface Challenge {
  /** 1 on the first day; 0 for a practice race between chosen places. */
  number: number;
  /** Calgary date, such as "2027-01-15". */
  date: string;
  from: Stop;
  to: Stop;
  /** Straight line. */
  metres: number;
}

/** Metres along the best path between two place ids, or null when there is none. */
export type RouteMetres = (from: string, to: string) => number | null;

interface Pair { from: Stop; to: Stop; metres: number; weight: number }

const DAY = 86_400_000;
/** Alberta stays on UTC-6 all year. A fixed offset is right even in browsers with an old time zone list. */
const OFFSET = 6 * 3_600_000;

/** The date in Calgary at a moment in Unix milliseconds. */
export const dayOf = (now: number): string => new Date(now - OFFSET).toISOString().slice(0, 10);

/** Buildings joined by indoor corridors: between two of these there is always a warm way to weigh up. */
const JOINED = "ICT ENA CCIT BI MS ES ST SA SB SS MH MSC TFDL HNSC MT AD PF MFH SH MTH EDC CHC KNA KNB OO".split(" ");
/** Where most people go. They lie mid-campus, so few pairs are long enough, and those few should come up often. */
const HUBS = "ICT MH MSC TFDL HNSC MT".split(" ");
/** Well-known places with an outdoor stretch at one end, and where many students set out from in the morning. */
const APART = "EEEL TI RC AB DC IH CR KA GL".split(" ");

/**
 * Pairs in the straight-line band whose real route is shorter than MIN_ROUTE or longer than MAX_ROUTE.
 * Measured once on the path graph of December 2026 and written down, because the race must not change with the map.
 */
const WRONG_LENGTH = new Set((
  "STATION>HNSC ICT>OO ENA>EDC CCIT>SH CCIT>MTH ST>KNA ST>KNB ST>AB SA>OO SA>DC SB>OO TFDL>GL HNSC>OO HNSC>KA " +
  "MT>OO MT>KA AD>DC PF>OO MFH>OO MFH>CR SH>MSC SH>AB MTH>MSC EDC>KNB CHC>OO OO>SA EEEL>KNA AB>CR IH>SS " +
  "CR>MFH CR>AB KA>HNSC KA>EEEL GL>HNSC GL>MFH GL>EEEL").split(" "));

/** Every start and finish the daily race may use. The order matters: it is part of what makes each day's race. */
export function racePairs(routeMetres?: RouteMetres): Pair[] {
  const pairs: Pair[] = [];
  for (const a of ["STATION", ...JOINED, ...APART]) {
    for (const b of [...JOINED, ...APART]) {
      const race = raceBetween(a, b);
      if (!race || race.metres < MIN_METRES || race.metres > MAX_METRES) continue;
      const route = routeMetres ? routeMetres(a, b) : WRONG_LENGTH.has(`${a}>${b}`) ? null : MIN_ROUTE;
      if (route === null || route < MIN_ROUTE || route > MAX_ROUTE) continue;
      const weight = a === "STATION" ? 8 : HUBS.includes(a) || HUBS.includes(b) ? 6 : JOINED.includes(a) && JOINED.includes(b) ? 2 : 1;
      pairs.push({ from: race.from, to: race.to, metres: race.metres, weight });
    }
  }
  return pairs;
}

const allPairs = racePairs();
/** Races already worked out, per list of pairs. */
const schedules = new WeakMap<Pair[], Pair[]>();

/** The race everyone gets on the Calgary day that contains `now`. */
export function challengeFor(now: number, pairs = allPairs): Challenge {
  const date = dayOf(now);
  const number = Math.max(1, Math.round((Date.parse(date) - Date.parse(FIRST_DAY)) / DAY) + 1);
  let days = schedules.get(pairs);
  if (!days) schedules.set(pairs, (days = []));
  // Each day depends on the 60 before it, so walk forward from day 1.
  while (days.length < number) days.push(pick(pairs, days));
  const { from, to, metres } = days[number - 1]!;
  return { number, date, from, to, metres };
}

function pick(pairs: Pair[], past: Pair[]): Pair {
  const key = (p: Pair) => (p.from.id < p.to.id ? `${p.from.id}>${p.to.id}` : `${p.to.id}>${p.from.id}`);
  const recent = new Set(past.slice(-NO_REPEAT_DAYS).map(key));
  const last = past.at(-1);
  const open = pairs.filter((p) => !recent.has(key(p)) && p.to.id !== last?.to.id && p.from.id !== last?.from.id);
  const random = seeded(Math.imul(past.length + 1, 0x9e3779b1));
  random();
  let point = random() * open.reduce((sum, p) => sum + p.weight, 0);
  return open.find((p) => (point -= p.weight) < 0) ?? open.at(-1)!;
}

/** A practice race between any two places, or null when an id is unknown or the start already touches the finish. */
export function raceBetween(fromId: string, toId: string, now = Date.now()): Challenge | null {
  const from = placeById(fromId);
  const to = placeById(toId);
  if (!from || !to || from === to) return null;
  const start = startOf(from);
  if (hasReached(to.id, start.x, start.z)) return null;
  return {
    number: 0,
    date: dayOf(now),
    from: { id: from.id, name: from.name, ...start },
    to: { id: to.id, name: to.name, x: to.x, z: to.z },
    metres: Math.round(Math.sqrt((start.x - to.x) ** 2 + (start.z - to.z) ** 2)),
  };
}
