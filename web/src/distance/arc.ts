import { Matrix4, type BufferGeometry, type Camera, type Mesh, BufferAttribute } from "three/webgpu";

/** Directions the land is cut into. */
const SLICES = 48;
const TURN = 2 * Math.PI;

/** A run of indices that belongs together, and the compass direction it lies in. */
export interface Piece {
  angle: number;
  from: number;
  to: number;
}

/**
 * The land lies all around, but a camera sees a part of the circle. The triangles of a mesh are put in order of their
 * direction, twice in a row, so that any arc is one stretch of the index: still a single draw, of what is in view.
 */
export class Arc {
  /** Where each slice starts in the index. */
  private readonly starts: number[] = [];
  /** Eight corners around everything in a slice. */
  private readonly corners: Float32Array;
  private readonly total: number;

  constructor(private readonly geometry: BufferGeometry, pieces: Piece[], [cx, cz]: readonly number[]) {
    const old = geometry.index!.array;
    const position = geometry.getAttribute("position").array;
    const slices: Piece[][] = Array.from({ length: SLICES }, () => []);
    for (const piece of pieces) slices[Math.min(Math.floor((((piece.angle % TURN) + TURN) % TURN) / TURN * SLICES), SLICES - 1)]!.push(piece);
    this.total = old.length;
    this.corners = new Float32Array(SLICES * 24);
    const index = new Uint32Array(this.total * 2);
    let at = 0;
    slices.forEach((slice, s) => {
      this.starts.push(at);
      const middle = ((s + 0.5) / SLICES) * TURN;
      let [a0, a1, r0, r1, y0, y1] = [0, 0, Infinity, 0, Infinity, -Infinity];
      for (const { from, to } of slice) {
        for (let i = from; i < to; i++) {
          const v = (index[at++] = old[i]!) * 3;
          const [x, y, z] = [position[v]! - cx!, position[v + 1]!, position[v + 2]! - cz!];
          const off = Math.atan2(x, -z) - middle;
          const angle = off - TURN * Math.round(off / TURN);
          const r = Math.hypot(x, z);
          [a0, a1, r0, r1, y0, y1] = [Math.min(a0, angle), Math.max(a1, angle), Math.min(r0, r), Math.max(r1, r), Math.min(y0, y), Math.max(y1, y)];
        }
      }
      // The outer side is an arc: step back so that the straight line between its ends lies outside it.
      const wide = r1 / Math.cos((a1 - a0) / 2);
      for (let k = 0; k < 8; k++) {
        const [angle, r] = [middle + (k & 1 ? a1 : a0), k & 2 ? wide : r0];
        this.corners.set(slice.length ? [cx! + Math.sin(angle) * r, k & 4 ? y1 : y0, cz! - Math.cos(angle) * r] : [NaN, NaN, NaN], s * 24 + k * 3);
      }
    });
    if (at !== this.total) throw new Error(`Pieces hold ${at} of ${this.total} indices`);
    this.starts.push(at);
    index.copyWithin(this.total, 0, this.total);
    geometry.setIndex(new BufferAttribute(index, 1));
  }

  /** Draws only what the current camera can see. */
  watch(mesh: Mesh): void {
    mesh.onBeforeRender = (_renderer, _scene, camera) => this.aim(camera);
  }

  /** Sets the stretch of the index to draw: the shortest arc with every slice in view. */
  aim(camera: Camera): void {
    const seen = this.inView(camera);
    if (!seen.includes(true)) return this.geometry.setDrawRange(0, 0);
    // The longest run of unseen slices is what to leave out.
    let [best, end, run] = [0, 0, 0];
    for (let i = 0; i < SLICES * 2; i++) {
      run = seen[i % SLICES] ? 0 : run + 1;
      if (run > best) [best, end] = [run, i + 1];
    }
    const first = end % SLICES;
    const last = first + SLICES - Math.min(best, SLICES);
    const from = this.starts[first]!;
    const to = last <= SLICES ? this.starts[last]! : this.starts[last - SLICES]! + this.total;
    this.geometry.setDrawRange(from, to - from);
  }

  private inView(camera: Camera): boolean[] {
    const m = matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).elements;
    // Left, right, bottom and top of the picture. Near and far do not matter: mountains are drawn nearer than they are.
    const sides = [[0, 1], [0, -1], [1, 1], [1, -1]].map(([row, sign]) => [0, 4, 8, 12].map((c) => m[c + 3]! + sign! * m[c + row!]!)) as [number, number, number, number][];
    return Array.from({ length: SLICES }, (_, s) => !Number.isNaN(this.corners[s * 24]!) && sides.every(([a, b, c, d]) => {
      for (let k = s * 24; k < s * 24 + 24; k += 3) if (a * this.corners[k]! + b * this.corners[k + 1]! + c * this.corners[k + 2]! + d >= 0) return true;
      return false;
    }));
  }
}

const matrix = new Matrix4();
