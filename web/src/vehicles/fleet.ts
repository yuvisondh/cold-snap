import { Color, Frustum, Matrix4, MeshBasicNodeMaterial, Sphere, type InstancedMesh } from "three/webgpu";
import { shared } from "../world/shared";
import { CAMPUS, type World } from "../world/world";
import { Beams, Puffs } from "./air";
import { Batch, type Trim } from "./batch";
import { bus, BUS, farBus } from "./bus";
import { busAt, busPoses, type Bus } from "./buses";
import { car, carSize, driver, driverSeat, plateOf, type CarKind } from "./car";
import type { Pose } from "./line";
import { look, withDoors } from "./looks";
import { Builder } from "./mesh";
import { trainHalf, trainJoint, trainSeat, TRUCK, type TrainKind } from "./train";
import { carPoses, type CarPoses, type Train } from "./trains";
import type { Car, Traffic } from "./traffic";

const TRAINS: TrainKind[] = ["s200", "sd160"];
const PARTS = ["city", "front", "rear"] as const;
const CARS: CarKind[] = ["sedan", "suv", "pickup", "van", "plow"];
/** Door travel in metres. */
const TRAIN_DOOR = 0.62;
const BUS_DOOR = 0.56;

/** Marks panes as wiped all over, so that no snow lies on them, or as never wiped. */
function wipe(panes: Batch, wiped: boolean): Batch {
  const finish = panes.mesh.geometry.getAttribute("finish");
  for (let i = 0; i < finish.count; i++) finish.setW(i, wiped ? 0 : 1);
  return panes;
}

/** A car standing still. */
export interface Parked {
  key: string;
  kind: CarKind;
  paint: Trim["paint"];
  back: Pose;
  /** Slope of the ground from its rear wheels to its front ones, and from its right to its left. */
  rise: number;
  tilt: number;
  /** On the exact ground, not only near it. */
  settled: boolean;
  /** Where it and its shadow are drawn, worked out when it is first seen. Null again after it has moved. */
  stood: { matrix: Matrix4; shadow: Matrix4 } | null;
}

/** Draws everything that moves, near vehicles in detail and far ones simply. */
export class Fleet {
  readonly meshes: InstancedMesh[] = [];
  readonly puffs: Puffs;
  private readonly batches: Batch[] = [];
  private readonly train = {} as Record<TrainKind, { body: Batch; close: Batch | null; glass: Batch; far: Batch; seat: Matrix4 }>;
  private readonly joint: Batch;
  private readonly bus = {} as Record<(typeof PARTS)[number], { body: Batch; close: Batch | null; glass: Batch }>;
  private readonly busFar: Batch;
  /** On phones the middle level is the nearest: opaque windows, so no panes and nobody behind them. `snow` lies on all the panes of parked cars; drivers have `cleared` theirs. */
  private readonly car = {} as Record<CarKind, { near: Batch; middle: Batch | null; far: Batch; panes: { glass: Batch; cleared: Batch; snow: Batch } | null; seat: Matrix4 }>;
  private readonly driver: Batch | null;
  private readonly carShadow: Batch;
  private readonly boxShadow: Batch;
  private readonly beams: Beams;
  /** Metres up to which each kind of vehicle is drawn in detail, and cars at the middle level. */
  private readonly near: { train: number; bus: number; car: number; parked: number; middle: number };
  private readonly frustum = new Frustum();
  private readonly sphere = new Sphere();
  private readonly matrix = new Matrix4();
  private readonly part = new Matrix4();
  /** Filled in for every vehicle and copied by the batch at once. */
  private readonly trim = { paint: [1, 1, 1, 0] as [number, number, number, number], power: [0, 0, 0, 0] as [number, number, number, number], doors: [0, 0] as [number, number] };
  private readonly poses: CarPoses = { joint: pose(), front: pose(), rear: pose() };
  private readonly back = pose();
  private warm = isWarm();
  /** Share of the usual passengers on trains. */
  private readonly full: number;
  private readonly front = pose();

  constructor(private readonly world: World, random: () => number) {
    const phone = world.tier === "phone";
    this.full = phone ? 0.4 : 1;
    this.near = phone ? { train: 17, bus: 20, car: 24, parked: 20, middle: 0 } : { train: 62, bus: 62, car: 24, parked: 20, middle: 55 };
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
      const half = trainHalf(kind, this.warm, this.full);
      this.train[kind] = { body: add("trains", half.body, sliding, 24), close: phone ? null : add("trains", half.close(), sliding, 8), glass: add("trains", half.glass, glass, 24), far: add("trains", half.far, solid, 40), seat: new Matrix4().makeTranslation(...trainSeat(kind)) };
    }
    this.joint = add("trains", trainJoint(), solid, 24);
    for (const part of PARTS) {
      const model = bus(part, this.warm);
      this.bus[part] = { body: add("buses", model.body, sliding, 12), close: phone ? null : add("buses", model.close(), sliding, 8), glass: add("buses", model.glass, glass, 12) };
    }
    this.busFar = add("buses", farBus(), solid, 40);
    // On phones all distant cars share one shape, which saves four draws.
    const anyCar = phone ? add("cars", car("suv", "far"), solid, 60) : null;
    const panes = look(world, "vehicleglass");
    const snow = phone ? panes : look(world, "vehiclesnow");
    for (const kind of CARS) {
      const pane = phone ? null : new Builder();
      const near = add("cars", car(kind, phone ? "middle" : "near", pane), phone ? solid : sliding, phone ? 12 : 32);
      const middle = phone ? null : add("cars", car(kind, "middle"), solid, 64);
      const cleared = pane && wipe(add("cars", pane, panes, 32), true);
      const lying = pane && wipe(add("cars", pane, snow, 32), false);
      // Its own thickness, which also hides the wiped part of the glass below.
      lying?.mesh.geometry.translate(0, 0.008, 0);
      this.car[kind] = {
        near, middle, far: anyCar ?? add("cars", car(kind, "far"), solid, 160),
        panes: pane && { glass: add("cars", pane, panes, 32), cleared: cleared!, snow: lying! }, seat: new Matrix4().makeTranslation(...driverSeat(kind)),
      };
    }
    this.driver = phone ? null : add("cars", driver(), solid, 32);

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
    if (isWarm() !== this.warm) this.dress();
    camera.updateMatrixWorld();
    this.frustum.setFromProjectionMatrix(this.matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), camera.coordinateSystem);
    this.beams.begin();
  }

  /** The season has changed, so the people on board change their clothes. */
  private dress(): void {
    this.warm = isWarm();
    const change = (batches: { body: Batch; close: Batch | null }, { body, close }: { body: Builder; close: () => Builder }) => {
      batches.body.replace(body.geometry());
      batches.close?.replace(close().geometry());
    };
    for (const kind of TRAINS) change(this.train[kind], trainHalf(kind, this.warm, this.full));
    for (const part of PARTS) change(this.bus[part], bus(part, this.warm));
  }

  end(): void {
    for (const batch of this.batches) batch.flush();
    this.beams.end();
  }

  private away(x: number, z: number): number {
    const at = this.world.camera.position;
    return Math.sqrt((x - at.x) * (x - at.x) + (z - at.z) * (z - at.z));
  }

  /** Whether the visitor stands at the windows of a cabin that runs from `from` to `to` along the z axis of this matrix. */
  private atWindow({ elements: e }: Matrix4, from: number, to: number): boolean {
    const at = this.world.camera.position;
    const x = at.x - e[12]!;
    const y = at.y - e[13]! - 2;
    const z = at.z - e[14]!;
    const along = Math.min(Math.max(x * e[8]! + y * e[9]! + z * e[10]!, from), to);
    return Math.hypot(x - e[8]! * along, y - e[9]! * along, z - e[10]! * along) < CLOSE;
  }

  private seen(x: number, y: number, z: number, radius: number): boolean {
    this.sphere.center.set(x, y, z);
    this.sphere.radius = radius;
    return this.frustum.intersectsSphere(this.sphere);
  }

  drawTrain(train: Train, time: number): void {
    const night = shared.night.value;
    const { trim } = this;
    for (let i = 0; i < train.cars; i++) {
      const { joint, front, rear } = carPoses(train, i, TRUCK, this.poses);
      if (!onMap(joint)) continue;
      const near = this.away(joint.x, joint.z) < this.near.train;
      const keys = train.keys[i]!;
      // A slow roll and a little sideways play, more at speed.
      const phase = i * 1.9;
      const loose = Math.min(train.v / 18, 1);
      const roll = loose * 0.006 * Math.sin(train.s * 0.21 + phase) + 0.0015 * loose * Math.sin(time * 5.1 + phase * 3);
      for (let half = 0; half < 2; half++) {
        const ahead = half === 0;
        const end = ahead ? front : rear;
        this.stand(joint, end, roll * (ahead ? 1 : -1));
        const x = (joint.x + end.x) / 2;
        const z = (joint.z + end.z) / 2;
        const key = ahead ? keys.front : keys.rear;
        const first = ahead && i === 0;
        const last = !ahead && i === train.cars - 1;
        if (near || this.away(x, z) < 170) this.shade(key, this.matrix, 13, 2.65, 3.5, 6.5);
        if (!this.seen(x, joint.y + 1.8, z, 8.5)) continue;
        // The rear half is the same model turned round, so its right side is the train's left.
        const left = train.platformLeft === ahead;
        const open = near ? train.doors * TRAIN_DOOR : 0;
        const head = first ? 5 + 18 * night : 0;
        const tail = last ? (train.braking ? 5 : 1.4) + 2 * night : 0;
        set(trim.paint, 1, 1, 1, (0.18 + (Number(train.id.slice(-1)) || 0) * 0.03) * this.grime());
        set(trim.doors, left ? 0 : open, left ? open : 0);
        const model = this.train[train.kind];
        if (near) {
          set(trim.power, head, tail, 0.5 + 0.9 * night, 1);
          ((this.atWindow(this.matrix, 0, 10) && model.close) || model.body).put(key, this.matrix, trim);
          set(trim.power, 0, 0, night, 0);
          model.glass.put(key, this.matrix, trim);
          if (first && this.driver) {
            set(trim.paint, 0.03, 0.04, 0.07, 0);
            set(trim.doors, 0, 0);
            this.driver.put(key, this.part.multiplyMatrices(this.matrix, model.seat), trim);
          }
        } else {
          set(trim.power, head, tail, 0.15 + 9 * night, 1);
          model.far.put(key, this.matrix, trim);
        }
        if (first && night > 0.05) this.beam(train.line.at(train.s + (train.cars * 26) / 2 - 1, this.front));
      }
      if (this.away(joint.x, joint.z) < this.near.train * 1.6 && this.seen(joint.x, joint.y + 2.5, joint.z, 4)) {
        this.stand(joint, front, 0);
        set(trim.paint, 1, 1, 1, 0.25);
        set(trim.power, 0, 0, 0.5 * night, 0);
        set(trim.doors, 0, 0);
        this.joint.put(keys.joint, this.matrix, trim);
      }
    }
  }

  drawBus(vehicle: Bus): void {
    const night = shared.night.value;
    const { trim } = this;
    for (const { part, back, front } of busPoses(vehicle)) {
      if (!onMap(front)) continue;
      const size = BUS[part];
      this.stand(back, front, lean(back, front));
      const length = size.nose - size.tail;
      const middle = (size.nose + size.tail) / 2;
      const x = back.x + this.matrix.elements[8]! * middle;
      const z = back.z + this.matrix.elements[10]! * middle;
      const away = this.away(x, z);
      const key = vehicle.keys[part];
      if (away < 150) this.shade(key, this.matrix, length, 2.55, 3.05, middle);
      if (part !== "rear" && night > 0.05 && away < 160) this.beam(busAt(vehicle, 0.3, this.front));
      if (!this.seen(x, back.y + 1.5, z, 7)) continue;
      const head = 4 + 18 * night;
      const brake = (vehicle.braking ? 5 : 1) + night;
      set(trim.paint, 1, 1, 1, 0.35 * this.grime() + 0.3 * shared.wetness.value);
      if (away < this.near.bus) {
        const model = this.bus[part];
        set(trim.doors, vehicle.doors * BUS_DOOR, 0);
        set(trim.power, head, brake, 0.4 + night, 1);
        ((this.atWindow(this.matrix, size.tail, size.nose) && model.close) || model.body).put(key, this.matrix, trim);
        set(trim.power, 0, 0, night, 0);
        model.glass.put(key, this.matrix, trim);
      } else {
        set(trim.doors, 0, 0);
        set(trim.power, head, brake, 9 * night, 1);
        // The plain model is 12.2 m long around its middle.
        this.busFar.put(key, stretch(this.part, this.matrix, middle, 1, 1, length / 12.2), trim);
      }
    }
  }

  drawCar(vehicle: Car, traffic: Traffic, time: number): void {
    const night = shared.night.value;
    const size = carSize(vehicle.kind);
    const { back, front } = this;
    const tail = size.length - size.back;
    traffic.at(vehicle, tail, back);
    const away = this.away(back.x, back.z);
    const lit = night > 0.05 && away < 150;
    if (away > SHADOW && !lit && !this.seen(back.x, back.y + 0.8, back.z, 5)) return;
    this.stand(back, traffic.at(vehicle, tail - size.wheelbase, front), lean(back, front));
    // The amber light of service trucks blinks.
    set(this.trim.power, 1.6 + 19 * night, (vehicle.braking ? 6 : 0.4) + 1.5 * night, 0, time % 1.1 < 0.25 ? 12 : 0);
    if (away < SHADOW) this.shade(vehicle.key, this.matrix, size.length, size.width, size.height, size.length / 2 - size.back, true);
    this.placeCar(vehicle.key, vehicle.kind, vehicle.paint, this.matrix, back, away, away < this.near.car, true);
    if (this.driver && away < this.near.car && this.seen(back.x, back.y + 0.8, back.z, 5)) {
      const wear = this.warm ? SHIRTS : COATS;
      const coat = wear[vehicle.id % wear.length]!;
      set(this.trim.paint, coat[0], coat[1], coat[2], 0);
      this.driver.put(vehicle.key, this.part.multiplyMatrices(this.matrix, this.car[vehicle.kind].seat), this.trim);
    }
    if (lit) this.beam(traffic.at(vehicle, 0.1, front));
  }

  drawParked(parked: Parked): void {
    const { back, kind } = parked;
    const away = this.away(back.x, back.z);
    if (!parked.stood) {
      const { wheelbase, length, width, height, back: tail } = carSize(kind);
      const { front } = this;
      Object.assign(front, { x: back.x + back.dx * wheelbase, y: back.y + parked.rise * wheelbase, z: back.z + back.dz * wheelbase });
      this.stand(back, front, Math.atan(parked.tilt));
      parked.stood = { matrix: this.matrix.clone(), shadow: stretch(new Matrix4(), this.matrix, length / 2 - tail, width, height, length) };
    }
    if (away < SHADOW) this.carShadow.put(parked.key, parked.stood.shadow, NONE);
    set(this.trim.power, 0, 0, 0, 0);
    this.placeCar(parked.key, kind, parked.paint, parked.stood.matrix, back, away, away < this.near.parked, false);
  }

  private placeCar(key: string, kind: CarKind, paint: Trim["paint"], matrix: Matrix4, at: Pose, away: number, near: boolean, driven: boolean): void {
    if (!this.seen(at.x, at.y + 0.8, at.z, 5)) return;
    set(this.trim.paint, paint[0], paint[1], paint[2], paint[3] * this.grime());
    const plate = plateOf(key);
    set(this.trim.doors, plate[0], plate[1]);
    const { near: body, middle, far, panes } = this.car[kind];
    (near ? body : (away < this.near.middle && middle) || far).put(key, matrix, this.trim);
    if (!near || !panes) return;
    const snowy = shared.snowCover.value > 0.02;
    (snowy && driven ? panes.cleared : panes.glass).put(key, matrix, this.trim);
    if (snowy && !driven) panes.snow.put(key, matrix, this.trim);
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
    const x = to.x - from.x;
    const y = to.y - from.y;
    const z = to.z - from.z;
    const size = Math.sqrt(x * x + y * y + z * z) || 1;
    const fx = x / size;
    const fy = y / size;
    const fz = z / size;
    const flat = Math.sqrt(fx * fx + fz * fz) || 1;
    // Left, up and forward make a right-handed frame.
    const lx = fz / flat;
    const lz = -fx / flat;
    const ux = fy * lz;
    const uy = fz * lx - fx * lz;
    const uz = -fy * lx;
    const c = Math.cos(roll);
    const s = Math.sin(roll);
    this.matrix.set(
      lx * c + ux * s, ux * c - lx * s, fx, from.x,
      uy * s, uy * c, fy, from.y,
      lz * c + uz * s, uz * c - lz * s, fz, from.z,
      0, 0, 0, 1,
    );
  }

  private shade(key: string, at: Matrix4, length: number, width: number, height: number, middle: number, small = false): void {
    (small ? this.carShadow : this.boxShadow).put(key, stretch(this.part, at, middle, width, height, length), NONE);
  }
}

/** People on board have faces and hands up to this many metres. */
const CLOSE = 7;
/** Shadows reach this far from the camera, in metres. */
const SHADOW = 110;
const NONE: Trim = { paint: [0, 0, 0, 0], power: [0, 0, 0, 0] };
const pose = (): Pose => ({ x: 0, y: 0, z: 0, dx: 0, dz: 1 });
/** How far a vehicle leans to the right on a road that falls to that side, in radians. */
const lean = (back: Pose, front: Pose) => Math.atan(((back.tilt ?? 0) + (front.tilt ?? 0)) / 2);
const onMap = ({ x, z }: Pose) => x > CAMPUS.minX && x < CAMPUS.maxX && z > CAMPUS.minZ && z < CAMPUS.maxZ;

function set(to: number[], a: number, b: number, c = 0, d = 0): void {
  to[0] = a;
  to[1] = b;
  if (to.length < 4) return;
  to[2] = c;
  to[3] = d;
}

/** `at`, moved `middle` metres along its own z axis and then stretched along its axes. */
function stretch(out: Matrix4, at: Matrix4, middle: number, x: number, y: number, z: number): Matrix4 {
  const [e, o] = [at.elements, out.elements];
  for (let i = 0; i < 3; i++) {
    o[12 + i] = e[12 + i]! + e[8 + i]! * middle;
    o[i] = e[i]! * x;
    o[4 + i] = e[4 + i]! * y;
    o[8 + i] = e[8 + i]! * z;
  }
  o[3] = o[7] = o[11] = 0;
  o[15] = 1;
  return out;
}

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
/** T-shirts instead of coats. */
const isWarm = () => shared.leaves.value > 0.6;
const SHIRTS = [0xe4e2dc, 0x9fb4c8, 0xb5483c, 0x24262c, 0x5f7f6a, 0x33507e, 0xd9c07a].map(linear);
const COATS = [0x1d2230, 0x3b2c26, 0x6e1f24, 0x55606a, 0x23402f, 0x111214, 0x8a7a5c].map(linear);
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
