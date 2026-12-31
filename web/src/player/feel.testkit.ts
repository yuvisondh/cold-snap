import { readFileSync } from "node:fs";
import { PerspectiveCamera } from "three/webgpu";
import type { Sex } from "../crowd/library";
import { BONE, BONES, Motion, POSE, type Pose } from "../crowd/motion";
import { PersonCamera } from "./camera";
import { Gait } from "./gait";
import { body, Walk } from "./walk";
import { STAND, type Input } from "./walker";
import { campus } from "./walkers.testkit";

/** Plays the visitor on flat ground, picture by picture, in the order the page does it. For tests only. */

/** From `at` seconds on: where the keys point (right, ahead), how fast, and whether the jump key goes down then. With `held` it stays down until the next key. */
export interface Key { at: number; to?: readonly [number, number]; pace?: 0 | 1 | 2; jump?: boolean; held?: boolean }

/** Seconds from picture `i` to the next. */
export const SCREENS = {
  slowest: () => 1 / 20,
  slow: () => 1 / 30,
  usual: () => 1 / 60,
  fast: () => 1 / 120,
  /** A 60 Hz screen as it really is: every picture up to 1.5 ms early or late. */
  uneven: (i: number) => 1 / 60 + (((i * 7919) % 31) / 15 - 1) * 0.0015,
  /** A laptop that misses one picture in four. */
  busy: (i: number) => (i % 4 === 3 ? 1 / 30 : 1 / 60),
};
export type Screen = keyof typeof SCREENS;

export interface Picture {
  t: number; dt: number; x: number; y: number; z: number; heading: number; speed: number; stride: number; grounded: boolean;
  camera: { x: number; y: number; z: number };
  /** Metres from the feet of the person, x, y and z for each bone. */
  joints: Float32Array;
}

const file = (name: string) => readFileSync(new URL(`../../public/people/${name}`, import.meta.url));
const raw = file("motion.bin");
const motion = new Motion(JSON.parse(file("motion.json").toString()), new Int16Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength)));

/** A place to play on. The person begins at 0, 0. AHEAD is where they look then. */
export const AHEAD = [Math.sin((150 * Math.PI) / 180), -Math.cos((150 * Math.PI) / 180)] as const;
export async function stage(options: Parameters<typeof campus>[0] = {}) {
  const { walker, obstacles, footing } = await campus({ bare: true, heightAt: () => 0, ...options });
  while (obstacles.prepare());
  const walk = new Walk({ player: { x: 0, y: 0, z: 0, heading: 150, speed: 0, indoors: false }, paused: false, indoor: null });
  walk.begin(walker, obstacles, footing);
  const camera = new PerspectiveCamera(50, 1.6, 0.1, 5000);
  return { walker, obstacles, footing, walk, camera, view: new PersonCamera(camera, () => obstacles, () => ({ top: 0, room: false })) };
}

const flat = await stage();
const gait = new Gait(motion);
const feet = () => ({ ...body, y: body.y - body.sink });

export function play(keys: Key[], ends: number, screen: Screen = "usual", sex: Sex = "m", { walk, view, camera } = flat): Picture[] {
  walk.move({ x: 0, z: 0, heading: 150 });
  view.snap(feet());
  const pose: Pose = { sex, x: 0, y: 0, z: 0, heading: 150, height: 1, girth: 1, clip: motion.clip(sex, "breathe"), phase: 0, before: null, beforePhase: 0, fade: 0, upper: null, upperPhase: 0, upperShare: 0, look: 0, nod: 0, leanForward: 0, leanSide: 0, drop: 0, seat: 0, short: 0, snow: 0 };
  const out = new Float32Array(POSE);
  const pictures: Picture[] = [];
  let last = -1;
  for (let i = 0, t = 0; t < ends; i++) {
    const dt = SCREENS[screen](i);
    t += dt;
    const now = keys.findLastIndex((key) => key.at <= t);
    const { to, pace = 1, jump = false, held = false }: Key = keys[now] ?? { at: 0 };
    let wish: Input = to ? { angle: Math.round(((view.yaw + Math.atan2(...to)) / (2 * Math.PI)) * 256) & 255, push: 15, pace, jump: false } : STAND;
    // The shortest press there is: down in one picture and up in the next.
    if (jump && (held || now !== last)) wish = { ...wish, jump: true };
    last = now;
    walk.update(dt, wish);
    view.update(dt, feet(), { turn: 0, tilt: 0, zoom: 1 }, { firstPerson: false, calm: false, guided: false });
    gait.follow(pose, body, body.pace, dt);
    motion.write(pose, out, 0);
    walk.plant(pose, out, 0, (bone, into) => motion.jointAt(sex, bone, out, 0, into));
    const { x, z, heading, speed, stride, grounded } = body;
    const y = body.y - body.sink;
    const joints = new Float32Array(BONES * 3);
    for (let b = 0; b < BONES; b++) joints.set(motion.jointAt(sex, b, out, 0).map((v, k) => v - [x, y, z][k]!), b * 3);
    pictures.push({ t, dt, x, y, z, heading, speed, stride, grounded, camera: camera.position.clone(), joints });
  }
  return pictures;
}

/** The furthest that a joint moves from one picture to the next, in metres, and which one. The person's own way is not counted. */
export function furthest(pictures: Picture[]): { metres: number; joint: number; t: number } {
  let most = { metres: 0, joint: 0, t: 0 };
  pictures.slice(1).forEach(({ joints, t }, i) => {
    const before = pictures[i]!.joints;
    for (let b = 0; b < BONES; b++) {
      const metres = Math.hypot(joints[b * 3]! - before[b * 3]!, joints[b * 3 + 1]! - before[b * 3 + 1]!, joints[b * 3 + 2]! - before[b * 3 + 2]!);
      if (metres > most.metres) most = { metres, joint: b, t };
    }
  });
  return most;
}

/** Metres that the hips are above the ground. */
export const hips = ({ joints, y }: Picture) => joints[BONE.pelvis * 3 + 1]! + y;

/** Degrees that the back leans forward, from the lowest bone of the spine to the neck. */
export function lean({ joints, heading }: Picture): number {
  const angle = (heading * Math.PI) / 180;
  const [x, y, z] = [0, 1, 2].map((k) => joints[BONE.neck * 3 + k]! - joints[BONE.spine * 3 + k]!) as [number, number, number];
  return (Math.atan2(x * Math.sin(angle) - z * Math.cos(angle), y) * 180) / Math.PI;
}

/** Degrees a second at which the person turns, for each picture. */
export const turning = (pictures: Picture[]) => pictures.slice(1).map((p, i) => Math.abs(((p.heading - pictures[i]!.heading + 540) % 360) - 180) / p.dt);

/** How far the person jumps to and fro in the picture, in metres. An even drift against the camera is fine and not counted. */
export function shake(pictures: Picture[]): number {
  let most = 0;
  pictures.slice(2).forEach((p, i) => {
    const [a, b] = [pictures[i]!, pictures[i + 1]!];
    const off = (["x", "y", "z"] as const).map((k) => {
      const place = (q: Picture) => q[k] - q.camera[k];
      return place(p) - place(b) - (place(b) - place(a)) * (p.dt / b.dt);
    });
    most = Math.max(most, Math.hypot(...off));
  });
  return most;
}
