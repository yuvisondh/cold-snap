import type { PerspectiveCamera } from "three/webgpu";
import type { Obstacles } from "./obstacles";
import { clamp, turn } from "./walker";

/** What the camera needs to know about the person, smoothed for drawing. */
export interface Subject {
  x: number; y: number; z: number;
  heading: number;
  speed: number;
  stride: number;
  leanSide: number;
  /** From 0 to 1 while they slide along something, and face where that leads them and not where they want to go. */
  rubs?: number;
}

/** What lies below a point: the height of the ground with its snow, or of an indoor floor. */
export type Under = (x: number, y: number, z: number) => { top: number; room: boolean };

const EYE = 1.64;
const DEGREES = Math.PI / 180;
/** The camera stays this far above the ground. */
const ABOVE = 0.22;
/** With less room than this behind the person, the camera swings to where they came from, or rises and looks down at them. */
const NEED = 1.7;
/** Metres to look when all that matters is whether there is that much room, in whole steps of `STEP`. */
const LOOK = 2;
/** Radians to rise, in the order they are tried. */
const RISES = [0.35, 0.7, 1.05, 1.44];
/** From here on it looks down from right above. */
const OVER = 1.44;
/** Metres back along the person's own way that are certainly free, and the space between two marks on it. */
const TRAIL = 2;
const MARK = 0.25;
/** Fastest move towards the person when something comes in between, metres a second. */
const PULL = 14;
/** Furthest it swings aside, radians. Further round, people would lose their bearings. */
const SWING = 1.2;
/** Fastest swing and rise, radians a second. */
const RATE = 2.4;
/** Closer than this, in metres, the camera is in the person's head. */
const HEAD = 0.75;
/** Metres between two looks at the ground on the way to the camera. */
const STEP = 0.4;
/** Fastest move of the camera around and towards the person, all reasons together, metres a second. */
const FASTEST = 15;
/** Seconds the camera looks ahead, so that it comes closer before a wall is in between. */
const AHEAD = 0.3;
/** Radians to both sides where it looks for walls that the mouse could turn it into. */
const SIDES = [0.3, 0.55, 0.8] as const;
/** How fast a quick hand turns the view, radians a second, and the metres it can come closer meanwhile, for each radian. */
const QUICK = 6;
const MEANWHILE = FASTEST / QUICK;

/** Follows a person from behind, or looks through their eyes. */
export class PersonCamera {
  /** Where it looks: radians clockwise from north, and up. */
  yaw = 0;
  pitch = -0.1;
  /** False when the camera is so close that the person would block the view. */
  seesPerson = true;

  private distance = 3.6;
  private reach = 3.6;
  private shoulder = 0;
  /** Radians it stands above and beside its normal place, for want of room. */
  private rise = 0;
  private swing = 0;
  private readonly trail: { x: number; z: number }[] = [];
  private first = 0;
  private sinceLook = 10;
  private pace = 0;
  private readonly pivot = { x: 0, y: 0, z: 0 };
  /** Height of the person's shoulders in the last picture. */
  private top = 0;
  /** Where the camera stands, seen from the head along the view: to the right, up and back. */
  private readonly place = { right: 0, up: 0, back: 0 };
  /** The next picture may show a new place at once. */
  private fresh = true;

  constructor(private readonly camera: PerspectiveCamera, private readonly obstacles: () => Obstacles | null, private readonly under: Under) {}

  /** Jumps to a new place without gliding there. */
  snap({ x, y, z, heading }: Subject): void {
    this.yaw = heading * DEGREES;
    this.pitch = -0.1;
    this.pivot.x = x, this.pivot.y = this.top = y + 1.5, this.pivot.z = z;
    this.shoulder = 0.12 * this.distance;
    this.trail.length = 0;
    this.fresh = true;
    [this.swing, this.rise] = this.wayOut(this.room(this.pivot, this.yaw, this.shoulder, 0));
    this.reach = this.room(this.pivot, this.yaw + this.swing, this.shoulder, this.rise);
  }

  update(dt: number, person: Subject, look: { turn: number; tilt: number; zoom: number }, options: { firstPerson: boolean; calm: boolean; guided: boolean }): void {
    const { pivot, camera } = this;
    // The first frame of a page can take no time at all, or a little less than none.
    dt = Math.max(dt, 0);
    const perSecond = dt > 0 ? 1 / dt : 0;
    const before = { ...pivot, yaw: this.yaw };
    this.yaw += look.turn;
    this.pitch = clamp(this.pitch + look.tilt, -1.35, 1.2);
    this.distance = clamp(this.distance * look.zoom, 1.7, 9);
    this.sinceLook = look.turn || look.tilt ? 0 : this.sinceLook + dt;
    const { firstPerson, calm, guided } = options;
    this.first = calm ? Number(firstPerson) : clamp(this.first + (firstPerson ? dt : -dt) / 0.35, 0, 1);
    this.pace += (person.speed - this.pace) * ease(dt, 4);
    this.swingBehind(dt, person, guided, calm);

    // Only the height lags, for stairs. A head that lags sideways would cut corners and end up in the wall.
    pivot.x = person.x, pivot.z = person.z;
    const top = person.y + 1.5;
    pivot.y = top + trail(pivot.y - this.top, top - this.top, calm ? 40 : 16, dt);
    this.top = top;
    const mark = this.trail[0];
    if (!mark || Math.hypot(pivot.x - mark.x, pivot.z - mark.z) > MARK) this.trail.unshift({ x: pivot.x, z: pivot.z });
    if (this.trail.length > TRAIL / MARK) this.trail.pop();

    // Third person: over a shoulder. A wall on the right leaves no room there: move to the middle or the other side.
    const wide = 0.12 * this.distance;
    let aim = wide;
    let flat = this.room(pivot, this.yaw, this.shoulder, 0);
    if (flat < this.distance * 0.7) {
      const [a, b, c] = [this.room(pivot, this.yaw, wide, 0), this.room(pivot, this.yaw, 0, 0) - 0.3, this.room(pivot, this.yaw, -wide, 0) - 0.5];
      if (Math.max(b, c) > a) aim = b >= c ? 0 : -wide;
    }
    if (Math.abs(aim - this.shoulder) > 0.01) {
      this.shoulder += (aim - this.shoulder) * ease(dt, 6);
      flat = this.room(pivot, this.yaw, this.shoulder, 0);
    }

    // Where the person will be in a moment. A wall that will be in the way then counts a little now.
    const soon = {
      x: pivot.x + clamp((pivot.x - before.x) * perSecond, -7, 7) * AHEAD,
      y: pivot.y,
      z: pivot.z + clamp((pivot.z - before.z) * perSecond, -7, 7) * AHEAD,
    };
    const turning = clamp((this.yaw - before.yaw) * perSecond, -3, 3) * AHEAD;
    const there = this.open(pivot, soon) ? this.room(soon, this.yaw + this.swing + turning, this.shoulder, this.rise) : this.distance;
    let [swing, rise] = Math.min(flat, there) < NEED ? this.wayOut(flat) : [0, 0];
    // At the frame of a door the room behind the person ends from one picture to the next. So the camera begins to swing before that.
    if (flat >= NEED) {
      const next = { x: (pivot.x + soon.x) / 2, y: pivot.y, z: (pivot.z + soon.z) / 2 };
      const behind = this.open(pivot, next) ? this.room(next, this.yaw + turning / 2, this.shoulder, 0, LOOK) : NEED;
      if (behind < NEED) [swing, rise] = this.wayOut(behind, this.yaw + turning / 2, this.trail.at(-1) ?? null, next);
    }
    // A hand turns the view faster than the camera rises by itself. Then it rises as fast as that, and starts before the wall is behind the person.
    const spin = Math.abs(look.turn) * perSecond;
    // Not in rooms: there the view would look down and up again at every corner of a corridor. Nor for a post, which is only in one of the two looks.
    if (spin && !this.under(pivot.x, pivot.y, pivot.z).room) {
      const [half, full] = [turning / 2, turning].map((by) => this.wayOut(this.room(pivot, this.yaw + by, this.shoulder, 0, LOOK), this.yaw + by, null)[1]) as [number, number];
      rise = Math.max(rise, Math.min(half, full));
    }
    this.swing += clamp((swing - this.swing) * ease(dt, Math.abs(swing) > Math.abs(this.swing) ? 9 : 3), -RATE * dt, RATE * dt);
    // Behind the end of a wall the room is gone from one picture to the next. Then it rises before it is in the head, faster the nearer it comes.
    const tight = (rise: number) => this.room(pivot, this.yaw + this.swing, this.shoulder, rise, HEAD) < HEAD;
    const late = rise > this.rise && tight(this.rise) && !tight(rise);
    const haste = late ? Math.max(spin, QUICK / Math.max(this.reach, HEAD)) : spin;
    this.rise += clamp((rise - this.rise) * ease(dt, rise > this.rise ? Math.max(9, haste * 5) : 3), -RATE * dt, Math.max(RATE, haste * 2) * dt);
    const aside = Math.abs(this.swing) + this.rise > 0.01;
    const room = aside ? this.room(pivot, this.yaw + this.swing, this.shoulder, this.rise) : flat;
    if (room < this.reach) this.reach = calm ? room : Math.max(room, this.reach - PULL * dt);
    else {
      const most = Math.min(there, this.ready(Math.min(there, room)));
      this.reach += (Math.max(Math.min(room, most), Math.min(room, NEED)) - this.reach) * ease(dt, most < this.reach ? 7 : 3);
    }

    const [dx, dy, dz] = this.back(this.yaw + this.swing, this.shoulder, this.rise);
    const [cos, sin] = [Math.cos(this.pitch), Math.sin(this.pitch)];
    const rx = Math.cos(this.yaw);
    const rz = Math.sin(this.yaw);
    const fx = rz * cos;
    const fz = -rx * cos;
    // Coming closer, swinging, rising and changing the shoulder have their own limits, but in one moment together they
    // would still be a jump. The mouse turns this whole frame, so looking around is never held back.
    const { place } = this;
    const right = (dx * rx + dz * rz) * this.reach - place.right;
    const up = (dy * cos - (dx * rz - dz * rx) * sin) * this.reach - place.up;
    const back = -(dx * fx + dy * sin + dz * fz) * this.reach - place.back;
    const gap = Math.sqrt(right * right + up * up + back * back);
    const share = this.fresh || calm || gap <= FASTEST * dt ? 1 : (FASTEST * dt) / gap;
    this.fresh = false;
    place.right += right * share;
    place.up += up * share;
    place.back += back * share;
    let x = pivot.x + rx * place.right - rz * sin * place.up - fx * place.back;
    let y = pivot.y + cos * place.up - sin * place.back;
    let z = pivot.z + rz * place.right + rx * sin * place.up - fz * place.back;

    // First person: a little life in the head, none when the visitor asked for less motion.
    let roll = 0;
    if (this.first > 0) {
      const bob = calm ? 0 : Math.min(this.pace / 3.8, 1.3);
      const step = person.stride * 2 * Math.PI;
      const sway = Math.sin(step) * 0.014 * bob;
      const k = smooth(this.first);
      x += (person.x + rx * sway + fx * 0.1 - x) * k;
      y += (person.y + EYE - Math.cos(step * 2) * 0.016 * bob - y) * k;
      z += (person.z + rz * sway + fz * 0.1 - z) * k;
      roll = calm ? 0 : -person.leanSide * 0.12 * k;
    }
    this.seesPerson = this.first < 0.6 && Math.hypot(place.right, place.up, place.back) > HEAD;

    camera.position.set(x, y, z);
    // Up there it looks down a little less than it rose, to keep some of the way ahead in the picture.
    const third = 1 - smooth(this.first);
    camera.rotation.set(Math.max(this.pitch - this.rise * 0.8 * third, -1.4), -this.yaw - this.swing * third, roll, "YXZ");
    // Phones held upright need a taller view to show enough to the sides.
    const base = (camera.aspect < 1 ? 68 : 54) + 10 * smooth(this.first) + (calm ? 0 : clamp(this.pace - 3.8, 0, 2.4) * 2);
    if (Math.abs(camera.fov - base) > 0.02) {
      camera.fov = base;
      camera.updateProjectionMatrix();
    }
  }

  /** Unit direction from the head to the camera. */
  private back(yaw: number, side: number, rise: number): [number, number, number] {
    // Right above somebody who has their back to a wall there is room, if it is not over their shoulder.
    const over = smooth(clamp(rise / OVER, 0, 1));
    const pitch = clamp(this.pitch - rise, -1.45 - 0.09 * over, 1.2);
    const cos = Math.cos(pitch);
    side *= 1 - over;
    const x = -Math.sin(yaw) * cos * this.distance + Math.cos(yaw) * side;
    const y = -Math.sin(pitch) * this.distance;
    const z = Math.cos(yaw) * cos * this.distance + Math.sin(yaw) * side;
    const length = Math.sqrt(x * x + y * y + z * z);
    return [x / length, y / length, z / length];
  }

  /** How far to swing and rise when there is only `flat` metres of room behind a person at `from`. The way they came is free, so that goes first. */
  private wayOut(flat: number, yaw = this.yaw, old = this.trail.at(-1) ?? null, from: { x: number; y: number; z: number } = this.pivot): [swing: number, rise: number] {
    let best: [number, number] = [0, 0];
    let most = flat;
    const attempt = (swing: number, rise: number) => {
      if (most >= NEED) return;
      const room = this.room(from, yaw + swing, this.shoulder, rise, LOOK);
      if (room > most + 0.1) [best, most] = [[swing, rise], room];
    };
    if (old) {
      const [x, z] = [from.x - old.x, from.z - old.z];
      if (Math.hypot(x, z) > 0.8) attempt(clamp(turn(yaw / DEGREES, Math.atan2(x, -z) / DEGREES) * DEGREES, -SWING, SWING), 0);
    }
    for (const rise of RISES) attempt(0, rise);
    return best;
  }

  /**
   * Metres the camera may stand away so that it comes closer in time when a quick hand turns it towards a wall beside the person.
   * A post is not a wall: that is in two looks next to each other. From `enough` on it makes no difference, so it looks no further than that.
   */
  private ready(enough: number): number {
    let most = Infinity;
    for (const side of [-1, 1]) {
      const may = (angle: number) => {
        const max = Math.ceil((enough - angle * MEANWHILE) / STEP) * STEP;
        if (max <= 0) return Infinity;
        const room = this.room(this.pivot, this.yaw + this.swing + angle * side, this.shoulder, this.rise, max);
        return room < this.distance - 0.01 ? room + angle * MEANWHILE : Infinity;
      };
      // The middle look belongs to both pairs. When it is free, the others need no look.
      const middle = may(SIDES[1]);
      if (middle < enough) most = Math.min(most, Math.max(middle, Math.min(may(SIDES[0]), may(SIDES[2]))));
    }
    return most;
  }

  /** Metres the camera can stand away from a head at `from` before something is in between, at most `max`. */
  private room(from: { x: number; y: number; z: number }, yaw: number, side: number, rise: number, max = this.distance): number {
    const [dx, dy, dz] = this.back(yaw, side, rise);
    return this.free(from, dx, dy, dz, Math.min(max, this.distance));
  }

  private open(from: { x: number; y: number; z: number }, to: { x: number; y: number; z: number }): boolean {
    const [x, z] = [to.x - from.x, to.z - from.z];
    const length = Math.sqrt(x * x + z * z);
    return length < 0.05 || this.free(from, x / length, 0, z / length, length) > length - 0.01;
  }

  /** Metres along a unit direction to the first wall, thing or ground, at most `max`. Follows the way through doors. */
  private free({ x, y, z }: { x: number; y: number; z: number }, dx: number, dy: number, dz: number, max: number): number {
    const obstacles = this.obstacles();
    let { room } = this.under(x, y, z);
    let from = 0;
    // Rooms stop the camera inside, outer walls outside. At a door the way is checked in two parts.
    const wall = () => (obstacles ? from + obstacles.clearance(x + dx * from, y + dy * from, z + dz * from, dx, dy, dz, max - from, room) : max);
    let end = wall();
    for (let d = STEP; ; d += STEP) {
      const at = Math.min(d, max);
      // The ground behind a wall needs no look.
      if (end < at) return end;
      const below = this.under(x + dx * at, y + dy * at, z + dz * at);
      if (y + dy * at < below.top + ABOVE) return Math.max(0, at - STEP);
      if (at >= max) return max;
      if (below.room !== room) {
        // From the last look on: the wall may stand in between, seen from outdoors or from indoors only.
        [from, room] = [at - STEP, below.room];
        end = wall();
        if (end < at) return end;
      }
    }
  }

  /** Drifts round behind the person when they walk and nobody is steering the view. */
  private swingBehind(dt: number, person: Subject, guided: boolean, calm: boolean): void {
    if (person.speed < 0.5 || this.sinceLook < (guided ? 2.5 : 1.2)) return;
    const away = turn(this.yaw / DEGREES, person.heading) * DEGREES;
    // When walking somewhere by itself the view must follow. Otherwise only ease in for forward-ish movement,
    // because the keys are relative to the view and a full swing would make people run in circles.
    const swing = guided ? away * 1.6 : Math.abs(away) < Math.PI / 2 ? Math.sin(away * 2) * 0.55 : 0;
    const own = guided ? 1 : 1 - (person.rubs ?? 0);
    this.yaw += clamp(swing, -1.4, 1.4) * own * Math.min(person.speed / 3.8, 1) * dt * (calm ? 0.6 : 1);
  }
}

/** Share of a gap to close this frame, the same at any frame rate. */
export function ease(dt: number, rate: number): number {
  return 1 - Math.exp(-rate * dt);
}

/**
 * How far something that follows is off after a frame, when it was off by `gap` before and what it follows went on by `moved`
 * at a steady speed meanwhile. With `ease` alone a frame that comes late would leave it closer, and the picture would shake.
 */
export function trail(gap: number, moved: number, rate: number, dt: number): number {
  if (dt <= 0) return gap - moved;
  const left = Math.exp(-rate * dt);
  return gap * left - (moved / (rate * dt)) * (1 - left);
}

export function smooth(t: number): number {
  return t * t * (3 - 2 * t);
}
