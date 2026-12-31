import { DataUtils } from "three";
import type { Terrain } from "../world/terrain";
import { seeded } from "../world/random";

/**
 * The shape of the ground, once for the processor (`Heights`) and once for the graphics card
 * (`ground.ts`). Both read the same numbers, so feet and picture agree:
 *   1. the City's 2 m heights, smoothed with a B-spline;
 *   2. a small map of what is near: road level, cleared walks, walls, curb height;
 *   3. a repeating noise tile for unevenness.
 */

/** data/city/streets.json. Areas are outlines, each a list of rings [x, z, x, z, ...], outline first. */
export interface CityStreets {
  built: number[][][];
  /** Parts of buildings that stand on the ground, half a metre inside their walls: no ground is drawn there. */
  inside: number[][][];
  paint: Record<"yellow" | "yellow2" | "dash" | "bar", number[][]> & { arrow: [number, number, number, number][] };
  stalls: [number, number, number][];
  lamps: LampRow[];
  hydrants: [number, number, number][];
  signs: [number, number, number, string, number, string?][];
  /** x, z, direction, length of the arm. */
  signals: [number, number, number, number][];
  drains: [number, number, number][];
  manholes: [number, number, number][];
  potholes: [number, number, number][];
  heaps: [number, number, number, number][];
}

/** x, z, arm direction, height, kind, 1 when painted green. */
export type LampRow = [number, number, number, number, "path" | "davit" | "straight", number];

/** data/osm/streets.json. */
export interface MappedStreets {
  /** Areas at road level, and everything paved. */
  low: number[][][];
  clear: number[][][];
  /** Ponds: outline and water level. */
  pools: { p: number[]; y: number }[];
  /** Raised walks up to a terrace: middle line from the low end, width, height of the high end, doors in the side walls. */
  decks: { p: number[]; w: number; y: number; doors: [x: number, z: number, floor: number, width: number, height: number][] }[];
  /** Points of the height grid to change, and their new heights: the City's 2 m survey slopes where real banks are upright. */
  lift: [number, number][];
  /** x, z and share of full height for every point of a curb line; high ground is on the left. */
  curbs: number[][];
  /** Two ends and whether it is a ladder crossing. */
  crossings: [number, number, number, number, number][];
  /** Lower end first where the map says so. */
  steps: { p: number[]; w: number; n: number; rail: boolean; ramp?: boolean }[];
  walls: { p: number[]; k: string }[];
  /**
   * Ways cut into the ground between upright walls: middle line with the deep end last, width between the walls, and for
   * every point the floor and the ground to the left and right. `end`: a roller door closes the deep end, `house`: with a building over it.
   */
  /** `track`: the cutting of the railway, whose walls stand beside the rails in the vehicles module. Ends with the mouth of a tunnel. */
  ramps: { p: number[]; w: number; f: number[]; l: number[]; r: number[]; end: boolean; house?: boolean; track?: boolean }[];
  /** Gravel between the tracks as high as the stones under the rails: a shallow dish on that side in place of the trench. */
  gravel: number[][][];
  /** Tracks that feet wear across lawns: half the width, then x and z of every point. */
  trodden: number[][];
  lamps: LampRow[];
  things: { k: string; x: number; z: number; h: number; n?: number; t?: string; c?: string }[];
  /** Shovelled heaps at the corners of lawns: x, z, radius, turn. */
  heaps: CityStreets["heaps"];
}

export interface Tracks {
  tracks: { service?: string; points: [number, number][] }[];
  platforms: { ring: [number, number][] }[];
}

/** Metres. The road dips towards the gutter and the walk beside it stands a little proud. */
export const DIP = 0.1;
export const RISE = 0.05;
export const LIP = 0.012;
export const DIP_REACH = 3.5;
export const RISE_REACH = 4;
export const RAMP_REACH = 1.4;
/** Curb faces are this wide on top; the ground mesh changes level inside it. */
export const CURB = 0.15;

/** Depth of the ground under steps and platforms, in metres. */
export const SINK = 0.9;

/** Depth of the trench under the rails: the City's terrain runs over platforms and bridge ramps, up to 3 m above the track. */
export const TRENCH = 3.4;

/** The ground dips by this much in the last metre before the trench. Snow thins out there, or it would stand cut off behind the cap of the wall. */
export const SHOULDER = 0.02;

/** Walls count within this many metres. Beyond it the same number tells how deep a hole is, so that no wall seems to stand along the rim of a hole. */
export const WALL = 1.6;
export const DEEP = 1.605;

/** Written as the "cleared" distance where no ground is drawn. Real distances end at 1.6, so anything above HIDE means gone. */
export const GONE = 3.9;
export const HIDE = 2.6;

/** What the map knows about a point. */
export interface Sample {
  low: number;
  clear: number;
  wall: number;
  sink: number;
  curb: number;
  /** How far feet have worn a track, 0 to 1. */
  trodden: number;
}

/** The map covers a square window around the person; its values repeat every WINDOW metres. */
export const TILE = 32;
export const WINDOW = 256;
/** The map keeps metres as whole numbers, this many per metre: up to 8 m, a quarter of a millimetre apart. */
export const UNITS = 4095;

/** Noise tile: 256 x 256 points, one every quarter metre, repeating every 64 m. */
export const NOISE = 256;
export const NOISE_CELL = 0.25;
/** The winter wind blows from the north-west and pulls the snow on open lawns into long low drifts. */
export const WIND = [0.94, 0.34] as const;
/** Old tracks across lawns follow a level line of the slow noise; this is half their width in noise. */
export const TRAIL = 0.022;

const fade = (t: number) => (t >= 1 ? 0 : (1 - t) * (1 - t));
const clamp01 = (t: number) => Math.min(Math.max(t, 0), 1);

/** Four channels of smooth, repeating noise: fine bumps, slow swells, slab tilt, lumps. */
export function noiseTile(): Uint8Array<ArrayBuffer> {
  const random = seeded(7);
  const data = new Uint8Array(NOISE * NOISE * 4);
  const layers = [[8, 16, 32], [2, 4, 8], [32, 43, 64], [16, 32, 64]];
  layers.forEach((frequencies, channel) => {
    const sum = new Float32Array(NOISE * NOISE);
    frequencies.forEach((frequency, octave) => {
      const grid = Float32Array.from({ length: frequency * frequency }, () => random() * 2 - 1);
      const strength = 0.55 ** octave;
      for (let r = 0; r < NOISE; r++) {
        for (let c = 0; c < NOISE; c++) {
          const x = (c / NOISE) * frequency;
          const y = (r / NOISE) * frequency;
          sum[r * NOISE + c]! += strength * smoothGrid(grid, frequency, x, y);
        }
      }
    });
    let most = 0;
    for (const v of sum) most = Math.max(most, Math.abs(v));
    sum.forEach((v, i) => (data[i * 4 + channel] = Math.round(127.5 + (v / most) * 127.5)));
  });
  return data;
}

function smoothGrid(grid: Float32Array, size: number, x: number, y: number): number {
  const c = Math.floor(x);
  const r = Math.floor(y);
  const ease = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
  const u = ease(x - c);
  const v = ease(y - r);
  const at = (i: number, j: number) => grid[((r + j) % size) * size + ((c + i) % size)]!;
  return (at(0, 0) * (1 - u) + at(1, 0) * u) * (1 - v) + (at(0, 1) * (1 - u) + at(1, 1) * u) * v;
}

export const tileKey = (c: number, r: number) => (r + 512) * 1024 + c + 512;

/** Reach of the rough map in tiles, and its height step in metres. */
export const CORNER = { col: -39, row: -24, cols: 59, rows: 51, step: 0.027 } as const;

/** The City's 2 m grid: size, and the corner it starts from. */
export interface Frame {
  cols: number;
  rows: number;
  cell: number;
  x: number;
  z: number;
}

/** City heights at every grid point, metres. */
export function gridOf(terrain: Pick<Terrain, "heightAt">, frame: Frame): Float32Array<ArrayBuffer> {
  const grid = new Float32Array(frame.cols * frame.rows);
  for (let r = 0, i = 0; r < frame.rows; r++) {
    for (let c = 0; c < frame.cols; c++) grid[i++] = terrain.heightAt(frame.x + c * frame.cell, frame.z + r * frame.cell);
  }
  return grid;
}

export class Heights {
  /** Map points along one side of a tile. */
  readonly size: number;
  readonly cols: number;
  readonly rows: number;
  /** Height of steps, which wins over the ground. */
  over: ((x: number, z: number) => number | null) | null = null;
  /** Metres of snow on those steps. */
  drift: (x: number, z: number) => number = () => 0;
  /** Level changes of the whole campus, one value a metre; see `Tiles.rough`. */
  rough: Int8Array<ArrayBuffer> | null = null;
  private readonly tiles = new Map<number, Int16Array>();
  private lastKey = NaN;
  private lastTile: Int16Array | undefined;

  /** With `make`, missing tiles are made at once. The page has no `make`: its tiles arrive from the worker. */
  constructor(private readonly frame: Frame, readonly grid: Float32Array<ArrayBuffer>, readonly noise: Uint8Array<ArrayBuffer>, perMetre: number, private readonly make?: (col: number, row: number, n: number) => Int16Array) {
    this.size = TILE * perMetre;
    this.cols = frame.cols;
    this.rows = frame.rows;
  }

  /** B-spline height of the bare terrain, easing into made-up gentle hills beyond the City's grid. */
  base(x: number, z: number): number {
    const { x: left, z: top, cell } = this.frame;
    const away = Math.hypot(Math.max(left + cell - x, 0, x - left - (this.cols - 2) * cell), Math.max(top + cell - z, 0, z - top - (this.rows - 2) * cell));
    const near = this.spline(x, z);
    return away > 0 ? near + (hills(x, z) - near) * smooth(away / HILLS) : near;
  }

  private spline(x: number, z: number): number {
    const u = (x - this.frame.x) / this.frame.cell;
    const v = (z - this.frame.z) / this.frame.cell;
    const c = Math.floor(u);
    const r = Math.floor(v);
    const [x0, x1, x2, x3] = weights(u - c);
    const [z0, z1, z2, z3] = weights(v - r);
    const row = (j: number) => {
      const s = Math.min(Math.max(r + j, 0), this.rows - 1) * this.cols;
      const at = (i: number) => this.grid[s + Math.min(Math.max(c + i, 0), this.cols - 1)]!;
      return at(-1) * x0 + at(0) * x1 + at(1) * x2 + at(2) * x3;
    };
    return row(-1) * z0 + row(0) * z1 + row(1) * z2 + row(2) * z3;
  }

  /** Map values around a point: distances in metres (positive inside), hole depth and curb. Null while its tile is not here. */
  sample(x: number, z: number): Sample | null {
    if (!this.read(x, z)) return null;
    const [r, g, b, a] = this.out;
    return { low: r / UNITS, clear: g / UNITS, wall: Math.min(Math.max(-b, 0) / UNITS, WALL), sink: Math.max(-b / UNITS - DEEP, 0), curb: Math.max(a, 0) / UNITS, trodden: Math.max(-a, 0) / UNITS };
  }

  private readonly out: [number, number, number, number] = [0, 0, 0, 0];

  private read(x: number, z: number): boolean {
    const n = this.size;
    // Map points sit in the middle of their cells, as texture samples do.
    const u = (x / TILE) * n - 0.5;
    const v = (z / TILE) * n - 0.5;
    const c = Math.floor(u);
    const r = Math.floor(v);
    const fx = u - c;
    const fz = v - r;
    const out = this.out;
    out[0] = out[1] = out[2] = out[3] = 0;
    for (let k = 0; k < 4; k++) {
      const cc = c + (k & 1);
      const rr = r + (k >> 1);
      const w = (k & 1 ? fx : 1 - fx) * (k >> 1 ? fz : 1 - fz);
      const tc = Math.floor(cc / n);
      const tr = Math.floor(rr / n);
      const key = tileKey(tc, tr);
      if (key !== this.lastKey) {
        this.lastTile = this.tile(tc, tr);
        this.lastKey = key;
      }
      const t = this.lastTile;
      if (!t) return false;
      const i = ((rr - tr * n) * n + (cc - tc * n)) * 4;
      out[0] += t[i]! * w;
      out[1] += t[i + 1]! * w;
      out[2] += t[i + 2]! * w;
      out[3] += t[i + 3]! * w;
    }
    return true;
  }

  noiseAt(x: number, z: number, channel: number): number {
    const u = x / NOISE_CELL - 0.5;
    const v = z / NOISE_CELL - 0.5;
    const c = Math.floor(u);
    const r = Math.floor(v);
    const at = (i: number, j: number) => this.noise[(((r + j) & 255) * NOISE + ((c + i) & 255)) * 4 + channel]!;
    const fx = u - c;
    const fz = v - r;
    const value = (at(0, 0) * (1 - fx) + at(1, 0) * fx) * (1 - fz) + (at(0, 1) * (1 - fx) + at(1, 1) * fx) * fz;
    return (value / 255) * 2 - 1;
  }

  /**
   * Height of the ground, curbs and steps included, snow not included. Never waits: far from the
   * person it comes from the rough map, which is within about 5 cm, or 10 cm on a curb.
   */
  heightAt = (x: number, z: number): number => {
    const steps = this.over?.(x, z);
    if (steps != null) return steps;
    return this.ground(x, z, true);
  };

  /** Ground without steps. */
  ground(x: number, z: number, holes: boolean): number {
    const s = this.sample(x, z);
    if (!s) return this.base(x, z) + Math.min(this.level(x, z), -this.deep(x, z));
    const sunk = holes ? s.sink : this.deep(x, z);
    return this.base(x, z) + kerb(s.low, s.curb) + this.uneven(x, z, s.low, s.clear, s.wall) - sunk;
  }

  /** Metres from the terrain down to the floor of a sunken way; set by whoever knows them. */
  deep: (x: number, z: number) => number = () => 0;

  /** The rough map between its points. */
  private level(x: number, z: number): number {
    const { rough } = this;
    if (!rough) return 0;
    const wide = CORNER.cols * TILE;
    const u = x - CORNER.col * TILE - 0.5;
    const v = z - CORNER.row * TILE - 0.5;
    const c = Math.floor(u);
    const r = Math.floor(v);
    if (c < 0 || r < 0 || c + 1 >= wide || r + 1 >= CORNER.rows * TILE) return 0;
    const [fx, fz, i] = [u - c, v - r, r * wide + c];
    return ((rough[i]! * (1 - fx) + rough[i + 1]! * fx) * (1 - fz) + (rough[i + wide]! * (1 - fx) + rough[i + wide + 1]! * fx) * fz) * CORNER.step;
  }

  /** Small unevenness: lumpy lawns a little above or below the walks, heaved slabs, tired asphalt. */
  private uneven(x: number, z: number, low: number, clear: number, wall: number): number {
    const lawn = clamp01(-clear / 0.18);
    const road = clamp01(low / 0.6);
    const calm = clamp01(wall / 1.5);
    const fine = this.noiseAt(x, z, 0);
    const slow = this.noiseAt(x, z, 1);
    return (lawn * (0.022 * fine + 0.03 * slow + 0.004) + (1 - lawn) * (1 - road) * 0.009 * this.noiseAt(x, z, 2) + road * 0.012 * slow) * calm;
  }

  /** Metres of snow lying on the ground at a point, for `depth` metres on open lawn. */
  snowAt(x: number, z: number, snow: number): number {
    if (snow <= 0.002) return 0;
    const s = this.sample(x, z);
    if (!s) return 0;
    const [along, across] = [x * WIND[0] + z * WIND[1], z * WIND[0] - x * WIND[1]];
    const drift = this.noiseAt(along * 0.35, across * 1.4, 3);
    const trail = Math.max(
      hump(this.noiseAt(x * 0.5, z * 0.5, 1) / TRAIL) * clamp01(this.noiseAt(x * 0.13, z * 0.13, 3) * 4),
      s.trodden,
    );
    const fresh = smooth((this.noiseAt(x * 0.23, z * 0.23, 3) + 0.2) / 0.4);
    const deep = settled(lying(s, snow, this.noiseAt(x, z, 3), this.noiseAt(x, z, 1), this.noiseAt(x * 3.1, z * 3.1, 3), drift, trail, fresh));
    // The snow of the lawn lies hidden under steps, decks and ice, unless it is deep enough to look out.
    const over = this.over?.(x, z) ?? null;
    return over === null ? deep : Math.max(this.ground(x, z, true) + deep - over, Math.min(this.drift(x, z), snow));
  }

  /** One 32 m square of the map, if it is here. */
  tile(col: number, row: number): Int16Array | undefined {
    const key = tileKey(col, row);
    const known = this.tiles.get(key);
    if (known || !this.make) return known;
    const made = this.make(col, row, this.size);
    this.keep(col, row, made);
    return made;
  }

  keep(col: number, row: number, tile: Int16Array): void {
    if (this.tiles.size > 300) this.tiles.delete(this.tiles.keys().next().value!);
    this.tiles.set(tileKey(col, row), tile);
    this.lastKey = NaN;
  }
}

/** Half-float bits for every whole number of the map, for the graphics card. */
export function halves(): Uint16Array {
  const out = new Uint16Array(65536);
  for (let i = 0; i < 65536; i++) out[i] = DataUtils.toHalfFloat((i - 32768) / UNITS);
  return out;
}

function weights(t: number): [number, number, number, number] {
  const s = 1 - t;
  return [(s * s * s) / 6, (3 * t * t * t - 6 * t * t + 4) / 6, (3 * s * s * s - 6 * s * s + 4) / 6, (t * t * t) / 6];
}

/** Height added near a curb. `low` is metres into road level, `curb` the packed curb share. */
export function kerb(low: number, curb: number): number {
  const there = clamp01(curb * 2);
  const full = Math.max(curb * 2 - 1, 0);
  if (low >= 0) return -DIP * there * fade(low / DIP_REACH);
  const raised = RISE * fade(-low / RISE_REACH);
  const dropped = (LIP - DIP) * fade(-low / RAMP_REACH);
  return there * (dropped + (raised - dropped) * full);
}

/** The unknown land around the campus takes over within this many metres. */
export const HILLS = 700;

/** A guess at the land beyond the data: rising to the north, falling to the river in the south. The same sums as in ground.ts. */
export function hills(x: number, z: number): number {
  return Math.sin(x / 310 + z / 530) * 5 + Math.sin(z / 270 - x / 610) * 4 + smooth((-z - 900) / 2200) * 45 - smooth((z - 700) / 2200) * 45 - 3;
}

/** Metres of snow on the ground. The same sums as `snowOn` in ground.ts. */
export function lying(s: { low: number; clear: number; wall: number; curb: number; sink?: number; trodden?: number }, snow: number, lumps: number, slow: number, clods: number, drift = 0, trail = 0, fresh = 0.5): number {
  const { sink = 0, trodden = 0 } = s;
  const edge = s.clear + lumps * 0.16 + slow * 0.12 + fresh * clods * 0.22;
  const open = smooth(-s.clear - 0.5);
  const thin = 1 - 0.6 * smooth(sink / SHOULDER) * smooth((0.6 - sink) / 0.3);
  const lawn = snow * (0.95 + 0.22 * slow + open * (0.28 * drift - 0.4 * trail)) * smooth(-edge / (0.95 - 0.55 * fresh)) * (0.45 + 0.55 * smooth(s.wall / 1.4)) * thin;
  // Old banks have sunk and gone smooth, fresh ones are high and broken into blocks. Tracks cut through both.
  const blocks = 0.1 * clods + fresh * 0.7 * (smooth((clods + 0.12) / 0.4) - 0.4);
  const pushed = Math.min(1.15 * Math.sqrt(snow), 0.75) * (0.75 + 0.45 * fresh) * (1 + blocks);
  // Shovelled edge beside walks.
  const walk = pushed * 0.28 * (0.7 + 0.5 * lumps) * hump((-edge - 0.6 + 0.1 * fresh) / (0.75 - 0.2 * fresh)) * smooth((-s.low - 0.4) / 0.8) * (1 - 0.85 * trail) * thin;
  // Plough bank along the gutter, open at ramps and driveways.
  const full = Math.max(s.curb * 2 - 1, 0);
  const road = pushed * (0.75 + 0.55 * lumps) * hump((s.low - 0.25 - 0.25 * slow) / 0.95) * smooth(full * 1.6 - 0.5) * (1 - 0.6 * trail);
  // Wedge the wind leaves on paving along walls, here and there, but not where people walk. Below a roof the distance is 0 and nothing lies.
  const wedge = 1.15 * snow * smooth(s.wall / 0.05) * smooth(s.clear / 0.3) * smooth(1 - s.wall / (1.05 + 0.6 * lumps)) * smooth((slow + 0.12) / 0.3) * (1 - trodden);
  return Math.max(lawn + walk + wedge, road) - 0.03;
}

/** Snow sinks to nothing towards its rim. The same step as in ground.ts. */
const settled = (snow: number) => Math.max(snow, 0) * smooth((snow - 0.015) / 0.065);

const smooth = (t: number) => {
  const v = clamp01(t);
  return v * v * (3 - 2 * v);
};
/** 1 at 0, falling to 0 at -1 and 1. */
const hump = (t: number) => (Math.abs(t) >= 1 ? 0 : (1 - t * t) ** 2);
