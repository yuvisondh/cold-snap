import { seeded } from "../world/random";
import type { CityStreets, Heights, MappedStreets } from "./heights";
import { Line } from "./lines";
import type { Shape } from "./shape";

type P3 = [number, number, number];

/** A painted strip along a line: metres from and to, how far left of the line, and how wide. */
interface Strip {
  line: Line;
  from: number;
  to: number;
  left: number;
  wide: number;
  yellow: boolean;
  /** 0 fresh, 1 gone. */
  worn: number;
}

const WHITE = "#dcdad2";
const YELLOW = "#d3a21c";
/** Metres of a stall: length and width. */
const STALL = [5.4, 2.65] as const;

/** Paint on roads and parking lots: lane lines, crossings, stop bars, arrows and stalls. */
export class Marks {
  private readonly strips = new Map<string, Strip[]>();
  private readonly arrows = new Map<string, [number, number, number, number][]>();

  constructor(city: CityStreets, crossings: MappedStreets["crossings"], private readonly heights: Heights, private readonly chunkOf: (x: number, z: number) => string) {
    const random = seeded(23);
    const wear = (least: number, spread: number) => least + random() * spread;
    const along = (p: number[], left: number, wide: number, yellow: boolean, dash = 0) => {
      const line = new Line(p);
      const worn = wear(0.28, 0.22);
      if (dash) for (let s = 1; s + dash < line.length; s += dash * 3) this.add({ line, from: s, to: s + dash, left, wide, yellow, worn: worn + random() * 0.08 });
      else for (let s = 0; s < line.length - 0.05; s += 12) this.add({ line, from: s, to: Math.min(s + 12, line.length), left, wide, yellow, worn });
    };
    for (const p of city.paint.yellow) along(p, 0, 0.11, true);
    for (const p of city.paint.yellow2) for (const side of [-0.11, 0.11]) along(p, side, 0.1, true);
    for (const p of city.paint.dash) along(p, 0, 0.11, false, 3);
    for (const p of city.paint.bar) along(p, 0, 0.45, false);
    for (const [ax, az, bx, bz, ladder] of crossings) {
      const line = new Line([ax, az, bx, bz]);
      if (line.length < 2) continue;
      if (!ladder) {
        for (const side of [-1.4, 1.4]) along([ax, az, bx, bz], side, 0.16, false);
        continue;
      }
      const bars = Math.floor((line.length - 0.5) / 1.1);
      const start = (line.length - (bars - 1) * 1.1) / 2;
      for (let i = 0; i < bars; i++) {
        const q = line.spot(start + i * 1.1);
        const reach = 1.4;
        const bar = new Line([q.x - q.lx * reach, q.z - q.lz * reach, q.x + q.lx * reach, q.z + q.lz * reach]);
        this.add({ line: bar, from: 0, to: bar.length, left: 0, wide: 0.55, yellow: false, worn: wear(0.25, 0.22) });
      }
    }
    // Neighbouring stalls share the line between them.
    const known = new Set<string>();
    for (const [x, z, heading] of city.stalls) {
      const [nx, nz] = [Math.sin((heading * Math.PI) / 180), -Math.cos((heading * Math.PI) / 180)];
      for (const side of [-0.5, 0.5]) {
        const [cx, cz] = [x - nz * side * STALL[1], z + nx * side * STALL[1]];
        const near = [-1, 0, 1].flatMap((i) => [-1, 0, 1].map((j) => `${Math.round(cx) + i},${Math.round(cz) + j}`));
        if (near.some((name) => known.has(name))) continue;
        known.add(`${Math.round(cx)},${Math.round(cz)}`);
        const half = STALL[0] / 2 - 0.1;
        const line = new Line([cx + nx * half, cz + nz * half, cx - nx * half, cz - nz * half]);
        this.add({ line, from: 0, to: line.length, left: 0, wide: 0.1, yellow: false, worn: wear(0.3, 0.24) });
      }
    }
    for (const arrow of city.paint.arrow) {
      const name = chunkOf(arrow[0], arrow[1]);
      this.arrows.set(name, [...(this.arrows.get(name) ?? []), arrow]);
    }
  }

  private add(strip: Strip): void {
    const { x, z } = strip.line.spot((strip.from + strip.to) / 2);
    const name = this.chunkOf(x, z);
    const list = this.strips.get(name);
    if (list) list.push(strip);
    else this.strips.set(name, [strip]);
  }

  private onGround(x: number, z: number, near: boolean): P3 {
    return [x, near ? this.heights.ground(x, z, true) + 0.004 : this.heights.base(x, z) + 0.02, z];
  }

  build(chunk: string, shape: Shape): void {
    const { near } = shape;
    for (const { line, from, to, left, wide, yellow, worn } of this.strips.get(chunk) ?? []) {
      const pieces = Math.max(Math.ceil((to - from) / (near ? 0.8 : 6)), 1);
      const stops = Array.from({ length: pieces + 1 }, (_, i) => from + ((to - from) * i) / pieces);
      const rings = stops.map((s) => {
        const q = line.spot(s);
        return [left - wide / 2, left + wide / 2].map((o) => this.onGround(q.x + q.lx * o, q.z + q.lz * o, near));
      });
      shape.use("paint", yellow ? YELLOW : WHITE).sweep(rings, stops, () => [worn, 0.3, 1]);
    }
    if (!near) return;
    for (const [x, z, heading, kind] of this.arrows.get(chunk) ?? []) {
      const angle = Math.PI - (heading * Math.PI) / 180;
      const [sin, cos] = [Math.sin(angle), Math.cos(angle)];
      shape.use("paint", WHITE, { wear: 0.36, dirt: 0.3 }).at();
      // Seen from above with the travel direction up: x to the right, y forwards.
      for (const outline of ARROWS[kind] ?? ARROWS[0]!) {
        const points = outline.map(([side, ahead]) => this.onGround(x + sin * ahead - cos * side, z + cos * ahead + sin * side, true));
        shape.face(points);
      }
    }
  }
}

type Outline = [number, number][];
const STEM: Outline = [[-0.08, -1.5], [0.08, -1.5], [0.08, 0.5], [-0.08, 0.5]];
const HEAD: Outline = [[-0.28, 0.5], [0.28, 0.5], [0, 1.5]];
const RIGHT: Outline[] = [[[0.08, 0.05], [0.08, 0.25], [0.42, 0.55], [0.42, 0.35]], [[0.42, 0.12], [1, 0.45], [0.42, 0.82]]];
/** Drawn anticlockwise so that they face up. */
const mirror = (list: Outline[]): Outline[] => list.map((o) => o.map(([x, y]): [number, number] => [-x, y]).reverse());
const LOW: Outline = [[-0.08, -1.5], [0.08, -1.5], [0.08, 0.25], [-0.08, 0.25]];
/** Straight, left, right, straight and left, straight and right. */
const ARROWS: Outline[][] = [[STEM, HEAD], [LOW, ...mirror(flip(RIGHT))], [LOW, ...flip(RIGHT)], [STEM, HEAD, ...mirror(flip(RIGHT))], [STEM, HEAD, ...flip(RIGHT)]];

function flip(list: Outline[]): Outline[] {
  return list.map((o) => {
    const area = o.reduce((sum, [x, y], i) => sum + x * o[(i + 1) % o.length]![1] - o[(i + 1) % o.length]![0] * y, 0);
    return area < 0 ? [...o].reverse() : o;
  });
}
