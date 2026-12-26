import type { Vehicle } from "../contracts";
import type { Line, Pose } from "./line";
import { PLATFORM, STATION, across } from "./place";
import { carLength, type TrainKind } from "./train";

export interface Train {
  id: string;
  /** Names for drawing the front half, the rear half and the joint of each car. */
  keys: { front: string; rear: string; joint: string }[];
  kind: TrainKind;
  cars: number;
  line: Line;
  /** Middle of the train, metres along the line, and speed. */
  s: number;
  v: number;
  /** 0 closed, 1 open, on the side of the platform. */
  doors: number;
  stood: number;
  /** The platform is on the left when seen in travel direction. */
  platformLeft: boolean;
  braking: boolean;
}

const pose = (): Pose => ({ x: 0, y: 0, z: 0, dx: 0, dz: 1 });
/** For places that are used at once and not kept. */
const HERE = pose();
/** Middle of the platform along `a`; four cars just fit. */
const MIDDLE = (PLATFORM.start + PLATFORM.end) / 2;

/**
 * Trains from the timetable, set on the real rails. The timetable has a point for each track; our rails are
 * a little to the side of it and the City's stop is not in the middle of the platform, so every train is moved
 * along by the same distance to stop where it should.
 */
export class Trains {
  readonly all = new Map<string, Train>();
  /** The same trains as a list, for what looks at them in every frame. */
  list: Train[] = [];
  private readonly tracks: { line: Line; shift: number }[];

  constructor(north: Line, south: Line, stops: { north: readonly [number, number]; south: readonly [number, number] }) {
    const middle = [STATION.x + STATION.along[0] * MIDDLE, STATION.z + STATION.along[1] * MIDDLE] as const;
    this.tracks = [[north, stops.north], [south, stops.south]].map(([line, stop]) => {
      const l = line as Line;
      const [x, z] = stop as readonly [number, number];
      return { line: l, shift: l.nearest(...middle).s - l.nearest(x, z).s };
    });
  }

  update(vehicles: Vehicle[], dt: number): void {
    for (const vehicle of vehicles) {
      if (vehicle.kind !== "train") continue;
      const known = this.all.get(vehicle.id);
      const train = known ?? this.start(vehicle);
      const { line } = train;
      const near = line.nearest(vehicle.x, vehicle.z, known ? train.s - 160 : 0, known ? train.s + 160 : line.length);
      const target = beyond(line, vehicle, near.s) + this.tracks.find((t) => t.line === line)!.shift;
      const before = train.s;
      // Follows smoothly; only a change of the clock moves a train at once.
      const gap = target - train.s;
      train.s = !known || Math.abs(gap) > 60 ? target : train.s + gap * Math.min(1, dt * 6);
      const v = known && dt > 0 && Math.abs(gap) <= 60 ? Math.max(0, (train.s - before) / dt) : 0;
      train.braking = v < train.v - 0.2 * dt || v < 0.3;
      train.v = v;
      this.openDoors(train, dt);
    }
    if (this.list.every((train) => vehicles.some((v) => v.id === train.id))) return;
    this.list = this.list.filter((train) => vehicles.some((v) => v.id === train.id) || !this.all.delete(train.id));
  }

  private start(vehicle: Vehicle): Train {
    const h = (vehicle.heading * Math.PI) / 180;
    const along = this.tracks.map(({ line }) => {
      const p = line.at(line.nearest(vehicle.x, vehicle.z).s);
      return p.dx * Math.sin(h) - p.dz * Math.cos(h);
    });
    const { line } = this.tracks[along[0]! > along[1]! ? 0 : 1]!;
    const number = Number(vehicle.id.replace(/\D/g, "").slice(-6)) || 0;
    // The feed says nothing about the train itself. Guess: two of five are new S200 trains, one in four has three cars.
    const kind: TrainKind = (number * 7) % 5 < 2 ? "s200" : "sd160";
    const p = line.at(line.nearest(STATION.x, STATION.z).s);
    const [, b] = across(p.x, p.z);
    const side = (b > 0 ? -1 : 1) * (STATION.across[0] * p.dz - STATION.across[1] * p.dx);
    const cars = number % 4 ? 4 : 3;
    const keys = Array.from({ length: cars }, (_, i) => ({ front: `${vehicle.id}/${i}/f`, rear: `${vehicle.id}/${i}/r`, joint: `${vehicle.id}/${i}` }));
    const train: Train = { id: vehicle.id, keys, kind, cars, line, s: 0, v: 0, doors: 0, stood: 0, platformLeft: side > 0, braking: false };
    this.all.set(vehicle.id, train);
    this.list = [...this.all.values()];
    return train;
  }

  private openDoors(train: Train, dt: number): void {
    const middle = train.line.on(train.s, HERE);
    const atPlatform = Math.abs(across(middle.x, middle.z)[0] - MIDDLE) < 6 && train.v < 0.06;
    train.stood = atPlatform ? train.stood + dt : 0;
    // Trains stand about 25 s; the doors are shut again before they leave.
    const open = train.stood > 1.2 && train.stood < 20;
    train.doors = Math.min(Math.max(train.doors + (open ? dt : -dt) / 1.6, 0), 1);
  }
}

/** `nearest` stops at the ends of the line; trains come from further away. */
function beyond(line: Line, { x, z }: { x: number; z: number }, s: number): number {
  if (s > 0.01 && s < line.length - 0.01) return s;
  const end = line.at(s < 1 ? 0 : line.length);
  return (s < 1 ? 0 : line.length) + (x - end.x) * end.dx + (z - end.z) * end.dz;
}

export interface CarPoses { joint: Pose; front: Pose; rear: Pose }

/** Joint and outer wheel sets of one car, counted from the front. */
export function carPoses(train: Train, car: number, truck: number, out: CarPoses = { joint: pose(), front: pose(), rear: pose() }): CarPoses {
  const length = carLength(train.kind);
  const at = train.s + (train.cars * length) / 2 - (car + 0.5) * length;
  train.line.at(at, out.joint);
  train.line.at(at + truck, out.front);
  train.line.at(at - truck, out.rear);
  return out;
}
