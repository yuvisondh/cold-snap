import { DataTexture, LinearFilter } from "three/webgpu";
import type { UV, V3 } from "./build";

/** Values on a side of the picture. One value is four bytes, so the picture is 1 MB. */
export const SIDE = 512;
/** The most metres between two values on floors and along walls. */
export const STEP = 1.5;
/** Lamp light that fills a byte. Bytes hold square roots, because the eye sees small differences in the dark. */
export const BRIGHT = 4;
/** The same for the sky: more than one, because light under a glass roof comes from all sides. */
export const SKY = 3;

/** Light at a place: brightness of the lamps, share of the open sky, and the way (x, z) to the windows it comes from, shorter the more they lie around or above. */
export type Values = readonly [lamps: number, sky: number, x: number, z: number];

/** A flat part of a room. Its light is kept at `cols` by `rows` places. */
export interface Face {
  cols: number;
  rows: number;
  normal: V3;
  /** A place in the world as columns and rows, with fractions. */
  measure(p: V3): UV;
  /** The light of one column and row. */
  light(col: number, row: number): Values;
}

/** Where a face lies in the picture. */
export interface Tile { face: Face; x: number; y: number }

interface Gap { from: number; to: number }

/**
 * Light of all rooms in one small picture: floors, ceilings and walls, a value every metre or two. Surfaces look their
 * light up by place, so a wall can be one rectangle however its light changes. Only what does not change with the hour
 * is in it; the page multiplies it with the lamps, the sky and the sun of the moment.
 */
export class LightSheet {
  private readonly data = new Uint8Array(SIDE * SIDE * 4);
  readonly texture = new DataTexture(this.data, SIDE, SIDE);
  /** Rows of places of about the same height, with what is free in each, from left to right. */
  private shelves: { y: number; high: number; gaps: Gap[] }[] = [];
  /** What is free between them, from top to bottom. */
  private empty: Gap[] = [{ from: 0, to: SIDE }];
  /** One place with the light of an ordinary room, for all faces for which nothing else is left. */
  private readonly spare: { x: number; y: number };

  constructor() {
    this.texture.name = "Light in rooms";
    this.texture.magFilter = this.texture.minFilter = LinearFilter;
    this.spare = this.room(1, 1)!;
    this.write(this.spare.x, this.spare.y, [1, 0.1, 0, 0]);
  }

  /**
   * Works out the light of a face, a row at a time, and says where it lies. In a full picture it gets fewer values than
   * it asks for: its light is softer then, until rooms that were left give their places back.
   */
  *add(face: Face): Generator<void, Tile> {
    let place = this.room(face.cols, face.rows);
    while (!place && face.cols * face.rows > 1) {
      face = coarser(face);
      place = this.room(face.cols, face.rows);
    }
    if (!place) return { face, ...this.spare };
    const { x, y } = place;
    for (let row = 0; row < face.rows; row++) {
      for (let col = 0; col < face.cols; col++) this.write(x + col, y + row, face.light(col, row));
      yield;
    }
    this.texture.needsUpdate = true;
    return { face, x, y };
  }

  private write(x: number, y: number, [lamps, sky, east, south]: Values): void {
    const at = (y * SIDE + x) * 4;
    this.data[at] = 255 * Math.sqrt(Math.min(lamps / BRIGHT, 1)) + 0.5;
    this.data[at + 1] = 255 * Math.sqrt(Math.min(sky / SKY, 1)) + 0.5;
    this.data[at + 2] = 127.5 * (1 + east) + 0.5;
    this.data[at + 3] = 127.5 * (1 + south) + 0.5;
  }

  /** Values used so far, waste included. */
  get used(): number {
    return (SIDE - this.empty.reduce((sum, { from, to }) => sum + to - from, 0)) * SIDE;
  }

  /** Gives the place of a face to others. */
  free({ face, x, y }: Tile): void {
    if (x === this.spare.x && y === this.spare.y) return;
    const shelf = this.shelves.find((s) => s.y === y)!;
    shelf.gaps = join(shelf.gaps, { from: x, to: x + face.cols });
    if (shelf.gaps[0]!.to - shelf.gaps[0]!.from < SIDE) return;
    this.shelves = this.shelves.filter((s) => s !== shelf);
    this.empty = join(this.empty, { from: y, to: y + shelf.high });
  }

  /** A free place: on a shelf of about the right height, on a new one, or on any that is high enough. */
  private room(cols: number, rows: number): { x: number; y: number } | undefined {
    const on = (most: number) => {
      for (const { y, high, gaps } of this.shelves) {
        const gap = high >= rows && high <= most ? gaps.find(({ from, to }) => to - from >= cols) : undefined;
        if (gap) return { x: (gap.from += cols) - cols, y };
      }
    };
    const place = on(rows * 1.25);
    if (place) return place;
    const strip = this.empty.find(({ from, to }) => to - from >= rows);
    if (!strip || cols > SIDE) return on(SIDE);
    this.shelves.push({ y: strip.from, high: rows, gaps: [{ from: 0, to: SIDE }] });
    strip.from += rows;
    return on(rows);
  }
}

/** Free places in a line, with one more. */
function join(gaps: readonly Gap[], more: Gap): Gap[] {
  const joined: Gap[] = [];
  for (const gap of [...gaps, more].sort((a, b) => a.from - b.from)) {
    const last = joined.at(-1);
    if (last?.to === gap.from) last.to = gap.to;
    else joined.push({ ...gap });
  }
  return joined;
}

/** The same face with half as many values each way. */
function coarser(face: Face): Face {
  const half = (n: number) => (n > 2 ? Math.ceil((n - 1) / 2) + 1 : 1);
  const [cols, rows] = [half(face.cols), half(face.rows)];
  const [wide, high] = [(cols - 1) / Math.max(face.cols - 1, 1), (rows - 1) / Math.max(face.rows - 1, 1)];
  // A single value is taken in the middle.
  const from = (k: number, share: number, n: number) => (share ? k / share : (n - 1) / 2);
  return {
    cols, rows, normal: face.normal,
    measure: (p) => {
      const [col, row] = face.measure(p);
      return [col * wide, row * high];
    },
    light: (col, row) => face.light(from(col, wide, face.cols), from(row, high, face.rows)),
  };
}

/** Where a surface at `p` that looks along `n` finds its light among the faces around it, as two shares of the picture in 65535ths, and how much of it, 0 to 1. */
export function lookUp(tiles: readonly Tile[], p: V3, n: V3): readonly [u: number, v: number, share: number] {
  let [best, most] = [tiles[0]!, -2];
  for (const tile of tiles) {
    const [x, y, z] = tile.face.normal;
    const alike = x * n[0] + y * n[1] + z * n[2];
    if (alike > most + 1e-3) [best, most] = [tile, alike];
  }
  const { face, x, y } = best;
  const [col, row] = face.measure(p);
  const at = (start: number, value: number, count: number) => ((start + 0.5 + Math.min(Math.max(value, 0), count - 1)) / SIDE) * 65535;
  // Things that stand on a floor or hang on a wall have sides that look elsewhere and get less.
  return [at(x, col, face.cols), at(y, row, face.rows), most > 0 ? 0.7 + 0.3 * most : 0.7 + 0.35 * most];
}
