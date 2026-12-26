import type { CarKind } from "./car";
import { carSize } from "./car";
import type { Pose } from "./line";
import { pair, type Segment } from "./lanes";

export interface Disc { x: number; z: number; radius: number }

export interface Car {
  id: number;
  kind: CarKind;
  paint: readonly [number, number, number, number];
  beacon: boolean;
  length: number;
  /** Front bumper, metres along `path`, and speed. */
  s: number;
  v: number;
  braking: boolean;
  /** Segments from the one under the tail to those planned ahead, with where each begins. */
  path: { segment: Segment; from: number }[];
  /** Paths through the next junction this car may use. */
  claim: Segment[];
  stuck: number;
}

/** What the drivers need to know about the world. */
export interface Scene {
  /** Middle of the area with cars, and how far it reaches. */
  x: number;
  z: number;
  reach: number;
  /** How many cars there should be. */
  wanted: number;
  /** 1 on dry roads, less on snow. */
  grip: number;
  /** Buses and the player. */
  things: Disc[];
  /** Where buses are about to drive; cars do not enter a junction across these. */
  soon: Disc[];
  /** People who may want to cross. */
  walkers: { x: number; z: number }[];
  /** True where a car may appear or vanish without being noticed. */
  hidden: (x: number, z: number) => boolean;
}

/** Metres people look ahead: enough to stop from Crowchild Trail speed on snow. */
const PLAN = 150;
const GAP = 2.2;
const SIDE = 1.15;

/** Cars that follow lanes, keep their distance, take turns at junctions and stop for people. */
export class Traffic {
  readonly cars: Car[] = [];
  private nextId = 1;
  /** Cars on each segment: front and rear bumper in metres along it. */
  private readonly on = new Map<Segment, { car: Car; rear: number; front: number }[]>();
  private readonly spawnable: Segment[];
  private readonly pose: Pose = { x: 0, y: 0, z: 0, dx: 0, dz: 1 };
  private started = false;

  constructor(segments: Segment[], private readonly random: () => number, private readonly dress: (random: () => number) => Pick<Car, "kind" | "paint" | "beacon">) {
    this.spawnable = segments.filter((s) => !s.turn && !s.junction && s.line.length > 14);
  }

  /** Position on a car's path; `back` is metres behind its front bumper. */
  at(car: Car, back: number, out: Pose): Pose {
    const s = car.s - back;
    let i = car.path.length - 1;
    while (i > 0 && car.path[i]!.from > s) i--;
    const { segment, from } = car.path[i]!;
    return segment.line.at(s - from, out);
  }

  update(dt: number, scene: Scene): void {
    this.populate(scene);
    this.index();
    const speeds = this.cars.map((car) => this.drive(car, dt, scene));
    this.cars.forEach((car, i) => {
      const before = car.v;
      car.v = speeds[i]!;
      car.s += ((before + car.v) / 2) * dt;
      car.braking = car.v < before - 0.6 * dt || car.v < 0.15;
      car.stuck = car.v < 0.1 ? car.stuck + dt : 0;
      this.trim(car);
    });
  }

  /** Forgets segments behind the tail and lets go of junctions already crossed. */
  private trim(car: Car): void {
    const tail = car.s - car.length - 0.5;
    while (car.path.length > 1 && car.path[1]!.from < tail) car.path.shift();
    car.claim = car.claim.filter((segment) => car.path.some((p) => p.segment === segment));
    this.plan(car);
  }

  /** Chooses roads far enough ahead to brake for whatever is on them. */
  private plan(car: Car): void {
    let last = car.path.at(-1)!;
    while (last.from + last.segment.line.length < car.s + PLAN && last.segment.next.length) {
      const options = last.segment.next;
      const weight = (s: Segment) => (Math.abs(s.bend) < 0.7 ? 5 : Math.abs(s.bend) > 2.6 ? 0.05 : 1) * (0.3 + (s.next[0]?.busy ?? 1));
      let pick = this.random() * options.reduce((sum, s) => sum + weight(s), 0);
      const segment = options.find((s) => (pick -= weight(s)) <= 0) ?? options[0]!;
      last = { segment, from: last.from + last.segment.line.length };
      car.path.push(last);
    }
  }

  private index(): void {
    this.on.clear();
    for (const car of this.cars) {
      for (const { segment, from } of car.path) {
        if (from > car.s) break;
        const list = this.on.get(segment);
        const entry = { car, rear: car.s - car.length - from, front: car.s - from };
        if (list) list.push(entry); else this.on.set(segment, [entry]);
      }
    }
  }

  /** New speed after `dt`: the slowest that any reason ahead asks for. */
  private drive(car: Car, dt: number, scene: Scene): number {
    const comfort = 2.2 * scene.grip;
    const stop = (car.v * car.v) / (2 * comfort);
    const sight = stop + 14;
    const here = car.path.findLast((p) => p.from <= car.s) ?? car.path[0]!;
    // People differ a little in how fast they drive.
    const own = 0.92 + ((car.id * 37) % 17) / 100;
    let wish = here.segment.speed * own * (0.6 + 0.4 * scene.grip);
    let gap = Infinity;
    let lead = 0;
    const block = (distance: number, speed = 0) => {
      if (distance < gap || (distance < gap + 4 && speed < lead)) [gap, lead] = [distance, speed];
    };

    for (const { segment, from } of car.path) {
      if (from + segment.line.length < car.s) continue;
      if (from > car.s + sight) break;
      const ahead = from - car.s;
      if (ahead > 0) {
        const limit = segment.speed * own * (0.6 + 0.4 * scene.grip);
        wish = Math.min(wish, Math.sqrt(limit * limit + 2 * comfort * 0.8 * ahead));
        if (segment.junction && !car.claim.includes(segment) && !this.claim(car, segment, scene, stop)) block(Math.max(ahead - 0.6, 0));
      }
      for (const other of this.on.get(segment) ?? []) {
        if (other.car === car) continue;
        const distance = other.rear + ahead;
        // Level or behind: only a car whose front is past ours counts.
        if (other.front + ahead > (other.car.id < car.id ? 0 : 0.01) && distance > -other.car.length) block(distance, other.car.v);
      }
      for (const crossing of segment.crossings) {
        const distance = ahead + crossing.s - 3;
        if (distance < 0 || distance > sight || distance < stop * 0.7) continue;
        const wanted = scene.walkers.some((w) => (w.x - crossing.x) ** 2 + (w.z - crossing.z) ** 2 < 36);
        if (wanted) block(distance);
      }
    }
    const end = car.path.at(-1)!;
    if (!end.segment.next.length) block(Math.max(end.from + end.segment.line.length - car.s + 6, 0), here.segment.speed);

    const p = this.at(car, 0, this.pose);
    const near = scene.things.filter((t) => Math.abs(t.x - p.x) < sight + 8 && Math.abs(t.z - p.z) < sight + 8);
    if (near.length) {
      for (let d = -car.length * 0.4; d < sight; d += 1.5) {
        const q = this.at(car, -d, this.pose);
        if (near.some((t) => (t.x - q.x) ** 2 + (t.z - q.z) ** 2 < (t.radius + SIDE) ** 2)) {
          block(Math.max(d - 0.6, 0));
          break;
        }
      }
    }

    // Intelligent driver model: speed up towards the wish, slow down for the gap.
    const pull = 1.7 * (0.5 + 0.5 * scene.grip);
    const wanted = GAP + Math.max(0, car.v * 1.35 + (car.v * (car.v - lead)) / (2 * Math.sqrt(pull * comfort)));
    const free = car.v > wish ? -comfort * Math.min(1, (car.v - wish) / 1.5) : pull * (1 - (car.v / wish) ** 4);
    const close = gap < Infinity ? pull * (wanted / Math.max(gap, 0.3)) ** 2 : 0;
    let v = Math.max(0, car.v + Math.max(free - close, -8) * dt);
    // Whatever happens, never drive into the thing ahead.
    if (gap < Infinity) v = Math.min(v, Math.max(0, (gap - 0.7) / 0.6 + lead * 0.8));
    return v;
  }

  /** Asks for the whole way through a junction. Refused while someone else's path crosses it. */
  private claim(car: Car, entry: Segment, scene: Scene, stop: number): boolean {
    const start = car.path.findIndex((p) => p.segment === entry && p.from > car.s - 0.01);
    if (start < 0) return true;
    const distance = car.path[start]!.from - car.s;
    if (distance > stop + 7) return true;
    const { junction } = entry;
    const way: Segment[] = [];
    let i = start;
    while (i < car.path.length && car.path[i]!.segment.junction === junction) way.push(car.path[i++]!.segment);
    const crosses = (theirs: Segment[]) => way.some((a) => theirs.some((b) => a !== b && junction!.conflicts.has(pair(a, b))));
    const rank = entry.rank + Math.min(car.stuck / 6, 3);
    for (const other of this.cars) {
      if (other === car) continue;
      if (other.claim.some((segment) => segment.junction === junction)) {
        if (crosses(other.claim)) return false;
        continue;
      }
      // Someone on a bigger road who is about to arrive goes first.
      const theirs = other.path.findIndex((p) => p.from > other.s && p.segment.junction === junction);
      if (theirs < 0) continue;
      const away = other.path[theirs]!.from - other.s;
      const seconds = away / Math.max(other.v, 1);
      const their = other.path[theirs]!.segment.rank + Math.min(other.stuck / 6, 3);
      if (seconds > 3.5 || their < rank || (their === rank && seconds >= distance / Math.max(car.v, 1))) continue;
      if (crosses(other.path.slice(theirs).filter((p) => p.segment.junction === junction).map((p) => p.segment))) return false;
    }
    // There must be room to leave the junction again.
    const exit = car.path[i]?.segment;
    if (exit) for (const other of this.on.get(exit) ?? []) if (other.rear < car.length + GAP && other.car.v < 2.5) return false;
    for (const segment of way) {
      for (let s = 0; s <= segment.line.length; s += 1.5) {
        const q = segment.line.at(s, this.pose);
        if (scene.soon.some((t) => (t.x - q.x) ** 2 + (t.z - q.z) ** 2 < (t.radius + SIDE) ** 2)) return false;
      }
    }
    car.claim = [...car.claim, ...way];
    return true;
  }

  /** Keeps the wanted number of cars around the visitor. */
  private populate(scene: Scene): void {
    for (let i = this.cars.length - 1; i >= 0; i--) {
      const car = this.cars[i]!;
      const p = this.at(car, 0, this.pose);
      const away = Math.hypot(p.x - scene.x, p.z - scene.z);
      const end = car.path.at(-1)!;
      const done = !end.segment.next.length && car.s > end.from + end.segment.line.length;
      const surplus = this.cars.length > scene.wanted + 2;
      if (done || ((away > scene.reach + 60 || surplus || car.stuck > 15) && scene.hidden(p.x, p.z)) || car.stuck > 40) this.cars.splice(i, 1);
    }
    const missing = Math.round(scene.wanted) - this.cars.length;
    // All at once when starting, then a few at a time.
    for (let tries = this.started ? 6 : missing * 12; tries > 0 && this.cars.length < scene.wanted; tries--) this.spawn(scene, !this.started);
    this.started = true;
  }

  private spawn(scene: Scene, anywhere: boolean): void {
    let best: Segment | null = null;
    // Busy roads win more often, without weighing the whole map each time.
    for (let k = 0, score = 0; k < 14; k++) {
      const segment = this.spawnable[Math.floor(this.random() * this.spawnable.length)]!;
      const p = segment.line.at(segment.line.length / 2, this.pose);
      if (Math.hypot(p.x - scene.x, p.z - scene.z) > scene.reach + segment.line.length / 2) continue;
      const value = segment.busy * Math.min(segment.line.length, 200) * this.random();
      if (value > score) [best, score] = [segment, value];
    }
    if (!best) return;
    const looks = this.dress(this.random);
    const { length } = carSize(looks.kind);
    const s = length + 1 + this.random() * (best.line.length - length - 2);
    const p = best.line.at(s, this.pose);
    if (Math.hypot(p.x - scene.x, p.z - scene.z) > scene.reach || (!anywhere && !scene.hidden(p.x, p.z))) return;
    // Cars near the end of a lane could not stop for the junction, so they start slowly there.
    const v = Math.min(best.speed * 0.85, Math.sqrt(2 * 1.6 * Math.max(best.line.length - s - 2, 0)));
    if (scene.things.some((t) => Math.hypot(t.x - p.x, t.z - p.z) < 16)) return;
    for (const other of this.cars) {
      const q = this.at(other, other.length / 2, { x: 0, y: 0, z: 0, dx: 0, dz: 1 });
      const [dx, dz] = [q.x - p.x, q.z - p.z];
      const alongside = Math.abs(dx * p.dz - dz * p.dx);
      if (Math.hypot(dx, dz) < (alongside < 2.4 ? 14 + v * 1.4 : 5)) return;
    }
    const car: Car = { id: this.nextId++, ...looks, length, s, v, braking: false, path: [{ segment: best, from: 0 }], claim: [], stuck: 0 };
    this.plan(car);
    this.cars.push(car);
  }
}
