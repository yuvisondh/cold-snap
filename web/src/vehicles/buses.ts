import type { Vehicle } from "../contracts";
import type { Path } from "../transit";
import { BUS } from "./bus";
import type { Segment } from "./lanes";
import { Line, type Heights, type Pose, type XZ } from "./line";
import { hits, type Disc } from "./traffic";

export interface Bus {
  /** Stays the same when a bus starts its next trip. */
  key: string;
  /** The same for drawing each part. */
  keys: { city: string; front: string; rear: string };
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
  /** Circles along the bus, and where it was when they were worked out. Read them through `discs`. */
  body: { discs: Disc[]; line: Line; s: number; aside: boolean };
}

/** How far to the left it goes, and the metres it takes to get there. */
const ASIDE = 3.4;
const SWING = 14;

/** Position on the bus's path, metres behind its front end. */
export function busAt(bus: Bus, behind: number, out: Pose = pose()): Pose {
  return swing(bus, bus.s - behind, bus.line.at(bus.s - behind, out));
}

/** The same without the height, which costs far less. */
export function busOn(bus: Bus, behind: number, out: Pose): Pose {
  return swing(bus, bus.s - behind, bus.line.on(bus.s - behind, out));
}

function swing(bus: Bus, s: number, out: Pose): Pose {
  if (!bus.pass) return out;
  const aside = ASIDE * ease((s - bus.pass.from) / SWING) * (1 - ease((s - bus.pass.to) / SWING));
  out.x += out.dz * aside;
  out.z -= out.dx * aside;
  return out;
}

const ease = (t: number) => {
  const c = Math.min(Math.max(t, 0), 1);
  return c * c * (3 - 2 * c);
};

const CELL = 8;
/** One number for each square of the map. */
const cellOf = (x: number, z: number) => (Math.floor(x / CELL) + 2048) * 4096 + Math.floor(z / CELL) + 2048;
const pose = (): Pose => ({ x: 0, y: 0, z: 0, dx: 0, dz: 1 });
/** For places that are used at once and not kept. */
const HERE = pose();

/** Moves a bus line from the middle of the street, where the timetable draws it, into the right-hand lane. */
export class BusRoads {
  private readonly cells = new Map<number, { x: number; z: number; dx: number; dz: number; motorway: boolean }[]>();

  constructor(lanes: Segment[], private readonly ground: Heights, private readonly bridge: Heights) {
    for (const { line, turn, rank } of lanes) {
      if (turn) continue;
      for (let s = 0; s <= line.length; s += 3) {
        const { x, z, dx, dz } = line.at(s);
        const key = cellOf(x, z);
        const cell = this.cells.get(key) ?? [];
        cell.push({ x, z, dx, dz, motorway: rank === 6 });
        this.cells.set(key, cell);
      }
    }
  }

  line(path: Path): Line {
    const work = this.lay(path);
    for (;;) {
      const step = work.next();
      if (step.done) return step.value;
    }
  }

  /** Makes a line in steps of well under a millisecond, for doing a few of them in every frame. */
  *lay(path: Path): Generator<undefined, Line> {
    const middle = new Line(path.points, 3, false);
    const count = Math.max(4, Math.round(middle.length / 3) + 1);
    const step = middle.length / (count - 1);
    const at = Array.from({ length: count }, (_, i) => middle.at(i * step));
    let motorway = false;
    yield;
    const offsets: (number | null)[] = [];
    for (const p of at) {
      if (offsets.length % 50 === 49) yield;
      let best: number | null = null;
      for (let i = -CELL; i <= CELL; i += CELL) for (let k = -CELL; k <= CELL; k += CELL) for (const lane of this.cells.get(cellOf(p.x + i, p.z + k)) ?? NO_LANES) {
        if (lane.dx * p.dx + lane.dz * p.dz < 0.85) continue;
        const ox = lane.x - p.x;
        const oz = lane.z - p.z;
        const right = ox * -p.dz + oz * p.dx;
        if (Math.abs(ox * p.dx + oz * p.dz) > 2.5 || Math.abs(right) > 7.5) continue;
        // The lane furthest to the right is where the stops are.
        if (best === null || right > best) best = right;
        motorway ||= lane.motorway;
      }
      offsets.push(best);
    }
    yield;
    const filled = fill(offsets);
    const reach = 4;
    const average = (values: number[], i: number) => {
      let sum = 0;
      let weight = 0;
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
    yield;
    yield* roundOff(points);
    return new Line(points, 2).drapeLater(motorway ? this.ground : this.bridge);
  }
}

const NO_LANES: never[] = [];
/** Tangent of the sharpest bend between two pieces of a bus line, 0.32 radians. */
const BEND = Math.tan(0.32);

/** Widens corners tighter than a bus can turn, about 9 m; points are 3 m apart. */
function* roundOff(points: XZ[]): Generator<undefined, void> {
  // Only a point that has moved, or whose neighbour has, needs another look.
  const again = new Uint8Array(points.length).fill(1);
  for (let round = 0, sharp = true; sharp && round < 60; round++) {
    sharp = false;
    if (round % 8 === 7) yield;
    for (let i = 1; i < points.length - 1; i++) {
      if (!again[i]) continue;
      again[i] = 0;
      const a = points[i - 1]!;
      const p = points[i]!;
      const b = points[i + 1]!;
      const ux = p[0] - a[0];
      const uz = p[1] - a[1];
      const vx = b[0] - p[0];
      const vz = b[1] - p[1];
      if (Math.abs(ux * vz - uz * vx) < BEND * (ux * vx + uz * vz)) continue;
      sharp = true;
      points[i] = [p[0] * 0.5 + (a[0] + b[0]) * 0.25, p[1] * 0.5 + (a[1] + b[1]) * 0.25];
      again[i - 1] = again[i] = again[i + 1] = 1;
    }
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
  /** The same buses as a list, for what looks at them in every frame. */
  list: Bus[] = [];
  private made = 0;
  private readonly lines = new Map<Path, Line>();
  /** Lines being made for buses that are about to appear. */
  private readonly work = new Map<Path, Generator<undefined, Line>>();
  private started = false;
  /** What may be in the way of the bus that is moving, refilled for each. */
  private readonly near: Disc[] = [];
  private readonly others: Bus[] = [];

  constructor(private readonly roads: BusRoads, private readonly shapeOf: (id: string) => Path[]) {}

  /** `cars` are the things on the road that buses must not hit. */
  update(vehicles: Vehicle[], dt: number, cars: Disc[]): void {
    this.lay();
    const gone = this.list.filter((bus) => !vehicles.some((v) => v.id === bus.id));
    for (const vehicle of vehicles) {
      if (vehicle.kind !== "bus") continue;
      const { id } = vehicle;
      const known = this.all.get(id);
      const path = nearestPath(this.shapeOf(id), vehicle);
      if (!path) continue;
      let line = this.lines.get(path);
      if (!line && !this.started) this.lines.set(path, (line = this.roads.line(path)));
      if (!line) {
        if (!this.work.has(path)) this.work.set(path, this.roads.lay(path));
        // Until its line is ready a bus keeps to the old one, and a new bus is not there yet.
        if (!known) {
          const waiting = sameBus(gone, vehicle);
          if (waiting >= 0) gone.splice(waiting, 1);
          continue;
        }
        line = known.line;
      }
      let bus = known;
      if (!bus) {
        // A bus at the end of its trip becomes the next trip on the same spot.
        const index = sameBus(gone, vehicle);
        const before = index < 0 ? null : gone.splice(index, 1)[0]!;
        const target = line.nearest(vehicle.x, vehicle.z).s;
        const long = isLong(vehicle.route);
        const body = { discs: Array.from({ length: Math.ceil(busLength(long) / 2) }, () => ({ x: 0, z: 0, radius: 1.35 })), line, s: NaN, aside: false };
        const key = before?.key ?? `bus${this.made++}`;
        const keys = before?.keys ?? { city: `${key}/city`, front: `${key}/front`, rear: `${key}/rear` };
        bus = { key, keys, id, route: vehicle.route, long, line, s: target + 5, goal: target + 5, v: 0, doors: 0, stood: 0, braking: true, pass: null, body };
        if (before) {
          const p = busOn(before, 0, HERE);
          this.all.delete(before.id);
          bus.s = line.nearest(p.x, p.z).s;
        } else this.makeRoom(bus);
        this.all.set(id, bus);
        this.list = [...this.all.values()];
      } else if (bus.line !== line) {
        const p = busOn(bus, 0, HERE);
        bus.pass = null;
        bus.line = line;
        bus.s = line.nearest(p.x, p.z).s;
        bus.goal = line.nearest(vehicle.x, vehicle.z).s;
      }
      this.move(bus, vehicle, dt, cars);
    }
    this.started = true;
    if (!gone.length) return;
    for (const bus of gone) this.all.delete(bus.id);
    this.list = [...this.all.values()];
  }

  /** Two steps of work on the next line. */
  private lay(): void {
    if (!this.work.size) return;
    const [path, work] = this.work.entries().next().value!;
    for (let i = 0; i < 2; i++) {
      const step = work.next();
      if (!step.done) continue;
      this.lines.set(path, step.value);
      this.work.delete(path);
      return;
    }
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
      const front = busOn(bus.pass.round, 0, HERE);
      const near = line.nearest(front.x, front.z, bus.s - 20, bus.pass.to + 20);
      if (near.distance < 2.5) bus.pass.to = Math.max(bus.pass.to, near.s + 3);
    }
    if (bus.pass && bus.s - busLength(bus.long) > bus.pass.to + SWING) bus.pass = null;
    v = this.lookOut(bus, v, gap, cars);
    bus.v = v;
    bus.s += v * dt;
    bus.braking = v < before - 0.5 * dt || v < 0.2;
    bus.stood = v < 0.05 && gap < 4 ? bus.stood + dt : 0;
    const open = bus.stood > 0.8 && bus.stood < 9;
    bus.doors = Math.min(Math.max(bus.doors + (open ? dt : -dt) / 1.4, 0), 1);
  }

  /** The speed at which it can still stop for what is ahead; pulls out round a bus that waits. */
  private lookOut(bus: Bus, v: number, gap: number, cars: Disc[]): number {
    // A bus that stands still has nothing to look out for.
    if (v <= 0) return 0;
    const sight = 14 + v * 2.4;
    const { x, z } = busOn(bus, 0, HERE);
    const { near, others } = this;
    near.length = others.length = 0;
    for (let i = 0; i < this.list.length; i++) {
      const other = this.list[i]!;
      if (other === bus) continue;
      const p = busOn(other, 0, HERE);
      if (Math.abs(p.x - x) > 60 || Math.abs(p.z - z) > 60) continue;
      // Lets a bus that is passing go first.
      if (!bus.pass && other.pass?.round === bus && other.goal - other.s > 5 && other.s < other.pass.to + SWING + busLength(other.long)) return 0;
      others.push(other);
    }
    for (let i = 0; i < cars.length; i++) if (Math.abs(cars[i]!.x - x) < sight + 4 && Math.abs(cars[i]!.z - z) < sight + 4) near.push(cars[i]!);
    if (!near.length && !others.length) return v;
    for (let d = 0; d < sight; d += 1.2) {
      const p = busOn(bus, -d, HERE);
      let other: Bus | null = null;
      for (const o of others) if (hits(discs(o), p.x, p.z, 1.45)) { other = o; break; }
      if (!other && !hits(near, p.x, p.z, 1.45)) continue;
      const room = other && !bus.pass ? 12 : 1.8;
      const slow = Math.min(v, Math.max(0, (d - room) / 1.6));
      if (other && !bus.pass && other.v < 0.2 && gap > 14 && d > 10) this.overtake(bus, other, d, cars);
      return slow;
    }
    return v;
  }

  /** Pulls out when the lane beside the waiting bus is free. */
  private overtake(bus: Bus, round: Bus, distance: number, cars: Disc[]): void {
    const length = busLength(round.long);
    bus.pass = { from: bus.s - 1, to: bus.s + distance + length + 3, round };
    for (let d = 2; d < distance + length + 3 + SWING * 2; d += 1.5) {
      const { x, z } = busOn(bus, -d, HERE);
      if (!hits(cars, x, z, 1.45) && !this.others.some((o) => hits(discs(o), x, z, 1.45))) continue;
      bus.pass = null;
      return;
    }
  }

  /** Two buses can be due at the same stop: the later one waits behind. */
  private makeRoom(bus: Bus): void {
    const others = this.list.filter((b) => b !== bus);
    for (let i = 0; i < 40 && discs(bus).some((d) => others.some((o) => hits(discs(o), d.x, d.z, d.radius + 0.3))); i++) bus.s -= 2;
  }
}

const isLong = (route: string) => route === "303";

function nearestPath(paths: Path[], { x, z }: { x: number; z: number }): Path | undefined {
  if (paths.length < 2) return paths[0];
  let best: Path | undefined;
  let least = Infinity;
  for (const path of paths) for (let i = 0; i < path.points.length; i++) {
    const dx = path.points[i]![0] - x;
    const dz = path.points[i]![1] - z;
    if (dx * dx + dz * dz >= least) continue;
    best = path;
    least = dx * dx + dz * dz;
  }
  return best;
}

/** Which of the buses whose trip has ended goes on as this one, or -1. */
const sameBus = (gone: Bus[], vehicle: Vehicle) => gone.findIndex((b) => b.long === isLong(vehicle.route) && distance(b, vehicle) < 25);

const distance = (bus: Bus, { x, z }: { x: number; z: number }) => {
  const p = busOn(bus, 0, HERE);
  return Math.hypot(p.x - x, p.z - z);
};

/** Circles along the bus, for others to keep away from. The same list every time, moved along when the bus has moved. */
export function discs(bus: Bus): Disc[] {
  const { body } = bus;
  const aside = bus.pass !== null;
  if (body.s === bus.s && body.line === bus.line && !aside && !body.aside) return body.discs;
  Object.assign(body, { s: bus.s, line: bus.line, aside });
  const step = (busLength(bus.long) - 2.4) / (body.discs.length - 1);
  for (let i = 0; i < body.discs.length; i++) {
    const p = busOn(bus, 1.2 + i * step, BODY);
    body.discs[i]!.x = p.x;
    body.discs[i]!.z = p.z;
  }
  return body.discs;
}
const BODY = pose();

/** Writes where the bus will be in the next few seconds into `out` from place `n` on. Returns the next free place. */
export function ahead(bus: Bus, out: Disc[], n: number): number {
  if (bus.v < 0.3) return n;
  for (let i = 0; i < (bus.v * 3.2) / 2; i++) {
    const p = busOn(bus, -1 - i * 2, HERE);
    const disc = (out[n++] ??= { x: 0, z: 0, radius: 1.35 });
    disc.x = p.x;
    disc.z = p.z;
  }
  return n;
}

export interface BusPose { part: "city" | "front" | "rear"; back: Pose; front: Pose }

const SHORT: BusPose[] = [{ part: "city", back: pose(), front: pose() }];
const LONG: BusPose[] = [{ part: "front", back: pose(), front: pose() }, { part: "rear", back: pose(), front: pose() }];

/** Rear axle and front axle (or joint) of each rigid part. The next call writes over the answer. */
export function busPoses(bus: Bus): BusPose[] {
  const main = bus.long ? BUS.front : BUS.city;
  const parts = bus.long ? LONG : SHORT;
  busAt(bus, main.nose, parts[0]!.back);
  busAt(bus, main.nose - main.base, parts[0]!.front);
  if (bus.long) {
    const joint = main.nose - BUS.joint;
    busAt(bus, joint + BUS.rear.base, parts[1]!.back);
    busAt(bus, joint, parts[1]!.front);
  }
  return parts;
}
