import type { CarKind } from "./car";
import { carSize } from "./car";
import type { Pose } from "./line";
import { pair, type Segment } from "./lanes";

export interface Disc { x: number; z: number; radius: number }

export interface Car {
  id: number;
  /** The same for drawing. */
  key: string;
  kind: CarKind;
  paint: readonly [number, number, number, number];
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
  /** Three circles that cover it, for others to keep away from. */
  body: Disc[];
}

/** One car on one segment: rear and front bumper in metres along it. */
interface Slot { car: Car; rear: number; front: number }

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
  walkers: readonly { x: number; z: number }[];
  /** True where a car may appear or vanish without being noticed. */
  hidden: (x: number, z: number) => boolean;
}

/** Metres people look ahead: enough to stop from Crowchild Trail speed on snow. */
const PLAN = 150;
const GAP = 2.2;
const SIDE = 1.15;

/**
 * Cars that follow lanes, keep their distance, take turns at junctions and stop for people.
 * This runs for every car in every frame, so lists are kept and refilled instead of made anew, and long
 * ones are read by index: `for of` makes an object per step until the browser has optimised the loop.
 */
export class Traffic {
  readonly cars: Car[] = [];
  private nextId = 1;
  /** Cars on each segment. A list counts only if it was filled in this frame. */
  private readonly on = new Map<Segment, { frame: number; count: number; slots: Slot[] }>();
  private frame = 0;
  /** Lanes where cars may appear, with their middle. */
  private readonly spawnable: { segment: Segment; x: number; z: number }[];
  private readonly pose = pose();
  private readonly speeds: number[] = [];
  private readonly near: Disc[] = [];
  /** The nearest reason to slow down for the car that is thinking: metres to it, and its speed. */
  private gap = Infinity;
  private lead = 0;
  private started = false;

  constructor(segments: Segment[], private readonly random: () => number, private readonly dress: (random: () => number) => Pick<Car, "kind" | "paint">) {
    this.spawnable = segments.filter((s) => !s.turn && !s.junction && s.line.length > 14).map((segment) => {
      const { x, z } = segment.line.on(segment.line.length / 2, this.pose);
      return { segment, x, z };
    });
  }

  /** Position on a car's path; `back` is metres behind its front bumper. */
  at(car: Car, back: number, out: Pose): Pose {
    const { segment, from } = this.under(car, car.s - back);
    return segment.line.at(car.s - back - from, out);
  }

  /** The same without the height. */
  place(car: Car, back: number, out: Pose): Pose {
    const { segment, from } = this.under(car, car.s - back);
    return segment.line.on(car.s - back - from, out);
  }

  private under(car: Car, s: number): Car["path"][number] {
    let i = car.path.length - 1;
    while (i > 0 && car.path[i]!.from > s) i--;
    return car.path[i]!;
  }

  update(dt: number, scene: Scene): void {
    const { cars, speeds } = this;
    this.populate(scene);
    this.index();
    for (let i = 0; i < cars.length; i++) speeds[i] = this.drive(cars[i]!, dt, scene);
    for (let i = 0; i < cars.length; i++) {
      const car = cars[i]!;
      const before = car.v;
      car.v = speeds[i]!;
      car.s += ((before + car.v) / 2) * dt;
      car.braking = car.v < before - 0.6 * dt || car.v < 0.15;
      car.stuck = car.v < 0.1 ? car.stuck + dt : 0;
      if (before + car.v === 0) continue;
      this.trim(car);
      this.cover(car);
    }
  }

  private cover(car: Car): void {
    for (let i = 0; i < 3; i++) {
      const p = this.place(car, i === 0 ? 0.9 : i === 1 ? car.length / 2 : car.length - 0.9, this.pose);
      car.body[i]!.x = p.x;
      car.body[i]!.z = p.z;
    }
  }

  /** Forgets segments behind the tail and lets go of junctions already crossed. */
  private trim(car: Car): void {
    const tail = car.s - car.length - 0.5;
    while (car.path.length > 1 && car.path[1]!.from < tail) {
      const left = car.path.shift()!.segment;
      if (car.claim.includes(left) && !car.path.some((p) => p.segment === left)) car.claim.splice(car.claim.indexOf(left), 1);
    }
    this.plan(car);
  }

  /** Chooses roads far enough ahead to brake for whatever is on them. */
  private plan(car: Car): void {
    let last = car.path[car.path.length - 1]!;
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
    this.frame++;
    for (const car of this.cars) {
      for (let i = 0; i < car.path.length; i++) {
        const { segment, from } = car.path[i]!;
        if (from > car.s) break;
        let list = this.on.get(segment);
        if (!list) this.on.set(segment, (list = { frame: 0, count: 0, slots: [] }));
        if (list.frame !== this.frame) {
          list.frame = this.frame;
          list.count = 0;
        }
        const slot = (list.slots[list.count] ??= { car, rear: 0, front: 0 });
        list.count++;
        slot.car = car;
        slot.rear = car.s - car.length - from;
        slot.front = car.s - from;
      }
    }
  }

  private block(distance: number, speed: number): void {
    if (distance >= this.gap && !(distance < this.gap + 4 && speed < this.lead)) return;
    this.gap = distance;
    this.lead = speed;
  }

  /** New speed after `dt`: the slowest that any reason ahead asks for. */
  private drive(car: Car, dt: number, scene: Scene): number {
    const comfort = 2.2 * scene.grip;
    const stop = (car.v * car.v) / (2 * comfort);
    const sight = stop + 14;
    const here = this.under(car, car.s);
    // People differ a little in how fast they drive.
    const own = 0.92 + ((car.id * 37) % 17) / 100;
    const share = own * (0.6 + 0.4 * scene.grip);
    let wish = here.segment.speed * share;
    this.gap = Infinity;
    this.lead = 0;
    /** Metres to the nearest car or bus ahead that stands or crawls. */
    let queue = Infinity;

    for (let k = 0; k < car.path.length; k++) {
      const { segment, from } = car.path[k]!;
      if (from + segment.line.length < car.s) continue;
      if (from > car.s + sight) break;
      const ahead = from - car.s;
      if (ahead > 0) {
        const limit = segment.speed * share;
        wish = Math.min(wish, Math.sqrt(limit * limit + 2 * comfort * 0.8 * ahead));
        if (segment.junction && !car.claim.includes(segment) && !this.claim(car, segment, scene, stop)) this.block(Math.max(ahead - 0.6, 0), 0);
      }
      const list = this.on.get(segment);
      if (list && list.frame === this.frame) for (let i = 0; i < list.count; i++) {
        const other = list.slots[i]!;
        if (other.car === car) continue;
        const distance = other.rear + ahead;
        // Level or behind: only a car whose front is past ours counts.
        if (other.front + ahead <= (other.car.id < car.id ? 0 : 0.01) || distance <= -other.car.length) continue;
        this.block(distance, other.car.v);
        if (other.car.v < 2.5) queue = Math.min(queue, distance);
      }
      for (let i = 0; i < segment.crossings.length; i++) {
        const crossing = segment.crossings[i]!;
        const distance = ahead + crossing.s - 3;
        if (distance < 0 || distance > sight || distance < stop * 0.7) continue;
        if (touches(scene.walkers, crossing.x, crossing.z, 6)) this.block(distance, 0);
      }
    }
    const end = car.path[car.path.length - 1]!;
    if (!end.segment.next.length) this.block(Math.max(end.from + end.segment.line.length - car.s + 6, 0), here.segment.speed);

    const { near } = this;
    const { x, z } = this.place(car, 0, this.pose);
    near.length = 0;
    for (let i = 0; i < scene.things.length; i++) {
      const thing = scene.things[i]!;
      if (Math.abs(thing.x - x) < sight + 8 && Math.abs(thing.z - z) < sight + 8) near.push(thing);
    }
    if (near.length) {
      for (let d = -car.length * 0.4; d < sight; d += 1.5) {
        const q = this.place(car, -d, this.pose);
        if (!hits(near, q.x, q.z, SIDE)) continue;
        this.block(Math.max(d - 0.6, 0), 0);
        queue = Math.min(queue, d);
        break;
      }
    }
    // Nobody waits on a crossing: without room behind whatever stands beyond it, a car stops before it.
    if (queue < Infinity) for (let k = 0; k < car.path.length; k++) {
      const { segment, from } = car.path[k]!;
      if (from > car.s + sight) break;
      for (let i = 0; i < segment.crossings.length; i++) {
        const distance = from - car.s + segment.crossings[i]!.s - 3;
        if (distance >= stop && distance < this.gap && queue < distance + 6 + car.length + GAP) this.block(distance, 0);
      }
    }

    // Intelligent driver model: speed up towards the wish, slow down for the gap.
    const { gap, lead } = this;
    const pull = 1.7 * (0.5 + 0.5 * scene.grip);
    const wanted = GAP + Math.max(0, car.v * 1.35 + (car.v * (car.v - lead)) / (2 * Math.sqrt(pull * comfort)));
    const pace = (car.v / wish) * (car.v / wish);
    const tight = wanted / Math.max(gap, 0.3);
    const free = car.v > wish ? -comfort * Math.min(1, (car.v - wish) / 1.5) : pull * (1 - pace * pace);
    const close = gap < Infinity ? pull * tight * tight : 0;
    let v = Math.max(0, car.v + Math.max(free - close, -8) * dt);
    // Whatever happens, never drive into the thing ahead.
    if (gap < Infinity) v = Math.min(v, Math.max(0, (gap - 0.7) / 0.6 + lead * 0.8));
    return v;
  }

  /** Asks for the whole way through a junction. Refused while someone else's path crosses it. */
  private claim(car: Car, entry: Segment, scene: Scene, stop: number): boolean {
    const { path } = car;
    let start = 0;
    while (start < path.length && !(path[start]!.segment === entry && path[start]!.from > car.s - 0.01)) start++;
    if (start === path.length) return true;
    const distance = path[start]!.from - car.s;
    if (distance > stop + 7) return true;
    const junction = entry.junction!;
    let end = start;
    while (end < path.length && path[end]!.segment.junction === junction) end++;
    const crosses = (theirs: Segment) => {
      for (let i = start; i < end; i++) if (path[i]!.segment !== theirs && junction.conflicts.has(pair(path[i]!.segment, theirs))) return true;
      return false;
    };
    const rank = entry.rank + Math.min(car.stuck / 6, 3);
    for (let k = 0; k < this.cars.length; k++) {
      const other = this.cars[k]!;
      if (other === car) continue;
      if (other.claim.length && other.claim.some((segment) => segment.junction === junction)) {
        if (other.claim.some(crosses)) return false;
        continue;
      }
      // Someone on a bigger road who is about to arrive goes first.
      let theirs = 0;
      while (theirs < other.path.length && !(other.path[theirs]!.from > other.s && other.path[theirs]!.segment.junction === junction)) theirs++;
      if (theirs === other.path.length) continue;
      const away = other.path[theirs]!.from - other.s;
      const seconds = away / Math.max(other.v, 1);
      const their = other.path[theirs]!.segment.rank + Math.min(other.stuck / 6, 3);
      if (seconds > 3.5 || their < rank || (their === rank && seconds >= distance / Math.max(car.v, 1))) continue;
      for (let i = theirs; i < other.path.length; i++) if (other.path[i]!.segment.junction === junction && crosses(other.path[i]!.segment)) return false;
    }
    // There must be room to leave the junction again.
    const exit = path[end] && this.on.get(path[end].segment);
    if (exit && exit.frame === this.frame) for (let i = 0; i < exit.count; i++) if (exit.slots[i]!.rear < car.length + GAP && exit.slots[i]!.car.v < 2.5) return false;
    if (scene.soon.length) for (let i = start; i < end; i++) {
      const { line } = path[i]!.segment;
      for (let s = 0; s <= line.length; s += 1.5) {
        const q = line.on(s, this.pose);
        if (hits(scene.soon, q.x, q.z, SIDE)) return false;
      }
    }
    for (let i = start; i < end; i++) if (!car.claim.includes(path[i]!.segment)) car.claim.push(path[i]!.segment);
    return true;
  }

  /** Keeps the wanted number of cars around the visitor. */
  private populate(scene: Scene): void {
    for (let i = this.cars.length - 1; i >= 0; i--) {
      const car = this.cars[i]!;
      const p = this.place(car, 0, this.pose);
      const end = car.path[car.path.length - 1]!;
      const done = !end.segment.next.length && car.s > end.from + end.segment.line.length;
      const surplus = this.cars.length > scene.wanted + 2;
      if (done || ((surplus || car.stuck > 15 || !within(p.x - scene.x, p.z - scene.z, scene.reach + 60)) && scene.hidden(p.x, p.z)) || car.stuck > 40) this.cars.splice(i, 1);
    }
    const missing = Math.round(scene.wanted) - this.cars.length;
    // All at once when starting, then a few at a time.
    for (let tries = this.started ? 2 : missing * 12; tries > 0 && this.cars.length < Math.round(scene.wanted); tries--) this.spawn(scene, !this.started);
    this.started = true;
  }

  private spawn(scene: Scene, anywhere: boolean): void {
    let best: Segment | null = null;
    // Busy roads win more often, without weighing the whole map each time.
    for (let k = 0, score = 0; k < 14; k++) {
      const { segment, x, z } = this.spawnable[Math.floor(this.random() * this.spawnable.length)]!;
      if (!within(x - scene.x, z - scene.z, scene.reach + segment.line.length / 2)) continue;
      const value = segment.busy * Math.min(segment.line.length, 200) * this.random();
      if (value > score) [best, score] = [segment, value];
    }
    if (!best) return;
    const looks = this.dress(this.random);
    const { length } = carSize(looks.kind);
    const s = length + 1 + this.random() * (best.line.length - length - 2);
    const p = best.line.on(s, pose());
    if (!within(p.x - scene.x, p.z - scene.z, scene.reach) || (!anywhere && !scene.hidden(p.x, p.z))) return;
    // Cars near the end of a lane could not stop for the junction, so they start slowly there.
    const v = Math.min(best.speed * 0.85, Math.sqrt(2 * 1.6 * Math.max(best.line.length - s - 2, 0)));
    if (touches(scene.things, p.x, p.z, 16)) return;
    for (const other of this.cars) {
      const q = this.place(other, other.length / 2, this.pose);
      const [dx, dz] = [q.x - p.x, q.z - p.z];
      const alongside = Math.abs(dx * p.dz - dz * p.dx);
      if (within(dx, dz, alongside < 2.4 ? 14 + v * 1.4 : 5)) return;
    }
    const id = this.nextId++;
    const body = [0, 1, 2].map(() => ({ x: 0, z: 0, radius: 0.95 }));
    const car: Car = { id, key: `c${id}`, ...looks, length, s, v, braking: false, path: [{ segment: best, from: 0 }], claim: [], stuck: 0, body };
    this.plan(car);
    this.cover(car);
    this.cars.push(car);
  }
}

const pose = (): Pose => ({ x: 0, y: 0, z: 0, dx: 0, dz: 1 });

const within = (dx: number, dz: number, reach: number) => dx * dx + dz * dz < reach * reach;

/** Whether any of the points is less than `reach` metres away. */
function touches(points: readonly { x: number; z: number }[], x: number, z: number, reach: number): boolean {
  for (let i = 0; i < points.length; i++) if (within(points[i]!.x - x, points[i]!.z - z, reach)) return true;
  return false;
}

/** Whether something `side` metres to either side of a point would touch one of the circles. */
export function hits(discs: readonly Disc[], x: number, z: number, side: number): boolean {
  for (let i = 0; i < discs.length; i++) if (within(discs[i]!.x - x, discs[i]!.z - z, discs[i]!.radius + side)) return true;
  return false;
}
