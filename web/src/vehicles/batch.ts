import { DynamicDrawUsage, InstancedInterleavedBuffer, InstancedMesh, InterleavedBufferAttribute, type BufferGeometry, type Material, type Matrix4 } from "three/webgpu";

/** What sets one vehicle apart from others of the same model. */
export interface Trim {
  /** Paint colour, linear, and dirt from 0 to 1. */
  paint: readonly [r: number, g: number, b: number, dirt: number];
  /** Lamp strengths: headlights, brake lights, interior, signs. */
  power: readonly [number, number, number, number];
  /** Metres the doors are open: on the right, on the left. */
  doors?: readonly [right: number, left: number];
}

const NUMBERS = 12;
/** Three.js writes the length of a list of matrices into the shader, and every length is a program of its own: a batch takes the shortest of these that holds its copies. */
const ROOMS = [64, 220];

/**
 * Many copies of one model in one draw. Call `put` for every copy each frame, then `flush`.
 * A copy keeps its place in the buffer from frame to frame, because the anti-aliasing compares
 * each place with the frame before.
 */
export class Batch {
  readonly mesh: InstancedMesh;
  private readonly data: InstancedInterleavedBuffer;
  private readonly slots = new Map<string, number>();
  private readonly keys: string[] = [];
  /** The frame in which each place was last filled. */
  private readonly filled: Uint32Array;
  private frame = 1;

  /** Draws at most `most` copies. */
  constructor(geometry: BufferGeometry, material: Material, private readonly most: number) {
    const room = ROOMS.find((n) => n >= most) ?? most;
    this.filled = new Uint32Array(room);
    // One buffer for all per-copy numbers: graphics cards allow only eight buffers per model.
    this.data = new InstancedInterleavedBuffer(new Float32Array(room * NUMBERS), NUMBERS, 1);
    this.data.setUsage(DynamicDrawUsage);
    this.addNumbers(geometry);
    this.mesh = new InstancedMesh(geometry, material, room);
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.mesh.count = 0;
    this.mesh.visible = false;
  }

  private addNumbers(geometry: BufferGeometry): void {
    geometry.setAttribute("paint", new InterleavedBufferAttribute(this.data, 4, 0));
    geometry.setAttribute("power", new InterleavedBufferAttribute(this.data, 4, 4));
    // Up to eight attributes, the matrices included, models without doors share one build of their shader.
    if (geometry.hasAttribute("slide")) geometry.setAttribute("doors", new InterleavedBufferAttribute(this.data, 4, 8));
  }

  /** Another model for the same copies. */
  replace(geometry: BufferGeometry): void {
    this.addNumbers(geometry);
    this.mesh.geometry.dispose();
    this.mesh.geometry = geometry;
  }

  put(key: string, matrix: Matrix4, trim: Trim): void {
    let slot = this.slots.get(key);
    if (slot === undefined) {
      if (this.keys.length >= this.most) return;
      slot = this.keys.push(key) - 1;
      this.slots.set(key, slot);
    }
    this.filled[slot] = this.frame;
    this.mesh.setMatrixAt(slot, matrix);
    const to = this.data.array as Float32Array;
    const i = slot * NUMBERS;
    for (let k = 0; k < 4; k++) {
      to[i + k] = trim.paint[k]!;
      to[i + 4 + k] = trim.power[k]!;
    }
    // Doors slide along the vehicle's own z axis.
    const e = matrix.elements;
    to[i + 8] = trim.doors?.[0] ?? 0;
    to[i + 9] = trim.doors?.[1] ?? 0;
    to[i + 10] = e[8]!;
    to[i + 11] = e[10]!;
  }

  /** Drops copies that were not put since the last call. */
  flush(): void {
    const { keys, slots, filled, mesh } = this;
    for (let slot = keys.length - 1; slot >= 0; slot--) {
      if (filled[slot] === this.frame) continue;
      slots.delete(keys[slot]!);
      const last = keys.pop()!;
      if (slot === keys.length) continue;
      keys[slot] = last;
      filled[slot] = filled[keys.length]!;
      slots.set(last, slot);
      const matrices = mesh.instanceMatrix.array;
      matrices.copyWithin(slot * 16, keys.length * 16, keys.length * 16 + 16);
      this.data.array.copyWithin(slot * NUMBERS, keys.length * NUMBERS, keys.length * NUMBERS + NUMBERS);
    }
    this.frame++;
    mesh.count = keys.length;
    mesh.visible = keys.length > 0;
    mesh.instanceMatrix.needsUpdate = true;
    this.data.needsUpdate = true;
  }
}
