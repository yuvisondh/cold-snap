import { CAMPUS } from "../world/world";
import type { Obstacles } from "./obstacles";
import { FEW, LOOKS, MANY, Search } from "./put";

/** Size of a person. The sweep shape floats above low steps, so curbs and stairs never catch it. */
// Kept out of obstacles.ts, which brings the large physics engine with it and is loaded later.
export const PERSON = { radius: 0.28, height: 1.75, step: 0.35 };

/** Seconds per step of the simulation. */
export const TICK = 1 / 60;
/** Metres per second for walk, jog and sprint on clear, dry, flat ground. Agreed with the game module. */
export const PACE = [1.6, 3.8, 5.8] as const;
/** Nobody moves faster than this on foot, even downhill. */
export const TOP_SPEED = 6.2;
/** Radians that the whole body leans forward for every m/s, from the feet up. */
export const PACE_LEAN = 0.022;

/** What the person wants during one tick. Small whole numbers, so a recording is short and exact. */
export interface Input {
  /** Direction to move, as a compass direction in 256ths of a turn: 0 north, 64 east. */
  angle: number;
  /** How far the stick is pushed, 0 to 15. */
  push: number;
  /** 0 walk, 1 jog, 2 sprint. */
  pace: 0 | 1 | 2;
  jump: boolean;
}

export const STAND: Input = { angle: 0, push: 0, pace: 1, jump: false };

/** What the ground is like. All in metres and 0 to 1. */
/** The middle of a vehicle, metres, m/s and compass degrees. */
export interface Vehicle { x: number; y: number; z: number; heading: number; length: number; width: number; speed: number }
/** An indoor wall and the height of its foot at both ends. */
export interface RoomWall { x1: number; z1: number; y1: number; x2: number; z2: number; y2: number }

export interface Footing {
  /** The ground with everything on it that carries a person, ploughed heaps included. */
  heightAt(x: number, z: number): number;
  /** How much of that height is a ploughed heap. Steep as they are, people climb over them. */
  heapAt?(x: number, z: number): number;
  /** The indoor wall across the straight way between two points, for somebody whose feet are at height y, or null. */
  wallBetween?(x1: number, z1: number, x2: number, z2: number, y: number): RoomWall | null;
  /** The indoor walls within `reach` metres, for somebody whose feet are at height y. */
  wallsNear?(x: number, z: number, y: number, reach: number): RoomWall[];
  /** The ground as surveyed. The drawn one has a trench under the stones of the tracks. */
  surveyAt?(x: number, z: number): number;
  /** Depth of loose snow. */
  snowAt(x: number, z: number): number;
  /** 0 good grip, 1 polished ice. */
  slipAt(x: number, z: number): number;
  /**
   * Floor of a modelled interior near feet at height y, or null outside one. While there is one it is
   * the only floor: the terrain, decks and City walls do not count, so tunnels and upper floors work.
   */
  floorAt(x: number, z: number, y: number): number | null;
  /** Cars and buses. The person walks round a standing one and steps out of the way of a moving one. */
  traffic?(): readonly Vehicle[];
  /** Whether somebody outside every modelled interior is still under a roof. */
  roofedAt(x: number, z: number): boolean;
  /** Whether somebody who stands here at height y would be in or below a building, not on top of it. */
  coveredAt?(x: number, y: number, z: number): boolean;
  /** Open ground before the nearest doors. */
  doorsNear?(x: number, z: number): { x: number; z: number }[];
}

/** One side of a wall. */
export interface Side { x: number; z: number; at: number }
const noWall = (): Side => ({ x: 0, z: 0, at: -Infinity });

/** Set by the game: how fast the person can go (0 to 1) and whether they can sprint. */
export interface Limits {
  speed: number;
  sprint: boolean;
}

/** Metres a second upwards that a jump begins with: from a stand, and more for every m/s of a run-up. */
const [JUMP, RUN_UP] = [2.95, 0.045];
const GRAVITY = 10.5;
/** Metres above the feet that stay free in a jump indoors, for hair, a hat and the lamps over stairs, and how far ahead a head can lean. */
const [HEADROOM, LEANS] = [2, 0.45];
/** Ticks that both knees bend and push for a jump on the spot. */
const CROUCH = 7;
/**
 * Whoever moves pushes off with one leg, while that one is on the ground: between these shares of a stride after its footfall,
 * at a walk and at a sprint. The step they are in is made quicker for that, at most by `HURRY` or so, and takes at least and at
 * most so many ticks.
 */
const PUSHES = [[0.1, 0.44], [0.12, 0.38]] as const;
const HURRY = 1.25;
const LAST_STEP = [3, 8] as const;
/** Metres ahead that arms and legs look out for a wall. */
const ARM = 1.3;
/** Metres that something pushes the body aside in a tick when it slides along a wall. */
const RUB = 0.0003;
/** Metres beside them in which a wall is kept in mind that somebody rubbed along. */
const BESIDE = 0.6;
/** Ticks after a landing until the arms hang down again. */
const ARMS_OUT = 24;
/** Places looked at on the way to where a jump will end. */
const GUESSES = 4;
/** Share of a stride from the moment a leg is stretched out furthest ahead, which counts as its footfall, until it carries. */
const TOUCH = 0.13;
/** A push that starts, a push that slows down: how quickly it closes the gap to the wanted speed, 1/s, at most how strongly, m/s2, and how fast it grows, m/s3. */
const PUSH = { quick: 16, most: 10.5, grows: 240 };
const BRAKE = { quick: 20, most: 12.5, grows: 240 };
/** Share of that somebody has in the air. */
const AIRBORNE = 0.25;
/** How quickly the chest turns to where the person wants to go, 1/s, and the fastest it turns, degrees a second. */
const TURN = 13;
const SPIN = 620;
/** The same in the air, where there is nothing to push against. */
const FLOATING = { turn: 5, spin: 200 };
/** Somebody faster than this, in m/s, who wants to go back first brakes, half turned, and then turns round. */
const PIVOT = 2;
const HALF_TURNED = 35;
/** Feet stay on the ground over drops up to this, so stairs and slopes do not turn into little falls. */
const SNAP = 0.4;
const EDGE = 4;
/** Somebody outdoors is stopped by the walls of rooms whose floor is at most this far above the feet. The lowest passage below one has 1.28 m. */
const ABOVE = 1.2;
/** `floorAt` finds a floor up to 0.4 m above the feet and 1 m below them. This often it is asked again further down for somebody in the air. */
const LEVELS = 6;

// Rounded, because Math.sin may differ in its last digit between browsers and runs must match.
const round = (v: number) => Math.round(v * 1e6) / 1e6;
const EAST = Array.from({ length: 256 }, (_, i) => round(Math.sin((i / 256) * 2 * Math.PI)));
const SOUTH = Array.from({ length: 256 }, (_, i) => -round(Math.cos((i / 256) * 2 * Math.PI)));

/**
 * One person on foot, 60 steps a second. The same start and the same inputs give the same path.
 *
 * Rapier decides what blocks the body: walls, posts, furniture. The height of the feet comes from
 * `heightAt` and from decks underfoot, so nobody can fall through the ground.
 */
export class Walker {
  x = 0;
  y = 0;
  z = 0;
  vx = 0;
  vy = 0;
  vz = 0;
  /** Compass degrees the chest faces. */
  heading = 0;
  speed = 0;
  indoors = false;
  grounded = true;
  /** Seconds since the feet left the ground. */
  air = 0;
  /** 1 at the moment of slipping or landing hard, back to 0 in about a second. */
  stumble = 0;
  /** Metres covered, and strides made: a whole number when the left foot lands, .5 for the right. */
  distance = 0;
  stride = 0;
  /** Radians the body leans to the right and forward, from the feet up. */
  leanSide = 0;
  leanForward = 0;
  /** Degrees the feet go to the right of where the chest faces. */
  aside = 0;
  /** From 0 to 1 while the knees bend and push for a jump, and 0 again when the feet have left the ground. */
  bends = 0;
  /** How much of a run the last jump began with, 0 to 1, and the leg that swings ahead in it and comes down first. */
  run = 0;
  leftLeads = false;
  /** How far through the air somebody is, 0 to 1, and how large a movement there is time and room for. */
  flight = 0;
  reach = 1;
  /** 0 in a jump with room ahead, 1 right before a wall: the legs are drawn in. */
  tight = 0;
  /** From 0 to 1 while something stops the body or makes it slide along. The chest turns that way by itself then. */
  rubs = 0;
  /** Shares of a full swing that the arms have room for behind and beside the body. */
  swing = 1;
  spread = 1;
  /**
   * The walls right ahead and where the body rubbed along one, and in a jump behind, left and right: a wall is where
   * x * wall.x + z * wall.z = wall.at, and more than that is before it.
   */
  readonly walls: readonly [Side, Side, Side, Side, Side] = [noWall(), noWall(), noWall(), noWall(), noWall()];
  /** Jumps and falls that ended, and how fast the last one hit the ground. */
  landings = 0;
  impact = 0;
  /** True for one tick after being placed somewhere, or rescued from more than 1.5 m away. */
  teleported = false;
  /** Called when a foot lands: how hard (0 to 1.5) and which one. */
  onFoot: (strength: number, left: boolean) => void = () => {};

  private jumpAsked = 0;
  private slope = 0;
  private sinceSlip = 10;
  /** Metres to a wall ahead, as far as arms and legs reach. */
  private free = Infinity;
  /** Whether the person is on or above a piece of furniture. */
  private raised = false;
  /** Where the person got stuck in the air, and for how many ticks they have been in the air without falling. */
  private readonly perch = { x: NaN, y: 0, z: 0 };
  private hangs = 0;
  /** Ticks that the arms are still out from the last jump. */
  private arms = 0;
  /** Ticks until the feet leave the ground, how many there were, and the `stride` at which they do. */
  private wind = 0;
  private winds = 1;
  private leaves = 0;
  /** Strides that the legs were behind at a landing that came early. They catch up in the next step. */
  private late = 0;
  /** What the velocity and the heading change by, in m/s2 and degrees a second, and the same for the lean. */
  private ax = 0;
  private az = 0;
  private turning = 0;
  private tipSide = 0;
  private tipForward = 0;
  /** Seconds the person has been standing. */
  private stood = 10;
  /** The `stride` at which a jump from here would end. */
  private lands = 0;
  /** The doorway that somebody goes to round its leaf, the direction they had asked for, and ticks since. */
  private door: { x: number; z: number; wish: number; ticks: number } | null = null;
  private ticks = 0;
  private safe = { x: 0, y: 0, z: 0 };
  /** Where the person was put down last. */
  private put = { x: 0, z: 0 };
  private readonly moved = { x: 0, y: 0, z: 0 };

  constructor(private readonly obstacles: Obstacles, private readonly footing: Footing) {}

  /** Puts the person on the nearest free spot. `y` picks a deck close to that height instead of the ground. */
  place(x: number, z: number, heading = this.heading, y?: number): void {
    x = clamp(x, CAMPUS.minX + EDGE, CAMPUS.maxX - EDGE);
    z = clamp(z, CAMPUS.minZ + EDGE, CAMPUS.maxZ - EDGE);
    this.obstacles.reset();
    this.obstacles.finish(x, z);
    const spot = this.freeSpot(x, z, y);
    [this.x, this.z] = spot;
    this.obstacles.finish(this.x, this.z);
    this.y = this.standAt(this.x, this.z, spot[2]);
    this.vx = this.vy = this.vz = this.speed = this.stumble = this.air = 0;
    this.leanSide = this.leanForward = this.slope = this.jumpAsked = this.ticks = 0;
    this.sinceSlip = 10;
    this.ax = this.az = this.turning = this.tipSide = this.tipForward = this.wind = this.aside = this.impact = 0;
    this.bends = this.flight = this.late = this.rubs = 0;
    this.free = Infinity;
    this.raised = false;
    this.perch.x = NaN;
    this.door = null;
    this.hangs = 0;
    for (const wall of this.walls) wall.at = -Infinity;
    this.stood = 10;
    this.grounded = true;
    this.heading = heading;
    this.lookAround();
    this.safe = { x: this.x, y: this.y, z: this.z };
    this.put = { x: this.x, z: this.z };
    this.teleported = true;
  }

  /**
   * Call when the rooms are there, which can be after the person. Who was meant to be in a building that had no floors yet stands
   * before its door, or on the ground under or above them. `asked` is where they were meant to be.
   */
  roomsOpened(asked: { x: number; z: number; y?: number } | null): void {
    const { floorAt } = this.footing;
    const { x, y, z } = this;
    this.teleported = false;
    const stayed = asked && Math.hypot(this.put.x - x, this.put.z - z) < 1 ? asked : null;
    if (floorAt(x, z, y) !== null && (!stayed || Math.hypot(stayed.x - x, stayed.z - z) < 1)) return this.lookAround();
    // Whoever has walked on is only lifted when a floor cuts through them.
    const floor = (stayed && floorAt(stayed.x, stayed.z, stayed.y ?? this.standAt(stayed.x, stayed.z))) ?? floorAt(x, z, y + 1.3);
    if (floor !== null) this.place(stayed?.x ?? x, stayed?.z ?? z, this.heading, floor);
  }

  /** Stops at once, for countdowns and full panels. */
  halt(): void {
    this.vx = this.vz = this.ax = this.az = this.speed = this.turning = 0;
  }

  step(input: Input, limits: Limits): void {
    this.teleported = false;
    this.obstacles.settle(this.x, this.z);
    const snow = this.indoors ? 0 : this.footing.snowAt(this.x, this.z);
    const slip = this.indoors ? 0 : this.footing.slipAt(this.x, this.z);
    this.stumble = Math.max(0, this.stumble - TICK / 0.8);
    this.sinceSlip += TICK;

    this.steer(this.throughDoor(input), limits, snow, slip);
    this.jumpAsked = input.jump ? 0.12 : this.jumpAsked - TICK;
    if (this.jumpAsked > 0 && this.air < 0.1 && this.vy <= 0 && !this.wind) {
      this.bend();
      this.jumpAsked = 0;
    }
    // Who runs over an edge in the last step leaves it there.
    if (this.wind && (--this.wind === 0 || this.air > 0)) this.takeOff();
    this.bends = this.wind ? 1 - this.wind / this.winds : 0;
    if (!this.grounded) this.vy -= GRAVITY * TICK;
    this.move();
    if (!this.obstacles.indoors) for (const vehicle of this.footing.traffic?.() ?? []) this.avoid(vehicle);
    this.obstacles.follow(this.x, this.y, this.z);
    this.lookAround();
    this.arms = this.wind || !this.grounded ? ARMS_OUT : Math.max(this.arms - 1, 0);
    if (this.speed > 0.05 || this.arms) this.feel();

    if (this.speed > 4.3 && slip > 0.55 && this.sinceSlip > 4 && this.grounded && lucky(this.x, this.z)) {
      this.stumble = 1;
      this.sinceSlip = 0;
      this.vx *= 0.75;
      this.vz *= 0.75;
    }
    if (++this.ticks % 20 === 0) this.stayFree();
  }

  /** The way of somebody whom the leaf of a door stops: round it and into the doorway, not faster than at a jog. */
  private throughDoor(input: Input): Input {
    const wish = input.angle & 255;
    const { x, y, z, door } = this;
    const turned = door ? Math.abs(((wish - door.wish + 384) & 255) - 128) : 0;
    if (door && (!input.push || turned > 18 || ++door.ticks > 90 || Math.hypot(door.x - x, door.z - z) < 0.4)) this.door = null;
    const round = input.push ? this.obstacles.roundLeaf(x, y, z, EAST[wish]!, SOUTH[wish]!) : null;
    if (round?.door) this.door = { ...round.door, wish: this.door?.wish ?? wish, ticks: 0 };
    if (!round && !this.door) return input;
    const [dx, dz] = round ? [round.x, round.z] : [this.door!.x - x, this.door!.z - z];
    return { ...input, pace: input.pace && 1, angle: Math.round((Math.atan2(dx, -dz) / (2 * Math.PI)) * 256) & 255 };
  }

  /** Turns the wish into velocity: quick to answer on dry ground, sliding on ice, slower in snow and uphill. */
  private steer({ angle, push, pace }: Input, limits: Limits, snow: number, slip: number): void {
    const chosen = pace === 2 && !limits.sprint ? 1 : pace;
    let wanted = PACE[chosen] * (push / 15) * clamp(limits.speed, 0, 1);
    wanted *= 1 - Math.min(0.4, snow * 1.4);
    wanted *= this.slope > 0 ? 1 / (1 + 1.2 * this.slope) : 1 + Math.min(0.06, -0.4 * this.slope);
    wanted *= 1 - 0.45 * this.stumble;
    wanted = Math.min(wanted, TOP_SPEED);

    const [ex, ez] = [EAST[angle & 255]!, SOUTH[angle & 255]!];
    const grip = this.grounded ? (1 - 0.75 * slip) * (1 - 0.4 * this.stumble) : AIRBORNE;
    const { quick, most, grows } = wanted < Math.sqrt(this.vx * this.vx + this.vz * this.vz) - 0.01 ? BRAKE : PUSH;
    // A spring that never overshoots pulls the velocity to the wanted one. Legs give it only so much force, and not at once.
    let gx = (quick * quick * (ex * wanted - this.vx) - 2 * quick * this.ax) * TICK;
    let gz = (quick * quick * (ez * wanted - this.vz) - 2 * quick * this.az) * TICK;
    const change = Math.sqrt(gx * gx + gz * gz);
    if (change > grows * TICK) [gx, gz] = [(gx / change) * grows * TICK, (gz / change) * grows * TICK];
    this.ax += gx;
    this.az += gz;
    const force = Math.sqrt(this.ax * this.ax + this.az * this.az);
    if (force > most * grip) [this.ax, this.az] = [(this.ax / force) * most * grip, (this.az / force) * most * grip];
    this.vx += this.ax * TICK;
    this.vz += this.az * TICK;
    if (!push && this.vx * this.vx + this.vz * this.vz < 0.0009) this.vx = this.vz = this.ax = this.az = 0;

    this.face(push > 0 ? (angle & 255) * (360 / 256) : null);

    // Leaning is only for show, but it needs the acceleration known here.
    const angles = (this.heading * Math.PI) / 180;
    const [fx, fz] = [Math.sin(angles), -Math.cos(angles)];
    const pull = this.grounded ? 1 / 9.81 : 0;
    const side = (this.az * fx - this.ax * fz) * pull;
    const forward = (this.ax * fx + this.az * fz) * pull;
    const speed = Math.sqrt(this.vx * this.vx + this.vz * this.vz);
    this.tipSide += (144 * (clamp(side * 0.5, -0.28, 0.28) - this.leanSide) - 24 * this.tipSide) * TICK;
    this.leanSide += this.tipSide * TICK;
    this.tipForward += (144 * (clamp(forward * 0.18 + speed * PACE_LEAN, -0.2, 0.3) - this.leanForward) - 24 * this.tipForward) * TICK;
    this.leanForward += this.tipForward * TICK;
  }

  /** Begins a jump. */
  private bend(): void {
    const { speed, stride } = this;
    this.arms = ARMS_OUT;
    this.feel();
    this.reach = this.room();
    this.run = clamp((speed - 0.8) / 3.2, 0, 1);
    this.wind = CROUCH;
    this.leaves = stride;
    if (speed > 1) {
      const rate = (TICK * speed) / strideLength(speed);
      const [first, last] = [0, 1].map((i) => PUSHES[0][i]! + (PUSHES[1][i]! - PUSHES[0][i]!) * this.run) as [number, number];
      const soon = stride + LAST_STEP[0] * rate;
      const since = ((soon * 2) % 1) / 2;
      // Later than that the leg behind is in the air already, and the next one has to come down first.
      this.leaves = since >= first && since <= last ? soon : soon - since + first + (since > last ? 0.5 : 0);
      this.wind = clamp(Math.ceil((this.leaves - stride) / (rate * HURRY)), ...LAST_STEP);
    }
    this.winds = this.wind;
    this.leftLeads = Math.floor(this.leaves * 2) % 2 === 1;
  }

  private takeOff(): void {
    // Who runs up a slope is on the way up already.
    this.vy = JUMP + (RUN_UP + clamp(this.slope, 0, 0.5) * 0.7) * this.speed;
    this.grounded = false;
    if (this.run) this.stride = this.leaves;
    this.lands = Math.floor(this.leaves * 2) / 2 + 0.5 + TOUCH;
    this.onFoot(0.9, !this.leftLeads);
  }

  /** Turns the chest towards a compass direction, or lets a turn run out. */
  private face(wish: number | null): void {
    const speed = Math.sqrt(this.vx * this.vx + this.vz * this.vz);
    const way = speed > 0.05 ? (Math.atan2(this.vx, -this.vz) * 180) / Math.PI : this.heading;
    let aim = wish ?? this.heading;
    if (wish !== null && speed > PIVOT) {
      const back = turn(way, wish);
      // Straight back both sides are as good: stay with the one the turn began on.
      const side = Math.abs(back) > 170 && this.turning ? Math.sign(this.turning) : Math.sign(back);
      if (Math.abs(back) > 100) aim = way + side * HALF_TURNED;
    }
    // Along a wall one looks where one goes, and not into it.
    aim += turn(aim, way) * this.rubs * clamp((speed - 0.3) / 0.5, 0, 1);
    let gap = turn(this.heading, aim);
    // Half way round both ways are equally long: go on the way it turns already.
    if (Math.abs(gap) > 150 && gap * this.turning < 0) gap += 360 * Math.sign(this.turning);
    const [quick, most] = this.grounded ? [TURN, SPIN] : [FLOATING.turn, FLOATING.spin];
    this.turning = clamp(this.turning + (quick * quick * gap - 2 * quick * this.turning) * TICK, -most, most);
    this.heading = (this.heading + this.turning * TICK + 360) % 360;
    const aside = speed > 0.3 ? clamp(turn(this.heading, way), -60, 60) * Math.min(speed, 1) : 0;
    this.aside += (aside - this.aside) * 0.25;
  }

  private move(): void {
    const { obstacles, moved } = this;
    let dx = this.vx * TICK;
    let dz = this.vz * TICK;
    const wantedStep = Math.sqrt(dx * dx + dz * dz);
    if (wantedStep > 0 && this.tooSteep(dx, dz)) [dx, dz] = this.alongSlope(dx, dz);
    obstacles.sweep(this.x, this.y, this.z, dx, this.grounded ? 0 : this.vy * TICK, dz, moved);
    if (!this.grounded && this.vy < 0 && moved.y > this.vy * TICK * 0.5) this.slipOff(dx, dz);
    if ((moved.x || moved.z) && this.tooSteep(moved.x, moved.z)) moved.x = moved.z = 0;

    const fromX = this.x;
    const fromZ = this.z;
    const fromY = this.y;
    if (!obstacles.indoors) this.keepOut();
    // Rapier stops a body before a wall. Where that fails, at the sill of a door or in a gap, nobody steps across one either.
    if (this.crosses(moved.x, moved.z)) {
      if (!this.crosses(moved.x, 0)) moved.z = 0;
      else if (!this.crosses(0, moved.z)) moved.x = 0;
      else moved.x = moved.z = 0;
    }
    this.x = clamp(this.x + moved.x, CAMPUS.minX + EDGE, CAMPUS.maxX - EDGE);
    this.z = clamp(this.z + moved.z, CAMPUS.minZ + EDGE, CAMPUS.maxZ - EDGE);
    let y = this.y + moved.y;
    if (!this.grounded && obstacles.indoors) {
      // The sweep only keeps the brow out of a ceiling, and the one over stairs comes down on a head that leans ahead.
      const angle = (this.heading * Math.PI) / 180;
      const over = [0, 0.5, 1].map((d) => {
        const [x, z] = [this.x + Math.sin(angle) * LEANS * d, this.z - Math.cos(angle) * LEANS * d];
        return this.footing.wallBetween?.(this.x, this.z, x, z, y) ? Infinity : Math.min(obstacles.ceilingOver(x, y + 1.2, z) - HEADROOM, obstacles.belowBar(x, y, z));
      });
      const most = Math.min(...over);
      if (y > most) [y, this.vy] = [most, Math.min(this.vy, 0)];
    }
    const room = this.roomBelow(this.x, this.z, y);
    let floor = this.floorUnder(this.x, this.z, y, SNAP, room);
    this.raised = room !== null && floor > room;
    if (Math.abs(this.x - this.perch.x) + Math.abs(this.z - this.perch.z) < 0.03) floor = Math.max(floor, this.perch.y);

    if (!this.grounded && this.vy > 0 && floor >= y && moved.y > this.vy * TICK * 0.5) {
      // On the way up over a step: a foot brushes it, and the jump goes on from there.
      this.y = floor;
      this.air += TICK;
    } else if (this.grounded ? floor >= y - SNAP : floor >= y) {
      if (!this.grounded) this.land(wantedStep / TICK);
      this.y = floor;
      this.vy = 0;
      this.air = 0;
      this.grounded = true;
    } else {
      this.y = y;
      const stopped = Math.abs(moved.y) < Math.abs(this.vy) * TICK * 0.5;
      // Between a table and a wall there may be no room to come down: after a moment one stands where one is.
      this.hangs = stopped && this.vy < 0 ? this.hangs + 1 : 0;
      if (this.hangs > 6) Object.assign(this.perch, { x: this.x, y, z: this.z });
      // Bumping the head ends the jump, and who hangs on an edge does not fall faster and faster.
      if (stopped) this.vy = this.vy > 0 ? 0 : moved.y / TICK;
      this.grounded = false;
      this.air += TICK;
    }

    const stepX = this.x - fromX;
    const stepZ = this.z - fromZ;
    const step = Math.sqrt(stepX * stepX + stepZ * stepZ);
    // Running into something takes the speed away, sliding along it keeps the rest.
    const [ox, oz] = [stepX - this.vx * TICK, stepZ - this.vz * TICK];
    const off = Math.sqrt(ox * ox + oz * oz);
    if (off > RUB) Object.assign(this.walls[1], { x: ox / off, z: oz / off, at: -1e6 });
    // It lets go of the body for a tick now and then, and for longer in the air.
    if (this.grounded || off > RUB) this.rubs += (Number(off > RUB) - this.rubs) * (off > RUB ? 0.25 : 0.06);
    if (step < wantedStep * 0.98) {
      this.vx = stepX / TICK;
      this.vz = stepZ / TICK;
      this.ax = this.az = 0;
    }
    this.speed = step / TICK;
    if (this.grounded && step > 0.002) this.slope += (clamp((this.y - fromY) / step, -1, 1) - this.slope) * 0.08;
    this.count(step, floor);
  }

  /**
   * Somebody who comes down on the edge of a thing slides off it by their weight, but not while they push on towards it: then they
   * would run along it in the air. So the push that way does not count until they are past the edge.
   */
  private slipOff(dx: number, dz: number): void {
    const { obstacles, moved, x, y, z } = this;
    const fall = this.vy * TICK;
    obstacles.sweep(x, y, z, 0, fall, 0, moved);
    const aside = Math.sqrt(moved.x * moved.x + moved.z * moved.z);
    const into = aside > 1e-5 ? Math.min((dx * moved.x + dz * moved.z) / aside, 0) / aside : 0;
    obstacles.sweep(x, y, z, dx - moved.x * into, fall, dz - moved.z * into, moved);
  }

  /**
   * Stops a body outdoors before the walls of rooms, which only count for the physics once somebody is inside. A room can reach
   * out of the City's building, and a doorway cut into the City's wall is wider than the door in the wall of the room behind it.
   * It never pushes: whoever is closer to a wall than a body has room, after a jump on the map for example, can walk away from it.
   */
  private keepOut(): void {
    const { moved, x, y, z } = this;
    const walls = this.footing.wallsNear?.(x + moved.x, z + moved.z, y, PERSON.radius).filter((wall) => this.stops(wall));
    if (!walls?.length) return;
    const rooms = walls.map((wall) => Math.min(offWall(wall, x, z).away, PERSON.radius));
    let [toX, toZ] = [x + moved.x, z + moved.z];
    const hold = () => walls.forEach((wall, i) => {
      const { dx, dz, away } = offWall(wall, toX, toZ);
      if (away >= rooms[i]! || away < 1e-6) return;
      toX += dx * (rooms[i]! / away - 1);
      toZ += dz * (rooms[i]! / away - 1);
    });
    hold();
    this.obstacles.sweep(x, y, z, toX - x, this.grounded ? 0 : moved.y, toZ - z, moved);
    // Between a wall of the City and one of a room there may be no space for a body.
    if (walls.some((wall, i) => offWall(wall, x + moved.x, z + moved.z).away < rooms[i]! - 0.001)) moved.x = moved.z = 0;
    // The physics rounds. Without this last hair's breadth somebody could creep in there while a key is held.
    [toX, toZ] = [x + moved.x, z + moved.z];
    hold();
    [moved.x, moved.z] = [toX - x, toZ - z];
  }

  private stops(wall: RoomWall): boolean {
    return this.obstacles.indoors || inTheWay(wall, this.y);
  }

  private crosses(dx: number, dz: number): boolean {
    const wall = this.footing.wallBetween?.(this.x, this.z, this.x + dx, this.z + dz, this.y);
    return !!wall && this.stops(wall);
  }

  /** Whether the ground rises too much for a step this way: more than 0.35 m, or steeper than about 48 degrees. */
  private tooSteep(dx: number, dz: number): boolean {
    const length = Math.sqrt(dx * dx + dz * dz);
    const reach = 1 + 0.25 / length;
    return this.tooHigh(this.x + dx, this.z + dz) || this.tooHigh(this.x + dx * reach, this.z + dz * reach);
  }

  /** Leaves the outline of a vehicle, at most 12 cm a tick, which is faster than anybody runs into it. */
  private avoid({ x, y, z, heading, length, width, speed }: Vehicle): void {
    const [dx, dz] = [this.x - x, this.z - z];
    const reach = length / 2 + PERSON.radius;
    if (Math.abs(dx) > reach + 1 || Math.abs(dz) > reach + 1 || Math.abs(this.y - y) > 3) return;
    const angle = Math.round((heading / 360) * 256) & 255;
    const [fx, fz] = [EAST[angle]!, SOUTH[angle]!];
    const ahead = dx * fx + dz * fz;
    const beside = dz * fx - dx * fz;
    const inAhead = reach - Math.abs(ahead);
    const inBeside = width / 2 + PERSON.radius - Math.abs(beside);
    if (inAhead <= 0 || inBeside <= 0) return;
    // Aside when it is moving, or it would shove the person along the road.
    const aside = speed > 0.8 || inBeside < inAhead;
    const sign = (aside ? beside : ahead) < 0 ? -1 : 1;
    const [nx, nz] = aside ? [-fz * sign, fx * sign] : [fx * sign, fz * sign];
    const out = Math.min(aside ? inBeside : inAhead, 0.12);
    this.obstacles.sweep(this.x, this.y, this.z, nx * out, 0, nz * out, this.moved);
    this.x += this.moved.x;
    this.z += this.moved.z;
    const into = Math.min(0, this.vx * nx + this.vz * nz);
    this.vx -= into * nx;
    this.vz -= into * nz;
  }

  private tooHigh(x: number, z: number): boolean {
    const { footing } = this;
    return footing.heightAt(x, z) - (footing.heapAt?.(x, z) ?? 0) > this.y + PERSON.step && footing.floorAt(x, z, this.y) === null;
  }

  /** Slides along a slope or ledge that is too steep to climb. */
  private alongSlope(dx: number, dz: number): [number, number] {
    const { heightAt } = this.footing;
    const x = this.x + dx;
    const z = this.z + dz;
    const gx = heightAt(x + 0.25, z) - heightAt(x - 0.25, z);
    const gz = heightAt(x, z + 0.25) - heightAt(x, z - 0.25);
    const size = gx * gx + gz * gz;
    const into = size > 0 ? (dx * gx + dz * gz) / size : 0;
    if (into <= 0) return [0, 0];
    const sx = dx - gx * into;
    const sz = dz - gz * into;
    return Math.abs(sx) + Math.abs(sz) > 1e-6 && !this.tooSteep(sx, sz) ? [sx, sz] : [0, 0];
  }

  /**
   * The floor of the room under the feet, or null outside one. Somebody who jumps down a staircase or stands on a bin is further
   * above the floor than `floorAt` looks, and still inside: without this the walls would let them through until they land.
   * But who jumps out of a door, over a basement that reaches out below the ground, is outside. Below a roof it is the well of a staircase.
   */
  private roomBelow(x: number, z: number, y: number): number | null {
    const { floorAt, heightAt, coveredAt } = this.footing;
    let floor = floorAt(x, z, y);
    if (floor !== null || (this.grounded && !this.raised) || !this.obstacles.indoors) return floor;
    for (let i = 1; floor === null && i <= LEVELS; i++) floor = floorAt(x, z, y - i * 1.3);
    const ground = heightAt(x, z);
    return floor !== null && floor < ground && ground < y + PERSON.step && coveredAt?.(x, y, z) === false ? null : floor;
  }

  /** What the feet come to stand on: the floor of the room or the ground, or something on it, at most `depth` below them. */
  private floorUnder(x: number, z: number, y: number, depth: number, room = this.roomBelow(x, z, y)): number {
    return Math.max(room ?? this.footing.heightAt(x, z), this.obstacles.deckUnder(x, y, z, depth, room !== null));
  }

  /** Updates what depends on being inside. */
  private lookAround(): void {
    const inside = this.roomBelow(this.x, this.z, this.y) !== null;
    this.obstacles.indoors = inside;
    this.indoors = inside || this.footing.roofedAt(this.x, this.z);
  }

  private land(speed: number): void {
    const fall = -this.vy;
    if (fall > 5) this.stumble = Math.min(1, fall / 9);
    this.landings++;
    this.flight = 0;
    this.impact = fall;
    // A runner comes down on the next foot, somebody who stood on both.
    const left = Math.floor(this.lands * 2) % 2 === 0;
    if (speed > 1) this.late = this.lands - this.stride;
    this.onFoot(Math.min(1.5, 0.5 + fall / 6), left);
  }

  private count(step: number, floor: number): void {
    this.distance += step;
    if (!this.grounded) return this.fly(floor);
    // From standing the first step is one that is half made: a foot leaves the ground at once.
    if (this.speed < 0.05) this.stood += TICK;
    else {
      if (this.stood > 0.3) this.stride = Math.ceil(this.stride * 2) / 2 + 0.2;
      this.stood = 0;
    }
    const before = Math.floor(this.stride * 2);
    // The last step before a jump ends on the leg that pushes.
    this.stride += this.wind && this.run ? (this.leaves - this.stride) / (this.wind + 1) : step / strideLength(this.speed);
    this.stride += this.late * 0.25;
    this.late *= 0.75;
    const now = Math.floor(this.stride * 2);
    if (now !== before) this.onFoot(0.35 + this.speed * 0.13, now % 2 === 0);
    if (this.wind) return;
    // Somebody who runs off a ledge goes on in the step they are in.
    this.lands = Math.floor(this.stride * 2 + 0.3) / 2 + 0.5 + TOUCH;
    this.leftLeads = Math.floor(this.lands * 2) % 2 === 0;
    this.run = clamp((this.speed - 0.8) / 3.2, 0, 1);
  }

  /** Feels for walls: in the direction of the chest, and where the body last rubbed along one. In a jump the arms go out to all sides. */
  private feel(): void {
    const { x, y, z, obstacles, walls: [ahead, beside, behind, left, right] } = this;
    const angle = (this.heading * Math.PI) / 180;
    const [ex, ez] = [Math.sin(angle), -Math.cos(angle)];
    /** With `flat` only a wall that faces the body: behind the corner of a door frame there is room again. */
    const find = (wall: Side, dx: number, dz: number, max: number, flat = false) => {
      let hit = obstacles.wallTowards(x, y + 0.9, z, dx, dz, max);
      if (hit && flat && hit.x * dx + hit.z * dz > -0.95) hit = null;
      // The ball has 0.2 m. It touches a wall that stands at an angle with its side.
      if (hit) Object.assign(wall, { x: hit.x, z: hit.z, at: (x + dx * hit.far) * hit.x + (z + dz * hit.far) * hit.z - 0.2 });
      else wall.at = -Infinity;
      if (!hit) return Infinity;
      // Along a wall there is more room than for a ball: legs are thinner.
      const facing = Math.max(-hit.x * dx - hit.z * dz, 0.1);
      return hit.far + 0.2 + 0.12 * (1 / facing - 1);
    };
    this.free = find(ahead, ex, ez, ARM);
    if (beside.at > -Infinity) find(beside, -beside.x, -beside.z, BESIDE);
    if (this.arms) {
      this.swing = clamp((find(behind, -ex, -ez, BESIDE, true) - 0.3) / 0.4, 0.15, 1);
      this.spread = clamp((Math.min(find(left, ez, -ex, BESIDE, true), find(right, -ez, ex, BESIDE, true)) - 0.3) / 0.35, 0.15, 1);
    } else behind.at = left.at = right.at = -Infinity;
  }

  /** Share of a full swing that arms and legs have room for before the next wall. */
  private room(): number {
    return clamp((this.free - 0.55) / 0.75, 0.15, 1);
  }

  /** Works out when the feet will touch the ground again. The legs go on to the next footfall and are there when the ground is. */
  private fly(floor: number): void {
    const { x, y, z, vy } = this;
    let { vx, vz } = this;
    // Whoever flies against a wall goes on along it, and does not come down on what is in it.
    for (const wall of this.walls) {
      const into = vx * wall.x + vz * wall.z;
      if (into >= 0 || x * wall.x + z * wall.z - wall.at > PERSON.radius + 0.1) continue;
      vx -= into * wall.x;
      vz -= into * wall.z;
    }
    const until = (level: number) => (vy + Math.sqrt(Math.max(vy * vy + 2 * GRAVITY * (y - level), 0))) / GRAVITY;
    let left = until(Math.min(floor, y));
    // On the way there it may be higher or lower than here: on stairs, off a ledge, up a bank.
    const most = y + PERSON.step + (vy > 0 ? (vy * vy) / (2 * GRAVITY) : 0);
    for (let k = 1; k <= GUESSES; k++) {
      const t = (left * k) / GUESSES;
      const [toX, toZ] = [x + vx * t, z + vz * t];
      const there = this.floorUnder(toX, toZ, y, 1.5);
      // On the way up a foot only brushes the edge of a step.
      if (there > most || vy > GRAVITY * t) continue;
      if (there >= y + (vy - (GRAVITY / 2) * t) * t) {
        left = Math.min(until(there), t);
        break;
      }
      if (k === GUESSES) left = until(there);
    }
    // A bumped head makes the way short all of a sudden, the legs still need their time.
    this.flight = clamp(this.air / Math.max(this.air + left, TICK), this.flight, Math.min(this.flight + 0.08, 1));
    this.stride += Math.min((this.lands - this.stride) * Math.min(TICK / Math.max(left, TICK), 1), 0.05);
    // None swings far in a little drop.
    const reach = clamp((this.air + left) / 0.5, 0, 1.1) * this.room();
    this.tight = clamp((1 - this.room()) / 0.85, 0, 1);
    this.reach = this.air > 2 * TICK ? this.reach + (reach - this.reach) * 0.2 : reach;
  }

  /** Remembers good ground, and gets the person out if they are ever stuck in something or below the ground. */
  private stayFree(): void {
    const ground = this.footing.heightAt(this.x, this.z);
    const lost = !Number.isFinite(this.x + this.y + this.z) || (this.y < ground - 0.5 && !this.obstacles.indoors);
    if (!lost && !this.obstacles.blocked(this.x, this.y, this.z)) {
      if (this.grounded) this.safe = { x: this.x, y: this.y, z: this.z };
      return;
    }
    const from = { x: this.x, z: this.z };
    const { x, y, z } = this.safe;
    this.place(x, z, this.heading, y);
    // A small nudge is not worth telling the game about.
    this.teleported = !(Math.hypot(this.x - from.x, this.z - from.z) < 1.5);
  }

  /** Where someone put down here would stand. */
  private standAt(x: number, z: number, y?: number): number {
    const ground = this.footing.heightAt(x, z);
    for (const guess of y === undefined ? [ground, ground + 1.3, ground + 2.6] : [y]) {
      const floor = this.footing.floorAt(x, z, guess);
      if (floor !== null) return floor;
    }
    const survey = this.footing.surveyAt?.(x, z) ?? ground;
    const over = y === undefined && survey > ground + 2 ? this.obstacles.deckUnder(x, survey + 0.3, z, 1) : -Infinity;
    // `deckUnder` begins to look a step up, and what it begins in seems to be exactly that high. The stones of the tracks end in the
    // next step. What goes on, such as a box of road salt, is something to be inside of.
    const from = y ?? ground, inside = (deck: number, steps: number) => deck > from + PERSON.step * steps - 0.01;
    let deck = this.obstacles.deckUnder(x, from, z, 1);
    if (inside(deck, 1)) deck = this.obstacles.deckUnder(x, from + PERSON.step, z, 1);
    return Math.max(ground, inside(deck, 2) ? from : deck, over);
  }

  /**
   * The nearest place to stand for somebody meant to be here. Whoever belongs in a room is only put behind its wall when there is
   * no place in it. Whoever belongs outdoors stays there, on the same level and with a way out, or else comes to the nearest door.
   * `y` is passed on for `standAt`.
   */
  private freeSpot(x: number, z: number, y?: number): [x: number, z: number, y?: number] {
    const { footing, obstacles } = this;
    const level = this.standAt(x, z, y);
    if (footing.floorAt(x, z, level) === null) {
      let left = LOOKS;
      const search = (px: number, pz: number, from?: number, many = MANY) => {
        const most = Math.min(left, many);
        const looking = new Search(obstacles, footing, px, pz, most);
        const place = looking.nearest(this.standAt(px, pz, from), (nx, nz) => this.standAt(nx, nz, from), from !== undefined);
        left -= most - looking.left;
        return place ?? (looking.unsure(this.standAt(px, pz, from)) ? ([px, pz] as [number, number]) : null);
      };
      const place = search(x, z, y);
      if (place) return [...place, y];
      // Up on a bridge nobody gets away: below it then.
      const ground = footing.heightAt(x, z);
      const below = level > ground + PERSON.step ? search(x, z, ground) : null;
      if (below) return [...below, ground];
      for (const door of footing.doorsNear?.(x, z) ?? []) {
        if (left <= 0) break;
        const before = search(door.x, door.z, undefined, FEW);
        if (before) return before;
      }
      obstacles.finish(x, z);
    }
    for (const sameRoom of footing.floorAt(x, z, level) === null ? [false] : [true, false]) {
      for (let ring = 0; ring <= 24; ring++) {
        for (let i = 0; i < (ring ? 12 : 1); i++) {
          const px = x + EAST[Math.floor((i / 12) * 256)]! * ring * 0.4;
          const pz = z + SOUTH[Math.floor((i / 12) * 256)]! * ring * 0.4;
          if (sameRoom && (footing.floorAt(px, pz, level) === null || footing.wallBetween?.(x, z, px, pz, level))) continue;
          if (!onCampus(px, pz)) continue;
          const py = this.standAt(px, pz, y);
          obstacles.indoors = footing.floorAt(px, pz, py) !== null;
          if (!obstacles.blocked(px, py, pz)) return [px, pz, y];
        }
      }
    }
    return [x, z, y];
  }
}

/** Whether people can walk here: the campus ends a few metres before the ground does. */
export const onCampus = (x: number, z: number): boolean =>
  x >= CAMPUS.minX + EDGE && x <= CAMPUS.maxX - EDGE && z >= CAMPUS.minZ + EDGE && z <= CAMPUS.maxZ - EDGE;

/** Whether the wall of a room stops somebody outdoors at height y. Some paths lead below a room, whose floor is then higher than anybody can step. */
export function inTheWay({ y1, y2 }: RoomWall, y: number): boolean {
  return Math.min(y1, y2) <= y + ABOVE;
}

/** The way to a place from the closest point of a wall. */
function offWall({ x1, z1, x2, z2 }: RoomWall, x: number, z: number): { dx: number; dz: number; away: number } {
  const [ex, ez] = [x2 - x1, z2 - z1];
  const t = clamp(((x - x1) * ex + (z - z1) * ez) / (ex * ex + ez * ez), 0, 1);
  const [dx, dz] = [x - x1 - ex * t, z - z1 - ez * t];
  return { dx, dz, away: Math.sqrt(dx * dx + dz * dz) };
}

/** Metres covered by two steps at a speed. The drawn character must use the same, or its feet slide. */
export function strideLength(speed: number): number {
  return 0.9 + 0.42 * speed;
}

/** Degrees to turn from one compass heading to another, the short way: -180 to 180. */
export function turn(from: number, to: number): number {
  return ((((to - from) % 360) + 540) % 360) - 180;
}

export function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(value, low), high);
}

/** Whether this patch of ice is one people slip on: the same few patches for everyone. */
function lucky(x: number, z: number): boolean {
  return chance(Math.floor(x / 2.5), Math.floor(z / 2.5)) < 0.2;
}

/** A fixed random number from 0 to 1 for each whole-numbered spot. Integer arithmetic, so it is the same everywhere. */
export function chance(a: number, b: number): number {
  let h = Math.imul(a, 374761393) + Math.imul(b, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
