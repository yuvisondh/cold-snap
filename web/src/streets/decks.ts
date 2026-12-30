import type { Heights, MappedStreets } from "./heights";
import { Line } from "./lines";
import type { Shape } from "./shape";

type P3 = [number, number, number];

/** Pavers of the courts: length across the walk, depth along it. */
const PAVER = [0.6, 0.3] as const;
const [PALE, DARK, SAND] = ["#c9c6bf", "#5b5d60", "#6b665d"];
/** Rows in the bands from side to side, dark and pale in turn. */
const BANDS = [3, 2, 2, 3, 4, 3, 3, 2, 3, 4, 2, 3];
/** Metres of the terrace behind the high end where the terrain still lies below it. */
const LANDING = 3.2;

interface Deck {
  line: Line;
  /** The line with the landing on the terrace. */
  whole: Line;
  half: number;
  /** Smallest x and z, largest x and z of the paving. */
  box: [number, number, number, number];
  from: number;
  to: number;
  doors: MappedStreets["decks"][number]["doors"];
}

/** Straight raised walks from the ground up to a terrace, paved like the courts, on solid walls. */
export class Decks {
  private readonly decks: Deck[];

  constructor(rows: MappedStreets["decks"], private readonly heights: Pick<Heights, "base">, private readonly chunkOf: (x: number, z: number) => string) {
    this.decks = rows.map(({ p, w, y, doors }) => {
      const line = new Line(p);
      const { x, z, lx, lz } = line.spot(line.length);
      const all = [...p, x - lz * LANDING, z + lx * LANDING];
      const [xs, zs] = [0, 1].map((k) => all.filter((_, i) => i % 2 === k)) as [number[], number[]];
      const wide = w / 2 + 0.02;
      return { line, whole: new Line(all), half: w / 2, box: [Math.min(...xs) - wide, Math.min(...zs) - wide, Math.max(...xs) + wide, Math.max(...zs) + wide], from: heights.base(p[0]!, p[1]!) + 0.01, to: y, doors };
    });
  }

  private level = ({ line, from, to }: Deck, s: number) => from + (to - from) * Math.min(s / line.length, 1);

  /** Height of the paving and the landing behind it, or null beside them. */
  heightAt = (x: number, z: number): number | null => {
    for (const deck of this.decks) {
      const [x0, z0, x1, z1] = deck.box;
      if (x < x0 || z < z0 || x > x1 || z > z1) continue;
      const { s, left, away } = deck.whole.near(x, z);
      if (Math.abs(left) <= deck.half && Math.abs(Math.abs(left) - away) < 0.01) return this.level(deck, s);
    }
    return null;
  };

  build(chunk: string, shape: Shape): void {
    for (const deck of this.decks) {
      const { line, half } = deck;
      const middle = line.spot(line.length / 2);
      if (this.chunkOf(middle.x, middle.z) !== chunk) continue;
      const at = (s: number, left: number, up = 0): P3 => {
        const q = line.spot(s);
        return [q.x + q.lx * left, this.level(deck, s) + up, q.z + q.lz * left];
      };
      const quad = (s0: number, s1: number, l0: number, l1: number, up = 0) => shape.face([at(s0, l0, up), at(s1, l0, up), at(s1, l1, up), at(s0, l1, up)]);
      shape.at();
      const rows = Math.round(line.length / PAVER[1]);
      const deep = line.length / rows;
      const bands: { from: number; to: number; tone: string }[] = [];
      for (let row = 0; row < rows; row = bands.at(-1)!.to) {
        bands.push({ from: row, to: Math.min(row + BANDS[bands.length % BANDS.length]!, rows), tone: bands.length % 2 ? PALE : DARK });
      }
      if (shape.near) {
        // Pavers in running bond over a bed of sand that shows in the joints.
        shape.use("concrete", SAND, { dirt: 0.5 });
        quad(0, line.length, -half, half, -0.004);
        for (let row = 0; row < rows; row++) {
          const { tone } = bands.find((b) => row < b.to)!;
          for (let l = -half - (row % 2 ? PAVER[0] / 2 : 0); l < half - 0.02; l += PAVER[0]) {
            shape.use("concrete", shade(tone, 0.94 + shape.chance() * 0.1), { dirt: 0.1 + shape.chance() * 0.15, wear: 0.1 });
            quad(row * deep + 0.003, (row + 1) * deep - 0.003, Math.max(l + 0.003, -half), Math.min(l + PAVER[0] - 0.003, half));
          }
        }
      } else {
        for (const { from, to, tone } of bands) {
          shape.use("concrete", tone, { dirt: 0.15 });
          quad(from * deep, to * deep, -half, half);
        }
      }
      const foot = Math.min(...line.stops(2).flatMap((s) => [-1, 1].map((side) => { const [x, , z] = at(s, side * (half + 1.5)); return this.heights.base(x, z); }))) - 0.4;
      shape.use("concrete", "#b5aa98");
      for (const side of [-1, 1]) {
        /** Upright strip of the side wall. Without `high` it reaches up to the paving. */
        const strip = (from: number, to: number, low: number, high?: number) => {
          const stops = [from, ...line.stops(2).filter((s) => s > from + 0.05 && s < to - 0.05), to];
          const rings = stops.map((s) => {
            const [x, y, z] = at(s, side * half);
            const wall: P3[] = [[x, low, z], [x, high ?? y, z]];
            return side > 0 ? wall.reverse() : wall;
          });
          shape.sweep(rings, stops, () => [0.15, 0.35, 1]);
        };
        let done = 0;
        const doors = deck.doors.map(([x, z, floor, wide, tall]) => ({ ...line.near(x, z), floor, wide, tall })).filter((d) => d.left * side > 0).sort((a, b) => a.s - b.s);
        for (const { s, floor, wide, tall } of doors) {
          strip(done, s - wide / 2, foot);
          done = s + wide / 2;
          strip(s - wide / 2, done, foot, floor);
          strip(s - wide / 2, done, floor + tall);
        }
        strip(done, line.length, foot);
      }
    }
  }
}

/** A colour made lighter or darker. */
const shade = (hex: string, by: number) =>
  `#${[1, 3, 5].map((i) => Math.min(Math.round(parseInt(hex.slice(i, i + 2), 16) * by), 255).toString(16).padStart(2, "0")).join("")}`;
