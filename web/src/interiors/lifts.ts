import { Edge, heightOf, type Floors, type Lift, type Plan } from "./plan";

/** The doors of a lift on one floor: the middle of their sill and the direction into the room. */
export interface LiftDoor { lift: number; x: number; y: number; z: number; ax: number; az: number; /** Wall it stands in, or -1, and how far along. */ wall: number; at: number }

const HALF = 0.75;
/** Metres from the middle of the doors that count as stepping in. */
const CLOSE = 0.85;
/** Metres in front of the doors where people come out. */
const OUT = 1.1;
/** Most metres a ride moves anyone sideways. The race takes 1.7 m between two samples for a jump. */
const ASIDE = 1.4;

/** Seconds from stepping up to a lift until one comes out. In a race a ride must never beat the stairs: four for the doors, three for every floor. */
export function rideTime(from: number, to: number, racing: boolean): number {
  return racing ? 4 + 3 * Math.max(1, Math.round(Math.abs(to - from) / 4)) : 1;
}

/** The map knows where lifts are, not where their doors look. They stand in a wall close by, one above the other. */
export function liftDoors(plan: Plan): LiftDoor[] {
  return plan.lifts.flatMap(({ x, z, ax, az, stops }, lift) => {
    const choices = stops.map((y) => {
      const found: (LiftDoor & { away: number })[] = [];
      plan.walls.forEach(([i, x1, z1, x2, z2, kind], wall) => {
        if (kind !== Edge.Inner && kind !== Edge.Outer) return;
        const m = Math.hypot(x2 - x1, z2 - z1);
        const piece = plan.pieces[i]!;
        if (m < HALF * 2 || piece.slope || Math.abs(heightOf(piece, x1, z1) - y) > 0.1) return;
        const [ux, uz] = [(x2 - x1) / m, (z2 - z1) / m];
        if ((x - x1) * -uz + (z - z1) * ux < 0) return;
        const along = (x - x1) * ux + (z - z1) * uz;
        for (const at of [along, along - 0.8, along + 0.8].map((v) => Math.min(Math.max(v, HALF), m - HALF))) {
          const [px, pz] = [x1 + ux * at, z1 + uz * at];
          const away = Math.hypot(px - x, pz - z);
          if (away < 3.4) found.push({ lift, x: px, y, z: pz, ax: -uz, az: ux, wall, at, away });
        }
      });
      return found.length ? found : [{ lift, x, y, z, ax, az, wall: -1, at: 0, away: 3.4 }];
    });
    let best: LiftDoor[] = [];
    let least = Infinity;
    for (const first of choices[0]!) {
      const apart = (d: LiftDoor) => 4 * Math.hypot(d.x - first.x, d.z - first.z) + 1 - (d.ax * first.ax + d.az * first.az);
      const all = choices.map((list, k) => (k ? list.reduce((a, b) => (b.away + apart(b) < a.away + apart(a) ? b : a)) : first));
      const cost = all.reduce((sum, d) => sum + d.away + apart(d), 0);
      if (cost < least) [best, least] = [all, cost];
    }
    return best;
  });
}

interface Point { x: number; z: number }

/** The stop where a route goes on after a lift: the one that has a floor under the next metres of the line. Null when the route does not come by. */
export function stopOnRoute(floors: Floors, { x, z, stops }: Lift, points: readonly Point[], y: number): number | null {
  const last = points.findLastIndex((p) => Math.hypot(p.x - x, p.z - z) < 0.6);
  if (last < 0 || last === points.length - 1) return null;
  const ahead: Point[] = [];
  let left = 0;
  for (let i = last; i + 1 < points.length && ahead.length < 8; i++) {
    const [p, q] = [points[i]!, points[i + 1]!];
    const m = Math.hypot(q.x - p.x, q.z - p.z);
    for (left += m; left >= 1 && ahead.length < 8; left--) ahead.push({ x: q.x - ((q.x - p.x) * (left - 1)) / m, z: q.z - ((q.z - p.z) * (left - 1)) / m });
  }
  const under = (stop: number) => ahead.filter((p) => floors.floorAt(p.x, p.z, stop) !== null).length + (Math.abs(stop - y) < 0.5 ? 0 : 0.5);
  return stops.reduce((best, stop) => (under(stop) > under(best) ? stop : best));
}

/** Takes people to another floor when they step up to a lift and wait a moment: where their route goes on, or else the next one round. */
export class Lifts {
  private waited = 0;

  constructor(private readonly plan: Plan, private readonly floors: Floors, private readonly doors: LiftDoor[]) {}

  /** Where the person comes out, or null while there is no ride. */
  update(dt: number, person: { x: number; y: number; z: number; indoors: boolean }, route: readonly Point[] = [], racing = false): { x: number; y: number; z: number; heading: number } | null {
    const here = person.indoors ? this.doors.find((d) => Math.abs(d.y - person.y) < 0.6 && Math.hypot(d.x - person.x, d.z - person.z) < CLOSE) : undefined;
    if (!here) {
      this.waited = 0;
      return null;
    }
    const stops = this.doors.filter((d) => d.lift === here.lift);
    const goal = stopOnRoute(this.floors, this.plan.lifts[here.lift]!, route, here.y);
    const next = stops.find((d) => d.y === goal && d !== here) ?? stops[(stops.indexOf(here) + 1) % stops.length]!;
    this.waited += dt;
    if (next === here || this.waited < rideTime(here.y, next.y, racing)) return null;
    this.waited = 0;
    const [dx, dz] = [next.x + next.ax * OUT - person.x, next.z + next.az * OUT - person.z];
    const share = Math.min(1, ASIDE / Math.hypot(dx, dz));
    return { x: person.x + dx * share, y: next.y, z: person.z + dz * share, heading: (Math.atan2(next.ax, -next.az) * 180) / Math.PI };
  }
}
