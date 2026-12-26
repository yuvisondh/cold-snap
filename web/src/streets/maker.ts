import type { World } from "../world/world";
import { seeded } from "../world/random";
import { Barriers } from "./barriers";
import type { Block } from "./blocks";
import { plates } from "./crossings";
import { Curbs } from "./curbs";
import type { Thing } from "./furniture";
import { Heights, noiseTile, type CityStreets, type Frame, type LampRow, type MappedStreets } from "./heights";
import { Landmarks } from "./landmarks";
import { Marks } from "./marks";
import { Props } from "./props";
import { chunkOf, joinParts, pack, Shape, type Look, type Packed } from "./shape";
import { Steps } from "./steps";
import { Tiles } from "./tiles";

/** What the page needs to know before anything is drawn. */
export interface Plan {
  noise: Uint8Array<ArrayBuffer>;
  rough: Int8Array<ArrayBuffer>;
  steps: MappedStreets["steps"];
  tracks: Tiles["tracks"];
  stalls: CityStreets["stalls"];
  heaps: CityStreets["heaps"];
  lamps: World["lamps"];
  posts: World["posts"];
  blocks: Block[];
  /** Light things that can be knocked over: one model and where its copies stand, [x, y, z, turn]. */
  loose: { part: Packed; mass: number; places: [number, number, number, number][] }[];
}

/** Everything that takes long: the map around curbs and walls, and all models. Runs in the worker, and in tests. */
export class Maker {
  readonly heights: Heights;
  readonly steps: Steps;
  private readonly props: Props;
  private readonly curbs: Curbs;
  private readonly barriers: Barriers;
  private readonly marks: Marks;
  private readonly landmarks: Landmarks;
  private readonly flights = new Map<string, Steps["stairs"]>();

  constructor(private readonly city: CityStreets, private readonly mapped: MappedStreets, private readonly tiles: Tiles, frame: Frame, grid: Float32Array<ArrayBuffer>, perMetre: number) {
    const heights = new Heights(frame, grid, noiseTile(), perMetre, (col, row, n) => tiles.make(col, row, n));
    this.heights = heights;
    this.steps = new Steps(mapped.steps, heights);
    tiles.sink(this.steps.holes);
    heights.over = this.steps.heightAt;
    this.landmarks = new Landmarks(heights, chunkOf);
    this.props = new Props(this.things(), heights);
    this.curbs = new Curbs(mapped.curbs, heights, chunkOf);
    this.barriers = new Barriers(mapped, heights, chunkOf);
    this.marks = new Marks(city, mapped.crossings, heights, chunkOf);
    for (const stair of this.steps.stairs) {
      const { x, z } = stair.line.spot(stair.line.length / 2);
      const name = chunkOf(x, z);
      this.flights.set(name, [...(this.flights.get(name) ?? []), stair]);
    }
  }

  private things(): Thing[] {
    const { city, mapped } = this;
    // Some lamps on the main walks carry banners.
    const banner = (x: number, z: number) => (x > -330 && x < 240 && z > -280 && z < 230 ? ["#c63a22", "#d9731e", "#dba21c"][Math.abs(Math.floor(x * 1.7 + z * 3.3)) % 9] : undefined);
    const lamp = ([x, z, h, n, kind, green]: LampRow): Thing => ({ k: `lamp_${kind}`, x, z, h, n, c: green ? "green" : kind === "path" ? banner(x, z) : undefined });
    const at = (k: string) => ([x, z, h]: [number, number, number]): Thing => ({ k, x, z, h });
    return [
      ...city.lamps.map(lamp), ...mapped.lamps.map(lamp), ...mapped.things, ...signPosts(city.signs),
      ...city.hydrants.map(at("hydrant")), ...city.drains.map(at("grate")), ...city.manholes.map(at("manhole")),
      ...city.signals.map(([x, z, h, n]): Thing => ({ k: "signal", x, z, h, n })), ...this.landmarks.flags(),
    ];
  }

  plan(rough: Int8Array<ArrayBuffer>): Plan {
    const { lamps, posts, blocks, loose } = this.props.plan();
    return {
      noise: this.heights.noise, rough, steps: this.mapped.steps, tracks: this.tiles.tracks, stalls: this.city.stalls, heaps: this.city.heaps, lamps, posts, loose,
      blocks: [...blocks, ...this.steps.solids(), ...this.barriers.solids(), ...this.landmarks.solids()],
    };
  }

  /** All parts of one chunk ("col,row"), one per look. */
  chunk(chunk: string, near: boolean): [Look, Packed][] {
    const shape = new Shape(near, seeded(chunk.split(",").reduce((sum, v) => sum * 311 + Number(v) + 99, 7)));
    this.curbs.build(chunk, shape);
    this.barriers.build(chunk, shape);
    this.marks.build(chunk, shape);
    this.landmarks.build(chunk, shape);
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
