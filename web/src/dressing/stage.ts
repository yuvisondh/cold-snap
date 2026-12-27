import { positionLocal, uv, vec3 } from "three/tsl";
import { BufferAttribute, BufferGeometry, Mesh, Vector3, type Material } from "three/webgpu";
import type { SurfaceMaterial } from "../materials";
import { FIELDS, WIDTH, type Look, type Packed } from "../streets/shape";
import { Runs, slot } from "../streets/stage";
import { shared } from "../world/shared";
import type { World } from "../world/world";
import { CHUNK, REACH, type Level, type Plan } from "./maker";
import type { Season } from "./season";

/** Room for vertices and corners in one mesh, near and far. A look opens another mesh when its last one is full. */
const ROOM: Partial<Record<Look, [number, number]>> = { tinted: [60000, 160000], concrete: [24000, 60000], wood: [24000, 60000] };
const LITTLE: [number, number] = [16000, 48000];
const SHADOWLESS = new Set<Look>(["snow", "glass", "lamp", "paint"]);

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

  /** At least one triangle, without an area when the page is empty, so that the first picture prepares buffers and shaders. */
  private trim(): void {
    this.mesh.geometry.setDrawRange(0, Math.max(this.corners.end, 3));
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
  /** What was asked for: "col,row,level,season", without a season where nothing changes. */
  wish: string;
  parts: [Look, Packed][];
}

/** Shows squares around the camera: all details close by, plain shapes further out, and only tall things far away. */
export class Stage {
  private readonly pages = new Map<string, Page[]>();
  private readonly shown = new Map<string, { level: Level; wish: string; remove: (() => void)[] }>();
  private readonly arrived: Built[] = [];
  /** The version of every square that should stand now. */
  private readonly wanted = new Map<string, string>();
  private readonly eye = new Vector3();
  private readonly reach: readonly [near: number, shaded: number, middle: number, far: number];
  /** Metres across one square. */
  private readonly size: number;
  private readonly own = new Map<Look, Material>();

  /** Squares with anything in them, and with anything tall; empty until the worker has placed it all. */
  private chunks: Iterable<string> = [];
  private tall: ReadonlySet<string> = new Set();
  private changing: ReadonlySet<string> = new Set();
  season: Season = "summer";

  constructor(private readonly world: World, private readonly show: (mesh: Mesh) => void) {
    this.reach = REACH[world.tier];
    this.size = CHUNK[world.tier];
    // Opened later, a page would stop the picture for as long as its shaders take.
    for (const look of ["tinted", "concrete", "wood"] as const) for (const shadow of [true, false]) this.open(look, shadow);
    this.open("snow", true);
    this.open("fence", true);
  }

  place({ chunks, tall, changing }: Plan): void {
    this.chunks = chunks;
    this.tall = new Set(tall);
    this.changing = new Set(changing);
  }

  /** Squares to build next, closest first, as "col,row,level,season". */
  missing(): string[] {
    this.world.camera.getWorldPosition(this.eye);
    const { x, z } = this.eye;
    const up = Math.max(this.eye.y - this.world.terrain.heightAt(x, z) - 4, 0);
    const [near, shaded, middle, far] = this.reach;
    const { size } = this;
    const out: [number, string][] = [];
    this.wanted.clear();
    for (const name of this.chunks) {
      const comma = name.indexOf(",");
      const [left, top] = [Number(name.slice(0, comma)) * size, Number(name.slice(comma + 1)) * size];
      const away = Math.hypot(Math.max(left - x, 0, x - left - size), Math.max(top - z, 0, z - top - size), up);
      const now = this.shown.get(name);
      // A little slack, so that standing on a border does not switch back and forth.
      const slack = (level: Level) => (now && now.level >= level ? 6 : 0);
      const level = away < near + slack(3) ? 3 : away < shaded + slack(2) ? 2 : away < middle + slack(1) ? 1 : 0;
      if (level === 0 && (away > far + (now ? 10 : 0) || !this.tall.has(name))) continue;
      const wish = `${name},${level},${this.changing.has(name) ? this.season : ""}`;
      this.wanted.set(name, wish);
      if (now?.wish !== wish && !this.arrived.some((b) => b.wish === wish)) out.push([away, wish]);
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
      const { wish, parts } = this.arrived.shift()!;
      const [col, row, n] = wish.split(",") as [string, string, string];
      const [name, level] = [`${col},${row}`, Number(n) as Level];
      if (this.wanted.get(name) !== wish) continue;
      for (const out of this.shown.get(name)?.remove ?? []) out();
      this.shown.set(name, { level, wish, remove: parts.map(([look, part]) => this.put(look, part, level > 1)) });
    }
    // Empty pages are only drawn until the first square arrives, by when their shaders are ready.
    const ready = this.shown.size > 0;
    const snow = shared.snowDepth.value;
    for (const [key, pages] of this.pages) {
      // Snow this deep has covered painted lines by its look alone; drawn any longer, they show as dark bands.
      const out = key.startsWith("snow") ? snow > 0.008 : !key.startsWith("paint") || snow < 0.03;
      for (const page of pages) page.mesh.visible = out && !(ready && page.used === 0);
    }
  }

  private put(look: Look, part: Packed, shadow: boolean): () => void {
    for (const page of this.pages.get(`${look}${shadow && !SHADOWLESS.has(look)}`) ?? []) {
      const out = page.put(part);
      if (out) return out;
    }
    return this.open(look, shadow, part.position.length / 3, part.index.length).put(part)!;
  }

  /** A new page with room for at least this much. */
  private open(look: Look, shadow: boolean, least = 0, corners = 0): Page {
    shadow &&= !SHADOWLESS.has(look);
    const [p, c] = ROOM[look] ?? LITTLE;
    const share = this.world.tier === "phone" ? 0.4 : 1;
    const page = new Page(look, this.material(look), Math.max(Math.round(p * share), least), Math.max(Math.round(c * share), corners), shadow);
    const key = `${look}${shadow}`;
    this.pages.set(key, [...(this.pages.get(key) ?? []), page]);
    this.show(page.mesh);
    return page;
  }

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
