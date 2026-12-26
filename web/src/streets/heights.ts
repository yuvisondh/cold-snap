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
  low: number[][][];
  clear: number[][][];
  built: number[][][];
  /** Parts of buildings that stand on the ground, half a metre inside their walls: no ground is drawn there. */
  inside: number[][][];
  paint: Record<"yellow" | "yellow2" | "dash" | "bar", number[][]> & { arrow: [number, number, number, number][] };
  stalls: [number, number, number][];
  lamps: LampRow[];
  hydrants: [number, number, number][];
  signs: [number, number, number, string, number, string?][];
  signals: [number, number][];
  drains: [number, number, number][];
  manholes: [number, number, number][];
  potholes: [number, number, number][];
  heaps: [number, number, number][];
}

/** x, z, arm direction, height, kind, 1 when painted green. */
export type LampRow = [number, number, number, number, "path" | "davit" | "straight", number];

/** data/osm/streets.json. */
export interface MappedStreets {
  /** x, z and share of full height for every point of a curb line; high ground is on the left. */
  curbs: number[][];
  /** Two ends and whether it is a ladder crossing. */
  crossings: [number, number, number, number, number][];
  /** Lower end first where the map says so. */
  steps: { p: number[]; w: number; n: number; rail: boolean }[];
  walls: { p: number[]; k: string }[];
  fences: { p: number[]; k: string }[];
  lamps: LampRow[];
  things: { k: string; x: number; z: number; h: number; n?: number; t?: string; c?: string }[];
}

export interface Tracks {
  tracks: { points: [number, number][] }[];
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

/** Marks the map where no ground is drawn. Anything above HIDE is not a depth. */
export const GONE = 3;
export const HIDE = 1.5;

/** The map covers a square window around the person; its values repeat every WINDOW metres. */
export const TILE = 32;
export const WINDOW = 256;
/** The map keeps metres as whole numbers, this many per metre: distances of up to 4 m, a tenth of a millimetre apart. */
export const UNITS = 8191;

/** Noise tile: 256 x 256 points, one every quarter metre, repeating every 64 m. */
export const NOISE = 256;
export const NOISE_CELL = 0.25;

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

/** Line pieces sorted into tiles, so only close ones are looked at. */
class Pieces {
  private readonly cells = new Map<number, number[]>();

  /** `extra` is one number per piece: how much curb stands there. */
  add(ax: number, az: number, bx: number, bz: number, fromExtra = 0, toExtra = 0): void {
    const reach = 4.5;
    for (let r = Math.floor((Math.min(az, bz) - reach) / TILE); r <= Math.floor((Math.max(az, bz) + reach) / TILE); r++) {
      for (let c = Math.floor((Math.min(ax, bx) - reach) / TILE); c <= Math.floor((Math.max(ax, bx) + reach) / TILE); c++) {
        const key = tileKey(c, r);
        let cell = this.cells.get(key);
        if (!cell) this.cells.set(key, (cell = []));
        cell.push(ax, az, bx, bz, fromExtra, toExtra);
      }
    }
  }

  addRing(ring: number[]): void {
    for (let i = 0; i < ring.length; i += 2) {
      const j = (i + 2) % ring.length;
      this.add(ring[i]!, ring[i + 1]!, ring[j]!, ring[j + 1]!);
    }
  }

  near(key: number): number[] {
    return this.cells.get(key) ?? [];
  }
}

const tileKey = (c: number, r: number) => (r + 512) * 1024 + c + 512;

/** An area as closed outlines, able to say which cells of a tile are inside. */
class Area {
  readonly edges = new Pieces();
  private readonly rows = new Map<number, number[]>();

  constructor(shapes: number[][][]) {
    this.add(shapes);
  }

  add(shapes: number[][][]): void {
    for (const rings of shapes) for (const ring of rings) this.ring(ring);
  }

  private ring(ring: number[]): void {
    this.edges.addRing(ring);
    for (let i = 0; i < ring.length; i += 2) {
      const j = (i + 2) % ring.length;
      const az = ring[i + 1]!;
      const bz = ring[j + 1]!;
      for (let r = Math.floor(Math.min(az, bz) / TILE); r <= Math.floor(Math.max(az, bz) / TILE); r++) {
        let row = this.rows.get(r);
        if (!row) this.rows.set(r, (row = []));
        row.push(ring[i]!, az, ring[j]!, bz);
      }
    }
  }

  /** Sorted x positions where the outline crosses a horizontal line. */
  crossings(z: number): number[] {
    const row = this.rows.get(Math.floor(z / TILE)) ?? [];
    const out: number[] = [];
    for (let i = 0; i < row.length; i += 4) {
      const az = row[i + 1]!;
      const bz = row[i + 3]!;
      if (az > z !== bz > z) out.push(row[i]! + ((z - az) / (bz - az)) * (row[i + 2]! - row[i]!));
    }
    return out.sort((a, b) => a - b);
  }
}

export class Heights {
  /** Map points per metre: 4 on laptops, 2 on phones. */
  readonly size: number;
  readonly noise = noiseTile();
  readonly cols: number;
  readonly rows: number;
  /** City heights at every grid point, metres. */
  readonly grid: Float32Array<ArrayBuffer>;
  private readonly low: Area;
  private readonly clear: Area;
  private readonly built: Area;
  private readonly inside: Area;
  private readonly curbs = new Pieces();
  private readonly sunk: Area;
  private readonly rails = new Pieces();
  private readonly holes = new Map<number, number[]>();
  private readonly tiles = new Map<number, Int16Array>();
  private lastKey = NaN;
  private lastTile!: Int16Array;
  private over: ((x: number, z: number) => number | null) | null = null;

  constructor(
    terrain: Terrain,
    private readonly frame: { cols: number; rows: number; cell: number; x: number; z: number },
    city: CityStreets,
    mapped: MappedStreets,
    tracks: Tracks | null,
    perMetre = 4,
  ) {
    this.size = TILE * perMetre;
    this.cols = frame.cols;
    this.rows = frame.rows;
    this.grid = new Float32Array(this.cols * this.rows);
    for (let r = 0, i = 0; r < this.rows; r++) {
      for (let c = 0; c < this.cols; c++) this.grid[i++] = terrain.heightAt(frame.x + c * frame.cell, frame.z + r * frame.cell);
    }
    this.low = new Area(city.low);
    this.clear = new Area(city.clear);
    this.built = new Area(city.built);
    this.inside = new Area(city.inside);
    this.sunk = new Area((tracks?.platforms ?? []).map((p) => [p.ring.flat()]));
    for (const curb of mapped.curbs) {
      for (let i = 0; i + 5 < curb.length; i += 3) {
        this.curbs.add(curb[i]!, curb[i + 1]!, curb[i + 3]!, curb[i + 4]!, curb[i + 2]!, curb[i + 5]!);
      }
    }
    for (const { points } of tracks?.tracks ?? []) {
      points.slice(1).forEach((b, i) => this.rails.add(points[i]![0], points[i]![1], b[0], b[1]));
    }
    for (const [x, z, radius] of city.potholes) {
      const key = tileKey(Math.floor(x / TILE), Math.floor(z / TILE));
      this.holes.set(key, [...(this.holes.get(key) ?? []), x, z, radius]);
    }
  }

  /** Puts steps on the ground: their own height wins, and the ground below `holes` is pressed down. */
  cover(holes: number[][][], over: (x: number, z: number) => number | null): void {
    this.sunk.add(holes);
    this.over = over;
    this.tiles.clear();
    this.lastKey = NaN;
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

  /** Map values around a point: distances in metres (positive inside), hole depth and curb. */
  sample(x: number, z: number): { low: number; clear: number; wall: number; sink: number; curb: number } {
    const [r, g, b, a] = this.read(x, z);
    return { low: r / UNITS, clear: g / UNITS, wall: Math.max(-b, 0) / UNITS, sink: Math.max(b, 0) / UNITS, curb: a / UNITS };
  }

  private readonly out: [number, number, number, number] = [0, 0, 0, 0];

  private read(x: number, z: number): [number, number, number, number] {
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
      const i = ((rr - tr * n) * n + (cc - tc * n)) * 4;
      const t = this.lastTile;
      out[0] += t[i]! * w;
      out[1] += t[i + 1]! * w;
      if (t[i + 2]! < HIDE * UNITS) out[2] += t[i + 2]! * w;
      out[3] += t[i + 3]! * w;
    }
    return out;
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

  /** Height of the ground, curbs and steps included, snow not included. */
  heightAt = (x: number, z: number): number => {
    const steps = this.over?.(x, z);
    if (steps != null) return steps;
    return this.ground(x, z, true);
  };

  /** Ground without steps. */
  ground(x: number, z: number, holes: boolean): number {
    const s = this.sample(x, z);
    return this.base(x, z) + kerb(s.low, s.curb) + this.uneven(x, z, s.low, s.clear, s.wall) - (holes ? s.sink : 0);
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
    return Math.max(lying(s, snow, this.noiseAt(x, z, 3), this.noiseAt(x, z, 1), this.noiseAt(x * 3.1, z * 3.1, 3)), 0);
  }

  /** One 32 m square of the map, made when first needed. */
  tile(col: number, row: number): Int16Array {
    const key = tileKey(col, row);
    const known = this.tiles.get(key);
    if (known) return known;
    if (this.tiles.size > 300) this.tiles.delete(this.tiles.keys().next().value!);
    const made = this.paint(col, row, key);
    this.tiles.set(key, made);
    return made;
  }

  private paint(col: number, row: number, key: number): Int16Array {
    const n = this.size;
    const cell = TILE / n;
    const x0 = col * TILE + cell / 2;
    const z0 = row * TILE + cell / 2;
    const low = this.distances(this.low, key, x0, z0, 4);
    const clear = this.distances(this.clear, key, x0, z0, 1.6);
    const built = this.distances(this.built, key, x0, z0, 1.6);
    const sunk = this.distances(this.sunk, key, x0, z0, 0.5);
    const inside = this.distances(this.inside, key, x0, z0, 0.5);
    const share = new Float32Array(n * n);
    const curbAway = nearest(this.curbs.near(key), n, cell, x0, z0, 4, share);
    const rail = nearest(this.rails.near(key), n, cell, x0, z0, 3.2);
    const data = new Int16Array(n * n * 4);
    for (let i = 0; i < n * n; i++) {
      data[i * 4] = low[i]! * UNITS;
      data[i * 4 + 1] = clear[i]! * UNITS;
      // Holes under steps, platforms and tracks share a channel with the distance to walls.
      const hole = Math.max(clamp01(sunk[i]! / 0.4) * SINK, clamp01((3 - rail[i]!) / 0.4) * 0.3);
      data[i * 4 + 2] = (inside[i]! > 0 ? GONE : hole > 0.004 ? hole : Math.min(built[i]!, 0)) * UNITS;
      // Past the end of a curb line its effect fades out along the road edge.
      const there = clamp01(1 - (curbAway[i]! - Math.abs(low[i]!) - 0.25) / 1.5) * (curbAway[i]! < 4 ? 1 : 0);
      data[i * 4 + 3] = UNITS * there * (0.5 + 0.5 * share[i]!);
    }
    const holes = this.holes.get(key) ?? [];
    for (let k = 0; k < holes.length; k += 3) {
      const [x, z, radius] = [holes[k]!, holes[k + 1]!, holes[k + 2]!];
      for (let r = Math.floor((z - radius - z0) / cell); r <= Math.ceil((z + radius - z0) / cell); r++) {
        for (let c = Math.floor((x - radius - x0) / cell); c <= Math.ceil((x + radius - x0) / cell); c++) {
          if (r < 0 || c < 0 || r >= n || c >= n) continue;
          const i = r * n + c;
          const d = Math.hypot(x0 + c * cell - x, z0 + r * cell - z) / radius;
          if (d < 1 && data[i * 4 + 2]! < -1.4 * UNITS && low[i]! > 0.6) data[i * 4 + 2] = 0.055 * Math.min((1 - d) * 2.5, 1) * UNITS;
        }
      }
    }
    return data;
  }

  /** Signed distances (positive inside) at every map point of a tile, up to `reach` metres. */
  private distances(area: Area, key: number, x0: number, z0: number, reach: number): Float32Array {
    const n = this.size;
    const cell = TILE / n;
    const out = nearest(area.edges.near(key), n, cell, x0, z0, reach);
    for (let r = 0; r < n; r++) {
      const cuts = area.crossings(z0 + r * cell);
      let next = 0;
      let inside = false;
      for (let c = 0; c < n; c++) {
        const x = x0 + c * cell;
        while (next < cuts.length && cuts[next]! <= x) {
          inside = !inside;
          next++;
        }
        if (!inside) out[r * n + c]! *= -1;
      }
    }
    return out;
  }
}

/** Distance from every map point of a tile to the nearest line piece, at most `reach`; `extra` takes the piece's own value. */
function nearest(pieces: number[], n: number, cell: number, x0: number, z0: number, reach: number, extra?: Float32Array): Float32Array {
  const best = new Float32Array(n * n).fill(reach * reach);
  for (let k = 0; k < pieces.length; k += 6) {
    const ax = pieces[k]!, az = pieces[k + 1]!, dx = pieces[k + 2]! - ax, dz = pieces[k + 3]! - az;
    const e0 = pieces[k + 4]!, e1 = pieces[k + 5]!;
    const c0 = Math.max(Math.ceil((ax + Math.min(dx, 0) - reach - x0) / cell), 0);
    const c1 = Math.min(Math.floor((ax + Math.max(dx, 0) + reach - x0) / cell), n - 1);
    const r0 = Math.max(Math.ceil((az + Math.min(dz, 0) - reach - z0) / cell), 0);
    const r1 = Math.min(Math.floor((az + Math.max(dz, 0) + reach - z0) / cell), n - 1);
    if (c1 < c0 || r1 < r0) continue;
    const inverse = 1 / (dx * dx + dz * dz || 1);
    for (let r = r0; r <= r1; r++) {
      const pz = z0 + r * cell - az;
      let i = r * n + c0;
      for (let c = c0; c <= c1; c++, i++) {
        const px = x0 + c * cell - ax;
        let t = (px * dx + pz * dz) * inverse;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const ex = px - dx * t;
        const ez = pz - dz * t;
        const square = ex * ex + ez * ez;
        if (square < best[i]!) {
          best[i] = square;
          if (extra) extra[i] = e0 + (e1 - e0) * t;
        }
      }
    }
  }
  for (let i = 0; i < best.length; i++) best[i] = Math.sqrt(best[i]!);
  return best;
}

function weights(t: number): [number, number, number, number] {
  const s = 1 - t;
  return [(s * s * s) / 6, (3 * t * t * t - 6 * t * t + 4) / 6, (3 * s * s * s - 6 * s * s + 4) / 6, (t * t * t) / 6];
}

/** Height added near a curb. `low` is metres into road level, `curb` the packed curb share. */
export function kerb(low: number, curb: number): number {
  const there = Math.min(curb * 2, 1);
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
export function lying(s: { low: number; clear: number; wall: number; curb: number }, snow: number, lumps: number, slow: number, clods: number): number {
  const edge = s.clear + lumps * 0.16 + slow * 0.12;
  const lawn = snow * (0.95 + 0.22 * slow) * smooth(-edge / 0.4) * (0.45 + 0.55 * smooth(s.wall / 1.4));
  const pushed = Math.min(1.15 * Math.sqrt(snow), 0.75) * (1 + 0.32 * clods);
  // Shovelled edge beside walks.
  const walk = pushed * 0.42 * (0.7 + 0.5 * lumps) * hump((-edge - 0.5) / 0.55) * smooth((-s.low - 0.4) / 0.8);
  // Plough bank along the gutter, open at ramps and driveways.
  const full = Math.max(s.curb * 2 - 1, 0);
  const road = pushed * (0.75 + 0.55 * lumps) * hump((s.low - 0.25 - 0.25 * slow) / 0.95) * smooth(full * 1.6 - 0.5);
  return Math.max(lawn + walk, road) - 0.03;
}

const smooth = (t: number) => {
  const v = clamp01(t);
  return v * v * (3 - 2 * v);
};
/** 1 at 0, falling to 0 at -1 and 1. */
const hump = (t: number) => (Math.abs(t) >= 1 ? 0 : (1 - t * t) ** 2);
