import type { World } from "../world/world";
import { seeded } from "../world/random";
import { Walls } from "./barriers";
import type { Block } from "./blocks";
import { plates } from "./crossings";
import { Curbs } from "./curbs";
import { Decks } from "./decks";
import type { Thing } from "./furniture";
import { CORNER, Heights, noiseTile, TILE, type CityStreets, type Frame, type LampRow, type MappedStreets } from "./heights";
import { Landmarks } from "./landmarks";
import { Marks } from "./marks";
import { Plaza } from "./plaza";
import { Pools } from "./pools";
import { Props } from "./props";
import { Ramps } from "./ramps";
import { chunkOf, joinParts, pack, Shape, type Look, type Packed } from "./shape";
import { Steps } from "./steps";
import { Tiles } from "./tiles";

/** What the page needs to know before anything is drawn. */
export interface Plan {
  noise: Uint8Array<ArrayBuffer>;
  rough: Int8Array<ArrayBuffer>;
  steps: MappedStreets["steps"];
  pools: MappedStreets["pools"];
  decks: MappedStreets["decks"];
  ramps: MappedStreets["ramps"];
  lift: MappedStreets["lift"];
  tracks: Tiles["tracks"];
  stalls: CityStreets["stalls"];
  heaps: CityStreets["heaps"];
  lamps: World["lamps"];
  posts: World["posts"];
  blocks: Block[];
  /** Feet of walls beside sunken ways: x and z from, x and z to, with the high ground on the left. */
  fronts: [number, number, number, number][];
}

/** Everything that takes long: the map around curbs and walls, and all models. Runs in the worker, and in tests. */
export class Maker {
  readonly heights: Heights;
  readonly steps: Steps;
  private readonly pools: Pools;
  private readonly decks: Decks;
  private readonly props: Props;
  private readonly curbs: Curbs;
  private readonly walls: Walls;
  private readonly ramps: Ramps;
  private readonly marks: Marks;
  private readonly landmarks: Landmarks;
  private readonly flights = new Map<string, Steps["stairs"]>();

  constructor(private readonly city: CityStreets, private readonly mapped: MappedStreets, private readonly tiles: Tiles, frame: Frame, grid: Float32Array<ArrayBuffer>, perMetre: number) {
    for (const [i, y] of mapped.lift) grid[i] = y;
    const heights = new Heights(frame, grid, noiseTile(), perMetre, (col, row, n) => tiles.make(col, row, n));
    this.heights = heights;
    this.ramps = tiles.ramps = new Ramps(mapped.ramps, heights, chunkOf);
    heights.deep = this.ramps.depth;
    this.steps = new Steps(mapped.steps, heights);
    tiles.sink(this.steps.holes);
    tiles.steps = this.steps;
    this.pools = new Pools(mapped.pools, heights, chunkOf);
    this.decks = new Decks(mapped.decks, heights, chunkOf);
    const plaza = new Plaza(heights);
    heights.over = (x, z) => this.steps.heightAt(x, z) ?? this.decks.heightAt(x, z) ?? this.pools.heightAt(x, z) ?? plaza.heightAt(x, z);
    heights.drift = this.steps.snowAt;
    this.landmarks = new Landmarks(heights, chunkOf);
    this.props = new Props(this.things(), heights);
    this.curbs = new Curbs(mapped.curbs, heights, chunkOf);
    this.walls = new Walls(mapped.walls, heights, chunkOf);
    this.marks = new Marks(city, mapped.crossings, heights, chunkOf);
    for (const stair of [...this.steps.stairs, ...this.steps.slopes]) {
      const { x, z } = stair.line.spot(stair.line.length / 2);
      const name = chunkOf(x, z);
      this.flights.set(name, [...(this.flights.get(name) ?? []), stair]);
    }
  }

  private things(): Thing[] {
    const { city, mapped } = this;
    const lamp = ([x, z, h, n, kind, green]: LampRow): Thing => ({ k: `lamp_${kind}`, x, z, h, n, c: green ? "green" : undefined });
    const at = (k: string) => ([x, z, h]: [number, number, number]): Thing => ({ k, x, z, h });
    return [
      ...city.lamps.map(lamp), ...mapped.lamps.map(lamp), ...mapped.things, ...signPosts(city.signs),
      ...city.hydrants.map(at("hydrant")), ...city.drains.map(at("grate")), ...city.manholes.map(at("manhole")),
      ...city.signals.map(([x, z, h, n]): Thing => ({ k: "signal", x, z, h, n })),
    ];
  }

  plan(rough: Int8Array<ArrayBuffer>): Plan {
    this.lower(rough);
    const { lamps, posts, blocks } = this.props.plan();
    return {
      noise: this.heights.noise, rough, steps: this.mapped.steps, pools: this.mapped.pools, decks: this.mapped.decks, ramps: this.mapped.ramps, lift: this.mapped.lift, tracks: this.tiles.tracks, stalls: this.city.stalls, heaps: [...this.city.heaps, ...this.mapped.heaps], lamps, posts,
      blocks: [...blocks, ...this.steps.solids(), ...this.walls.solids(), ...this.ramps.solids(), ...this.landmarks.solids()],
      fronts: [...this.ramps.fronts(), ...this.steps.fronts()],
    };
  }

  /** The rough map is made before the terrain is here, so it learns about ramps last. */
  private lower(rough: Int8Array<ArrayBuffer>): void {
    const { col, row, cols, rows, step } = CORNER;
    if (!rough.length) return;
    for (const [x0, z0, x1, z1] of this.ramps.boxes) {
      for (let r = Math.max(Math.floor(z0) - row * TILE, 0); r <= Math.min(Math.ceil(z1) - row * TILE, rows * TILE - 1); r++) {
        for (let c = Math.max(Math.floor(x0) - col * TILE, 0); c <= Math.min(Math.ceil(x1) - col * TILE, cols * TILE - 1); c++) {
          const deep = this.ramps.depth(col * TILE + c + 0.5, row * TILE + r + 0.5);
          if (deep > 0) rough[r * cols * TILE + c] = Math.max(Math.round(-deep / step), -127);
        }
      }
    }
  }

  /** All parts of one chunk ("col,row"), one per look. */
  chunk(chunk: string, near: boolean): [Look, Packed][] {
    const shape = new Shape(near, seeded(chunk.split(",").reduce((sum, v) => sum * 311 + Number(v) + 99, 7)));
    this.curbs.build(chunk, shape);
    this.walls.build(chunk, shape);
    this.ramps.build(chunk, shape);
    this.marks.build(chunk, shape);
    this.landmarks.build(chunk, shape);
    this.pools.build(chunk, shape);
    this.decks.build(chunk, shape);
    for (const stair of this.flights.get(chunk) ?? []) this.steps.build(stair, shape);
    const made = new Map<Look, Packed[]>();
    for (const [look, packed] of pack(shape)) made.set(look, [packed]);
    this.props.build(chunk, near, made);
    if (near) this.props.place(plates(this.mapped.crossings, chunk, this.heights), near, made);
    return [...made].map(([look, list]) => [look, joinParts(list)]);
  }
}

/** Joins the City's sign blades into posts: the first blade gives the post its direction. */
function signPosts(signs: CityStreets["signs"]): Thing[] {
  const posts = new Map<string, CityStreets["signs"]>();
  for (const sign of signs) posts.set(`${sign[0]},${sign[1]}`, [...(posts.get(`${sign[0]},${sign[1]}`) ?? []), sign]);
  return [...posts.values()].map((blades) => {
    blades.sort((a, b) => a[4] - b[4]);
    const [x, z, h] = blades[0]!;
    // Turning right by the compass is turning left around y.
    const t = blades.map(([, , heading, kind, , words]) => `${kind}:${(((h - heading) * Math.PI) / 180).toFixed(3)}:${words ?? ""}`).join("|");
    return { k: "sign", x, z, h, t };
  });
}
