import type { Weather } from "../contracts";
import type { GroundKind } from "../world/ground";
import type { World } from "../world/world";
import { BREEZE } from "./air";
import type { Around } from "./around";
import { Birds, type Here } from "./birds";
import { IDLE, TRAIN_SPEED } from "./machines";
import { Steady, type Mixer } from "./mixer";

/** A train on the Red Line, from `world.trains`. */
interface Train { id: string; x: number; y: number; z: number; heading: number; length: number; speed: number; doors: number }

/** The part of the world that can be heard. */
export interface Heard {
  camera: { position: { x: number; y: number; z: number }; matrixWorld: { elements: ArrayLike<number> } };
  player: World["player"];
  weather: Weather;
  time: number;
  traffic: World["traffic"];
  trains?: Train[];
  doors: World["doors"];
  platform: World["platform"];
  race: World["race"];
  ground: { kindAt: (x: number, z: number) => GroundKind };
}

/** Values of `shared` that matter here, as plain numbers. */
export interface Air {
  /** m/s, gusts included. */
  wind: number;
  leaves: number;
  autumn: number;
  straw: number;
  night: number;
  snowCover: number;
}

/** Seconds between two steps of the scene. */
const STEP = 0.05;
/** Cars heard one by one, buses, and trains. */
const [CARS, BUSES, TRAINS] = [3, 2, 2];
/** A building's doors open for someone this close, m. The same as in interiors/doors.ts. */
const NOTICE = 3.2;

const clamp = (v: number, low: number, high: number) => (v < low ? low : v > high ? high : v);
const smooth = (from: number, to: number, v: number) => {
  const t = clamp((v - from) / (to - from), 0, 1);
  return t * t * (3 - 2 * t);
};
const db = (v: number) => 10 * Math.log10(v + 1e-6);

/** What a passing vehicle keeps between two steps. */
interface Lane { x: number; z: number; speed: number; taken: boolean; found: number }

/** Decides many times a second what can be heard here and how loud. All levels are dB(A) at the ear, as in real life. */
export class Scene {
  private readonly beds: Record<"wind" | "eaves" | "leaves" | "boughs" | "litter" | "traffic" | "rain" | "canopy" | "hood" | "flakes" | "vent" | "voices" | "hall", Steady>;
  private readonly cars: Steady[];
  private readonly buses: { engine: Steady; tyres: Steady }[];
  private readonly trains: { rail: Steady; drive: Steady; fans: Steady }[];
  private readonly carLanes = lanes(CARS);
  private readonly busLanes = lanes(BUSES);
  private readonly birds: Birds;
  private readonly here: Here;
  private readonly open: Uint8Array = new Uint8Array(512);
  /** What trains and buses did last, by id. */
  private readonly known = new Map<string, { doors: number; speed: number; rung: boolean; seen: number }>();
  private readonly doorsNow = new Set<string>();
  private doorsBefore = "";
  private owed = 0;
  private clock = 0;
  private looked = { x: Infinity, z: 0 };
  private inside = 0;
  private wallNear = 0;
  /** 1 beside a train with open doors: there the ear turns away from the road. */
  private beside = 0;
  /** Metres of the camera above a person's head, 0 while following someone. */
  private height = 0;
  private sinceWall = 9;
  private count = -1;
  private phase = "";
  /** Steps so far, and at which one the next breath starts. */
  private strides = 0;
  private breathAt = 0;
  private sinceBreath = 9;
  private toBeat = 0;
  private toDrip = 1;
  /** Cosine and sine of where the right ear points: along east and south. */
  private rightEast = 1;
  private rightSouth = 0;

  constructor(private readonly world: Heard, private readonly mixer: Mixer, private readonly around: Around, private readonly random: () => number = Math.random) {
    const far = (name: string) => new Steady(mixer, name, "far");
    this.beds = {
      wind: far("wind"), eaves: far("eaves"), leaves: far("leaves"), boughs: far("boughs"), litter: far("litter"), traffic: far("traffic"),
      rain: far("rain"), canopy: far("canopy"), hood: new Steady(mixer, "hood", "self"), flakes: new Steady(mixer, "flakes", "self"),
      vent: new Steady(mixer, "vent", "room"), voices: far("voices"), hall: new Steady(mixer, "voices", "room"),
    };
    this.cars = Array.from({ length: CARS }, () => far("tyres"));
    this.buses = Array.from({ length: BUSES }, () => ({ engine: far("engine"), tyres: far("tyres") }));
    this.trains = Array.from({ length: TRAINS }, () => ({ rail: far("rail"), drive: far("drive"), fans: far("fans") }));
    this.birds = new Birds(mixer, random);
    this.here = { x: 0, z: 0, rightEast: 1, rightSouth: 0, time: 0, night: 0, wind: 0, inside: 0, green: 0, weather: world.weather };
  }

  /** A foot landed. `strength` is 0.35 for standing still up to 1.5 for a hard landing. */
  step(surface: string, strength: number, left: boolean, air: Air): void {
    const { weather } = this.world;
    const [name, level] = footfall(surface, weather, air);
    const run = strength > 0.74;
    this.strides++;
    // Nobody walks like a clock: the time between steps varies by 3 to 4 percent, and one foot is a little heavier.
    this.mixer.play(run ? `${name}+` : name, "self", {
      level: level + 14 * Math.log10(strength / 0.56) + (left ? 0.5 : -0.5) + 5 * (this.random() - 0.5), pan: (left ? -1 : 1) * (0.07 + 0.05 * this.random()),
      rate: (left ? 0.98 : 1.01) * (0.95 + 0.1 * this.random()), delay: (run ? 0.027 : 0.043) * this.random() + (left ? 0 : 0.005), rank: 5,
    });
  }

  update(dt: number, air: Air): void {
    this.owed += dt;
    if (this.owed < STEP) return;
    dt = Math.min(this.owed, 0.2);
    this.owed = 0;
    this.clock += dt;
    const { world, around } = this;
    const { x, y, z } = world.camera.position;
    const e = world.camera.matrixWorld.elements;
    const flat = Math.hypot(e[0]!, e[2]!) || 1;
    [this.rightEast, this.rightSouth] = [e[0]! / flat, e[2]! / flat];
    if (Math.hypot(x - this.looked.x, z - this.looked.z) > 3) {
      this.looked.x = x, this.looked.z = z;
      around.look(x, z);
    }
    this.height = clamp(y - world.player.y - 4, 0, 150);
    this.mixer.tidy();
    const near = this.doors();
    this.inside += clamp((world.player.indoors ? 1 : 0) - this.inside, -dt / 0.5, dt / 0.5);
    // Snow swallows sound: all that comes from afar gets softer and duller, most of all while it falls.
    const falling = world.weather.precipitation === "snow" ? Math.sqrt(world.weather.intensity) : 0;
    const hush = air.snowCover * (0.55 + 0.45 * Math.max(falling, smooth(0.05, 0.2, world.weather.snowDepth) * 0.5));
    const outside = 1 - this.inside * (1 - 0.35 * near);
    this.mixer.place(20_000 * (380 / 20_000) ** (1 - outside) * (1 - 0.7 * hush), 10 ** ((-17 * (1 - outside) - 3 * hush) / 20), 0.5 * this.inside);
    this.weatherBeds(dt, air, hush);
    this.people(dt, air);
    this.vehicles(dt, air);
    this.railway(dt);
    this.drips(dt);
    this.race(dt);
    const { here } = this;
    here.x = x, here.z = z, here.rightEast = this.rightEast, here.rightSouth = this.rightSouth, here.time = world.time;
    here.night = air.night, here.wind = air.wind, here.inside = this.inside, here.green = around.leafy + around.needles, here.weather = world.weather;
    this.birds.update(dt, here);
  }

  private weatherBeds(dt: number, air: Air, hush: number): void {
    const { beds, around, inside, height } = this;
    const { weather, player, time } = this.world;
    const wind = Math.max(air.wind, 0.2);
    const green = this.side(around.greenEast, around.greenSouth) * 0.75;
    // On the ground, close to big trees, less wind reaches the ears.
    const shelter = 4 * clamp(around.leafy * air.leaves + around.needles, 0, 1);
    beds.wind.hear(dt, 41 + 38 * Math.log10(wind / 5) + 7 * around.tower + Math.min(height / 8, 8) - shelter, 0.9 + wind / 60, 320 + 95 * wind);
    beds.eaves.hear(dt, 33 + 45 * Math.log10(wind / 7) + 9 * (around.tower - 0.5), clamp((wind / 8) ** 0.5, 0.75, 1.5), 1800);
    // Level by 10 log of the foliage and about 30 log of the wind, as measured at forest edges.
    const tops = height > 0 ? -db(1 + (height / 12) ** 2) : 0;
    beds.leaves.hear(dt, 49 + db(around.leafy * air.leaves) + 30 * Math.log10(wind / 5) + tops, 0.94 + wind / 80, 13_000, green);
    beds.boughs.hear(dt, 43 + db(around.needles + 0.35 * around.leafy * (1 - air.leaves)) + 46 * Math.log10(wind / 5) + tops, clamp(wind / BREEZE, 0.55, 2.4), 9000, green);
    const dry = (1 - smooth(0.1, 0.4, weather.wetness)) * (1 - air.snowCover);
    beds.litter.hear(dt, 38 + 26 * Math.log10(wind / 5) + 20 * (air.autumn * dry - 1) + db(clamp(around.leafy, 0.05, 1)) * 0.5, 1, 9000, -green * 0.5);

    const rain = weather.precipitation === "rain" ? weather.intensity : 0;
    const wet = smooth(0.2, 0.6, weather.wetness);
    const flow = this.flow(time);
    const away = Math.hypot(around.trail, height);
    // Buildings and lawns take away more and more of it: 8 dB from half a kilometre on.
    beds.traffic.hear(dt, 59 - 13 * Math.log10(Math.max(away, 60) / 100) - 8 * smooth(120, 500, away) + 10 * Math.log10(flow) + 3.5 * wet - 4 * hush - 3.5 * this.beside, 1, (1200 + 5200 * Math.exp(-away / 330)) * (1 + 0.5 * wet) * (1 - 0.4 * hush), this.side(around.trailEast, around.trailSouth) * 0.7, "traffic", 1);

    const heavy = Math.sqrt(rain);
    const out = (1 - inside) * (height > 0 ? 0 : 1);
    beds.rain.hear(dt, rain > 0 ? 40 + 16 * heavy : 0, 1, 7000 + 5000 * heavy);
    beds.canopy.hear(dt, rain > 0 ? 39 + 14 * heavy + db(around.leafy * (0.15 + 0.85 * air.leaves) + around.needles * 0.5) : 0, 1, 9000, green);
    beds.hood.hear(dt, rain > 0 && out > 0.5 && !this.covered(player.x, player.z) ? 38 + 12 * heavy : 0, 1, 6000);
    beds.flakes.hear(dt, weather.precipitation === "snow" && out > 0.5 && weather.temperature < -3 ? 17 + 11 * Math.sqrt(weather.intensity) + 6 * Math.log10(wind / 3) : 0);
  }

  /** True where no rain falls although it is outdoors. index.ts knows the station roof. */
  covered: (x: number, z: number) => boolean = () => false;

  private people(dt: number, air: Air): void {
    const { beds, around, inside } = this;
    const { weather, time } = this.world;
    const life = lifeAt(time);
    // In bitter cold and in rain people keep moving, or stay in.
    const mild = smooth(-22, 8, weather.feelsLike) * (weather.precipitation === "none" ? 1 : 0.4);
    const outdoors = life * (0.3 + 0.7 * mild) * (0.06 + around.lively) * (30 / (1 + (this.height / 15) ** 2));
    beds.voices.hear(dt, (outdoors > 0.4 ? 33 + db(outdoors) : 0) - 2 * air.snowCover, 1, 3200, 0, "voices", 1.5);
    beds.vent.hear(dt, 40 * inside);
    const hall = life * (0.12 + around.lively) * 60;
    beds.hall.hear(dt, inside > 0 && hall > 0.4 ? (29 + db(hall) * 1.1) * inside : 0, 0.96, 2600, 0, "voices", 1);
  }

  /** Cars on Crowchild Trail: 1 in the rush hour. */
  private flow(time: number): number {
    const { hour, day } = calgary(time);
    return (hour < 5 ? 0.1 : hour < 7 ? 0.5 : hour < 10 ? 1 : hour < 15 ? 0.75 : hour < 19 ? 1 : hour < 22 ? 0.55 : 0.3) * (day === 0 || day === 6 ? 0.75 : 1);
  }

  /** -1 for a sound from the left to 1 from the right; `east` and `south` need not have length 1. */
  private side(east: number, south: number): number {
    return clamp(east * this.rightEast + south * this.rightSouth, -1, 1);
  }

  private vehicles(dt: number, air: Air): void {
    const { traffic, camera } = this.world;
    const { x, z } = camera.position;
    choose(this.carLanes, traffic, false, x, z, dt);
    choose(this.busLanes, traffic, true, x, z, dt);
    for (let i = 0; i < CARS; i++) this.vehicle(this.carLanes[i]!, this.cars[i]!, null, dt, air);
    for (let i = 0; i < BUSES; i++) this.vehicle(this.busLanes[i]!, this.buses[i]!.tyres, this.buses[i]!.engine, dt, air);
  }

  /** One car, or one bus if it has an engine to hear. */
  private vehicle(lane: Lane, tyres: Steady, engine: Steady | null, dt: number, air: Air): void {
    const { traffic, camera, weather } = this.world;
    const { x, y, z } = camera.position;
    const wet = weather.wetness > 0.35 && air.snowCover < 0.6;
    const v = lane.found >= 0 ? traffic[lane.found]! : null;
    if (!v) {
      tyres.hear(dt, 0);
      engine?.hear(dt, 0);
      return;
    }
    const [dx, dy, dz] = [v.x - x, v.y - y, v.z - z];
    const away = Math.max(Math.hypot(dx, dy, dz), 3);
    const pan = this.side(dx / (away + 3), dz / (away + 3)) * 0.85;
    const fall = 20 * Math.log10(away / 7.5);
    const dull = 700 + 13_000 * Math.exp(-away / 110);
    // Tyres: 68 dB(A) at 50 km/h and 7.5 m, growing with 32 log of the speed. Snow on the road muffles them.
    const roll = v.speed > 0.6 ? (engine ? 71 : 68) + 32 * Math.log10(v.speed / 13.9) + (wet ? 5 : 0) - 5 * air.snowCover - fall : 0;
    // What comes closer sounds a little higher.
    const nearing = 1 - clamp(((v.x - lane.x) * dx + (v.z - lane.z) * dz) / (away * dt * 340), -0.08, 0.08);
    tyres.hear(dt, roll, clamp((v.speed / 13.9) ** 0.35, 0.5, 1.3) * nearing, dull * (1 - 0.6 * air.snowCover), pan, wet ? "wettyres" : "tyres", 0.15);
    if (engine) {
      const pull = clamp((v.speed - lane.speed) / dt, 0, 1.6);
      // Six gears: the engine climbs from 900 to 1700 turns in each.
      const turns = v.speed < 0.4 ? IDLE : 900 + 800 * ((v.speed / 3.2) % 1) * 0.8 + 150 * pull;
      engine.hear(dt, 61 + (v.speed > 0.4 ? 4 : 0) + 5 * pull - fall, (turns / IDLE) * nearing, dull * 0.7, pan, "engine", 0.4);
      if (lane.speed > 0.4 && v.speed <= 0.15) this.mixer.play("air", "far", { level: 62 - fall, pan, cut: dull, rank: 3 });
    }
    lane.x = v.x, lane.z = v.z, lane.speed = v.speed;
  }

  private railway(dt: number): void {
    const { camera, trains = NONE, platform } = this.world;
    const { x, y, z } = camera.position;
    const middle = platform ? platform.point((platform.start + platform.end) / 2, 0) : null;
    let voice = 0;
    let beside = 0;
    for (const train of trains) {
      if (Math.hypot(train.x - x, train.z - z) > 700) continue;
      const h = (train.heading * Math.PI) / 180;
      const [ax, az] = [Math.sin(h), -Math.cos(h)];
      // The nearest point of a long train is what one hears.
      const along = clamp((x - train.x) * ax + (z - train.z) * az, -train.length / 2, train.length / 2);
      const [dx, dy, dz] = [train.x + ax * along - x, train.y + 1 - y, train.z + az * along - z];
      const away = Math.max(Math.hypot(dx, dy, dz), 3);
      const pan = this.side(dx / (away + 6), dz / (away + 6)) * 0.8;
      const fall = away < 40 ? 13 * Math.log10(away / 15) : 5.5 + 20 * Math.log10(away / 40);
      const dull = 700 + 12_000 * Math.exp(-away / 150);
      if (train.doors > 0) beside = Math.max(beside, 1 - smooth(7, 16, away));
      const known = this.known.get(train.id) ?? { doors: train.doors, speed: train.speed, rung: true, seen: 0 };
      this.known.set(train.id, known);
      const pull = clamp((train.speed - known.speed) / dt, -1.5, 1.5);
      if (voice < TRAINS) {
        const { rail, drive, fans } = this.trains[voice++]!;
        const v = train.speed;
        rail.hear(dt, v > 0.4 ? 76 + 30 * Math.log10(v / 16.7) - fall : 0, clamp((v / TRAIN_SPEED) ** 0.4, 0.45, 1.25), dull, pan, "rail", 0.25);
        drive.hear(dt, v > 0.4 ? 62 + 14 * Math.log10(v / TRAIN_SPEED) + 5 * Math.abs(pull) - fall : 0, clamp(v / TRAIN_SPEED, 0.12, 1.8), dull * 0.6, pan, "drive", 0.25);
        fans.hear(dt, 53 - fall, 1, dull, pan);
      }
      const gap = middle ? Math.hypot(train.x - middle.x, train.z - middle.z) : Infinity;
      // Rings once on the way in and once before it leaves.
      if (gap < 110 && train.speed > 3 && pull < -0.3 && !known.rung) known.rung = true, this.call("gong", 66 - fall, pan, dull);
      if (gap > 220) known.rung = false;
      if (known.doors < 0.02 && train.doors >= 0.02) this.row("dooropen", 66 - fall, pan, dull);
      if (known.doors > 0.98 && train.doors <= 0.98) this.call("chime", 57 - fall, pan, dull), this.row("doorshut", 69 - fall, pan, dull);
      if (gap < 30 && known.speed < 0.25 && train.speed >= 0.25 && train.doors < 0.1) this.call("gong", 64 - fall, pan, dull);
      known.doors = train.doors, known.speed = train.speed, known.seen = this.clock;
    }
    for (; voice < TRAINS; voice++) {
      const { rail, drive, fans } = this.trains[voice]!;
      rail.hear(dt, 0), drive.hear(dt, 0), fans.hear(dt, 0);
    }
    // Slow to come back, so that the lock still falls in the quieter moment.
    this.beside += clamp(beside - this.beside, -dt / 2.5, dt / 0.8);
    if (this.known.size > 24) for (const [id, { seen }] of this.known) if (this.clock - seen > 60) this.known.delete(id);
  }

  private call(name: string, level: number, pan: number, cut: number, delay = 0): void {
    this.mixer.play(name, "far", { level, pan, cut, delay, rank: 6 });
  }

  /** The doors of a train: one close by, and two more along the platform that are later, softer and duller. */
  private row(name: string, level: number, pan: number, cut: number): void {
    this.call(name, level, pan, cut);
    const side = this.random() < 0.5 ? -1 : 1;
    this.call(name, level - 6, clamp(pan + 0.5 * side, -0.9, 0.9), cut * 0.4, 0.09 + 0.08 * this.random());
    this.call(name, level - 10, clamp(pan - 0.6 * side, -0.9, 0.9), cut * 0.25, 0.22 + 0.12 * this.random());
  }

  /** Doors of buildings, which open for whoever comes near, and of buses. Answers how open to the outside this spot is, 0 to 1. */
  private doors(): number {
    const { player, camera, doors: open } = this.world;
    const spots = this.around.doors;
    let nearest = Infinity;
    for (let i = 0; i < spots.length; i += 3) {
      const dx = spots[i]! - player.x;
      const dz = spots[i + 2]! - player.z;
      const away = Math.sqrt(dx * dx + dz * dz);
      if (away > 14 && !this.open[i / 3]) continue;
      if (Math.abs(spots[i + 1]! - player.y) > 3) continue;
      nearest = Math.min(nearest, away);
      const now = away < NOTICE ? 1 : 0;
      if (now === this.open[i / 3]) continue;
      this.open[i / 3] = now;
      const [ex, ez] = [spots[i]! - camera.position.x, spots[i + 2]! - camera.position.z];
      const far = Math.hypot(ex, ez) + 2;
      this.mixer.play(now ? "glide" : "glideshut", player.indoors ? "room" : "self", { level: 47 - 20 * Math.log10(Math.max(far, 3) / 4), pan: this.side(ex / far, ez / far) * 0.6, rate: 0.96 + 0.08 * this.random(), cut: 6000, rank: 4 });
    }
    // Bus doors: only a change is worth a look.
    let size = 0;
    for (const door of open) if (door.vehicle.startsWith("bus")) size++;
    if (size !== this.doorsNow.size || this.doorsBefore !== (open[0]?.id ?? "")) {
      this.doorsBefore = open[0]?.id ?? "";
      for (const door of open) {
        if (this.doorsNow.has(door.id) || !door.vehicle.startsWith("bus")) continue;
        const [dx, dz] = [door.x - camera.position.x, door.z - camera.position.z];
        const away = Math.max(Math.hypot(dx, dz), 3);
        if (away < 90) this.mixer.play("air", "far", { level: 60 - 20 * Math.log10(away / 7.5), pan: this.side(dx / away, dz / away) * 0.8, rate: 0.85, rank: 3 });
      }
      this.doorsNow.clear();
      for (const door of open) if (door.vehicle.startsWith("bus")) this.doorsNow.add(door.id);
    }
    return 1 - smooth(1.5, 9, nearest);
  }

  /** Meltwater and the last rain fall from roof edges, one drop at a time. */
  private drips(dt: number): void {
    const { weather, player, ground } = this.world;
    this.sinceWall += dt;
    if (this.sinceWall > 1) {
      this.sinceWall = 0;
      this.wallNear = 0;
      for (let i = 0; i < 8; i++) if (ground.kindAt(player.x + 6 * Math.cos(i * 0.785), player.z + 6 * Math.sin(i * 0.785)) === "building") this.wallNear++;
    }
    const thaw = weather.temperature > 0.3 && weather.snowDepth > 0.01 ? Math.min(weather.temperature / 5, 1) : 0;
    const rate = (Math.max(thaw, weather.temperature > 0 ? weather.wetness * 0.6 : 0) * Math.min(this.wallNear, 3)) / 1.6;
    if (rate < 0.05 || this.inside > 0.5 || this.height > 0) return;
    this.toDrip -= dt * rate;
    if (this.toDrip > 0) return;
    this.toDrip = -Math.log(1 - this.random() * 0.99) + 0.05;
    const away = 2.5 + 6 * this.random();
    this.mixer.play("drip", "self", { level: 47 - 20 * Math.log10(away / 3) + 5 * (this.random() - 0.5), pan: (this.random() - 0.5) * 1.5, rate: 0.8 + 0.45 * this.random(), cut: 9000, rank: 2 });
  }

  private race(dt: number): void {
    const { race, player, weather } = this.world;
    const phase = race?.phase ?? "";
    const count = phase === "countdown" ? Math.ceil(race!.count) : 0;
    if (count !== this.count && count > 0) this.mixer.play("tick", "self", { level: 54, rank: 8 });
    if (phase !== this.phase) {
      if (phase === "running") this.mixer.play("tick", "self", { level: 56, rate: 1.5, rank: 8 });
      if (phase === "finished") this.mixer.play("finish", "self", { level: 60, rank: 8 });
    }
    this.count = count;
    this.phase = phase;
    if (phase !== "running") return;
    const tired = clamp((0.55 - race!.warmth) / 0.55, 0, 1);
    this.sinceBreath += dt;
    // Runners mostly take one breath in two strides, which is four steps, and less often in five or six.
    if (tired > 0 && this.sinceBreath > 0.9 && (this.strides >= this.breathAt || this.sinceBreath > 3.2)) {
      const chance = this.random();
      this.breathAt = this.strides + (chance < 0.5 ? 4 : chance < 0.85 ? 5 : 6);
      this.sinceBreath = 0;
      const level = 34 + 20 * tired + (player.speed > 4 ? 2 : 0) + 3 * (this.random() - 0.5);
      const rate = 1 + 0.12 * tired + 0.1 * (this.random() - 0.5);
      const drawn = this.mixer.play("breathin", "self", { level: level - 5, rate, rank: 7 });
      // Only somebody who freezes shivers, and not in every breath.
      const caught = weather.feelsLike < 12 && race!.warmth < 0.3 && this.random() < 0.45;
      this.mixer.play(caught ? "shiver" : "breathout", "self", { level, rate, delay: drawn + 0.03 + 0.07 * this.random(), rank: 7 });
    }
    // The heart comes up only at the very end.
    const heavy = clamp((0.2 - race!.warmth) / 0.2, 0, 1);
    this.toBeat -= dt;
    if (heavy > 0 && this.toBeat <= 0) {
      this.toBeat = (60 / (100 + 45 * heavy)) * (0.97 + 0.06 * this.random());
      this.mixer.play("heart", "self", { level: 34 + 12 * heavy, rate: 0.98 + 0.04 * this.random() + 0.1 * heavy, rank: 7 });
    }
  }
}

const NONE: Train[] = [];
const lanes = (count: number): Lane[] => Array.from({ length: count }, () => ({ x: 0, z: 0, speed: 0, taken: false, found: -1 }));

/** Gives each lane one of the nearest vehicles, and keeps it there from step to step. */
function choose(group: Lane[], traffic: World["traffic"], bus: boolean, x: number, z: number, dt: number): void {
  for (const lane of group) {
    // The one it had: whatever is now closest to where that one was.
    let [best, found] = [(3 + 25 * dt) ** 2, -1];
    if (lane.taken) for (let i = 0; i < traffic.length; i++) {
      const v = traffic[i]!;
      const d = (v.x - lane.x) ** 2 + (v.z - lane.z) ** 2;
      if (d < best && v.length > 9 === bus) [best, found] = [d, i];
    }
    lane.found = found;
  }
  for (const lane of group) {
    const now = lane.found < 0 ? 170 : Math.hypot(traffic[lane.found]!.x - x, traffic[lane.found]!.z - z);
    // Another one takes over only when it is clearly closer, so nothing flickers.
    let [best, found] = [lane.found < 0 ? 170 : now * 0.6 - 4, -1];
    for (let i = 0; i < traffic.length; i++) {
      const v = traffic[i]!;
      const d = Math.sqrt((v.x - x) ** 2 + (v.z - z) ** 2);
      if (d >= best || v.length > 9 !== bus) continue;
      let used = false;
      for (const other of group) if (other.found === i) used = true;
      if (!used) [best, found] = [d, i];
    }
    if (found >= 0) {
      lane.found = found;
      [lane.x, lane.z, lane.speed] = [traffic[found]!.x, traffic[found]!.z, traffic[found]!.speed];
    }
    lane.taken = lane.found >= 0;
  }
}

/** Name and level of a step, by what is underfoot and the weather. */
export function footfall(surface: string, { temperature, wetness }: Weather, { autumn, straw }: Pick<Air, "autumn" | "straw">): [name: string, level: number] {
  if (surface === "snow") {
    if (temperature > 0.5) return ["slush", 53];
    // Colder snow is louder.
    return [`snow@${clamp(Math.round(temperature / 4) * 4, -28, 0)}`, 55 + 0.35 * clamp(-5 - temperature, 0, 13)];
  }
  const wet = wetness > 0.45;
  if (surface === "grass") return Math.max(autumn, straw) > 0.6 && !wet ? ["drygrass", 50] : ["grass", 47];
  if (surface === "water") return ["wet", 57];
  if (surface === "asphalt" || surface === "concrete") return wet ? ["wet", 57] : [surface, surface === "asphalt" ? 52 : 54];
  if (surface === "gravel") return ["gravel", 56];
  if (surface === "ice") return ["ice", 52];
  return surface === "deck" ? ["deck", 55] : ["tile", 53];
}

/** Hour and day of the week in Calgary. Alberta keeps UTC-6 all year. */
export function calgary(time: number): { hour: number; day: number; month: number; date: number } {
  const local = time - 6 * 3_600_000;
  const at = new Date(local);
  return { hour: (local % 86_400_000) / 3_600_000, day: at.getUTCDay(), month: at.getUTCMonth() + 1, date: at.getUTCDate() };
}

const HOURS = [0.02, 0.01, 0.01, 0.01, 0.01, 0.02, 0.06, 0.25, 0.6, 0.8, 0.9, 1, 1, 0.95, 0.9, 0.85, 0.75, 0.6, 0.4, 0.3, 0.22, 0.15, 0.08, 0.04];
/** 0 to 1: how full of people the campus is. */
export function lifeAt(time: number): number {
  const { hour, day, month, date } = calgary(time);
  const now = Math.floor(hour);
  const share = HOURS[now]! + (HOURS[(now + 1) % 24]! - HOURS[now]!) * (hour - now);
  const term = month >= 5 && month <= 8 ? 0.4 : (month === 12 && date > 22) || (month === 1 && date < 4) ? 0.1 : 1;
  return share * term * (day === 0 || day === 6 ? 0.3 : 1);
}
