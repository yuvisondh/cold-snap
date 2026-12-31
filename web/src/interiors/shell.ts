import { Barriers } from "./barriers";
import { Builder, chance, Spot, type Baked, type Surface, type UV, type V3, type XZ } from "./build";
import { along, thing, THINGS } from "./dress";
import { furnish, REACH } from "./furnish";
import { liftDoors, type LiftDoor } from "./lifts";
import { RoomLight } from "./light";
import { LightSheet, STEP, type Tile, type Values } from "./lightsheet";
import type { Lines } from "./lines";
import { BRIDGE, LAMPS, lookOf, type Look } from "./looks";
import { boxOf, contains, Edge, heightOf, type Door, type Floors, type Piece, type Plan, type Wall } from "./plan";
import { Rink } from "./rink";
import type { Pane } from "./outside";
import type { Sheet } from "./sheet";
import { triangles, type Block } from "./solids";

/** Metres per cell. Cells near the person are drawn. */
export const CELL = 16;
/** One ceiling tile, the measure of everything overhead. */
const TILE = 0.61;
const RISER = 0.165;
/** Metres between two values of light up a wall. */
const UP = 1.1;
/** Metres off a wall at which floors and ceilings take their light, or it would come from behind the wall too. */
const INSET = 0.05;
/** Metres from a public door at which its slush can still be seen. */
const SLUSH = 12;
/**
 * Metres that the hidden faces reach past floors, ceilings and corners. A shadow is as coarse as the picture it is kept in, and where
 * faces only just met, the sun came through every joint as a row of teeth. Less than the slab between two storeys. The same near and far
 * away: a long wall may count as far while the ceiling over its end is near.
 */
const SEAL = 0.12;
/** Metres around a door that hold its whole doorstep. */
const PORCH = 1.5;
/** Half the way between the posts of a door. */
const CLEAR = 1.17;
/** Metres out from the wall where the sill goes on in daylight: under the shut leaves. */
export const SILL = 0.05;
/** How far in the frame of a door reaches, and how high. Above it nothing of the rooms goes further out: glass can stand there. */
const HEAD = { deep: 0.15, high: 2.5 };
const behind = (d: Door): number => d.back ?? HEAD.deep;
/** Half the hole of the building model. In front of the posts a doorstep fills it. */
export const HOLE = 1.21;
/** The same up a wall: ceilings can end two centimetres before it, so its hidden face goes higher than theirs. */
const OVER = SEAL + 0.05;
const FRAME: Surface = ["metal", 0x5d6165];
const RAIL: Surface = ["metal", 0xb4b7b9];
/** Metres that stay free in front of what stands along a wall. */
const WAY = 2;
/** Things a phone does without. */
const SMALL = new Set(["clock", "safety", "radiator", "ledge"]);
/** Things that people walk through or behind. */
const DOORS = new Set(["door", "doors", "glass", "arch"]);
/** Things that reach higher than the low ceiling of a tunnel. */
const HIGH = new Set(["clock", "mural", "frog", "glass"]);
/** Things that hang flat on the wall, clear of rails and feet. */
const FLAT = new Set(["poster", "board", "screen", "mural"]);

type Grid = { x: number; z: number; ux: number; uz: number };
type Lamp = { spot: Spot; power: number; kind: "panel" | "pendant" | "round" };
type Window = { from: number; to: number; sill: number; head: number };
/** `things` holds the walls that have things standing in this square. */
interface Cell { pieces: number[]; walls: number[]; things: number[]; doors: number[]; signs: number[]; lifts: number[] }

/** What is made of a square: its floors, walls and ceilings, the same seen from far away, or the things in it. */
export type Kind = "shell" | "far" | "details";

export const cellOf = (x: number, z: number) => `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`;

export interface Options {
  /** Height of the ground outside. */
  ground: (x: number, z: number) => number;
  names: Map<string, string>;
  /** Phones get fewer families and simpler furniture. */
  simple: boolean;
  /** 0 to 1: snow and salt that people carry in. */
  slush: () => number;
  /** The mapped lines that people walk along. Without them furniture may stand on one. */
  lines?: Lines;
}

/** Light of day under a glass roof against that behind a window, where it comes from one side only. */
const GLASS = 3;

/** Makes the rooms of one cell at a time. */
export class Shell {
  readonly light: RoomLight;
  /** The light of all rooms made so far. */
  readonly lights = new LightSheet();
  private readonly tiles = new Map<string, readonly Tile[]>();
  /** Squares that find their light there. */
  private readonly users = new Map<string, Set<string>>();
  /** The square being made. */
  private square = "";
  readonly lifts: LiftDoor[];
  /** The walls alone, to see how wide a corridor is. */
  private readonly barriers: Barriers;
  /** Pictures for posters, signs and screens. Has to be there before `details` or a cell with a door is made. */
  sheet: Sheet | null = null;
  private readonly cells = new Map<string, Cell>();
  /** Where floor patterns begin and which way they run, one per building. */
  private readonly grids = new Map<string | null, Grid>();
  /** Windows and things of each wall, by wall number. */
  private readonly windows = new Map<number, Window[]>();
  private readonly things = new Map<number, { word: string; from: number; up?: number }[]>();
  private readonly rinks = new Map<Piece, Rink>();
  private readonly bridges = new Set<Piece>();
  /** Walls that end in the middle of a room, with that room on both sides: metres along the wall to such an end. */
  private readonly ends = new Map<number, number>();
  /** Walls with a corner that sticks out into the room, at their start and at their end. */
  private readonly corners = new Map<number, [start: boolean, end: boolean]>();

  constructor(private readonly plan: Plan, private readonly floors: Floors, private readonly options: Options) {
    const longest = new Map<string | null, number>();
    plan.walls.forEach(([i, x1, z1, x2, z2], n) => {
      this.cell((x1 + x2) / 2, (z1 + z2) / 2).walls.push(n);
      const { place } = plan.pieces[i]!;
      const m = Math.hypot(x2 - x1, z2 - z1);
      if (m > (longest.get(place) ?? 0)) {
        longest.set(place, m);
        this.grids.set(place, { x: x1, z: z1, ux: (x2 - x1) / m, uz: (z2 - z1) / m });
      }
    });
    plan.pieces.forEach(({ rings }, i) => {
      const [minX, maxX, minZ, maxZ] = boxOf(rings[0]!);
      for (let x = Math.floor(minX / CELL); x <= Math.floor(maxX / CELL); x++) {
        for (let z = Math.floor(minZ / CELL); z <= Math.floor(maxZ / CELL); z++) this.cell((x + 0.5) * CELL, (z + 0.5) * CELL).pieces.push(i);
      }
    });
    plan.doors.forEach((d, i) => this.cell(d.x, d.z).doors.push(i));
    plan.signs.forEach((s, i) => this.cell(s.x, s.z).signs.push(i));
    this.lifts = liftDoors(plan);
    this.lifts.forEach((l, i) => this.cell(l.x, l.z).lifts.push(i));
    this.findBridges();
    this.findCorners();
    this.barriers = new Barriers(plan);
    plan.walls.forEach((w, n) => this.arrange(w, n));
    for (const n of this.things.keys()) for (const name of new Set(this.thingsOf(n).map((t) => t.square))) this.cells.get(name)!.things.push(n);
    for (const piece of plan.pieces) if (piece.use === "ice") this.rinks.set(piece, new Rink(piece, this.grid(piece.place), plan.doors));

    this.light = new RoomLight(plan);
    for (const piece of plan.pieces) {
      const { lamp, bright } = this.look(piece);
      const colour = [16, 8, 0].map((shift) => (((lamp >> shift) & 255) / 255) ** 2.2) as unknown as V3;
      for (const { spot, power, kind } of this.lamps(piece)) this.light.addLamp({ x: spot.x, y: spot.y, z: spot.z, colour, power: power * bright, ...(kind === "pendant" && { up: piece.y! + piece.h - spot.y }) });
    }
    for (const [x, y, z] of this.skies()) this.light.addOpening({ x, y, z, nx: 0, ny: -1, nz: 0, area: 6, strength: GLASS });
    for (const [n, list] of this.windows) {
      const [i, x1, z1, x2, z2] = plan.walls[n]!;
      const m = Math.hypot(x2 - x1, z2 - z1);
      const s = this.spot(plan.walls[n]!);
      for (const w of list) {
        const [x, y, z] = s.at((w.from + w.to) / 2, (w.sill + w.head) / 2, 0);
        this.light.addOpening({ x, y: y - s.y + heightOf(plan.pieces[i]!, x, z), z, nx: -(z2 - z1) / m, ny: 0, nz: (x2 - x1) / m, area: (w.to - w.from) * (w.head - w.sill) });
      }
    }
    for (const d of plan.doors) this.light.addOpening({ x: d.x, y: d.y + 1.2, z: d.z, nx: -d.ax, ny: 0, nz: -d.az, area: 5 });
  }

  private cell(x: number, z: number): Cell {
    const name = cellOf(x, z);
    let cell = this.cells.get(name);
    if (!cell) this.cells.set(name, (cell = { pieces: [], walls: [], things: [], doors: [], signs: [], lifts: [] }));
    return cell;
  }

  /** The things of a wall, each with the square it stands in: a long wall runs through several. */
  private thingsOf(n: number) {
    const s = this.spot(this.plan.walls[n]!);
    return (this.things.get(n) ?? []).map((t) => {
      const [x, , z] = s.at(t.from + THINGS[t.word]!.wide / 2, 0, 0.05);
      return { ...t, square: cellOf(x, z) };
    });
  }

  has(name: string): boolean {
    return this.cells.has(name);
  }

  /** Makes a square in small steps, so that a frame can stop in between. */
  *make(kind: Kind, name: string): Generator<void, Baked> {
    this.square = name;
    return yield* kind === "details" ? this.details(name) : this.hull(name, kind === "far");
  }

  /** Forgets the light of all squares but these. */
  keep(names: ReadonlySet<string>): void {
    for (const [key, users] of this.users) {
      for (const name of users) if (!names.has(name)) users.delete(name);
      if (users.size) continue;
      for (const tile of this.tiles.get(key) ?? []) this.lights.free(tile);
      this.tiles.delete(key);
      this.users.delete(key);
    }
  }

  private use(build: Builder, key: string, tiles: readonly Tile[]): void {
    const users = this.users.get(key);
    if (users) users.add(this.square);
    else this.users.set(key, new Set([this.square]));
    build.tiles = tiles;
  }

  /** Floors, walls and ceilings; `far` ones in fewer and larger pieces. */
  private *hull(name: string, far: boolean): Generator<void, Baked> {
    const { pieces, walls, doors } = this.cells.get(name)!;
    const [column, row] = name.split(",").map(Number) as [number, number];
    const build = new Builder(this.options.simple);
    build.part = [Infinity, Infinity];
    for (const i of pieces) {
      yield* this.lit(build, i, name);
      yield* this.room(build, this.plan.pieces[i]!, [column * CELL, (column + 1) * CELL, row * CELL, (row + 1) * CELL], far);
    }
    for (const n of walls) {
      yield* this.litWall(build, n);
      yield* this.wall(build, n, far);
      yield;
    }
    for (const i of doors) {
      const { x, y, z, ax, az } = this.plan.doors[i]!;
      yield* this.litAt(build, x - ax * 0.5, y, z - az * 0.5);
      this.entrance(build, i);
      yield;
    }
    return build.done();
  }

  private *details(name: string): Generator<void, Baked> {
    const { pieces, things, signs, lifts } = this.cells.get(name)!;
    const build = new Builder(this.options.simple);
    for (const n of things) {
      yield* this.litWall(build, n);
      const s = this.spot(this.plan.walls[n]!);
      const look = this.look(this.plan.pieces[this.plan.walls[n]![0]]!);
      for (const { word, from, up, square } of this.thingsOf(n)) {
        if (square !== name) continue;
        thing(build, word, s.moved(from, up), look, this.sheet!);
        yield;
      }
    }
    for (const i of pieces) for (const { use, spot } of this.furniture(this.plan.pieces[i]!)) {
      if (cellOf(spot.x, spot.z) !== name) continue;
      yield* this.lit(build, i, name);
      furnish(build, use, spot, this.options.simple);
      yield;
    }
    if (!this.options.simple) for (const i of pieces) {
      yield* this.lit(build, i, name);
      yield* this.overhead(build, this.plan.pieces[i]!, name);
      yield;
    }
    for (const i of signs) {
      const { x, y, z } = this.plan.signs[i]!;
      yield* this.litAt(build, x, y, z);
      this.sign(build, i);
    }
    for (const i of lifts) {
      const { x, y, z, ax, az, wall } = this.lifts[i]!;
      if (wall < 0) yield* this.litAt(build, x + ax * 0.5, y, z + az * 0.5);
      else yield* this.litWall(build, wall);
      this.lift(build, i);
    }
    yield;
    return build.done();
  }

  // --- Light -------------------------------------------------------------------------------------------------------

  /** Gives what is built next the light of a wall. */
  private *litWall(build: Builder, n: number): Generator<void> {
    const [i, x1, z1, x2, z2] = this.plan.walls[n]!;
    const piece = this.plan.pieces[i]!;
    build.lamp = LAMPS.indexOf(this.look(piece).lamp);
    let tiles = this.tiles.get(`${n}`);
    if (!tiles) {
      const m = Math.hypot(x2 - x1, z2 - z1);
      const [ux, uz] = [(x2 - x1) / m, (z2 - z1) / m];
      const count = (metres: number, step: number) => Math.max(Math.ceil(metres / step - 0.1), 1) + 1;
      const [cols, rows] = [count(m, STEP), count(piece.h, UP)];
      const tile = yield* this.lights.add({
        cols, rows, normal: [-uz, 0, ux],
        measure: ([x, y, z]) => [(((x - x1) * ux + (z - z1) * uz) / m) * (cols - 1), ((y - heightOf(piece, x, z)) / piece.h) * (rows - 1)],
        light: (col, row): Values => {
          const u = Math.min(Math.max((col / (cols - 1)) * m, INSET), Math.max(m - INSET, m / 2));
          const [x, z] = [x1 + ux * u, z1 + uz * u];
          return this.light.values(x, heightOf(piece, x, z) + (row / (rows - 1)) * piece.h, z, -uz, 0, ux);
        },
      });
      this.tiles.set(`${n}`, (tiles = [tile]));
    }
    this.use(build, `${n}`, tiles);
  }

  /** The same for the floor under a place and the ceiling above it. */
  private *litAt(build: Builder, x: number, y: number, z: number): Generator<void> {
    const i = this.floors.under(x, z, y);
    if (i >= 0) yield* this.lit(build, i, cellOf(x, z));
  }

  /** The same for the floor and the ceiling of a room, as far as they lie in a square. */
  private *lit(build: Builder, i: number, name: string): Generator<void> {
    const piece = this.plan.pieces[i]!;
    build.lamp = LAMPS.indexOf(this.look(piece).lamp);
    const key = `${i}/${name}`;
    let tiles = this.tiles.get(key);
    if (!tiles) {
      const { to, back } = this.grid(piece.place);
      const [column, row] = name.split(",").map(Number) as [number, number];
      const inside = triangles(piece.rings).flatMap((t) => clip(clip(clip(clip(t, 1, 0, column * CELL), -1, 0, -(column + 1) * CELL), 0, 1, row * CELL), 0, -1, -(row + 1) * CELL));
      // Places lie on one grid for the whole building, so that squares and rooms side by side agree where they meet.
      const spread = (inside.length ? inside : [[(column + 0.5) * CELL, (row + 0.5) * CELL] as const]).map(([x, z]) => to([x, 0, z]));
      const rink = this.rinks.get(piece);
      // Light on a ceiling comes from far below and changes slowly.
      const face = (up: 1 | -1, step: number) => {
        const [c0, r0] = [0, 1].map((k) => Math.floor(Math.min(...spread.map((p) => p[k]!)) / step)) as [number, number];
        const [c1, r1] = [0, 1].map((k) => Math.ceil(Math.max(...spread.map((p) => p[k]!)) / step)) as [number, number];
        return {
          cols: c1 - c0 + 1, rows: r1 - r0 + 1, normal: [0, up, 0] as V3,
          measure: (p: V3): UV => {
            const [u, v] = to(p);
            return [u / step - c0, v / step - r0];
          },
          light: (col: number, line: number): Values => {
            const [x, z] = this.indoors(piece, back((c0 + col) * step, (r0 + line) * step));
            const floor = heightOf(piece, x, z);
            return this.light.values(x, up > 0 ? floor : (rink?.roof(x, z) ?? floor + piece.h), z, 0, up, 0);
          },
        };
      };
      this.tiles.set(key, (tiles = [yield* this.lights.add(face(1, STEP)), yield* this.lights.add(face(-1, STEP * 2))]));
    }
    this.use(build, key, tiles);
  }

  /** The place itself if someone could stand there, coming from this room, or else the nearest one in the room, clear of its walls. */
  private indoors(piece: Piece, [x, z]: XZ): XZ {
    const inside = contains(piece.rings, x, z);
    let [px, pz, ux, uz, least] = [x, z, 0, 0, inside ? INSET ** 2 : Infinity];
    for (const ring of piece.rings) {
      for (let i = 0; i < ring.length; i += 2) {
        const j = (i + 2) % ring.length;
        const [ax, az, dx, dz] = [ring[i]!, ring[i + 1]!, ring[j]! - ring[i]!, ring[j + 1]! - ring[i + 1]!];
        const m = Math.sqrt(dx * dx + dz * dz) || 1;
        const t = Math.min(Math.max(((x - ax) * dx + (z - az) * dz) / m, Math.min(INSET, m / 2)), Math.max(m - INSET, m / 2)) / m;
        const [nx, nz] = [ax + dx * t, az + dz * t];
        const away = (nx - x) ** 2 + (nz - z) ** 2;
        if (away >= least) continue;
        [px, pz, ux, uz, least] = [nx, nz, dx / m, dz / m, away];
      }
    }
    const side = contains(piece.rings, px - uz * INSET, pz + ux * INSET) ? INSET : -INSET;
    const best: XZ = [px - uz * side, pz + ux * side];
    if (inside) return best;
    // Beyond an open passage the next room goes on.
    const y = heightOf(piece, best[0], best[1]);
    return this.floors.under(x, z, y) >= 0 && this.light.open(best[0], best[1], x, z, y + 1) ? [x, z] : best;
  }

  /** Every window, for walls that are seen from outside too. */
  panes(): Pane[] {
    return [...this.windows].flatMap(([n, list]) => {
      const [i, x1, z1, x2, z2] = this.plan.walls[n]!;
      const [piece, s] = [this.plan.pieces[i]!, this.spot(this.plan.walls[n]!)];
      const slope = (heightOf(piece, x2, z2) - heightOf(piece, x1, z1)) / Math.hypot(x2 - x1, z2 - z1);
      return list.map(({ from, to, sill, head }) => ({ spot: s.moved(from, sill + (slope * (from + to)) / 2), wide: to - from, high: head - sill }));
    });
  }

  /** The floors as far as they reach out of the doors, in flat pieces: what lies outdoors of them. */
  *doorsteps(): Generator<V3[]> {
    for (const piece of this.plan.pieces) {
      if (piece.kind === "stairs") continue;
      const [x0, x1, z0, z1] = boxOf(piece.rings[0]!);
      for (const d of this.plan.doors) {
        if (d.x < x0 - PORCH || d.x > x1 + PORCH || d.z < z0 - PORCH || d.z > z1 + PORCH || Math.abs(heightOf(piece, d.x, d.z) - d.y) >= 1) continue;
        for (const triangle of triangles(piece.rings)) {
          for (const part of [onStep(d, triangle, CLEAR, 0, SILL), onStep(d, triangle, HOLE, SILL)]) {
            if (part.length > 2) yield part.toReversed().map(([x, z]): V3 => [x, heightOf(piece, x, z), z]);
          }
        }
      }
    }
  }

  /** The middle of every glass field in the ceilings. */
  *skies(): Generator<V3> {
    for (const piece of this.plan.pieces) for (const [x, z] of this.skylights(piece)) yield [x, piece.y! + piece.h, z];
  }

  /** Everything people bump into, as boxes. */
  *blocks(): Generator<Block> {
    for (const rink of this.rinks.values()) yield* rink.blocks();
    for (const [n, list] of this.things) {
      const s = this.spot(this.plan.walls[n]!);
      for (const { word, from } of list) {
        const { wide, deep, tall } = THINGS[word]!;
        if (tall) yield standing(s, from, wide, deep, tall);
      }
    }
    for (const piece of this.plan.pieces) {
      for (const { use, spot } of this.furniture(piece)) {
        if (REACH[use]) yield placed(use, spot);
      }
    }
  }

  // --- What goes where ---------------------------------------------------------------------------------------------

  /** The corner where a wall begins, at floor height. */
  private spot([i, x1, z1, x2, z2]: Wall): Spot {
    const m = Math.hypot(x2 - x1, z2 - z1);
    return new Spot(x1, heightOf(this.plan.pieces[i]!, x1, z1), z1, (x2 - x1) / m, (z2 - z1) / m);
  }

  private look(piece: Piece): Look {
    return this.bridges.has(piece) ? BRIDGE : lookOf(piece.place);
  }

  private findCorners(): void {
    const at = new Map<string, { n: number; along: number; ux: number; uz: number }[]>();
    this.plan.walls.forEach(([i, x1, z1, x2, z2, kind], n) => {
      const m = Math.hypot(x2 - x1, z2 - z1);
      if (m < 0.05 || (kind !== Edge.Inner && kind !== Edge.Outer)) return;
      for (const [x, z, along, side] of [[x1, z1, 0, 1], [x2, z2, m, -1]] as const) {
        const key = `${x.toFixed(2)},${z.toFixed(2)},${heightOf(this.plan.pieces[i]!, x, z).toFixed(1)}`;
        const mine = { n, along, ux: (side * (x2 - x1)) / m, uz: (side * (z2 - z1)) / m };
        const others = at.get(key) ?? [];
        for (const o of others) {
          const [begins, ends] = along ? [o, mine] : [mine, o];
          // Two walls that leave a corner almost the same way are the two sides of one.
          if (o.ux * mine.ux + o.uz * mine.uz > 0.77) this.ends.set(n, along);
          else if (!begins.along && ends.along && ends.uz * begins.ux - ends.ux * begins.uz < -0.5) {
            this.corners.set(begins.n, [true, this.corners.get(begins.n)?.[1] ?? false]);
            this.corners.set(ends.n, [this.corners.get(ends.n)?.[0] ?? false, true]);
          }
        }
        at.set(key, [...others, mine]);
      }
    });
  }

  /** A corridor with open air along most of both sides and nothing below it. */
  private findBridges(): void {
    const sides = new Map<Piece, [air: number, all: number]>();
    for (const wall of this.plan.walls) {
      const [i, x1, z1, x2, z2, kind] = wall;
      const piece = this.plan.pieces[i]!;
      if (piece.kind !== "floor" || piece.use || kind === Edge.Step || kind === Edge.Header) continue;
      const m = Math.hypot(x2 - x1, z2 - z1);
      const [x, , z] = this.spot(wall).at(m / 2, 0, -1.5);
      const side = sides.get(piece) ?? [0, 0];
      side[1] += m;
      if (kind === Edge.Outer && this.options.ground(x, z) < piece.y! - 2.5) side[0] += m;
      sides.set(piece, side);
    }
    for (const [piece, [air, all]] of sides) if (air > 12 && air > all * 0.6) this.bridges.add(piece);
  }

  private arrange(wall: Wall, n: number): void {
    const [i, x1, z1, x2, z2, kind] = wall;
    const piece = this.plan.pieces[i]!;
    const m = Math.hypot(x2 - x1, z2 - z1);
    if (piece.kind === "stairs" || kind === Edge.Step || kind === Edge.Header) return;
    const s = this.spot(wall);
    if (kind === Edge.Outer && m > 1.3) {
      const [x, , z] = s.at(m / 2, 0, -1.5);
      if (this.options.ground(x, z) < s.y + 0.75) {
        const head = piece.h > 3.5 ? piece.h - 0.7 : 2.38;
        const count = Math.max(1, Math.round((m - 0.3) / (this.bridges.has(piece) ? 1.8 : 2.3)));
        const bay = (m - 0.3) / count;
        this.windows.set(n, Array.from({ length: count }, (_, k) => ({ from: 0.15 + bay * k + 0.13, to: 0.15 + bay * (k + 1) - 0.13, sill: piece.use ? 0.45 : 0.85, head })));
        if (piece.use) return;
      }
    }
    // Where a bridge meets a building without rooms of ours, it ends at closed doors.
    if (this.bridges.has(piece) && kind === Edge.Inner && m > 2.4 && m < 4) return void this.things.set(n, [{ word: "doors", from: m / 2 - THINGS.doors!.wide / 2 }]);
    if (m < 1.6) return;
    const { walls, sills } = this.look(piece);
    let words = (this.windows.has(n) ? sills : walls).split(" ").filter(Boolean);
    // On slopes and close to a public door only flat things hang on the wall.
    const slope = (heightOf(piece, x2, z2) - heightOf(piece, x1, z1)) / m;
    const near = this.plan.doors.filter((d) => Math.hypot(d.x - (x1 + x2) / 2, d.z - (z1 + z2) / 2) < m / 2 + 3);
    if (piece.slope || near.some((d) => Math.hypot(d.x - (x1 + x2) / 2, d.z - (z1 + z2) / 2) < 3)) words = words.filter((word) => FLAT.has(word) && (Math.abs(slope) < 0.1 || word === "poster"));
    if (piece.use === "food") words = ["stall"];
    if (piece.use === "library") words = ["shelf", "glass", "shelf", "screen"];
    if (piece.use === "ice") words = [];
    if (this.options.simple) words = words.filter((word) => !SMALL.has(word));
    if (piece.h < 2.7) words = words.filter((word) => !HIGH.has(word));
    const lifts = this.lifts.filter((l) => l.wall === n);
    const free = (words.length ? along(words, m, x1, z1) : []).filter(({ word, from }) => lifts.every(({ at }) => from > at + 1 || from + THINGS[word]!.wide < at - 1))
      // A clock fits on every short wall, but one in sight is enough.
      .filter(({ word, from }) => word !== "clock" || chance(x1 + from, z1, 44) < 0.25)
      // The leaves of a public door slide open along the wall.
      .filter(({ word, from }) => near.every((d) => [from, from + THINGS[word]!.wide].every((u) => {
        const [x, , z] = s.at(u, 0, 0);
        return Math.hypot(d.x - x, d.z - z) > 2.5;
      })))
      // Whoever walks by keeps a way: nothing deep stands in a narrow corridor.
      .filter(({ word, from }) => piece.slope || THINGS[word]!.deep < 0.3 || [from, from + THINGS[word]!.wide].every((u) => {
        const [[x, , z], [ex, , ez]] = [s.at(u, 0, 0.05), s.at(u, 0, THINGS[word]!.deep + WAY)];
        return !this.barriers.between(x, z, ex, ez, piece.y!);
      }))
      // Nothing stands on a line that people walk along, or at its end.
      .filter(({ word, from }) => {
        const { wide, deep, tall } = THINGS[word]!;
        return !tall || !this.options.lines?.meets(standing(s, from, wide, deep, tall));
      })
      // Beside a ramp things hang level, above the rail.
      .map(({ word, from }) => (piece.slope ? { word, from, up: slope * (from + THINGS[word]!.wide / 2) + 0.12 } : { word, from }));
    if (free.length) this.things.set(n, free);
  }

  private *furniture({ use, spots, way, y }: Piece): Generator<{ use: NonNullable<Piece["use"]>; spot: Spot }> {
    for (let k = 0; use && spots && k < spots.length; k += 2) {
      const spot = new Spot(spots[k]!, y!, spots[k + 1]!, way![0], way![1]);
      if (!REACH[use] || !this.options.lines?.meets(placed(use, spot))) yield { use, spot };
    }
  }

  /** Building measures: metres along and across from the building's own corner. */
  private grid(place: string | null) {
    const { x: ox, z: oz, ux, uz } = this.grids.get(place)!;
    return {
      to: ([x, , z]: V3): UV => [(x - ox) * ux + (z - oz) * uz, (z - oz) * ux - (x - ox) * uz],
      back: (u: number, v: number): XZ => [ox + u * ux - v * uz, oz + u * uz + v * ux],
    };
  }

  /** Grid points every `step` metres that lie on a level piece with some room around them. */
  private *points(piece: Piece, step: number, half: UV): Generator<{ u: number; v: number; x: number; z: number }> {
    if (piece.slope) return;
    const { to, back } = this.grid(piece.place);
    const [x0, x1, z0, z1] = boxOf(piece.rings[0]!);
    const corners = ([[x0, z0], [x1, z0], [x0, z1], [x1, z1]] as const).map(([x, z]) => to([x, 0, z]));
    const [us, vs] = [corners.map((c) => c[0]), corners.map((c) => c[1])];
    for (let a = Math.floor(Math.min(...us) / step); a <= Math.max(...us) / step; a++) {
      for (let b = Math.floor(Math.min(...vs) / step); b <= Math.max(...vs) / step; b++) {
        const [u, v] = [a * step + half[0], b * step + half[1]];
        const free = ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).every(([p, q]) => {
          const [x, z] = back(u + p * half[0], v + q * half[1]);
          return this.plan.pieces[this.floors.under(x, z, piece.y!)] === piece;
        });
        const [x, z] = back(u, v);
        if (free) yield { u, v, x, z };
      }
    }
  }

  /** The lamps of a piece, but none over a doorstep: that lies outdoors. */
  private *lamps(piece: Piece): Generator<Lamp> {
    const doors = this.doorsNear(piece);
    for (const lamp of this.allLamps(piece)) if (indoors(doors, lamp.spot, TILE, TILE / 2)) yield lamp;
  }

  /** Ceiling panels of 0.61 by 1.22 m along the corridors, pendants in high rooms, round lamps over stairs. */
  private *allLamps(piece: Piece): Generator<Lamp> {
    const { ux, uz } = this.grids.get(piece.place)!;
    if (piece.slope) {
      const [ax, az, , bx, bz] = piece.slope;
      if (piece.kind === "ramp") {
        const count = Math.max(1, Math.round(Math.hypot(bx - ax, bz - az) / 3.6));
        for (let k = 0.5; k < count; k++) {
          const [x, z] = [ax + ((bx - ax) * k) / count, az + ((bz - az) * k) / count];
          const y = heightOf(piece, x, z);
          if (this.plan.pieces[this.floors.under(x, z, y)] === piece) yield { spot: new Spot(x, y + piece.h, z, ux, uz), power: 1, kind: "round" };
        }
        return;
      }
      const [x0, x1, z0, z1] = boxOf(piece.rings[0]!);
      const [x, z] = [(x0 + x1) / 2, (z0 + z1) / 2];
      const along = Math.abs(((x - ax) * (bx - ax) + (z - az) * (bz - az)) / Math.hypot(bx - ax, bz - az));
      const nth = Math.floor(along / 1.3);
      const y = heightOf(piece, x, z);
      if (nth % 2 === 1 && this.plan.pieces[this.floors.under(x, z, y)] === piece) yield { spot: new Spot(x, y + piece.h, z, ux, uz), power: 1, kind: "round" };
      return;
    }
    const [y, high] = [piece.y!, piece.h > 5];
    const rink = this.rinks.get(piece);
    if (piece.use) {
      for (const { x, z } of this.points(piece, (rink ? 10 : high ? 5 : 6) * TILE, [TILE, TILE / 2])) {
        if (rink) yield { spot: new Spot(x, rink.roof(x, z) - 0.9, z, ux, uz), power: 0, kind: "round" };
        else yield { spot: new Spot(x, y + (high ? 3.4 : piece.h), z, ux, uz), power: high ? 1.5 : 1.9, kind: high ? "pendant" : "panel" };
      }
      return;
    }
    const { lamps = [] } = piece;
    for (let k = 0; k < lamps.length; k += 4) yield { spot: new Spot(lamps[k]!, y + piece.h, lamps[k + 1]!, lamps[k + 2]!, lamps[k + 3]!), power: 1.05, kind: "panel" };
  }

  /** Middles of the glass fields in the roof of an atrium. */
  private *skylights(piece: Piece): Generator<XZ> {
    if (piece.use !== "food" && piece.use !== "atrium") return;
    for (const { x, z } of this.points(piece, 6 * TILE, [2 * TILE, 2 * TILE])) yield [x, z];
  }

  // --- Rooms -------------------------------------------------------------------------------------------------------

  /** What a room's ceiling is made of. */
  private overheadOf(piece: Piece): Surface {
    const { ceiling } = this.look(piece);
    return ceiling === "tiles" && piece.use !== "ice" && piece.kind !== "stairs" ? ["ceiling", 0xcdcac1] : ceiling === "wood" ? ["wood", 0x6e4a30] : ["concrete", 0xb9b4a9];
  }

  private *room(build: Builder, piece: Piece, [minX, maxX, minZ, maxZ]: [number, number, number, number], far: boolean): Generator<void> {
    const look = this.look(piece);
    const { to, back } = this.grid(piece.place);
    const within = (x: number, z: number) => x >= minX && x < maxX && z >= minZ && z < maxZ;
    const floor: Surface = piece.use === "ice" ? ["rubber", 0x2b5b94] : piece.use === "library" ? ["carpet", 0x4b5661] : piece.use === "food" ? ["floortile", 0xb9ab95] : look.floor;
    const overhead = this.overheadOf(piece);
    const glass = [...this.skylights(piece)].map(([x, z]) => to([x, 0, z]));
    const open = (u: number, v: number) => glass.some(([a, b]) => Math.abs(u - a) < 2 * TILE && Math.abs(v - b) < 2 * TILE);
    const stain = (p: V3) => (chance(p[0], p[2], 17) < 0.035 ? 0.75 : 0);
    const dirt = this.dirt(piece);
    const slushy = this.options.slush() > 0 ? this.doorsNear(piece) : [];
    const rink = this.rinks.get(piece);
    const step = TILE * (rink || (far && !glass.length) ? 8 : 2);
    // A doorstep often lies in more than one square.
    const doors = this.plan.doors.filter((d) => Math.abs(heightOf(piece, d.x, d.z) - d.y) < 1 && d.x > minX - PORCH && d.x < maxX + PORCH && d.z > minZ - PORCH && d.z < maxZ + PORCH);

    for (const triangle of triangles(piece.rings)) {
      let area = clip(clip(clip(clip(triangle, 1, 0, minX), -1, 0, -maxX), 0, 1, minZ), 0, -1, -maxZ);
      if (area.length < 3) continue;
      const top = (p: XZ): V3 => [p[0], rink?.roof(p[0], p[1]) ?? heightOf(piece, p[0], p[1]) + piece.h, p[1]];
      const seal = (part: readonly XZ[]) => build.shade(part.map((p): V3 => [p[0], top(p)[1] + SEAL, p[1]]));
      if (piece.kind === "stairs") {
        build.polygon(overhead, area.map(top), to);
        seal(area);
        // Under the treads, or a low sun would come up through the stairs.
        build.shade(area.map(([x, z]): V3 => [x, heightOf(piece, x, z) - 0.09, z]));
        this.steps(build, piece, area, look);
        yield;
        continue;
      }
      // The floor reaches a step out of a door, the ceiling does not.
      const covered = (part: XZ[]) => doors.reduce((parts, d) => parts.flatMap((p) => (onStep(d, p, 1.3, -behind(d)).length > 2 ? around(d, p, 1.3, -behind(d)) : [p])), [part]).filter((p) => p.length > 2);
      const whole = !rink && !glass.length;
      const pave = (part: XZ[], dirty: Parameters<Builder["polygon"]>[3], worn: number) => {
        // Doorsteps lie outdoors and are drawn there, see outside.ts.
        for (const p of doors.reduce((parts, d) => parts.flatMap((q) => (onStep(d, q, 1.26).length > 2 ? around(d, q, 1.26) : [q])), [part])) {
          if (p.length > 2) build.polygon(floor, p.toReversed().map(([x, z]): V3 => [x, heightOf(piece, x, z), z]), to, dirty, worn);
        }
      };
      if (whole) for (const part of covered(area)) {
        seal(part);
        build.polygon(overhead, part.map(top), to);
      }
      const [x0, x1, z0, z1] = boxOf(area.flat());
      if (whole && !slushy.some((d) => d.x > x0 - SLUSH && d.x < x1 + SLUSH && d.z > z0 - SLUSH && d.z < z1 + SLUSH)) {
        pave(area, 0.13, 0.17);
        yield;
        continue;
      }
      // Squares of two tiles, so that slush can thin out across the floor, and for the holes in a glass roof.
      const flat = area.map((p) => to([p[0], 0, p[1]]));
      const [u0, u1] = [Math.min(...flat.map((p) => p[0])), Math.max(...flat.map((p) => p[0]))];
      for (let a = Math.floor(u0 / step); a * step < u1; a++) {
        const band = clip(clip(flat, 1, 0, a * step), -1, 0, -(a + 1) * step);
        if (band.length < 3) continue;
        const [v0, v1] = [Math.min(...band.map((p) => p[1])), Math.max(...band.map((p) => p[1]))];
        for (let b = Math.floor(v0 / step); b * step < v1; b++) {
          const square = clip(clip(band, 0, 1, b * step), 0, -1, -(b + 1) * step);
          if (square.length < 3) continue;
          area = square.map((p) => back(p[0], p[1]));
          const m = [square.reduce((s, p) => s + p[0], 0) / square.length, square.reduce((s, p) => s + p[1], 0) / square.length] as const;
          pave(area, dirt, 0.35 * chance(m[0], m[1], 3));
          if (whole || open(m[0], m[1])) continue;
          for (const part of covered(area)) {
            build.polygon(overhead, part.map(top), to, overhead[0] === "ceiling" ? stain : 0);
            seal(part);
          }
        }
        yield;
      }
    }

    rink?.draw(build, within);
    yield;

    const roof = piece.slope ? 0 : piece.y! + piece.h;
    for (const [u, v] of glass) {
      const [x, z] = back(u, v);
      if (!within(x, z)) continue;
      // The frame of one glass field, with a cross in it. The sky itself shows through.
      const { ux, uz } = this.grids.get(piece.place)!;
      const s = new Spot(x, roof, z, ux, uz);
      const r = 2 * TILE;
      s.box(build, ["paint", 0xe9e7e0], -r, r, 0, 0.5, r - 0.02, r, "k");
      s.box(build, ["paint", 0xe9e7e0], -r, r, 0, 0.5, -r, -r + 0.02, "f");
      s.box(build, ["paint", 0xe9e7e0], r - 0.02, r, 0, 0.5, -r, r, "l");
      s.box(build, ["paint", 0xe9e7e0], -r, -r + 0.02, 0, 0.5, -r, r, "r");
      s.box(build, FRAME, -r, r, 0.42, 0.5, -0.04, 0.04, "fkb");
      s.box(build, FRAME, -0.04, 0.04, 0.42, 0.5, -r, r, "lrb");
    }
    const lamp: Surface = ["light", look.lamp];
    for (const { spot: s, kind } of this.lamps(piece)) {
      if (!within(s.x, s.z)) continue;
      if (kind === "round") s.box(build, lamp, -0.2, 0.2, -0.08, 0, -0.2, 0.2, "fklrb");
      else if (kind === "panel") {
        // The rim goes around the lamp, never behind it: paint is drawn a little nearer than it is and would cover the light. Phones do without.
        const rim = this.options.simple ? 0 : 0.03;
        const [u, o] = [TILE - rim, TILE / 2 - rim];
        s.box(build, lamp, -u, u, -0.012, 0, -o, o, "b");
        const sides = [[-TILE, TILE, o, TILE / 2], [-TILE, TILE, -TILE / 2, -o], [u, TILE, -o, o], [-TILE, -u, -o, o]] as const;
        if (rim) for (const [u0, u1, o0, o1] of sides) s.box(build, ["paint", 0xf2f1ec], u0, u1, -0.012, 0, o0, o1, "b");
      } else {
        // A bowl on a cable.
        s.box(build, ["metal", look.accent], -0.24, 0.24, 0, 0.22, -0.24, 0.24, "fklrt");
        s.box(build, lamp, -0.22, 0.22, -0.01, 0, -0.22, 0.22, "b");
        s.box(build, FRAME, -0.008, 0.008, 0.22, roof - s.y, -0.008, 0.008, "fklr");
      }
    }
  }

  /** Air vents, sprinklers and speakers between the lamps, and club banners in high halls. */
  private *overhead(build: Builder, piece: Piece, name: string): Generator<void> {
    if (piece.slope || piece.use === "ice") return;
    const roof = piece.y! + piece.h;
    const doors = this.doorsNear(piece);
    const mine = (s: Spot) => cellOf(s.x, s.z) === name && this.plan.pieces[this.floors.under(s.x, s.z, piece.y!)] === piece && indoors(doors, s, 0.3, 0.3);
    const lamps = [...this.lamps(piece)];
    // Where corridors meet, two rows of lamps would put their vents into each other.
    const taken = lamps.map((l) => l.spot);
    for (const { spot, kind } of lamps) {
      yield;
      if (kind === "panel") {
        const [vent, sprinkler] = [spot.moved(3 * TILE), spot.moved(1.5 * TILE, 0, 0.5 * TILE)];
        const free = taken.every((t) => Math.hypot(t.x - vent.x, t.z - vent.z) > 1);
        if (free) taken.push(vent);
        if (free && mine(vent)) {
          if (chance(vent.x, vent.z, 31) < 0.55) for (const [k, r] of [0.29, 0.22, 0.15, 0.08].entries()) vent.box(build, ["paint", k % 2 ? 0x77756f : 0xeceae4], -r, r, -0.006 - k * 0.003, 0, -r, r, "b");
          else vent.box(build, ["paint", 0x8d8b85], -0.12, 0.12, -0.008, 0, -0.12, 0.12, "b");
        }
        if (mine(sprinkler)) sprinkler.box(build, RAIL, -0.018, 0.018, -0.06, 0, -0.018, 0.018, "fklrb");
      } else if (kind === "pendant" && chance(spot.x, spot.z, 32) < 0.25) {
        const s = spot.moved(2 * TILE, roof - spot.y);
        if (!mine(s) || piece.h < 5) continue;
        const poster = this.sheet!.posters[Math.floor(chance(s.x, s.z, 33) * this.sheet!.posters.length)];
        const low = 3 - piece.h;
        for (const side of [s, s.turned(180)]) side.sheet(build, ["print", 0xffffff], -0.55, 0.55, low, low + 1.5, 0.004, poster);
        for (const u of [-0.5, 0.48]) s.box(build, FRAME, u, u + 0.02, low + 1.5, 0, -0.005, 0.005, "fk");
        s.box(build, ["wood", 0x6e4a30], -0.58, 0.58, low + 1.5, low + 1.53, -0.012, 0.012, "fkb");
      }
    }
  }

  /** Salt, slush and footprints: strong inside the doors, thinning out over some fifteen metres. */
  private dirt(piece: Piece): (p: V3) => number {
    const doors = this.doorsNear(piece);
    const slush = this.options.slush();
    return ([x, , z]) => {
      const near = doors.reduce((best, d) => Math.min(best, Math.hypot(d.x - x, d.z - z)), 99);
      return Math.min(0.08 + 0.1 * chance(x, z, 8) + slush * Math.exp(-near / 5.5) * (0.6 + 0.7 * chance(x, z, 9)), 1);
    };
  }

  /** Public doors whose slush reaches a room. */
  private doorsNear(piece: Piece): Door[] {
    const [x0, x1, z0, z1] = boxOf(piece.rings[0]!);
    return this.plan.doors.filter((d) => Math.abs(d.y - (piece.y ?? piece.slope![2])) < 2 && d.x > x0 - 16 && d.x < x1 + 16 && d.z > z0 - 16 && d.z < z1 + 16);
  }

  /** Treads at half height above and below the smooth slope that feet follow, so a foot never sinks in far. */
  private steps(build: Builder, piece: Piece, area: XZ[], look: Look): void {
    const { to } = this.grid(piece.place);
    const tread: Surface = ["terrazzo", 0x968f84];
    const [ax, az, ay, bx, bz, by] = piece.slope!;
    const run = Math.hypot(bx - ax, bz - az);
    const [dx, dz] = [(bx - ax) / run, (bz - az) / run];
    const count = Math.max(1, Math.round(Math.abs(by - ay) / RISER));
    const up = by > ay ? 1 : -1;
    const at = ([x, z]: XZ) => (((x - ax) * dx + (z - az) * dz) / run) * count + 0.5;
    const first = Math.max(0, Math.floor(Math.min(...area.map(at)) + 1e-6));
    const last = Math.min(count, Math.ceil(Math.max(...area.map(at)) - 1e-6) - 1);
    for (let k = first; k <= last; k++) {
      const s = ax * dx + az * dz;
      const [from, end] = [s + ((k - 0.5) / count) * run, s + ((k + 0.5) / count) * run];
      const step = clip(clip(area, dx, dz, from), -dx, -dz, -end);
      const y = ay + ((by - ay) * k) / count;
      const lay = (part: XZ[], surface: Surface, lift: number) => part.length > 2 && build.polygon(surface, part.toReversed().map(([x, z]): V3 => [x, y + lift, z]), to, 0.1, 0.3);
      lay(step, tread, 0);
      // A dark strip on the edge of every step.
      const nose = up > 0 ? clip(step, -dx, -dz, -(from + 0.05)) : clip(step, dx, dz, end - 0.05);
      if (up > 0 ? k > 0 : k < count) lay(nose, ["rubber", 0x2c2c2e], 0.002);
      if (!k) continue;
      const edge = area.flatMap((p, i): XZ[] => {
        const q = area[(i + 1) % area.length]!;
        const [d, e] = [p[0] * dx + p[1] * dz - from, q[0] * dx + q[1] * dz - from];
        return d < 0 === e < 0 ? [] : [[p[0] + ((q[0] - p[0]) * d) / (d - e), p[1] + ((q[1] - p[1]) * d) / (d - e)]];
      });
      if (edge.length < 2) continue;
      const below = y - (by - ay) / count;
      // The front of a step looks down the stairs.
      let [p, q] = edge as [XZ, XZ];
      if ((-(q[1] - p[1]) * dx + (q[0] - p[0]) * dz) * up > 0) [p, q] = [q, p];
      const [low, high] = [Math.min(y, below), Math.max(y, below)];
      // Social Sciences has painted steps, like the stairs that tell the frog's story there.
      build.upright(piece.place === "SS" ? ["paint", [0x6aa84f, 0xe0a526, 0x5f8f86, 0xc75b39][k % 4]!] : ["terrazzo", look === lookOf("ST") ? 0x7a5a45 : 0x8a8378], p[0], p[1], q[0], q[1], [low, low], [high, high], 0, 0.15);
    }
  }

  private *wall(build: Builder, n: number, far: boolean): Generator<void> {
    const wall = this.plan.walls[n]!;
    const [i, x1, z1, x2, z2, kind] = wall;
    const piece = this.plan.pieces[i]!;
    const look = this.look(piece);
    const m = Math.hypot(x2 - x1, z2 - z1);
    const low: UV = [heightOf(piece, x1, z1), heightOf(piece, x2, z2)];
    const high: UV = [low[0] + piece.h, low[1] + piece.h];
    if (kind === Edge.Step || kind === Edge.Header) {
      // Out of the room is where the higher floor or the lower ceiling lies.
      const [ox, oz] = [((z2 - z1) / m) * 0.03, (-(x2 - x1) / m) * 0.03];
      const next = this.plan.pieces[this.floors.under((x1 + x2) / 2 + ox, (z1 + z2) / 2 + oz, (low[0] + low[1]) / 2)];
      if (!next || m < 0.05) {
        // A corner where nothing goes on, or the slit between two walls that miss each other.
        if (kind === Edge.Header) {
          build.upright(look.wall, x1, z1, x2, z2, low, [high[0] + 0.02, high[1] + 0.02]);
          build.shade([[x1, low[0] - SEAL, z1], [x2, low[1] - SEAL, z2], [x2, high[1] + OVER, z2], [x1, high[0] + OVER, z1]]);
        }
        return;
      }
      const over: UV = [heightOf(next, x1 + ox, z1 + oz), heightOf(next, x2 + ox, z2 + oz)];
      // Treads lie up to half a step above the slope that feet follow.
      const tread = next.kind === "stairs" ? RISER / 2 : 0;
      if (kind === Edge.Step) {
        build.upright(["terrazzo", 0x8a8378], x1, z1, x2, z2, low, [over[0] + tread, over[1] + tread]);
        build.shade([[x1, low[0] - SEAL, z1], [x2, low[1] - SEAL, z2], [x2, over[1], z2], [x1, over[0], z1]]);
      } else {
        build.upright(piece.h - next.h > 1 ? ["paint", look.accent] : look.wall, x1, z1, x2, z2, [over[0] + next.h, over[1] + next.h], [high[0] + 0.02, high[1] + 0.02]);
        build.shade([[x1, over[0] + next.h, z1], [x2, over[1] + next.h, z2], [x2, high[1] + OVER, z2], [x1, high[0] + OVER, z1]]);
      }
      return;
    }

    const s = this.spot(wall);
    const slope = (low[1] - low[0]) / m;
    /** A strip of wall between two heights above the floor, from `a` to `b` metres along. */
    const strip = (surface: Surface, a: number, b: number, from: number, to: number, out = 0, dirt: number | ((p: V3) => number) = 0) => {
      if (b - a < 0.01 || to - from < 0.01) return;
      const [p, q] = [s.at(a, 0, out), s.at(b, 0, out)];
      build.upright(surface, p[0], p[2], q[0], q[2], [p[1] + slope * a + from, p[1] + slope * b + from], [p[1] + slope * a + to, p[1] + slope * b + to], a, dirt);
    };
    // Shoes and mops leave marks on paint near the floor. Its corners need none: steel guards them.
    const scuffs = (p: V3) => (p[1] - heightOf(piece, p[0], p[2]) < 0.1 ? 1 : 0);
    // Walls reach down behind the skirting, above the ceiling and past their corners, or light shows through the joints.
    const roof = piece.h + 0.02;
    const [near, past] = this.beside(wall);
    const cover = (a: number, b: number, from: number, to: number) => {
      if (a < past && b > near) {
        // Beside the head of a door the wall ends with the frame.
        const [p, q] = [Math.max(a, near), Math.min(b, past)];
        lay(a, p, from, to);
        lay(p, q, from, Math.min(to, HEAD.high));
        lay(q, b, from, to);
      } else lay(a, b, from, to);
    };
    const lay = (a: number, b: number, from: number, to: number) => {
      if (b - a < 0.001) return;
      const plain = piece.use === "food" || piece.use === "library";
      const split = look.split ?? 1;
      const layers: [Surface, number][] = plain ? [] : [[look.lower ?? look.wall, split]];
      if (look.band !== undefined && !plain) layers.push([["paint", look.band], split + 0.09]);
      let foot = from;
      for (const [surface, top] of [...layers, [look.wall, roof] as [Surface, number]]) {
        strip(surface, a || -0.003, b === m ? m + 0.003 : b, foot, Math.min(top, to), 0, surface[0] === "paint" ? scuffs : 0.1);
        foot = Math.max(foot, Math.min(top, to));
      }
    };
    const drop = piece.kind === "stairs" ? -RISER : 0;
    strip(["rubber", look.base], -0.008, m + 0.008, drop, 0.1, 0.008, 0.25);
    // Floor and ceiling can end two centimetres before the wall. A narrow ledge goes under and over them.
    if (piece.kind !== "stairs") {
      const ledge = (up: number, o0: number, o1: number, a = 0, b = m) => [s.at(a, up + slope * a, o1), s.at(b, up + slope * b, o1), s.at(b, up + slope * b, o0), s.at(a, up + slope * a, o0)];
      build.polygon(["rubber", look.base], ledge(-0.003, -0.01, 0.05), (p) => [p[0], p[2]], 0.25);
      const free = past > near ? [[0, near], [past, m]] : [[0, m]];
      if (!this.rinks.has(piece)) for (const [a, b] of free) if (b! - a! > 0.001) build.polygon(this.overheadOf(piece), ledge(piece.h + 0.003, 0.05, -0.01, a, b), (p) => [p[0], p[2]]);
    }
    const list = this.windows.get(n) ?? [];
    const shut = (a: number, b: number, from: number, to: number) => {
      if (b - a > 0.01 && to - from > 0.01) build.shade([s.at(a, slope * a + from, 0), s.at(b, slope * b + from, 0), s.at(b, slope * b + to, 0), s.at(a, slope * a + to, 0)]);
    };
    let at = 0;
    for (const w of list) {
      shut(at, w.from, drop - SEAL, piece.h + OVER);
      shut(w.from, w.to, drop - SEAL, w.sill);
      shut(w.from, w.to, w.head, piece.h + OVER);
      cover(at, w.from, drop, roof);
      // Windows stay level on a ramp: the wall around them overlaps by as much as the floor rises along half of one.
      const over = (Math.abs(slope) * (w.to - w.from)) / 2;
      cover(w.from, w.to, drop, w.sill + over);
      cover(w.from, w.to, w.head - over, roof);
      this.window(build, s.moved(0, (slope * (w.from + w.to)) / 2), w, past > near ? 0.12 : 0.18);
      at = w.to;
      yield;
    }
    cover(at, m, drop, roof);
    shut(at, m, drop - SEAL, piece.h + OVER);
    // A strip that leans back behind the foot of the wall, or the sun would draw a line of light along the skirting. Those of longer walls
    // cover the short walls beside them. Far away nobody sees that line, unless the wall is so long that its end is near.
    const strips = m > (far ? CELL : 2 * SEAL);
    // Phones keep far shadows in steps of 21 cm. There the strip reaches further into the wall, short of the facade.
    const deep = this.options.simple ? (kind === Edge.Outer ? 0.2 : 0.3) : SEAL;
    if (strips) build.shade([s.at(-SEAL, drop - SEAL - slope * SEAL, -deep), s.at(m + SEAL, slope * (m + SEAL) + drop - SEAL, -deep), s.at(m, slope * m + 0.3, 0), s.at(0, 0.3, 0)]);
    if (this.bridges.has(piece) && list.length) {
      const brown: Surface = ["metal", 0x3d2a20];
      for (const u of [list[0]!.from - 0.13, ...list.map((w) => w.to + 0.13)]) {
        s.box(build, brown, u - 0.07, u + 0.07, 0, piece.h, 0, 0.1, "flr");
        // Half a beam: the other half comes from the wall across.
        s.box(build, brown, u - 0.07, u + 0.07, piece.h - 0.2, piece.h, 0.1, 1.8, "lrb");
      }
      s.box(build, ["wood", 0x8a5b38], 0, m, 0.9, 0.95, 0.1, 0.16, "ftb");
    }
    if (look.lower && look.lower[0] === "wood" && !list.length) {
      // A wooden rail on top of the panels, with gaps for doors.
      const doors = [
        ...(this.things.get(n) ?? []).filter(({ word }) => DOORS.has(word)).map(({ word, from }) => [from, from + THINGS[word]!.wide] as const),
        ...this.lifts.filter((l) => l.wall === n).map((l) => [l.at - 0.7, l.at + 0.7] as const),
      ].sort((a, b) => a[0] - b[0]);
      let from = 0;
      for (const [a, b] of [...doors, [m, m] as const]) {
        strip(["wood", 0x6e4a30], from, a, look.split! - 0.02, look.split! + 0.03, 0.015);
        from = b;
      }
    }

    if (!far && piece.place === null && !piece.slope && m > 2 && x2 - x1 + z2 - z1 > 0) this.pipes(build, s, m, piece.h);
    // Steel on the corners that carts and backpacks run into. Bricks need none.
    if (!far && look.wall[0] === "paint" && !piece.slope && m > 0.3) {
      const [start, stop] = this.corners.get(n) ?? [false, false];
      if (start) s.box(build, RAIL, 0, 0.05, 0.1, 1.3, 0, 0.005, "frt");
      if (stop) s.box(build, RAIL, m - 0.05, m, 0.1, 1.3, 0, 0.005, "flt");
    }
    const end = this.ends.get(n);
    if (end !== undefined) {
      const [from, to] = end ? [m - 0.12, m + 0.02] : [-0.02, 0.12];
      s.box(build, FRAME, from, to, 0, piece.h, -0.07, 0.07, "fklr");
    }

    // Rails along stairs and ramps.
    if (!far && piece.slope && m > 0.5 && Math.abs(slope) > 0.03) {
      const rail = (from: number, to: number, o0: number, o1: number, sides: "front" | "top") => {
        const [a, b, c, d] = sides === "front"
          ? [s.at(0, from, o1), s.at(m, from + slope * m, o1), s.at(m, to + slope * m, o1), s.at(0, to, o1)]
          : [s.at(0, to, o1), s.at(m, to + slope * m, o1), s.at(m, to + slope * m, o0), s.at(0, to, o0)];
        build.polygon(piece.place === "SS" || look.lower?.[0] === "wood" ? ["wood", 0x8a5b38] : RAIL, [a!, b!, c!, d!], (p) => [p[0], p[1]]);
      };
      rail(0.88, 0.93, 0.05, 0.1, "front");
      rail(0.88, 0.93, 0.05, 0.1, "top");
      for (let u = 0.3; u < m; u += 1.2) s.moved(u, slope * u).box(build, RAIL, -0.015, 0.015, 0.82, 0.88, 0, 0.08, "flrb");
    }
  }

  /** Heating pipes along a tunnel, under its ceiling. */
  private pipes(build: Builder, s: Spot, m: number, roof: number): void {
    for (const [r, down, colour] of [[0.08, 0.16, 0xc9c4b4], [0.055, 0.36, 0x8b4a3c], [0.035, 0.5, 0x9a9da0]] as const) {
      const side = (k: number, u: number) => s.at(u, roof - down + r * Math.sin((k * Math.PI) / 4), 0.14 + r * Math.cos((k * Math.PI) / 4));
      for (let k = -3; k < 3; k++) build.polygon(["paint", colour], [side(k, 0), side(k, m), side(k + 1, m), side(k + 1, 0)], (_, i) => [i === 1 || i === 2 ? m : 0, (i > 1 ? k + 1 : k) * 0.06]);
    }
    for (let u = 0.6; u < m; u += 2.4) s.box(build, FRAME, u, u + 0.04, roof - 0.6, roof, 0, 0.03, "flr");
  }

  /** From where to where along a wall it stands beside the frame of a public door. */
  private beside([i, x1, z1, x2, z2]: Wall): [number, number] {
    const m = Math.hypot(x2 - x1, z2 - z1);
    for (const d of this.plan.doors) {
      if (Math.abs(x1 - d.x) + Math.abs(z1 - d.z) > m + 3 || Math.abs(heightOf(this.plan.pieces[i]!, d.x, d.z) - d.y) > 1) continue;
      const [u1, u2] = [(x1 - d.x) * d.az - (z1 - d.z) * d.ax, (x2 - d.x) * d.az - (z2 - d.z) * d.ax];
      const [o1, o2] = [(x1 - d.x) * d.ax + (z1 - d.z) * d.az, (x2 - d.x) * d.ax + (z2 - d.z) * d.az];
      // Only the short walls that run out to the frame.
      if (Math.abs(u1 - u2) > 0.05 || Math.abs(Math.abs(u1) - 1.25) > 0.05 || Math.max(o1, o2) < -behind(d) || Math.abs(o1 - o2) < 0.001) continue;
      const at = Math.min(Math.max(((-behind(d) - o1) / (o2 - o1)) * m, 0), m);
      return o2 > o1 ? [at, m] : [0, at];
    }
    return [0, 0];
  }

  /** A frame with a bar in the middle, `deep` metres behind the wall: 0.18, or 0.12 beside the frame of a door. There is no pane: the campus outside shows as it is. */
  private window(build: Builder, s: Spot, { from, to, sill, head }: Window, deep: number): void {
    const white: Surface = ["paint", 0xe4e1d8];
    const depth = -deep;
    s.box(build, white, from, to, head - 0.001, head, depth, 0.003, "b");
    s.box(build, white, from - 0.001, from, sill, head, depth, 0.003, "r");
    s.box(build, white, to, to + 0.001, sill, head, depth, 0.003, "l");
    s.box(build, ["wood", 0xa9835a], from - 0.02, to + 0.02, sill - 0.03, sill, depth, 0.06, "ftlr", 0.1);
    const t = 0.05;
    s.box(build, FRAME, from, from + t, sill, head, depth, depth + 0.06, "fr");
    s.box(build, FRAME, to - t, to, sill, head, depth, depth + 0.06, "fl");
    s.box(build, FRAME, from, to, head - t, head, depth, depth + 0.06, "fb");
    s.box(build, FRAME, from, to, sill, sill + t, depth, depth + 0.06, "ft");
    const middle = (from + to) / 2;
    s.box(build, FRAME, middle - t / 2, middle + t / 2, sill, head, depth, depth + 0.06, "flr");
    if (head - sill > 2.4) s.box(build, FRAME, from, to, sill + 1.1, sill + 1.1 + t, depth, depth + 0.06, "ftb");
  }

  // --- Doors, signs and lifts --------------------------------------------------------------------------------------

  /** The mat, the sill and the green sign above the way out. Frames and moving glass are in doors.ts. */
  private entrance(build: Builder, n: number): void {
    const { x, y, z, ax, az } = this.plan.doors[n]!;
    const s = new Spot(x, y, z, -az, ax);
    const [w, d, deep] = [1.25, HEAD.deep, behind(this.plan.doors[n]!)];
    // The roof lies just above some doors.
    const top = Math.min(this.plan.pieces[this.floors.under(x - ax * 0.3, z - az * 0.3, y)]?.h ?? 2.8, 2.8);
    // The sign leaves room for a leaf that opens inwards.
    const hang = Math.max(top - 0.27, 2.3);
    if (top > HEAD.high) s.sheet(build, ["paint", 0xd9d2c0], -w - 0.15, w + 0.15, HEAD.high, top + 0.02, deep);
    if (deep > d) s.box(build, ["paint", 0xd9d2c0], -w, w, HEAD.high, HEAD.high, d, deep, "b");
    // Behind the ends of the walls, which do not all reach the frame.
    for (const u of [-w - 0.15, w]) s.sheet(build, ["paint", 0xd9d2c0], u, u + 0.15, 0, HEAD.high, -0.004);
    for (const [u0, u1, low, o] of [[-w - 0.15, -w, 0, 0], [-w - 0.15, w + 0.15, HEAD.high, deep], [w, w + 0.15, 0, 0]] as const) build.shade([s.at(u0, low, o), s.at(u1, low, o), s.at(u1, top + SEAL, o), s.at(u0, top + SEAL, o)]);
    s.box(build, ["metal", 0x7b8084], -CLEAR, CLEAR, 0, 0.012, -SILL, d, "ft");
    // The mat bends with a floor that starts to climb or fall right behind the door.
    const mat = (u: number, out: number): V3 => {
      const [px, , pz] = s.at(u, 0, out);
      return [px, (this.floors.floorAt(px, pz, y) ?? y) + 0.012, pz];
    };
    const near = d + 0.05;
    let end = near;
    const level = (out: number) => [-1.1, 0, 1.1].every((u) => {
      const [px, , pz] = s.at(u, 0, out);
      return this.plan.pieces[this.floors.under(px, pz, y)]?.kind !== "stairs";
    });
    while (end < 2.1 && level(end + 0.1)) end += 0.1;
    const parts = [mat(-1.1, end), mat(1.1, end)].every((p) => Math.abs(p[1] - y) < 0.015) ? 1 : 5;
    for (let i = 0; i < parts; i++) for (let j = 0; j < parts; j++) {
      const [u0, u1] = [i, i + 1].map((k) => -1.1 + (2.2 * k) / parts) as [number, number];
      const [o0, o1] = [j, j + 1].map((k) => near + ((end - near) * k) / parts) as [number, number];
      build.polygon(["rubber", 0x26282a], [mat(u0, o1), mat(u1, o1), mat(u1, o0), mat(u0, o0)], (p) => [p[0], p[2]], this.options.slush());
    }
    s.sheet(build, ["show", 0xd0d0d0], -0.22, 0.22, hang, hang + 0.2, deep + 0.01, this.sheet!.exit);
    // In snow the caretakers put out a yellow sign: two boards that lean together.
    if (this.options.slush() < 0.5 || chance(x, z, 41) > 0.6) return;
    const sign = s.moved(chance(x, z, 42) < 0.5 ? -0.95 : 0.95, 0, 2.5).turned((chance(x, z, 43) - 0.5) * 50);
    for (const side of [sign, sign.turned(180)]) {
      const board = (w0: number, w1: number, low: number, high: number, out: number) => {
        const lean = (up: number) => 0.15 - up * 0.22 + out;
        return [side.at(-w0, low, lean(low)), side.at(w0, low, lean(low)), side.at(w1, high, lean(high)), side.at(-w1, high, lean(high))];
      };
      build.polygon(["paint", 0xf2c21c], board(0.15, 0.11, 0, 0.62, 0), (p) => [p[0], p[1]], 0.1);
      build.polygon(["paint", 0x1d1d1d], board(0.09, 0.082, 0.2, 0.3, 0.003), (p) => [p[0], p[1]]);
      build.polygon(["paint", 0x1d1d1d], board(0.05, 0.05, 0.36, 0.5, 0.003), (p) => [p[0], p[1]]);
    }
  }

  /** A hanging sign that tells people walking towards it where the ways lead. */
  private sign(build: Builder, i: number): void {
    const { x, y, z, ax, az, lines, back } = this.plan.signs[i]!;
    const [sheet, { names }] = [this.sheet!, this.options];
    const h = lines.length > 3 ? 0.15 : 0.17;
    const sides = [lines, back].map((side) => side.map(([arrow, place]) => ({ arrow, ...sheet.name(names.get(place)!) })));
    const wide = Math.max(...sides.flat().map((r) => r.wide * h)) + h + 0.06;
    const middle = new Spot(x, y, z, az, -ax);
    const s = middle.moved(-wide / 2);
    const roof = this.plan.pieces[this.floors.under(x, z, y)]?.h ?? 2.8;
    const top = Math.min(roof, 2.8) - 0.08;
    const low = top - Math.max(...sides.map((rows) => rows.length)) * h - 0.04;
    s.box(build, ["paint", 0x20262c], 0, wide, low, top, -0.02, 0.02, "fklrtb");
    for (const [side, face] of [s, middle.turned(180).moved(-wide / 2)].entries()) {
      sides[side]!.forEach(({ arrow, frame, wide: w }, k) => {
        const at = top - 0.02 - (k + 1) * h;
        face.sheet(build, ["print", 0xffffff], 0.03, 0.03 + h, at, at + h, 0.023, sheet.arrows[arrow]);
        face.sheet(build, ["print", 0xffffff], 0.03 + h, 0.03 + h + w * h, at, at + h, 0.023, frame);
      });
    }
    for (const u of [0.15, wide - 0.17]) s.box(build, FRAME, u, u + 0.02, top, top + 0.08, -0.01, 0.01, "fklr");
  }

  /** Steel doors in a frame, a call button, and a light that shows the floor. */
  private lift(build: Builder, i: number): void {
    const { x, y, z, ax, az } = this.lifts[i]!;
    const s = new Spot(x, y, z, az, -ax);
    s.box(build, FRAME, -0.7, -0.55, 0, 2.25, 0, 0.06, "flr");
    s.box(build, FRAME, 0.55, 0.7, 0, 2.25, 0, 0.06, "flr");
    s.box(build, FRAME, -0.7, 0.7, 2.1, 2.25, 0, 0.06, "ftb");
    s.sheet(build, ["metal", 0xb9bcbe], -0.55, -0.003, 0, 2.1, 0.012, undefined, 0.12);
    s.sheet(build, ["metal", 0xb4b7b9], 0.003, 0.55, 0, 2.1, 0.012, undefined, 0.12);
    s.box(build, RAIL, 0.8, 0.9, 1.0, 1.2, 0, 0.03, "flrtb");
    s.sheet(build, ["light", 0xffb347], 0.835, 0.865, 1.08, 1.11, 0.033);
    s.sheet(build, ["light", 0xffb347], -0.06, 0.06, 2.15, 2.2, 0.063);
  }
}

/** Whether a thing on the ceiling, `u` by `o` metres from its middle to its sides, keeps off all doorsteps. */
function indoors(doors: Door[], s: Spot, u: number, o: number): boolean {
  return !doors.some((d) => [[0, 0], [-u, -o], [u, -o], [u, o], [-u, o]].some(([a, b]) => {
    const [x, , z] = s.at(a!, 0, b!);
    return beyond(d, x, z);
  }));
}

/** Whether a spot lies on the doorstep of a door or in its frame. */
function beyond(d: Door, x: number, z: number): boolean {
  const [across, out] = [(x - d.x) * d.az - (z - d.z) * d.ax, (x - d.x) * d.ax + (z - d.z) * d.az];
  return out > 0.01 - behind(d) && out < 0.7 && Math.abs(across) < 1.4;
}

/** The parts of a convex area that do not lie on a doorstep, which begins `from` metres out: inside the door, farther out, left of it and right of it. */
function around(d: Door, area: XZ[], side: number, from = 0): XZ[][] {
  const [across, out] = [d.x * d.az - d.z * d.ax, d.x * d.ax + d.z * d.az];
  const middle = clip(clip(area, d.az, -d.ax, across - side), -d.az, d.ax, -across - side);
  return [clip(middle, -d.ax, -d.az, -out - from), clip(middle, d.ax, d.az, out + 0.7), clip(area, d.az, -d.ax, across + side), clip(area, -d.az, d.ax, -across + side)];
}

/** The part of a convex area that lies on the step before a door, up to `side` metres from its middle and `from` to `to` metres out. */
function onStep(d: Door, area: XZ[], side: number, from = 0, to = 0.7): XZ[] {
  const [across, out] = [d.x * d.az - d.z * d.ax, d.x * d.ax + d.z * d.az];
  return clip(clip(clip(clip(area, d.az, -d.ax, across - side), -d.az, d.ax, -across - side), d.ax, d.az, out + from), -d.ax, -d.az, -out - to);
}

/** What a thing that begins `from` metres along a wall takes up on the floor. */
const standing = (s: Spot, from: number, wide: number, deep: number, tall: number): Block => ({ ...s.moved(from + wide / 2, 0, deep / 2), wide, deep, tall });

/** What a group of furniture in the middle of a room takes up. */
const placed = (use: NonNullable<Piece["use"]>, spot: Spot): Block => ({ ...spot, wide: use === "library" || use === "study" ? 2 : REACH[use] * 2, deep: REACH[use] * 2, tall: 0.8 });

/** Keeps the part of a convex area where x * nx + z * nz is at least `least`. */
function clip(area: XZ[], nx: number, nz: number, least: number): XZ[] {
  const out: XZ[] = [];
  area.forEach((p, i) => {
    const q = area[(i + 1) % area.length]!;
    const d = p[0] * nx + p[1] * nz - least;
    const e = q[0] * nx + q[1] * nz - least;
    if (d >= 0) out.push(p);
    if (d < 0 !== e < 0) out.push([p[0] + ((q[0] - p[0]) * d) / (d - e), p[1] + ((q[1] - p[1]) * d) / (d - e)]);
  });
  return out;
}
