import type { Door, Floors, Plan } from "./plan";
import { CELL, cellOf } from "./shell";

/**
 * Metres that rooms and the things in them are drawn, by tier. Farther rooms are drawn where they are in sight, in larger
 * pieces. Doors are drawn as far from a building's box as its model has holes: 1.15 times the near reach in buildings/index.ts.
 */
export const REACH = { laptop: { shell: 72, details: 44, doors: 82 }, phone: { shell: 40, details: 18, doors: 22 } };

/** Metres between two looks along a line of sight, and its greatest length: the Oval from corner to corner. */
const STEP = 2;
const FAR = 200;
/** Lines of sight in one look around, and how many of them one frame follows. */
const LINES = 720;
const SHARE = 60;
/** Looks around after which a square that nobody saw again is forgotten. */
const KEEP = 4;
const EYE = 1.65;

interface Eye { x: number; y: number; z: number }

/** Which squares of rooms have to be drawn, so that nobody looks out through the place where the drawing ends. */
export class View {
  /** For each square that a wall runs through, the squares that draw it. A wall is drawn whole by the square of its middle. */
  private readonly holders = new Map<string, Set<string>>();
  /** Squares seen from here, however far away, with the last look around that found them. */
  private readonly seen = new Map<string, number>();
  private line = LINES;
  private look = 0;
  private from: Eye = { x: Infinity, y: 0, z: 0 };
  private here = "";

  constructor(plan: Plan, private readonly floors: Floors, private readonly has: (name: string) => boolean) {
    for (const [, x1, z1, x2, z2] of plan.walls) {
      const holder = cellOf((x1 + x2) / 2, (z1 + z2) / 2);
      const parts = Math.ceil((Math.hypot(x2 - x1, z2 - z1) / CELL) * 4);
      for (let k = 0; k <= parts; k++) {
        const name = cellOf(x1 + ((x2 - x1) * k) / parts, z1 + ((z2 - z1) * k) / parts);
        if (!this.holders.has(name)) this.holders.set(name, new Set());
        this.holders.get(name)!.add(holder);
      }
    }
  }

  /** Squares within reach, nearest first. */
  around(x: number, z: number, reach: number): string[] {
    const [column, row] = [Math.floor(x / CELL), Math.floor(z / CELL)];
    const cells = Math.ceil(reach / CELL);
    const found: [number, string][] = [];
    for (let c = -cells; c <= cells; c++) {
      for (let r = -cells; r <= cells; r++) {
        const distance = Math.hypot(c, r) * CELL;
        const name = cellOf((column + c + 0.5) * CELL, (row + r + 0.5) * CELL);
        if (distance <= reach && this.has(name)) found.push([distance, name]);
      }
    }
    return found.sort((a, b) => a[0] - b[0]).map(([, name]) => name);
  }

  /**
   * Squares along the lines of sight of an eye in a room. Every call follows some more lines, or all of them after a
   * `jump`, and nobody who stands still looks around twice.
   */
  inside({ x, y, z }: Eye, jump: boolean): string[] {
    const moved = Math.hypot(x - this.from.x, y - this.from.y, z - this.from.z);
    if (jump) this.seen.clear();
    if (jump || (moved > 0.3 && this.line >= LINES)) [this.line, this.from] = [0, { x, y, z }];
    if (this.line < LINES) {
      const floor = this.floors.floorAt(x, z, y - EYE) ?? y - EYE;
      const end = jump ? LINES : this.line + SHARE;
      for (; this.line < end; this.line++) this.follow(x, floor, z, (this.line * 2 * Math.PI) / LINES);
      if (this.line >= LINES) this.look++;
    }
    // What was seen from this square stays: a step back must not build rooms again.
    const here = cellOf(x, z);
    if (here !== this.here) for (const [name, look] of this.seen) if (look < this.look - KEEP) this.seen.delete(name);
    this.here = here;
    return this.whole([...this.seen.keys()]);
  }

  /** The same through the doors nearby, for an eye outside. */
  through(doors: Door[], eye: { x: number; z: number }): string[] {
    this.seen.clear();
    [this.from.x, this.line] = [Infinity, LINES];
    for (const { x, y, z, ax, az } of doors) {
      for (let across = -1.2; across <= 1.2; across += 0.2) {
        const [px, pz] = [x + az * across, z - ax * across];
        if ((eye.x - px) * ax + (eye.z - pz) * az > 0) this.follow(px, y, pz, Math.atan2(px - eye.x, eye.z - pz));
      }
    }
    return this.whole([...this.seen.keys()]);
  }

  /** Goes along a line until the floor ends, up and down ramps and stairs. */
  private follow(x: number, floor: number, z: number, angle: number): void {
    const [dx, dz] = [Math.sin(angle) * STEP, -Math.cos(angle) * STEP];
    for (let k = 1; k * STEP < FAR; k++) {
      const [px, pz] = [x + dx * k, z + dz * k];
      this.seen.set(cellOf(px, pz), this.look);
      const next = this.floors.floorAt(px, pz, floor) ?? this.floors.floorAt(px, pz, floor + 1);
      if (next === null) return;
      floor = next;
    }
  }

  private whole(names: string[]): string[] {
    const all = new Set(names);
    for (const name of names) for (const holder of this.holders.get(name) ?? []) all.add(holder);
    return [...all].filter(this.has);
  }
}
