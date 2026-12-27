/*
 * Puts the feet of a finished pose on uneven ground. While a foot swings it is already known where it will land, so it
 * goes there in one movement: a little further or shorter, so that it stands on one tread and not across an edge, and
 * tilted on a slope. Then it stays there until it is lifted. Knees bend to match, and the hips come down when a leg
 * would be too short. Works on the matrices that crowd/motion.ts writes: three rows of four for each bone, in metres.
 */

type Point = [number, number, number];
/** Where a joint of the pose is now. */
export type JointAt = (bone: number, into: Point) => Point;

export interface Ground {
  /** Where the person is, and the height the pose was made for: that of their soles on level ground. */
  x: number;
  z: number;
  base: number;
  /** Compass radians of the way they face, and metres up for each metre that way. */
  heading: number;
  slope: number;
  /** Strides made: a whole number when the left foot lands, .5 when the right one does. `pace` is the metres of one. */
  stride: number;
  pace: number;
  /** Radians the whole pose was tipped forward and to the right about the point below it, and metres it was lowered. */
  leanForward: number;
  leanSide: number;
  drop: number;
  /** "still" with both feet down, "air" in a jump. */
  gait: "still" | "moving" | "air";
  /** Height of a sole that stands at a point `ahead` metres before the person. With `any` also where nobody would step, such as below a ledge. */
  under(x: number, z: number, ahead: number, any?: boolean): number;
}

const BONES = 22;
/** First bone of each leg: thigh, shin, foot and toes follow each other. */
const LEGS = [14, 18];
/** Heights of the joints of a foot that stands, and the distance between them. */
const [BALL, ANKLE, FOOT] = [0.005, 0.1, 0.14];
/** From the ankle back to the heel and forward to the tip. */
const [HEEL, TIP] = [-0.06, FOOT + 0.08];
/** Metres that a foot is put further or shorter to stand well, nearest first. */
const SHIFTS = [0, 0.02, -0.02, 0.04, -0.04, 0.06, -0.06, 0.08, -0.08, 0.1, -0.1, 0.12, -0.12, 0.14, -0.14, 0.16, -0.16];
/** A foot keeps the place it was meant for while that is within these metres of where the pose has it. */
const REACH = 0.22;
/** Share of a stride from the moment that counts as landing, with the leg stretched out ahead, until the foot is down. */
const TOUCH = 0.1;
/** Metres a second that a foot is lifted at most when it would touch the edge of a step. */
const CLIMB = 3;
/** A leg is never stretched further than this share of its length. */
const STRETCH = 0.998;
/** Sine of the steepest angle of a foot on its toes. */
const STEEP = 0.92;
/** Metres that a heel and the hips give way when a leg is too short. */
const [TOES, SQUAT] = [0.09, 0.16];
/** The same for a foot that lands ahead: down from a ledge the knee behind bends until it is there. */
const DEEP = 0.34;
/** How quickly a change of plan is worked off, 1/s, and the hips give way: later than this the foot would be off the ground. */
const [QUICK, GIVE] = [16, 22];

/** Where a foot stands: height of the sole below the ankle, metres moved, and metres up for each metre to its tip. */
interface Hold { y: number; dx: number; dz: number; tilt: number }

const KEYS = ["y", "dx", "dz", "tilt"] as const;
const hold = (): Hold => ({ y: 0, dx: 0, dz: 0, tilt: 0 });

interface Foot {
  now: Hold; from: Hold; to: Hold;
  /** What is left of earlier plans: the foot follows its plan exactly, and only a change of plan is smoothed. */
  rest: Hold;
  down: boolean; air: boolean;
  /** True once it was seen to stand still. */
  set: boolean;
  /** Metres that the ankle comes to stand beside the person, and further ahead than expected, at the moment of landing. */
  beside: number; more: number;
  /** Metres that the ankle is up because the leg is too short, with the ball of the foot still down. */
  toes: number;
  /** Share of the stride that was left when the foot was lifted. */
  left: number;
  /** Where `to` was looked for, and how far ahead that was then. */
  x: number; z: number; ahead: number;
}

const foot = (beside: number): Foot => ({
  now: hold(), from: hold(), to: hold(), rest: hold(), down: true, air: false, set: false, beside, more: 0, toes: 0, left: 0.4, x: NaN, z: NaN, ahead: 0,
});

/** Metres from the person at a whole stride to where the ankle comes to stand, for the metres of two steps. */
const landing = (pace: number): number => 0.46 + clamp((pace - 2.5) / 0.84, 0, 1.2) * 0.26;

export class Legs {
  private readonly feet = [foot(-0.07), foot(0.07)];
  private x = NaN;
  private z = NaN;
  /** Metres the hips are down. */
  private drop = 0;
  private readonly hips: Point[] = [[0, 0, 0], [0, 0, 0]];
  private readonly knees: Point[] = [[0, 0, 0], [0, 0, 0]];
  private readonly ankles: Point[] = [[0, 0, 0], [0, 0, 0]];
  /** The ankles as they would be without the lean. */
  private readonly upright: Point[] = [[0, 0, 0], [0, 0, 0]];
  private readonly balls: Point[] = [[0, 0, 0], [0, 0, 0]];
  private readonly wanted = hold();
  private readonly planned = hold();

  /** Changes one pose in `out`. Call once a frame, `dt` seconds after the last time. */
  plant(out: Float32Array, at: number, jointAt: JointAt, ground: Ground, dt: number): void {
    const { hips, knees, ankles, upright, balls, feet } = this;
    const [ex, ez] = [Math.sin(ground.heading), -Math.cos(ground.heading)];
    const fresh = !(Math.hypot(ground.x - this.x, ground.z - this.z) < 1);
    [this.x, this.z] = [ground.x, ground.z];
    let need = 0;
    let any = Math.abs(ground.leanForward) + Math.abs(ground.leanSide) + ground.drop > 0.002;
    LEGS.forEach((leg, i) => {
      const hip = jointAt(leg, hips[i]!), knee = jointAt(leg + 1, knees[i]!), ankle = jointAt(leg + 2, ankles[i]!);
      // A body leans from its hips. A foot that leaned with it would be in the ground ahead and in the air behind.
      if (any) for (const bone of [2, 3]) straighten(out, at + (leg + bone) * 12, ground, ex, ez);
      const flat = jointAt(leg + 2, upright[i]!);
      const ball = jointAt(leg + 3, balls[i]!);
      const foot = feet[i]!, { now } = foot;
      this.step(foot, i, ground, ex, ez, flat, ball, fresh, dt);
      const length = (distance(hip, knee) + distance(knee, ankle)) * STRETCH;
      /** Metres that the leg is too short when the heel is up by so much. */
      const lacks = (heel: number) => {
        const { on, up } = lifted(flat, ball, now.tilt, heel, ex, ez);
        const away = Math.hypot(hip[0] - flat[0] - now.dx - ex * on, hip[2] - flat[2] - now.dz - ez * on);
        return Math.max(hip[1] - flat[1] - now.y - up + ground.base - Math.sqrt(Math.max(length * length - away * away, 0)), 0);
      };
      // The foot behind goes up on its toes before the hips come down.
      const ahead = (flat[0] - ground.x) * ex + (flat[2] - ground.z) * ez;
      const behind = foot.down && ahead < 0;
      foot.toes = Math.max(behind ? Math.min(lacks(0), TOES) : 0, fresh ? 0 : foot.toes * Math.exp(-QUICK * dt));
      need = Math.max(need, Math.min(lacks(foot.toes), SQUAT + (DEEP - SQUAT) * clamp(1 + ahead / 0.25, 0, 1)));
    });
    this.drop += (need - this.drop) * (fresh ? 1 : 1 - Math.exp(-(need > this.drop ? GIVE : QUICK) * dt));
    const drop = this.drop > 0.001 ? this.drop : 0;
    any ||= feet.some(({ now }) => Math.abs(now.y - ground.base) + Math.abs(now.dx) + Math.abs(now.dz) + Math.abs(now.tilt) > 0.002);
    if (!any && !drop) return;
    if (drop > 0) for (let b = 0; b < BONES; b++) out[at + b * 12 + 7]! -= drop;
    LEGS.forEach((leg, i) => {
      const { now, toes } = feet[i]!;
      const flat = upright[i]!;
      const { on, up, angle } = lifted(flat, balls[i]!, now.tilt, toes, ex, ez);
      const to: Point = [flat[0] + now.dx + ex * on, flat[1] + now.y + up - ground.base, flat[2] + now.dz + ez * on];
      bend(out, at + leg * 12, hips[i]!, knees[i]!, ankles[i]!, drop, flat, balls[i]!, to, angle, Math.atan(now.tilt), ex, ez);
    });
  }

  /** Moves the hold of one foot on to this frame. */
  private step(foot: Foot, i: number, ground: Ground, ex: number, ez: number, ankle: Point, ball: Point, fresh: boolean, dt: number): void {
    const { now, from, to, rest } = foot;
    const { wanted, planned } = this;
    const low = Math.min(ball[1] - ground.base - BALL, ankle[1] - ground.base - ANKLE);
    const here = (ankle[0] - ground.x) * ex + (ankle[2] - ground.z) * ez;
    const air = ground.gait === "air";
    let least = -Infinity;
    /** Where the plan has the foot now. */
    let plan = (into: Hold) => void Object.assign(into, to);
    // Left the ground, or came back to it: go on from here.
    let turned = air !== foot.air;
    foot.air = air;
    if (air) {
      foot.down = foot.set = false;
      foot.x = NaN;
      Object.assign(to, { y: ground.base, dx: 0, dz: 0, tilt: 0 });
      Object.assign(from, to);
    } else if (ground.gait === "still" || fresh) {
      foot.down = true;
      turned = this.look(foot, ankle[0], ankle[2], ground, ex, ez, here) || turned;
    } else {
      const strides = ground.stride + i / 2 - TOUCH;
      const since = strides - Math.floor(strides);
      // Once lifted it is in the air until the next step, even where it passes low over the ground.
      const down = since < 0.05 || (foot.down && low < 0.025 && since < 0.65);
      const left = 1 - since;
      if (!down && foot.down) {
        foot.left = left;
        foot.x = NaN;
        foot.set = false;
        Object.assign(from, now);
        Object.assign(to, now);
        for (const key of KEYS) rest[key] = 0;
      }
      if (!down) {
        // Up early, down late.
        const t = clamp(1 - left / foot.left, 0, 1);
        const share = smooth(t);
        // While the body still has far to go up or down, the foot does not run ahead of it. The rest comes after it landed.
        const along = ground.base + ground.slope * here;
        plan = (into) => {
          const lift = to.y > from.y ? smooth(t * 2) : smooth(t * 1.7 - 0.7);
          into.y = along + held(from.y + (to.y - from.y) * lift - along, to.y < from.y);
          for (const key of ["dx", "dz", "tilt"] as const) into[key] = from[key] + (to[key] - from[key]) * share;
        };
        plan(planned);
        const ahead = (left - TOUCH) * ground.pace + landing(ground.pace) + foot.more;
        this.look(foot, ground.x + ex * ahead - ez * foot.beside, ground.z + ez * ahead + ex * foot.beside, ground, ex, ez, ahead, t > 0.45);
        plan(wanted);
        for (const key of KEYS) rest[key] += planned[key] - wanted[key];
        // Over the edge of a step and not through it: the tip begins to rise shortly before.
        const top = Math.max(from.y, to.y + Math.max(to.tilt, 0) * TIP) + 0.02;
        for (const d of [0.06, 0.13]) {
          const tip = ground.under(ball[0] + now.dx + ex * d, ball[2] + now.dz + ez * d, here + FOOT + d, true);
          if (tip < top) least = Math.max(least, tip - Math.max(low, 0));
        }
        least = Math.min(least, now.y + CLIMB * dt);
      } else if (!Number.isFinite(foot.x)) turned = this.look(foot, ankle[0], ankle[2], ground, ex, ez, here) || turned;
      else if (since > 0.03 && since < 0.25 && low < 0.015 && ball[1] - ground.base - BALL < 0.02 && ankle[1] - ground.base - ANKLE < 0.02) {
        // It stands. This is where this person puts a foot at this speed.
        foot.more = here + (since + TOUCH) * ground.pace - landing(ground.pace);
        foot.beside = (ankle[0] - ground.x) * -ez + (ankle[2] - ground.z) * ex;
        if (!foot.set) turned = foot.set = true;
        // It stays there, unless that turns out to be the air beyond a ledge.
        if (Math.abs(ground.under(foot.x + to.dx, foot.z + to.dz, Math.max(here, foot.ahead)) - to.y) > 0.1) foot.x = NaN;
        if (!this.stay(foot, ankle[0], ankle[2], here)) turned = this.look(foot, ankle[0], ankle[2], ground, ex, ez, here) || turned;
      }
      turned ||= down && !foot.down;
      foot.down = down;
    }
    plan(wanted);
    const fades = Math.exp(-QUICK * dt);
    for (const key of KEYS) {
      if (fresh) rest[key] = 0;
      else if (turned) rest[key] = now[key] - wanted[key];
      rest[key] *= fades;
      now[key] = wanted[key] + rest[key];
    }
    // Lifted over an edge it comes down again as after any other change of plan.
    const over = Math.max(least - now.y, 0);
    now.y += over;
    rest.y += over;
  }

  /** Leaves the hold where it is in the world although the pose has the ankle elsewhere, if that is not too far. */
  private stay(foot: Foot, x: number, z: number, ahead: number): boolean {
    const [dx, dz] = [foot.to.dx + foot.x - x, foot.to.dz + foot.z - z];
    if (!(Math.hypot(dx, dz) < REACH)) return false;
    Object.assign(foot.to, { dx, dz });
    [foot.x, foot.z, foot.ahead] = [x, z, ahead];
    return true;
  }

  /**
   * Looks for the best hold for a foot whose ankle would come to a point, unless that is known. Tells whether it looked.
   * `late` in a step the foot does not turn to another tread any more.
   */
  private look(foot: Foot, x: number, z: number, ground: Ground, ex: number, ez: number, ahead: number, late = false): boolean {
    if (Math.hypot(x - foot.x, z - foot.z) < 0.03 && Math.abs(ahead - foot.ahead) < 0.4) return false;
    if (late && this.stay(foot, x, z, ahead)) return true;
    [foot.x, foot.z, foot.ahead] = [x, z, ahead];
    let best = Infinity;
    for (const shift of SHIFTS) {
      const level = (d: number) => ground.under(x + ex * (shift + d), z + ez * (shift + d), ahead + shift + d);
      const [heel, mid, ball, tip] = [level(HEEL), level(0), level(FOOT), level(TIP)];
      const tilt = (ball - mid) / FOOT;
      // How far heel and tip are from the line through the foot, and how steep that is.
      const rough = Math.abs(mid + tilt * HEEL - heel) + Math.abs(mid + tilt * TIP - tip) + Math.max(Math.abs(tilt) - 0.6, 0) * 0.3;
      const cost = rough + Math.abs(shift) * 0.1;
      if (cost < best - 1e-6) {
        best = cost;
        const steep = clamp(tilt, -0.6, 0.6);
        // What the foot cannot follow it stands on.
        const y = Math.max(mid, ball - steep * FOOT);
        Object.assign(foot.to, { y, dx: ex * shift, dz: ez * shift, tilt: steep });
      }
      if (rough < 0.012) break;
    }
    return true;
  }
}

/**
 * Lifts the heel of a foot that stands on a slope of `tilt` by `heel` metres, and turns it about its ball, as far as a foot
 * goes: how far on and up the ankle comes, and the radians that the foot of the pose is turned up.
 */
function lifted(ankle: Point, ball: Point, tilt: number, heel: number, ex: number, ez: number): { on: number; up: number; angle: number } {
  const [x, y, z] = minus(ball, ankle);
  const [long, pitch] = [Math.hypot(x, y, z), Math.atan2(y, x * ex + z * ez)];
  const from = pitch + Math.atan(tilt);
  const to = heel > 0 ? Math.min(Math.asin(Math.max(Math.sin(from) - heel / long, -STEEP)), from) : from;
  return { on: long * (Math.cos(from) - Math.cos(to)), up: long * (Math.sin(from) - Math.sin(to)), angle: to - pitch };
}

/**
 * Brings one ankle to `to` while its hip goes down by `drop`: the knee keeps its side, and both bones their length.
 * `ankle` is the end of the shin before, and `foot` and `ball` where the foot already is. The foot turns up by `angle`
 * and its toes by `toes`, both in radians.
 */
function bend(out: Float32Array, at: number, hip: Point, knee: Point, ankle: Point, drop: number, foot: Point, ball: Point, to: Point, angle: number, toes: number, ex: number, ez: number): void {
  const thigh = distance(hip, knee), shin = distance(knee, ankle);
  const newHip: Point = [hip[0], hip[1] - drop, hip[2]];
  let newAnkle = to;
  const axis = unit(minus(newAnkle, newHip));
  const far = clamp(distance(newHip, newAnkle), Math.abs(thigh - shin) + 0.15, thigh + shin - 1e-4);
  // Out of reach, for a moment: the foot stays on the leg.
  newAnkle = [newHip[0] + axis[0] * far, newHip[1] + axis[1] * far, newHip[2] + axis[2] * far];
  // The side the knee points to: where it was, or ahead when the leg was straight.
  let side = across(minus(knee, hip), unit(minus(ankle, hip)));
  if (Math.hypot(...side) < 0.01) side = [ex, 0, ez];
  side = unit(across(side, axis));
  const along = (thigh * thigh - shin * shin + far * far) / (2 * far);
  const off = Math.sqrt(Math.max(thigh * thigh - along * along, 0));
  const newKnee: Point = [newHip[0] + axis[0] * along + side[0] * off, newHip[1] + axis[1] * along + side[1] * off, newHip[2] + axis[2] * along + side[2] * off];
  // Everything has already gone down with the hips.
  turn(out, at, newHip, newHip, unit(minus(knee, hip)), unit(minus(newKnee, newHip)));
  turn(out, at + 12, [knee[0], knee[1] - drop, knee[2]], newKnee, unit(minus(ankle, knee)), unit(minus(newAnkle, newKnee)));
  const old: Point = [foot[0], foot[1] - drop, foot[2]];
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  turn(out, at + 24, old, newAnkle, [ex, 0, ez], [ex * cos, sin, ez * cos]);
  // The toes go where the ball of the foot is now, and stay flat on the ground when the heel is up.
  const [x, y, z] = minus(ball, foot);
  const ahead = x * ex + z * ez, more = ahead * cos - y * sin - ahead;
  const newBall: Point = [newAnkle[0] + x + ex * more, newAnkle[1] + ahead * sin + y * cos, newAnkle[2] + z + ez * more];
  turn(out, at + 36, [ball[0], ball[1] - drop, ball[2]], newBall, [ex, 0, ez], [ex * Math.cos(toes), Math.sin(toes), ez * Math.cos(toes)]);
}

/** Turns a bone about a point so that direction `a` becomes `b`, and brings that point to `to`. */
function turn(out: Float32Array, at: number, from: Point, to: Point, a: Point, b: Point): void {
  const [x, y, z] = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const c = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const k = 1 / (1 + c);
  const r = [c + x * x * k, x * y * k - z, x * z * k + y, x * y * k + z, c + y * y * k, y * z * k - x, x * z * k - y, y * z * k + x, c + z * z * k];
  for (let col = 0; col < 4; col++) {
    const place = col === 3;
    const px = out[at + col]! - (place ? from[0] : 0), py = out[at + 4 + col]! - (place ? from[1] : 0), pz = out[at + 8 + col]! - (place ? from[2] : 0);
    for (let row = 0; row < 3; row++) out[at + row * 4 + col] = r[row * 3]! * px + r[row * 3 + 1]! * py + r[row * 3 + 2]! * pz + (place ? to[row]! : 0);
  }
}

/** Takes the lean and the lowering of the whole pose out of one bone again. See the end of `write` in crowd/motion.ts. */
function straighten(out: Float32Array, at: number, { x, z, base, leanForward, leanSide, drop }: Ground, ex: number, ez: number): void {
  const [cf, sf, cs, ss] = [Math.cos(leanForward), Math.sin(leanForward), Math.cos(leanSide), Math.sin(leanSide)];
  for (let col = 0; col < 4; col++) {
    const place = col === 3;
    const px = out[at + col]! - (place ? x : 0), py = out[at + 4 + col]! - (place ? base : 0), pz = out[at + 8 + col]! - (place ? z : 0);
    const [ahead, left] = [px * ex + pz * ez, px * ez - pz * ex];
    const up = cf * py + sf * ahead, on = cf * ahead - sf * py;
    const over = cs * left + ss * up;
    out[at + col] = over * ez + on * ex + (place ? x : 0);
    out[at + 4 + col] = cs * up - ss * left + (place ? base + drop : 0);
    out[at + 8 + col] = on * ez - over * ex + (place ? z : 0);
  }
}

const minus = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const distance = (a: Point, b: Point): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const unit = (a: Point): Point => {
  const n = 1 / (Math.hypot(a[0], a[1], a[2]) || 1);
  return [a[0] * n, a[1] * n, a[2] * n];
};
/** What is left of `a` across the unit direction `b`. */
const across = (a: Point, b: Point): Point => {
  const d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  return [a[0] - b[0] * d, a[1] - b[1] * d, a[2] - b[2] * d];
};
/** Metres of a foot above or below the body's way: as they are up to a point, and never past a limit. A foot left behind on a ledge comes down with the body. */
const held = (y: number, falls: boolean): number => {
  const [free, most] = y < 0 ? [0.3, 0.5] : falls ? [0.12, 0.2] : [0.2, 0.34];
  return Math.abs(y) < free ? y : Math.sign(y) * (free + (most - free) * Math.tanh((Math.abs(y) - free) / (most - free)));
};
const clamp = (value: number, low: number, high: number): number => Math.min(Math.max(value, low), high);
const smooth = (t: number): number => {
  const s = clamp(t, 0, 1);
  return s * s * (3 - 2 * s);
};
