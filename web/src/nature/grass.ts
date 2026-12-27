import {
  BufferAttribute, DataTexture, FloatType, Frustum, InstancedBufferAttribute, InstancedBufferGeometry, Matrix4, Mesh, NearestFilter, RGBAFormat, Sphere,
  Vector3, type Object3D,
} from "three/webgpu";
import {
  attribute, cos, float, floor, Fn, fract, int, ivec2, length, max, min, mix, normalLocal, normalize, select, sin, smoothstep, textureLoad, time, varyingProperty, vec2, vec3,
  vec4, vertexIndex,
} from "three/tsl";
import type { SurfaceMaterial } from "../materials";
import { shared } from "../world/shared";
import { CAMPUS, type World } from "../world/world";
import type { Planted } from "./areas";
import type { Plant } from "./place";
import { airy, before, settle, viewer, type F, type I, type V2, type V3, type V4 } from "./plants";

/** Metres of one patch of blades, and of one cell of the map that says what grows where. */
const PATCH = 2;
const CELL = 0.5;

const LIMITS = {
  /** `blades` in a full patch; full near the viewer, thinner from `full` metres on, gone at `reach`. */
  laptop: { blades: 4800, full: 3.8, bent: 4.5, reach: 30, map: 128, steps: 4 },
  phone: { blades: 1500, full: 2, bent: 0, reach: 12, map: 64, steps: 2 },
};

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};
const lattice = (i: number, j: number, seed: number) => {
  let h = Math.imul(i, 374761393) + Math.imul(j, 668265263) + Math.imul(seed, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
/** Smooth random value 0 to 1 that changes over about `size` metres. */
export function patchy(x: number, z: number, size: number, seed: number): number {
  const [u, v] = [x / size, z / size];
  const [i, j] = [Math.floor(u), Math.floor(v)];
  const [a, b] = [smooth(0, 1, u - i), smooth(0, 1, v - j)];
  const top = lattice(i, j, seed) * (1 - a) + lattice(i + 1, j, seed) * a;
  return top * (1 - b) + (lattice(i, j + 1, seed) * (1 - a) + lattice(i + 1, j + 1, seed) * a) * b;
}

const AROUND = Array.from({ length: 8 }, (_, i) => [Math.cos((i * Math.PI) / 4), Math.sin((i * Math.PI) / 4)] as const);

/** Whatever grass grows round: a trunk, a shrub or, without a trunk too, a boulder. */
export type Standing = Pick<Plant, "x" | "z" | "spread" | "trunk" | "evergreen">;

/** What grows at a point: how dense (0 to 1), how long in metres, and how wild (0 mown, 1 left alone, 2 the tufted
 * grass of Swann Mall, which turns to straw). Photos taken after 2022 show every lawn mown, that one too. */
export function growth(
  world: Pick<World, "ground">, near: Standing[], x: number, z: number, planted?: Pick<Planted, "long" | "bark" | "firm">,
): { density: number; long: number; wild: number } {
  const kind = world.ground.kindAt(x, z);
  // Beyond the campus the ground map knows no roads and calls everything grass.
  if (x < CAMPUS.minX || x > CAMPUS.maxX || z < CAMPUS.minZ || z > CAMPUS.maxZ) return { density: 0, long: 0, wild: 0 };
  if (kind === "building" || kind === "road" || kind === "water") return { density: 0, long: 0, wild: 0 };
  if (planted?.firm(x, z)) return { density: 0, long: 0, wild: 0 };
  let edge = 4;
  let wall = 4;
  for (const r of [0.5, 1, 2]) {
    for (const [cx, cz] of AROUND) {
      const there = world.ground.kindAt(x + cx * r, z + cz * r);
      if (there === "building") wall = Math.min(wall, r);
      else if (there !== "grass") edge = Math.min(edge, r);
    }
  }
  if (kind !== "grass") {
    // Weeds find the crack where paving meets a wall, a few short clumps along each, and now and then one in the open.
    const lucky = patchy(x, z, 1.7, 3);
    const crack = AROUND.some(([cx, cz]) => world.ground.kindAt(x + cx * 0.2, z + cz * 0.2) === "building");
    if (crack && patchy(x, z, 0.7, 12) > 0.84) return { density: 0.1, long: 0.13, wild: 0.6 };
    return lucky > 0.9 && patchy(x, z, 9, 4) > 0.55 ? { density: 0.02, long: 0.07, wild: 0.4 } : { density: 0, long: 0, wild: 0 };
  }
  if (planted?.bark(x, z)) return { density: patchy(x, z, 1.3, 7) > 0.88 ? 0.03 : 0, long: 0.08, wild: 0.4 };
  const tufted = (planted?.long(x, z) ?? 0) > 0;
  let wild = 0;
  // Mowers do not reach walls and trunks.
  if (wall <= 0.5) wild = Math.max(wild, 0.35 + 0.4 * patchy(x, z, 2.3, 2));
  // Where nobody has trimmed for a while, tufts hang over the edge of the paving.
  if (edge <= 0.5) wild = Math.max(wild, 0.62 * smooth(0.55, 0.75, patchy(x, z, 1.4, 8)) * smooth(0.35, 0.6, patchy(x, z, 17, 9)));
  // People cut corners: thin, short grass beside paths.
  let density = (edge <= 0.5 ? 0.5 : edge <= 1 ? 0.8 : 1) * (0.55 + 0.45 * smooth(0.25, 0.6, patchy(x, z, 3.1, 5)));
  for (const p of near) {
    const away = Math.hypot(x - p.x, z - p.z);
    if (p.trunk > 0) {
      // Little grows in the needles under a spruce.
      if (p.evergreen && away < p.spread * 0.95) density *= 0.14 + 0.5 * smooth(0.6, 0.95, away / p.spread);
      else if (away < p.trunk + 0.55) wild = Math.max(wild, 0.55);
    } else if (away < p.spread + 0.25) {
      density *= 0.45;
      wild = Math.max(wild, 0.6);
    }
  }
  return { density, long: (0.05 + 0.1 * wild ** 1.5) + (tufted ? 0.03 : 0.022) * patchy(x, z, 1.9, 6), wild: tufted ? 2 : wild };
}

/** Grass longer than this, in metres, has stalks with seeds, which stand this much higher. */
const TUFT = 0.1;
const STALK = 1.5;
/** Height of the longest blade or stalk that `bladeParts` makes of a value of `growth`. */
export const tallest = (long: number) => long * 1.25 * 1.35 * (long > TUFT ? STALK : 1);

/** Blades of grass near the viewer, taken from a small map that moves along. */
export class Grass {
  readonly objects: Object3D[];
  private readonly map: DataTexture;
  private readonly data: Float32Array;
  private readonly size: number;
  private at = { i: NaN, j: NaN };
  /** Cells of the map still to be filled in, the nearest last. */
  private waiting: [i: number, j: number][] = [];
  private readonly plants = new Map<string, Standing[]>();
  private readonly layers: { blades: number; count: number; geometry: InstancedBufferGeometry; patches: InstancedBufferAttribute; mesh: Mesh }[] = [];
  private readonly frustum = new Frustum();
  private readonly matrix = new Matrix4();
  private readonly ball = new Sphere(new Vector3(), 1.7);

  constructor(private readonly world: World, plants: Standing[], private readonly planted: Planted) {
    const { map, blades, steps, bent } = LIMITS[world.tier];
    this.size = map;
    this.data = new Float32Array(map * map * 4);
    this.map = new DataTexture(this.data, map, map, RGBAFormat, FloatType);
    this.map.minFilter = this.map.magFilter = NearestFilter;
    for (const p of plants) this.stand(p);
    const add = (count: number, room: number, corners: 3 | 5) => {
      const geometry = new InstancedBufferGeometry();
      const index = new Uint32Array(count * (corners === 5 ? 9 : 3));
      // Corner 0 is on the right as the viewer sees it. The other way round the blades show their backs and are lit from below.
      const order = corners === 5 ? [1, 0, 2, 1, 2, 3, 3, 2, 4] : [1, 0, 2];
      for (let b = 0; b < count; b++) index.set(order.map((c) => c + b * corners), b * order.length);
      geometry.setIndex(new BufferAttribute(index, 1));
      const blank = new BufferAttribute(new Float32Array(count * corners * 3), 3);
      geometry.setAttribute("position", blank);
      geometry.setAttribute("normal", blank);
      const patches = new InstancedBufferAttribute(new Float32Array(room * 4), 4);
      geometry.setAttribute("sod", patches);
      geometry.instanceCount = 0;
      const parts = bladeParts(this.map, map, blades, corners, LIMITS[world.tier].reach);
      const material = airy(world, (world.material("grass") as SurfaceMaterial).with(parts), 0.4);
      material.positionNode = parts.position;
      const mesh = new Mesh(geometry, material);
      mesh.frustumCulled = false;
      mesh.receiveShadow = true;
      this.layers.push({ blades: count, count: 0, geometry, patches, mesh });
    };
    if (bent) add(blades, 24, 5);
    for (let i = 0; i < steps; i++) add(Math.round(blades / 2.2 ** i), 60 * 2 ** i, 3);
    this.objects = this.layers.map((l) => l.mesh);
    for (const mesh of this.objects) mesh.name = "grass";
  }

  private stand(p: Standing): void {
    const key = `${Math.floor(p.x / 8)},${Math.floor(p.z / 8)}`;
    const list = this.plants.get(key);
    if (list) list.push(p);
    else this.plants.set(key, [p]);
  }

  /** Whether part of the map still has to be filled in. */
  get settling(): boolean {
    return this.waiting.length > 0;
  }

  /** Stops filling in the far edge of the map when the clock says `until`, and goes on in the next frame. */
  update(until: number): void {
    // Lamps and signs are placed after the grass was made. Mowers go round them as well.
    if (Number.isNaN(this.at.i)) {
      const lamps = this.world.posts.filter(([x, z]) => !this.around(x, z).some((p) => p.x === x && p.z === z));
      for (const [x, z, trunk] of lamps) this.stand({ x, z, trunk, spread: 0, evergreen: false });
      this.near.clear();
    }
    const { camera, tier } = this.world;
    const { blades, full, bent, reach } = LIMITS[tier];
    const eye = viewer.value;
    this.follow(eye.x, eye.z, until);
    this.frustum.setFromProjectionMatrix(this.matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), camera.coordinateSystem);
    for (const layer of this.layers) layer.count = 0;
    const height = this.look(eye.x, eye.z)[0]!;
    const buried = shared.snowDepth.value;
    if (eye.y - height < reach) {
      const [ci, cj] = [Math.floor(eye.x / PATCH), Math.floor(eye.z / PATCH)];
      const n = Math.ceil(reach / PATCH);
      for (let i = -n; i <= n; i++) {
        for (let j = -n; j <= n; j++) {
          const [x, z] = [(ci + i) * PATCH, (cj + j) * PATCH];
          const ground = this.look(x + PATCH / 2, z + PATCH / 2)[0]!;
          const away = Math.hypot(x + PATCH / 2 - eye.x, z + PATCH / 2 - eye.z, eye.y - ground - 1.6);
          if (away > reach + 1) continue;
          this.ball.center.set(x + PATCH / 2, ground, z + PATCH / 2);
          if (!this.frustum.intersectsSphere(this.ball)) continue;
          let thick = 0;
          let long = 0;
          for (let a = 0; a < 4; a++) {
            for (let b = 0; b < 4; b++) {
              const cell = this.look(x + a * CELL + 0.01, z + b * CELL + 0.01);
              thick = Math.max(thick, cell[1]!);
              long = Math.max(long, cell[2]!);
            }
          }
          if (thick === 0 || long * 2 < buried) continue;
          const share = Math.min(1, (full / Math.max(away - 1, 0.1)) ** 1.45);
          // Blades of a lawn are too short to show a bend.
          this.put(x, z, share, away < bent && long > TUFT, blades);
        }
      }
    }
    for (const { geometry, patches, count, mesh } of this.layers) {
      geometry.instanceCount = count;
      mesh.visible = count > 0;
      patches.clearUpdateRanges();
      patches.addUpdateRange(0, count * 4);
      patches.needsUpdate = count > 0;
    }
  }

  private put(x: number, z: number, share: number, bend: boolean, blades: number): void {
    const [first, ...rest] = this.layers;
    let layer = bend ? first! : rest[0] ?? first!;
    if (!bend) for (const l of LIMITS[this.world.tier].bent ? rest : this.layers) if (l.blades >= share * blades) layer = l;
    if (layer.count === layer.patches.count) return;
    layer.patches.setXYZW(layer.count++, x, z, Math.min(share, layer.blades / blades), share ** -0.62);
  }

  /** Height, density, length and wildness stored for a point inside the map. */
  private look(x: number, z: number): Float32Array {
    const mask = this.size - 1;
    const at = ((Math.floor(z / CELL) & mask) * this.size + (Math.floor(x / CELL) & mask)) * 4;
    return this.data.subarray(at, at + 4);
  }

  /** Fills in the cells that came into the map since the last look. The map wraps round, so the rest stays put. */
  private follow(x: number, z: number, until: number): void {
    const step = 4;
    // The nearest step: so new cells are as far away as they can be, whichever way the viewer goes.
    const [i, j] = [Math.round(x / CELL / step) * step, Math.round(z / CELL / step) * step];
    const away = ([a, b]: [number, number]) => Math.hypot((a + 0.5) * CELL - x, (b + 0.5) * CELL - z);
    if (i !== this.at.i || j !== this.at.j) {
      const half = this.size / 2;
      const inside = (map: { i: number; j: number }, a: number, b: number) => a >= map.i - half && a < map.i + half && b >= map.j - half && b < map.j + half;
      const old = this.at;
      this.at = { i, j };
      this.waiting = this.waiting.filter(([a, b]) => inside(this.at, a, b));
      for (let b = j - half; b < j + half; b++) for (let a = i - half; a < i + half; a++) if (!inside(old, a, b)) this.waiting.push([a, b]);
      const far = new Map(this.waiting.map((cell) => [cell, away(cell)]));
      this.waiting.sort((p, q) => far.get(q)! - far.get(p)!);
      this.near.clear();
    }
    const { reach } = LIMITS[this.world.tier];
    let close = false;
    while (this.waiting.length) {
      const cell = this.waiting.at(-1)!;
      // Blades have no length yet where the map ends, so those cells have time. After a jump the closer ones have none.
      if (away(cell) < reach - 1) close = true;
      else if (performance.now() >= until) break;
      this.waiting.pop();
      const [px, pz] = [(cell[0] + 0.5) * CELL, (cell[1] + 0.5) * CELL];
      const { density, long, wild } = growth(this.world, this.around(px, pz), px, pz, this.planted);
      const mask = this.size - 1;
      this.data.set([this.world.heightAt(px, pz), density, long, wild], ((cell[1] & mask) * this.size + (cell[0] & mask)) * 4);
      if (!this.waiting.length) close = true;
    }
    if (close) this.map.needsUpdate = true;
  }

  private readonly near = new Map<string, Standing[]>();
  /** Plants that may stand within a few metres. */
  private around(x: number, z: number): Standing[] {
    const [i, j] = [Math.floor(x / 8), Math.floor(z / 8)];
    const key = `${i},${j}`;
    let list = this.near.get(key);
    if (!list) {
      list = [];
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) list.push(...(this.plants.get(`${i + a},${j + b}`) ?? []));
      this.near.set(key, list);
    }
    return list;
  }
}

const random = (p: V2): F => fract(sin(p.dot(vec2(12.9898, 78.233))).mul(43758.5453));

function bladeParts(map: DataTexture, size: number, blades: number, corners: 3 | 5, reach: number): { position: V3; uv: V2; wear: V4; dry: F } {
  const patch = attribute<"vec4">("sod", "vec4");
  const blade = int(vertexIndex).div(corners);
  const corner = int(vertexIndex).mod(corners);
  const uvOut = varyingProperty("vec2", "vBladeUv");
  const wearOut = varyingProperty("vec4", "vBladeWear");
  const dryOut = varyingProperty("float", "vBladeDry");
  const position = Fn(() => {
    const own = random(patch.xy.mul(0.37)).toVar();
    // Evenly spread for any number of blades, turned and shifted per patch so no pattern repeats.
    const spread = fract(vec2(float(blade).mul(0.7548777), float(blade).mul(0.569840291)).add(vec2(own, own.mul(7.3)))).toVar();
    spread.assign(select(fract(own.mul(13.7)).greaterThan(0.5), spread, spread.yx));
    const luck = fract(float(blade).mul(0.618034).add(own.mul(3.1))).toVar();
    const root = patch.xy.add(spread.mul(PATCH)).toVar();
    const load = (at: V2) => textureLoad(map, ivec2(int(at.x).bitAnd(size - 1) as unknown as I, int(at.y).bitAnd(size - 1) as unknown as I)) as unknown as V4;
    // Tufts: blades lean towards the nearest clump, those of Swann Mall towards one a foot across. A mown lawn stands almost even.
    const untamed = load(floor(root.div(CELL))).w.toVar();
    const tussock = untamed.greaterThan(1.5).toVar();
    const tuft = select(tussock, float(0.31), float(0.19)).toVar();
    const clump = floor(root.div(tuft)).toVar();
    const heart = clump.add(vec2(random(clump), random(clump.add(3.7)))).mul(tuft);
    root.assign(mix(root, heart, select(tussock, float(0.46), untamed.min(0.6).mul(0.5).add(0.12))));
    const lush = random(clump.add(9.1)).toVar();

    const q = root.div(CELL).sub(0.5).toVar();
    const [cell, part] = [floor(q).toVar(), fract(q).toVar()];
    const here = mix(mix(load(cell), load(cell.add(vec2(1, 0))), part.x), mix(load(cell.add(vec2(0, 1))), load(cell.add(1)), part.x), part.y).toVar();
    const prairie = smoothstep(1, 1.7, here.w).toVar();
    here.w.assign(mix(min(here.w, 1), float(0.2), prairie));

    const drawn = patch.z.mul(blades);
    const index = float(blade);
    const fade = drawn.sub(index).div(drawn.mul(0.3).add(1)).clamp(0, 1);
    const from = vec3(root.x, here.x, root.y).toVar();
    const away = length(viewer.sub(from)).toVar();
    const grows = fract(luck.mul(7.77).add(lush.mul(0.6))).lessThan(here.y).and(index.lessThan(drawn));
    const stalk = here.z.greaterThan(TUFT).and(luck.greaterThan(0.86));
    const tall = here.z.mul(luck.mul(0.7).add(0.55)).mul(lush.mul(0.7).add(0.65)).mul(select(stalk, float(STALK), float(1)))
      .mul(shared.leaves.mul(0.22).add(0.78)).mul(smoothstep(reach, reach * 0.72, away)).mul(fade.mul(0.6).add(0.4)).toVar();

    const turn = luck.mul(97.3).toVar();
    const lean = vec3(cos(turn), 0, sin(turn));
    const limp = fract(luck.mul(31.3)).mul(0.6).add(0.25).add(shared.leaves.oneMinus().mul(0.35)).toVar();
    const eye = viewer.sub(from).toVar();
    // Half turned to the eye, so thin blades never vanish edge on.
    const flat = normalize(mix(vec2(sin(turn).negate(), cos(turn)).mul(select(sin(turn).negate().mul(eye.z.negate()).add(cos(turn).mul(eye.x)).lessThan(0), float(-1), float(1))), normalize(vec2(eye.z.negate(), eye.x).add(0.0001)), 0.6));
    const side = vec3(flat.x, 0, flat.y);

    // Along the blade; a stalk carries its seeds near the top.
    const t = corners === 5 ? select(corner.lessThan(2), float(0), select(corner.lessThan(4), select(stalk, float(0.8), float(0.55)), float(1))) : select(corner.lessThan(2), float(0), float(1));
    const edge = corners === 5 ? select(corner.equal(4), float(0), float(corner.bitAnd(1)).mul(2).sub(1)) : select(corner.equal(2), float(0), float(corner).mul(2).sub(1));
    const wide = max(float(0.0032).mul(here.w.mul(0.6).add(1)).mul(patch.w), away.mul(0.0009)).mul(fade)
      .mul(select(stalk, select(t.greaterThan(0.5), float(1.5), float(0.35)), select(t.greaterThan(0.5), float(0.8), float(1))));

    const speed = min(length(shared.wind), 15);
    const gust = (when: F) => sin(when.mul(1.9).sub(root.x.mul(shared.wind.x).add(root.y.mul(shared.wind.y)).mul(0.11)).add(luck.mul(1.3))).mul(0.5).add(0.6);
    const push = shared.wind.div(max(length(shared.wind), 0.01)).mul(speed).mul(0.035).mul(tall.mul(t).mul(t)).toVar();
    const blow = push.mul(gust(time)).toVar();
    const moved = blow.sub(push.mul(gust(before)));
    const p = from.add(vec3(0, tall.mul(t).mul(t.mul(limp).mul(-0.35).add(1)).sub(0.012), 0)).add(lean.mul(tall.mul(limp).mul(t).mul(t)))
      .add(vec3(blow.x, 0, blow.y)).add(side.mul(edge.mul(wide)));
    normalLocal.assign(normalize(vec3(0, 0.75, 0).add(normalize(eye).mul(0.45)).add(side.mul(edge.mul(0.5)))));
    uvOut.assign(vec2(edge, t));
    wearOut.assign(vec4(1, 0, 0, luck.mul(0.7).add(here.w.mul(0.3))));
    dryOut.assign(prairie.mul(shared.straw));
    return settle(select(grows.and(tall.greaterThan(max(shared.snowDepth.mul(0.8), 0.004))), p, vec3(0, -1e4, 0)), vec3(moved.x, 0, moved.y));
  })();
  return { position, uv: uvOut, wear: wearOut, dry: dryOut };
}
