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
}

const EYE = 1.64;
const DEGREES = Math.PI / 180;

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
  /** Share of the way from the head to the camera that is used. Below 1 when a corner is in between. */
  private nearer = 1;
  private first = 0;
  private sinceLook = 10;
  private pace = 0;
  private readonly pivot = { x: 0, y: 0, z: 0 };

  constructor(
    private readonly camera: PerspectiveCamera,
    private readonly obstacles: () => Obstacles | null,
    private readonly heightAt: (x: number, z: number) => number,
    /** Whether a spot is inside a building. The camera stays on the person's side of every door. */
    private readonly inside: (x: number, z: number) => boolean = () => false,
  ) {}

  /** Jumps to a new place without gliding there. */
  snap({ x, y, z, heading }: Subject): void {
    this.yaw = heading * DEGREES;
    this.pitch = -0.1;
    this.reach = this.distance;
    this.nearer = 1;
    this.pivot.x = x, this.pivot.y = y + 1.5, this.pivot.z = z;
  }

  update(dt: number, person: Subject, look: { turn: number; tilt: number; zoom: number }, options: { firstPerson: boolean; calm: boolean; guided: boolean }): void {
    this.yaw += look.turn;
    this.pitch = clamp(this.pitch + look.tilt, -1.35, 1.2);
    this.distance = clamp(this.distance * look.zoom, 1.7, 9);
    this.sinceLook = look.turn || look.tilt ? 0 : this.sinceLook + dt;
    const { firstPerson, calm, guided } = options;
    this.first = calm ? Number(firstPerson) : clamp(this.first + (firstPerson ? dt : -dt) / 0.35, 0, 1);
    this.pace += (person.speed - this.pace) * ease(dt, 4);
    this.swingBehind(dt, person, guided, calm);

    const { pivot, camera } = this;
    const follow = ease(dt, calm ? 40 : 16);
    pivot.x += (person.x - pivot.x) * follow;
    pivot.y += (person.y + 1.5 - pivot.y) * follow;
    pivot.z += (person.z - pivot.z) * follow;

    const cos = Math.cos(this.pitch);
    const fx = Math.sin(this.yaw) * cos;
    const fy = Math.sin(this.pitch);
    const fz = -Math.cos(this.yaw) * cos;
    const rx = Math.cos(this.yaw);
    const rz = Math.sin(this.yaw);

    // Third person: over a shoulder, pulled in when something is in the way.
    const obstacles = this.obstacles();
    const behind = (side: number): number => {
      const x = pivot.x + rx * side;
      const z = pivot.z + rz * side;
      let room = obstacles ? obstacles.clearance(x, pivot.y, z, -fx, -fy, -fz, this.distance) : this.distance;
      for (let d = 0.5; d < room; d += 0.5) {
        if (pivot.y - fy * d < this.heightAt(x - fx * d, z - fz * d) + 0.22) room = Math.max(0.4, d - 0.5);
      }
      return room;
    };
    const beside = (side: number): number => {
      const sign = Math.sign(side);
      // Stop short of a wall beside the person, or the way back would count as blocked too.
      return obstacles && side ? sign * Math.max(0, obstacles.clearance(pivot.x, pivot.y, pivot.z, rx * sign, 0, rz * sign, Math.abs(side) + 0.1) - 0.1) : side;
    };
    const wide = 0.12 * this.distance;
    let aim = beside(wide);
    if (behind(aim) < this.distance * 0.7) {
      // A wall on the right leaves no room there: move to the middle or the other shoulder.
      const left = beside(-wide);
      const [a, b, c] = [behind(aim), behind(0) - 0.3, behind(left) - 0.5];
      if (Math.max(b, c) > a) aim = b >= c ? 0 : left;
    }
    this.shoulder += (aim - this.shoulder) * ease(dt, 6);
    const side = beside(this.shoulder);
    const room = behind(side);
    // In at once, so it never shows the inside of a wall; out slowly, so it does not pump.
    this.reach = room < this.reach ? room : this.reach + (room - this.reach) * ease(dt, 3);
    let x = pivot.x + rx * side - fx * this.reach;
    // With no room behind, look over the head instead of into the back.
    let y = pivot.y - fy * this.reach + Math.max(0, 1.5 - this.reach) * 0.22;
    let z = pivot.z + rz * side - fz * this.reach;
    // Going round a shoulder first can put a corner between the head and the camera. Come forward past it.
    const [ox, oy, oz] = [x - pivot.x, y - pivot.y, z - pivot.z];
    const length = Math.hypot(ox, oy, oz);
    const seen = obstacles && length > 0.1 ? Math.min(1, obstacles.clearance(pivot.x, pivot.y, pivot.z, ox / length, oy / length, oz / length, length) / length) : 1;
    const near = Math.min(seen, this.sameSide(ox, oz, length * seen) / Math.max(length, 0.1));
    // At a door the camera glides in quickly. Behind a corner it must be there at once.
    this.nearer = Math.min(seen, this.nearer + (near - this.nearer) * (near < this.nearer && !calm ? ease(dt, 14) : near < this.nearer ? 1 : ease(dt, 3)));
    x = pivot.x + ox * this.nearer;
    y = pivot.y + oy * this.nearer;
    z = pivot.z + oz * this.nearer;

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
    this.seesPerson = this.first < 0.6 && this.reach * this.nearer > 0.75;

    camera.position.set(x, y, z);
    camera.rotation.set(this.pitch, -this.yaw, roll, "YXZ");
    // Phones held upright need a taller view to show enough to the sides.
    const base = (camera.aspect < 1 ? 68 : 54) + 10 * smooth(this.first) + (calm ? 0 : clamp(this.pace - 3.8, 0, 2.4) * 2);
    if (Math.abs(camera.fov - base) > 0.02) {
      camera.fov = base;
      camera.updateProjectionMatrix();
    }
  }

  /** Metres from the head towards an offset before the way crosses a building's outline, at most `far`. */
  private sameSide(ox: number, oz: number, far: number): number {
    const { x, z } = this.pivot;
    const length = Math.hypot(ox, oz);
    const here = this.inside(x, z);
    if (length < 0.1) return far;
    const crossed = (d: number) => this.inside(x + (ox / length) * d, z + (oz / length) * d) !== here;
    for (let d = 0.3; d < far + 0.3; d += 0.3) {
      if (!crossed(Math.min(d, far))) continue;
      let [from, to] = [d - 0.3, Math.min(d, far)];
      for (let i = 0; i < 5; i++) {
        const middle = (from + to) / 2;
        if (crossed(middle)) to = middle;
        else from = middle;
      }
      return Math.max(0, from - 0.15);
    }
    return far;
  }

  /** Drifts round behind the person when they walk and nobody is steering the view. */
  private swingBehind(dt: number, person: Subject, guided: boolean, calm: boolean): void {
    if (person.speed < 0.5 || this.sinceLook < (guided ? 2.5 : 1.2)) return;
    const away = turn(this.yaw / DEGREES, person.heading) * DEGREES;
    // When walking somewhere by itself the view must follow. Otherwise only ease in for forward-ish movement,
    // because the keys are relative to the view and a full swing would make people run in circles.
    const swing = guided ? away * 1.6 : Math.abs(away) < Math.PI / 2 ? Math.sin(away * 2) * 0.55 : 0;
    this.yaw += clamp(swing, -1.4, 1.4) * Math.min(person.speed / 3.8, 1) * dt * (calm ? 0.6 : 1);
  }
}

/** Share of a gap to close this frame, the same at any frame rate. */
export function ease(dt: number, rate: number): number {
  return 1 - Math.exp(-rate * dt);
}

export function smooth(t: number): number {
  return t * t * (3 - 2 * t);
}
