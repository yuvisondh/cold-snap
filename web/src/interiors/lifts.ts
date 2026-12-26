import { Edge, heightOf, type Plan } from "./plan";

/** The doors of a lift on one floor: the middle of their sill and the direction into the room. */
export interface LiftDoor { lift: number; x: number; y: number; z: number; ax: number; az: number; /** Wall it stands in, or -1, and how far along. */ wall: number; at: number }

const HALF = 0.75;
/** Metres in front of the doors that count as stepping in, and seconds until the ride. */
const CLOSE = 0.85;
const WAIT = 1;

/** The map knows where lifts are, not where their doors look. They stand in the nearest wall on every floor. */
export function liftDoors(plan: Plan): LiftDoor[] {
  return plan.lifts.flatMap(({ x, z, ax, az, stops }, lift) => stops.map((y): LiftDoor => {
    let best: LiftDoor = { lift, x, y, z, ax, az, wall: -1, at: 0 };
    let least = 3.4;
    plan.walls.forEach(([i, x1, z1, x2, z2, kind], wall) => {
      if (kind !== Edge.Inner && kind !== Edge.Outer) return;
      const m = Math.hypot(x2 - x1, z2 - z1);
      const piece = plan.pieces[i]!;
      if (m < HALF * 2 || piece.slope || Math.abs(heightOf(piece, x1, z1) - y) > 0.1) return;
      const [ux, uz] = [(x2 - x1) / m, (z2 - z1) / m];
      if ((x - x1) * -uz + (z - z1) * ux < 0) return;
      const at = Math.min(Math.max((x - x1) * ux + (z - z1) * uz, HALF), m - HALF);
      const [px, pz] = [x1 + ux * at, z1 + uz * at];
      const away = Math.hypot(px - x, pz - z);
      if (away < least) [best, least] = [{ lift, x: px, y, z: pz, ax: -uz, az: ux, wall, at }, away];
    });
    return best;
  }));
}

/** Takes people to the next floor, going round, when they step up to a lift and wait a moment. */
export class Lifts {
  private waited = 0;

  constructor(private readonly doors: LiftDoor[]) {}

  /** Where the person comes out, or null while there is no ride. */
  update(dt: number, person: { x: number; y: number; z: number; indoors: boolean }): { x: number; y: number; z: number; heading: number } | null {
    const here = person.indoors ? this.doors.find((d) => Math.abs(d.y - person.y) < 0.6 && Math.hypot(d.x - person.x, d.z - person.z) < CLOSE) : undefined;
    this.waited = here ? this.waited + dt : 0;
    if (!here || this.waited < WAIT) return null;
    this.waited = 0;
    const stops = this.doors.filter((d) => d.lift === here.lift);
    const next = stops[(stops.indexOf(here) + 1) % stops.length]!;
    if (next === here) return null;
    return { x: next.x + next.ax * 1.1, y: next.y, z: next.z + next.az * 1.1, heading: (Math.atan2(next.ax, -next.az) * 180) / Math.PI };
  }
}
