import { BoxGeometry, InstancedMesh, Matrix4, Mesh, MeshBasicNodeMaterial, Vector3, type BufferGeometry, type Material } from "three/webgpu";
import crossingsAndMore from "../../../data/osm/street.json";
import roads from "../../../data/osm/roads.json";
import { seeded } from "../world/random";
import { shared } from "../world/shared";
import { CAMPUS, type Module, type World } from "../world/world";
import { headsignOf, shapeOf, stopOf, vehiclesAt } from "../transit";
import { BUS, busDoors } from "./bus";
import { ahead, busAt, Buses, busOn, BusRoads, busLength, busPoses, discs, type Bus } from "./buses";
import { carSize } from "./car";
import { dress, Fleet, type Parked } from "./fleet";
import { Ground } from "./ground";
import { buildLanes, drapeLanes, type Road } from "./lanes";
import { compass, type Pose, type XZ } from "./line";
import { look, surface, thinWires } from "./looks";
import { buildOverpass, onDeck } from "./overpass";
import { Signs, type Sign } from "./signs";
import { PLATFORM, STATION } from "./place";
import { buildStation, CLOSED } from "./station";
import { platformHeight, redLine, trackPieces } from "./track";
import { TRUCK, trainDoors, trainSign } from "./train";
import { carPoses, Trains, type CarPoses, type Train } from "./trains";
import { Traffic, type Disc, type Scene } from "./traffic";

export { underStationRoof } from "./station";

const pose = (): Pose => ({ x: 0, y: 0, z: 0, dx: 0, dz: 1 });
/** For places that are used at once and not kept. */
const HERE = pose();

export async function create(world: World): Promise<Module> {
  const phone = world.tier === "phone";
  const random = seeded(2026);
  const objects: (Mesh | InstancedMesh)[] = [];
  /** Meshes carry the name of their part, so look.mjs can tell what each part costs. */
  let part = "station";
  const add = (geometry: BufferGeometry, material: Material) => {
    const mesh = new Mesh(geometry, material);
    mesh.name = part;
    mesh.receiveShadow = true;
    objects.push(mesh);
    return mesh;
  };

  // --- Station, bridge, track. They never move. ---
  // They stand on the City terrain: the drawn ground is only exact around the camera, and later than this.
  const ground = new Ground(world);
  const land = ground.rough;
  const tinted = look(world, "tinted");
  const station = buildStation(land, world.tier);
  add(station.brick.surfaceGeometry(), surface(world, "brick#8a4a35"));
  add(station.concrete.surfaceGeometry(), surface(world, "concrete#b0aa9e"));
  add(station.roof.surfaceGeometry(), surface(world, "metal#46759e"));
  const trim = add(station.trim.geometry(), tinted);
  add(station.glass.geometry(), look(world, "vehicleglass"));
  world.lamps.push(...station.lamps);
  world.platform = {
    ...PLATFORM, closed: CLOSED, things: station.things,
    point: (a, b) => ({ x: STATION.x + STATION.along[0] * a + STATION.across[0] * b, y: platformHeight(a), z: STATION.z + STATION.along[1] * a + STATION.across[1] * b }),
  };
  world.solids.push(new Mesh(station.solid.surfaceGeometry()));
  // From far away the station's railings and window bars are too fine to see; the simple model stands in.
  const plain = phone ? null : add(buildStation(land, "phone").trim.geometry(), tinted);

  // Tracks follow the City terrain: the drawn ground has a trench under them, which the bed of stones hides.
  const { north, south, crossovers } = redLine(land);
  const wires = thinWires(tinted);
  part = "tracks";
  for (const piece of trackPieces(north, south, crossovers, land, world.tier, station.shadow)) {
    // Only pieces with an overhead wire carry the numbers that the wire look reads.
    const trim = piece.trim.geometry();
    add(trim, trim.hasAttribute("slide") ? wires : tinted);
    world.solids.push(add(piece.ballast.surfaceGeometry(), surface(world, "gravel#8f8b84")));
  }
  part = "shadows";
  const shadow = add(station.shadow.surfaceGeometry(), new MeshBasicNodeMaterial());
  shadow.layers.set(1);
  shadow.castShadow = true;
  part = "overpass";
  add(buildOverpass(land).geometry(), tinted);

  // --- Things that move. ---
  const crossings = (crossingsAndMore as { kind: string; points: XZ[] }[]).filter((s) => s.kind === "highway=crossing").map((s) => s.points[0]!);
  const lanes = buildLanes(roads as unknown as Road[], CAMPUS, crossings);
  const bridge = { rough: onDeck(land), exact: onDeck(land, ground.exact) };
  drapeLanes(lanes, ground, bridge);
  const [stopNorth, stopSouth] = [stopOf("6816")!, stopOf("8566")!];
  const trains = new Trains(north, south, { north: [stopNorth.x, stopNorth.z], south: [stopSouth.x, stopSouth.z] });
  const buses = new Buses(new BusRoads(lanes, ground, bridge), (id) => shapeOf(id) ?? []);
  const traffic = new Traffic(lanes, random, dress);
  const fleet = new Fleet(world, random);
  objects.push(...fleet.meshes);

  const signs = new Signs(station.signs.length + 32);
  station.signs.forEach((sign, i) => signs.set(i, sign));
  objects.push(signs.mesh);

  let clock = 0;
  // Lists that are refilled in place every frame. Long ones are read by index: `for of` makes an object per step at first.
  const cars: Disc[] = [];
  const person: Disc = { x: 0, z: 0, radius: 0.6 };
  const doorsOf = new Map<Train | Bus, { s: number; doors: Door[] }>();
  const { matrixWorld, position: eye } = world.camera;
  const scene: Scene = {
    x: 0, z: 0, wanted: 0, grip: 1, reach: phone ? 220 : 420, things: [], soon: [], walkers: [],
    hidden: (x, z) => (x - eye.x) ** 2 + (z - eye.z) ** 2 > 170 ** 2 || (x - eye.x) * matrixWorld.elements[8]! + (z - eye.z) * matrixWorld.elements[10]! > 6,
  };
  let share = 1;
  let shareAt = NaN;
  let parked: Parked[] = [];
  let parkedFrom = 0;
  let parkedAt = { x: Infinity, z: 0 };
  /** Every parked car made so far, by stall. */
  const known = new Map<number, Parked>();
  let turn = 0;

  const update = (dt: number) => {
    clock += dt;
    const { player } = world;
    const at = eye;
    const vehicles = vehiclesAt(world.time);
    ground.begin(at.x, at.z);
    trains.update(vehicles, dt);

    const onRoad = !player.indoors;
    person.x = player.x;
    person.z = player.z;
    let n = 0;
    for (let i = 0; i < traffic.cars.length; i++) for (let k = 0; k < 3; k++) cars[n++] = traffic.cars[i]!.body[k]!;
    if (onRoad) cars[n++] = person;
    cars.length = n;
    buses.update(vehicles, dt, cars);

    // How busy the roads are changes by the hour.
    if (Math.floor(world.time / 600_000) !== shareAt) {
      shareAt = Math.floor(world.time / 600_000);
      share = busyness(world.time);
    }
    scene.x = at.x;
    scene.z = at.z;
    scene.wanted = (phone ? 14 : 52) * share;
    scene.grip = 1 - 0.4 * shared.snowCover.value;
    n = 0;
    let soon = 0;
    for (const bus of buses.list) {
      const body = discs(bus);
      for (let i = 0; i < body.length; i++) scene.things[n++] = body[i]!;
      soon = ahead(bus, scene.soon, soon);
    }
    if (onRoad) scene.things[n++] = person;
    scene.things.length = n;
    scene.soon.length = soon;
    scene.walkers = onRoad ? [player, ...world.walkers] : world.walkers;
    traffic.update(dt, scene);

    // Stalls appear when streets has loaded; the choice of cars only changes when the visitor moves on.
    if (world.stalls.length && !parkedFrom) world.solids.push(parkedBoxes(world));
    if (world.stalls.length !== parkedFrom || Math.hypot(at.x - parkedAt.x, at.z - parkedAt.z) > 8) {
      parkedFrom = world.stalls.length;
      parkedAt = { x: at.x, z: at.z };
      parked = nearestParked(world, known, phone ? 40 : 150, phone ? 90 : 220);
    }
    // A few cars per frame ask for the exact ground, until they have it.
    for (let i = 0; i < 10 && parked.length; i++) settle(parked[turn++ % parked.length]!, ground);

    fleet.begin();
    for (const train of trains.list) fleet.drawTrain(train, clock);
    for (const bus of buses.list) fleet.drawBus(bus);
    for (let i = 0; i < traffic.cars.length; i++) fleet.drawCar(traffic.cars[i]!, traffic, clock);
    for (let i = 0; i < parked.length; i++) fleet.drawParked(parked[i]!);
    fleet.end();

    let next = station.signs.length;
    for (const bus of buses.list) next = busSigns(signs, next, bus, at);
    for (const train of trains.list) next = trainSigns(signs, next, train, at);
    signs.mesh.count = next;

    openDoors();
    breathe(dt);
    if (plain) {
      const far = Math.hypot(at.x - 434.5, at.z + 226.5) > 130;
      plain.visible = far;
      trim.visible = !far;
    }
    let count = 0;
    for (const bus of buses.list) {
      const length = busLength(bus.long);
      report(count++, busAt(bus, length / 2, HERE), length, 2.6, bus.v);
    }
    for (let i = 0; i < traffic.cars.length; i++) {
      const car = traffic.cars[i]!;
      report(count++, traffic.at(car, car.length / 2, HERE), car.length, carSize(car.kind).width, car.v);
    }
    world.traffic.length = count;
    for (let i = 0; i < trains.list.length; i++) {
      const train = trains.list[i]!;
      const p = train.line.at(train.s, HERE);
      const row = (world.trains[i] ??= { id: train.id, x: 0, y: 0, z: 0, heading: 0, length: 0, speed: 0, doors: 0 });
      row.id = train.id;
      row.x = p.x;
      row.y = p.y;
      row.z = p.z;
      row.heading = compass(p.dx, p.dz);
      row.length = train.cars * 26;
      row.speed = train.v;
      row.doors = train.doors;
    }
    world.trains.length = trains.list.length;
  };

  /** Fills in one row of `world.traffic`. */
  const report = (i: number, p: Pose, length: number, width: number, speed: number) => {
    const row = (world.traffic[i] ??= { x: 0, y: 0, z: 0, heading: 0, length: 0, width: 0, speed: 0 });
    row.x = p.x;
    row.y = p.y;
    row.z = p.z;
    row.heading = compass(p.dx, p.dz);
    row.length = length;
    row.width = width;
    row.speed = speed;
  };

  /** Lists the open doors anew when one opens, shuts or moves. */
  const openDoors = () => {
    let changed = false;
    const check = <T extends Train | Bus>(vehicle: T, doors: (vehicle: T) => Door[]) => {
      const known = doorsOf.get(vehicle);
      if (vehicle.doors < 0.9 ? !known : known && Math.abs(known.s - vehicle.s) < 0.01) return;
      changed = true;
      if (vehicle.doors < 0.9) doorsOf.delete(vehicle); else doorsOf.set(vehicle, { s: vehicle.s, doors: doors(vehicle) });
    };
    for (const train of trains.list) check(train, trainDoorsOf);
    for (const bus of buses.list) check(bus, busDoorsOf);
    for (const vehicle of doorsOf.keys()) if (trains.all.get(vehicle.id) !== vehicle && buses.all.get(vehicle.id) !== vehicle) changed = doorsOf.delete(vehicle);
    if (changed) world.doors = [...doorsOf.values()].flatMap(({ doors }) => doors);
  };

  /** Exhaust in the cold, and what the tyres throw up. */
  const breathe = (dt: number) => {
    const { puffs } = fleet;
    const at = world.camera.position;
    const cold = Math.min(Math.max((3 - world.weather.temperature) / 10, 0), 1);
    const loose = Math.max(shared.wetness.value * 0.8, shared.snowCover.value);
    const snowy = shared.snowCover.value > shared.wetness.value * 0.8;
    const reach = phone ? 35 : 80;
    const near = (x: number, z: number) => (x - at.x) * (x - at.x) + (z - at.z) * (z - at.z) < reach * reach;
    const j = () => random() - 0.5;
    const give = (p: Pose, v: number, width: number, exhaust: number, height: number) => {
      if (cold > 0 && random() < dt * exhaust * (v < 2 ? 7 : 4)) {
        const side = -width * 0.28;
        const [x, z] = [p.x + p.dz * side, p.z - p.dx * side];
        puffs.add(x, p.y + height, z, -p.dx * 0.9 + p.dx * v * 0.4 + j() * 0.3, 0.35, -p.dz * 0.9 + p.dz * v * 0.4 + j() * 0.3, 0.12, 0.42, 0.34 * cold, 1.6 + random());
      }
      // Tyres throw up twice as much water as snow, and a bus more than a car.
      if (loose > 0.15 && v > 4 && random() < dt * v * (snowy ? 0.9 : 1.8) * loose) {
        const side = (random() < 0.5 ? -1 : 1) * width * 0.38;
        const big = width / 1.85;
        puffs.add(p.x + p.dz * side, p.y + 0.2, p.z - p.dx * side, p.dx * v * 0.45 + j(), 0.5 + random() * 0.4, p.dz * v * 0.45 + j(), 0.25 * big, 0.9 * big, (snowy ? 0.2 : 0.17) * Math.min(v / 11, 1) * loose, 0.8 + random() * 0.7);
      }
    };
    for (const car of traffic.cars) if (near(car.body[2]!.x, car.body[2]!.z)) give(traffic.at(car, car.length - 0.1, HERE), car.v, 1.85, 1, 0.3);
    for (const bus of buses.list) if (near(discs(bus).at(-1)!.x, discs(bus).at(-1)!.z)) give(busAt(bus, busLength(bus.long), HERE), bus.v, 2.5, 1.6, 0.45);
    // Trains stir up the snow between the rails.
    if (snowy) for (const train of trains.list) if (train.v > 5) for (let i = 0; i < 3; i++) {
      const p = train.line.at(train.s + (random() - 0.6) * train.cars * 26, HERE);
      if (near(p.x, p.z)) give(p, train.v * 0.7, 3.2, 0, 0.3);
    }
    puffs.update(dt, shared.wind.value.x, shared.wind.value.y);
  };

  // For look.mjs, which takes the check pictures.
  const show = (on: boolean, name?: string) => {
    for (const mesh of objects) if (!name || mesh.name === name) mesh.layers.mask = on ? layers.get(mesh)! : 0;
  };
  const layers = new Map(objects.map((mesh) => [mesh, mesh.layers.mask]));
  Object.assign(window, { vehicles: { trains, buses, traffic, lanes, show, parked: () => parked } });
  return { objects, update };
}

type Door = World["doors"][number];

/** Threshold `along` metres from `from` towards `to`, on the left (1) or right (-1) side. */
function threshold(id: string, vehicle: string, from: Pose, to: Pose, along: number, side: 1 | -1, out: number, floor: number): Door {
  const length = Math.hypot(to.x - from.x, to.z - from.z);
  const [dx, dz] = [(to.x - from.x) / length, (to.z - from.z) / length];
  const [nx, nz] = [dz * side, -dx * side];
  return { id, vehicle, x: from.x + dx * along + nx * out, y: from.y + floor, z: from.z + dz * along + nz * out, heading: compass(nx, nz) };
}

function trainDoorsOf(train: Train): Door[] {
  return Array.from({ length: train.cars }, (_, car) => {
    const { joint, front, rear } = carPoses(train, car, TRUCK);
    const left = train.platformLeft ? 1 : -1;
    return trainDoors(train.kind).flatMap((z, i) => [
      threshold(`${train.id}/${car}f${i}`, train.id, joint, front, z, left, 1.36, 0.98),
      // The rear half points backwards, so its left is the train's right.
      threshold(`${train.id}/${car}r${i}`, train.id, joint, rear, z, left === 1 ? -1 : 1, 1.36, 0.98),
    ]);
  }).flat();
}

function busDoorsOf(bus: Bus): Door[] {
  return busPoses(bus).flatMap(({ part, back, front }) => busDoors(part).map((z, i) => threshold(`${bus.key}/${part}${i}`, bus.key, back, front, z, -1, 1.32, 0.4)));
}

/** Route number and destination above the windscreen, by the front door and at the back. */
function busSigns(signs: Signs, next: number, bus: Bus, eye: { x: number; z: number }): number {
  const main = bus.long ? BUS.front : BUS.city;
  busOn(bus, main.nose - main.base, FRONT);
  if (Math.hypot(FRONT.x - eye.x, FRONT.z - eye.z) > 110) return next;
  stand(busAt(bus, main.nose, HERE), busAt(bus, main.nose - main.base, FRONT));
  let words = WORDS.get(bus.id);
  if (!words) WORDS.set(bus.id, (words = `${bus.route} ${headsignOf(bus.id) ?? ""}`.toUpperCase()));
  putSign(signs, next++, -0.85, 2.56, main.nose - 0.055, 0, 1.7, 0.24, words);
  putSign(signs, next++, -1.292, 2.42, main.nose - 2.75, -Math.PI / 2, 0.95, 0.17, words);
  if (!bus.long) putSign(signs, next++, 0.35, 2.42, main.tail - 0.006, Math.PI, 0.7, 0.22, bus.route);
  return next;
}

/** The destination at both ends of a train. */
function trainSigns(signs: Signs, next: number, train: Train, eye: { x: number; z: number }): number {
  const { y, z, width, height } = trainSign(train.kind);
  for (let end = 0; end < 2; end++) {
    const { joint, front, rear } = carPoses(train, end * (train.cars - 1), TRUCK, POSES);
    if (Math.hypot(joint.x - eye.x, joint.z - eye.z) > 90) continue;
    stand(joint, end ? rear : front);
    let words = WORDS.get(train.id);
    if (!words) WORDS.set(train.id, (words = (headsignOf(train.id) ?? "").toUpperCase()));
    putSign(signs, next++, -width / 2, y, z, 0, width, height, words);
  }
  return next;
}

/** Turns BODY into the space of a vehicle that stands on two points of its way. */
function stand(back: Pose, front: Pose): void {
  const length = Math.hypot(front.x - back.x, front.y - back.y, front.z - back.z);
  const [fx, fy, fz] = [(front.x - back.x) / length, (front.y - back.y) / length, (front.z - back.z) / length];
  const flat = Math.hypot(fx, fz);
  const [lx, lz] = [fz / flat, -fx / flat];
  BODY.set(lx, -fx * fy / flat, fx, back.x, 0, flat, fy, back.y, lz, -fz * fy / flat, fz, back.z, 0, 0, 0, 1);
}

function putSign(signs: Signs, i: number, x: number, y: number, z: number, turn: number, width: number, height: number, text: string): void {
  SIGN.matrix.makeRotationY(turn).setPosition(x, y, z).premultiply(BODY);
  signs.set(i, Object.assign(SIGN, { width, height, text }));
}
const POSES: CarPoses = { joint: pose(), front: pose(), rear: pose() };
const FRONT = pose();
const BODY = new Matrix4();
const SIGN: Sign = { matrix: new Matrix4(), width: 0, height: 0, text: "", style: "led" };
/** What the signs of each trip say. */
const WORDS = new Map<string, string>();

/** Share of the usual traffic by hour in Calgary. */
function busyness(time: number): number {
  const [day, hour] = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Edmonton", weekday: "short", hour: "numeric", hourCycle: "h23" }).formatToParts(time).filter((p) => p.type !== "literal").map((p) => p.value) as [string, string];
  const h = Number(hour);
  const share = h < 5 ? 0.12 : h < 7 ? 0.5 : h < 10 ? 1 : h < 15 ? 0.8 : h < 19 ? 1 : h < 22 ? 0.6 : 0.35;
  return share * (day.startsWith("S") ? 0.7 : 1);
}

/** Every stall always gets the same car, or none. */
const taken = (i: number) => seeded(i * 7919 + 3)() < 0.46;

/** What people bump into: one box for every parked car on campus, never drawn. */
function parkedBoxes(world: World): InstancedMesh {
  const cars = world.stalls.flatMap((stall, i) => (taken(i) ? [parkedCar(world, stall, i)] : []));
  const mesh = new InstancedMesh(new BoxGeometry(1, 1, 1), undefined, cars.length);
  const turn = new Matrix4();
  cars.forEach(({ kind, back: p }, i) => {
    const { length, width, height, back } = carSize(kind);
    const ahead = length / 2 - back;
    turn.makeRotationY(Math.atan2(p.dx, p.dz)).setPosition(p.x + p.dx * ahead, p.y + height / 2, p.z + p.dz * ahead).scale(new Vector3(width, height, length));
    mesh.setMatrixAt(i, turn);
  });
  return mesh;
}

/** Cars in the stalls around the visitor. */
function nearestParked(world: World, known: Map<number, Parked>, most: number, reach: number): Parked[] {
  const { x, z } = world.camera.position;
  const near: { i: number; away: number }[] = [];
  world.stalls.forEach((stall, i) => {
    const away = Math.hypot(stall.x - x, stall.z - z);
    if (away < reach && taken(i)) near.push({ i, away });
  });
  return near.sort((a, b) => a.away - b.away).slice(0, most).map(({ i }) => {
    const car = known.get(i) ?? parkedCar(world, world.stalls[i]!, i);
    known.set(i, car);
    return car;
  });
}

function parkedCar(world: World, stall: World["stalls"][number], i: number): Parked {
  const random = seeded(i * 7919 + 3);
  random();
  const { kind, paint } = dress(random, 0.004);
  const { length, back, wheelbase } = carSize(kind);
  // One in four backs in, and nobody parks perfectly straight.
  const heading = ((stall.heading + (random() < 0.25 ? 180 : 0) + (random() - 0.5) * 5) * Math.PI) / 180;
  const [dx, dz] = [Math.sin(heading), -Math.cos(heading)];
  const shift = back - length / 2 + (random() - 0.5) * 0.4;
  const aside = (random() - 0.5) * 0.24;
  const [bx, bz] = [stall.x + dx * shift - dz * aside, stall.z + dz * shift + dx * aside];
  const y = world.terrain.heightAt(bx, bz);
  return { key: `p${i}`, kind, paint, stood: null, settled: false, back: { x: bx, y, z: bz, dx, dz }, rise: (world.terrain.heightAt(bx + dx * wheelbase, bz + dz * wheelbase) - y) / wheelbase };
}

/** Puts a parked car on the exact ground as soon as that is known. */
function settle(car: Parked, ground: Ground): void {
  if (car.settled) return;
  const { back } = car;
  const { wheelbase } = carSize(car.kind);
  const y = ground.exact(back.x, back.z);
  const front = ground.exact(back.x + back.dx * wheelbase, back.z + back.dz * wheelbase);
  if (y === null || front === null) return;
  back.y = y;
  car.rise = (front - y) / wheelbase;
  car.settled = true;
  car.stood = null;
}
