import type { Vehicle } from "../contracts";
import type { Path } from "../transit";
import { BUS } from "./bus";
import type { Segment } from "./lanes";
import { Line, type Pose, type XZ } from "./line";
import type { Disc } from "./traffic";

export interface Bus {
  /** Stays the same when a bus starts its next trip. */
  key: string;
  id: string;
  route: string;
  long: boolean;
  line: Line;
  /** Front end, metres along the line, and speed. */
  s: number;
  v: number;
  /** Where the timetable wants its front end. */
  goal: number;
  doors: number;
  stood: number;
  braking: boolean;
  /** Stretch of the line where it drives one lane to the left, round a bus that waits at a stop. */
  pass: { from: number; to: number; round: Bus } | null;
}

/** How far to the left it goes, and the metres it takes to get there. */
const ASIDE = 3.4;
const SWING = 14;

/** Position on the bus's path, metres behind its front end. */
export function busAt(bus: Bus, behind: number, out: Pose = pose()): Pose {
  const s = bus.s - behind;
  bus.line.at(s, out);
  if (bus.pass) {
    const aside = ASIDE * ease((s - bus.pass.from) / SWING) * (1 - ease((s - bus.pass.to) / SWING));
    out.x += out.dz * aside;
    out.z -= out.dx * aside;
  }
  return out;
}

const ease = (t: number) => {
  const c = Math.min(Math.max(t, 0), 1);
  return c * c * (3 - 2 * c);
};

const CELL = 8;
const pose = (): Pose => ({ x: 0, y: 0, z: 0, dx: 0, dz: 1 });

/** Moves a bus line from the middle of the street, where the timetable draws it, into the right-hand lane. */
export class BusRoads {
  private readonly cells = new Map<string, { x: number; z: number; dx: number; dz: number; motorway: boolean }[]>();

  constructor(lanes: Segment[], private readonly heightAt: (x: number, z: number) => number, private readonly onBridge: (x: number, z: number) => number) {
    for (const { line, turn, rank } of lanes) {
      if (turn) continue;
      for (let s = 0; s <= line.length; s += 3) {
        const { x, z, dx, dz } = line.at(s);
        const key = `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`;
        const cell = this.cells.get(key) ?? [];
        cell.push({ x, z, dx, dz, motorway: rank === 6 });
        this.cells.set(key, cell);
      }
    }
  }

  line(path: Path): Line {
    const middle = new Line(path.points, 3, false);
    const count = Math.max(4, Math.round(middle.length / 3) + 1);
    const step = middle.length / (count - 1);
    const at = Array.from({ length: count }, (_, i) => middle.at(i * step));
    let motorway = false;
    const offsets = at.map((p) => {
      let best: number | null = null;
      const [cx, cz] = [Math.floor(p.x / CELL), Math.floor(p.z / CELL)];
      for (let i = cx - 1; i <= cx + 1; i++) for (let k = cz - 1; k <= cz + 1; k++) for (const lane of this.cells.get(`${i},${k}`) ?? []) {
        if (lane.dx * p.dx + lane.dz * p.dz < 0.85) continue;
        const [ox, oz] = [lane.x - p.x, lane.z - p.z];
        const right = ox * -p.dz + oz * p.dx;
        if (Math.abs(ox * p.dx + oz * p.dz) > 2.5 || Math.abs(right) > 7.5) continue;
        // The lane furthest to the right is where the stops are.
        if (best === null || right > best) best = right;
        motorway ||= lane.motorway;
      }
      return best;
    });
    const filled = fill(offsets);
    const reach = 4;
    const average = (values: number[], i: number) => {
      let [sum, weight] = [0, 0];
      for (let k = -reach; k <= reach; k++) {
        const w = reach + 1 - Math.abs(k);
        sum += values[Math.min(Math.max(i + k, 0), values.length - 1)]! * w;
        weight += w;
      }
      return sum / weight;
    };
    const side = filled.map((_, i) => average(filled, i));
    const [xs, zs] = [at.map((p) => p.x), at.map((p) => p.z)];
    const points = at.map((p, i): XZ => {
      // Rounded corners: a bus cannot turn on the spot.
      const [x, z] = i < reach || i >= count - reach ? [p.x, p.z] : [average(xs, i), average(zs, i)];
      const [a, b] = [at[Math.max(i - 2, 0)]!, at[Math.min(i + 2, count - 1)]!];
      const length = Math.hypot(b.x - a.x, b.z - a.z) || 1;
      return [x - ((b.z - a.z) / length) * side[i]!, z + ((b.x - a.x) / length) * side[i]!];
    });
    roundOff(points);
    return new Line(points, 2).drapeLater(motorway ? this.heightAt : this.onBridge);
  }
}

/** Widens corners tighter than a bus can turn, about 9 m; points are 3 m apart. */
function roundOff(points: XZ[]): void {
  for (let round = 0; round < 60; round++) {
    let sharp = false;
    for (let i = 1; i < points.length - 1; i++) {
      const [a, p, b] = [points[i - 1]!, points[i]!, points[i + 1]!];
      const [ux, uz, vx, vz] = [p[0] - a[0], p[1] - a[1], b[0] - p[0], b[1] - p[1]];
      if (Math.abs(Math.atan2(ux * vz - uz * vx, ux * vx + uz * vz)) < 0.32) continue;
      sharp = true;
      points[i] = [p[0] * 0.5 + (a[0] + b[0]) * 0.25, p[1] * 0.5 + (a[1] + b[1]) * 0.25];
    }
    if (!sharp) return;
  }
}

/** Gaps (junctions, bus loops) run straight from one known value to the next; unknown roads keep 1.5 m to the right. */
function fill(values: (number | null)[]): number[] {
  const out: number[] = [];
  let last = -1;
  values.forEach((value, i) => {
    if (value === null) return;
    const before = last < 0 ? value : values[last]!;
    for (let k = last + 1; k < i; k++) {
      const straight = before + ((value - before) * (k - last)) / (i - last);
      const alone = Math.min(k - last, i - k) * 3 > 40;
      out[k] = alone ? 1.5 : straight;
    }
    out[i] = value;
    last = i;
  });
  for (let k = last + 1; k < values.length; k++) out[k] = last < 0 || k - last > 13 ? 1.5 : values[last]!;
  return out;
}

export const busLength = (long: boolean) => (long ? BUS.front.nose - BUS.joint + BUS.rear.nose - BUS.rear.tail : BUS.city.nose - BUS.city.tail);

/** Buses from the timetable or the live feed. They keep to their lane and wait for cars in front of them. */
export class Buses {
  readonly all = new Map<string, Bus>();
  private made = 0;
  private readonly lines = new Map<Path, Line>();

  constructor(private readonly roads: BusRoads, private readonly shapeOf: (id: string) => Path[]) {}

  /** `cars` are the things on the road that buses must not hit. */
  update(vehicles: Vehicle[], dt: number, cars: Disc[]): void {
    const now = new Map(vehicles.filter((v) => v.kind === "bus").map((v) => [v.id, v]));
    const gone = [...this.all.values()].filter((bus) => !now.has(bus.id));
    for (const [id, vehicle] of now) {
      const known = this.all.get(id);
      const path = nearestPath(this.shapeOf(id), vehicle);
      if (!path) continue;
      let line = this.lines.get(path);
      if (!line) this.lines.set(path, (line = this.roads.line(path)));
      let bus = known;
      if (!bus) {
        // A bus at the end of its trip becomes the next trip on the same spot.
        const index = gone.findIndex((b) => b.long === isLong(vehicle.route) && distance(b, vehicle) < 25);
        const before = index < 0 ? null : gone.splice(index, 1)[0]!;
        const target = line.nearest(vehicle.x, vehicle.z).s;
        bus = { key: before?.key ?? `bus${this.made++}`, id, route: vehicle.route, long: isLong(vehicle.route), line, s: target + 5, goal: target + 5, v: 0, doors: 0, stood: 0, braking: true, pass: null };
        if (before) {
          const p = busAt(before, 0);
          this.all.delete(before.id);
          bus.s = line.nearest(p.x, p.z).s;
        } else this.makeRoom(bus);
        this.all.set(id, bus);
      } else if (bus.line !== line) {
        const p = busAt(bus, 0);
        bus.pass = null;
        bus.line = line;
        bus.s = line.nearest(p.x, p.z).s;
        bus.goal = line.nearest(vehicle.x, vehicle.z).s;
      }
      this.move(bus, vehicle, dt, cars);
    }
    for (const bus of gone) this.all.delete(bus.id);
  }

  private move(bus: Bus, vehicle: Vehicle, dt: number, cars: Disc[]): void {
    const { line } = bus;
    // Looks only around the last place, because some lines use the same street twice.
    let near = line.nearest(vehicle.x, vehicle.z, bus.goal - 25, bus.goal + 30);
    if (near.distance > 14) near = line.nearest(vehicle.x, vehicle.z);
    // The timetable moves the middle of a bus; `s` is its front end.
    bus.goal = near.s + 5;
    const target = bus.goal;
    const gap = target - bus.s;
    const before = bus.v;
    if (gap > 160 || gap < -60) {
      bus.s = target;
      bus.v = 0;
      bus.pass = null;
      this.makeRoom(bus);
      return;
    }
    let v = Math.min(Math.max(gap * 0.9, 0), 18, bus.v + 1.6 * dt);
    if (bus.pass && bus.s < bus.pass.to + 1) {
      // The other bus may have rolled on a little: merge only in front of it.
      const front = busAt(bus.pass.round, 0);
      const near = line.nearest(front.x, front.z, bus.s - 20, bus.pass.to + 20);
      if (near.distance < 2.5) bus.pass.to = Math.max(bus.pass.to, near.s + 3);
    }
    if (bus.pass && bus.s - busLength(bus.long) > bus.pass.to + SWING) bus.pass = null;
    const others = [...this.all.values()].filter((b) => b !== bus && Math.abs(b.line.at(b.s).x - line.at(bus.s).x) < 60);
    // Lets a bus that is passing go first.
    if (!bus.pass && others.some((b) => b.pass?.round === bus && b.goal - b.s > 5 && b.s < b.pass.to + SWING + busLength(b.long))) v = 0;
    const sight = 14 + v * 2.4;
    const p = pose();
    const blocks = (t: Disc) => (t.x - p.x) ** 2 + (t.z - p.z) ** 2 < (t.radius + 1.45) ** 2;
    const buses = others.map((b) => ({ b, discs: discs(b) }));
    for (let d = 0; d < sight; d += 1.2) {
      busAt(bus, -d, p);
      const other = buses.find((o) => o.discs.some(blocks))?.b;
      if (!other && !cars.some(blocks)) continue;
      const room = other && !bus.pass ? 12 : 1.8;
      v = Math.min(v, Math.max(0, (d - room) / 1.6));
      if (other && !bus.pass && other.v < 0.2 && gap > 14 && d > 10) this.overtake(bus, other, d, cars, buses);
      break;
    }
    bus.v = v;
    bus.s += v * dt;
    bus.braking = v < before - 0.5 * dt || v < 0.2;
    bus.stood = v < 0.05 && gap < 4 ? bus.stood + dt : 0;
    const open = bus.stood > 0.8 && bus.stood < 9;
    bus.doors = Math.min(Math.max(bus.doors + (open ? dt : -dt) / 1.4, 0), 1);
  }

  /** Pulls out when the lane beside the waiting bus is free. */
  private overtake(bus: Bus, round: Bus, distance: number, cars: Disc[], buses: { b: Bus; discs: Disc[] }[]): void {
    const length = busLength(round.long);
    bus.pass = { from: bus.s - 1, to: bus.s + distance + length + 3, round };
    const p = pose();
    const things = [...cars, ...buses.flatMap((o) => o.discs)];
    for (let d = 2; d < distance + length + 3 + SWING * 2; d += 1.5) {
      busAt(bus, -d, p);
      if (!things.some((t) => (t.x - p.x) ** 2 + (t.z - p.z) ** 2 < (t.radius + 1.45) ** 2)) continue;
      bus.pass = null;
      return;
    }
  }

  private others(bus: Bus): Disc[] {
    return [...this.all.values()].filter((b) => b !== bus).flatMap(discs);
  }

  /** Two buses can be due at the same stop: the later one waits behind. */
  private makeRoom(bus: Bus): void {
    const others = this.others(bus);
    for (let i = 0; i < 40 && discs(bus).some((d) => others.some((o) => Math.hypot(o.x - d.x, o.z - d.z) < o.radius + d.radius + 0.3)); i++) bus.s -= 2;
  }
}

const isLong = (route: string) => route === "303";

function nearestPath(paths: Path[], { x, z }: { x: number; z: number }): Path | undefined {
  if (paths.length < 2) return paths[0];
  const away = (path: Path) => Math.min(...path.points.map(([px, pz]) => (px - x) ** 2 + (pz - z) ** 2));
  return paths.reduce((best, path) => (away(path) < away(best) ? path : best));
}

const distance = (bus: Bus, { x, z }: { x: number; z: number }) => {
  const p = busAt(bus, 0);
  return Math.hypot(p.x - x, p.z - z);
};

/** Circles along the bus, for others to keep away from. */
export function discs(bus: Bus): Disc[] {
  const length = busLength(bus.long);
  return Array.from({ length: Math.ceil(length / 2) }, (_, i) => {
    const p = busAt(bus, 1.2 + (i * (length - 2.4)) / (Math.ceil(length / 2) - 1));
    return { x: p.x, z: p.z, radius: 1.35 };
  });
}

/** Where the bus will be in the next few seconds. */
export function ahead(bus: Bus): Disc[] {
  if (bus.v < 0.3) return [];
  return Array.from({ length: Math.ceil((bus.v * 3.2) / 2) }, (_, i) => {
    const p = busAt(bus, -1 - i * 2);
    return { x: p.x, z: p.z, radius: 1.35 };
  });
}

/** Rear axle and front axle (or joint) of each rigid part. */
export function busPoses(bus: Bus): { part: "city" | "front" | "rear"; back: Pose; front: Pose }[] {
  const at = (behind: number) => busAt(bus, behind);
  const main = bus.long ? BUS.front : BUS.city;
  const parts: ReturnType<typeof busPoses> = [{ part: bus.long ? "front" : "city", back: at(main.nose), front: at(main.nose - main.base) }];
  if (bus.long) {
    const joint = main.nose - BUS.joint;
    parts.push({ part: "rear", back: at(joint + BUS.rear.base), front: at(joint) });
  }
  return parts;
}
