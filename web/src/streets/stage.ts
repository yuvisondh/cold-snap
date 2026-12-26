import { BufferAttribute, BufferGeometry, Mesh, Vector3, type Material, type OrthographicCamera } from "three/webgpu";
import type { World } from "../world/world";
import { CHUNK, FIELDS, WIDTH, type Field, type Look, type Packed } from "./shape";

/** Looks that lie flat or let light through, so they cast no shadow. */
const FLAT = new Set<Look>(["kerb", "paint", "asphalt", "snow", "glass", "lamp"]);
/** Looks of poles, slats and wires. The widest shadow map has a point every 25 cm, too coarse for them. */
const THIN = new Set<Look>(["tinted", "wood", "fence"]);
const COARSE = 100;
/** Vertices and corners in one page, a third more than the busiest place needs. A look opens another page, one more draw, only when its last is full. */
const PAGE: Partial<Record<Look, [number, number]>> = {
  tinted: [240000, 600000], kerb: [105000, 300000], concrete: [45000, 105000], paint: [22000, 43000], wood: [18000, 37000],
  fence: [9000, 13000], lamp: [5400, 14500], glass: [500, 900],
};
const SMALL: [number, number] = [20000, 50000];

/** Hands out runs of a list with a fixed size. */
export class Runs {
  /** Free runs as [start, end], in order. */
  private readonly free: [number, number][];

  constructor(private readonly size: number) {
    this.free = [[0, size]];
  }

  /** Start of a free run of `n`, or -1. */
  take(n: number): number {
    const i = this.free.findIndex(([start, end]) => end - start >= n);
    if (i < 0) return -1;
    const run = this.free[i]!;
    const start = run[0];
    run[0] += n;
    if (run[0] === run[1]) this.free.splice(i, 1);
    return start;
  }

  give(start: number, n: number): void {
    let i = this.free.findIndex((run) => run[0] > start);
    if (i < 0) i = this.free.length;
    this.free.splice(i, 0, [start, start + n]);
    for (const k of [i, i - 1]) {
      const [run, next] = [this.free[k], this.free[k + 1]];
      if (run && next && run[1] === next[0]) {
        run[1] = next[1];
        this.free.splice(k + 1, 1);
      }
    }
  }

  /** Everything after this is free. */
  get end(): number {
    const last = this.free.at(-1);
    return last && last[1] === this.size ? last[0] : this.size;
  }
}

/** One mesh with room for the parts of many chunks. */
class Page {
  readonly mesh: Mesh;
  private readonly points: Runs;
  private readonly corners: Runs;
  private used = 3;

  constructor(private readonly look: Look, material: Material, points: number, corners: number) {
    const geometry = new BufferGeometry();
    for (const field of FIELDS) {
      const name = slot(look, field);
      if (!name) continue;
      const wide = WIDTH[field];
      const bytes = wide === 4;
      geometry.setAttribute(name, new BufferAttribute(bytes ? new Uint8Array(points * wide) : new Float32Array(points * wide), wide, bytes));
    }
    geometry.setIndex(new BufferAttribute(new Uint32Array(corners), 1));
    this.points = new Runs(points);
    this.corners = new Runs(corners);
    this.mesh = new Mesh(geometry, material);
    this.mesh.name = `streets ${look}`;
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.receiveShadow = true;
    this.mesh.castShadow = !FLAT.has(look);
    if (THIN.has(look)) this.mesh.onBeforeRender = (_renderer, _scene, camera) => {
      const wide = (camera as OrthographicCamera).isOrthographicCamera && (camera as OrthographicCamera).right > COARSE;
      geometry.setDrawRange(0, wide ? 0 : this.used);
    };
    this.trim();
  }

  /** Copies a part in and returns how to take it out again, or null when it does not fit. */
  put(part: Packed): (() => void) | null {
    const count = part.position.length / 3;
    const v = this.points.take(count);
    if (v < 0) return null;
    const i = this.corners.take(part.index.length);
    if (i < 0) {
      this.points.give(v, count);
      return null;
    }
    const { geometry } = this.mesh;
    for (const field of FIELDS) {
      const name = slot(this.look, field);
      if (name) write(geometry.getAttribute(name) as BufferAttribute, part[field], v * WIDTH[field]);
    }
    const index = geometry.index!;
    const target = index.array as Uint32Array;
    for (let k = 0; k < part.index.length; k++) target[i + k] = part.index[k]! + v;
    touch(index, i, part.index.length);
    this.trim();
    return () => {
      // Triangles without an area, until something else takes their place.
      target.fill(0, i, i + part.index.length);
      touch(index, i, part.index.length);
      this.points.give(v, count);
      this.corners.give(i, part.index.length);
      this.trim();
    };
  }

  /** At least one triangle, without an area when the page is empty, so that the first picture already prepares buffers and shaders. */
  private trim(): void {
    this.used = Math.max(this.corners.end, 3);
    this.mesh.geometry.setDrawRange(0, this.used);
  }
}

function write(attribute: BufferAttribute, values: Float32Array | Uint8Array, at: number): void {
  attribute.array.set(values, at);
  touch(attribute, at, values.length);
}

/** Only the changed part goes to the graphics card. */
function touch(attribute: BufferAttribute, start: number, count: number): void {
  attribute.addUpdateRange(start, count);
  attribute.needsUpdate = true;
}

/** What one chunk looks like, from the worker. */
export interface Built {
  /** "col,row" */
  chunk: string;
  near: boolean;
  parts: [Look, Packed][];
}

/**
 * Everything standing on the streets around the camera, detailed close by and simple further out.
 * The worker builds the chunks; this decides which are wanted and joins them into few meshes.
 */
export class Stage {
  private readonly pages = new Map<Look, Page[]>();
  private readonly shown = new Map<string, { near: boolean; remove: (() => void)[] }>();
  private readonly arrived: Built[] = [];
  private readonly eye = new Vector3();
  private readonly near: number;
  private readonly far: number;
  private readonly wanted = new Map<string, boolean>();

  constructor(private readonly world: World) {
    [this.near, this.far] = world.tier === "phone" ? [22, 110] : [50, 280];
    // Opened later, a page would stop the picture for as long as its shaders take.
    for (const look of Object.keys(PAGE) as Look[]) this.pages.set(look, [this.page(look)]);
  }

  /** Chunks to build next, closest first; "+" marks detailed ones. */
  missing(): string[] {
    this.world.camera.getWorldPosition(this.eye);
    const { x, z } = this.eye;
    const up = Math.max(this.eye.y - this.world.terrain.heightAt(x, z) - 4, 0);
    const span = Math.ceil(this.far / CHUNK) + 1;
    const [c0, r0] = [Math.floor(x / CHUNK), Math.floor(z / CHUNK)];
    const out: [number, string][] = [];
    this.wanted.clear();
    for (let r = r0 - span; r <= r0 + span; r++) {
      for (let c = c0 - span; c <= c0 + span; c++) {
        const away = Math.hypot(Math.max(c * CHUNK - x, 0, x - (c + 1) * CHUNK), Math.max(r * CHUNK - z, 0, z - (r + 1) * CHUNK), up);
        const name = `${c},${r}`;
        const now = this.shown.get(name);
        // A little slack, so that standing on a border does not switch back and forth.
        if (away > this.far + (now ? 12 : 0)) continue;
        const near = away < this.near + (now?.near ? 10 : 0);
        this.wanted.set(name, near);
        if (now?.near !== near && !this.arrived.some((b) => b.chunk === name && b.near === near)) out.push([away, near ? `${name}+` : name]);
      }
    }
    return out.sort((a, b) => a[0] - b[0]).map(([, name]) => name);
  }

  receive(built: Built): void {
    this.arrived.push(built);
  }

  /** Puts finished chunks in place, for about `budget` milliseconds. */
  update(budget: number): void {
    const start = performance.now();
    for (const [name, { remove }] of this.shown) {
      if (this.wanted.has(name)) continue;
      for (const out of remove) out();
      this.shown.delete(name);
      if (performance.now() - start > budget) return;
    }
    while (this.arrived.length && performance.now() - start < budget) {
      const { chunk, near, parts } = this.arrived.shift()!;
      // It may have taken so long that something else is wanted by now.
      if (this.wanted.get(chunk) !== near) continue;
      for (const out of this.shown.get(chunk)?.remove ?? []) out();
      this.shown.set(chunk, { near, remove: parts.map(([look, part]) => this.put(look, part)) });
    }
  }

  private put(look: Look, part: Packed): () => void {
    const pages = this.pages.get(look) ?? [];
    this.pages.set(look, pages);
    for (const page of pages) {
      const out = page.put(part);
      if (out) return out;
    }
    const page = this.page(look, part.position.length / 3, part.index.length);
    pages.push(page);
    return page.put(part)!;
  }

  /** A new page with room for at least this much. */
  private page(look: Look, points = 0, corners = 0): Page {
    const share = this.world.tier === "phone" ? 0.5 : 1;
    const [p, c] = PAGE[look] ?? SMALL;
    const page = new Page(look, this.material(look), Math.max(p * share, points), Math.max(c * share, corners));
    this.world.scene.add(page.mesh);
    return page;
  }

  private material(look: Look): Material {
    if (look === "tinted" || look === "snow") return this.world.material(look);
    return this.world.material(`${look === "kerb" ? "concrete" : look}#vertex`);
  }
}

/** Name of a field in the mesh, or "" when the material does not read it. */
export function slot(look: Look, field: Field): string {
  if (look === "tinted") return field === "wear" ? "finish" : field;
  return field === "wear" ? "color" : field === "glow" ? "" : field;
}
