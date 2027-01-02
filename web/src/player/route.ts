import type { Point, Route, RouteStep } from "../contracts";
import { STAND, type Input } from "./walker";

export interface Progress {
  /** Metres walked along the route and metres left. */
  along: number;
  left: number;
  secondsLeft: number;
  /** Which of `route.steps` the person is on. */
  step: number;
  /** Metres from the line, and whether that is far enough to ask for a new route. */
  off: number;
  offRoute: boolean;
  /** The instruction after the current one and how far away it is. Null on the last step. */
  next: { text: string; metres: number } | null;
  arrived: boolean;
}

interface Line {
  points: Point[];
  /** Metres from the start to each point. */
  along: number[];
  /** Which step each stretch between two points belongs to. */
  step: number[];
  last: number;
}

const lines = new WeakMap<Route, Line>();

/**
 * Where someone at (x, z) is on a route. Remembers the last answer, so a route that crosses itself does not jump about.
 * With `y`, the height of the feet, somebody on a bridge is not taken to be on the path below it, where the same route comes by later.
 */
export function routeProgress(route: Route, x: number, z: number, y?: number): Progress {
  let line = lines.get(route);
  if (!line) lines.set(route, (line = lineOf(route)));
  let found = nearest(line, x, z, line.last - 15, line.last + 40, y);
  if (found.off > 10) found = nearest(line, x, z, -Infinity, Infinity, y);
  line.last = found.along;

  const total = line.along.at(-1) ?? 0;
  const step = line.step[found.stretch] ?? 0;
  const end = line.along[line.step.lastIndexOf(step) + 1] ?? total;
  const next = route.steps[step + 1];
  const later = route.steps.slice(step + 1).reduce((sum, s) => sum + s.seconds, 0);
  const current = route.steps[step];
  const share = current ? Math.min(1, (end - found.along) / Math.max(current.metres, 0.1)) : 0;
  return {
    along: found.along,
    left: total - found.along,
    secondsLeft: later + share * (current?.seconds ?? 0),
    step,
    off: found.off,
    offRoute: found.off > (current?.kind === "indoor" ? 20 : 14),
    next: next ? { text: next.text, metres: Math.max(0, end - found.along) } : null,
    arrived: total - found.along < 5 && found.off < 5,
  };
}

function lineOf(route: Route): Line {
  const line: Line = { points: [], along: [], step: [], last: 0 };
  route.steps.forEach((step, i) => {
    for (const point of step.points) {
      const previous = line.points.at(-1);
      const gap = previous ? Math.hypot(point.x - previous.x, point.z - previous.z) : 0;
      if (previous && gap < 0.01) continue;
      if (previous) line.step.push(i);
      line.points.push(point);
      line.along.push((line.along.at(-1) ?? 0) + gap);
    }
  });
  return line;
}

/** Metres that the ground may lie above or below the line between two points of a route. */
const ROUGH = 2;

function nearest({ points, along }: Pick<Line, "points" | "along">, x: number, z: number, from: number, to: number, y?: number) {
  let best = { along: 0, off: Infinity, stretch: 0 }, least = Infinity;
  for (let i = 0; i + 1 < points.length; i++) {
    if (along[i + 1]! < from || along[i]! > to) continue;
    const a = points[i]!;
    const b = points[i + 1]!;
    const length = along[i + 1]! - along[i]!;
    // Only the part of this stretch between `from` and `to`.
    const low = Math.max(0, (from - along[i]!) / length);
    const high = Math.min(1, (to - along[i]!) / length);
    const t = Math.min(Math.max(((x - a.x) * (b.x - a.x) + (z - a.z) * (b.z - a.z)) / (length * length), low), high);
    const off = Math.hypot(x - a.x - (b.x - a.x) * t, z - a.z - (b.z - a.z) * t);
    // A metre up or down counts as much as four to the side: nobody is on a path below them because it is near.
    const far = off + (y === undefined ? 0 : 4 * Math.max(0, Math.abs(a.y + (b.y - a.y) * t - y) - ROUGH));
    if (far >= least) continue;
    least = far;
    best = { along: along[i]! + length * t, off, stretch: i };
  }
  return best;
}

/** Where the line takes a lift. `from` and `to` are the heights of the floors, x and z where it goes on. */
interface Ride { along: number; from: number; to: number; x: number; z: number }

/** Metres between two floors at least. */
const STOREY = 1.5;
/** Metres that a lift rises at least for each metre its doors stand further on. The steepest stairs rise 0.82. */
const STEEP = 0.88;

/** Whether a step is a ride in a lift. It takes far longer than its few metres: from one door to the other, and up to a metre on both sides. */
export const isLift = ({ kind, metres, seconds }: RouteStep): boolean => kind === "indoor" && seconds > 20 + 2 * metres;

/** Whether a line goes up or down between two points as no stairs do: in a lift, whose doors may stand elsewhere on the next floor. */
export function isRide(a: { x: number; y?: number; z: number }, b: { x: number; y?: number; z: number }): boolean {
  return Math.abs((b.y ?? 0) - (a.y ?? 0)) >= Math.max(STOREY, STEEP * Math.hypot(b.x - a.x, b.z - a.z));
}

/** Ticks that somebody stands before a lift before they go on without it. */
const PATIENCE = 480;

/** Half metres that each try goes back: hardly any to pass something thin that stands on the line, and far enough for whoever came down beside a ramp or stairs. */
const BACK = [2, 2, 18, 12];

/** Walks a person along a line of points by producing the same inputs a player would. */
export class Follow {
  private readonly line: Pick<Line, "points" | "along">;
  private readonly total: number;
  /** Metres along the line now, and the furthest so far. */
  private at = 0;
  private best = 0;
  /** Ticks since getting any further, or since the last try began. */
  private waited = 0;
  /** Failed tries at this spot. Each one goes back a little and tries again at a walk: straight on, then past the line on either side. */
  private tries = 0;
  /** Where the person walked, about every half metre, and how much of that to walk back. */
  private readonly trail: { x: number; z: number; at: number }[] = [];
  private back = 0;
  /** Whether it gave up because it got no further. */
  stuck = false;
  /** All lifts of the way, those still ahead, and ticks spent before the next one. */
  private readonly lifts: readonly Ride[];
  private readonly rides: Ride[] = [];
  private stood = 0;

  constructor(points: { x: number; y?: number; z: number }[], private readonly pace: 0 | 1 | 2 = 1) {
    const clean = points.filter((p, i) => !i || Math.hypot(p.x - points[i - 1]!.x, p.z - points[i - 1]!.z) > 0.01).map(({ x, z }) => ({ x, y: 0, z }));
    const along = [0];
    for (let i = 1; i < clean.length; i++) along.push(along[i - 1]! + Math.hypot(clean[i]!.x - clean[i - 1]!.x, clean[i]!.z - clean[i - 1]!.z));
    this.line = { points: clean, along };
    this.total = along.at(-1)!;
    points.forEach((point, i) => {
      if (!i || !isRide(points[i - 1]!, point)) return;
      const past = points.slice(0, i).reduce((sum, p, k) => sum + (k ? Math.hypot(p.x - points[k - 1]!.x, p.z - points[k - 1]!.z) : 0), 0);
      this.rides.push({ along: past, from: points[i - 1]!.y ?? 0, to: point.y ?? 0, x: point.x, z: point.z });
    });
    this.lifts = [...this.rides];
  }

  /** Whether it stands before a lift. */
  get waiting(): boolean {
    return this.stood > 0;
  }

  /** Whether somebody who is put here has come out of a lift of the way, and was not sent somewhere else. They may have got in before it stood there to wait, or after it gave up. */
  rode(x: number, z: number, y?: number): boolean {
    return this.lifts.some((ride) => y !== undefined && Math.abs(y - ride.to) < 1 && Math.hypot(x - ride.x, z - ride.z) < 3 && Math.abs(this.at - ride.along) < 4);
  }

  /** Metres left. */
  get left(): number {
    return this.total - this.at;
  }

  /**
   * The input for the next tick, or null when there, or when it cannot get any further. With `y`, the height of the feet, it waits for lifts.
   * `indoors` walls stand close to the line: it slows down for a sharp corner and does not cut it.
   */
  next(x: number, z: number, y?: number, indoors = false): Input | null {
    const [ride] = this.rides;
    if (ride && y !== undefined) {
      const there = Math.abs(y - ride.to) < Math.abs(y - ride.from);
      if (there || this.stood > PATIENCE) {
        // Somewhere on the same floor the line may come by again: only a lift that is near counts.
        if (!there || this.at > ride.along - 4) {
          this.rides.shift();
          this.at = this.best = Math.max(this.at, ride.along);
          this.stood = this.waited = this.tries = this.back = this.trail.length = 0;
        }
      } else if (this.at > ride.along - 0.5) {
        // Up to the doors, which are in the wall between here and the shaft, until they open.
        this.stood++;
        return { ...this.towards(this.pointAt(ride.along), x, z, 0), push: 6 };
      }
    }
    const here = nearest(this.line, x, z, this.at - 1, Math.min(this.at + 5, y === undefined ? Infinity : (this.rides[0]?.along ?? Infinity)));
    if (!this.back && here.off < 4) this.at = Math.max(this.at, here.along);
    const end = this.line.points.at(-1)!;
    const near = Math.hypot(end.x - x, end.z - z);
    // The way may pass right under its own end, on another floor, and a lift may open right beside it.
    if ((y === undefined || !this.rides.length) && ((near < 0.5 && this.left < 2) || (this.left < 0.3 && here.off < 1.2))) return null;

    this.waited++;
    if (this.at > this.best + 0.25) {
      if (this.at > this.best + 1) this.tries = 0;
      this.best = this.at;
      this.waited = 0;
    } else if (this.tries > BACK.length) {
      this.stuck = true;
      return null;
    }

    const last = this.trail.at(-1);
    if (this.back) {
      // Its own footsteps are the way back most likely to be free. A room wall can still close behind somebody.
      if (this.waited > 60 + this.tries * 60) this.back = this.waited = 0;
      else if (last && Math.hypot(last.x - x, last.z - z) > 0.3) return this.towards(last, x, z, 1);
      else {
        this.trail.pop();
        if (last) this.at = last.at;
        if (--this.back && this.trail.length) return this.towards(this.trail.at(-1)!, x, z, 1);
        this.back = this.waited = 0;
      }
    } else if (this.waited > 60 + 22 * (BACK[this.tries - 1] ?? 0)) {
      // On the wrong side of a wall, or caught on something: go back and take it slower.
      this.tries++;
      this.back = BACK[this.tries - 1] ?? 0;
      this.waited = 0;
    } else if (!last || Math.hypot(last.x - x, last.z - z) > 0.5) {
      this.trail.push({ x, z, at: this.at });
      if (this.trail.length > 60) this.trail.shift();
    }

    const far = Math.min(this.total, this.at + 1.3);
    const sight = indoors ? this.sight(x, z, far) : far;
    const target = this.pointAt(sight);
    if (this.tries > 1) {
      // Something thin stands on the line itself: pass it on one side, then the other.
      const side = this.tries % 2 ? 0.7 : -0.7;
      const length = Math.hypot(target.x - x, target.z - z) || 1;
      [target.x, target.z] = [target.x - ((target.z - z) / length) * side, target.z + ((target.x - x) / length) * side];
    }
    // Runners need to slow down before a corner, or they miss narrow doors.
    const soon = this.pointAt(Math.min(this.total, this.at + 3));
    const later = this.pointAt(Math.min(this.total, this.at + 4.5));
    const straight = ((soon.x - x) * (later.x - soon.x) + (soon.z - z) * (later.z - soon.z)) / ((Math.hypot(soon.x - x, soon.z - z) * Math.hypot(later.x - soon.x, later.z - soon.z)) || 1);
    const pace = this.tries || sight < far ? 0 : straight < 0.6 && this.pace === 2 ? 1 : this.pace;
    return { ...this.towards(target, x, z, pace), push: near < 1.5 ? 6 : 15 };
  }

  private towards(target: { x: number; z: number }, x: number, z: number, pace: 0 | 1 | 2): Input {
    const direction = Math.atan2(target.x - x, -(target.z - z));
    return { ...STAND, angle: Math.round((direction / (2 * Math.PI)) * 256) & 255, push: 15, pace };
  }

  /** How far along the line to walk towards: `far`, or less where that would cut a corner by more than the ways keep from walls. */
  private sight(x: number, z: number, far: number): number {
    const { points, along } = this.line;
    const least = Math.min(far, this.at + 0.4);
    for (let end = far; end > least; end -= 0.1) {
      const to = this.pointAt(end);
      const [dx, dz] = [to.x - x, to.z - z];
      const length = Math.hypot(dx, dz) || 1;
      if (points.every((p, i) => along[i]! <= this.at || along[i]! >= end || Math.abs((p.x - x) * dz - (p.z - z) * dx) / length < 0.12)) return end;
    }
    return least;
  }

  private pointAt(distance: number): { x: number; z: number } {
    const { points, along } = this.line;
    let i = 0;
    while (i + 2 < points.length && along[i + 1]! < distance) i++;
    const t = (distance - along[i]!) / (along[i + 1]! - along[i]!);
    return { x: points[i]!.x + (points[i + 1]!.x - points[i]!.x) * t, z: points[i]!.z + (points[i + 1]!.z - points[i]!.z) * t };
  }
}
