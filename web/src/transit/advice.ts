import type { Live } from "../../../api/live";
import type { Departure } from "../contracts";
import { file, isFresh, upcoming, type Pattern } from "./timetable";
import { latest } from "./watch";

export interface Stop {
  id: string;
  name: string;
  x: number;
  z: number;
  kind: "train" | "bus";
  /** Inside the campus rectangle. */
  campus: boolean;
  routes: string[];
}

export interface Advice {
  /** Where to get on. */
  from: Stop;
  route: string;
  headsign: string;
  /** Where to get off on campus. */
  getOff: Stop;
  /** Usual ride, change included. */
  minutes: number;
  /** Null when nothing leaves before the end of tomorrow, or for Blue Line trains, whose times we do not keep. */
  next: Departure | null;
  /** Where to change, and what to take from there. */
  change?: { at: string; route: string; headsign: string };
  /** The same as one sentence. */
  text: string;
}

const RED = "201", BLUE = "202", CITY_HALL = "City Hall / Bow Valley College Station";
/** Walking to the other platform and waiting for the next train. */
const CHANGE_MINUTES = 5;
/** Metres per minute. */
const WALK = 80;

const routesAt = new Map<string, Set<string>>();
for (const { route, stops } of file.patterns) for (const stop of stops) routesAt.set(stop, (routesAt.get(stop) ?? new Set()).add(route));

/** Every stop on a campus route, plus the Blue Line stations. For suggestions while typing, use findStops. */
export const stops: Stop[] = [
  ...Object.entries(file.stops).map(([id, s]): Stop => ({
    id, name: s.name, x: s.at[0], z: s.at[1], kind: s.train ? "train" : "bus", campus: !!s.campus, routes: [...routesAt.get(id)!],
  })),
  ...Object.entries(file.blue).map(([id, s]): Stop => ({ id, name: s.name, x: s.at[0], z: s.at[1], kind: "train", campus: false, routes: [BLUE] })),
];
const stopById = new Map(stops.map((stop) => [stop.id, stop]));
export const stopOf = (id: string): Stop | undefined => stopById.get(id);

export interface RouteInfo {
  id: string;
  name: string;
  colour: string;
  textColour: string;
}

/** Routes that stop on campus. The colours are ours: the City's feed has none. */
export const routes: RouteInfo[] = Object.entries(file.routes).map(([id, r]) => ({ id, name: r.name, colour: r.colour, textColour: r.text }));
export const routeInfo = (route: string): RouteInfo =>
  routes.find((r) => r.id === route) ?? { id: route, name: route === BLUE ? "Blue Line" : `Route ${route}`, colour: route === BLUE ? "#0b5cab" : "#2f4f6f", textColour: "#ffffff" };

/** Stops within walking distance, nearest first. */
export function stopsNear(x: number, z: number, metres = 400): Stop[] {
  const away = (s: Stop) => Math.hypot(s.x - x, s.z - z);
  return stops.filter((s) => away(s) <= metres).sort((a, b) => away(a) - away(b));
}

const SAME: Record<string, string> = {
  av: "avenue", ave: "avenue", st: "street", dr: "drive", rd: "road", tr: "trail", blvd: "boulevard", bv: "boulevard",
  wy: "way", pl: "place", stn: "station", uofc: "university", nb: "northbound", sb: "southbound", eb: "eastbound", wb: "westbound",
};
const words = (text: string) => text.toLowerCase().replace(/['’.]/g, "").split(/[^a-z0-9]+/).filter(Boolean).map((w) => SAME[w] ?? w);
const NOISE = new Set(["ctrain", "lrt", "station", "stop", "the", "at"]);
/** Last stops also answer to the name on the front of the bus, such as "Market Mall". */
const searchable = [
  ...stops.map((stop) => ({ stop, words: words(stop.name) })),
  ...file.patterns.map((p) => ({ stop: stopById.get(p.stops.at(-1)!)!, words: words(p.headsign) })).filter(({ stop }) => !stop.campus),
];

/** Stops matching typed words or a stop number, best first. Both platforms of a train station count as one. */
export function findStops(text: string, limit = 8): Stop[] {
  const number = text.trim().replace(/^#/, "");
  const exact = stopById.get(number);
  if (exact) return [exact];
  const typed = words(text);
  const wanted = typed.filter((w) => !NOISE.has(w));
  if (!wanted.length) return [];
  const found = searchable.flatMap(({ stop, words }) => {
    if (!wanted.every((w) => words.some((word) => word.startsWith(w)))) return [];
    const whole = wanted.filter((w) => words.includes(w)).length;
    return [{ stop, score: (stop.kind === "train" ? 3 : 0) + (words[0].startsWith(wanted[0]) ? 2 : 0) + whole - words.length / 10 }];
  });
  const seen = new Set<string>();
  const key = (stop: Stop) => (stop.kind === "train" ? stop.name : stop.id);
  return found.sort((a, b) => b.score - a.score || a.stop.name.localeCompare(b.stop.name))
    .filter(({ stop }) => !seen.has(key(stop)) && seen.add(key(stop)))
    .slice(0, limit).map(({ stop }) => stop);
}

/** The campus stop on a pattern after `from` that gets someone to (x, z) soonest. */
function bestStop(pattern: Pattern, from: number, x: number, z: number): { index: number; stop: Stop } | null {
  const minutes = [0];
  for (const gap of pattern.profiles[0].gaps) minutes.push(minutes.at(-1)! + gap);
  let best: { index: number; stop: Stop } | null = null, soonest = Infinity;
  pattern.stops.forEach((id, index) => {
    const stop = stopById.get(id)!;
    const total = minutes[index] + Math.hypot(stop.x - x, stop.z - z) / WALK;
    if (index > from && stop.campus && total < soonest) best = { index, stop }, soonest = total;
  });
  return best;
}

const towards = (route: string, headsign: string) => {
  const name = route === RED || route === BLUE ? `the ${routeInfo(route).name}` : route === "303" ? "MAX Orange" : `route ${route}`;
  return `${name} towards ${headsign.replace(/^MAX Orange /, "")}`;
};

/** Ways to ride from one stop to campus, one per route and direction. */
function ridesFrom(from: Stop, now: number, live: Live | null, x: number, z: number): (Advice & { arrives: number })[] {
  const rides = new Map<string, Advice & { arrives: number }>();
  const add = (pattern: Pattern, index: number, minutesOf: number[], next: Departure | null) => {
    const key = `${pattern.route} ${pattern.direction}`;
    const off = rides.has(key) ? null : bestStop(pattern, index, x, z);
    if (!off) return;
    const minutes = minutesOf[off.index] - minutesOf[index];
    rides.set(key, {
      from, route: pattern.route, headsign: pattern.headsign, getOff: off.stop, minutes, next,
      text: `Take ${towards(pattern.route, pattern.headsign)} from ${from.name} and get off at ${off.stop.name}, about ${minutes} minutes.`,
      arrives: (next?.at ?? now + 2 * 86_400_000) / 60_000 + minutes + Math.hypot(off.stop.x - x, off.stop.z - z) / WALK,
    });
  };
  for (const { run, index, ...next } of upcoming(from.id, now, live)) add(run.trip.pattern, index, run.trip.minutes, next);
  for (const pattern of file.patterns) {
    const index = pattern.stops.indexOf(from.id), minutes = [0];
    if (index < 0) continue;
    for (const gap of pattern.profiles[0].gaps) minutes.push(minutes.at(-1)! + gap);
    add(pattern, index, minutes, null);
  }
  return [...rides.values()];
}

/**
 * How to reach campus from a typed station, stop name or stop number: soonest arrival first, at most
 * four and none much slower than the best. `to` is where on campus the person is going, in world metres; Swann Mall unless given.
 * Empty when the place is not on a campus route or is already on campus.
 */
export function tripAdvice(from: string, now: number, live: Live | null = latest(), to = { x: 0, z: 0 }): Advice[] {
  const [origin] = findStops(from, 1);
  if (!origin || origin.campus) return [];
  const blue = file.blue[origin.id];
  if (blue) {
    const hall = stops.find((s) => s.name === CITY_HALL && file.patterns.some((p) => p.route === RED && p.direction === 0 && p.stops.includes(s.id)))!;
    const [train] = ridesFrom(hall, now, live, to.x, to.z).filter((ride) => ride.route === RED);
    const minutes = blue.minutes + CHANGE_MINUTES + train.minutes;
    return [{
      from: origin, route: BLUE, headsign: blue.headsign, getOff: train.getOff, minutes, next: null,
      change: { at: hall.name, route: RED, headsign: train.headsign },
      text: `Take ${towards(BLUE, blue.headsign)} from ${origin.name}, change at ${hall.name} to ${towards(RED, train.headsign)}, and get off at ${train.getOff.name}, about ${minutes} minutes.`,
    }];
  }
  // Buses at the same station can beat the train to the middle of campus. The stop for the other
  // direction is usually across the street, so it is tried when this one only leads away.
  const near = () => stopsNear(origin.x, origin.z, 250).filter((stop) => !stop.campus);
  const ride = (from: Stop[]) => from.flatMap((stop) => ridesFrom(stop, now, live, to.x, to.z));
  let rides = ride(origin.kind === "train" ? [...new Set([...stops.filter((s) => s.kind === "train" && s.name === origin.name), ...near()])] : [origin]);
  if (!rides.length) rides = ride(near());
  const soonest = Math.min(...rides.map((r) => r.arrives));
  const seen = new Set<string>();
  return rides.sort((a, b) => a.arrives - b.arrives)
    .filter((r) => r.arrives < soonest + 15 && !seen.has(r.route + r.headsign) && seen.add(r.route + r.headsign))
    .slice(0, 4).map(({ arrives: _, ...advice }) => advice);
}

/** The next departures from a stop, soonest first. `source` says whether a time is live, estimated or from the timetable. */
export function nextDepartures(stopId: string, now: number, live: Live | null = latest(), limit = 6): Departure[] {
  return upcoming(stopId, now, isFresh(live, now) ? live : null).slice(0, limit).map(({ run: _, index: __, ...departure }) => departure);
}

/** A Google Maps transit search from any address to University station. The address goes nowhere else. */
export const directionsLink = (address: string): string =>
  `https://www.google.com/maps/dir/?${new URLSearchParams({ api: "1", origin: address, destination: "University Station, Calgary, AB", travelmode: "transit" })}`;
