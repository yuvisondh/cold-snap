import { Matrix4, Vector3 } from "three";
import type { Block } from "../streets/blocks";
import { Heights, noiseTile, type Frame, type MappedStreets } from "../streets/heights";
import { Ramps } from "../streets/ramps";
import { joinParts, pack, Shape, type Look, type Packed } from "../streets/shape";
import { Steps } from "../streets/steps";
import { seeded } from "../world/random";
import type { World } from "../world/world";
import { ART } from "./art";
import type { Hanging } from "./cloth";
import type { Kind, Thing } from "./parts";
import { PATIO } from "./patio";
import { pieces, railBlocks, stairRails, type Floor, type Piece, type RailLook, type Run } from "./rails";
import { isOut, type Season, type When } from "./season";
import { SEATS } from "./seats";
import { SPORT } from "./sport";
import { THINGS } from "./things";

/** Metres across one square of the map; squares are built and shown as a whole. On a phone they are small, so that only what is really close has all its details. */
export const CHUNK = { laptop: 24, phone: 8 } as const;

export const KINDS: Record<string, Kind> = { ...SEATS, ...PATIO, ...THINGS, ...ART, ...SPORT };

/** What data/fetch_dressing.py writes. */
export interface Dressing {
  things: Thing[];
  runs: Run[];
  /** Looks of handrails: those on the steps or the ramp whose middle is nearest to x, z. */
  stairs?: ({ x: number; z: number; none?: boolean } & RailLook)[];
}

/** How much of a square is drawn: 3 everything, 2 plain shapes with shadows, 1 without shadows, 0 only what stands tall. */
export type Level = 3 | 2 | 1 | 0;
/** What a level leaves out: kinds that disappear nearer than this many metres. */
const LEAVES_OUT = [200, 80, 0, 0] as const;
/** Metres from the camera up to which squares have level 3, 2, 1 and 0. */
export const REACH = { laptop: [14, 42, 88, 330], phone: [3, 12, 45, 130] } as const;

/** What people bump into, sit on and knock over. */
export interface Stock {
  blocks: Block[];
  seats: World["seats"];
  /** Light things that can be knocked over: one model and where its copies stand, [x, y, z, turn]. */
  loose: { part: Packed; mass: number; places: [number, number, number, number][] }[];
}

export interface Plan extends Stock {
  posts: World["posts"];
  clutter: World["clutter"];
  lamps: World["lamps"];
  hangings: Hanging[];
  /** What is only out for a part of the year. */
  out: Record<When, Stock>;
  /** Squares with anything in them, with anything tall, and those that change with the seasons. */
  chunks: string[];
  tall: string[];
  changing: string[];
}

/** Compass degrees to a turn around y for models that face +z. */
export const turnOf = (heading: number) => Math.PI - (heading * Math.PI) / 180;

/** Places and builds everything people sit on, lean on and walk round. Runs in the worker, and in tests. */
export class Maker {
  readonly things: Thing[];
  readonly pieces: Piece[];
  readonly steps: Steps;
  readonly floor: Floor;
  private readonly heights: Heights;
  private readonly models = new Map<string, Shape>();
  private readonly squares = new Map<string, { things: Thing[]; pieces: Piece[]; stairs: { stair: Steps["stairs"][number]; piece: number; look: RailLook }[] }>();

  constructor(files: Dressing[], mapped: Pick<MappedStreets, "steps" | "lift" | "ramps">, private readonly frame: Frame, grid: Float32Array<ArrayBuffer>, private readonly size: number = CHUNK.laptop) {
    // Where the City measured a roof or missed a pond.
    for (const [i, y] of mapped.lift) grid[i] = y;
    this.heights = new Heights(frame, grid, new Uint8Array(0), 4);
    // The terrain knows nothing of the ways cut into the ground.
    this.heights.deep = new Ramps(mapped.ramps, this.heights, this.chunkOf).depth;
    this.steps = new Steps(mapped.steps, this.heights);
    this.floor = (x, z) => this.steps.heightAt(x, z) ?? this.heights.base(x, z) - this.heights.deep(x, z);
    this.things = files.flatMap((f) => f.things).filter((t) => KINDS[t.k]);
    this.pieces = files.flatMap((f) => f.runs).flatMap((run) => pieces(run, this.floor));
    for (const thing of this.things) this.square(thing.x, thing.z).things.push(thing);
    for (const piece of this.pieces) {
      const middle = piece.spots[piece.spots.length >> 1]!;
      this.square(middle[0], middle[2]).pieces.push(piece);
    }
    const looks = files.flatMap((f) => f.stairs ?? []);
    for (const stair of [...this.steps.stairs, ...this.steps.slopes]) {
      const { line } = stair;
      const { x, z } = line.spot(line.length / 2);
      const look = looks.find((l) => Math.hypot(l.x - x, l.z - z) < 4);
      const railed = () => stair.treads.length > 2 && mapped.steps.some(({ p, rail }) => rail && line.near(p[0]!, p[1]!).away < 0.3 && line.near(p.at(-2)!, p.at(-1)!).away < 0.3);
      if (look ? look.none : !railed()) continue;
      line.corners.slice(1).forEach((to, piece) => {
        const here = line.spot((line.corners[piece]! + to) / 2);
        this.square(here.x, here.z).stairs.push({ stair, piece, look: look ?? { c: "#4b1f1c" } });
      });
    }
  }

  private readonly chunkOf = (x: number, z: number) => `${Math.floor(x / this.size)},${Math.floor(z / this.size)}`;

  private square(x: number, z: number) {
    const name = this.chunkOf(x, z);
    let here = this.squares.get(name);
    if (!here) this.squares.set(name, (here = { things: [], pieces: [], stairs: [] }));
    return here;
  }

  private bumps: Heights | undefined;

  /** How far lawn or asphalt lies above or below the plain ground: the same sums as `uneven` in streets/heights.ts. */
  private bump(x: number, z: number, fine: number, slow: number): number {
    // Takes a moment to make, and few squares need it.
    this.bumps ??= new Heights(this.frame, this.heights.grid, noiseTile(), 4);
    return fine * this.bumps.noiseAt(x, z, 0) + slow * this.bumps.noiseAt(x, z, 1);
  }

  /** Height a thing stands on. */
  foot(thing: Thing): number {
    return thing.y ?? this.floor(thing.x, thing.z);
  }

  /** All parts of one square, one per look. */
  chunk(name: string, level: Level, season: Season): [Look, Packed][] {
    const here = this.squares.get(name);
    if (!here) return [];
    const made = new Map<Look, Packed[]>();
    const add = (parts: Map<Look, Packed>) => {
      for (const [look, part] of parts) {
        // From far away snow on a bench is not worth its triangles.
        if (look === "snow" && level === 0) continue;
        const list = made.get(look);
        if (list) list.push(part);
        else made.set(look, [part]);
      }
    };
    const near = level === 3;
    const shape = new Shape(near, seeded(name.split(",").reduce((sum, v) => sum * 311 + Number(v) + 99, 7)));
    for (const { style, spots, first, last, run } of here.pieces) {
      if (style.far <= LEAVES_OUT[level] || !isOut(run.s, season)) continue;
      style.build(shape, style.lawn ? spots.map(([x, y, z]) => [x, y + 0.004 + this.bump(x, z, 0.022, 0.03), z]) : spots, { first, last }, run);
    }
    if (level) for (const { stair, piece, look } of here.stairs) stairRails(stair, shape, look, piece);
    add(pack(shape));
    const place = new Matrix4();
    for (const thing of here.things) {
      const kind = KINDS[thing.k]!;
      if (kind.push || kind.far <= LEAVES_OUT[level] || !isOut(thing.s, season)) continue;
      const foot = this.foot(thing);
      place.makeRotationY(turnOf(thing.h)).setPosition(thing.x, foot, thing.z);
      const parts = pack(this.model(thing, near, season), place);
      const bumpy = near && kind.flat === "asphalt";
      if (kind.flat) for (const { position } of parts.values()) for (let i = 0; i < position.length; i += 3) position[i + 1]! += this.floor(position[i]!, position[i + 2]!) - foot + (bumpy ? this.bump(position[i]!, position[i + 2]!, 0, 0.012) : 0);
      add(parts);
    }
    return [...made].map(([look, list]) => [look, joinParts(list)]);
  }

  /** Things that look alike share one model; a few versions of each keep rows from looking copied. */
  private model(thing: Thing, near: boolean, season: Season): Shape {
    const version = Math.abs(Math.floor(thing.x * 7.3 + thing.z * 3.1)) % 7;
    const name = [thing.k, near, version, thing.n, thing.w, thing.t, thing.c, KINDS[thing.k]!.turns && season].join("|");
    let shape = this.models.get(name);
    if (!shape) {
      if (this.models.size > 300) this.models.clear();
      shape = new Shape(near, seeded(version * 977 + thing.k.length * 31 + (thing.t?.length ?? 0)));
      KINDS[thing.k]!.make(shape, thing, season);
      this.models.set(name, shape);
    }
    return shape;
  }

  /** What the other modules need to know. */
  plan(): Plan {
    const stock = (): Stock => ({ blocks: [], seats: [], loose: [] });
    const plan: Plan = { ...stock(), posts: [], clutter: [], lamps: [], hangings: [], out: { winter: stock(), warm: stock() }, chunks: [...this.squares.keys()], tall: [], changing: [] };
    const loose = new Map<string, Stock["loose"][number]>();
    const at = new Vector3();
    const spin = new Matrix4();
    for (const thing of this.things) {
      const kind = KINDS[thing.k]!;
      const own = thing.s ? plan.out[thing.s] : plan;
      const y = this.foot(thing);
      const turn = turnOf(thing.h);
      spin.makeRotationY(turn).setPosition(thing.x, y, thing.z);
      // Posts stay for good, so a post that comes and goes is a block.
      const round = kind.post?.(thing) ?? 0;
      if (round && thing.s) own.blocks.push([thing.x, y + 0.5, thing.z, round * 2, 1, round * 2, turn]);
      else if (round) plan.posts.push([thing.x, thing.z, round]);
      const size = kind.box?.(thing), floor = kind.floor?.(thing) ?? (size && [size[0], size[2]]);
      if (floor) plan.clutter.push([thing.x, thing.z, floor[0]! / 2, floor[1]! / 2, turn]);
      if (kind.light) {
        at.set(0, kind.light.y, kind.light.z).applyMatrix4(spin);
        plan.lamps.push({ x: at.x, y: at.y, z: at.z, colour: kind.light.colour });
      }
      for (const [sx, sy, sz, face, table] of kind.seats?.(thing) ?? []) {
        at.set(sx, sy, sz).applyMatrix4(spin);
        own.seats.push({ x: at.x, y: at.y, z: at.z, heading: (((thing.h - (face * 180) / Math.PI) % 360) + 360) % 360, table });
      }
      if (kind.push) {
        const name = `${thing.k} ${thing.s ?? ""}`;
        let known = loose.get(name);
        if (!known) {
          known = { part: pack(this.model(thing, true, "summer"), new Matrix4()).get("tinted")!, mass: kind.push, places: [] };
          loose.set(name, known);
          own.loose.push(known);
        }
        known.places.push([thing.x, y, thing.z, turn]);
      } else if (kind.box) {
        const [w, h, d] = kind.box(thing);
        own.blocks.push([thing.x, y + h / 2, thing.z, w, h, d, turn]);
      }
      const { k, x, z, n, w, c } = thing;
      if (k === "banner" || k === "flagpole") plan.hangings.push({ k: k === "banner" ? "banner" : "flag", x, y, z, turn, n: n ?? (k === "banner" ? 4.5 : 10), w, c: c ?? "" });
    }
    for (const piece of this.pieces) (piece.run.s ? plan.out[piece.run.s] : plan).blocks.push(...railBlocks(piece));
    plan.changing = [...this.squares].filter(([, here]) => here.things.some((t) => t.s || KINDS[t.k]!.turns) || here.pieces.some((p) => p.run.s)).map(([name]) => name);
    plan.tall = [...this.squares].filter(([, here]) => here.things.some((t) => KINDS[t.k]!.far > LEAVES_OUT[0]) || here.pieces.some((p) => p.style.far > LEAVES_OUT[0])).map(([name]) => name);
    return plan;
  }
}

