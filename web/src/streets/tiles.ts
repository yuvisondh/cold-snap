import { CORNER, DEEP, GONE, HIDE, kerb, SHOULDER, SINK, TILE, tileKey, TRENCH, UNITS, WALL, type CityStreets, type MappedStreets, type Tracks } from "./heights";
import type { Ramps } from "./ramps";
import type { Steps } from "./steps";

/*
 * Turns the outlines of roads, walks, walls and curbs into the map of distances that `Heights` and
 * the ground mesh read. This is the slow part, so it runs in the worker (worker.ts), never on the page.
 */

/** Line pieces sorted into tiles, so only close ones are looked at. */
class Pieces {
  private readonly cells = new Map<number, number[]>();

  /** The last two are one number for each end: how much curb stands there. */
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

  near(key: number): number[] {
    return this.cells.get(key) ?? [];
  }
}

/** An area as closed outlines, able to say which cells of a tile are inside. */
class Area {
  readonly edges = new Pieces();
  /** Outline pieces by row of tiles. */
  private readonly rows = new Map<number, number[]>();
  private readonly bands = new Map<string, number[][]>();

  constructor(shapes: number[][][]) {
    this.add(shapes);
  }

  add(shapes: number[][][]): void {
    this.bands.clear();
    for (const rings of shapes) for (const ring of rings) this.ring(ring);
  }

  private ring(ring: number[]): void {
    for (let i = 0; i < ring.length; i += 2) {
      const j = (i + 2) % ring.length;
      const [ax, az, bx, bz] = [ring[i]!, ring[i + 1]!, ring[j]!, ring[j + 1]!];
      this.edges.add(ax, az, bx, bz);
      for (let r = Math.floor(Math.min(az, bz) / TILE); r <= Math.floor(Math.max(az, bz) / TILE); r++) {
        let row = this.rows.get(r);
        if (!row) this.rows.set(r, (row = []));
        row.push(ax, az, bx, bz);
      }
    }
  }

  /** For each of the `n` point rows in a row of tiles: sorted x positions where the outline crosses it. */
  band(row: number, n: number): number[][] {
    const name = `${row},${n}`;
    const known = this.bands.get(name);
    if (known) return known;
    if (this.bands.size > 60) this.bands.delete(this.bands.keys().next().value!);
    const lists: number[][] = Array.from({ length: n }, () => []);
    const cell = TILE / n;
    const z0 = row * TILE + cell / 2;
    const edges = this.rows.get(row) ?? [];
    for (let i = 0; i < edges.length; i += 4) {
      const [ax, az, bx, bz] = [edges[i]!, edges[i + 1]!, edges[i + 2]!, edges[i + 3]!];
      if (az === bz) continue;
      const from = Math.max(Math.ceil((Math.min(az, bz) - z0) / cell), 0);
      const to = Math.min(Math.ceil((Math.max(az, bz) - z0) / cell) - 1, n - 1);
      for (let r = from; r <= to; r++) lists[r]!.push(ax + ((z0 + r * cell - az) / (bz - az)) * (bx - ax));
    }
    for (const list of lists) list.sort((a, b) => a - b);
    this.bands.set(name, lists);
    return lists;
  }
}

/** Where the points of a tile lie: `n` a side, the first at x0, z0. */
interface Points {
  key: number;
  row: number;
  n: number;
  cell: number;
  x0: number;
  z0: number;
}

const pointsOf = (col: number, row: number, n: number): Points => {
  const cell = TILE / n;
  return { key: tileKey(col, row), row, n, cell, x0: col * TILE + cell / 2, z0: row * TILE + cell / 2 };
};

const clamp01 = (t: number) => Math.min(Math.max(t, 0), 1);

/** A door as in data/osm/openings.json: its middle, the way out and the width of its frame. */
export interface Door {
  x: number;
  z: number;
  ax: number;
  az: number;
  width: number;
}
/** Metres from a road beyond which its curbs change less than a centimetre. */
const CURBS = 3;
/** Metres shovelled in front of a door and beside its frame, where the slab before it ends (`door_paving` in data/lay_ground.py). The bank round that place rises behind the first 2 m. */
const SWEPT = 2.2;
const BESIDE = 0.625;

/** Files a thing under every tile it reaches. */
function spread<T>(files: Map<number, T[]>, thing: T, x: number, z: number, reach: number): void {
  for (let r = Math.floor((z - reach) / TILE); r <= Math.floor((z + reach) / TILE); r++) {
    for (let c = Math.floor((x - reach) / TILE); c <= Math.floor((x + reach) / TILE); c++) {
      const list = files.get(tileKey(c, r));
      if (list) list.push(thing);
      else files.set(tileKey(c, r), [thing]);
    }
  }
}

/** Metres that gravel lies lower beside the rails, so that the stones under them run out on it. */
const DISH = 0.17;

export class Tiles {
  private readonly low: Area;
  private readonly clear: Area;
  private readonly built: Area;
  private readonly inside: Area;
  private readonly sunk: Area;
  private readonly gravel: Area;
  private readonly curbs = new Pieces();
  private readonly rails = new Pieces();
  private readonly feet = new Pieces();
  private readonly holes = new Map<number, number[]>();
  private readonly stems = new Map<number, [x: number, z: number, reach: number][]>();
  private readonly doors = new Map<number, Door[]>();
  /** Metres from the terrain down to the floor of a ramp. */
  ramps: Pick<Ramps, "depth" | "boxes"> | null = null;
  steps: Pick<Steps, "depth" | "boxes"> | null = null;
  /** Pieces of the main tracks: x and z of both ends. */
  readonly tracks: [number, number, number, number][];

  /** `stems` are trunks and posts: x, z and how far the snow around them sinks. No snow is blown against `doors`. */
  constructor(city: CityStreets, mapped: MappedStreets, tracks: Tracks, stems: [x: number, z: number, reach: number][] = [], doors: Door[] = []) {
    this.low = new Area(mapped.low);
    this.clear = new Area(mapped.clear);
    this.built = new Area(city.built);
    this.inside = new Area([...city.inside, ...mapped.pools.map((pool) => [pool.p])]);
    this.sunk = new Area(tracks.platforms.map((p) => [p.ring.flat()]));
    this.gravel = new Area(mapped.gravel);
    for (const curb of mapped.curbs) {
      for (let i = 0; i + 5 < curb.length; i += 3) {
        this.curbs.add(curb[i]!, curb[i + 1]!, curb[i + 3]!, curb[i + 4]!, curb[i + 2]!, curb[i + 5]!);
      }
    }
    for (const { points } of tracks.tracks) {
      points.slice(1).forEach((b, i) => this.rails.add(points[i]![0], points[i]![1], b[0], b[1]));
    }
    for (const [half, ...p] of mapped.trodden) for (let i = 0; i + 3 < p.length; i += 2) this.feet.add(p[i]!, p[i + 1]!, p[i + 2]!, p[i + 3]!, half, half);
    this.tracks = tracks.tracks.filter((t) => !t.service).flatMap(({ points }) => points.slice(1).map((b, i): [number, number, number, number] => [...points[i]!, ...b]));
    for (const [x, z, radius] of city.potholes) {
      const key = tileKey(Math.floor(x / TILE), Math.floor(z / TILE));
      this.holes.set(key, [...(this.holes.get(key) ?? []), x, z, radius]);
    }
    for (const stem of stems) spread(this.stems, stem, ...stem);
    for (const door of doors) spread(this.doors, door, door.x, door.z, door.width / 2 + SWEPT);
  }

  /** Presses the ground down inside more outlines. */
  sink(outlines: number[][][]): void {
    this.sunk.add(outlines);
  }

  /** One square of the map with `n` points a side: road level, cleared area, wall or hole, curb. */
  make(col: number, row: number, n: number): Int16Array<ArrayBuffer> {
    const p = pointsOf(col, row, n);
    const low = distances(this.low, p, 4);
    const clear = distances(this.clear, p, 1.6);
    const built = distances(this.built, p, 1.6);
    const inside = distances(this.inside, p, 0.5);
    const curb = this.curb(p, low);
    const pit = this.pit(p);
    const trodden = this.trodden(p, low, clear);
    const data = new Int16Array(n * n * 4);
    // Rising through HIDE exactly on the outline: a jump from point to point would leave teeth along slanted walls.
    const near = Math.min(p.cell, 0.5);
    for (let i = 0; i < n * n; i++) {
      data[i * 4] = low[i]! * UNITS;
      data[i * 4 + 1] = (inside[i]! > -near ? Math.min(HIDE + (inside[i]! / near) * (GONE - HIDE), GONE) : clear[i]!) * UNITS;
      // Holes under steps, platforms and tracks share a channel with the distance to walls, and lie beyond the farthest of these.
      data[i * 4 + 2] = -(pit[i]! > 0.004 ? DEEP + pit[i]! : Math.min(Math.max(-built[i]!, 0), WALL)) * UNITS;
      data[i * 4 + 3] = (curb[i]! || -trodden[i]!) * UNITS; // Curbs stand along roads, tracks cross lawns.
    }
    const { cell, x0, z0 } = p;
    // Snow lies as thin around trunks and posts as it does along walls.
    for (const [x, z, reach] of this.stems.get(p.key) ?? []) {
      for (let r = Math.max(Math.ceil((z - reach - z0) / cell), 0); r <= Math.min((z + reach - z0) / cell, n - 1); r++) {
        for (let c = Math.max(Math.ceil((x - reach - x0) / cell), 0); c <= Math.min((x + reach - x0) / cell, n - 1); c++) {
          const i = (r * n + c) * 4 + 2;
          const wall = -WALL * Math.hypot(x0 + c * cell - x, z0 + r * cell - z) / reach * UNITS;
          if (data[i]! >= -WALL * UNITS) data[i] = Math.max(data[i]!, wall);
        }
      }
    }
    for (const door of this.doors.get(p.key) ?? []) sweep(data, p, door);
    const holes = this.holes.get(p.key) ?? [];
    for (let k = 0; k < holes.length; k += 3) {
      const [x, z, radius] = [holes[k]!, holes[k + 1]!, holes[k + 2]!];
      for (let r = Math.floor((z - radius - z0) / cell); r <= Math.ceil((z + radius - z0) / cell); r++) {
        for (let c = Math.floor((x - radius - x0) / cell); c <= Math.ceil((x + radius - x0) / cell); c++) {
          if (r < 0 || c < 0 || r >= n || c >= n) continue;
          const i = r * n + c;
          const d = Math.hypot(x0 + c * cell - x, z0 + r * cell - z) / radius;
          if (d < 1 && data[i * 4 + 2]! < -1.4 * UNITS && data[i * 4 + 2]! >= -WALL * UNITS && low[i]! > 0.6) data[i * 4 + 2] = -(DEEP + 0.055 * Math.min((1 - d) * 2.5, 1)) * UNITS;
        }
      }
    }
    return data;
  }

  /**
   * Level changes of the whole campus, one value a metre in `CORNER.step`s: road dips, ramps, track
   * beds. For questions about places the detailed map does not cover at the moment.
   */
  rough(): Int8Array<ArrayBuffer> {
    const { col, row, cols, rows, step } = CORNER;
    const out = new Int8Array(cols * rows * TILE * TILE);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const p = pointsOf(col + c, row + r, TILE);
        if (![this.curbs, this.rails, this.sunk.edges].some((pieces) => pieces.near(p.key).length)) continue;
        const low = distances(this.low, p, 4);
        const curb = this.curb(p, low);
        const pit = this.pit(p);
        for (let j = 0, i = 0; j < TILE; j++) {
          let o = (r * TILE + j) * cols * TILE + c * TILE;
          for (let k = 0; k < TILE; k++, i++) out[o++] = Math.round(Math.max(kerb(low[i]!, curb[i]!) - pit[i]!, -127 * step) / step);
        }
      }
    }
    return out;
  }

  /** Curb share at every point: 0 none, 0.5 ramp, 1 full. Past the end of a curb line it fades out along the road edge. */
  private curb(p: Points, low: Float32Array): Float32Array {
    const share = new Float32Array(p.n * p.n);
    const away = nearest(this.curbs.near(p.key), p, 4, share);
    for (let i = 0; i < share.length; i++) {
      share[i] = away[i]! < 4 ? clamp01(1 - (away[i]! - Math.abs(low[i]!) - 0.25) / 1.5) * (0.5 + 0.5 * share[i]!) : 0;
    }
    return share;
  }

  /** How much of the grass or snow feet have worn away, 0 to 1. */
  private trodden(p: Points, low: Float32Array, clear: Float32Array): Float32Array {
    const half = new Float32Array(p.n * p.n);
    const away = nearest(this.feet.near(p.key), p, 5, half);
    return away.map((d, i) => (low[i]! < -0.5 && clear[i]! < 0.3 && half[i]! ? clamp01((half[i]! + 0.4 - d) / 0.6) : 0));
  }

  /** Depth of the ground under steps, platforms and tracks. */
  private pit(p: Points): Float32Array {
    const sunk = distances(this.sunk, p, 0.5);
    const rail = nearest(this.rails.near(p.key), p, 4.5);
    const gravel = distances(this.gravel, p, 0.5);
    const { ramps } = this;
    const [x1, z1] = [p.x0 + TILE, p.z0 + TILE];
    const flights = this.steps?.boxes.some(([l, t, r, b]) => l < x1 && r > p.x0 && t < z1 && b > p.z0) ? this.steps : null;
    const cut = ramps?.boxes.some(([l, t, r, b]) => l < x1 && r > p.x0 && t < z1 && b > p.z0) ? ramps : null;
    return sunk.map((d, i) => Math.max(clamp01(d / 0.4) * SINK, Math.max(clamp01((3 - rail[i]!) / 0.4) * TRENCH, clamp01((4.4 - rail[i]!) / 1.2) * SHOULDER) * clamp01(-gravel[i]! / 0.4), gravel[i]! > 0 ? clamp01((2.9 - rail[i]!) / 0.9) * DISH : 0, ...[cut, flights].map((g) => g?.depth(p.x0 + (i % p.n) * p.cell, p.z0 + Math.floor(i / p.n) * p.cell) ?? 0)));
  }
}

/** Somebody shovels a place before a door, also where the paving ends beside it, and feet keep blown snow off it. */
function sweep(data: Int16Array, { n, cell, x0, z0 }: Points, { x, z, ax, az, width }: Door): void {
  for (let i = 0; i < n * n; i++) {
    const [dx, dz] = [x0 + (i % n) * cell - x, z0 + Math.floor(i / n) * cell - z];
    const out = dx * ax + dz * az;
    // Metres to the edge of that place, true for the points next to it on both sides: a jump from point to point would leave teeth along the paving.
    const inside = Math.min(SWEPT - out, width / 2 + BESIDE - Math.abs(dz * ax - dx * az));
    if (out < -0.5 || inside < -1.5 * cell) continue;
    data[i * 4 + 1] = Math.max(data[i * 4 + 1]!, Math.min(inside, 0.4) * UNITS);
    // Feet count as far as the wind piles snow along a wall. Grass so near a wall does not show them (`path` in ground.ts).
    if (inside < 0 || data[i * 4 + 2]! <= -WALL * UNITS) continue;
    // Feet share a number with the curbs, which need it near a road. There the wall counts as far away instead.
    if (data[i * 4 + 3]! <= 0 || data[i * 4]! < -CURBS * UNITS) data[i * 4 + 3] = -UNITS;
    else if (data[i * 4 + 2]! >= -WALL * UNITS) data[i * 4 + 2] = -WALL * UNITS;
  }
}

/** Signed distances (positive inside) at every point of a tile, up to `reach` metres. */
function distances(area: Area, p: Points, reach: number): Float32Array {
  const { n, cell, x0 } = p;
  const out = nearest(area.edges.near(p.key), p, reach);
  const band = area.band(p.row, n);
  for (let r = 0; r < n; r++) {
    const cuts = band[r]!;
    // Everything left of the tile only decides whether its first point is inside.
    let [next, end] = [0, cuts.length];
    while (next < end) {
      const mid = (next + end) >> 1;
      if (cuts[mid]! <= x0) next = mid + 1;
      else end = mid;
    }
    let inside = (next & 1) === 1;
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

/** Distance from every point of a tile to the nearest line piece, at most `reach`; `extra` takes the piece's own value. */
function nearest(pieces: number[], { n, cell, x0, z0 }: Points, reach: number, extra?: Float32Array): Float32Array {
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
