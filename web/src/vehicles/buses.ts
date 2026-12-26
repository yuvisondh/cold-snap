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
  doors: number;
  stood: number;
  braking: boolean;
}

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
    return new Line(points, 2).drape(motorway ? this.heightAt : this.onBridge, 2, 0);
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
        bus = { key: before?.key ?? `bus${this.made++}`, id, route: vehicle.route, long: isLong(vehicle.route), line, s: target, v: 0, doors: 0, stood: 0, braking: true };
        if (before) {
          const p = before.line.at(before.s);
          this.all.delete(before.id);
          bus.s = line.nearest(p.x, p.z).s;
        } else this.makeRoom(bus);
        this.all.set(id, bus);
      } else if (bus.line !== line) {
        const p = bus.line.at(bus.s);
        bus.line = line;
        bus.s = line.nearest(p.x, p.z).s;
      }
      this.move(bus, vehicle, dt, cars);
    }
    for (const bus of gone) this.all.delete(bus.id);
  }

  private move(bus: Bus, vehicle: Vehicle, dt: number, cars: Disc[]): void {
    const { line } = bus;
    const target = line.nearest(vehicle.x, vehicle.z, bus.s - 40, bus.s + 140).s + 5;
    const gap = target - bus.s;
    const before = bus.v;
    if (gap > 110 || gap < -45) {
      bus.s = target;
      bus.v = 0;
      this.makeRoom(bus);
      return;
    }
    let v = Math.min(Math.max(gap * 0.9, 0), 18, bus.v + 1.6 * dt);
    const things = [...cars, ...this.others(bus)];
    const sight = 6 + v * 2.2;
    const p = pose();
    for (let d = 0; d < sight; d += 1.2) {
      line.at(bus.s + d, p);
      if (!things.some((t) => (t.x - p.x) ** 2 + (t.z - p.z) ** 2 < (t.radius + 1.45) ** 2)) continue;
      v = Math.min(v, Math.max(0, (d - 1.8) / 1.6));
      break;
    }
    bus.v = v;
    bus.s += v * dt;
    bus.braking = v < before - 0.5 * dt || v < 0.2;
    bus.stood = v < 0.05 && gap < 4 ? bus.stood + dt : 0;
    const open = bus.stood > 0.8 && bus.stood < 9;
    bus.doors = Math.min(Math.max(bus.doors + (open ? dt : -dt) / 1.4, 0), 1);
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
  const p = bus.line.at(bus.s);
  return Math.hypot(p.x - x, p.z - z);
};

/** Circles along the bus, for others to keep away from. */
export function discs(bus: Bus): Disc[] {
  const length = busLength(bus.long);
  return Array.from({ length: Math.ceil(length / 2) }, (_, i) => {
    const p = bus.line.at(bus.s - 1.2 - (i * (length - 2.4)) / (Math.ceil(length / 2) - 1));
    return { x: p.x, z: p.z, radius: 1.35 };
  });
}

/** Where the bus will be in the next few seconds. */
export function ahead(bus: Bus): Disc[] {
  if (bus.v < 0.3) return [];
  return Array.from({ length: Math.ceil((bus.v * 3.2) / 2) }, (_, i) => {
    const p = bus.line.at(bus.s + 1 + i * 2);
    return { x: p.x, z: p.z, radius: 1.35 };
  });
}

/** Rear axle and front axle (or joint) of each rigid part. */
export function busPoses(bus: Bus): { part: "city" | "front" | "rear"; back: Pose; front: Pose }[] {
  const at = (behind: number) => bus.line.at(bus.s - behind, pose());
  const main = bus.long ? BUS.front : BUS.city;
  const parts: ReturnType<typeof busPoses> = [{ part: bus.long ? "front" : "city", back: at(main.nose), front: at(main.nose - main.base) }];
  if (bus.long) {
    const joint = main.nose - BUS.joint;
    parts.push({ part: "rear", back: at(joint + BUS.rear.base), front: at(joint) });
  }
  return parts;
}
