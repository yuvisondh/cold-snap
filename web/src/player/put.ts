import type { Obstacles } from "./obstacles";
import { inTheWay, PERSON, type Footing } from "./walker";

/** Metres between two places looked at. No wall fits between two of them unnoticed. */
const STRIDE = 0.45;
/** Metres from where they were meant to be that somebody is put at most. */
const NEAR = 4.8;
/** On the same level is at most so much higher or lower. Without a known height it may be more: the ground lies deep below the stones of the tracks. */
const [LEVEL, GUESSED] = [1.2, 2];
/** Whoever gets this far, and has this much room on every side there, is not shut in. Walls are only loaded for 18 m around a place. */
const AWAY = 16;
const LOADED = 17.5;
const ROOMY = 1.5;
/** So many places are looked at before giving up. */
const MANY = 1000;
/** From so many of them it looks round for a way out then. */
const GLANCES = 25;
/** Metres above the feet at which walls are looked for: those of 0.7 m stop people already. */
const EYES = [0.72, 1.2];

const SIDES = [[1, 0], [0, 1], [-1, 0], [0, -1]] as const;
// Rounded, because Math.sin may differ in its last digit between browsers.
const ROUND = Array.from({ length: 16 }, (_, i) => [Math.sin, Math.cos].map((f) => Math.round(f((i / 8) * Math.PI) * 1e6) / 1e6) as [number, number]);
/** All places within `NEAR`, nearest first. */
const SPOTS = (() => {
  const reach = Math.floor(NEAR / STRIDE);
  const all: [a: number, b: number][] = [];
  for (let a = -reach; a <= reach; a++) for (let b = -reach; b <= reach; b++) if (Math.hypot(a, b) * STRIDE <= NEAR) all.push([a, b]);
  return all.sort((p, q) => p[0] ** 2 + p[1] ** 2 - q[0] ** 2 - q[1] ** 2);
})();
const key = (a: number, b: number) => (a + 512) * 1024 + b + 512;

/** A place on a grid around the one somebody was meant to be at, and the one they came from. */
interface Cell { a: number; b: number; x: number; y: number; z: number; from: Cell | null }

/**
 * Looks for a place where somebody can be put down outdoors. Behind a drawn wall there can be a hollow without a room, or a
 * slot between the glass and the wall of a room. Whoever is meant to be there, by a link or a tap on the map, would be shut in.
 */
export class Search {
  /** Places where something stands, and those from which nobody gets away. */
  private readonly bad = new Set<number>();
  private readonly shut = new Set<number>();

  constructor(private readonly obstacles: Obstacles, private readonly footing: Footing, private readonly x: number, private readonly z: number, private left = MANY) {
    obstacles.finish(x, z);
    obstacles.indoors = false;
  }

  /**
   * The nearest place on this level that has a way out, if possible without a wall in between. `standAt` tells how high somebody
   * would stand, and `sure` whether the level was given or only guessed from the ground.
   */
  nearest(level: number, standAt: (x: number, z: number) => number, sure = true): [x: number, z: number] | null {
    const y = standAt(this.x, this.z);
    if (this.fits(this.x, y, this.z) && this.wayOut(y)) return [this.x, this.z];
    for (const inSight of [true, false]) {
      for (const [a, b] of SPOTS) {
        if (this.bad.has(key(a, b)) || this.shut.has(key(a, b))) continue;
        const [x, z] = [this.x + a * STRIDE, this.z + b * STRIDE];
        if (inSight && !this.sees(x, z, level)) continue;
        const y = standAt(x, z);
        if (Math.abs(y - level) < (sure ? LEVEL : GUESSED) && this.fits(x, y, z) && this.leave({ a, b, x, y, z, from: null })) return [x, z];
        this.bad.add(key(a, b));
      }
    }
    return null;
  }

  /** How somebody who stands at the middle, at height y, gets away: into the open or into a room. Null when they are shut in. */
  wayOut(y: number): [x: number, z: number][] | null {
    const start = { a: 0, b: 0, x: this.x, y, z: this.z, from: null };
    return this.straightOut(start) ?? this.leave(start);
  }

  /** Whoever can see a way out goes straight there. In a wide yard between houses `leave` alone would give up before it finds the gap. */
  private straightOut(start: Cell): [x: number, z: number][] | null {
    const [x, z] = [start.x - this.x, start.z - this.z];
    for (const [dx, dz] of ROUND) {
      const along = x * dx + z * dz;
      const far = Math.sqrt(along * along - x * x - z * z + AWAY * AWAY) - along;
      if (this.obstacles.clearance(start.x, start.y + 1, start.z, dx, 0, dz, far, false) < far) continue;
      let cell: Cell | null = start;
      for (let d = STRIDE; cell && d < far + LOADED - AWAY; d += STRIDE) {
        cell = this.walk(cell, start.x + dx * d, start.z + dz * d);
        if (cell && d > far && this.open(cell)) return wayTo(cell);
      }
    }
    return null;
  }

  private leave(start: Cell): [x: number, z: number][] | null {
    const seen = new Set([key(start.a, start.b)]);
    const todo = [start];
    const reached: Cell[] = [];
    // Always on from the place farthest away.
    for (let cell = todo.pop(); cell && this.left > 0; cell = todo.pop()) {
      if (Math.hypot(cell.a, cell.b) * STRIDE > AWAY && this.open(cell)) return wayTo(cell);
      for (const [da, db] of SIDES) {
        const [a, b] = [cell.a + da, cell.b + db];
        if (seen.has(key(a, b)) || this.shut.has(key(a, b))) continue;
        const next = this.step(cell, a, b);
        if (!next) continue;
        seen.add(key(a, b));
        reached.push(next);
        if (this.inside(next)) return wayTo(next);
        const far = Math.hypot(a, b);
        let at = todo.length;
        while (at > 0 && Math.hypot(todo[at - 1]!.a, todo[at - 1]!.b) > far) at--;
        todo.splice(at, 0, next);
      }
    }
    // Not everything was looked at. From some of these places one may see the way out.
    if (this.left <= 0) {
      for (let i = 0; i < reached.length; i += Math.ceil(reached.length / GLANCES)) {
        const way = this.straightOut(reached[i]!);
        if (way) return way;
      }
    }
    for (const place of seen) this.shut.add(place);
    return null;
  }

  private sees(x: number, z: number, y: number): boolean {
    const [dx, dz] = [x - this.x, z - this.z];
    const far = Math.sqrt(dx * dx + dz * dz);
    if (!far) return true;
    return !this.footing.wallBetween?.(this.x, this.z, x, z, y) && EYES.every((up) => this.obstacles.clearance(this.x, y + up, this.z, dx / far, 0, dz / far, far, false) === far);
  }

  private fits(x: number, y: number, z: number): boolean {
    if (this.footing.floorAt(x, z, y) !== null || this.obstacles.blocked(x, y, z)) return false;
    // Where no rooms are modelled people stand between the walls of a building.
    return this.footing.roofedAt(x, z) || this.open({ x, y, z }) || !this.inHollow(x, y, z);
  }

  /** Every room has a way out, and every building where no rooms are modelled. */
  private inside({ x, y, z }: Cell): boolean {
    return this.footing.floorAt(x, z, y) !== null || this.footing.roofedAt(x, z);
  }

  /** The next place, when a body gets there from this one. */
  private step(from: Cell, a: number, b: number): Cell | null {
    if (Math.hypot(a, b) * STRIDE > LOADED) return null;
    this.left--;
    const next = this.walk(from, this.x + a * STRIDE, this.z + b * STRIDE);
    return next && Object.assign(next, { a, b });
  }

  /** A place less than a stride away, when a body gets there. */
  private walk(from: Cell, x: number, z: number): Cell | null {
    const { footing, obstacles } = this;
    if (footing.wallBetween?.(from.x, from.z, x, z, from.y)) return null;
    const y = footing.floorAt(x, z, from.y) ?? Math.max(footing.heightAt(x, z), obstacles.deckUnder(x, from.y, z, PERSON.step));
    // `deckUnder` begins to look a step up, so what seems to be exactly that high may be higher: a bench.
    if (y > from.y + PERSON.step - 0.01 || obstacles.blocked(x, y, z, true)) return null;
    if (footing.wallsNear?.(x, z, y, PERSON.radius).some((wall) => inTheWay(wall, y))) return null;
    return { a: NaN, b: NaN, x, y, z, from };
  }

  /** Under the open sky with room on every side. Between two roofs of one building there can be a gap that nobody would call that. */
  private open({ x, y, z }: Pick<Cell, "x" | "y" | "z">): boolean {
    const { footing, obstacles } = this;
    return ROUND.every(([dx, dz]) => !footing.coveredAt?.(x + dx * ROOMY, y, z + dz * ROOMY) && obstacles.clearance(x, y + 1, z, dx, 0, dz, ROOMY, false) === ROOMY);
  }

  /** Whether one sees the inner sides of outer walls here, and hardly any outer ones. */
  private inHollow(x: number, y: number, z: number): boolean {
    let [inner, outer] = [0, 0];
    for (const [dx, dz] of ROUND) {
      const seen = this.obstacles.facade(x, y + 1, z, dx, dz, AWAY);
      if (!seen || this.footing.wallBetween?.(x, z, x + dx * seen.far, z + dz * seen.far, y)) continue;
      if (seen.inner) inner++;
      else outer++;
    }
    return inner > 2 && inner > outer;
  }
}

function wayTo(end: Cell): [x: number, z: number][] {
  const way: [number, number][] = [];
  for (let cell: Cell | null = end; cell; cell = cell.from) way.unshift([cell.x, cell.z]);
  return way;
}
