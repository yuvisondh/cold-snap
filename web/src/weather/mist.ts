import { DataTexture, LinearFilter, RGBAFormat } from "three/webgpu";
import { shared } from "../world/shared";
import type { GroundKind } from "../world/ground";
import type { Rect } from "../world/terrain";
import { smooth } from "./climate";
import { average, type Cover } from "./cover";

/** Size of a map cell in metres: two of the cover's wide cells. */
const CELL = 4;
/** How much mist each kind of ground keeps. Paving stays warm and dry, water breathes. */
const KEEPS: Partial<Record<GroundKind, number>> = { grass: 1, water: 1, gravel: 0.5, path: 0.45, sidewalk: 0.35, concrete: 0.25, paved: 0.2, road: 0.2, building: 0 };

/**
 * Where mist gathers and which way it creeps: cold air runs downhill like slow water, round buildings, and fills low lawns.
 * Four bytes for each cell, as `shared.mistMap` describes. Yields now and then, so it can be spread over many frames.
 */
export function* mistCells(cover: Pick<Cover, "ground" | "wideCols" | "wideRows" | "push">, kindAt: (x: number, z: number) => GroundKind, area: Rect): Generator<void, { data: Uint8Array; cols: number; rows: number }> {
  const [cols, rows] = [cover.wideCols >> 1, cover.wideRows >> 1];
  const height = new Float32Array(cols * rows);
  const lawn = new Float32Array(cols * rows);
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const i = row * cols + col;
      // Ground samples sit on the corners of 2 m cells, so this one is the middle of the 4 m cell.
      height[i] = cover.ground[(row * 2 + 1) * cover.wideCols + col * 2 + 1]!;
      const [x, z] = [area.minX + (col + 0.5) * CELL, area.minZ + (row + 0.5) * CELL];
      lawn[i] = KEEPS[kindAt(x, z)] ?? 0;
    }
    if (row % 16 === 15) yield;
  }
  function* blur(from: Float32Array<ArrayBuffer>, reach: number): Generator<void, Float32Array<ArrayBuffer>> {
    const lines = average(from, cols, rows, 1, cols, reach);
    yield;
    const both = average(lines, rows, cols, cols, 1, reach);
    yield;
    return both;
  }
  const near = yield* blur(height, 1);
  // Low means lower than the ground within about 50 m.
  const around = yield* blur(yield* blur(height, 9), 9);
  const soft = yield* blur(lawn, 1);
  const data = new Uint8Array(cols * rows * 4);
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const i = row * cols + col;
      const [west, east] = [row * cols + Math.max(col - 1, 0), row * cols + Math.min(col + 1, cols - 1)];
      const [north, south] = [Math.max(row - 1, 0) * cols + col, Math.min(row + 1, rows - 1) * cols + col];
      // Downhill, away from walls, and never faster than 1. A 1 in 20 slope gives about half of that.
      const p = (row * 2 * cover.wideCols + col * 2) * 2;
      let x = ((near[west]! - near[east]!) / (2 * CELL)) * 12 + cover.push[p]! * 0.4;
      let z = ((near[north]! - near[south]!) / (2 * CELL)) * 12 + cover.push[p + 1]! * 0.4;
      const speed = Math.hypot(x, z);
      if (speed > 1) x /= speed, z /= speed;
      const low = smooth(-0.6, 1.1, around[i]! - near[i]!);
      data[i * 4] = Math.round(128 + x * 127);
      data[i * 4 + 1] = Math.round(128 + z * 127);
      data[i * 4 + 2] = Math.round(255 * low * soft[i]! * soft[i]!);
      data[i * 4 + 3] = 255;
    }
    if (row % 16 === 15) yield;
  }
  return { data, cols, rows };
}

/** Writes `shared.mist` and, the first time there is any, `shared.mistMap`. */
export class Mist {
  private work: ReturnType<typeof mistCells> | null = null;
  private ready = false;

  constructor(private readonly begin: () => ReturnType<typeof mistCells>) {}

  /** `amount` is 0 to 1; `share` is how much of the way to go this frame, 1 for at once. */
  update(amount: number, share: number): void {
    if (amount > 0 && !this.ready) this.fill(share === 1 ? Infinity : 2);
    const mist = shared.mist;
    mist.value += ((this.ready ? amount : 0) - mist.value) * share;
    if (amount === 0 && mist.value < 0.004) mist.value = 0;
  }

  /** Works on the map for at most this many milliseconds. */
  private fill(most: number): void {
    this.work ??= this.begin();
    const until = performance.now() + most;
    do {
      const step = this.work.next();
      if (!step.done) continue;
      const { data, cols, rows } = step.value;
      const map = new DataTexture(data, cols, rows, RGBAFormat);
      map.magFilter = map.minFilter = LinearFilter;
      map.needsUpdate = true;
      shared.mistMap.value = map;
      this.ready = true;
      this.work = null;
      return;
    } while (performance.now() < until);
  }
}
