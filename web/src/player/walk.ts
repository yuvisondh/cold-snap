import type { World } from "../world/world";
import type { Pose } from "./figure";
import { Legs, type Ground, type JointAt } from "./legs";
import { LIMBS } from "./leap";
import { Moves, type Moving } from "./moves";
import type { Obstacles } from "./obstacles";
import type { Follow } from "./route";
import { Stand } from "./stand";
import { STAND, TICK, turn, type Footing, type Input, type Walker } from "./walker";

/** Everything about the person that a picture shows, except the turn, which goes the short way round. */
const NUMBERS = [
  "x", "y", "z", "sink", "speed", "stride", "distance", "leanSide", "leanForward", "air", "stumble", "go", "pace", "reachL", "reachR", "dip", "fold", "twist", "look", "rubs", ...LIMBS,
] as const;
type Shot = Record<(typeof NUMBERS)[number] | "heading", number>;
const shot = () => Object.fromEntries([...NUMBERS, "heading"].map((name) => [name, 0])) as Shot;

/**
 * `y` is the top of the snow or the ground, `sink` how deep the feet are in it, `distance` metres covered,
 * `visible` false when the camera is in the way.
 */
export const body: Pose & Moving & Shot & { grounded: boolean; visible: boolean; drawn: boolean } = { ...shot(), grounded: true, visible: true, drawn: false };

const FULL = { speed: 1, sprint: true };

/** Runs the walker at a fixed 60 steps a second and fills in the pictures between. */
export class Walk {
  obstacles: Obstacles | null = null;
  /** The line the person walks along by itself. */
  follow: Follow | null = null;
  private walker: Walker | null = null;
  private stand: Stand | null = null;
  private readonly moves = new Moves();
  private readonly legs = new Legs();
  private owed = 0;
  /** A jump that was asked for and not made yet. On a fast screen there are pictures without a tick. */
  private jump = false;
  /** True while the key is down. One press is one jump, however long it lasts. */
  private pressed = false;
  /** Where the person was last put, and the rooms there were then: the page replaces them once they have loaded. */
  private asked: { x: number; z: number; y?: number } | null = null;
  private rooms: World["indoor"] = null;
  /** Seconds since the feet were last put down. */
  private sincePlanted = 0;
  /** The person after the last two ticks. */
  private before = shot();
  private now = shot();

  constructor(private readonly world: Pick<World, "player" | "paused" | "indoor">) {}

  begin(walker: Walker, obstacles: Obstacles, footing: Footing): void {
    this.stand = new Stand(walker, footing);
    this.walker = walker;
    this.obstacles = obstacles;
    const { x, z, heading } = this.world.player;
    this.move({ x, z, heading });
  }

  /** Puts the person somewhere else. Returns false while the physics is still loading. */
  move({ x, z, heading, y }: { x: number; z: number; heading: number; y?: number }): boolean {
    const { walker } = this;
    if (!walker) return false;
    // A lift is part of the way.
    if (!this.follow?.rode(x, z, y)) this.follow = null;
    walker.place(x, z, heading, y);
    this.asked = { x, z, y };
    this.rooms = this.world.indoor;
    this.arrive();
    return true;
  }

  /** Shows the person at once where they are now, with nothing left of where they were. */
  private arrive(): void {
    this.owed = 0;
    this.stand!.tick();
    this.moves.tick(this.walker!, STAND);
    this.keep();
    this.keep();
    this.show();
  }

  /** Returns true when the person had to be put into a room that has just loaded. */
  update(dt: number, wish: Input): boolean {
    const { walker } = this;
    if (!walker) return false;
    if (this.world.indoor !== this.rooms) {
      this.rooms = this.world.indoor;
      walker.roomsOpened(this.asked);
      if (walker.teleported) return this.arrive(), true;
    }
    const pressed = wish.jump && !this.pressed;
    this.pressed = wish.jump;
    if (this.world.paused) {
      walker.halt();
      this.owed = 0;
      this.jump = false;
    } else {
      this.sincePlanted += dt;
      this.jump ||= pressed;
      for (this.owed += dt; this.owed >= TICK; this.owed -= TICK) {
        const guide = this.follow?.next(walker.x, walker.z, walker.y, walker.indoors);
        if (!guide) this.follow = null;
        const input = { ...(guide ?? wish), jump: this.jump };
        walker.step(input, FULL);
        this.stand!.tick();
        this.moves.tick(walker, input);
        this.keep();
        this.jump = false;
      }
    }
    this.show();
    this.obstacles!.prepare();
    return false;
  }

  /** Finishes the pose made from `body`: call once a picture, after its matrices are in `out` from `at` on. */
  plant({ leanForward, leanSide, drop }: Pick<Ground, "leanForward" | "leanSide" | "drop">, out: Float32Array, at: number, jointAt: JointAt): void {
    const { stand, walker } = this;
    if (!stand) return;
    const { x, y, z, heading, stride, speed, pace, grounded, sink } = body;
    this.legs.plant(out, at, jointAt, {
      x, z, base: y - sink, heading: (heading * Math.PI) / 180, slope: stand.pitch, leanForward, leanSide, drop, stride, pace, walls: walker?.walls, reach: [body.reachL, body.reachR],
      gait: !grounded ? "air" : speed < 0.25 ? "still" : "moving", under: (px, pz, ahead, any) => stand.under(px, pz, ahead, any),
    }, this.sincePlanted);
    this.sincePlanted = 0;
  }

  /** Remembers the person after this tick, and forgets the last but one. */
  private keep(): void {
    [this.before, this.now] = [this.now, this.before];
    const { now } = this;
    const { x, z, heading, speed, stride, distance, leanSide, leanForward, air, stumble, rubs } = this.walker!;
    now.x = x, now.z = z, now.heading = heading, now.speed = speed, now.stride = stride, now.distance = distance;
    now.leanSide = leanSide, now.leanForward = leanForward, now.air = air, now.stumble = stumble, now.rubs = rubs;
    now.y = this.stand!.y + this.stand!.rest;
    now.sink = this.stand!.sink;
    this.moves.read(now);
  }

  /**
   * Copies the person between the last two ticks to `body` and `world.player`. Every number, the turn and the step included:
   * whatever came straight from a tick would stand still in one picture and move twice as far in the next.
   */
  private show(): void {
    const { before, now } = this;
    const { grounded, indoors } = this.walker!;
    const t = this.owed / TICK;
    for (const name of NUMBERS) body[name] = before[name] + (now[name] - before[name]) * t;
    body.heading = (before.heading + turn(before.heading, now.heading) * t + 360) % 360;
    body.grounded = grounded;
    const { x, y, z, heading, speed } = body;
    Object.assign(this.world.player, { x, y, z, heading, speed, indoors });
    body.y += body.sink;
  }
}
