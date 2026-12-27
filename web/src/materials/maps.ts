import grid from "../../../data/city/terrain.json";
import type { Building } from "../world/buildings";
import type { Surface as CitySurface } from "../world/ground";
import type { Rect } from "../world/terrain";

// No three.js in here: this runs in a worker (see worker.ts).

/** What streets adds to the City's list: mapped courts with pavers, and lawns cut out of old paving. */
type Surface = Omit<CitySurface, "kind"> & { kind: CitySurface["kind"] | "grass"; pavers?: true };

const WIDTH = 2048;
/** The same height as `Terrain.heightAt`, which would bring all of three.js into the worker. */
export function heightReader(samples: Uint16Array): (x: number, z: number) => number {
  const cell = (col: number, row: number) =>
    samples[Math.min(Math.max(row, 0), grid.rows - 1) * grid.cols + Math.min(Math.max(col, 0), grid.cols - 1)]! * grid.scale + grid.base;
  return (x, z) => {
    const [col, row] = [(x - grid.x) / grid.cell, (z - grid.z) / grid.cell];
    const [c, r] = [Math.floor(col), Math.floor(row)];
    const [u, v] = [col - c, row - r];
    return (cell(c, r) * (1 - u) + cell(c + 1, r) * u) * (1 - v) + (cell(c, r + 1) * (1 - u) + cell(c + 1, r + 1) * u) * v;
  };
}

/** One picture, or one size of it. */
export interface Picture {
  data: Uint8Array;
  width: number;
  height: number;
}

export interface Maps {
  /** Asphalt, concrete, pavers, gravel. */
  cover: Picture;
  /** Low spots, closeness to paths, closeness to buildings, and planting: 128 lawn, up to prairie, down to beds. */
  around: Picture;
  /** Direction across the nearest path, in 16 steps of a half turn, so slabs lie square to their edges; one direction for a whole court. One channel, 256 for a half turn. */
  across: Picture;
  /** See `laneMap`. */
  lanes: Picture;
}

/** Outlines from data/osm/ground.json with their holes, every ring closed, as [x, z]; and bark under single trees from planting.json. */
export interface Planting {
  prairie: [number, number][][][];
  beds: [number, number][][][];
  /** x, z and radius in metres. */
  rounds: [number, number, number][];
  /** Grates in the road from data/city/streets.json: x, z, direction. */
  drains: [number, number, number][];
}

/** Paints the maps of the whole campus from City data. Phones get a cover map of half the size. */
export function paintMaps(
  surfaces: Surface[], planting: Planting, buildings: Building[], heightAt: (x: number, z: number) => number, roads: RoadLine[], rect: Rect, phone: boolean,
): Maps {
  const scale = WIDTH / (rect.maxX - rect.minX);
  const height = Math.round((rect.maxZ - rect.minZ) * scale);
  const paint = (draw: (fill: (colour: string, rings: (readonly number[])[][], z: number) => void) => void) => {
    const context = new OffscreenCanvas(WIDTH, height).getContext("2d", { willReadFrequently: true })!;
    draw((colour, rings, z) => {
      context.fillStyle = colour;
      context.beginPath();
      for (const ring of rings) {
        ring.forEach((p, i) => context[i ? "lineTo" : "moveTo"]((p[0]! - rect.minX) * scale, (p[z]! - rect.minZ) * scale));
        context.closePath();
      }
      context.fill("evenodd");
    });
    return context.getImageData(0, 0, WIDTH, height).data;
  };
  const hard = paint((fill) => surfaces.forEach((s) => {
    if (s.kind === "water") return;
    fill(s.kind === "gravel" || s.kind === "grass" ? "#000" : s.kind === "road" || s.kind === "paved" ? "#f00" : s.pavers ? "#00f" : "#0f0", s.rings, 1);
  }));
  const loose = paint((fill) => {
    for (const s of surfaces) fill(s.kind === "gravel" ? "#f00" : s.kind === "path" || s.kind === "sidewalk" ? "#0f0" : "#000", s.rings, 1);
    for (const b of buildings) for (const face of b.faces) fill("#00f", [face], 2);
  });

  const planted = paint((fill) => {
    for (const rings of planting.prairie) fill("#f00", rings, 1);
    for (const rings of planting.beds) fill("#0f0", rings, 1);
    // One cell of the map is 1.8 m wide, so rounds of less than a metre would come out as crooked specks.
    for (const [x, z, r] of planting.rounds) if (r >= 1) fill("#0f0", [Array.from({ length: 16 }, (_, i) => [x + r * Math.cos((i * Math.PI) / 8), z + r * Math.sin((i * Math.PI) / 8)])], 1);
  });

  const count = WIDTH * height;
  const cover = new Uint8Array(count * 4);
  for (let channel = 0; channel < 4; channel++) {
    const plane = new Float32Array(count);
    const from = channel === 3 ? loose : hard;
    const at = channel === 3 ? 0 : channel;
    for (let i = 0; i < count; i++) plane[i] = from[i * 4 + at]!;
    // Two small blurs turn the edge into a slope about two metres wide; the shader cuts it sharp again.
    box(plane, WIDTH, height, 1);
    box(plane, WIDTH, height, 1);
    for (let i = 0; i < count; i++) cover[i * 4 + channel] = plane[i]!;
  }

  const [w, h] = [WIDTH / 2, height >> 1];
  const cell = 2 / scale;
  const planes = [new Float32Array(w * h), new Float32Array(w * h), new Float32Array(w * h), new Float32Array(w * h)] as const;
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i++) {
      const j = (y * 2 * WIDTH + x * 2) * 4;
      planes[0][i] = heightAt(rect.minX + (x + 0.5) * cell, rect.minZ + (y + 0.5) * cell);
      planes[1][i] = loose[j + 1]! * 1.6;
      planes[2][i] = loose[j + 2]!;
      for (const k of [j, j + 4, j + WIDTH * 4, j + WIDTH * 4 + 4]) planes[3][i]! += (planted[k]! - planted[k + 1]!) / 8;
      planes[3][i]! += 128;
    }
  }
  // Low spots: how far the ground lies below its surroundings, 128 is level. Wide dips count little, or half a square would fill up; drains count most.
  const level = planes[0].slice();
  box(level, w, h, 4);
  box(level, w, h, 4);
  for (let i = 0; i < level.length; i++) planes[0][i] = 128 + Math.max(-77, Math.min(26, (level[i]! - planes[0][i]!) * 510));
  sink(planes[0], w, h, planting.drains.map(([x, z]) => [(x - rect.minX) / cell - 0.5, (z - rect.minZ) / cell - 0.5]));
  for (const plane of [planes[1], planes[1], planes[2], planes[2]]) box(plane, w, h, 1);
  const around = new Uint8Array(w * h * 4);
  planes.forEach((plane, c) => { for (let i = 0; i < w * h; i++) around[i * 4 + c] = Math.min(255, Math.max(0, plane[i]!)); });
  return {
    cover: phone ? half(cover, WIDTH, height) : { data: cover, width: WIDTH, height },
    around: { data: around, width: w, height: h },
    across: { data: courts(directions(cover, w, h), paving(cover, loose, w, h), w, h), width: w, height: h },
    lanes: { data: laneMap(roads, heightAt, rect, w, h), width: w, height: h },
  };
}

/** Lowers the ground around each point, given in cells. */
export function sink(plane: Float32Array, w: number, h: number, points: [number, number][]): void {
  for (const [x, y] of points) {
    for (let j = Math.max(0, Math.ceil(y - 1)); j <= Math.min(h - 1, y + 1); j++) {
      for (let i = Math.max(0, Math.ceil(x - 1)); i <= Math.min(w - 1, x + 1); i++) plane[j * w + i]! += 60 * (1 - Math.abs(i - x)) * (1 - Math.abs(j - y));
    }
  }
}

/** Finds which way path edges run around each cell, from the slopes of the concrete and paver cover. */
export function directions(cover: Uint8Array, w: number, h: number): Uint8Array {
  const [even, odd] = [new Float32Array(w * h), new Float32Array(w * h)];
  const at = (x: number, y: number) => { const j = (y * 2 * w * 2 + x * 2) * 4; return cover[j + 1]! + cover[j + 2]!; };
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const [gx, gy] = [at(x + 1, y) - at(x - 1, y), at(x, y + 1) - at(x, y - 1)];
      even[y * w + x] = gx * gx - gy * gy;
      odd[y * w + x] = 2 * gx * gy;
    }
  }
  const angle = new Uint8Array(w * h);
  for (const plane of [even, odd]) for (let i = 0; i < 2; i++) box(plane, w, h, 2);
  for (let i = 0; i < w * h; i++) angle[i] = ((Math.round((Math.atan2(odd[i]!, even[i]!) / 2 / Math.PI) * 16) + 16) % 16) * 16;
  return angle;
}

/** A row of data/osm/roads.json. */
export interface RoadLine {
  kind: string;
  service?: string;
  oneway?: boolean;
  lanes?: number;
  points: [x: number, z: number][];
}

export const LANE = 3.5;
const REACH = 8;

/** Concrete and pavers outside buildings, 0 to 255, at half the size of the cover map. */
function paving(cover: Uint8Array, loose: Uint8ClampedArray, w: number, h: number): Uint8Array {
  const paved = new Uint8Array(w * h);
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i++) {
      const j = (y * 2 * w * 2 + x * 2) * 4;
      paved[i] = Math.min(cover[j + 1]! + cover[j + 2]!, 255 - loose[j + 2]!);
    }
  }
  return paved;
}

/**
 * Gives paving more than about 5 m wide one direction, that of most of its edges. The nearest edge changes from place to
 * place there, and joints would bend in the middle of a court. A quarter turn makes no difference to square slabs.
 */
export function courts(angle: Uint8Array, paved: Uint8Array, w: number, h: number): Uint8Array {
  const owner = new Int32Array(w * h);
  const wide = (i: number) => [-w - 1, -w, -w + 1, -1, 0, 1, w - 1, w, w + 1].every((d) => paved[i + d]! > 128);
  const inner = (i: number) => i > w && i < w * (h - 1) - 1 && i % w > 0 && i % w < w - 1;
  let count = 0;
  let edge: number[] = [];
  for (let start = 0; start < w * h; start++) {
    if (owner[start] || !inner(start) || !wide(start)) continue;
    owner[start] = ++count;
    const court = [start];
    for (let n = 0; n < court.length; n++) {
      for (const d of [1, -1, w, -w]) {
        const i = court[n]! + d;
        if (!owner[i] && inner(i) && wide(i)) { owner[i] = count; court.push(i); }
      }
    }
    edge.push(...court);
  }
  // Out to the edge of the paving, and on under walls: their cells hold the last metre of the court.
  const under: number[] = [];
  for (let ring = 0; ring < 5; ring++) {
    const next: number[] = [];
    for (const i of edge) {
      for (const d of [1, -1, w, -w]) {
        if (!inner(i + d) || owner[i + d] || paved[i + d]! > 20 !== ring < 3) continue;
        owner[i + d] = owner[i]!;
        next.push(i + d);
      }
    }
    under.push(...edge);
    edge = ring === 2 ? [...under, ...next] : next;
  }
  // An edge is hardly wider than a cell, and plain differences there lean towards 0, 45 and 90 degrees, by up to 8. Blurred, by 1.5.
  const soft = Float32Array.from(paved);
  box(soft, w, h, 1);
  const [even, odd] = [new Float64Array(count + 1), new Float64Array(count + 1)];
  for (let i = w; i < w * (h - 1); i++) {
    if (!owner[i]) continue;
    const [x, y] = [soft[i + 1]! - soft[i - 1]!, soft[i + w]! - soft[i - w]!];
    const steep = x * x + y * y;
    if (!steep) continue;
    // Four times the angle, so that edges square to each other count together.
    const [c, s] = [x * x - y * y, 2 * x * y];
    even[owner[i]!]! += (c * c - s * s) / steep;
    odd[owner[i]!]! += (2 * c * s) / steep;
  }
  for (let i = 0; i < w * h; i++) if (owner[i]) angle[i] = (Math.round((Math.atan2(odd[owner[i]!]!, even[owner[i]!]!) / 4 / Math.PI) * 256) + 256) % 256;
  return angle;
}

/**
 * Where wheels run, from the mapped road lines. Red: metres across the road, counted so that lanes start at multiples
 * of `LANE` (128 is 0, 12 steps per metre). Green: how lane-like the place is. Open parts of parking lots have none.
 * Blue and alpha: x and z of the way water runs along the road, 128 is still, longer where it is steeper.
 */
export function laneMap(roads: RoadLine[], heightAt: (x: number, z: number) => number, rect: Rect, width: number, height: number): Uint8Array {
  const cell = (rect.maxX - rect.minX) / width;
  const best = new Float32Array(width * height).fill(REACH);
  const data = new Uint8Array(width * height * 4).fill(128);
  for (let i = 1; i < data.length; i += 4) data[i] = 0;
  for (const { kind, service, oneway, lanes, points } of roads) {
    if (kind === "track") continue;
    const count = lanes ?? (kind === "service" ? 1 : oneway ? (kind === "secondary" || kind === "motorway" ? 2 : 1) : 2);
    const shift = count % 2 ? LANE / 2 : 0;
    const strength = service === "parking_aisle" ? 0.55 : kind === "service" ? 0.8 : 1;
    for (let p = 1; p < points.length; p++) {
      const [[ax, az], [bx, bz]] = [points[p - 1]!, points[p]!];
      const [dx, dz] = [bx - ax, bz - az];
      const length = Math.hypot(dx, dz);
      if (!length) continue;
      const fall = (heightAt(ax, az) - heightAt(bx, bz)) / length;
      const run = (Math.sign(fall) * Math.min(1, 0.25 + Math.abs(fall) * 15) * 127) / length;
      const range = (a: number, b: number, from: number, limit: number) =>
        [Math.max(0, Math.floor((Math.min(a, b) - REACH - from) / cell)), Math.min(limit - 1, Math.ceil((Math.max(a, b) + REACH - from) / cell))] as const;
      const [x0, x1] = range(ax, bx, rect.minX, width);
      const [y0, y1] = range(az, bz, rect.minZ, height);
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const [px, pz] = [rect.minX + (x + 0.5) * cell - ax, rect.minZ + (y + 0.5) * cell - az];
          const along = (px * dx + pz * dz) / length;
          // Past the end of the whole line there is no road; at a bend the nearest corner counts.
          if ((along < 0 && p === 1) || (along > length && p === points.length - 1)) continue;
          const beyond = Math.max(0, -along, along - length);
          const side = (px * dz - pz * dx) / length;
          const far = Math.hypot(side, beyond);
          const i = y * width + x;
          if (far >= best[i]!) continue;
          best[i] = far;
          data[i * 4] = 128 + (Math.sign(side) * far + shift) * 12;
          data[i * 4 + 1] = 255 * strength * Math.min(1, Math.max(0, (count * LANE) / 2 + 1 - far));
          data[i * 4 + 2] = 128 + dx * run;
          data[i * 4 + 3] = 128 + dz * run;
        }
      }
    }
  }
  return data;
}

/** Mean over a square of 2 * reach + 1 cells, in place. */
export function box(plane: Float32Array, width: number, height: number, reach: number): void {
  const line = new Float32Array(Math.max(width, height));
  const pass = (start: number, stride: number, count: number) => {
    let sum = 0;
    for (let i = 0; i < count; i++) line[i] = plane[start + i * stride]!;
    const get = (i: number) => line[Math.min(Math.max(i, 0), count - 1)]!;
    for (let i = -reach; i <= reach; i++) sum += get(i);
    for (let i = 0; i < count; i++) {
      plane[start + i * stride] = sum / (2 * reach + 1);
      sum += get(i + reach + 1) - get(i - reach);
    }
  };
  for (let y = 0; y < height; y++) pass(y * width, 1, width);
  for (let x = 0; x < width; x++) pass(x, width, height);
}

/** An RGBA picture at half the size: every new pixel is the mean of four. */
export function half(data: Uint8Array, width: number, height: number): Picture {
  const [w, h] = [width >> 1, height >> 1];
  const small = new Uint8Array(w * h * 4);
  const below = width * 4;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const from = (y * 2 * width + x * 2) * 4;
      for (let c = 0; c < 4; c++) {
        const a = from + c;
        small[(y * w + x) * 4 + c] = (data[a]! + data[a + 4]! + data[a + below]! + data[a + below + 4]!) / 4;
      }
    }
  }
  return { data: small, width: w, height: h };
}
