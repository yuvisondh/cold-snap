import { BufferAttribute, InstancedBufferAttribute, InstancedBufferGeometry, Mesh } from "three/webgpu";
import { attribute, cos, float, Fn, fract, int, length, mix, normalLocal, normalize, select, sin, smoothstep, varyingProperty, vec2, vec3, vec4, vertexIndex } from "three/tsl";
import type { SurfaceMaterial } from "../materials";
import { seeded } from "../world/random";
import { shared } from "../world/shared";
import type { World } from "../world/world";
import type { Planted } from "./areas";
import type { Plant } from "./place";
import { settle, viewer, type Library, type V2, type V3, type V4 } from "./plants";

const CELL = 4;
/** Beyond `full` metres only every third piece is drawn, larger. */
const LIMITS = { laptop: { tries: 1000, reach: 24, full: 9, room: 36000 }, phone: { tries: 260, reach: 10, full: 4, room: 5000 } };

/** Share of the leaves on the ground: few in summer, most in autumn, and a brown rest until spring. */
export const lying = (autumn: number, leaves: number): number => Math.max(autumn * ((1 - leaves) * 0.55 + 0.55), (1 - leaves) * 0.4, 0.05);

/** What lies under trees. */
const LEAF = 0;
const TWIG = 1;
const CONE = 2;
const BARK = 3;

/** What lies in one cell: x, y, z, size and turn, thing, kind of tree, random of every piece. */
interface Cell {
  spot: Float32Array;
  sort: Float32Array;
}

/** Fallen leaves, twigs and cones around the viewer, under their trees and swept together along curbs and walls, and chips of bark in the beds. */
export class Litter {
  readonly mesh: Mesh;
  private readonly geometry = new InstancedBufferGeometry();
  private readonly data: InstancedBufferAttribute[];
  private readonly trees = new Map<string, Plant[]>();
  private readonly cells = new Map<string, Cell>();
  private at = "";
  /** Cells around the viewer that are not made yet, the nearest first, and the one being made. */
  private waiting: [i: number, j: number][] = [];
  private making: { name: string; work: Generator<undefined, Cell> } | null = null;
  /** Puts what lies around the viewer into the list, as seen from where the current cell was entered. */
  private list = () => {};

  constructor(private readonly world: World, library: Library, plants: Plant[], private readonly planted: Planted) {
    const { room, reach } = LIMITS[world.tier];
    for (const p of plants) {
      if (p.trunk === 0) continue;
      const key = `${Math.floor(p.x / 8)},${Math.floor(p.z / 8)}`;
      const list = this.trees.get(key);
      if (list) list.push(p);
      else this.trees.set(key, [p]);
    }
    this.geometry.setIndex([0, 1, 2, 1, 3, 2]);
    const blank = new BufferAttribute(new Float32Array(12), 3);
    this.geometry.setAttribute("position", blank);
    this.geometry.setAttribute("normal", blank);
    this.data = ["spot", "sort"].map((name) => {
      const buffer = new InstancedBufferAttribute(new Float32Array(room * 4), 4);
      this.geometry.setAttribute(name, buffer);
      return buffer;
    });
    this.geometry.instanceCount = 0;
    const parts = litterParts(library, reach);
    const material = (world.material("leaf") as SurfaceMaterial).with(parts);
    material.positionNode = parts.position;
    this.mesh = new Mesh(this.geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.mesh.name = "litter";
  }

  /** Stops making far cells when the clock says `until`, and goes on in the next frame. */
  update(until: number): void {
    const { reach, room, full } = LIMITS[this.world.tier];
    const eye = viewer.value;
    const [ci, cj] = [Math.floor(eye.x / CELL), Math.floor(eye.z / CELL)];
    // Leaves that do not lie there in this season are left out of the list, a few percent at a time.
    const { autumn, leaves } = shared;
    const fallen = Math.ceil(lying(autumn.value, leaves.value) * 20) / 20;
    const key = `${ci},${cj},${fallen}`;
    this.mesh.visible = eye.y - this.world.heightAt(eye.x, eye.z) < reach && this.geometry.instanceCount > 0;
    const away = ([i, j]: [number, number]) => Math.hypot((i + 0.5) * CELL - eye.x, (j + 0.5) * CELL - eye.z);
    if (key !== this.at) {
      this.at = key;
      const n = Math.ceil(reach / CELL);
      const around: [number, number][] = [];
      for (let i = ci - n; i <= ci + n; i++) for (let j = cj - n; j <= cj + n; j++) around.push([i, j]);
      const wanted = new Set(around.map(String));
      for (const name of this.cells.keys()) if (!wanted.has(name)) this.cells.delete(name);
      this.waiting = around.filter((c) => !this.cells.has(String(c))).sort((a, b) => away(a) - away(b));
      const near = around.map((c) => away(c) < full + CELL);
      this.list = () => this.show(around, near, fallen, room);
      if (!this.waiting.length) this.list();
    }
    let news = false;
    while (this.waiting.length) {
      const next = this.waiting[0]!;
      const name = String(next);
      if (this.making?.name !== name) this.making = { name, work: this.scatter(...next) };
      // Pieces have no size yet where the reach ends, so those cells have time. After a jump the closer ones have none.
      const close = away(next) < reach * 0.75 + CELL / 2;
      let step = this.making.work.next();
      while (!step.done && (close || performance.now() < until)) step = this.making.work.next();
      if (!step.done) break;
      this.cells.set(name, step.value);
      this.waiting.shift();
      news ||= close || !this.waiting.length;
      if (!close && performance.now() >= until) break;
    }
    if (news) this.list();
  }

  private show(around: [number, number][], near: boolean[], fallen: number, room: number): void {
    const [spot, sort] = this.data.map((d) => d.array as Float32Array) as [Float32Array, Float32Array];
    let count = 0;
    around.forEach((c, n) => {
      const cell = this.cells.get(String(c));
      if (!cell) return;
      let pieces = 0;
      while (pieces * 4 < cell.sort.length && cell.sort[pieces * 4 + 3]! <= fallen) pieces++;
      if (near[n]) {
        pieces = Math.min(pieces, room - count);
        spot.set(cell.spot.subarray(0, pieces * 4), count * 4);
        sort.set(cell.sort.subarray(0, pieces * 4), count * 4);
        count += pieces;
        return;
      }
      for (let k = 0; k < pieces && count < room; k += 3, count++) {
        for (let v = 0; v < 4; v++) {
          spot[count * 4 + v] = cell.spot[k * 4 + v]! * (v === 3 ? 1.6 : 1);
          sort[count * 4 + v] = cell.sort[k * 4 + v]!;
        }
      }
    });
    this.geometry.instanceCount = count;
    for (const buffer of this.data) {
      buffer.clearUpdateRanges();
      buffer.addUpdateRange(0, count * 4);
      buffer.needsUpdate = count > 0;
    }
  }

  /**
   * Everything lying in one cell. What lies there all year comes first, with a negative random number, then the leaves by
   * theirs. It yields every fifty tries, so the work can go on in a later frame.
   */
  private *scatter(i: number, j: number): Generator<undefined, Cell> {
    const { ground, heightAt, tier } = this.world;
    const random = seeded(i * 7919 + j * 104729 + 17);
    const [tx, tz] = [Math.floor((i * CELL) / 8), Math.floor((j * CELL) / 8)];
    const near: Plant[] = [];
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) near.push(...(this.trees.get(`${tx + a},${tz + b}`) ?? []));
    const bed = [0, 0.5, 1].some((a) => [0, 0.5, 1].some((b) => this.planted.bark((i + a) * CELL, (j + b) * CELL)));
    if (!near.length && !bed) return { spot: new Float32Array(0), sort: new Float32Array(0) };
    const always: number[] = [];
    const leaves: number[][] = [];
    for (let k = 0; k < LIMITS[tier].tries; k++) {
      if (k % 50 === 49) yield;
      let x = (i + random()) * CELL;
      let z = (j + random()) * CELL;
      const [pick, luck, turn] = [random(), random(), random() * 6.283];
      if (bed && luck < 0.8 && this.planted.bark(x, z)) {
        always.push(x, heightAt(x, z) + 0.004 + random() * 0.016, z, 0.025 + random() * 0.06, turn, BARK, 0, -pick);
        continue;
      }
      // The tree whose crown is closest overhead.
      let tree: Plant | undefined;
      let under = 0;
      for (const t of near) {
        const here = 1 - Math.hypot(x - t.x, z - t.z) / (t.spread * 1.7 + 1);
        if (here > under) (under = here), (tree = t);
      }
      if (!tree) continue;
      const kind = ground.kindAt(x, z);
      if (kind === "building" || kind === "water") continue;
      // Wind carries leaves until something stops them: a wall, or the curb at the side of a road.
      let stopped = false;
      for (const [dx, dz] of [[0.45, 0], [-0.45, 0], [0, 0.45], [0, -0.45]] as const) {
        const there = ground.kindAt(x + dx, z + dz);
        if (there !== "building" && (kind !== "road" || there === "road")) continue;
        stopped = true;
        x += dx * 0.35 * random();
        z += dz * 0.35 * random();
      }
      const chance = tree.evergreen ? under * 0.12 : (0.012 + 0.75 * under ** 1.5) * (kind === "grass" ? 1 : 0.35) + (stopped ? 0.4 : 0);
      if (pick > chance) continue;
      const thing = tree.evergreen ? (luck < 0.45 ? CONE : TWIG) : luck < 0.05 ? TWIG : LEAF;
      const size = thing === TWIG ? 0.1 + random() * 0.28 : thing === CONE ? 0.05 + random() * 0.035 : 0.05 + random() * 0.045;
      // On a lawn leaves rest on the blades, twigs and cones sink between them.
      const rest = kind === "grass" && thing === LEAF ? 0.025 + random() * 0.04 : 0;
      const piece = [x, heightAt(x, z) + 0.006 + rest + (stopped ? random() * 0.02 : 0), z, size, turn, thing, tree.kind];
      if (thing === LEAF) leaves.push([...piece, random()]);
      else always.push(...piece, -random());
    }
    const all = [...always, ...leaves.sort((a, b) => a[7]! - b[7]!).flat()];
    return { spot: Float32Array.from(all.filter((_, n) => n % 8 < 4)), sort: Float32Array.from(all.filter((_, n) => n % 8 > 3)) };
  }
}

function litterParts(library: Library, reach: number): { position: V3; uv: V2; tint: V3; autumn: V3; wear: V4; leaf: V4 } {
  const spot = attribute<"vec4">("spot", "vec4");
  const sort = attribute<"vec4">("sort", "vec4");
  const corner = int(vertexIndex);
  const uv = varyingProperty("vec2", "vLitterUv");
  const tint = varyingProperty("vec3", "vLitterTint");
  const position = Fn(() => {
    const isLeaf = sort.y.lessThan(0.5);
    const isBark = sort.y.greaterThan(2.5);
    const isCone = sort.y.greaterThan(1.5).and(isBark.not());
    // A kite: stem, two sides that curl up, tip.
    const side = select(corner.equal(1), float(-1), select(corner.equal(2), float(1), float(0)));
    const along = select(corner.equal(0), float(0), select(corner.equal(3), float(1), float(0.42)));
    const luck = sort.w.abs();
    const size = spot.w.mul(smoothstep(reach, reach * 0.75, length(viewer.sub(spot.xyz))));
    const wide = size.mul(select(isLeaf, float(0.36), select(isCone, float(0.24), select(isBark, fract(luck.mul(19)).mul(0.16).add(0.12), float(0.02)))));
    const way = vec3(cos(sort.x), 0, sin(sort.x));
    const over = vec3(sin(sort.x).negate(), 0, cos(sort.x));
    const curl = select(isLeaf, fract(luck.mul(17)).mul(0.2).add(0.04), float(0));
    const tip = along.mul(fract(luck.mul(29)).sub(0.3)).mul(select(isLeaf, float(0.14), float(0.05))).max(0);
    const lift = side.abs().mul(curl).add(tip).add(select(isCone, along.mul(along.oneMinus()).mul(1.6), float(0)));
    normalLocal.assign(normalize(vec3(0, 1, 0).add(over.mul(side.mul(select(isCone, float(1), curl.negate()))))));
    uv.assign(vec2(side, along));
    const fresh = library.kind(int(sort.z).mul(4).add(3)).rgb;
    const brown = mix(vec3(0.21, 0.125, 0.06), vec3(0.36, 0.25, 0.13), fract(luck.mul(53)));
    const old = shared.leaves.oneMinus().mul(0.75).add(fract(luck.mul(71)).mul(0.5)).clamp(0, 1);
    const chip = mix(vec3(0.075, 0.04, 0.026), vec3(0.2, 0.1, 0.055), fract(luck.mul(61)));
    const colour = select(isLeaf, mix(fresh, brown, old), select(isCone, vec3(0.16, 0.095, 0.05), select(isBark, chip, vec3(0.09, 0.07, 0.055))));
    tint.assign(colour.mul(fract(luck.mul(37)).mul(0.5).add(0.75)));
    return settle(spot.xyz.add(way.mul(along.sub(0.5).mul(size))).add(over.mul(side.mul(wide))).add(vec3(0, lift.mul(size), 0)));
  })();
  // As wood to the leaf surface: dry leaves let no light through and never turn green again.
  return { position, uv, tint, autumn: tint, wear: vec4(1, 0, 0, 0.5), leaf: vec4(0.5, 0.05, 0.8, 1) };
}
