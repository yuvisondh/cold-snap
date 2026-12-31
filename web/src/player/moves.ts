import { drawIn, leap, LIMBS, rest, takeUp, windUp, type Limbs } from "./leap";
import { clamp, strideLength, turn, TICK, type Input, type Walker } from "./walker";

/*
 * What the body does on top of the recorded steps: how far it has gone over from standing to walking, how deep the knees
 * bend, what the limbs do in a jump (`leap.ts`), and how the hips and the head turn. Every number is a spring that runs at the
 * walker's 60 steps a second. So no movement begins or ends in one frame, and it looks the same at any frame rate.
 */

/** A number that follows a goal without overshooting, `quick` a second. It keeps its speed when the goal changes. */
export class Spring {
  value = 0;
  rate = 0;

  constructor(private readonly quick: number) {}

  to(goal: number, quick = this.quick): void {
    // Solved exactly, so that a quick spring is as steady as a slow one.
    const off = this.value - goal;
    const pull = this.rate + off * quick;
    const left = Math.exp(-quick * TICK);
    this.value = goal + left * (off + pull * TICK);
    this.rate = left * (this.rate - pull * quick * TICK);
  }

  /** Follows a goal that moves by `rate` a second without falling behind it: only what is left of an earlier movement dies away. */
  along(goal: number, rate: number, quick: number): void {
    this.rate -= rate;
    this.to(goal, quick);
    this.rate += rate;
  }

  set(value: number): void {
    this.value = value;
    this.rate = 0;
  }
}

/** Metres the hips go down before a jump from a stand, and in the last step of a sprint. */
const CROUCH = [0.17, 0.09] as const;
/** Share of the bending that is over when the knees begin to push. */
const DEEP = 0.55;
/** The hips go on down as fast as the body fell, and the knees stop them: at 9 a second that is 4 cm for every m/s. */
const ABSORB = 9;
/** Metres a second at most that they go on: after a deeper fall the knees would come out in front in a single picture. */
const HARDEST = 3.8;
/** Metres that they go down when somebody stops out of a sprint. */
const BRACE = 0.08;
/** Metres that a stride gets shorter in a tick at most: who runs against a wall stops at once, but the legs do not. */
const SHORTEN = 0.1;
/** Metres that knees bend at most. */
const DEEPEST = 0.34;

/** Radians a second at which a joint follows the plan of a jump at most. */
const SWING = 14;
/** How quickly legs, and arms and back, change from one part of a jump to the next, 1/s. Arms are long: quicker looks like a jerk. */
const [LEGS, ARMS] = [24, 13];
const LEGGY = new Set<string>(LIMBS.slice(0, 6));

/** The numbers for one picture. Lengths in metres, turns in radians. */
export interface Moving extends Limbs {
  /** 0 standing, 1 walking or running. */
  go: number;
  /** Metres of a stride. */
  pace: number;
  /** How far each leg reaches down for the ground, 0 to 1. */
  reachL: number;
  reachR: number;
  /** How far the hips are down, and how far the back bends forward for that. */
  dip: number;
  fold: number;
  /** How far the feet go to the right of where the chest faces, and the head looks to the right. */
  twist: number;
  look: number;
}

export class Moves {
  private readonly go = new Spring(15);
  private readonly dip = new Spring(16);
  /** The head is far from the hips: it follows later than they give way. */
  private readonly fold = new Spring(16);
  private readonly twist = new Spring(18);
  private readonly look = new Spring(14);
  private pace = strideLength(0);
  /** How far the left and the right leg reach down for the ground. */
  private readonly reach = [0, 0];
  /** The limbs in a jump, and where they are wanted. */
  private readonly limbs = LIMBS.map(() => new Spring(20));
  private readonly wanted = Object.fromEntries(LIMBS.map((name) => [name, 0])) as Limbs;
  private last = { ...this.wanted };
  /** The part of a jump the body is in. */
  private part = "";
  private goes = 0;
  private landings = 0;
  /** How hard the last landing was, 0 to 1, and how fast the person ran then. */
  private hard = 0;
  private ran = 0;
  /** Seconds since the last landing. */
  private since = 10;

  /** Call after every tick of the walker, with what it was told. */
  tick(walker: Walker, { angle, push }: Input): void {
    const { grounded, bends, speed, run } = walker;
    if (walker.teleported) {
      for (const spring of [this.go, this.dip, this.fold, this.twist, this.look, ...this.limbs]) spring.set(0);
      this.landings = walker.landings;
      this.pace = strideLength(speed);
      return;
    }
    this.since += TICK;
    this.pace += clamp(strideLength(speed) - this.pace, -SHORTEN, SHORTEN);
    if (walker.landings !== this.landings) {
      this.landings = walker.landings;
      this.since = 0;
      this.hard = clamp(walker.impact / 3.4, 0, 1.2);
      this.ran = clamp((speed - 0.8) / 3.2, 0, 1);
      this.dip.rate += Math.min(walker.impact, HARDEST) * (1 - 0.35 * this.ran);
    }
    if (grounded) this.goes = push > 0 && speed > 0.05 ? 1 : clamp(speed / 1.6, 0, 1);
    // Somebody who flew against a wall draws the legs in.
    this.go.to(grounded ? this.goes : Math.min(this.goes, walker.reach));
    // Who brakes hard sits into it.
    const brakes = push > 0 || !grounded ? 0 : BRACE * clamp((speed - 0.8) / 3, 0, 1);
    // Down first, then the legs push: the hips are on their way up already when the feet leave the ground.
    if (bends) this.dip.to(bends < DEEP ? CROUCH[0] + (CROUCH[1] - CROUCH[0]) * run : 0, bends < DEEP ? 45 : 24);
    else this.dip.to(brakes, grounded ? ABSORB : 26);
    if (this.dip.value > DEEPEST) this.dip.set(DEEPEST);
    // Who stands still would fall over backwards otherwise. A runner stays upright.
    this.fold.to(clamp(this.dip.value * (1.6 - run), 0, 0.45));
    // The leg that lands first is there when the body is. Whoever jumped on the spot lands on both.
    const near = grounded ? 0 : clamp((walker.flight - 0.55) / 0.45, 0, 1), first = near * near * (3 - 2 * near), second = first * (1 - run);
    [this.reach[0], this.reach[1]] = walker.leftLeads ? [first, second] : [second, first];
    const { wanted, last } = this;
    let part = "rest";
    if (bends && bends < DEEP) windUp(run, walker.swing, wanted), (part = "bend");
    else if (bends) {
      leap(0, run, walker.reach, walker.leftLeads, wanted), (part = "leap");
      // The toes are still on the ground.
      wanted.ankleL *= 0.3, wanted.ankleR *= 0.3;
    }
    else if (!grounded) leap(walker.flight, run, walker.reach, walker.leftLeads, wanted), drawIn(walker.flight, walker.tight * run, wanted), (part = "leap");
    else if (this.since < 0.14) takeUp(this.ran, this.hard, wanted), (part = "land");
    else rest(wanted);
    wanted.spread *= walker.spread;
    LIMBS.forEach((name, i) => {
      const quick = (LEGGY.has(name) ? LEGS : ARMS) * (part === "rest" ? 0.6 : 1);
      this.limbs[i]!.along(wanted[name], part === this.part ? clamp((wanted[name] - last[name]) / TICK, -SWING, SWING) : 0, quick);
      last[name] = wanted[name];
    });
    this.part = part;
    this.twist.to((walker.aside * Math.PI) / 180);
    this.look.to(push > 0 ? (clamp(turn(walker.heading, (angle * 360) / 256), -70, 70) * Math.PI) / 180 * 0.8 : 0);
  }

  /** Writes the numbers as they are after this tick. */
  read(into: Moving): void {
    into.go = clamp(this.go.value, 0, 1);
    into.pace = this.pace;
    [into.reachL, into.reachR] = this.reach as [number, number];
    into.dip = Math.max(this.dip.value, -0.03);
    into.fold = this.fold.value;
    into.twist = this.twist.value;
    into.look = this.look.value;
    LIMBS.forEach((name, i) => (into[name] = this.limbs[i]!.value));
  }
}
