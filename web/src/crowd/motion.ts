import type { Sex } from "./library";

/** Movement: reads the baked clips and works out where every bone of every person is. Plain numbers, no three.js. */

export const BONES = 22;
/** Numbers per person: three rows of four for each bone. */
export const POSE = BONES * 12;

export type ClipName = "walk" | "walk2" | "stroll" | "slow" | "brisk" | "jog" | "run" | "idle" | "breathe" | "talk" | "listen" | "phone" | "sit" | "pockets" | "strap" | "desk" | "brush" | "umbrella";

export interface Clip {
  name: ClipName;
  sex: Sex;
  row: number;
  frames: number;
  seconds: number;
  /** Metres covered in one round, 0 for clips that stay in place. */
  stride: number;
}

interface MotionFile {
  bones: string[];
  joints: Record<Sex, [number, number, number][]>;
  rows: number;
  clips: Clip[];
}

const NAMES = {
  pelvis: 0, spine: 1, neck: 4, head: 5, armsFrom: 1, arms: 6, legsFrom: 14, leftThigh: 14, rightThigh: 18, leftFoot: 16, rightFoot: 20,
};
export const BONE = NAMES;
/** Direction of each bone as modelled, so a heavier body grows around its bones and not along them. */
const NEXT = [1, 2, 3, 4, 5, -1, 7, 8, 9, -1, 11, 12, 13, -1, 15, 16, 17, -1, 19, 20, 21, -1];

/** What one person's body is doing. Angles in radians. */
export interface Pose {
  sex: Sex;
  x: number;
  y: number;
  z: number;
  /** Compass degrees. */
  heading: number;
  /** 1 is as modelled: about 1.70 m for women and 1.80 m for men. */
  height: number;
  girth: number;
  clip: Clip;
  /** 0 to 1 through the clip. */
  phase: number;
  /** Share taken off every step, 0 to 0.6: short, flat steps on snow. */
  short: number;
  /** Fading out of another clip: `fade` is what is left of it. */
  before: Clip | null;
  beforePhase: number;
  fade: number;
  /** Arms, chest and head taken from another clip, such as reading a phone while walking. */
  upper: Clip | null;
  upperPhase: number;
  upperShare: number;
  /** Turns of the head (left is positive, down is positive) and lean of the whole body. */
  look: number;
  nod: number;
  leanForward: number;
  leanSide: number;
  /** Metres the body sinks on a slip. */
  drop: number;
  /** Metres from the floor up to the seat, for somebody who sits. */
  seat: number;
  /** Metres of snow above the soles. */
  snow: number;
  /** Changes the mixed clips before the body is put in the world: seven numbers per bone, its turn (xyzw) and the place of its joint. */
  adjust?: (now: Float32Array) => void;
}

export class Motion {
  readonly clips: Clip[];
  private readonly named: Record<Sex, Partial<Record<ClipName, Clip>>> = { f: {}, m: {} };
  private readonly joints: Record<Sex, Float32Array>;
  private readonly along: Record<Sex, Float32Array>;
  /** Seven numbers per bone and frame: turn (xyzw) and place of the joint. */
  private readonly data: Float32Array;
  private readonly now = new Float32Array(BONES * 7);
  private readonly other = new Float32Array(BONES * 7);
  private readonly spare = new Float32Array(BONES * 7);
  /** Everybody's plain standing pose: steps are shortened towards it. */
  private readonly standing = {} as Record<Sex, Float32Array>;
  /** The recorded sitting clip made to fit each of `SEATS`. */
  private readonly sitting = { f: [], m: [] } as Record<Sex, Clip[]>;
  /** For every walking clip, the phase at which the left foot lands, so clips can change over in step. */
  private readonly landing = new Map<Clip, number>();

  constructor(file: MotionFile, raw: Int16Array) {
    this.clips = [...file.clips];
    const flat = (sex: Sex) => new Float32Array(file.joints[sex].flat());
    this.joints = { f: flat("f"), m: flat("m") };
    const along = (sex: Sex) => {
      const out = new Float32Array(BONES * 3);
      const j = this.joints[sex];
      NEXT.forEach((next, b) => {
        const [from, to] = next < 0 ? [b - 1, b] : [b, next];
        const d = [0, 1, 2].map((k) => j[to * 3 + k]! - j[from * 3 + k]!);
        const length = Math.hypot(...d);
        d.forEach((v, k) => (out[b * 3 + k] = v / length));
      });
      return out;
    };
    this.along = { f: along("f"), m: along("m") };
    const seated = file.clips.filter((c) => c.name === "sit").reduce((n, c) => n + Math.floor(c.frames / SLOW), 0);
    this.data = new Float32Array(raw.length + (2 * MADE + seated * SEATS.length) * BONES * 7);
    for (const clip of file.clips) {
      const joints = this.joints[clip.sex];
      for (let i = clip.row * BONES; i < (clip.row + clip.frames) * BONES; i++) {
        const [at, b] = [i * 7, i % BONES];
        const [x, y, z, w] = [raw[at]! / 32767, raw[at + 1]! / 32767, raw[at + 2]! / 32767, raw[at + 3]! / 32767];
        const [jx, jy, jz] = [joints[b * 3]!, joints[b * 3 + 1]!, joints[b * 3 + 2]!];
        // Keep the joint itself, which blends well between clips, in place of an offset from the origin.
        const tx = 2 * (y * jz - z * jy), ty = 2 * (z * jx - x * jz), tz = 2 * (x * jy - y * jx);
        this.data.set([
          x, y, z, w,
          raw[at + 4]! / 8192 + jx + w * tx + y * tz - z * ty,
          raw[at + 5]! / 8192 + jy + w * ty + z * tx - x * tz,
          raw[at + 6]! / 8192 + jz + w * tz + x * ty - y * tx,
        ], at);
      }
      if (!clip.stride) continue;
      // A foot lands about when it is furthest ahead of the hips.
      let [best, furthest] = [0, -Infinity];
      for (let f = 0; f < clip.frames; f++) {
        const row = (clip.row + f) * BONES * 7;
        const ahead = this.data[row + NAMES.leftFoot * 7 + 6]! - this.data[row + 6]!;
        if (ahead > furthest) [furthest, best] = [ahead, f];
      }
      this.landing.set(clip, best / clip.frames);
    }
    let row = raw.length / BONES / 7;
    for (const sex of ["f", "m"] as const) {
      this.standing[sex] = new Float32Array(BONES * 7);
      this.sample(this.clip(sex, "breathe"), 0, this.standing[sex]);
      for (const { name, frames, seconds, pose } of ARMS) {
        for (let f = 0; f < frames; f++) {
          const at = (row + f) * BONES * 7;
          this.data.set(this.standing[sex], at);
          pose(this.data.subarray(at, at + BONES * 7), f / frames);
        }
        this.clips.push({ name, sex, row, frames, seconds, stride: 0 });
        row += frames;
      }
      const sit = this.clip(sex, "sit");
      const frames = Math.floor(sit.frames / SLOW);
      for (const seat of SEATS) {
        for (let f = 0; f < frames; f++) {
          const from = (sit.row + f * SLOW) * BONES * 7;
          const pose = this.data.slice(from, from + BONES * 7);
          sink(pose, seat);
          this.data.set(pose, (row + f) * BONES * 7);
        }
        this.sitting[sex].push({ ...sit, row, frames });
        row += frames;
      }
    }
  }

  landingOf(clip: Clip): number {
    return this.landing.get(clip) ?? 0;
  }

  static async load(base: string): Promise<Motion> {
    const [file, raw] = await Promise.all([
      fetch(`${base}people/motion.json`).then((r) => r.json() as Promise<MotionFile>),
      fetch(`${base}people/motion.bin`).then((r) => r.arrayBuffer()),
    ]);
    return new Motion(file, new Int16Array(raw));
  }

  clip(sex: Sex, name: ClipName): Clip {
    const known = this.named[sex][name];
    if (known) return known;
    const found = this.clips.find((c) => c.sex === sex && c.name === name);
    if (!found) throw new Error(`No clip ${name}`);
    return (this.named[sex][name] = found);
  }

  sample(clip: Clip, phase: number, into: Float32Array): void {
    const at = (phase - Math.floor(phase)) * clip.frames;
    const f = Math.min(Math.floor(at), clip.frames - 1);
    const a = (clip.row + f) * BONES * 7;
    const b = (clip.row + ((f + 1) % clip.frames)) * BONES * 7;
    mix(this.data, a, this.data, b, at - f, into);
  }

  /** Sits on a seat as high as `p.seat`, with the feet on the floor. */
  private settle(p: Pose, phase: number, pose: Float32Array): void {
    const at = Math.min(Math.max((p.seat / p.height - SEATS[0]) / (SEATS[1] - SEATS[0]), 0), SEATS.length - 1.001);
    const i = Math.floor(at);
    this.sample(this.sitting[p.sex][i]!, phase, pose);
    this.sample(this.sitting[p.sex][i + 1]!, phase, this.spare);
    mix(pose, 0, this.spare, 0, at - i, pose);
  }

  /** Writes 22 bones as rows of a 3 by 4 matrix, in world metres, that carry a modelled point to where it is now. */
  write(p: Pose, out: Float32Array, at: number): void {
    const { now, other } = this;
    this.sample(p.clip, p.phase, now);
    if (p.seat && p.clip.name === "sit") this.settle(p, p.phase, now);
    if (p.short && p.clip.stride) mix(now, 0, this.standing[p.sex], 0, p.short, now);
    if (p.before && p.fade > 0.001) {
      this.sample(p.before, p.beforePhase, other);
      if (p.seat && p.before.name === "sit") this.settle(p, p.beforePhase, other);
      if (p.short && p.before.stride) mix(other, 0, this.standing[p.sex], 0, p.short, other);
      mix(now, 0, other, 0, p.fade, now);
    }
    if (p.upper && p.upperShare > 0.001) {
      this.sample(p.upper, p.upperPhase, other);
      // Hands in pockets leave the shoulders free to swing.
      graft(now, other, p.upperShare, p.upper.name === "pockets" || p.upper.name === "strap" ? 0.45 : p.upper.name === "umbrella" ? 0.85 : 1);
    }
    if (p.look || p.nod) {
      turnAbout(now, NAMES.neck, p.look * 0.4, p.nod * 0.4, NECK_UP);
      turnAbout(now, NAMES.head, p.look * 0.6, p.nod * 0.6, HEAD_ONLY);
    }
    if (p.adjust) p.adjust(now);
    // The whole body: heading, lean and size. This runs for every bone of everybody, so nothing here makes an array.
    const yaw = Math.PI - (p.heading * Math.PI) / 180;
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    const cf = Math.cos(p.leanForward), sf = Math.sin(p.leanForward);
    const cs = Math.cos(p.leanSide), ss = Math.sin(p.leanSide);
    // Lean forward turns about x, lean to the side about z (towards the person's right, which is -x here).
    const w00 = cy * cs + sy * sf * ss, w01 = -cy * ss + sy * sf * cs, w02 = sy * cf;
    const w10 = cf * ss, w11 = cf * cs, w12 = -sf;
    const w20 = -sy * cs + cy * sf * ss, w21 = sy * ss + cy * sf * cs, w22 = cy * cf;
    const joints = this.joints[p.sex];
    const along = this.along[p.sex];
    const extra = p.girth - 1;
    for (let b = 0; b < BONES; b++) {
      const i = b * 7;
      const x = now[i]!, y = now[i + 1]!, z = now[i + 2]!, w = now[i + 3]!;
      const m00 = 1 - 2 * (y * y + z * z), m01 = 2 * (x * y - z * w), m02 = 2 * (x * z + y * w);
      const m10 = 2 * (x * y + z * w), m11 = 1 - 2 * (x * x + z * z), m12 = 2 * (y * z - x * w);
      const m20 = 2 * (x * z - y * w), m21 = 2 * (y * z + x * w), m22 = 1 - 2 * (x * x + y * y);
      const jx = joints[b * 3]!, jy = joints[b * 3 + 1]!, jz = joints[b * 3 + 2]!;
      // Grow around the bone: I + extra * (I - a a'). Heads, hands and feet hardly change.
      const e = b === NAMES.head || b === NAMES.neck ? extra * 0.3 : b === 9 || b === 13 || b === 16 || b === 17 || b === 20 || b === 21 ? 0 : b >= NAMES.legsFrom ? extra * 0.7 : extra;
      const ax = along[b * 3]!, ay = along[b * 3 + 1]!, az = along[b * 3 + 2]!;
      const g00 = 1 + e * (1 - ax * ax), g01 = -e * ax * ay, g02 = -e * ax * az;
      const g11 = 1 + e * (1 - ay * ay), g12 = -e * ay * az, g22 = 1 + e * (1 - az * az);
      const a00 = m00 * g00 + m01 * g01 + m02 * g02, a01 = m00 * g01 + m01 * g11 + m02 * g12, a02 = m00 * g02 + m01 * g12 + m02 * g22;
      const a10 = m10 * g00 + m11 * g01 + m12 * g02, a11 = m10 * g01 + m11 * g11 + m12 * g12, a12 = m10 * g02 + m11 * g12 + m12 * g22;
      const a20 = m20 * g00 + m21 * g01 + m22 * g02, a21 = m20 * g01 + m21 * g11 + m22 * g12, a22 = m20 * g02 + m21 * g12 + m22 * g22;
      // Shoulders move out with a broader chest.
      const wider = b >= 6 && b <= 13 ? extra * 0.09 * (b < 10 ? 1 : -1) : 0;
      const tx = now[i + 4]! + wider - (a00 * jx + a01 * jy + a02 * jz);
      const ty = now[i + 5]! - p.drop - (a10 * jx + a11 * jy + a12 * jz);
      const tz = now[i + 6]! - (a20 * jx + a21 * jy + a22 * jz);
      const h = p.height;
      const o = at + b * 12;
      out[o] = h * (w00 * a00 + w01 * a10 + w02 * a20);
      out[o + 1] = h * (w00 * a01 + w01 * a11 + w02 * a21);
      out[o + 2] = h * (w00 * a02 + w01 * a12 + w02 * a22);
      out[o + 3] = h * (w00 * tx + w01 * ty + w02 * tz) + p.x;
      out[o + 4] = h * (w10 * a00 + w11 * a10 + w12 * a20);
      out[o + 5] = h * (w10 * a01 + w11 * a11 + w12 * a21);
      out[o + 6] = h * (w10 * a02 + w11 * a12 + w12 * a22);
      out[o + 7] = h * (w10 * tx + w11 * ty + w12 * tz) + p.y;
      out[o + 8] = h * (w20 * a00 + w21 * a10 + w22 * a20);
      out[o + 9] = h * (w20 * a01 + w21 * a11 + w22 * a21);
      out[o + 10] = h * (w20 * a02 + w21 * a12 + w22 * a22);
      out[o + 11] = h * (w20 * tx + w21 * ty + w22 * tz) + p.z;
    }
  }

  /** Where a joint is in the world after `write`. */
  jointAt(sex: Sex, bone: number, out: Float32Array, at: number, into: [number, number, number] = [0, 0, 0]): [number, number, number] {
    const joints = this.joints[sex];
    for (let r = 0; r < 3; r++) {
      const o = at + bone * 12 + r * 4;
      into[r] = out[o]! * joints[bone * 3]! + out[o + 1]! * joints[bone * 3 + 1]! + out[o + 2]! * joints[bone * 3 + 2]! + out[o + 3]!;
    }
    return into;
  }
}

/** Blends all bones of two poses: straight line for places, shortest way round for turns. */
export function mix(a: Float32Array, ai: number, b: Float32Array, bi: number, t: number, out: Float32Array): void {
  for (let i = 0; i < BONES * 7; i += 7) {
    const p = ai + i, q = bi + i;
    const same = a[p]! * b[q]! + a[p + 1]! * b[q + 1]! + a[p + 2]! * b[q + 2]! + a[p + 3]! * b[q + 3]!;
    const s = same < 0 ? -t : t, r = 1 - t;
    const x = a[p]! * r + b[q]! * s, y = a[p + 1]! * r + b[q + 1]! * s, z = a[p + 2]! * r + b[q + 2]! * s, w = a[p + 3]! * r + b[q + 3]! * s;
    const n = 1 / Math.sqrt(x * x + y * y + z * z + w * w);
    out[i] = x * n; out[i + 1] = y * n; out[i + 2] = z * n; out[i + 3] = w * n;
    for (let k = 4; k < 7; k++) out[i + k] = a[p + k]! * r + b[q + k]! * t;
  }
}

/** Puts the upper body of one pose on the hips of another. */
function graft(onto: Float32Array, from: Float32Array, arms: number, back: number): void {
  // delta = hips of `onto` * inverse(hips of `from`), keeping only its heading would lose sway, so take it whole.
  const ax = onto[0]!, ay = onto[1]!, az = onto[2]!, aw = onto[3]!;
  const bx = -from[0]!, by = -from[1]!, bz = -from[2]!, bw = from[3]!;
  const x = aw * bx + ax * bw + ay * bz - az * by, y = aw * by - ax * bz + ay * bw + az * bx;
  const z = aw * bz + ax * by - ay * bx + az * bw, w = aw * bw - ax * bx - ay * by - az * bz;
  const torso = arms * back;
  for (let b = NAMES.armsFrom; b < NAMES.legsFrom; b++) {
    const i = b * 7;
    const share = b < NAMES.arms ? torso : arms;
    const px = from[i]!, py = from[i + 1]!, pz = from[i + 2]!, pw = from[i + 3]!;
    let qx = w * px + x * pw + y * pz - z * py, qy = w * py - x * pz + y * pw + z * px, qz = w * pz + x * py - y * px + z * pw, qw = w * pw - x * px - y * py - z * pz;
    const same = qx * onto[i]! + qy * onto[i + 1]! + qz * onto[i + 2]! + qw * onto[i + 3]!;
    const s = same < 0 ? -share : share, r = 1 - share;
    qx = onto[i]! * r + qx * s; qy = onto[i + 1]! * r + qy * s; qz = onto[i + 2]! * r + qz * s; qw = onto[i + 3]! * r + qw * s;
    const n = 1 / Math.sqrt(qx * qx + qy * qy + qz * qz + qw * qw);
    onto[i] = qx * n; onto[i + 1] = qy * n; onto[i + 2] = qz * n; onto[i + 3] = qw * n;
    const dx = from[i + 4]! - from[4]!, dy = from[i + 5]! - from[5]!, dz = from[i + 6]! - from[6]!;
    const tx = 2 * (y * dz - z * dy), ty = 2 * (z * dx - x * dz), tz = 2 * (x * dy - y * dx);
    onto[i + 4] = onto[i + 4]! * r + (onto[4]! + dx + w * tx + y * tz - z * ty) * share;
    onto[i + 5] = onto[i + 5]! * r + (onto[5]! + dy + w * ty + z * tx - x * tz) * share;
    onto[i + 6] = onto[i + 6]! * r + (onto[6]! + dz + w * tz + x * ty - y * tx) * share;
  }
}

const NECK_UP = [NAMES.neck, NAMES.head] as const;
const HEAD_ONLY = [NAMES.head] as const;

/** Turns some bones about one joint: left and right about the upright, then up and down. */
export function turnAbout(pose: Float32Array, joint: number, yaw: number, pitch: number, bones: readonly number[]): void {
  const cy = Math.cos(yaw / 2), sy = Math.sin(yaw / 2), cp = Math.cos(pitch / 2), sp = Math.sin(pitch / 2);
  const x = cy * sp, y = sy * cp, z = -sy * sp, w = cy * cp;
  const o = joint * 7 + 4;
  const ox = pose[o]!, oy = pose[o + 1]!, oz = pose[o + 2]!;
  for (const b of bones) {
    const i = b * 7;
    const px = pose[i]!, py = pose[i + 1]!, pz = pose[i + 2]!, pw = pose[i + 3]!;
    pose[i] = w * px + x * pw + y * pz - z * py;
    pose[i + 1] = w * py - x * pz + y * pw + z * px;
    pose[i + 2] = w * pz + x * py - y * px + z * pw;
    pose[i + 3] = w * pw - x * px - y * py - z * pz;
    const dx = pose[i + 4]! - ox, dy = pose[i + 5]! - oy, dz = pose[i + 6]! - oz;
    const tx = 2 * (y * dz - z * dy), ty = 2 * (z * dx - x * dz), tz = 2 * (x * dy - y * dx);
    pose[i + 4] = ox + dx + w * tx + y * tz - z * ty;
    pose[i + 5] = oy + dy + w * ty + z * tx - x * tz;
    pose[i + 6] = oz + dz + w * tz + x * ty - y * tx;
  }
}

// --- Poses made here: hands that rest somewhere. In every one the person faces +z and their left is +x. ---

type Point = [number, number, number];
const placeOf = (pose: Float32Array, joint: number): Point => [pose[joint * 7 + 4]!, pose[joint * 7 + 5]!, pose[joint * 7 + 6]!];
const minus = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const plus = (a: Point, b: Point, times = 1): Point => [a[0] + b[0] * times, a[1] + b[1] * times, a[2] + b[2] * times];
const unit = (a: Point): Point => {
  const l = Math.hypot(...a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const dot = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Swings bones the short way from one direction to another and puts the first one's joint at `to`. */
function swing(pose: Float32Array, bones: number[], from: Point, towards: Point, to: Point): void {
  const [a, b] = [unit(from), unit(towards)];
  const [x, y, z, w] = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0], 1 + dot(a, b)];
  const n = 1 / (Math.hypot(x, y, z, w) || 1);
  const [qx, qy, qz, qw] = [x * n, y * n, z * n, w * n];
  const old = placeOf(pose, bones[0]!);
  for (const bone of bones) {
    const i = bone * 7;
    const [px, py, pz, pw] = [pose[i]!, pose[i + 1]!, pose[i + 2]!, pose[i + 3]!];
    const d = minus(placeOf(pose, bone), old);
    const t: Point = [2 * (qy * d[2] - qz * d[1]), 2 * (qz * d[0] - qx * d[2]), 2 * (qx * d[1] - qy * d[0])];
    pose.set([
      qw * px + qx * pw + qy * pz - qz * py, qw * py - qx * pz + qy * pw + qz * px, qw * pz + qx * py - qy * px + qz * pw, qw * pw - qx * px - qy * py - qz * pz,
      to[0] + d[0] + qw * t[0] + qy * t[2] - qz * t[1], to[1] + d[1] + qw * t[1] + qz * t[0] - qx * t[2], to[2] + d[2] + qw * t[2] + qx * t[1] - qy * t[0],
    ], i);
  }
}

/** Bends an arm or leg that starts at bone `first` so that its third joint is at `end`, or as near as it reaches, with the middle one pushed towards `out`. Returns the lower half. */
export function limb(pose: Float32Array, first: number, end: Point, out: Point): Point {
  const [root, bend, tip] = [placeOf(pose, first), placeOf(pose, first + 1), placeOf(pose, first + 2)];
  const [long, short] = [Math.hypot(...minus(bend, root)), Math.hypot(...minus(tip, bend))];
  const line = minus(end, root);
  const far = Math.min(Math.max(Math.hypot(...line), Math.abs(long - short) + 0.01), long + short - 0.004);
  const along = unit(line);
  const side = unit(plus(out, along, -dot(out, along)));
  const cos = (long * long + far * far - short * short) / (2 * long * far);
  const middle = plus(plus(root, along, long * cos), side, long * Math.sqrt(Math.max(1 - cos * cos, 0)));
  const lower = minus(plus(root, along, far), middle);
  swing(pose, [first, first + 1, first + 2], minus(bend, root), minus(middle, root), root);
  swing(pose, [first + 1, first + 2], minus(placeOf(pose, first + 2), placeOf(pose, first + 1)), lower, middle);
  return lower;
}

/** Bends an arm so that its wrist is at `wrist`, the elbow points along `elbow` and the fingers along `fingers`. */
function reach(pose: Float32Array, side: 1 | -1, wrist: Point, elbow: Point, fingers: Point): void {
  const upper = side > 0 ? 7 : 11;
  // Fingers lie along the forearm as modelled.
  const forearm = limb(pose, upper, wrist, elbow);
  swing(pose, [upper + 2], forearm, fingers, placeOf(pose, upper + 2));
}

/** Moves somebody who sits to a seat of another height: in a deep chair the feet are further out, the knees up and the back leaning, and the hands stay on the thighs. */
function sink(pose: Float32Array, seat: number): void {
  const old = pose.slice();
  const down = (old[NAMES.leftThigh * 7 + 5]! + old[NAMES.rightThigh * 7 + 5]!) / 2 - FLESH - seat;
  const deep = Math.max(down, 0) / 0.18;
  for (let b = 0; b < BONES; b++) pose[b * 7 + 5]! -= down;
  bow(pose, -0.2 * deep);
  turnAbout(pose, NAMES.neck, 0, 0.16 * deep, NECK_UP);
  for (const [thigh, hand] of [[NAMES.leftThigh, 9], [NAMES.rightThigh, 13]] as const) {
    const [hip, knee] = [placeOf(old, thigh), placeOf(old, thigh + 1)];
    const ankle = placeOf(old, thigh + 2);
    limb(pose, thigh, plus(ankle, [0, 0, 0.12 * deep]), minus(knee, plus(hip, minus(ankle, hip), 0.5)));
    // The foot stays flat, below the ankle.
    const moved = minus(placeOf(pose, thigh + 2), ankle);
    for (const b of [thigh + 2, thigh + 3]) {
      pose.set(old.subarray(b * 7, b * 7 + 4), b * 7);
      pose.set(plus(placeOf(old, b), moved), b * 7 + 4);
    }
    // The hand moves with the piece of thigh below it.
    const palm = placeOf(old, hand);
    const t = Math.min(Math.max((palm[2] - hip[2]) / (knee[2] - hip[2]), 0), 1);
    const wrist = plus(plus(palm, minus(placeOf(pose, thigh), hip), 1 - t), minus(placeOf(pose, thigh + 1), knee), t);
    const [shoulder, elbow] = [placeOf(pose, hand - 2), placeOf(pose, hand - 1)];
    limb(pose, hand - 2, wrist, minus(elbow, plus(shoulder, minus(palm, shoulder), 0.5)));
    pose.set(old.subarray(hand * 7, hand * 7 + 4), hand * 7);
  }
}

/** Lowers the hips behind flat feet, the left one further ahead than the right one. */
export function crouch(pose: Float32Array, down: number, left: number, right: number): void {
  const old = pose.slice();
  for (let b = 0; b < BONES; b++) pose[b * 7 + 5]! -= down;
  for (const [thigh, ahead] of [[NAMES.leftThigh, left], [NAMES.rightThigh, right]] as const) {
    limb(pose, thigh, plus(placeOf(old, thigh + 2), [0, 0, ahead]), [0, 0, 1]);
    for (const b of [thigh + 2, thigh + 3]) {
      pose.set(old.subarray(b * 7, b * 7 + 4), b * 7);
      pose.set(plus(placeOf(old, b), [0, 0, ahead]), b * 7 + 4);
    }
  }
}

/** Rounds the back forward, radians in all. */
function bow(pose: Float32Array, angle: number): void {
  [0.5, 0.3, 0.2].forEach((share, i) => {
    const above = Array.from({ length: NAMES.legsFrom - 1 - i }, (_, k) => k + 1 + i);
    swing(pose, above, [0, 1, 0], [0, Math.cos(angle * share), Math.sin(angle * share)], placeOf(pose, above[0]!));
  });
}

/** Where the hand holds an umbrella, from the joint of the upper chest that carries it. The same as in blender/people/wardrobe.py. */
export const HOLD: Point = [-0.12, 0.06, 0.24];

/** Where a point fixed to a bone is, given from the bone's joint as modelled. */
function carried(pose: Float32Array, bone: number, [vx, vy, vz]: Point): Point {
  const [x, y, z, w] = [pose[bone * 7]!, pose[bone * 7 + 1]!, pose[bone * 7 + 2]!, pose[bone * 7 + 3]!];
  const [tx, ty, tz] = [2 * (y * vz - z * vy), 2 * (z * vx - x * vz), 2 * (x * vy - y * vx)];
  return plus(placeOf(pose, bone), [vx + w * tx + y * tz - z * ty, vy + w * ty + z * tx - x * tz, vz + w * tz + x * ty - y * tx]);
}

const pocket = (pose: Float32Array, side: 1 | -1) => {
  const [, hip] = placeOf(pose, NAMES.pelvis);
  reach(pose, side, [side * 0.185, hip + 0.075, 0.07], [side * 0.55, 0, -1], [side * -0.3, -0.9, 0.12]);
};

const ARMS: { name: ClipName; frames: number; seconds: number; pose: (pose: Float32Array, phase: number) => void }[] = [
  { name: "pockets", frames: 1, seconds: 1, pose: (pose) => (pocket(pose, 1), pocket(pose, -1)) },
  // One hand on the strap of a backpack, the other in a pocket.
  { name: "strap", frames: 1, seconds: 1, pose: (pose) => {
    const [x, y] = placeOf(pose, 7);
    reach(pose, 1, [x * 0.72, y - 0.15, 0.15], [0.6, -1, -0.1], [-0.35, 0.75, 0.1]);
    pocket(pose, -1);
  } },
  // The right hand around the pole of an umbrella, the other in a pocket.
  { name: "umbrella", frames: 1, seconds: 1, pose: (pose) => {
    const fingers = unit([0.55, 0.3, 0.8]);
    reach(pose, -1, plus(carried(pose, 3, HOLD), fingers, -0.08), [-0.6, -1, -0.2], fingers);
    pocket(pose, 1);
  } },
  // Arms on a table, over a book or a screen.
  { name: "desk", frames: 1, seconds: 1, pose: (pose) => {
    bow(pose, 0.2);
    const [, hip] = placeOf(pose, NAMES.pelvis);
    for (const side of [1, -1] as const) reach(pose, side, [side * 0.17, hip + 0.195, 0.33], [side * 0.7, -1, -0.2], [side * -0.45, -0.1, 0.9]);
  } },
  // Bent over a bench with one foot ahead and soft knees, sweeping the snow off it from side to side.
  { name: "brush", frames: 30, seconds: 1.5, pose: (pose, phase) => {
    const [, hip] = placeOf(pose, NAMES.pelvis);
    crouch(pose, 0.17, 0.3, 0.06);
    bow(pose, 1.38 + 0.04 * Math.sin(phase * 4 * Math.PI));
    const sweep = Math.sin(phase * 2 * Math.PI);
    reach(pose, -1, [-0.12 + sweep * 0.18, hip - 0.35 + 0.03 * Math.cos(phase * 2 * Math.PI) ** 2, 0.42], [-0.8, 0.1, -0.6], [sweep * 0.2, -0.8, 0.55]);
    reach(pose, 1, [0.2, hip - 0.16, 0.16], [0.9, 0, -0.5], [0, -0.8, 0.3]);
  } },
];
/** Metres from the seat up to the hip joints. */
export const FLESH = 0.11;
/** Seats a sitting pose is made for, metres, evenly spaced. Between two of them bodies are blended, which is exact to a few millimetres. */
const SEATS = [0.28, 0.35, 0.42, 0.49, 0.56, 0.63, 0.7] as const;
/** Somebody who sits hardly moves, so every fourth recorded frame is enough. */
const SLOW = 4;
/** Frames all of them take for one body. */
const MADE = ARMS.reduce((n, a) => n + a.frames, 0);
