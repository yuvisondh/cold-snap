import { Matrix4, Mesh, MeshBasicNodeMaterial, type BufferGeometry, type InstancedMesh, type Material } from "three/webgpu";
import crossingsAndMore from "../../../data/osm/street.json";
import roads from "../../../data/osm/roads.json";
import { seeded } from "../world/random";
import { shared } from "../world/shared";
import { CAMPUS, type Module, type World } from "../world/world";
import { headsignOf, shapeOf, stopOf, vehiclesAt } from "../transit";
import { BUS } from "./bus";
import { ahead, Buses, BusRoads, busLength, discs, type Bus } from "./buses";
import { carSize } from "./car";
import { dress, Fleet, type Parked } from "./fleet";
import { buildLanes, drapeLanes, type Road } from "./lanes";
import { compass, type Pose, type XZ } from "./line";
import { look, surface, thinWires } from "./looks";
import { buildOverpass, onDeck } from "./overpass";
import { Signs } from "./signs";
import { buildStation } from "./station";
import { redLine, trackPieces } from "./track";
import { Trains } from "./trains";
import { Traffic, type Disc } from "./traffic";

export { underStationRoof } from "./station";

/** Rectangles on the map of everything on wheels, for people who must not walk into them. Refreshed every frame. */
export interface VehicleBox { x: number; y: number; z: number; heading: number; length: number; width: number; speed: number }
let boxes: VehicleBox[] = [];
export const vehicleBoxes = (): VehicleBox[] => boxes;

const pose = (): Pose => ({ x: 0, y: 0, z: 0, dx: 0, dz: 1 });

export async function create(world: World): Promise<Module> {
  const phone = world.tier === "phone";
  const random = seeded(2026);
  const objects: (Mesh | InstancedMesh)[] = [];
  const add = (geometry: BufferGeometry, material: Material) => {
    const mesh = new Mesh(geometry, material);
    mesh.receiveShadow = true;
    objects.push(mesh);
    return mesh;
  };

  // --- Station, bridge, track. They never move. ---
  const heightAt = world.heightAt;
  const deck = onDeck(heightAt);
  const tinted = look(world, "tinted");
  const station = buildStation(heightAt, world.tier);
  add(station.brick.surfaceGeometry(), surface(world, "brick#8a4a35"));
  add(station.concrete.surfaceGeometry(), surface(world, "concrete#b0aa9e"));
  add(station.roof.surfaceGeometry(), surface(world, "metal#46759e"));
  const trim = add(station.trim.geometry(), tinted);
  add(station.glass.geometry(), look(world, "vehicleglass"));
  const shadow = add(station.shadow.surfaceGeometry(), new MeshBasicNodeMaterial());
  shadow.layers.set(1);
  shadow.castShadow = true;
  world.lamps.push(...station.lamps);
  world.solids.push(new Mesh(station.solid.surfaceGeometry()));
  // From far away the station's railings and window bars are too fine to see; the simple model stands in.
  const plain = phone ? null : add(buildStation(heightAt, "phone").trim.geometry(), tinted);

  const { north, south, crossovers } = redLine(heightAt);
  const wires = thinWires(tinted);
  for (const piece of trackPieces(north, south, crossovers, heightAt, world.tier)) {
    add(piece.trim.geometry(), wires);
    add(piece.ballast.surfaceGeometry(), surface(world, "gravel#8f8b84"));
  }
  add(buildOverpass(heightAt).geometry(), tinted);

  // --- Things that move. ---
  const crossings = (crossingsAndMore as { kind: string; points: XZ[] }[]).filter((s) => s.kind === "highway=crossing").map((s) => s.points[0]!);
  const lanes = buildLanes(roads as unknown as Road[], CAMPUS, crossings);
  drapeLanes(lanes, heightAt, deck);
  const [stopNorth, stopSouth] = [stopOf("6816")!, stopOf("8566")!];
  const trains = new Trains(north, south, { north: [stopNorth.x, stopNorth.z], south: [stopSouth.x, stopSouth.z] });
  const buses = new Buses(new BusRoads(lanes, heightAt, deck), (id) => shapeOf(id) ?? []);
  const traffic = new Traffic(lanes, random, dress);
  const fleet = new Fleet(world, random);
  objects.push(...fleet.meshes);

  const signs = new Signs(station.signs.length + 24);
  station.signs.forEach((sign, i) => signs.set(i, sign));
  objects.push(signs.mesh);

  let clock = 0;
  let parked: Parked[] = [];
  let parkedFrom = 0;
  let parkedAt = { x: Infinity, z: 0 };

  const update = (dt: number) => {
    clock += dt;
    const { camera, player } = world;
    const at = camera.position;
    const vehicles = vehiclesAt(world.time);
    trains.update(vehicles, dt);

    const cars: Disc[] = traffic.cars.flatMap((car) => [0.9, car.length / 2, car.length - 0.9].map((back) => ({ ...traffic.at(car, back, pose()), radius: 0.95 })));
    const person = { x: player.x, z: player.z, radius: 0.6 };
    const onRoad = !player.indoors;
    buses.update(vehicles, dt, onRoad ? [...cars, person] : cars);
    const running = [...buses.all.values()];
    traffic.update(dt, {
      x: at.x, z: at.z,
      reach: phone ? 220 : 420,
      wanted: (phone ? 14 : 52) * busyness(world.time),
      grip: 1 - 0.4 * shared.snowCover.value,
      things: [...running.flatMap(discs), ...(onRoad ? [person] : [])],
      soon: running.flatMap(ahead),
      walkers: onRoad ? [player] : [],
      hidden: (x, z) => Math.hypot(x - at.x, z - at.z) > 170 || (x - at.x) * camera.matrixWorld.elements[8]! + (z - at.z) * camera.matrixWorld.elements[10]! > 6,
    });

    // Stalls appear when streets has loaded; the choice of cars only changes when the visitor moves on.
    if (world.stalls.length !== parkedFrom || Math.hypot(at.x - parkedAt.x, at.z - parkedAt.z) > 8) {
      parkedFrom = world.stalls.length;
      parkedAt = { x: at.x, z: at.z };
      parked = nearestParked(world, phone ? 40 : 150, phone ? 90 : 220);
    }

    fleet.begin();
    for (const train of trains.all.values()) fleet.drawTrain(train, clock);
    for (const bus of running) fleet.drawBus(bus);
    for (const car of traffic.cars) fleet.drawCar(car, traffic, clock);
    for (const car of parked) fleet.drawParked(car);
    fleet.end();

    let next = station.signs.length;
    for (const bus of running) next = busSigns(signs, next, bus, at);
    signs.mesh.count = next;

    breathe(dt);
    if (plain) {
      const far = Math.hypot(at.x - 434.5, at.z + 226.5) > 130;
      plain.visible = far;
      trim.visible = !far;
    }
    boxes = running.map((bus): VehicleBox => {
      const length = busLength(bus.long);
      const p = bus.line.at(bus.s - length / 2);
      return { x: p.x, y: p.y, z: p.z, heading: compass(p.dx, p.dz), length, width: 2.6, speed: bus.v };
    });
    for (const car of traffic.cars) {
      const p = traffic.at(car, car.length / 2, pose());
      boxes.push({ x: p.x, y: p.y, z: p.z, heading: compass(p.dx, p.dz), length: car.length, width: carSize(car.kind).width, speed: car.v });
    }
  };

  /** Exhaust in the cold, and what the tyres throw up. */
  const breathe = (dt: number) => {
    const { puffs } = fleet;
    const at = world.camera.position;
    const cold = Math.min(Math.max((3 - world.weather.temperature) / 10, 0), 1);
    const loose = Math.max(shared.wetness.value * 0.8, shared.snowCover.value);
    const snowy = shared.snowCover.value > shared.wetness.value * 0.8;
    const reach = phone ? 35 : 80;
    const give = (p: Pose, v: number, width: number, exhaust: number, height: number) => {
      const away = Math.hypot(p.x - at.x, p.z - at.z);
      if (away > reach) return;
      const j = () => random() - 0.5;
      if (cold > 0 && random() < dt * exhaust * (v < 2 ? 7 : 4)) {
        const side = -width * 0.28;
        const [x, z] = [p.x + p.dz * side, p.z - p.dx * side];
        puffs.add(x, p.y + height, z, -p.dx * 0.9 + p.dx * v * 0.4 + j() * 0.3, 0.35, -p.dz * 0.9 + p.dz * v * 0.4 + j() * 0.3, 0.12, 0.42, 0.34 * cold, 1.6 + random());
      }
      if (loose > 0.15 && v > 4 && random() < dt * v * 0.9 * loose) {
        const side = (random() < 0.5 ? -1 : 1) * width * 0.38;
        puffs.add(p.x + p.dz * side, p.y + 0.2, p.z - p.dx * side, p.dx * v * 0.45 + j(), 0.5 + random() * 0.4, p.dz * v * 0.45 + j(), 0.25, snowy ? 0.9 : 0.6, (snowy ? 0.2 : 0.13) * Math.min(v / 14, 1) * loose, 0.8 + random() * 0.7);
      }
    };
    for (const car of traffic.cars) give(traffic.at(car, car.length - 0.1, pose()), car.v, 1.85, 1, 0.3);
    for (const bus of buses.all.values()) give(bus.line.at(bus.s - busLength(bus.long)), bus.v, 2.5, 1.6, 0.45);
    // Trains stir up the snow between the rails.
    for (const train of trains.all.values()) if (train.v > 5 && snowy) for (let i = 0; i < 3; i++) give(train.line.at(train.s + (random() - 0.6) * train.cars * 26), train.v * 0.7, 3.2, 0, 0.3);
    puffs.update(dt, shared.wind.value.x, shared.wind.value.y);
  };

  Object.assign(window, { vehicles: { trains, buses, traffic, lanes, parked: () => parked } });
  return { objects, update };
}

/** Route number and destination above the windscreen, by the front door and at the back. */
function busSigns(signs: Signs, next: number, bus: Bus, eye: { x: number; z: number }): number {
  const main = bus.long ? BUS.front : BUS.city;
  const [front, back] = [bus.line.at(bus.s - main.nose + main.base), bus.line.at(bus.s - main.nose)];
  if (Math.hypot(front.x - eye.x, front.z - eye.z) > 110) return next;
  const length = Math.hypot(front.x - back.x, front.y - back.y, front.z - back.z);
  const [fx, fy, fz] = [(front.x - back.x) / length, (front.y - back.y) / length, (front.z - back.z) / length];
  const flat = Math.hypot(fx, fz);
  const [lx, lz] = [fz / flat, -fx / flat];
  const body = new Matrix4().set(lx, -fx * fy / flat, fx, back.x, 0, flat, fy, back.y, lz, -fz * fy / flat, fz, back.z, 0, 0, 0, 1);
  const put = (x: number, y: number, z: number, turn: number, width: number, height: number, text: string) =>
    signs.set(next++, { matrix: new Matrix4().makeRotationY(turn).setPosition(x, y, z).premultiply(body), width, height, text, style: "led" });
  const words = `${bus.route} ${headsignOf(bus.id)}`.toUpperCase();
  put(-0.85, 2.56, main.nose - 0.055, 0, 1.7, 0.24, words);
  put(-1.292, 2.42, main.nose - 2.75, -Math.PI / 2, 0.95, 0.17, words);
  if (!bus.long) put(0.35, 2.42, main.tail - 0.006, Math.PI, 0.7, 0.22, bus.route);
  return next;
}

/** Share of the usual traffic by hour in Calgary. */
function busyness(time: number): number {
  const [day, hour] = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Edmonton", weekday: "short", hour: "numeric", hourCycle: "h23" }).formatToParts(time).filter((p) => p.type !== "literal").map((p) => p.value) as [string, string];
  const h = Number(hour);
  const share = h < 5 ? 0.12 : h < 7 ? 0.5 : h < 10 ? 1 : h < 15 ? 0.8 : h < 19 ? 1 : h < 22 ? 0.6 : 0.35;
  return share * (day.startsWith("S") ? 0.7 : 1);
}

/** Cars in the stalls around the visitor. Every stall always gets the same car, or none. */
function nearestParked(world: World, most: number, reach: number): Parked[] {
  const { x, z } = world.camera.position;
  return world.stalls
    .map((stall, i) => ({ stall, i, away: Math.hypot(stall.x - x, stall.z - z) }))
    .filter(({ away, i }) => away < reach && seeded(i * 7919 + 3)() < 0.46)
    .sort((a, b) => a.away - b.away)
    .slice(0, most)
    .map(({ stall, i }) => parkedCar(world, stall, i));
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
  const y = world.heightAt(bx, bz);
  return { key: `p${i}`, kind, paint, back: { x: bx, y, z: bz, dx, dz }, rise: (world.heightAt(bx + dx * wheelbase, bz + dz * wheelbase) - y) / wheelbase };
}
