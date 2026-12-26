import type { Heights } from "./heights";
import { Line } from "./lines";
import type { Shape } from "./shape";

type P3 = [number, number, number];

/** Pavers of the courts: length across the walk, depth along it. */
const PAVER = [0.6, 0.3] as const;
const [PALE, DARK, SAND] = ["#c9c6bf", "#5b5d60", "#6b665d"];
/** Rows between dark cross bands, and rows in one band. */
const [EVERY, BAND] = [21, 3];

interface Deck {
  line: Line;
  half: number;
  from: number;
  to: number;
}

/** Straight raised walks from the ground up to a terrace, paved like the courts, on solid walls. */
export class Decks {
  private readonly decks: Deck[];

  /** Middle line from the low end to the high end, width, and height of the high end. */
  constructor(rows: { p: number[]; w: number; y: number }[], private readonly heights: Pick<Heights, "base">, private readonly chunkOf: (x: number, z: number) => string) {
    this.decks = rows.map(({ p, w, y }) => ({ line: new Line(p), half: w / 2, from: heights.base(p[0]!, p[1]!) + 0.01, to: y }));
  }

  private level = ({ line, from, to }: Deck, s: number) => from + ((to - from) * s) / line.length;

  /** Height of the paving, or null beside it. */
  heightAt = (x: number, z: number): number | null => {
    for (const deck of this.decks) {
      const { s, left, away } = deck.line.near(x, z);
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
      const dark = (row: number) => row % EVERY < BAND;
      if (shape.near) {
        // Pavers in running bond over a bed of sand that shows in the joints.
        shape.use("concrete", SAND, { dirt: 0.5 });
        quad(0, line.length, -half, half, -0.004);
        for (let row = 0; row < rows; row++) {
          const tone = dark(row) ? DARK : PALE;
          for (let l = -half - (row % 2 ? PAVER[0] / 2 : 0); l < half - 0.02; l += PAVER[0]) {
            shape.use("concrete", shade(tone, 0.94 + shape.chance() * 0.1), { dirt: 0.1 + shape.chance() * 0.15, wear: 0.1 });
            quad(row * deep + 0.003, (row + 1) * deep - 0.003, Math.max(l + 0.003, -half), Math.min(l + PAVER[0] - 0.003, half));
          }
        }
      } else {
        for (let row = 0; row < rows; row += dark(row) ? BAND : EVERY - BAND) {
          shape.use("concrete", dark(row) ? DARK : PALE, { dirt: 0.15 });
          quad(row * deep, Math.min(row + (dark(row) ? BAND : EVERY - BAND), rows) * deep, -half, half);
        }
      }
      const stops = line.stops(2);
      const foot = Math.min(...stops.flatMap((s) => [-1, 1].map((side) => { const [x, , z] = at(s, side * (half + 1.5)); return this.heights.base(x, z); }))) - 0.4;
      for (const side of [-1, 1]) {
        const rings = stops.map((s) => {
          const top = at(s, side * half);
          const wall: P3[] = [[top[0], foot, top[2]], top];
          return side > 0 ? wall.reverse() : wall;
        });
        shape.use("concrete", "#b5aa98").sweep(rings, stops, () => [0.15, 0.35, 1]);
      }
    }
  }
}

/** A colour made lighter or darker. */
const shade = (hex: string, by: number) =>
  `#${[1, 3, 5].map((i) => Math.min(Math.round(parseInt(hex.slice(i, i + 2), 16) * by), 255).toString(16).padStart(2, "0")).join("")}`;
