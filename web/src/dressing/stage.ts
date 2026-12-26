import { positionLocal, uv, vec3 } from "three/tsl";
import { BufferAttribute, BufferGeometry, Mesh, Vector3, type Material } from "three/webgpu";
import type { SurfaceMaterial } from "../materials";
import { FIELDS, WIDTH, type Look, type Packed } from "../streets/shape";
import { Runs, slot } from "../streets/stage";
import { shared } from "../world/shared";
import type { World } from "../world/world";
import { CHUNK, type Level } from "./maker";

/** Room for vertices and corners in one mesh, near and far. A look opens another mesh when its last one is full. */
const ROOM: Partial<Record<Look, [number, number]>> = { tinted: [60000, 160000], concrete: [24000, 60000], wood: [24000, 60000] };
const LITTLE: [number, number] = [16000, 48000];
const SHADOWLESS = new Set<Look>(["snow", "glass", "lamp"]);

/** Snow rises on seats, tables and piers with the snow on the ground; see snow.ts. */
function lifted(material: SurfaceMaterial): Material {
  const copy = material.with({});
  copy.positionNode = positionLocal.add(vec3(0, uv().x.mul(shared.snowDepth.mul(0.95).min(0.24)), 0));
  return copy;
}

/** One mesh with room for the parts of many squares. */
class Page {
  readonly mesh: Mesh;
  private readonly points: Runs;
  private readonly corners: Runs;

  constructor(private readonly look: Look, material: Material, points: number, corners: number, shadow: boolean) {
    const geometry = new BufferGeometry();
    for (const field of FIELDS) {
      const name = slot(look, field);
      if (!name) continue;
      const wide = WIDTH[field];
      geometry.setAttribute(name, new BufferAttribute(wide === 4 ? new Uint8Array(points * wide) : new Float32Array(points * wide), wide, wide === 4));
    }
    geometry.setIndex(new BufferAttribute(new Uint32Array(corners), 1));
    this.points = new Runs(points);
    this.corners = new Runs(corners);
    this.mesh = new Mesh(geometry, material);
    this.mesh.name = `dressing ${look}${shadow ? "" : " far"}`;
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.receiveShadow = true;
    this.mesh.castShadow = shadow && !SHADOWLESS.has(look);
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
      if (!name) continue;
      const attribute = geometry.getAttribute(name) as BufferAttribute;
      attribute.array.set(part[field], v * WIDTH[field]);
      touch(attribute, v * WIDTH[field], part[field].length);
    }
    const index = geometry.index!;
    const target = index.array as Uint32Array;
    for (let k = 0; k < part.index.length; k++) target[i + k] = part.index[k]! + v;
    touch(index, i, part.index.length);
    this.trim();
    return () => {
      target.fill(0, i, i + part.index.length);
      touch(index, i, part.index.length);
      this.points.give(v, count);
      this.corners.give(i, part.index.length);
      this.trim();
    };
  }

  private trim(): void {
    this.mesh.geometry.setDrawRange(0, this.corners.end);
    this.mesh.visible = this.corners.end > 0;
  }

  /** Corners in use, for the budget. */
  get used(): number {
    return this.corners.end;
  }
}

function touch(attribute: BufferAttribute, start: number, count: number): void {
  attribute.addUpdateRange(start, count);
  attribute.needsUpdate = true;
}

export interface Built {
  chunk: string;
  level: Level;
  parts: [Look, Packed][];
}

/** Shows squares around the camera: all details close by, plain shapes further out, and only tall things far away. */
export class Stage {
  private readonly pages = new Map<string, Page[]>();
  private readonly shown = new Map<string, { level: Level; remove: (() => void)[] }>();
  private readonly arrived: Built[] = [];
  private readonly wanted = new Map<string, Level>();
  private readonly eye = new Vector3();
  private readonly reach: [near: number, shaded: number, middle: number, far: number];
  private readonly snow: Mesh[] = [];

  constructor(private readonly world: World, private readonly chunks: Set<string>, private readonly tall: Set<string>, private readonly show: (mesh: Mesh) => void) {
    this.reach = world.tier === "phone" ? [6, 0, 45, 130] : [14, 42, 88, 330];
  }

  /** Squares to build next, closest first, as "col,row,level". */
  missing(): string[] {
    this.world.camera.getWorldPosition(this.eye);
    const { x, z } = this.eye;
    const up = Math.max(this.eye.y - this.world.terrain.heightAt(x, z) - 4, 0);
    const [near, shaded, middle, far] = this.reach;
    const out: [number, string][] = [];
    this.wanted.clear();
    for (const name of this.chunks) {
      const comma = name.indexOf(",");
      const [left, top] = [Number(name.slice(0, comma)) * CHUNK, Number(name.slice(comma + 1)) * CHUNK];
      const away = Math.hypot(Math.max(left - x, 0, x - left - CHUNK), Math.max(top - z, 0, z - top - CHUNK), up);
      const now = this.shown.get(name);
      // A little slack, so that standing on a border does not switch back and forth.
      const slack = (level: Level) => (now && now.level >= level ? 6 : 0);
      const level = away < near + slack(3) ? 3 : away < shaded + slack(2) ? 2 : away < middle + slack(1) ? 1 : 0;
      if (level === 0 && (away > far + (now ? 10 : 0) || !this.tall.has(name))) continue;
      this.wanted.set(name, level);
      if (now?.level !== level && !this.arrived.some((b) => b.chunk === name && b.level === level)) out.push([away, `${name},${level}`]);
    }
    return out.sort((a, b) => a[0] - b[0]).map(([, name]) => name);
  }

  receive(built: Built): void {
    this.arrived.push(built);
  }

  /** Puts finished squares in place, for about `budget` milliseconds. */
  update(budget: number): void {
    const start = performance.now();
    for (const [name, { remove }] of this.shown) {
      if (this.wanted.has(name)) continue;
      for (const out of remove) out();
      this.shown.delete(name);
      if (performance.now() - start > budget) return;
    }
    while (this.arrived.length && performance.now() - start < budget) {
      const { chunk, level, parts } = this.arrived.shift()!;
      if (this.wanted.get(chunk) !== level) continue;
      for (const out of this.shown.get(chunk)?.remove ?? []) out();
      this.shown.set(chunk, { level, remove: parts.map(([look, part]) => this.put(look, part, level > 1)) });
    }
    const lying = shared.snowDepth.value > 0.008;
    for (const mesh of this.snow) mesh.visible = lying && mesh.geometry.drawRange.count > 0;
  }

  private put(look: Look, part: Packed, shadow: boolean): () => void {
    const key = `${look}${shadow}`;
    let pages = this.pages.get(key);
    if (!pages) this.pages.set(key, (pages = []));
    for (const page of pages) {
      const out = page.put(part);
      if (out) return out;
    }
    const [points, corners] = ROOM[look] ?? LITTLE;
    const share = this.world.tier === "phone" ? 0.4 : 1;
    const page = new Page(look, this.material(look), Math.max(Math.round(points * share), part.position.length / 3), Math.max(Math.round(corners * share), part.index.length), shadow);
    pages.push(page);
    if (look === "snow") this.snow.push(page.mesh);
    this.show(page.mesh);
    return page.put(part)!;
  }

  private readonly own = new Map<Look, Material>();
  private material(look: Look): Material {
    let material = this.own.get(look);
    if (!material) {
      material = look === "snow" ? lifted(this.world.material("snow") as SurfaceMaterial) : look === "tinted" ? this.world.material("tinted") : this.world.material(`${look}#vertex`);
      this.own.set(look, material);
    }
    return material;
  }

  /** Draws and triangles of everything shown, without shadows. */
  cost(): { draws: number; triangles: number } {
    let [draws, corners] = [0, 0];
    for (const page of [...this.pages.values()].flat()) {
      if (!page.mesh.visible) continue;
      draws++;
      corners += page.used;
    }
    return { draws, triangles: Math.round(corners / 3) };
  }
}
