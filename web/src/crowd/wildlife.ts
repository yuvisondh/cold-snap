import type { GroundKind } from "../world/ground";

/** What the animals do. Plain numbers, no three.js. */

export type Kind = "hare" | "magpie" | "goose" | "squirrel";

export interface Bone {
  name: string;
  parent: number;
  pivot: [number, number, number];
}

export interface Beast {
  kind: Kind;
  shown: boolean;
  /** 0 to 1, never changes. */
  seed: number;
  size: number;
  x: number;
  y: number;
  z: number;
  /** Compass degrees. */
  heading: number;
  /** Nose up, and rolled to the side, radians. */
  climb: number;
  roll: number;
  mood: "rest" | "alert" | "go" | "fly" | "up";
  /** Seconds left in this mood. */
  left: number;
  v: number;
  /** Steps, hops or wing beats made. */
  phase: number;
  /** Where it is heading, and where a flight began. */
  tx: number;
  tz: number;
  from: { x: number; y: number; z: number };
  along: number;
  /** Index of the flock or of the trunk it belongs to. */
  home: [number, number, number] | null;
  /** Radians per bone: three each. The last value of a bone's four is its size, 0 to hide it. */
  joints: Float32Array;
  /** Height of the ground at the last look, where that was, and until when it holds. */
  under: { x: number; y: number; z: number; until: number };
}

export interface Land {
  kindAt: (x: number, z: number) => GroundKind;
  heightAt: (x: number, z: number) => number;
  posts: [number, number, number][];
}

export interface Around {
  /** Middle of the area with animals. */
  x: number;
  z: number;
  hidden: (x: number, z: number) => boolean;
  /** Everybody an animal may be afraid of. The visitor is first. */
  people: { x: number; z: number }[];
  month: number;
  day: boolean;
  temperature: number;
  snowDepth: number;
  rain: boolean;
}

const RAD = Math.PI / 180;
const REACH = 85;
/** How quickly a moving animal follows the height of the ground, per second. */
const FOLLOW = 12;
const COUNTS = { laptop: { hare: 5, magpie: 7, goose: 8, squirrel: 4 }, phone: { hare: 2, magpie: 3, goose: 5, squirrel: 2 } };
/** Metres at which each notices people, and at which it leaves. */
const SHY: Record<Kind, [number, number]> = { hare: [9, 5], magpie: [6, 3.6], goose: [6, 3], squirrel: [8, 4.5] };
/** Short enough for the engine to always build it into its caller. Otherwise every call makes a number object. */
const clamp = (v: number, low: number, high: number) => (v > high ? high : v < low ? low : v);
const turn = (degrees: number) => ((((degrees + 180) % 360) + 360) % 360) - 180;
const compass = (dx: number, dz: number) => Math.atan2(dx, -dz) / RAD;

export class Wildlife {
  readonly beasts: Beast[] = [];
  private clock = 0;
  /** Where each bone's four numbers start. */
  private readonly starts: Record<Kind, Record<string, number>>;

  constructor(private readonly land: Land, private readonly bones: Record<Kind, Bone[]>, tier: "laptop" | "phone", private readonly random: () => number) {
    this.starts = Object.fromEntries(Object.entries(bones).map(([kind, list]) => [kind, Object.fromEntries(list.map((b, i) => [b.name, i * 4]))])) as Record<Kind, Record<string, number>>;
    for (const [kind, count] of Object.entries(COUNTS[tier]) as [Kind, number][]) {
      for (let i = 0; i < count; i++) {
        this.beasts.push({
          kind, shown: false, seed: random(), size: 0.9 + random() * 0.2, x: 1e5, y: 0, z: 1e5, heading: random() * 360, climb: 0, roll: 0, mood: "rest", left: random() * 4, v: 0,
          phase: random(), tx: 0, tz: 0, from: { x: 0, y: 0, z: 0 }, along: 0, home: null, joints: new Float32Array(bones[kind].length * 4), under: { x: 0.5, y: 0.5, z: 0.5, until: 0 },
        });
      }
    }
  }

  update(dt: number, around: Around): void {
    this.clock += dt;
    for (const b of this.beasts) {
      const here = this.season(b.kind, around);
      if (!b.shown || (b.x - around.x) ** 2 + (b.z - around.z) ** 2 > (REACH * 1.5) ** 2) {
        if (b.shown && !around.hidden(b.x, b.z)) continue;
        // Looking for a place takes a while, so not every frame.
        b.shown = here && (this.clock < 1 || this.random() < 0.03) && this.settle(b, around);
        if (!b.shown) continue;
      } else if (!here && around.hidden(b.x, b.z)) {
        b.shown = false;
        continue;
      }
      let near = Infinity, dx = 0, dz = 0;
      for (let i = 0; i < around.people.length; i++) {
        const x = b.x - around.people[i]!.x, z = b.z - around.people[i]!.z;
        // Campus animals are used to people who walk past; the visitor who comes straight at them counts more.
        const d = Math.sqrt(x * x + z * z) * (i ? 1.7 : 1);
        if (d < near) near = d, dx = x, dz = z;
      }
      b.left -= dt;
      this[b.kind](b, dt, near, compass(dx, dz));
    }
  }

  private season(kind: Kind, a: Around): boolean {
    if (kind === "goose") return a.month >= 4 && a.month <= 10 && a.temperature > 0 && a.snowDepth < 0.03;
    if (kind === "magpie") return a.day;
    if (kind === "squirrel") return a.day && a.temperature > -18 && !a.rain;
    return true;
  }

  // --- Places ---

  private lawn(x: number, z: number, room = 1.5): boolean {
    return [[0, 0], [room, 0], [-room, 0], [0, room], [0, -room]].every(([dx, dz]) => this.land.kindAt(x + dx!, z + dz!) === "grass");
  }

  private clear(x1: number, z1: number, x2: number, z2: number): boolean {
    const steps = Math.ceil(Math.hypot(x2 - x1, z2 - z1));
    for (let i = 1; i <= steps; i++) {
      const kind = this.land.kindAt(x1 + ((x2 - x1) * i) / steps, z1 + ((z2 - z1) * i) / steps);
      if (kind === "building" || kind === "road" || kind === "water") return false;
    }
    return true;
  }

  private settle(b: Beast, around: Around): boolean {
    const { random } = this;
    const friend = b.kind === "goose" || (b.kind === "magpie" && random() < 0.6) ? this.beasts.find((o) => o.kind === b.kind && o.shown && o !== b) : undefined;
    for (let i = 0; i < 6; i++) {
      let x = around.x + (random() + random() - 1) * REACH, z = around.z + (random() + random() - 1) * REACH;
      if (friend) x = friend.x + (random() - 0.5) * 9, z = friend.z + (random() - 0.5) * 9;
      if (b.kind === "squirrel") {
        const trunks = this.land.posts.filter(([px, pz, r]) => r >= 0.12 && r < 0.6 && Math.hypot(px - around.x, pz - around.z) < REACH);
        const tree = trunks[Math.floor(random() * trunks.length)];
        if (!tree) return false;
        b.home = tree;
        x = tree[0] + (random() - 0.5) * 6, z = tree[1] + (random() - 0.5) * 6;
      }
      if (!this.lawn(x, z, b.kind === "hare" ? 2 : 1) || (this.clock > 3 && !around.hidden(x, z))) continue;
      if (this.beasts.some((o) => o !== b && o.shown && Math.hypot(o.x - x, o.z - z) < 1)) continue;
      Object.assign(b, { x, z, y: this.land.heightAt(x, z), mood: "rest", v: 0, climb: 0, roll: 0, left: random() * 5, heading: friend ? friend.heading + (random() - 0.5) * 120 : random() * 360 });
      return true;
    }
    return false;
  }

  // --- Moving ---

  /** The ground for an animal. Looked up again once it has moved a little, or after a while in case snow fell. */
  private floor(b: Beast): number {
    const { under } = b;
    const dx = b.x - under.x, dz = b.z - under.z;
    const moves = b.v > 0.05;
    const step = moves ? 0.06 : 0.005; // where it stops, it looks once more
    if (this.clock > under.until || dx * dx + dz * dz > step * step) {
      under.x = b.x;
      under.z = b.z;
      under.until = this.clock + 2;
      // Its height follows with a delay, so it looks that far ahead, and half the way to its next look.
      const ahead = moves ? b.v / FOLLOW + step / 2 : 0;
      under.y = this.land.heightAt(b.x + Math.sin(b.heading * RAD) * ahead, b.z - Math.cos(b.heading * RAD) * ahead);
    }
    return under.y;
  }

  /** Goes forwards and turns towards the goal. True once there. */
  private advance(b: Beast, dt: number, speed: number, nimble: number): boolean {
    const dx = b.tx - b.x, dz = b.tz - b.z;
    const far = Math.sqrt(dx * dx + dz * dz);
    b.v += clamp(speed - b.v, -14 * dt, 9 * dt);
    b.heading += clamp(turn(compass(dx, dz) - b.heading), -nimble * dt, nimble * dt);
    const step = Math.min(b.v * dt, far);
    b.x += Math.sin(b.heading * RAD) * step;
    b.z -= Math.cos(b.heading * RAD) * step;
    b.y += (this.floor(b) - b.y) * Math.min(dt * FOLLOW, 1);
    return far < Math.max(0.12, b.v * dt * 1.5);
  }

  /** Picks a goal roughly in a direction. */
  private aim(b: Beast, heading: number, spread: number, least: number, most: number, lawnOnly: boolean): boolean {
    for (let i = 0; i < 9; i++) {
      const a = (heading + (this.random() - 0.5) * spread * (1 + i * 0.35)) * RAD;
      const far = least + this.random() * (most - least);
      const [x, z] = [b.x + Math.sin(a) * far, b.z - Math.cos(a) * far];
      if (!(lawnOnly ? this.lawn(x, z, 0.6) : this.land.kindAt(x, z) !== "building") || !this.clear(b.x, b.z, x, z)) continue;
      b.tx = x;
      b.tz = z;
      return true;
    }
    return false;
  }

  private joint(b: Beast, name: string, x: number, y = 0, z = 0, size = 1, ease = 1): void {
    const { joints } = b;
    const i = this.starts[b.kind][name]!;
    joints[i]! += (x * RAD - joints[i]!) * ease;
    joints[i + 1]! += (y * RAD - joints[i + 1]!) * ease;
    joints[i + 2]! += (z * RAD - joints[i + 2]!) * ease;
    joints[i + 3] = size;
  }

  private hare(b: Beast, dt: number, near: number, away: number): void {
    const { random } = this;
    const [notice, flee] = SHY.hare;
    if (near < flee && !(b.mood === "go" && b.v > 3) && this.aim(b, away, 70, 14, 30, true)) b.mood = "go", b.left = 6, b.along = 1;
    else if (near < notice && b.mood === "rest") b.mood = "alert", b.left = 3 + random() * 4;
    if (b.mood === "go") {
      const fast = b.along === 1;
      if (this.advance(b, dt, fast ? 8.5 : 1.1, fast ? 260 : 160) || b.left < 0) b.mood = fast ? "alert" : "rest", b.left = 2 + random() * 8, b.v = 0;
      b.phase += (b.v * dt) / (0.45 + b.v * 0.21);
      const swing = Math.sin(b.phase * 2 * Math.PI);
      const reach = clamp(0.45 + b.v / 9, 0, 1.25);
      this.joint(b, "hips", 9 * Math.cos(b.phase * 2 * Math.PI) * reach);
      this.joint(b, "chest", -14 * swing * reach);
      this.joint(b, "head", 6 * swing);
      this.joint(b, "ears", fast ? -52 : -28, 0, 0, 1, dt * 8);
      this.joint(b, "fore", -12 - 46 * Math.sin((b.phase + 0.12) * 2 * Math.PI) * reach);
      this.joint(b, "thigh", 8 + 48 * swing * reach);
      this.joint(b, "foot", -4 + 34 * Math.max(swing, 0) * reach);
      b.y += Math.max(Math.sin((b.phase - 0.08) * 2 * Math.PI), 0) * dt * 1.2 * reach;
      return;
    }
    const ease = Math.min(dt * 6, 1);
    b.y += (this.floor(b) - b.y) * ease;
    const alert = b.mood === "alert";
    const graze = !alert && Math.sin(this.clock * 0.21 + b.seed * 40) > 0.1;
    this.joint(b, "hips", alert ? -14 : 2, 0, 0, 1, ease);
    this.joint(b, "chest", alert ? -18 : graze ? 12 : 4, 0, 0, 1, ease);
    this.joint(b, "head", alert ? 24 : graze ? 40 + Math.sin(this.clock * 9) * 2 : 2, alert ? Math.sin(this.clock * 0.6 + b.seed * 9) * 18 : 0, 0, 1, ease);
    this.joint(b, "ears", alert ? 4 : -38 + Math.sin(this.clock * 0.9 + b.seed * 20) * 8, 0, 0, 1, ease);
    this.joint(b, "fore", alert ? 30 : graze ? -14 : -6, 0, 0, 1, ease);
    this.joint(b, "thigh", alert ? 14 : -2, 0, 0, 1, ease);
    this.joint(b, "foot", 0, 0, 0, 1, ease);
    if (b.left > 0) return;
    if (alert && near > notice) b.mood = "rest", b.left = 4 + random() * 10;
    else if (!alert && this.aim(b, b.heading, 160, 0.4, 1.8, true)) b.mood = "go", b.left = 4, b.along = 0;
    else b.left = 2;
  }

  private magpie(b: Beast, dt: number, near: number, away: number): void {
    const { random } = this;
    const ease = Math.min(dt * 10, 1);
    if (b.mood !== "fly" && (near < SHY.magpie[1] || (b.left < 0 && random() < 0.08)) && this.aim(b, near < 12 ? away : random() * 360, 120, 14, 45, true)) {
      Object.assign(b, { mood: "fly", along: 0, from: { x: b.x, y: b.y, z: b.z } });
      b.heading = compass(b.tx - b.x, b.tz - b.z);
    }
    if (b.mood === "fly") {
      const far = Math.hypot(b.tx - b.from.x, b.tz - b.from.z);
      b.v = clamp(b.v + dt * 10, 2, 8.5) * (b.along > 0.86 ? 0.93 : 1);
      b.along = Math.min(b.along + (b.v * dt) / far, 1);
      const t = b.along;
      const end = this.land.heightAt(b.tx, b.tz);
      const top = 2 + far * 0.14;
      b.x = b.from.x + (b.tx - b.from.x) * t;
      b.z = b.from.z + (b.tz - b.from.z) * t;
      b.y = b.from.y + (end - b.from.y) * t + top * Math.sin(Math.PI * t ** 0.8) ** 0.9;
      b.climb += ((t < 0.2 ? 0.5 : t > 0.88 ? 0.7 : 0.05) - b.climb) * Math.min(dt * 5, 1);
      // Bursts of beats with short glides between them, and hard beats to land.
      const beating = t < 0.35 || t > 0.85 || Math.sin(this.clock * 3 + b.seed * 9) > -0.3;
      if (beating) b.phase += dt * 6.5;
      const beat = beating ? Math.sin(b.phase * 2 * Math.PI) * 42 + 6 : 8;
      this.joint(b, "folded", 0, 0, 0, 0);
      this.joint(b, "left", beating ? -Math.cos(b.phase * 2 * Math.PI) * 14 : 0, 0, beat, 1, beating ? 1 : ease);
      this.joint(b, "right", beating ? -Math.cos(b.phase * 2 * Math.PI) * 14 : 0, 0, -beat, 1, beating ? 1 : ease);
      this.joint(b, "legL", t > 0.88 ? 0 : 75, 0, 0, 1, ease);
      this.joint(b, "legR", t > 0.88 ? 0 : 75, 0, 0, 1, ease);
      this.joint(b, "tail", t > 0.85 ? 30 : -6, 0, 0, 1, ease);
      this.joint(b, "head", 6, 0, 0, 1, ease);
      if (t >= 1) b.mood = "rest", b.left = 3 + random() * 14, b.v = 0, b.climb = 0;
      return;
    }
    this.joint(b, "folded", 0);
    this.joint(b, "left", 0, 0, 0, 0);
    this.joint(b, "right", 0, 0, 0, 0);
    b.climb += (0 - b.climb) * ease;
    if (b.mood === "go") {
      if (this.advance(b, dt, 0.55, 240) || b.left < 0) b.mood = "rest", b.left = 0.6 + random() * 3, b.v = 0;
      b.phase += (b.v * dt) / 0.17;
    }
    const step = b.mood === "go" ? Math.sin(b.phase * 2 * Math.PI) * 26 : 0;
    this.joint(b, "legL", step, 0, 0, 1, ease);
    this.joint(b, "legR", -step, 0, 0, 1, ease);
    const peck = b.mood === "rest" && Math.sin(this.clock * 1.1 + b.seed * 50) > 0.45;
    this.joint(b, "body", peck ? 34 : 0, 0, 0, 1, ease);
    this.joint(b, "head", peck ? 30 + Math.max(Math.sin(this.clock * 11), 0) * 14 : -4 + step * 0.2, peck ? 0 : Math.round(Math.sin(this.clock * 0.8 + b.seed * 30) * 2) * 28, 0, 1, ease);
    this.joint(b, "tail", peck ? -20 : Math.max(Math.sin(this.clock * 2.3 + b.seed * 9) - 0.8, 0) * -60, 0, 0, 1, ease);
    if (b.mood === "rest" && b.left < 0.5 && !peck && this.aim(b, b.heading, 200, 0.5, 2.5, false)) b.mood = "go", b.left = 5;
  }

  private goose(b: Beast, dt: number, near: number, away: number): void {
    const { random } = this;
    const ease = Math.min(dt * 3, 1);
    if (near < SHY.goose[1] && b.mood !== "go" && this.aim(b, away, 80, 4, 8, true)) b.mood = "go", b.left = 9, b.along = 1;
    if (b.mood === "go") {
      if (this.advance(b, dt, b.along ? 0.85 : 0.35, 90) || b.left < 0) b.mood = "rest", b.left = 4 + random() * 9, b.v = 0;
      b.phase += (b.v * dt) / 0.38;
    } else if (b.left < 0) {
      if (this.aim(b, b.heading, 90, 0.8, 3, true)) b.mood = "go", b.left = 9, b.along = 0;
      else b.left = 3;
    }
    const wave = Math.sin(b.phase * 2 * Math.PI);
    const walking = b.mood === "go" ? Math.min(b.v * 2.5, 1) : 0;
    this.joint(b, "legL", wave * 27 * walking);
    this.joint(b, "legR", -wave * 27 * walking);
    b.roll = Math.cos(b.phase * 2 * Math.PI) * 0.06 * walking;
    // One in a few keeps watch while the others graze.
    const watch = near < SHY.goose[0] || Math.sin(this.clock * 0.13 + b.seed * 60) > 0.35;
    const nip = Math.max(Math.sin(this.clock * 5 + b.seed * 9), 0) * 7;
    this.joint(b, "body", watch ? 0 : 7, 0, 0, 1, ease);
    this.joint(b, "neck", watch ? 0 : 74, 0, 0, 1, ease);
    this.joint(b, "upper", watch ? 0 : 52 + nip, 0, 0, 1, ease);
    this.joint(b, "head", watch ? 0 : -14, watch ? Math.sin(this.clock * 0.5 + b.seed * 20) * 30 : 0, 0, 1, ease);
  }

  private squirrel(b: Beast, dt: number, near: number, away: number): void {
    const { random } = this;
    const [tx, tz, radius] = b.home!;
    const ease = Math.min(dt * 9, 1);
    if (near < SHY.squirrel[1] && b.mood !== "up" && b.along !== 2) Object.assign(b, { mood: "go", along: 2, left: 6, tx, tz });
    if (b.mood === "up") {
      // Winds up the trunk to the side away from people, higher than they can reach.
      if (near < 25) b.heading += clamp(turn(away + 180 - b.heading), -130 * dt, 130 * dt);
      b.x = tx - Math.sin(b.heading * RAD) * radius;
      b.z = tz + Math.cos(b.heading * RAD) * radius;
      const goal = b.left > 0 || near < 9 ? this.land.heightAt(tx, tz) + 3.4 + b.seed * 2 : this.land.heightAt(tx, tz);
      const step = clamp(goal - b.y, -1.6 * dt, 2.6 * dt);
      b.y += step;
      b.climb = 1.5;
      if (Math.abs(step) > 0.001) b.phase += Math.abs(step) / 0.2;
      const swing = Math.abs(step) > 0.001 ? Math.sin(b.phase * 2 * Math.PI) : 0;
      this.joint(b, "fore", -30 - swing * 35);
      this.joint(b, "hind", 15 + swing * 30);
      this.joint(b, "tail", 30, 0, 0, 1, ease);
      this.joint(b, "tip", 25 + Math.sin(this.clock * 7) * 6, 0, 0, 1, ease);
      if (step < 0 && b.y < goal + 0.05) Object.assign(b, { mood: "rest", climb: 0, left: 2, along: 0 });
      return;
    }
    b.climb = 0;
    if (b.mood === "go") {
      const fast = b.along === 2;
      const there = this.advance(b, dt, fast ? 4.2 : 1.7, 420);
      b.phase += (b.v * dt) / (0.16 + b.v * 0.09);
      const swing = Math.sin(b.phase * 2 * Math.PI);
      this.joint(b, "hips", 8 * swing);
      this.joint(b, "chest", -10 * swing);
      this.joint(b, "head", 4 * swing);
      this.joint(b, "fore", -14 - 45 * Math.sin((b.phase + 0.1) * 2 * Math.PI));
      this.joint(b, "hind", 10 + 48 * swing);
      this.joint(b, "tail", -30 + swing * 8, 0, 0, 1, ease);
      this.joint(b, "tip", -28 + swing * 12, 0, 0, 1, ease);
      if (fast && Math.hypot(b.x - tx, b.z - tz) < radius + 0.12) {
        Object.assign(b, { mood: "up", left: 12 + random() * 10, v: 0 });
      } else if (!fast && (there || b.left < 0)) b.mood = "rest", b.left = 1 + random() * 5, b.v = 0;
      return;
    }
    // Sits up with something between its paws, then dashes on.
    const sits = Math.sin(this.clock * 0.35 + b.seed * 40) > -0.2;
    b.y += (this.floor(b) - b.y) * ease;
    this.joint(b, "hips", sits ? -34 : 0, 0, 0, 1, ease);
    this.joint(b, "chest", sits ? -22 : 6, 0, 0, 1, ease);
    this.joint(b, "head", sits ? 42 + Math.sin(this.clock * 13) * 2 : 24, 0, 0, 1, ease);
    this.joint(b, "fore", sits ? -20 : -4, 0, 0, 1, ease);
    this.joint(b, "hind", sits ? 32 : 0, 0, 0, 1, ease);
    this.joint(b, "tail", sits ? 36 : -8, 0, 0, 1, ease);
    this.joint(b, "tip", Math.max(Math.sin(this.clock * 9 + b.seed * 9) * Math.sin(this.clock * 0.7), 0) * 22, 0, 0, 1, ease);
    if (b.left > 0) return;
    const back = Math.hypot(b.x - tx, b.z - tz) > 7;
    if (this.aim(b, back ? compass(tx - b.x, tz - b.z) : random() * 360, back ? 60 : 300, 1, 3.5, true)) Object.assign(b, { mood: "go", along: 0, left: 3 });
    else b.left = 1;
  }

  /** Writes every bone as rows of a 3 by 4 matrix that carries a modelled point to its place in the world. */
  write(b: Beast, out: Float32Array, at: number): void {
    const bones = this.bones[b.kind];
    // Climbing turns about the feet, everything else about the hips.
    place(-b.climb, 0, b.roll, 1, b.climb ? ZERO : bones[0]!.pivot, tilt);
    place(0, Math.PI - b.heading * RAD, 0, b.size, ZERO, stand);
    stand[3]! += b.x;
    stand[7]! += b.y;
    stand[11]! += b.z;
    join(stand, 0, tilt, body, 0);
    for (let i = 0; i < bones.length; i++) {
      const { parent, pivot } = bones[i]!;
      const j = i * 4;
      place(b.joints[j]!, b.joints[j + 1]!, b.joints[j + 2]!, b.joints[j + 3]!, pivot, local);
      if (parent < 0) join(body, 0, local, out, at + i * 12);
      else join(out, at + parent * 12, local, out, at + i * 12);
    }
  }
}

const ZERO = [0, 0, 0] as const;
/** Room for the sums above, used again for every animal and bone. */
const [tilt, stand, body, local] = Array.from({ length: 4 }, () => new Float32Array(12)) as [Float32Array, Float32Array, Float32Array, Float32Array];

/** Turns about x, then z, then y around `pivot`, which stays where it is. */
function place(x: number, y: number, z: number, size: number, pivot: readonly number[], out: Float32Array): void {
  const cx = Math.cos(x), sx = Math.sin(x), cy = Math.cos(y), sy = Math.sin(y), cz = Math.cos(z), sz = Math.sin(z);
  out[0] = cy * cz * size; out[1] = (-cy * sz * cx + sy * sx) * size; out[2] = (cy * sz * sx + sy * cx) * size;
  out[4] = sz * size; out[5] = cz * cx * size; out[6] = -cz * sx * size;
  out[8] = -sy * cz * size; out[9] = (sy * sz * cx + cy * sx) * size; out[10] = (-sy * sz * sx + cy * cx) * size;
  for (let r = 0; r < 12; r += 4) out[r + 3] = pivot[r / 4]! - (out[r]! * pivot[0]! + out[r + 1]! * pivot[1]! + out[r + 2]! * pivot[2]!);
}

function join(a: Float32Array, from: number, b: Float32Array, out: Float32Array, at: number): void {
  for (let r = 0; r < 12; r += 4) for (let c = 0; c < 4; c++) {
    out[at + r + c] = a[from + r]! * b[c]! + a[from + r + 1]! * b[4 + c]! + a[from + r + 2]! * b[8 + c]! + (c === 3 ? a[from + r + 3]! : 0);
  }
}
