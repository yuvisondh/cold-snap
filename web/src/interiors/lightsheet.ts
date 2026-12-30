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

/**
 * Light of all rooms in one small picture: floors, ceilings and walls, a value every metre or two. Surfaces look their
 * light up by place, so a wall can be one rectangle however its light changes. Only what does not change with the hour
 * is in it; the page multiplies it with the lamps, the sky and the sun of the moment.
 */
export class LightSheet {
  private readonly data = new Uint8Array(SIDE * SIDE * 4);
  readonly texture = new DataTexture(this.data, SIDE, SIDE);
  private readonly shelves: { x: number; y: number; high: number }[] = [];
  private bottom = 0;

  constructor() {
    this.texture.name = "Light in rooms";
    this.texture.magFilter = this.texture.minFilter = LinearFilter;
  }

  /** Works out the light of a face, a row at a time, and says where it lies. */
  *add(face: Face): Generator<void, Tile> {
    const { x, y } = this.room(face.cols, face.rows);
    for (let row = 0; row < face.rows; row++) {
      for (let col = 0; col < face.cols; col++) {
        const [lamps, sky, east, south] = face.light(col, row);
        const at = ((y + row) * SIDE + x + col) * 4;
        this.data[at] = 255 * Math.sqrt(Math.min(lamps / BRIGHT, 1)) + 0.5;
        this.data[at + 1] = 255 * Math.sqrt(Math.min(sky / SKY, 1)) + 0.5;
        this.data[at + 2] = 127.5 * (1 + east) + 0.5;
        this.data[at + 3] = 127.5 * (1 + south) + 0.5;
      }
      yield;
    }
    this.texture.needsUpdate = true;
    return { face, x, y };
  }

  /** Values used so far, waste included. */
  get used(): number {
    return this.bottom * SIDE;
  }

  /** A free place, on a shelf of about the right height. */
  private room(cols: number, rows: number): { x: number; y: number } {
    let shelf = this.shelves.find((s) => s.high >= rows && s.high <= rows * 1.25 && s.x + cols <= SIDE);
    if (!shelf) {
      if (cols > SIDE || this.bottom + rows > SIDE) throw new Error("The picture for light in rooms is full");
      this.shelves.push((shelf = { x: 0, y: this.bottom, high: rows }));
      this.bottom += rows;
    }
    const place = { x: shelf.x, y: shelf.y };
    shelf.x += cols;
    return place;
  }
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
