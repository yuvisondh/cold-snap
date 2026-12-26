import { Color, Frustum, Matrix4, MeshBasicNodeMaterial, Sphere, Vector3, type InstancedMesh } from "three/webgpu";
import { shared } from "../world/shared";
import { CAMPUS, type World } from "../world/world";
import { Beams, Puffs } from "./air";
import { Batch, type Trim } from "./batch";
import { bus, BUS, farBus } from "./bus";
import { busAt, busPoses, type Bus } from "./buses";
import { car, carSize, type CarKind } from "./car";
import type { Pose } from "./line";
import { look, withDoors } from "./looks";
import { Builder } from "./mesh";
import { trainHalf, trainJoint, TRUCK, type TrainKind } from "./train";
import { carPoses, type Train } from "./trains";
import type { Car, Traffic } from "./traffic";

const TRAINS: TrainKind[] = ["s200", "sd160"];
const PARTS = ["city", "front", "rear"] as const;
const CARS: CarKind[] = ["sedan", "suv", "pickup", "van", "plow"];
/** Door travel in metres. */
const TRAIN_DOOR = 0.62;
const BUS_DOOR = 0.56;

/** A car standing still. */
export interface Parked { key: string; kind: CarKind; paint: Trim["paint"]; back: Pose; rise: number }

/** Draws everything that moves, near vehicles in detail and far ones simply. */
export class Fleet {
  readonly meshes: InstancedMesh[] = [];
  readonly puffs: Puffs;
  private readonly batches: Batch[] = [];
  private readonly train = {} as Record<TrainKind, { body: Batch; glass: Batch; far: Batch }>;
  private readonly joint: Batch;
  private readonly bus = {} as Record<(typeof PARTS)[number], { body: Batch; glass: Batch }>;
  private readonly busFar: Batch;
  private readonly car = {} as Record<CarKind, { near: Batch; far: Batch }>;
  private readonly carShadow: Batch;
  private readonly boxShadow: Batch;
  private readonly beams: Beams;
  private readonly near: { train: number; bus: number; car: number; parked: number };
  private readonly frustum = new Frustum();
  private readonly sphere = new Sphere();
  private readonly matrix = new Matrix4();
  private readonly part = new Matrix4();

  constructor(private readonly world: World, random: () => number) {
    const phone = world.tier === "phone";
    this.near = phone ? { train: 17, bus: 20, car: 16, parked: 12 } : { train: 62, bus: 62, car: 32, parked: 22 };
    const solid = look(world, "vehicle");
    const sliding = withDoors(solid);
    const glass = withDoors(look(world, "vehicleglass"));
    const add = (name: string, builder: Builder, material = solid, capacity = 8) => {
      const batch = new Batch(builder.geometry(), material, capacity);
      batch.mesh.name = name;
      this.batches.push(batch);
      this.meshes.push(batch.mesh);
      return batch;
    };
    for (const kind of TRAINS) {
      const half = trainHalf(kind);
      this.train[kind] = { body: add("trains", half.body, sliding, 24), glass: add("trains", half.glass, glass, 24), far: add("trains", half.far, solid, 40) };
    }
    this.joint = add("trains", trainJoint(), solid, 24);
    for (const part of PARTS) {
      const model = bus(part);
      this.bus[part] = { body: add("buses", model.body, sliding, 12), glass: add("buses", model.glass, glass, 12) };
    }
    this.busFar = add("buses", farBus(), solid, 40);
    // On phones all distant cars share one shape, which saves four draws.
    const anyCar = phone ? add("cars", car("suv", true), solid, 60) : null;
    for (const kind of CARS) this.car[kind] = { near: add("cars", car(kind), solid, phone ? 8 : 48), far: anyCar ?? add("cars", car(kind, true), solid, 160) };

    const shade = new MeshBasicNodeMaterial();
    this.carShadow = add("shadows", carShape(), shade, 220);
    this.boxShadow = add("shadows", boxShape(), shade, 60);
    for (const { mesh } of [this.carShadow, this.boxShadow]) {
      // Layer 1 is only seen by the sun's shadow camera.
      mesh.layers.set(1);
      mesh.castShadow = true;
      mesh.receiveShadow = false;
    }
    this.beams = new Beams(phone ? 8 : 36);
    this.puffs = new Puffs(phone ? 40 : 180, random);
    this.meshes.push(this.beams.mesh, this.puffs.mesh);
  }

  begin(): void {
    const { camera } = this.world;
    camera.updateMatrixWorld();
    this.frustum.setFromProjectionMatrix(this.matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), camera.coordinateSystem);
    this.beams.begin();
  }

  end(): void {
    for (const batch of this.batches) batch.flush();
    this.beams.end();
  }

  private away(x: number, z: number): number {
    return Math.hypot(x - this.world.camera.position.x, z - this.world.camera.position.z);
  }

  private seen(x: number, y: number, z: number, radius: number): boolean {
    this.sphere.center.set(x, y, z);
    this.sphere.radius = radius;
    return this.frustum.intersectsSphere(this.sphere);
  }

  drawTrain(train: Train, time: number): void {
    const night = shared.night.value;
    for (let i = 0; i < train.cars; i++) {
      const { joint, front, rear } = carPoses(train, i, TRUCK);
      if (!onMap(joint)) continue;
      const near = this.away(joint.x, joint.z) < this.near.train;
      // A slow roll and a little sideways play, more at speed.
      const phase = i * 1.9;
      const loose = Math.min(train.v / 18, 1);
      const roll = loose * 0.006 * Math.sin(train.s * 0.21 + phase) + 0.0015 * loose * Math.sin(time * 5.1 + phase * 3);
      for (const ahead of [true, false]) {
        const end = ahead ? front : rear;
        this.stand(joint, end, roll * (ahead ? 1 : -1));
        const middle: [number, number, number] = [(joint.x + end.x) / 2, joint.y + 1.8, (joint.z + end.z) / 2];
        const key = `${train.id}/${i}/${ahead ? "f" : "r"}`;
        const first = ahead && i === 0;
        const last = !ahead && i === train.cars - 1;
        if (near || this.away(middle[0], middle[2]) < 170) this.shade(key, this.matrix, 13, 2.65, 3.5, 6.5);
        if (!this.seen(...middle, 8.5)) continue;
        // The rear half is the same model turned round, so its right side is the train's left.
        const left = train.platformLeft === ahead;
        const doors = near ? ([left ? 0 : train.doors * TRAIN_DOOR, left ? train.doors * TRAIN_DOOR : 0] as const) : undefined;
        const lamps = [first ? 5 + 18 * night : 0, last ? (train.braking ? 5 : 1.4) + 2 * night : 0] as const;
        const paint = [1, 1, 1, (0.18 + (Number(train.id.slice(-1)) || 0) * 0.03) * this.grime()] as const;
        const model = this.train[train.kind];
        if (near) {
          model.body.put(key, this.matrix, { paint, power: [...lamps, 0.5 + 0.9 * night, 1], doors });
          model.glass.put(key, this.matrix, { paint, power: [0, 0, night, 0], doors });
        } else model.far.put(key, this.matrix, { paint, power: [...lamps, 0.15 + 9 * night, 1] });
        if (first && night > 0.05) this.beam(train.line.at(train.s + (train.cars * 26) / 2 - 1));
      }
      if (this.away(joint.x, joint.z) < this.near.train * 1.6 && this.seen(joint.x, joint.y + 2.5, joint.z, 4)) {
        this.stand(joint, front, 0);
        this.joint.put(`${train.id}/${i}`, this.matrix, { paint: [1, 1, 1, 0.25], power: [0, 0, 0.5 * night, 0] });
      }
    }
  }

  drawBus(vehicle: Bus): void {
    const night = shared.night.value;
    for (const { part, back, front } of busPoses(vehicle)) {
      if (!onMap(front)) continue;
      const size = BUS[part];
      this.stand(back, front, 0);
      const length = size.nose - size.tail;
      const middle = (size.nose + size.tail) / 2;
      const [x, z] = [back.x + this.matrix.elements[8]! * middle, back.z + this.matrix.elements[10]! * middle];
      const away = this.away(x, z);
      const key = `${vehicle.key}/${part}`;
      if (away < 150) this.shade(key, this.matrix, length, 2.55, 3.05, middle);
      if (part !== "rear" && night > 0.05 && away < 160) this.beam(busAt(vehicle, 0.3));
      if (!this.seen(x, back.y + 1.5, z, 7)) continue;
      const doors = [vehicle.doors * BUS_DOOR, 0] as const;
      const brake = (vehicle.braking ? 5 : 1) + night;
      const paint = [1, 1, 1, 0.35 * this.grime() + 0.3 * shared.wetness.value] as const;
      if (away < this.near.bus) {
        const model = this.bus[part];
        model.body.put(key, this.matrix, { paint, power: [4 + 18 * night, brake, 0.4 + night, 1], doors });
        model.glass.put(key, this.matrix, { paint, power: [0, 0, night, 0], doors });
      } else {
        // The plain model is 12.2 m long around its middle.
        this.part.copy(this.matrix).multiply(new Matrix4().makeTranslation(0, 0, middle)).scale(new Vector3(1, 1, length / 12.2));
        this.busFar.put(key, this.part, { paint, power: [4 + 18 * night, brake, 9 * night, 1] });
      }
    }
  }

  drawCar(vehicle: Car, traffic: Traffic, time: number): void {
    const size = carSize(vehicle.kind);
    const front = size.length - size.back - size.wheelbase;
    const [f, b] = [traffic.at(vehicle, front, pose()), traffic.at(vehicle, front + size.wheelbase, pose())];
    this.stand(b, f, 0);
    const night = shared.night.value;
    // The amber light of service trucks blinks.
    const power = [1.6 + 19 * night, (vehicle.braking ? 6 : 0.4) + 1.5 * night, 0, time % 1.1 < 0.25 ? 12 : 0] as const;
    this.placeCar(`c${vehicle.id}`, vehicle.kind, { paint: vehicle.paint, power }, b, this.near.car);
    if (night > 0.05 && this.away(f.x, f.z) < 150) this.beam(traffic.at(vehicle, 0.1, pose()));
  }

  drawParked(parked: Parked): void {
    const { back, kind, rise } = parked;
    const { wheelbase } = carSize(kind);
    const front = { ...back, x: back.x + back.dx * wheelbase, y: back.y + rise * wheelbase, z: back.z + back.dz * wheelbase };
    this.stand(back, front, 0);
    this.placeCar(parked.key, kind, { paint: parked.paint, power: [0, 0, 0, 0] }, back, this.near.parked);
  }

  private placeCar(key: string, kind: CarKind, trim: Trim, at: Pose, near: number): void {
    const away = this.away(at.x, at.z);
    const { length, back, width, height } = carSize(kind);
    if (away < 110) this.shade(key, this.matrix, length, width, height, length / 2 - back, true);
    if (!this.seen(at.x, at.y + 0.8, at.z, 5)) return;
    const [r, g, b, dirt] = trim.paint;
    this.car[kind][away < near ? "near" : "far"].put(key, this.matrix, { ...trim, paint: [r, g, b, dirt * this.grime()] });
  }

  /** Share of the winter's dirt on a vehicle: little in summer, all of it once the leaves are down. */
  private grime(): number {
    return 1 - 0.75 * shared.leaves.value;
  }

  private beam(front: Pose): void {
    if (this.seen(front.x + front.dx * 9, front.y, front.z + front.dz * 9, 12)) this.beams.add(front, 0);
  }

  /** Sets `matrix` so that the origin is at `from` and +z points to `to`, leaning by `roll`. */
  private stand(from: Pose, to: Pose, roll: number): void {
    const [x, y, z] = [to.x - from.x, to.y - from.y, to.z - from.z];
    const size = Math.hypot(x, y, z) || 1;
    const [fx, fy, fz] = [x / size, y / size, z / size];
    const flat = Math.hypot(fx, fz) || 1;
    // Left, up and forward make a right-handed frame.
    const [lx, lz] = [fz / flat, -fx / flat];
    const [ux, uy, uz] = [fy * lz, fz * lx - fx * lz, -fy * lx];
    const [c, s] = [Math.cos(roll), Math.sin(roll)];
    this.matrix.set(
      lx * c + ux * s, ux * c - lx * s, fx, from.x,
      uy * s, uy * c, fy, from.y,
      lz * c + uz * s, uz * c - lz * s, fz, from.z,
      0, 0, 0, 1,
    );
  }

  private shade(key: string, at: Matrix4, length: number, width: number, height: number, middle: number, small = false): void {
    this.part.copy(at).multiply(new Matrix4().makeTranslation(0, 0, middle)).scale(new Vector3(width, height, length));
    (small ? this.carShadow : this.boxShadow).put(key, this.part, { paint: [0, 0, 0, 0], power: [0, 0, 0, 0] });
  }
}

const pose = (): Pose => ({ x: 0, y: 0, z: 0, dx: 0, dz: 1 });
const onMap = ({ x, z }: Pose) => x > CAMPUS.minX && x < CAMPUS.maxX && z > CAMPUS.minZ && z < CAMPUS.maxZ;

const PLAIN = { tint: 0xffffff, rough: 1, metal: 0 };

/** Outline of a car in a box of 1 x 1 x 1 around z = 0, standing on y = 0. */
function carShape(): Builder {
  const b = new Builder();
  const side: [number, number][] = [[-0.48, 0.17], [0.48, 0.17], [0.47, 0.42], [0.2, 0.53], [0.03, 0.95], [-0.28, 0.95], [-0.4, 0.58], [-0.48, 0.54]];
  for (let i = 0; i < side.length; i++) {
    const [[z0, y0], [z1, y1]] = [side[i]!, side[(i + 1) % side.length]!];
    b.quad([-0.44, y0, z0], [0.44, y0, z0], [0.44, y1, z1], [-0.44, y1, z1], PLAIN);
  }
  for (const x of [-0.44, 0.44]) for (let i = 1; i < side.length - 1; i++) {
    const [p, q, r] = [side[0]!, side[i]!, side[i + 1]!].map(([z, y]): [number, number, number] => [x, y, z]) as [[number, number, number], [number, number, number], [number, number, number]];
    if (x < 0) b.triangle(p, q, r, PLAIN); else b.triangle(p, r, q, PLAIN);
  }
  for (const z of [-0.31, 0.31]) b.box([-0.47, 0, z - 0.06], [0.47, 0.3, z + 0.06], PLAIN, "Y");
  return b;
}

function boxShape(): Builder {
  const b = new Builder();
  b.box([-0.49, 0.1, -0.5], [0.49, 0.94, 0.5], PLAIN);
  b.box([-0.36, 0.94, -0.49], [0.36, 1, 0.49], PLAIN, "y");
  return b;
}

const linear = (hex: number): [number, number, number] => {
  const c = new Color(hex);
  return [c.r, c.g, c.b];
};
/** Paint colours by how common they are in Canada: white, black, greys, then blue, red and a few others. */
const PAINTS: [number, number][] = [
  [0xe9e9e6, 26], [0x0e0f11, 21], [0x55585c, 17], [0xa4a7a9, 13], [0x24262a, 5], [0x1c3357, 8], [0x7d1218, 6], [0x8a8371, 2], [0x2d4034, 2], [0x5b3a24, 1], [0xc7541b, 1], [0x3f6f93, 2],
];
const SHARES: [CarKind, number][] = [["suv", 48], ["sedan", 26], ["pickup", 19], ["van", 7]];

function pickOne<T>(list: [T, number][], random: () => number): T {
  let left = random() * list.reduce((sum, [, share]) => sum + share, 0);
  return (list.find(([, share]) => (left -= share) <= 0) ?? list[0]!)[0];
}

/** A random car as people in Calgary drive them, dirtier in winter. Now and then a campus service truck. */
export function dress(random: () => number, service = 0.03): { kind: CarKind; paint: Trim["paint"] } {
  const kind = random() < service ? "plow" : pickOne(SHARES, random);
  const [r, g, b] = linear(kind === "plow" ? 0xe9e9e6 : pickOne(PAINTS, random));
  const shade = 0.88 + random() * 0.24;
  return { kind, paint: [r * shade, g * shade, b * shade, 0.05 + random() ** 2 * 0.4] };
}
