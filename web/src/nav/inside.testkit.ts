import type { Point, Route } from "../contracts";
import { contains, Edge, Floors, heightOf, type Plan } from "../interiors/plan";
import type { Fronts } from "./outside";

/**
 * Judges a way by the drawn rooms alone. It knows nothing of the graph, so it cannot share a mistake with the search.
 */
export type Cause = "wall" | "floor" | "door";
/** What is wrong, where, and metres walked until then. */
export interface Fault { cause: Cause; x: number; y: number; z: number; at: number; step: number }

const STEP = 0.25;
/** Metres from the middle of a door at which somebody may pass between rooms and the open air. */
const SILL = 2.6;
const HASH = 4;
/** From the feet: walls that end lower are stepped over, those that begin higher walked under. */
const KNEE = 0.35;
const HEAD = 1.75;

export class Judge {
  readonly floors: Floors;
  private readonly walls = new Map<string, number[]>();
  private readonly drawn = new Map<string, number[]>();

  /** `fronts` are the walls that the building models draw, also those that end on the floor of a room. */
  constructor(private readonly plan: Plan, private readonly fronts: Fronts["walls"] = []) {
    this.floors = new Floors(plan.pieces);
    const file = (squares: Map<string, number[]>, i: number, x1: number, z1: number, x2: number, z2: number) => {
      for (const square of squaresOf(x1, z1, x2, z2)) {
        const list = squares.get(square);
        if (list) list.push(i);
        else squares.set(square, [i]);
      }
    };
    plan.walls.forEach(([, x1, z1, x2, z2, kind], i) => { if (kind === Edge.Inner || kind === Edge.Outer) file(this.walls, i, x1, z1, x2, z2); });
    fronts.forEach(([, x1, z1, x2, z2], i) => file(this.drawn, i, x1, z1, x2, z2));
  }

  /** A place where a way goes through a wall of a building model, or null. Outdoors a way is a straight line between two points, and the ground is not: there a wall counts that is in the way at both heights. */
  pierced(route: Route, ground: (x: number, z: number) => number): { x: number; z: number } | null {
    let a = route.steps[0]?.points[0];
    for (const { kind, points } of route.steps) for (const b of points) {
      if (a) for (const square of squaresOf(a.x, a.z, b.x, b.z)) for (const i of this.drawn.get(square) ?? []) {
        const [, x1, z1, x2, z2, low, high] = this.fronts[i]!;
        const t = meet(a.x, a.z, b.x, b.z, x1, z1, x2, z2);
        if (t === null) continue;
        const [x, z, line] = [a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t, a.y + (b.y - a.y) * t];
        const feet = kind === "outdoor" && Math.abs(ground(x, z) - line) < 1 ? [line, ground(x, z)] : [line];
        if (feet.every((y) => low < y + HEAD && high > y + KNEE)) return { x, z };
      }
      a = b;
    }
    return null;
  }

  /** Whether a straight line at height y goes through a wall of the rooms. Openings and steps are not walls. */
  crosses(ax: number, az: number, bx: number, bz: number, y: number): boolean {
    for (const square of squaresOf(ax, az, bx, bz)) for (const i of this.walls.get(square) ?? []) {
      const [piece, x1, z1, x2, z2] = this.plan.walls[i]!;
      const t = meet(ax, az, bx, bz, x1, z1, x2, z2);
      if (t === null) continue;
      const floor = heightOf(this.plan.pieces[piece]!, ax + (bx - ax) * t, az + (bz - az) * t);
      if (Math.abs(floor - y) < 1) return true;
    }
    return false;
  }

  /** Everything wrong with a way for somebody who begins at `start`, at most one fault of a kind for every 3 m. */
  faults(route: Route, start: Point, ground: (x: number, z: number) => number): Fault[] {
    const { floors, plan } = this;
    const faults: Fault[] = [];
    let { x, y, z } = start;
    let walked = 0;
    let inside = floors.floorAt(x, z, y) !== null;
    const note = (cause: Cause, step: number) => {
      const last = faults.findLast((f) => f.cause === cause);
      if (!last || walked - last.at > 3) faults.push({ cause, x, y, z, at: walked, step });
    };
    // Outside, the bare ground may lie below the deck in front of a door.
    const doorAt = (px: number, pz: number) => plan.doors.find((d) => Math.hypot(d.x - px, d.z - pz) < SILL && (!inside || Math.abs(d.y - y) < 1.2));
    route.steps.forEach((step, k) => {
      // A lift is the only thing that changes the floor in one go.
      if (step.kind === "indoor" && step.metres < 1 && step.seconds > 20) {
        const end = step.points.at(-1)!;
        if (Math.hypot(end.x - x, end.z - z) > 1) note("floor", k);
        // One steps in on the old floor. The next step begins on the new one.
        [x, y, z] = [end.x, route.steps[k + 1]?.points[0]?.y ?? end.y, end.z];
        inside = floors.floorAt(x, z, y) !== null;
        return;
      }
      for (const p of step.points) {
        const [fromX, fromZ] = [x, z];
        const length = Math.hypot(p.x - x, p.z - z);
        const n = Math.max(1, Math.ceil(length / STEP));
        for (let s = 1; s <= n; s++) {
          const [nx, nz] = [fromX + ((p.x - fromX) * s) / n, fromZ + ((p.z - fromZ) * s) / n];
          if (inside && this.crosses(x, z, nx, nz, y)) note("wall", k);
          const door = doorAt(x, z) ?? doorAt(nx, nz);
          let floor = floors.floorAt(nx, nz, inside ? y : ground(nx, nz)) ?? (door && !inside && step.kind !== "outdoor" ? floors.floorAt(nx, nz, door.y) : null);
          const passes = (floor !== null) === inside || door;
          // An outdoor bridge or path may lead over the rooms of a cellar without going into them.
          if (!passes && !inside && step.kind === "outdoor") floor = null;
          else if (!passes) note(inside && step.kind !== "outdoor" ? "floor" : "door", k);
          inside = floor !== null;
          [x, z, y] = [nx, nz, floor ?? ground(nx, nz)];
          walked += length / n;
        }
      }
    });
    return faults;
  }

  /** The squares of half a metre that somebody can get to on foot from these spots, floor by floor and through no wall. */
  reached(from: Point[]): Set<string> {
    const seen = new Set<string>();
    const open: Point[] = [];
    const visit = (x: number, z: number, near: number) => {
      const y = this.floors.floorAt(x, z, near);
      const name = y === null ? "" : squareOf(x, y, z);
      if (y === null || seen.has(name)) return;
      seen.add(name);
      open.push({ x, y, z });
    };
    for (const p of from) visit(Math.round(p.x * 2) / 2, Math.round(p.z * 2) / 2, p.y);
    for (let here = open.pop(); here; here = open.pop()) {
      for (const [dx, dz] of [[0.5, 0], [-0.5, 0], [0, 0.5], [0, -0.5]] as const) {
        if (!this.crosses(here.x, here.z, here.x + dx, here.z + dz, here.y)) visit(here.x + dx, here.z + dz, here.y);
      }
    }
    return seen;
  }

  /** Places to stand on every floor, about `gap` metres apart and `room` metres from every wall. */
  grid(gap: number, room = 0.35): (Point & { place: string | null; kind: string })[] {
    const out: (Point & { place: string | null; kind: string })[] = [];
    this.plan.pieces.forEach((piece, i) => {
      const xs = piece.rings[0]!.filter((_, k) => k % 2 === 0);
      const zs = piece.rings[0]!.filter((_, k) => k % 2 === 1);
      for (let x = Math.ceil(Math.min(...xs) / gap) * gap; x <= Math.max(...xs); x += gap) {
        for (let z = Math.ceil(Math.min(...zs) / gap) * gap; z <= Math.max(...zs); z += gap) {
          if (!contains(piece.rings, x, z)) continue;
          const y = heightOf(piece, x, z);
          if (this.floors.under(x, z, y) !== i || [[room, 0], [-room, 0], [0, room], [0, -room]].some(([dx, dz]) => this.crosses(x, z, x + dx!, z + dz!, y))) continue;
          out.push({ x, y, z, place: piece.place, kind: piece.kind });
        }
      }
    });
    return out;
  }
}

/** Name of a square on its floor. Floors lie further than 2 m apart. */
export const squareOf = (x: number, y: number, z: number) => `${Math.round(x * 2)},${Math.round(z * 2)},${Math.round(y / 2)}`;

/** The squares of the map that a line may lie in. */
function* squaresOf(ax: number, az: number, bx: number, bz: number): Generator<string> {
  for (let c = Math.floor(Math.min(ax, bx) / HASH); c <= Math.floor(Math.max(ax, bx) / HASH); c++) {
    for (let r = Math.floor(Math.min(az, bz) / HASH); r <= Math.floor(Math.max(az, bz) / HASH); r++) yield `${c},${r}`;
  }
}

/** How far along a to b it meets the other line, 0 to 1, or null. */
function meet(ax: number, az: number, bx: number, bz: number, cx: number, cz: number, dx: number, dz: number): number | null {
  const [rx, rz, sx, sz] = [bx - ax, bz - az, dx - cx, dz - cz];
  const cross = rx * sz - rz * sx;
  if (Math.abs(cross) < 1e-9) return null;
  const t = ((cx - ax) * sz - (cz - az) * sx) / cross;
  const u = ((cx - ax) * rz - (cz - az) * rx) / cross;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? t : null;
}
