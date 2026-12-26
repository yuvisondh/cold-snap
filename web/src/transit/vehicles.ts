import type { Live } from "../../../api/live";
import type { Vehicle } from "../contracts";
import { dayOf, file, isCancelled, isFresh, predictions, runsOn, tripById, type Path, type Pattern, type Run } from "./timetable";
import { latest } from "./watch";

const MINUTE = 60_000;
/** Metres per second and per second squared. A train stands about 25 s at a station, a bus 8 s at a stop. */
const TRAIN = { top: 22, cruise: 9, pull: 1, stand: 25_000 };
const BUS = { top: 17, cruise: 9, pull: 1.1, stand: 8_000 };
/** A bus reported further than this from its street is a bad reading. */
const OFF_LINE = 60;
/** Trips are considered from this long before they reach campus until this long after. */
const SLACK = 45 * MINUTE;

/** Where a vehicle should be at any time: standing at stops, and speeding up and braking between them. */
export class Timeline {
  readonly start: number;
  readonly end: number;

  private constructor(private at: number[], private arrive: number[], private leave: number[], private pull: number) {
    this.start = leave[0];
    this.end = leave.at(-1)!;
  }

  static of(run: Run, live: Live | null): Timeline {
    const { pattern, minutes, start, waits } = run.trip;
    const kind = pattern.route === "201" ? TRAIN : BUS;
    const at = pattern.at;
    const leave = (live && predictions(run, live)?.times) ?? minutes.map((m) => run.midnight + (start + m) * MINUTE);
    // Timetables round to the minute, so neighbouring stops can share a time. Spread them by distance.
    for (let i = 0; i < leave.length; i++) {
      if (i) leave[i] = Math.max(leave[i], leave[i - 1]);
      let same = i;
      while (same + 1 < leave.length && leave[same + 1] <= leave[i]) same++;
      if (same === i) continue;
      const next = same + 1;
      const speed = next < leave.length ? (at[next] - at[i]) / Math.min(MINUTE, leave[next] - leave[i]) : 0.008;
      for (let k = i + 1; k <= same; k++) leave[k] = leave[i] + (at[k] - at[i]) / speed;
      i = same;
    }
    const arrive = leave.map((time, i) => {
      if (!i) return time;
      const metres = at[i] - at[i - 1], spare = time - leave[i - 1];
      const relaxed = (metres / kind.cruise + kind.cruise / kind.pull) * 1000;
      const standing = Math.max(kind.stand, (waits[i] ?? 0) * MINUTE);
      return leave[i - 1] + Math.min(relaxed, Math.max(spare - standing, Math.min(spare, (metres / 13) * 1000)));
    });
    return new Timeline(at, arrive, leave, kind.pull);
  }

  /** Metres along the line. */
  metres(time: number): number {
    const { at, arrive, leave } = this;
    if (time <= leave[0]) return at[0];
    let low = 0, high = leave.length - 1;
    if (time >= leave[high]) return at[high];
    while (high - low > 1) {
      const middle = (low + high) >> 1;
      if (leave[middle] <= time) low = middle;
      else high = middle;
    }
    if (time >= arrive[high]) return at[high];
    return at[low] + travelled(at[high] - at[low], (arrive[high] - leave[low]) / 1000, (time - leave[low]) / 1000, this.pull);
  }

  /** The moment closest to `near` when the vehicle is at `metres`, within half an hour. */
  when(metres: number, near: number): number {
    const find = (reached: (m: number) => boolean) => {
      let low = Math.max(this.start, near - 30 * MINUTE), high = Math.min(this.end, near + 30 * MINUTE);
      while (high - low > 200) {
        const middle = (low + high) / 2;
        if (reached(this.metres(middle))) high = middle;
        else low = middle;
      }
      return high;
    };
    return Math.min(Math.max(near, find((m) => m >= metres - 2)), find((m) => m > metres + 2));
  }
}

/** Distance covered after `t` of `total` seconds: speed up, hold, brake to a stop. */
function travelled(metres: number, total: number, t: number, pull: number): number {
  const spare = (pull * total) ** 2 - 4 * pull * metres;
  if (spare < 0) pull = (4 * metres) / total ** 2;
  const speed = (pull * total - Math.sqrt(Math.max(0, spare))) / 2;
  const ramp = speed / pull;
  if (t < ramp) return (pull * t * t) / 2;
  if (t > total - ramp) return metres - (pull * (total - t) ** 2) / 2;
  return speed * (t - ramp / 2);
}

/** Each path with its distances worked out once. */
const lines = new Map(Object.entries(file.shapes).map(([shape, paths]) => [shape, paths.map(({ from, points }) => {
  const along = [from];
  for (let i = 1; i < points.length; i++) along.push(along[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
  return { points, along };
})]));

function pointAt(shape: string, metres: number): [x: number, z: number, heading: number] | null {
  const line = lines.get(shape)!.find((l) => metres >= l.along[0] && metres <= l.along.at(-1)!);
  if (!line) return null;
  const place = (m: number): [number, number] => {
    const { along, points } = line;
    let low = 0, high = along.length - 1;
    while (high - low > 1) {
      const middle = (low + high) >> 1;
      if (along[middle] <= m) low = middle;
      else high = middle;
    }
    // Past an end this carries on straight, which is what the heading needs.
    const k = (m - along[low]) / (along[high] - along[low] || 1);
    return [points[low][0] + (points[high][0] - points[low][0]) * k, points[low][1] + (points[high][1] - points[low][1]) * k];
  };
  const [x, z] = place(metres), [bx, bz] = place(metres - 5), [ax, az] = place(metres + 5);
  return [x, z, ((Math.atan2(ax - bx, bz - az) * 180) / Math.PI + 360) % 360];
}

/** Closest place on a line to a reported position, preferring where the bus should be when a street is used twice. */
function project(shape: string, x: number, z: number, expected: number): { metres: number; off: number } {
  let best = { metres: expected, off: Infinity }, score = Infinity;
  for (const { points, along } of lines.get(shape)!) {
    for (let i = 1; i < points.length; i++) {
      const [ax, az] = points[i - 1], dx = points[i][0] - ax, dz = points[i][1] - az;
      const k = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
      const metres = along[i - 1] + (along[i] - along[i - 1]) * k;
      const off = Math.hypot(ax + dx * k - x, az + dz * k - z);
      if (off + 0.02 * Math.abs(metres - expected) < score) {
        score = off + 0.02 * Math.abs(metres - expected);
        best = { metres, off };
      }
    }
  }
  return best;
}

interface Active {
  run: Run;
  timeline: Timeline;
  /** How far ahead of its predictions the bus really is, in milliseconds. */
  ahead: number;
  located: boolean;
  /** When it can first be seen. */
  appears: number;
}

/** Shown position and speed, kept between calls so new data never makes a vehicle jump. */
const shown = new Map<string, { metres: number; speed: number; target: number }>();
let active = new Map<string, Active>();
let built = { slot: NaN, live: null as Live | null };
let lastNow = NaN;

const campusSpan = new Map<Pattern, [number, number]>(file.patterns.map((pattern) => {
  const paths = lines.get(pattern.shape)!;
  const from = pattern.at.findLastIndex((m) => m <= paths[0].along[0]), to = pattern.at.findIndex((m) => m >= paths.at(-1)!.along.at(-1)!);
  return [pattern, [Math.max(0, from), to < 0 ? pattern.at.length - 1 : to]];
}));

function build(now: number, live: Live | null): Map<string, Active> {
  const next = new Map<string, Active>();
  for (const day of [dayOf(now) - 1, dayOf(now)]) {
    for (const { pattern, midnight, trips } of runsOn(day)) {
      const [enter, leave] = campusSpan.get(pattern)!;
      for (const trip of trips) {
        const begins = midnight + trip.start * MINUTE;
        if (now < begins + trip.minutes[enter] * MINUTE - SLACK || now > begins + trip.minutes[leave] * MINUTE + SLACK) continue;
        const run = { trip, midnight };
        if (live && isCancelled(run, live)) continue;
        const timeline = Timeline.of(run, live);
        next.set(String(trip.id), { run, timeline, ahead: 0, located: false, appears: timeline.start - 1.5 * MINUTE });
      }
    }
  }
  for (const [trip, , x, z] of live?.buses ?? []) {
    const bus = next.get(String(trip));
    if (!bus) continue;
    const spot = project(bus.run.trip.pattern.shape, x, z, bus.timeline.metres(live!.at));
    if (spot.off > OFF_LINE) continue;
    bus.ahead = bus.timeline.when(spot.metres, live!.at) - live!.at;
    bus.located = true;
  }
  // A bus that ends a trip on campus stays there and becomes its next trip.
  for (const bus of next.values()) {
    const before = tripById.get(bus.run.trip.after);
    if (!before) continue;
    const arriving = next.get(String(before.id));
    const arrived = arriving ? arriving.timeline.end - arriving.ahead : Timeline.of({ trip: before, midnight: bus.run.midnight }, null).end;
    bus.appears = Math.min(arrived, bus.timeline.start);
  }
  return next;
}

/**
 * Every train and bus on or near campus right now, moving smoothly. Call it once per frame with
 * the current time; when the time leaps by more than 5 s, vehicles are placed afresh.
 */
export function vehiclesAt(now: number, live: Live | null = latest()): Vehicle[] {
  const fresh = isFresh(live, now) ? live : null;
  const slot = Math.floor(now / 20_000);
  if (slot !== built.slot || fresh !== built.live) {
    active = build(now, fresh);
    built = { slot, live: fresh };
    for (const id of shown.keys()) if (!active.has(id)) shown.delete(id);
  }
  const seconds = (now - lastNow) / 1000;
  const leap = !(Math.abs(seconds) <= 5);
  if (leap || seconds > 0) lastNow = now;

  const vehicles: Vehicle[] = [];
  for (const [id, { run, timeline, ahead, located, appears }] of active) {
    const { pattern } = run.trip;
    if (now < appears || now + ahead > timeline.end) {
      shown.delete(id);
      continue;
    }
    const target = timeline.metres(now + ahead);
    let state = shown.get(id);
    if (!state || leap) {
      state = { metres: target, speed: (target - timeline.metres(now + ahead - 100)) * 10, target };
      shown.set(id, state);
    } else if (seconds > 0) {
      follow(state, target, seconds, pattern.route === "201" ? TRAIN : BUS);
    }
    const place = pointAt(pattern.shape, state.metres);
    if (!place) continue;
    vehicles.push({
      id, route: pattern.route, kind: pattern.route === "201" ? "train" : "bus",
      x: place[0], z: place[1], heading: place[2],
      // Live only while it is drawn where the bus reported itself to be.
      source: located && Math.abs(target - state.metres) < OFF_LINE ? "live" : "estimated",
    });
  }
  return vehicles;
}

/** Moves towards the target with real acceleration, never backwards and never above top speed. */
function follow(state: { metres: number; speed: number; target: number }, target: number, seconds: number, kind: typeof BUS): void {
  const steps = Math.ceil(seconds / 0.25), dt = seconds / steps, from = state.target;
  // New live data moves the target at once, so only believe speeds a vehicle can have.
  const pace = Math.min(kind.top, Math.max(0, (target - from) / seconds));
  for (let step = 1; step <= steps; step++) {
    const gap = target - pace * dt * (steps - step) - state.metres;
    const close = Math.sign(gap) * Math.min(Math.abs(gap), Math.sqrt(1.6 * Math.abs(gap)));
    const wish = Math.min(kind.top, Math.max(0, pace + close));
    state.speed += Math.min(1.4 * dt, Math.max(-2.5 * dt, wish - state.speed));
    state.metres += state.speed * dt;
  }
  state.target = target;
}

const patternOf = (id: string): Pattern | undefined => tripById.get(Number(id))?.pattern;

/** The words on the front of a vehicle, such as "Tuscany". */
export const headsignOf = (id: string): string | undefined => patternOf(id)?.headsign;

/** The line a vehicle follows, in world metres. */
export const shapeOf = (id: string): Path[] | undefined => file.shapes[patternOf(id)?.shape ?? ""];

const red = (direction: number) => file.shapes[file.patterns.find((p) => p.route === "201" && p.direction === direction)!.shape];
/** Red Line tracks through campus: north towards Tuscany, south towards Somerset-Bridlewood. */
export const redLine: { north: Path[]; south: Path[] } = { north: red(0), south: red(1) };
