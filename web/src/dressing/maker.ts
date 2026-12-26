import { Matrix4, Vector3 } from "three";
import type { Block } from "../streets/blocks";
import { Heights, type Frame, type MappedStreets } from "../streets/heights";
import { joinParts, pack, Shape, type Look, type Packed } from "../streets/shape";
import { Steps } from "../streets/steps";
import { seeded } from "../world/random";
import type { World } from "../world/world";
import { ART } from "./art";
import type { Hanging } from "./cloth";
import type { Kind, Thing } from "./parts";
import { pieces, railBlocks, stairRails, type Floor, type Piece, type Run } from "./rails";
import { SEATS } from "./seats";
import { THINGS } from "./things";

/** Metres across one square of the map; squares are built and shown as a whole. */
export const CHUNK = 24;
export const chunkOf = (x: number, z: number) => `${Math.floor(x / CHUNK)},${Math.floor(z / CHUNK)}`;

export const KINDS: Record<string, Kind> = { ...SEATS, ...THINGS, ...ART };

/** What data/fetch_dressing.py writes. */
export interface Dressing {
  things: Thing[];
  runs: Run[];
  /** Looks of handrails on steps: nearest steps to x, z get this colour, or none. */
  stairs?: { x: number; z: number; c?: string; none?: boolean }[];
}

/** How much of a square is drawn: 3 everything, 2 plain shapes with shadows, 1 without shadows, 0 only what stands tall. */
export type Level = 3 | 2 | 1 | 0;
/** What a level leaves out: kinds that disappear nearer than this many metres. */
const LEAVES_OUT = [200, 80, 50, 0] as const;
/** Metres from the camera up to which squares have level 3, 2, 1 and 0. */
export const REACH = { laptop: [14, 42, 88, 330], phone: [6, 0, 45, 130] } as const;

export interface Plan {
  posts: World["posts"];
  blocks: Block[];
  lamps: World["lamps"];
  seats: { x: number; y: number; z: number; heading: number; table: boolean }[];
  /** Light things that can be knocked over: one model and where its copies stand, [x, y, z, turn]. */
  loose: { part: Packed; mass: number; places: [number, number, number, number][] }[];
  hangings: Hanging[];
  /** Squares with anything in them, and with anything tall. */
  chunks: string[];
  tall: string[];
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
  private readonly squares = new Map<string, { things: Thing[]; pieces: Piece[]; stairs: Steps["stairs"] }>();
  private readonly rails = new Map<Steps["stairs"][number], string | undefined>();

  constructor(files: Dressing[], mapped: Pick<MappedStreets, "steps" | "lift">, frame: Frame, grid: Float32Array<ArrayBuffer>) {
    // Where the City measured a roof or missed a pond.
    for (const [i, y] of mapped.lift) grid[i] = y;
    this.heights = new Heights(frame, grid, new Uint8Array(0), 4);
    this.steps = new Steps(mapped.steps, this.heights);
    this.floor = (x, z) => this.steps.heightAt(x, z) ?? this.heights.base(x, z);
    this.things = files.flatMap((f) => f.things).filter((t) => KINDS[t.k]);
    this.pieces = files.flatMap((f) => f.runs).flatMap((run) => pieces(run, this.floor));
    for (const thing of this.things) this.square(thing.x, thing.z).things.push(thing);
    for (const piece of this.pieces) {
      const middle = piece.spots[piece.spots.length >> 1]!;
      this.square(middle[0], middle[2]).pieces.push(piece);
    }
    const looks = files.flatMap((f) => f.stairs ?? []);
    for (const stair of this.steps.stairs) {
      const { x, z } = stair.line.spot(stair.line.length / 2);
      const look = looks.find((l) => Math.hypot(l.x - x, l.z - z) < 4);
      const railed = () => stair.treads.length > 2 && mapped.steps.some(({ p, rail }) => rail && stair.line.near(p[0]!, p[1]!).away < 0.3 && stair.line.near(p.at(-2)!, p.at(-1)!).away < 0.3);
      if (look ? look.none : !railed()) continue;
      this.rails.set(stair, look ? look.c : "#4b1f1c");
      this.square(x, z).stairs.push(stair);
    }
  }

  private square(x: number, z: number) {
    const name = chunkOf(x, z);
    let here = this.squares.get(name);
    if (!here) this.squares.set(name, (here = { things: [], pieces: [], stairs: [] }));
    return here;
  }

  /** Height a thing stands on. */
  foot(thing: Thing): number {
    return thing.y ?? this.floor(thing.x, thing.z);
  }

  /** All parts of one square, one per look. */
  chunk(name: string, level: Level): [Look, Packed][] {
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
    for (const { style, spots, first, last, run } of here.pieces) if (style.far > LEAVES_OUT[level]) style.build(shape, spots, { first, last }, run);
    if (level) for (const stair of here.stairs) stairRails(stair, shape, this.rails.get(stair));
    add(pack(shape));
    const place = new Matrix4();
    for (const thing of here.things) {
      const kind = KINDS[thing.k]!;
      if (kind.push || kind.far <= LEAVES_OUT[level]) continue;
      place.makeRotationY(turnOf(thing.h)).setPosition(thing.x, this.foot(thing), thing.z);
      add(pack(this.model(thing, near), place));
    }
    return [...made].map(([look, list]) => [look, joinParts(list)]);
  }

  /** Things that look alike share one model; a few versions of each keep rows from looking copied. */
  private model(thing: Thing, near: boolean): Shape {
    const version = Math.abs(Math.floor(thing.x * 7.3 + thing.z * 3.1)) % 7;
    const name = [thing.k, near, version, thing.n, thing.w, thing.t, thing.c].join("|");
    let shape = this.models.get(name);
    if (!shape) {
      if (this.models.size > 300) this.models.clear();
      shape = new Shape(near, seeded(version * 977 + thing.k.length * 31 + (thing.t?.length ?? 0)));
      KINDS[thing.k]!.make(shape, thing);
      this.models.set(name, shape);
    }
    return shape;
  }

  /** What the other modules need to know. */
  plan(): Plan {
    const plan: Plan = { posts: [], blocks: [], lamps: [], seats: [], loose: [], hangings: [], chunks: [...this.squares.keys()], tall: [] };
    const loose = new Map<string, Plan["loose"][number]>();
    const at = new Vector3();
    const spin = new Matrix4();
    for (const thing of this.things) {
      const kind = KINDS[thing.k]!;
      const y = this.foot(thing);
      const turn = turnOf(thing.h);
      spin.makeRotationY(turn).setPosition(thing.x, y, thing.z);
      if (kind.post) plan.posts.push([thing.x, thing.z, kind.post(thing)]);
      if (kind.light) {
        at.set(0, kind.light.y, kind.light.z).applyMatrix4(spin);
        plan.lamps.push({ x: at.x, y: at.y, z: at.z, colour: kind.light.colour });
      }
      for (const [sx, sy, sz, face, table] of kind.seats?.(thing) ?? []) {
        at.set(sx, sy, sz).applyMatrix4(spin);
        plan.seats.push({ x: at.x, y: at.y, z: at.z, heading: (((thing.h - (face * 180) / Math.PI) % 360) + 360) % 360, table });
      }
      if (kind.push) {
        const known = loose.get(thing.k) ?? { part: pack(this.model(thing, true), new Matrix4()).get("tinted")!, mass: kind.push, places: [] };
        loose.set(thing.k, known);
        known.places.push([thing.x, y, thing.z, turn]);
      } else if (kind.box) {
        const [w, h, d] = kind.box(thing);
        plan.blocks.push([thing.x, y + h / 2, thing.z, w, h, d, turn]);
      }
      const { k, x, z, n, c } = thing;
      if (k === "banner" || k === "flagpole") plan.hangings.push({ k: k === "banner" ? "banner" : "flag", x, y, z, turn, n: n ?? (k === "banner" ? 4.5 : 10), c: c ?? "" });
    }
    for (const piece of this.pieces) plan.blocks.push(...railBlocks(piece));
    plan.loose = [...loose.values()];
    plan.tall = [...this.squares].filter(([, here]) => here.things.some((t) => KINDS[t.k]!.far > LEAVES_OUT[0]) || here.pieces.some((p) => p.style.far > LEAVES_OUT[0])).map(([name]) => name);
    return plan;
  }
}

