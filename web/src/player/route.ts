import type { Point, Route } from "../contracts";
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

/** Where someone at (x, z) is on a route. Remembers the last answer, so a route that crosses itself does not jump about. */
export function routeProgress(route: Route, x: number, z: number): Progress {
  let line = lines.get(route);
  if (!line) lines.set(route, (line = lineOf(route)));
  let found = nearest(line, x, z, line.last - 15, line.last + 40);
  if (found.off > 10) found = nearest(line, x, z, -Infinity, Infinity);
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

function nearest({ points, along }: Pick<Line, "points" | "along">, x: number, z: number, from: number, to: number) {
  let best = { along: 0, off: Infinity, stretch: 0 };
  for (let i = 0; i + 1 < points.length; i++) {
    if (along[i + 1]! < from || along[i]! > to) continue;
    const a = points[i]!;
    const b = points[i + 1]!;
    const length = along[i + 1]! - along[i]!;
    const t = Math.min(Math.max(((x - a.x) * (b.x - a.x) + (z - a.z) * (b.z - a.z)) / (length * length), 0), 1);
    const off = Math.hypot(x - a.x - (b.x - a.x) * t, z - a.z - (b.z - a.z) * t);
    if (off < best.off) best = { along: along[i]! + length * t, off, stretch: i };
  }
  return best;
}

/** Walks a person along a line of points by producing the same inputs a player would. */
export class Follow {
  readonly pace: 0 | 1 | 2;
  private readonly line: Pick<Line, "points" | "along">;
  private at = 0;
  private best = 0;
  private stuck = 0;
  private dodge = 0;

  constructor(points: { x: number; z: number }[], pace: 0 | 1 | 2 = 1) {
    this.pace = pace;
    const clean = points.filter((p, i) => !i || Math.hypot(p.x - points[i - 1]!.x, p.z - points[i - 1]!.z) > 0.01).map((p) => ({ ...p, y: 0 }));
    const along = [0];
    for (let i = 1; i < clean.length; i++) along.push(along[i - 1]! + Math.hypot(clean[i]!.x - clean[i - 1]!.x, clean[i]!.z - clean[i - 1]!.z));
    this.line = { points: clean, along };
  }

  /** Metres left. */
  get left(): number {
    return this.line.along.at(-1)! - this.at;
  }

  /** The input for the next tick, or null when there, or when it cannot get any further. */
  next(x: number, z: number): Input | null {
    const { points, along } = this.line;
    const total = along.at(-1)!;
    const here = nearest(this.line, x, z, this.at - 1, this.at + 6);
    if (here.off < 6) this.at = Math.max(this.at, here.along);
    const end = points.at(-1)!;
    if (Math.hypot(end.x - x, end.z - z) < 0.5 || (total - this.at < 0.3 && here.off < 1.2)) return null;

    if (this.at > this.best + 0.25) {
      this.best = this.at;
      this.stuck = 0;
      this.dodge = 0;
    } else if (++this.stuck > 60 * 15) {
      return null;
    }
    // Caught behind something: step to one side for a moment, then the other, wider each time.
    if (this.stuck > 45) this.dodge = Math.floor((this.stuck - 45) / 40);
    const target = this.pointAt(Math.min(total, this.at + (this.dodge ? 2.5 : 1.3)));
    let direction = Math.atan2(target.x - x, -(target.z - z));
    if (this.stuck > 45 && (this.stuck - 45) % 40 < 28) direction += (this.dodge % 2 ? -1 : 1) * Math.min(0.7 + this.dodge * 0.25, 2);
    const slow = Math.hypot(end.x - x, end.z - z) < 1.5 ? 6 : 15;
    return { ...STAND, angle: Math.round((direction / (2 * Math.PI)) * 256) & 255, push: slow, pace: this.pace };
  }

  private pointAt(distance: number): { x: number; z: number } {
    const { points, along } = this.line;
    let i = 0;
    while (i + 2 < points.length && along[i + 1]! < distance) i++;
    const t = (distance - along[i]!) / (along[i + 1]! - along[i]!);
    return { x: points[i]!.x + (points[i + 1]!.x - points[i]!.x) * t, z: points[i]!.z + (points[i + 1]!.z - points[i]!.z) * t };
  }
}
