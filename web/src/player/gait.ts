import { BONE, BONES, crouch, limb, mix, turnAbout, type Clip, type ClipName, type Motion, type Pose } from "../crowd/motion";
import type { Limbs } from "./leap";
import { clamp, PACE_LEAN, TOP_SPEED } from "./walker";
import type { body } from "./walk";

/** The visitor's own body: the recorded steps of the people system, and what `moves.ts` adds to them. */

type Body = Pick<typeof body, "x" | "y" | "z" | "heading" | "speed" | "stride" | "leanSide" | "leanForward" | "stumble" | "sink" | "go" | "dip" | "fold" | "twist" | "look" | keyof Limbs>;

/**
 * From a stroll to a sprint. Two neighbours are mixed so that a stride is exactly as long as the player's. "slow" is not among
 * them: a man's is only 1 cm shorter than "walk", so the arms would jump from one to the other in a single picture.
 */
const GAITS: ClipName[] = ["walk", "brisk", "jog", "run"];
const LEGS = [BONE.leftThigh, BONE.rightThigh] as const;
const HIPS = [BONE.pelvis, 14, 15, 16, 17, 18, 19, 20, 21];
const ARMS = [[7, 8, 9], [11, 12, 13]] as const;
const [LEFT_FOREARM, RIGHT_FOREARM] = [[8, 9], [12, 13]];
const NECK = [BONE.neck, BONE.head];
const SPINE = [BONE.spine, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13];

/** Metres that the hips move ahead of the person and back in a stride. */
const SWAY = 0.012;
/** Radians that people lean forward on average, and more for every m/s: 4 degrees at a walk, 8 at a jog and 12 at a sprint. */
const LEAN = [0.02, 0.033] as const;

/** Poses the visitor, frame by frame. */
export class Gait {
  private readonly standing = new Float32Array(BONES * 7);
  private breath = 0;
  /** Metres that the hips of a clip are ahead of the person, and radians that its back leans forward, on average. */
  private readonly means = new Map<Clip, readonly [hips: number, back: number]>();
  private hips = 0;
  private back = 0;
  private still: Clip | null = null;
  private body: Body | null = null;
  private readonly adjusting = (now: Float32Array) => this.adjust(now, this.still!, this.body!);

  constructor(private readonly clips: Pick<Motion, "clip" | "landingOf" | "sample">) {}

  /** `stride` is the metres two steps cover at the current speed. */
  follow(pose: Pose, body: Body, stride: number, dt: number): void {
    const { clips } = this;
    const { sex, height } = pose;
    pose.x = body.x;
    pose.y = body.y - body.sink;
    pose.z = body.z;
    pose.snow = body.sink;
    pose.heading = body.heading;
    pose.leanSide = body.leanSide;
    pose.leanForward = body.leanForward + body.stumble * 0.12;
    pose.drop = body.stumble * 0.05;
    pose.look = -body.look;

    const gaits = GAITS.map((name) => clips.clip(sex, name)).sort((a, b) => a.stride - b.stride);
    let i = gaits.findIndex((g) => g.stride * height > stride);
    if (i < 0) i = gaits.length - 1;
    const [short, long] = [gaits[Math.max(i - 1, 0)]!, gaits[i]!];
    const gap = (long.stride - short.stride) * height;
    const share = gap > 0 ? clamp((stride - short.stride * height) / gap, 0, 1) : 0;
    // Both clips put the same foot down at the same moment.
    pose.clip = long;
    pose.phase = body.stride + clips.landingOf(long);
    pose.before = short;
    pose.beforePhase = body.stride + clips.landingOf(short);
    pose.fade = 1 - share;
    const [one, two] = [this.meansOf(long), this.meansOf(short)];
    this.hips = one[0] * share + two[0] * (1 - share);
    this.back = one[1] * share + two[1] * (1 - share);
    const still = clips.clip(sex, "breathe");
    this.breath += dt / still.seconds;
    this.still = still;
    this.body = body;
    pose.adjust = this.adjusting;
  }

  private meansOf(clip: Clip): readonly [hips: number, back: number] {
    let means = this.means.get(clip);
    if (!means) {
      let [hips, back] = [0, 0];
      const { standing: pose } = this;
      for (let k = 0; k < 16; k++) {
        this.clips.sample(clip, k / 16, pose);
        hips += pose[BONE.pelvis * 7 + 6]! / 16;
        back += Math.atan2(pose[BONE.neck * 7 + 6]! - pose[BONE.spine * 7 + 6]!, pose[BONE.neck * 7 + 5]! - pose[BONE.spine * 7 + 5]!) / 16;
      }
      this.means.set(clip, (means = [hips, back]));
    }
    return means;
  }

  /** Changes the mixed steps into what the body does now: seven numbers for each bone. */
  private adjust(now: Float32Array, still: Clip, body: Body): void {
    const { go, dip, fold, twist } = body;
    // The recorded sprint swings 11 cm forward and back in every stride. Seen by a camera that goes along evenly, that shakes.
    const off = this.hips - now[BONE.pelvis * 7 + 6]!;
    const shift = off - clamp(off, -SWAY, SWAY);
    if (shift) {
      const soles = LEGS.map((thigh) => now.slice((thigh + 2) * 7, (thigh + 4) * 7));
      for (let b = 0; b < BONES; b++) now[b * 7 + 6]! += shift;
      // The feet stay where they were, or they would slide over the ground instead.
      LEGS.forEach((thigh, i) => stretch(now, thigh, soles[i]!));
    }
    // The recorded runners bend far forward, and the whole body leans as well. The eyes stay on the way ahead.
    const up = this.back - LEAN[0] - (LEAN[1] - PACE_LEAN) * Math.min(body.speed, TOP_SPEED);
    turnAbout(now, BONE.spine, 0, -up, SPINE);
    turnAbout(now, BONE.neck, 0, up, NECK);
    if (go < 0.999) {
      this.clips.sample(still, this.breath, this.standing);
      mix(now, 0, this.standing, 0, 1 - go, now);
    }
    // Before the legs are turned: `crouch` bends the knees to the front.
    if (dip > 0.002) crouch(now, dip, 0, 0);
    // The feet go where the person moves to, while the chest may still be turning there.
    if (Math.abs(twist) > 0.01) turnAbout(now, BONE.pelvis, -twist, 0, HIPS);
    if (fold > 0.002) turnAbout(now, BONE.spine, 0, fold, SPINE);
    this.leap(now, body);
  }

  /** What the limbs do in a jump. */
  private leap(now: Float32Array, { bow, spread, thighL, thighR, kneeL, kneeR, ankleL, ankleR, armL, armR, elbowL, elbowR }: Body): void {
    if (Math.abs(bow) > 0.002) {
      turnAbout(now, BONE.spine, 0, bow, SPINE);
      // The eyes stay on the way ahead.
      turnAbout(now, BONE.neck, 0, bow * -0.6, NECK);
    }
    LEGS.forEach((thigh, i) => {
      const [hip, knee, ankle] = i ? [thighR, kneeR, ankleR] : [thighL, kneeL, ankleL];
      if (Math.abs(hip) + Math.abs(knee) + Math.abs(ankle) < 0.002) return;
      turnAbout(now, thigh, 0, -hip, [thigh, thigh + 1, thigh + 2, thigh + 3]);
      // No knee bends the other way.
      turnAbout(now, thigh + 1, 0, Math.max(knee, 0.04 - bent(now, thigh)), [thigh + 1, thigh + 2, thigh + 3]);
      turnAbout(now, thigh + 2, 0, ankle, [thigh + 2, thigh + 3]);
    });
    ARMS.forEach((bones, i) => {
      const [arm, elbow] = i ? [armR, elbowR] : [armL, elbowL];
      if (Math.abs(arm) + Math.abs(elbow) + Math.abs(spread) < 0.002) return;
      turnAbout(now, bones[0], 0, -arm, bones);
      tilt(now, bones[0], i ? -spread : spread, bones);
      turnAbout(now, bones[1], 0, -elbow, i ? RIGHT_FOREARM : LEFT_FOREARM);
    });
  }
}

/** Radians that a knee is bent. */
function bent(now: Float32Array, thigh: number): number {
  const [hip, knee, ankle] = [0, 1, 2].map((k) => (thigh + k) * 7 + 4) as [number, number, number];
  let [cos, long, short] = [0, 0, 0];
  for (let k = 0; k < 3; k++) {
    const [a, b] = [now[knee + k]! - now[hip + k]!, now[ankle + k]! - now[knee + k]!];
    cos += a * b;
    long += a * a;
    short += b * b;
  }
  return Math.acos(clamp(cos / Math.sqrt(long * short), -1, 1));
}

/** Turns some bones about one joint towards the left, above 0, or the right. */
function tilt(now: Float32Array, joint: number, angle: number, bones: readonly number[]): void {
  const [z, w, cos, sin] = [Math.sin(angle / 2), Math.cos(angle / 2), Math.cos(angle), Math.sin(angle)];
  const [ox, oy] = [now[joint * 7 + 4]!, now[joint * 7 + 5]!];
  for (const b of bones) {
    const i = b * 7;
    const [px, py, pz, pw] = [now[i]!, now[i + 1]!, now[i + 2]!, now[i + 3]!];
    now[i] = w * px - z * py;
    now[i + 1] = w * py + z * px;
    now[i + 2] = w * pz + z * pw;
    now[i + 3] = w * pw - z * pz;
    const [dx, dy] = [now[i + 4]! - ox, now[i + 5]! - oy];
    now[i + 4] = ox + cos * dx - sin * dy;
    now[i + 5] = oy + sin * dx + cos * dy;
  }
}

/** Bends a leg so that its foot and toes come to lie as they were. */
function stretch(now: Float32Array, thigh: number, sole: Float32Array): void {
  const ankle = (thigh + 2) * 7;
  limb(now, thigh, [sole[4]!, sole[5]!, sole[6]!], [0, 0, 1]);
  // A leg that does not reach that far takes the foot along.
  const by = [0, 1, 2].map((k) => now[ankle + 4 + k]! - sole[4 + k]!);
  now.set(sole, ankle);
  for (const bone of [ankle, ankle + 7]) for (let k = 0; k < 3; k++) now[bone + 4 + k]! += by[k]!;
}
