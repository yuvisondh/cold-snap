import type { Weather } from "../contracts";
import type { Figure } from "./figures";
import type { Sex } from "./library";
import type { Clip, ClipName, Pose } from "./motion";
import { makePose, sitDown, type Seat } from "./people";
import { breaks, busy, calgary, late, type Moment } from "./schedule";
import { CROSSING, pointOn, STAIRS, STEP, type KindAt, type Track, type Ways } from "./ways";

/** What people do: walk between doors, keep right, step around each other, stop to talk. Plain numbers, no three.js. */

/** What the crowd needs to know about the bodies it moves. */
export interface Cast {
  figures: Figure[];
  clip(sex: Sex, name: ClipName): Clip;
  /** Phase at which a walking clip puts the left foot down. */
  landingOf(clip: Clip): number;
  /** Called when a person appears or changes clothes: picks colours and forgets their last position. */
  dress(person: Person): void;
}

export interface Ground {
  kindAt: KindAt;
  heightAt: (x: number, z: number) => number;
  /** Metres of snow lying there. */
  snowAt: (x: number, z: number) => number;
  /** Upright round things: x, z, radius. */
  posts: [number, number, number][];
  seats: Seat[];
  /** Whether a bench, a rack or the like stands less than `more` metres away. */
  near?: (x: number, z: number, more: number) => boolean;
}

export interface Scene {
  /** Unix milliseconds. */
  time: number;
  weather: Weather;
  /** Middle of the area that should have people, and how far it reaches. */
  x: number;
  z: number;
  reach: number;
  /** The most people there may be. */
  most: number;
  /** True where a person may appear or vanish without being noticed. */
  hidden: (x: number, z: number) => boolean;
  player: { x: number; z: number; speed: number; heading: number } | null;
  /** Moving cars and buses. */
  traffic: { x: number; z: number; heading: number; speed: number }[];
}

export interface Group {
  members: Person[];
  /** Who is talking, and until when. */
  speaker: number;
  until: number;
}

/** What happens at the end of a walk, or when standing ends. */
export type Next = "vanish" | "stand" | "join" | "wait";

export interface Person {
  row: number;
  figure: Figure;
  pose: Pose;
  /** Not yet for whoever comes out of a door behind their friends. */
  shown: boolean;
  /** 0 to 1 number that never changes. */
  seed: number;
  /** Null while standing. */
  track: Track | null;
  s: number;
  lane: number;
  then: Next;
  /** Favourite distance right of the middle, and favourite speed. */
  home: number;
  pace: number;
  v: number;
  vx: number;
  vz: number;
  group: Group | null;
  rank: number;
  still: Clip;
  gait: Clip;
  /** When a standing person moves on. */
  until: number;
  /** Which way a standing person wants to face. */
  face: number | null;
  /** True on a platform, where the ground height is not the floor. */
  deck: boolean;
  /** Waiting for a bus or train: the stop or platform side. */
  stop: string | null;
  seated: boolean;
  /** Sweeping the snow off a bench. */
  sweeping: boolean;
  /** The one they sit on or sweep. */
  seat: Seat | null;
  reading: boolean;
  /** What is left of a slip, 1 to 0, and the side it goes to. */
  slip: number;
  slipSide: number;
  stuck: number;
  /** Where the head turns to, and when it changes its mind. */
  gaze: number;
  gazeUntil: number;
  /** The ground and the snow at the last look, where that was, and until when it holds. */
  under: { x: number; z: number; until: number; floor: number; snow: number };
}

type XZ = { x: number; z: number };
const CELL = 4;
const cellOf = (x: number, z: number) => (Math.floor(x / CELL) + 4096) * 8192 + Math.floor(z / CELL) + 4096;
/** Squares of the ground share a box with others 256 m away, who are too far to matter. */
const BOXES = 64;
const boxOf = (col: number, row: number) => (col & (BOXES - 1)) * BOXES + (row & (BOXES - 1));
/** Short enough for the engine to always build it into its caller. Otherwise every call makes a number object. */
const clamp = (v: number, low: number, high: number) => (v > high ? high : v < low ? low : v);
/** Degrees, from -180 to 180. */
const turn = (degrees: number) => ((((degrees + 180) % 360) + 360) % 360) - 180;
const RAD = Math.PI / 180;
/** Math.hypot makes a new number object every time, which adds up in the loops below. */
const length = (x: number, z: number) => Math.sqrt(x * x + z * z);
/** Metres between friends side by side, from the middle of the pair. */
const HALF_PAIR = 0.36;
/** Seconds that people walk unseen inside before they come to a door, which takes 0.8 s to open. */
const AHEAD = 0.9;
/** Metres from a door at which somebody who comes in lets others start: the two meet halfway, outside the open leaves. */
const MEET = 8;

/** True for somebody whose walk ends at this spot within so many metres. */
const comes = ({ track, s, then }: Person, { x, z }: XZ, metres: number) =>
  !!track && then === "vanish" && track.length - s < metres && Math.hypot(track.x.at(-1)! - x, track.z.at(-1)! - z) < 1.3;

/** How much a place draws people, by what it is for. */
const DRAW: Record<string, number> = { library: 3, food: 2.2, academic: 1, arts: 0.6, athletics: 0.9, residence: 0.7, services: 0.35, station: 1.3 };

const slippery = (w: Weather) => w.temperature < 1 && (w.snowDepth > 0.01 || w.wetness > 0.3);
const rides = (p: Person) => p.deck || !!p.stop;

export class Crowd {
  readonly people: Person[] = [];
  /** Everybody on a crossing or about to step onto one. Refilled every update. */
  readonly walkers: XZ[] = [];
  wanted = 0;
  clock = 0;
  // The same for everybody in a frame: its length in seconds, how the cold bends people and fills pockets, and icy ground.
  private dt = 0;
  private cold = 0;
  private chill = 0;
  private slick = false;
  private readonly free: number[];
  /** Who is in which square of the ground: the first person's place in the list, and for everybody who comes after them, or -1. */
  private readonly first = new Int16Array(BOXES * BOXES);
  private readonly after: Int16Array;
  private readonly posts = new Map<number, [number, number, number][]>();
  private postCount = -1;
  private lastTime = 0;
  private lastX = 0;
  private lastZ = 0;
  private readonly at = { x: 0, z: 0, dx: 0, dz: 0 };
  /**
   * What the person who is walking right now has to mind: which way is forward and right, how far left and right there is
   * room, how fast to go, and how to get past `it`, somebody or something nearby. Kept in one place so that nothing
   * new is made for each of the many pairs in every frame.
   */
  private readonly mind = { fx: 0, fz: 0, rx: 0, rz: 0, low: 0, high: 0, speed: 0, push: 0, urgent: 0, squeeze: false };
  private readonly it = { x: 0, z: 0, vx: 0, vz: 0, radius: 0, friend: false };

  constructor(
    private readonly ways: Ways,
    private readonly places: { id: string; use: string; x: number; z: number }[],
    private readonly ground: Ground,
    private cast: Cast,
    rows: number,
    readonly random: () => number,
  ) {
    this.free = Array.from({ length: rows }, (_, i) => rows - 1 - i);
    this.after = new Int16Array(rows);
  }

  /** New clothes for everybody, for another season. With `same` they are the same people in the same order, who only put up a hood or an umbrella. */
  recast(cast: Cast, same = false): void {
    const old = this.cast.figures;
    this.cast = cast;
    for (const p of this.people) {
      if (same) {
        p.figure = cast.figures[old.indexOf(p.figure)]!;
        p.reading &&= p.figure.phone;
        continue;
      }
      p.figure = this.choose(p.figure.sex, p.pose.x, p.pose.z, p.group);
      p.reading &&= p.figure.phone;
      cast.dress(p);
    }
  }

  update(dt: number, scene: Scene): void {
    this.clock += dt;
    const { weather } = scene;
    this.dt = dt;
    this.cold = clamp((-2 - weather.feelsLike) / 25, 0, 1);
    this.chill = clamp((8 - weather.feelsLike) / 16, 0, 1);
    this.slick = slippery(weather);
    const moment = calgary(scene.time);
    const share = busy(moment, weather.feelsLike, weather.precipitation === "rain" ? weather.intensity : 0);
    this.wanted = Math.round(scene.most * share * this.life(scene));
    // After a jump in time or place the campus is already full of people going about their day.
    const jumped = !this.lastTime || Math.abs(scene.time - this.lastTime) > 150_000 || Math.hypot(scene.x - this.lastX, scene.z - this.lastZ) > 60;
    [this.lastTime, this.lastX, this.lastZ] = [scene.time, scene.x, scene.z];
    const fresh = jumped || this.clock < 3;
    this.ways.budget = fresh ? 40 : 1;
    this.leave(scene, jumped);
    this.arrive(scene, moment, fresh);
    this.sort();
    this.walkers.length = 0;
    for (let i = 0; i < this.people.length; i++) {
      const p = this.people[i]!;
      if (p.track) this.walk(p, scene);
      else this.stand(p, scene, moment);
      this.move(p, scene);
      p.shown ||= p.s >= 0;
    }
  }

  // --- Who is here ---

  private leave(scene: Scene, jumped: boolean): void {
    let surplus = this.strollers - this.wanted;
    for (let i = this.people.length - 1; i >= 0; i--) {
      const p = this.people[i]!;
      const { x, z } = p.pose;
      const off = length(x - scene.x, z - scene.z);
      const home = p.track && p.then === "vanish" && p.s >= p.track.length - 0.05;
      const extra = !rides(p) && (jumped ? surplus > 0 : surplus > 4 && scene.hidden(x, z));
      // Chairs are put away when the season changes, before or after this module's turn.
      const seatless = (p.seated || p.sweeping) && !this.ground.seats.includes(p.seat!);
      const gone = seatless || off > scene.reach * 1.3 || ((off > scene.reach * 1.08 || p.stuck > 12) && scene.hidden(x, z)) || extra;
      if (!home && !gone) continue;
      if (!rides(p)) surplus--;
      this.remove(i);
    }
  }

  /** New things stand on the ground. Walks lead round them from now on; whoever is in one, or on a walk through one, makes room for others. */
  makeWay(): void {
    const { near } = this.ground;
    this.ways.forget();
    if (!near) return;
    const through = ({ x, z }: Track) => x.some((_, i) => near(x[i]!, z[i]!, 0.3));
    for (let i = this.people.length - 1; i >= 0; i--) {
      const p = this.people[i]!;
      if (rides(p) || p.seated || p.sweeping) continue;
      if (near(p.pose.x, p.pose.z, 0.2) || (p.track && through(p.track))) this.remove(i);
    }
    this.lastTime = 0;
  }

  /** People other than those who wait for or leave a train or bus. */
  private get strollers(): number {
    let n = 0;
    for (let i = 0; i < this.people.length; i++) if (!rides(this.people[i]!)) n++;
    return n;
  }

  private remove(i: number): void {
    const p = this.people[i]!;
    this.free.push(p.row);
    this.people.splice(i, 1);
    if (!p.group) return;
    p.group.members = p.group.members.filter((m) => m !== p);
    p.group.members.forEach((m, rank) => (m.rank = rank));
    if (p.group.members.length === 1) p.group.members[0]!.group = null;
  }

  private arrive(scene: Scene, moment: Moment, fresh: boolean): void {
    const missing = this.wanted - this.strollers;
    if (missing <= 0) return;
    const tries = fresh ? Math.min(missing * 5, 300) : 3;
    const warm = clamp((scene.weather.feelsLike + 12) / 26, 0, 1);
    const standing = this.wanted * (0.05 + 0.11 * warm);
    const mild = scene.weather.feelsLike > 7 && scene.weather.precipitation === "none" && scene.weather.snowDepth < 0.01 && scene.weather.wetness < 0.2;
    const snowed = scene.weather.snowDepth > 0.02;
    let still = this.people.reduce((n, p) => n + (p.track || rides(p) ? 0 : 1), 0);
    const full = this.people.length + missing;
    for (let i = 0; i < tries && this.people.length < full; i++) {
      if (still < standing && this.random() < 0.3) still += this.random() < 0.45 && (mild || snowed) ? (mild ? this.rest(scene, fresh) : this.sweep(scene, fresh)) : this.gather(scene, fresh);
      else this.set(scene, moment, fresh);
    }
  }

  /** 0.2 to 1: how much goes on around here. The edges of campus are quieter than its middle. */
  private life(scene: Scene): number {
    let sum = 0;
    for (const place of this.places) {
      const doors = this.ways.doors.get(place.id)?.length;
      if (doors) sum += (DRAW[place.use] ?? 0.5) * Math.min(0.4 + doors * 0.2, 1.6) * Math.exp(-length(place.x - scene.x, place.z - scene.z) / 170);
    }
    return clamp(sum / 7, 0.2, 1);
  }

  private pickPlace(scene: Scene, moment: Moment, arriving: boolean): string | null {
    const evening = moment.minute > 16.5 * 60, morning = moment.minute < 10 * 60;
    let total = 0;
    let chosen: string | null = null;
    for (const place of this.places) {
      const doors = this.ways.doors.get(place.id);
      if (!doors) continue;
      // Bigger buildings have more doors and more people.
      let weight = (DRAW[place.use] ?? 0.5) * Math.min(0.4 + doors.length * 0.2, 1.6);
      if (place.use === "station" || place.use === "residence") weight *= (evening && arriving) || (morning && !arriving) ? 2.5 : evening || morning ? 0.5 : 0.8;
      if (place.use === "academic" && (evening || breaks(moment.day).length === 0)) weight *= 0.35;
      weight *= Math.exp(-length(place.x - scene.x, place.z - scene.z) / 260);
      total += weight;
      if (this.random() * total < weight) chosen = place.id;
    }
    return chosen;
  }

  /** One person or a few friends start a walk: at a door, or where their walk comes into the area. */
  private set(scene: Scene, moment: Moment, fresh: boolean): void {
    const from = this.pickPlace(scene, moment, false);
    const to = this.pickPlace(scene, moment, true);
    if (!from || !to) return;
    const indoors = scene.weather.feelsLike < -14 && this.random() < 0.7;
    const tracks = this.ways.between(from, to, Math.floor(this.random() * 12), indoors, scene.x, scene.z, scene.reach);
    const track = tracks[Math.floor(this.random() * tracks.length)];
    if (!track) return;
    const inside = (s: number) => {
      pointOn(track, s, 0, this.at);
      return Math.hypot(this.at.x - scene.x, this.at.z - scene.z) < scene.reach;
    };
    let s = -1;
    if (fresh) {
      const guess = this.random() * (track.length - 6) + 3;
      if (inside(guess)) s = guess;
    } else if (inside(0)) s = 0;
    else for (let i = 4; i < track.length - 10 && s < 0; i += 4) if (inside(i)) {
      if (!scene.hidden(this.at.x, this.at.z)) return;
      s = i;
    }
    if (s < 0) return;
    const hurry = late(moment);
    const alone = hurry > 0.4 ? 0.8 : 0.6;
    const roll = this.random();
    const size = roll < alone ? 1 : roll < alone + (1 - alone) * 0.62 ? 2 : roll < alone + (1 - alone) * 0.88 ? 3 : 4;
    if (this.free.length < size) return;
    const cold = clamp((4 - scene.weather.feelsLike) / 30, 0, 1);
    const pace = (size > 1 ? 1.22 : 1.36) * (1 + cold * 0.12) + (this.random() - 0.5) * 0.34 + hurry * 0.12;
    const running = size === 1 && this.random() < hurry * 0.16;
    const home = 0.35 + this.random() * 0.45;
    const group: Group | null = size > 1 ? { members: [], speaker: 0, until: 0 } : null;
    pointOn(track, s, 0, this.at);
    const start = { ...this.at };
    // Whoever comes out of a door sets off further inside, unseen, so that it stands open when they reach it.
    const lead = s === 0 ? (running ? 2.5 : pace) * AHEAD : 0;
    // A door lets one party through at a time: nobody sets off while others stand there or are about to come in.
    if (this.people.some((p) => Math.hypot(p.pose.x - start.x, p.pose.z - start.z) < 1.3 + lead || (s === 0 && comes(p, start, MEET + size)))) return;
    const step = this.random();
    for (let rank = 0; rank < size; rank++) {
      const p = this.add(start.x, start.z, group);
      p.home = home;
      p.pace = running ? 2.5 + this.random() * 0.3 : pace;
      this.send(p, track, s, "vanish");
      // Side by side where there is room, else one after the other: through a door, for example.
      p.s = s - lead - (this.tight(p) ? rank * 0.95 : Math.floor(rank / 2) + rank * 0.12);
      p.shown = p.s >= 0;
      p.lane = this.laneFor(p);
      p.v = p.pace;
      p.pose.phase = step + rank * (0.3 + this.random() * 0.2);
      pointOn(track, p.s, p.lane, this.at);
      this.put(p, this.at.x, this.at.z, Math.atan2(this.at.dx, -this.at.dz) / RAD);
      p.pose.clip = p.gait;
    }
  }

  /** People standing near a door: friends in a loose circle, or one with a phone. Returns how many. */
  private gather(scene: Scene, fresh: boolean): number {
    const near = [...this.ways.doors.values()].flat().filter((d) => Math.hypot(d.x - scene.x, d.z - scene.z) < scene.reach);
    const door = near[Math.floor(this.random() * near.length)];
    if (!door) return 0;
    const a = door.facing * RAD;
    const out = 2.5 + this.random() * 4, side = (this.random() < 0.5 ? -1 : 1) * (2 + this.random() * 4);
    const x = door.x + Math.sin(a) * out + Math.cos(a) * side, z = door.z - Math.cos(a) * out + Math.sin(a) * side;
    if (!fresh && !scene.hidden(x, z)) return 0;
    for (const [dx, dz] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const kind = this.ground.kindAt(x + dx, z + dz);
      if (kind === "building" || kind === "road" || kind === "grass" || kind === "water") return 0;
    }
    if (this.people.some((p) => Math.hypot(p.pose.x - x, p.pose.z - z) < 2.2)) return 0;
    if (this.postsNear(x, z).some(([px, pz, r]) => Math.hypot(px - x, pz - z) < r + 1.1)) return 0;
    if (this.ground.near?.(x, z, 1.1)) return 0;
    const size = this.random() < 0.4 ? 1 : 2 + Math.floor(this.random() * this.random() * 3);
    if (this.free.length < size) return 0;
    const group: Group | null = size > 1 ? { members: [], speaker: 0, until: 0 } : null;
    const start = this.random() * 360;
    const radius = size === 2 ? 0.5 : 0.62 + size * 0.05;
    const stay = this.clock + 40 + this.random() * 240;
    for (let rank = 0; rank < size; rank++) {
      const p = this.add(x, z, group);
      const angle = start + (rank * 360) / size + (this.random() - 0.5) * 24;
      if (size > 1) this.put(p, x + Math.sin(angle * RAD) * radius, z - Math.cos(angle * RAD) * radius, angle + 180 + (this.random() - 0.5) * 20);
      else this.put(p, x, z, door.facing + (this.random() - 0.5) * 120);
      p.until = stay;
      p.then = "join";
    }
    return size;
  }

  /** A free seat not too far away. */
  private seat(scene: Scene, reach: number, fresh: boolean): Seat | null {
    const { seats } = this.ground;
    for (let i = 0; i < 8 && seats.length; i++) {
      const seat = seats[Math.floor(this.random() * seats.length)]!;
      if (Math.hypot(seat.x - scene.x, seat.z - scene.z) > reach || (!fresh && !scene.hidden(seat.x, seat.z))) continue;
      if (!this.people.some((p) => Math.hypot(p.pose.x - seat.x, p.pose.z - seat.z) < 0.5)) return seat;
    }
    return null;
  }

  /** Somebody clears the snow off a bench. Returns 1 when there is one to clear. */
  private sweep(scene: Scene, fresh: boolean): number {
    const seat = this.people.some((p) => p.sweeping) ? null : this.seat(scene, scene.reach * 0.6, fresh);
    if (!seat || !this.free.length) return 0;
    const a = seat.heading * RAD;
    const [x, z] = [seat.x + Math.sin(a) * 0.66, seat.z - Math.cos(a) * 0.66];
    if (seat.table || this.ground.kindAt(x, z) === "building" || this.people.some((p) => Math.hypot(p.pose.x - x, p.pose.z - z) < 1.2)) return 0;
    const p = this.add(x, z, null, (figure) => figure.phone || figure.umbrella); // both hands free
    this.put(p, x, z, seat.heading + 180);
    Object.assign(p, { sweeping: true, seat, reading: false, until: this.clock + 25 + this.random() * 40, then: "join" });
    return 1;
  }

  /** Someone sits down, sometimes with friends beside or across from them. Returns how many. */
  private rest(scene: Scene, fresh: boolean): number {
    const first = this.seat(scene, scene.reach, fresh);
    if (!first || !this.free.length) return 0;
    const taken = (s: XZ) => this.people.some((p) => Math.hypot(p.pose.x - s.x, p.pose.z - s.z) < 0.4);
    const size = this.random() < (first.table ? 0.35 : 0.6) ? 1 : first.table ? 2 + Math.floor(this.random() * 2) : 2;
    // Beside each other, or across a table, but not back to back on a wide platform.
    const goes = (s: Seat) => Math.abs(Math.hypot(s.x - first.x, s.z - first.z) - 1.05) < 0.6 && (s.table || Math.abs(turn(s.heading - first.heading)) < 60);
    const seats = [first, ...this.ground.seats.filter((s) => s !== first && goes(s) && !taken(s))].slice(0, Math.min(size, this.free.length));
    const group: Group | null = seats.length > 1 ? { members: [], speaker: 0, until: 0 } : null;
    const until = this.clock + 60 + this.random() * 400;
    for (const seat of seats) {
      const p = this.add(seat.x, seat.z, group);
      sitDown(p.pose, seat, this.ground.heightAt);
      p.pose.clip = this.cast.clip(p.figure.sex, "sit");
      Object.assign(p, { seated: true, seat, until, then: "join" });
    }
    return seats.length;
  }

  /** Puts a new person on the stage, standing. The caller says where they go, and which figures do not fit there. */
  add(x: number, z: number, group: Group | null, unfit?: (figure: Figure) => boolean): Person {
    const row = this.free.pop();
    if (row === undefined) throw new Error("No room for more people");
    const figure = this.choose(null, x, z, group, unfit);
    const still = this.cast.clip(figure.sex, this.random() < 0.5 ? "idle" : "breathe");
    const person: Person = {
      row, figure, pose: makePose(still, this.random), shown: true, seed: this.random(), track: null, s: 0, lane: 0, then: "vanish", home: 0.5, pace: 1.3,
      v: 0, vx: 0, vz: 0, group, rank: group?.members.length ?? 0, still, gait: this.cast.clip(figure.sex, "walk"), until: Infinity, face: null, deck: false, stop: null, seated: false, sweeping: false, seat: null,
      reading: figure.phone && (!group || this.random() < 0.15), slip: 0, slipSide: 1, stuck: 0, gaze: 0, gazeUntil: 0, under: { x, z, until: 0, floor: 0.5, snow: 0.5 },
    };
    group?.members.push(person);
    this.people.push(person);
    this.put(person, x, z, this.random() * 360);
    this.cast.dress(person);
    return person;
  }

  get spare(): number {
    return this.free.length;
  }

  put(p: Person, x: number, z: number, heading: number, y = this.ground.heightAt(x, z)): void {
    Object.assign(p.pose, { x, y, z, heading });
    p.under.until = 0;
  }

  /** Starts a walk. */
  send(p: Person, track: Track, s: number, then: Next): void {
    p.seated = p.sweeping = false;
    p.track = track;
    p.s = s;
    p.then = then;
    const { sex } = p.figure;
    // Friends side by side walk differently.
    const own = (p.seed + p.rank * 0.5) % 1 < 0.5;
    p.gait = this.cast.clip(sex, p.pace > 2 ? "jog" : p.pace > 1.5 ? "brisk" : p.pace < 1.15 ? "walk" : own ? "walk2" : sex === "f" ? "walk" : "brisk");
  }

  /** Someone unlike the people around: the same face or the same outfit should be far away. */
  private choose(sex: Sex | null, x: number, z: number, group: Group | null, unfit?: (figure: Figure) => boolean): Figure {
    const figures = sex ? this.cast.figures.filter((f) => f.sex === sex) : this.cast.figures;
    let best = figures[0]!;
    let most = -1;
    for (let i = 0; i < 24; i++) {
      const figure = figures[Math.floor(this.random() * figures.length)]!;
      let nearest = 200;
      for (const p of this.people) {
        if (p.figure.person !== figure.person) continue;
        const far = Math.hypot(p.pose.x - x, p.pose.z - z);
        nearest = Math.min(nearest, p.figure === figure ? far : far * 1.6);
      }
      // Friends walk closer than two umbrellas are wide.
      if (group?.members.some((m) => m.figure.person === figure.person || (m.figure.umbrella && figure.umbrella)) || unfit?.(figure)) nearest = 0;
      if (nearest > most) [most, best] = [nearest, figure];
    }
    return best;
  }

  // --- Around whom ---

  private sort(): void {
    this.first.fill(-1);
    for (let i = 0; i < this.people.length; i++) {
      const { x, z } = this.people[i]!.pose;
      const box = boxOf(Math.floor(x / CELL), Math.floor(z / CELL));
      this.after[i] = this.first[box]!;
      this.first[box] = i;
    }
    const { posts } = this.ground;
    if (posts.length === this.postCount) return;
    this.postCount = posts.length;
    this.posts.clear();
    for (const post of posts) {
      const cell = cellOf(post[0], post[1]);
      if (this.posts.has(cell)) this.posts.get(cell)!.push(post);
      else this.posts.set(cell, [post]);
    }
  }

  private postsNear(x: number, z: number): [number, number, number][] {
    const out: [number, number, number][] = [];
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) out.push(...(this.posts.get(cellOf(x + i * CELL, z + j * CELL)) ?? []));
    return out;
  }

  // --- Walking ---

  /** Where on a walk to look up how much room there is to the left and right. */
  private spot(p: Person): number {
    return clamp(Math.round((p.s + 0.8) / STEP), 0, p.track!.x.length - 1);
  }

  private flagAt(track: Track, s: number): number {
    return track.flags[clamp(Math.round(s / STEP), 0, track.flags.length - 1)]!;
  }

  /** True where friends have to walk one after the other, here or in a few steps. */
  private tight(p: Person): boolean {
    const track = p.track!;
    for (let ahead = 0; ahead < 5.5; ahead += 1) {
      const i = clamp(Math.round((p.s + ahead) / STEP), 0, track.x.length - 1);
      if (track.high[i]! - track.low[i]! < 2 * HALF_PAIR) return true;
    }
    return false;
  }

  /** The lane a person would like: right of the middle, friends side by side where there is room. */
  private laneFor(p: Person): number {
    const i = this.spot(p);
    const low = p.track!.low[i]!, high = p.track!.high[i]!;
    const size = p.group?.members.length ?? 1;
    if (size === 1 || high - low < 2 * HALF_PAIR) return clamp(p.home, low, high);
    // The last of three walks alone behind the others.
    const paired = p.rank % 2 === 1 || p.rank + 1 < size ? HALF_PAIR : 0;
    const middle = clamp(p.home, low + paired, high - paired);
    return middle + (p.rank % 2 ? paired : -paired);
  }

  private walk(p: Person, scene: Scene): void {
    const track = p.track!;
    const { dt } = this;
    const { pose } = p;
    let speed = p.pace * (this.flagAt(track, p.s + 0.5) & STAIRS ? 0.55 : 1);
    const slick = !p.deck && this.slick;
    if (slick) speed *= p.pace > 2 ? 0.85 : 0.9;

    // Friends keep level with the one who leads, who waits when they fall behind.
    const friends = p.group?.members;
    const leader = friends?.[0];
    if (friends && leader && leader.track === track) {
      if (leader === p) {
        let lag = 0;
        for (let k = 0; k < friends.length; k++) {
          const m = friends[k]!;
          if (m.track === track) lag = Math.max(lag, p.s - m.s - Math.floor(m.rank / 2));
        }
        if (lag > 1.2) speed *= 0.7;
      } else {
        // After a narrow place one steps out to the side first and draws level then.
        const beside = p.rank % 2 ? Math.abs(p.lane - friends[p.rank - 1]!.lane) : 1;
        const behind = this.tight(p) ? p.rank * 0.95 : Math.floor(p.rank / 2) * 1.05 + (p.rank % 2) * Math.max(0.08, (0.55 - beside) * 1.6);
        // Nobody stops in a narrow place to wait for a friend behind them: they walk on and wait where there is room.
        speed = clamp(leader.v + (leader.s - behind - p.s) * 0.9, p.s > leader.s && this.tight(p) ? p.pace * 0.6 : 0, p.pace + 0.55);
      }
    }

    const { mind, it } = this;
    const heading = pose.heading * RAD;
    mind.fx = Math.sin(heading);
    mind.fz = -Math.cos(heading);
    mind.rx = -mind.fz;
    mind.rz = mind.fx;
    mind.push = mind.urgent = 0;
    mind.speed = speed;
    const i = this.spot(p);
    mind.low = track.low[i]!;
    mind.high = track.high[i]!;
    // After a moment in a crush people turn their shoulders and slip through.
    mind.squeeze = p.stuck > 1.5;
    const col = Math.floor(pose.x / CELL), row = Math.floor(pose.z / CELL);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      for (let k = this.first[boxOf(col + i, row + j)]!; k >= 0; k = this.after[k]!) {
        const q = this.people[k]!;
        if (q === p) continue;
        it.x = q.pose.x, it.z = q.pose.z, it.vx = q.vx, it.vz = q.vz, it.radius = 0.3, it.friend = !!q.group && q.group === p.group;
        this.meet(p);
      }
      const posts = this.posts.get(cellOf(pose.x + i * CELL, pose.z + j * CELL));
      if (posts) for (let k = 0; k < posts.length; k++) {
        const post = posts[k]!;
        it.x = post[0], it.z = post[1], it.vx = it.vz = 0, it.radius = post[2] + 0.05, it.friend = false;
        this.meet(p);
      }
    }
    if (scene.player) {
      const a = scene.player.heading * RAD;
      it.x = scene.player.x, it.z = scene.player.z, it.vx = Math.sin(a) * scene.player.speed, it.vz = -Math.cos(a) * scene.player.speed, it.radius = 0.42, it.friend = false;
      this.meet(p);
    }
    speed = mind.speed;
    if (mind.low > mind.high) mind.low = mind.high = p.lane;
    const lane = clamp(mind.urgent > 0 ? p.lane + mind.push : this.laneFor(p), mind.low, mind.high);
    p.lane += clamp(lane - p.lane, -dt * (0.35 + mind.urgent), dt * (0.35 + mind.urgent));

    // Look before stepping off the curb.
    if (!(this.flagAt(track, p.s) & CROSSING) && this.flagAt(track, p.s + 1.6) & CROSSING && p.stuck < 6) {
      pointOn(track, p.s + 4, 0, this.at);
      for (const car of scene.traffic) {
        const dx = this.at.x - car.x, dz = this.at.z - car.z;
        const a = car.heading * RAD;
        const ahead = dx * Math.sin(a) - dz * Math.cos(a);
        if (car.speed > 1.5 && ahead > 0 && ahead < car.speed * 2.6 + 3 && Math.abs(dx * Math.cos(a) + dz * Math.sin(a)) < 5) speed = 0;
      }
    }

    // Slipping: arms out, a wobble, and on they go.
    if (slick && p.slip <= 0 && this.random() < dt * (p.pace > 2 ? 0.02 : 0.004)) p.slip = 1, p.slipSide = this.random() < 0.5 ? -1 : 1;
    if (p.slip > 0) p.slip = Math.max(p.slip - dt / 1.1, 0), speed *= 0.65;

    if (p.then !== "vanish") speed = Math.min(speed, Math.max((track.length - p.s) * 1.6, 0.35));
    p.v += clamp(speed - p.v, -2.6 * dt, 1.3 * dt);
    if (p.v < 0.12 && speed < 0.12) p.v = 0;
    p.stuck = p.v < 0.2 ? p.stuck + dt : Math.max(p.stuck - dt * 0.5, 0);

    // Walk towards a point a little ahead, so corners are rounded and feet always follow the body.
    const ahead = p.s + 0.75 + p.v * 0.45;
    // Nobody turns before they are through the door they come from.
    pointOn(track, p.s < 0.9 ? Math.min(ahead, Math.max(p.s + 0.3, 1.1)) : ahead, p.lane, this.at);
    const off = turn(Math.atan2(this.at.x - pose.x, -(this.at.z - pose.z)) / RAD - pose.heading);
    const most = (60 + 110 * Math.min(p.v, 1.5)) * dt;
    pose.heading += clamp(off * Math.min(dt * 5, 1), -most, most);
    if (Math.abs(off) > 60) p.v = Math.min(p.v, 0.7);
    const h = pose.heading * RAD;
    p.vx = Math.sin(h) * p.v;
    p.vz = -Math.cos(h) * p.v;
    pose.x += p.vx * dt;
    pose.z += p.vz * dt;
    pointOn(track, p.s, 0, this.at);
    p.s += clamp((pose.x - this.at.x) * this.at.dx + (pose.z - this.at.z) * this.at.dz, 0, p.v * dt * 2.5 + 0.02);

    if ((this.flagAt(track, p.s) | this.flagAt(track, p.s + 2.5)) & CROSSING) this.walkers.push(pose);
    if (p.s < track.length - 0.15 || p.then === "vanish") return;
    p.track = null;
    p.until = p.then === "join" ? 0 : p.until;
  }

  /** How somebody who walks deals with `it`: a person, a post or the visitor. */
  private meet(p: Person): void {
    const { mind, it } = this;
    const { radius, friend } = it;
    const dx = it.x - p.pose.x, dz = it.z - p.pose.z;
    const ahead = dx * mind.fx + dz * mind.fz;
    if (ahead < -0.5 || ahead > 6) return;
    const side = dx * mind.rx + dz * mind.rz;
    const along = it.vx * mind.fx + it.vz * mind.fz;
    // Shoulder to shoulder: no closer, and whoever is a little behind lets the other go first.
    if (!mind.squeeze && Math.abs(ahead) < 0.5 && Math.abs(side) < radius + 0.3) {
      if (side > 0) mind.high = Math.min(mind.high, p.lane - Math.max(radius + 0.25 - side, 0));
      else mind.low = Math.max(mind.low, p.lane + Math.max(radius + 0.25 + side, 0));
      if (ahead > (friend ? 0.2 : 0.02) && along > 0) mind.speed = Math.min(mind.speed, along * 0.75);
    }
    if (friend || ahead < 0.05) return;
    const closing = Math.max(p.v, 0.4) - along;
    if (closing < 0.06) return;
    const when = Math.max(ahead - radius - 0.25, 0) / closing;
    if (when > 3.4) return;
    const drift = it.vx * mind.rx + it.vz * mind.rz;
    const then = side + drift * Math.min(when, 2);
    const need = radius + 0.34;
    if (Math.abs(then) < need) {
      // Meeting people pass on the right, as they do here; a slower one is passed on the left.
      const goRight = along < -0.3 ? then < 0.22 : then < -0.05;
      const weight = 1 - when / 3.4;
      if (weight > mind.urgent) mind.urgent = weight, mind.push = goRight ? then + need : then - need;
    }
    // Somebody crossing from the right goes first.
    if (!mind.squeeze && side > radius && drift < -0.3 && when < 1.6 && Math.abs(then) < need) mind.speed = Math.min(mind.speed, p.pace * 0.4);
    if (when < 0.75 && Math.abs(side) < radius + 0.12) mind.speed = Math.min(mind.speed, mind.squeeze ? 0.55 : Math.max(along, 0) * 0.95);
  }

  private stand(p: Person, scene: Scene, moment: Moment): void {
    const { dt } = this;
    p.v = Math.max(p.v - 2.6 * dt, 0);
    p.vx = p.vz = 0;
    if (p.face !== null) {
      const off = turn(p.face - p.pose.heading);
      p.pose.heading += clamp(off, -70 * dt, 70 * dt);
      if (Math.abs(off) < 1) p.face = null;
    }
    if (this.clock < p.until || p.then !== "join") return;
    // Time to go: join a walk that passes close by.
    p.until = this.clock + 4;
    const from = this.pickPlace(scene, moment, false), to = this.pickPlace(scene, moment, true);
    if (!from || !to) return;
    for (const track of this.ways.between(from, to, Math.floor(this.random() * 12), false, p.pose.x, p.pose.z, 6)) {
      let [best, at] = [6, -1];
      for (let i = 2; i < track.x.length - 12; i++) {
        const d = Math.hypot(track.x[i]! - p.pose.x, track.z[i]! - p.pose.z);
        if (d < best) [best, at] = [d, i];
      }
      if (at < 0) continue;
      for (const m of p.group?.members ?? [p]) {
        m.home = 0.5;
        m.pace = 1.2 + p.seed * 0.2;
        this.send(m, track, at, "vanish");
        pointOn(track, at, 0, this.at);
        m.lane = clamp(-(m.pose.x - this.at.x) * this.at.dz + (m.pose.z - this.at.z) * this.at.dx, track.low[at]!, track.high[at]!);
      }
      return;
    }
  }

  // --- Bodies ---

  private play(p: Person, clip: Clip): void {
    const { pose } = p;
    if (pose.clip === clip) return;
    pose.before = pose.clip;
    pose.beforePhase = pose.phase;
    pose.fade = 1;
    // Another walk goes on with the same foot; a stand begins anywhere.
    const landing = this.cast.landingOf(clip);
    pose.phase = !clip.stride ? p.seed : pose.clip.stride ? pose.phase - this.cast.landingOf(pose.clip) + landing : landing + 0.2;
    pose.clip = clip;
  }

  private move(p: Person, scene: Scene): void {
    const { dt } = this;
    const { pose, group } = p;
    const { sex } = p.figure;
    const speaking = group ? this.speakerOf(group) === p : false;
    if (p.track ? p.v > 0.3 : p.v > 0.6) this.play(p, p.gait);
    else if (p.track) this.play(p, p.still);
    else if (p.seated) this.play(p, this.cast.clip(sex, "sit"));
    // A few sweeps, a pause to look at it, and on.
    else if (p.sweeping) this.play(p, (this.clock * 0.09 + p.seed) % 1 < 0.7 ? this.cast.clip(sex, "brush") : p.still);
    else if (p.reading) this.play(p, this.cast.clip(sex, "phone"));
    else if (group) this.play(p, speaking ? this.cast.clip(sex, "talk") : p.seed < 0.5 ? this.cast.clip(sex, "listen") : p.still);
    else this.play(p, p.still);

    const { clip } = pose;
    const slick = !p.deck && this.slick;
    if (clip.stride) {
      // Two steps at this speed, a little different for everybody. On snow they are short and flat.
      const wanted = (0.5 + 0.68 * p.v) * (0.95 + ((p.seed * 13.7) % 1) * 0.1) * (slick ? 0.8 : 1);
      const short = clamp(1 - wanted / clip.stride, 0, 0.55);
      pose.short += clamp(short - pose.short, -dt * 0.35, dt * 0.35);
    }
    // Rounds of a walking clip this frame, times its stride.
    const steps = (p.v * dt) / (pose.height * (1 - pose.short));
    pose.phase += clip.stride ? steps / clip.stride : (dt / clip.seconds) * (0.9 + p.seed * 0.2);
    if (pose.before) {
      pose.beforePhase += pose.before.stride ? steps / pose.before.stride : dt / pose.before.seconds;
      pose.fade -= dt / (pose.before.name === "sit" ? 1 : 0.4); // getting up takes a moment
      if (pose.fade <= 0) pose.before = null, pose.fade = 0;
    }
    this.arms(p, speaking);
    // Heads turn to friends and now and then to something else, never for long.
    if (this.clock > p.gazeUntil) this.glance(p, speaking, scene);
    this.lean(p);
    this.settle(p);
  }

  /** Reading a phone, talking with the hands, or kept warm in pockets. */
  private arms(p: Person, speaking: boolean): void {
    const { dt, cold, chill } = this;
    const { pose } = p;
    const { sex } = p.figure;
    const { clip } = pose;
    const habit = (p.seed * 7.31) % 1;
    const rest = p.slip > 0 || p.sweeping ? null : habit < 0.12 + chill * 0.43 ? "pockets" : p.figure.bag && habit > 0.8 ? "strap" : null;
    const upper = p.figure.umbrella && !p.sweeping && p.slip <= 0 ? "umbrella" : p.seated ? (p.reading ? "phone" : p.seat!.table && !speaking ? "desk" : null) : !clip.stride ? (p.reading || clip.name === "talk" ? null : rest)
      : p.pace > 2 ? null : p.reading ? "phone" : speaking && cold < 0.5 ? "talk" : rest;
    if (upper && pose.upper?.name !== upper && pose.upperShare > 0.05) pose.upperShare -= dt * 3; // let go of one thing first
    else if (upper) {
      pose.upper = this.cast.clip(sex, upper);
      pose.upperPhase += dt / pose.upper.seconds;
    }
    if (!upper || pose.upper?.name === upper) pose.upperShare += clamp((upper ? (upper === "talk" ? 0.55 : 0.96) : 0) - pose.upperShare, -dt * 2.2, dt * 2.2);
    if (pose.upperShare < 0.002 && !upper) pose.upper = null;
  }

  private lean(p: Person): void {
    const { dt, cold } = this;
    const { pose } = p;
    pose.look += ((p.reading ? 0 : p.gaze) - pose.look) * Math.min(dt * 4, 1);
    pose.nod += ((p.reading ? 0.12 : 0.02 + cold * 0.1) - pose.nod) * Math.min(dt * 3, 1);
    const wobble = p.slip > 0 ? Math.sin((1 - p.slip) * Math.PI) : 0;
    pose.leanForward = p.v * 0.012 + cold * 0.035 + (p.pace > 2 && p.v > 1.5 ? 0.05 : 0) - wobble * 0.2;
    pose.leanSide = wobble * 0.13 * p.slipSide * Math.cos((1 - p.slip) * 9);
    pose.drop = wobble * 0.05;
  }

  /** Puts the feet on the ground, or into the snow on it. */
  private settle(p: Person): void {
    const { pose } = p;
    let floor = pose.y;
    pose.snow = 0;
    if (p.track?.y) floor = p.track.y[clamp(Math.round(p.s / STEP), 0, p.track.y.length - 1)]!;
    else if (!p.deck && !p.seated) {
      // Boots press shallow snow halfway down and sink into deep snow.
      const { under } = p;
      this.feel(p);
      pose.snow = Math.min(under.snow * 0.55, 0.15);
      floor = under.floor + under.snow - pose.snow;
    }
    pose.y += Math.abs(floor - pose.y) > 1.5 ? floor - pose.y : (floor - pose.y) * Math.min(this.dt * 9, 1);
  }

  /** Looks at the ground again after a short way. The streets take long to answer, so not in every frame. */
  private feel(p: Person): void {
    const { under, pose } = p;
    const step = p.track && this.flagAt(p.track, p.s) & STAIRS ? 0.08 : 0.3;
    if (this.clock < under.until && length(pose.x - under.x, pose.z - under.z) < step) return;
    under.x = pose.x;
    under.z = pose.z;
    under.until = this.clock + 2;
    // Half a step ahead, so that the height is right on average until the next look.
    const ahead = p.v > 0.1 ? step / 2 / p.v : 0;
    under.floor = this.ground.heightAt(pose.x + p.vx * ahead, pose.z + p.vz * ahead);
    under.snow = this.ground.snowAt(pose.x + p.vx * ahead, pose.z + p.vz * ahead);
  }

  private glance(p: Person, speaking: boolean, scene: Scene): void {
    const { pose, group } = p;
    const towards = (at: XZ) => -turn(Math.atan2(at.x - pose.x, -(at.z - pose.z)) / RAD - pose.heading) * RAD;
    p.gazeUntil = this.clock + 0.8 + this.random() * (group ? 3 : 5);
    p.gaze = (this.random() - 0.5) * (this.random() < 0.35 ? 1.3 : 0.25);
    const other = speaking ? group!.members[Math.floor(this.random() * group!.members.length)] : group?.members[group.speaker];
    if (other && other !== p && this.random() < 0.75) p.gaze = clamp(towards(other.pose), -0.95, 0.95) * (p.track ? 0.75 : 0.9);
    else if (scene.player && !group && this.random() < 0.25) {
      // A short look at the visitor in passing.
      const to = towards(scene.player);
      if (Math.hypot(scene.player.x - pose.x, scene.player.z - pose.z) < 5 && Math.abs(to) < 1) p.gaze = to * 0.7, p.gazeUntil = this.clock + 0.9;
    }
  }

  private speakerOf(group: Group): Person | undefined {
    if (this.clock > group.until) {
      group.until = this.clock + 2.5 + this.random() * 6;
      group.speaker = Math.floor(this.random() * group.members.length);
    }
    return group.members[group.speaker];
  }
}
