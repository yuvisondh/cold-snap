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
  private readonly touched = new Set<string>();

  constructor(geometry: BufferGeometry, material: Material, private readonly capacity: number) {
    // One buffer for all per-copy numbers: graphics cards allow only eight buffers per model.
    this.data = new InstancedInterleavedBuffer(new Float32Array(capacity * NUMBERS), NUMBERS, 1);
    this.data.setUsage(DynamicDrawUsage);
    geometry.setAttribute("paint", new InterleavedBufferAttribute(this.data, 4, 0));
    geometry.setAttribute("power", new InterleavedBufferAttribute(this.data, 4, 4));
    geometry.setAttribute("doors", new InterleavedBufferAttribute(this.data, 4, 8));
    this.mesh = new InstancedMesh(geometry, material, capacity);
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.mesh.count = 0;
    this.mesh.visible = false;
  }

  put(key: string, matrix: Matrix4, trim: Trim): void {
    let slot = this.slots.get(key);
    if (slot === undefined) {
      if (this.keys.length >= this.capacity) return;
      slot = this.keys.push(key) - 1;
      this.slots.set(key, slot);
    }
    this.touched.add(key);
    this.mesh.setMatrixAt(slot, matrix);
    const to = this.data.array as Float32Array;
    const i = slot * NUMBERS;
    to.set(trim.paint, i);
    to.set(trim.power, i + 4);
    // Doors slide along the vehicle's own z axis.
    const e = matrix.elements;
    to[i + 8] = trim.doors?.[0] ?? 0;
    to[i + 9] = trim.doors?.[1] ?? 0;
    to[i + 10] = e[8]!;
    to[i + 11] = e[10]!;
  }

  /** Drops copies that were not put since the last call. */
  flush(): void {
    const { keys, slots, touched, mesh } = this;
    for (let slot = keys.length - 1; slot >= 0; slot--) {
      if (touched.has(keys[slot]!)) continue;
      slots.delete(keys[slot]!);
      const last = keys.pop()!;
      if (slot === keys.length) continue;
      keys[slot] = last;
      slots.set(last, slot);
      const matrices = mesh.instanceMatrix.array;
      matrices.copyWithin(slot * 16, keys.length * 16, keys.length * 16 + 16);
      this.data.array.copyWithin(slot * NUMBERS, keys.length * NUMBERS, keys.length * NUMBERS + NUMBERS);
    }
    touched.clear();
    mesh.count = keys.length;
    mesh.visible = keys.length > 0;
    mesh.instanceMatrix.needsUpdate = true;
    this.data.needsUpdate = true;
  }
}
