import { clamp, TICK, type Footing, type Walker } from "./walker";

/*
 * Where the drawn person stands. The walker's own height jumps at every riser and knows nothing of snow. Here the body
 * follows the slope through the steps, and each foot rests on the tread, or in the snow, that is really below it.
 */

/** Metres ahead and behind that the slope is taken from: two treads. */
const WIDE = 0.32;
const SAMPLES = 6;
/** A higher edge than this is a wall or a ledge and not a step. */
const RISER = 0.3;
/** Metres from one look at the floor to the next on the way to a foot. */
const TREAD = 0.3;
/** How quickly the body follows the ground, 1/s, and the hardest push it gets from there, m/s². The legs take up the rest. */
const QUICK = 15;
const PUSH = 80;
/** Boots press shallow snow halfway down and sink into deep snow, as those of everybody else (web/src/crowd/sim.ts). */
export const sinkIn = (snow: number): number => Math.min(snow * 0.55, 0.15);

type Subject = Pick<Walker, "x" | "y" | "z" | "heading" | "speed" | "grounded" | "indoors" | "teleported">;
type Land = Pick<Footing, "heightAt" | "heapAt" | "snowAt" | "floorAt">;

export class Stand {
  /** Height the body is carried at, without snow. */
  y = 0;
  /** Metres of pressed snow below the soles, and how deep they are in it. */
  rest = 0;
  sink = 0;
  /** Metres up for each metre ahead. Over steps it flickers, and `pitch` is the steady one. */
  slope = 0;
  pitch = 0;
  /** Metres a second. */
  private rise = 0;
  private last = 0;
  private deck = false;
  /** Height that the person last stood at. */
  private floor = 0;

  constructor(private readonly person: Subject, private readonly land: Land) {}

  /** Call after every tick of the walker. */
  tick(): void {
    const { person, land } = this;
    const { x, y, z, grounded, teleported } = person;
    // Somebody in the air is above the ground, but on no deck.
    if (grounded || teleported) [this.deck, this.floor] = [!person.indoors && y > land.heightAt(x, z) + 0.02, y];
    const angle = (person.heading * Math.PI) / 180;
    const [ex, ez] = [Math.sin(angle), -Math.cos(angle)];
    let sum = y;
    let snow = this.loose(x, z);
    const ends = [y, y];
    for (const side of [0, 1]) {
      let last = y;
      for (let i = 1; i <= SAMPLES; i++) {
        const d = ((side ? 1 : -1) * WIDE * i) / SAMPLES;
        const level = this.level(x + ex * d, z + ez * d);
        if (Math.abs(level - last) < RISER) last = level;
        sum += last;
      }
      ends[side] = last;
      snow += this.loose(x + ex * (side ? WIDE : -WIDE), z + ez * (side ? WIDE : -WIDE));
    }
    snow /= 3;
    this.slope = grounded ? (ends[1]! - ends[0]!) / (2 * WIDE) : 0;
    // The edge of a heap or a cleared path comes at once, and the hips take it up in a step.
    const share = teleported ? 1 : TICK * QUICK;
    this.sink += (sinkIn(snow) - this.sink) * share;
    this.rest += (snow - sinkIn(snow) - this.rest) * share;

    const wanted = grounded ? sum / (SAMPLES * 2 + 1) : y;
    this.pitch += (this.slope - this.pitch) * (teleported ? 1 : TICK * 9);
    if (teleported) [this.y, this.rise] = [wanted, 0];
    else {
      const rise = grounded ? this.slope * person.speed : clamp((y - this.last) / TICK, -9, 6);
      const push = QUICK * QUICK * (wanted - this.y) + 2 * QUICK * (rise - this.rise);
      this.rise += (grounded ? clamp(push, -PUSH, PUSH) : push) * TICK;
      this.y += this.rise * TICK;
    }
    this.last = y;
  }

  /** Height of a sole that stands at a point `ahead` metres before the person, or behind them. With `any` also where nobody would step. */
  under(x: number, z: number, ahead: number, any = false): number {
    const { person, slope } = this;
    const near = person.y + slope * ahead;
    const level = this.level(x, z, person.indoors ? this.before(x, z) : near);
    const snow = this.loose(x, z);
    // Further up or down than any stairs lead: a wall or a ledge, where nobody puts a foot. Measured from the steady
    // height, or a curb under the person would change what the feet can reach.
    return (any || Math.abs(level - this.y) < 0.32 + 0.65 * Math.abs(ahead) ? level : near) + snow - sinkIn(snow);
  }

  /** Height of the floor on the way to a point indoors. At the end of a flight the slope leads on to the storey below. */
  private before(x: number, z: number): number {
    const { person, land } = this;
    const [dx, dz] = [x - person.x, z - person.z];
    const parts = Math.ceil(Math.hypot(dx, dz) / TREAD);
    let { y } = person;
    for (let i = 1; i < parts; i++) y = land.floorAt(person.x + (dx * i) / parts, person.z + (dz * i) / parts, y) ?? y;
    return y;
  }

  private level(x: number, z: number, near = this.person.y): number {
    const { land } = this;
    if (this.deck) return this.floor;
    return land.floorAt(x, z, near) ?? land.heightAt(x, z);
  }

  /** Snow a boot sinks into at a point. Heaps are packed and carry a person. */
  private loose(x: number, z: number): number {
    const { person, land } = this;
    if (person.indoors || this.deck) return 0;
    return Math.max(land.snowAt(x, z) - (land.heapAt?.(x, z) ?? 0), 0);
  }
}
