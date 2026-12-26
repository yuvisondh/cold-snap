import {
  BufferAttribute, DataTexture, DoubleSide, DynamicDrawUsage, FloatType, Frustum, InstancedBufferAttribute, InstancedBufferGeometry, Matrix4, Mesh,
  MeshStandardNodeMaterial, NearestFilter, RGBAFormat, Sphere, Vector3, type Node, type NodeMaterial, type Object3D,
} from "three/webgpu";
import {
  attribute, cameraPosition, cameraProjectionMatrix, cameraWorldMatrix, cross, float, floor, Fn, int, ivec2, length, max, min, mix, normalLocal, normalize,
  positionPrevious, select, sin, smoothstep, textureLoad, time, varyingProperty, vec2, vec3, vec4, vertexIndex, cos, exp, fract, texture, uniform,
} from "three/tsl";
import { shared } from "../world/shared";
import type { World } from "../world/world";
import { LIMB, SPRIG_HALF, type Shape } from "./grow";
import type { Plant } from "./place";
import type { Kind } from "./species";

export type F = Node<"float">;
export type I = Node<"int">;
export type V2 = Node<"vec2">;
export type V3 = Node<"vec3">;
export type V4 = Node<"vec4">;

/** Row 0 or 1 of a shape's numbers in the library. */
export const shapeOf = (library: Library, shape: F, row: 0 | 1): V4 => library.shape(int(shape).mul(2).add(row));

/** What nature may spend, by device. Triangles count the main picture and shadows together. */
export const BUDGET = {
  laptop: { full: 8, triangles: 520_000, shadow: 26, impostor: 52, tile: 112 },
  phone: { full: 3, triangles: 130_000, shadow: 9, impostor: 20, tile: 64 },
};

/** Where the viewer is, also while shadows are drawn from the light's side. */
export const viewer = uniform(new Vector3());

const WIDTH = 1024;

/** Numbers for the graphics chip, four to a pixel, read by position in the list. */
export function table(numbers: Float32Array): (index: I) => V4 {
  const rows = Math.max(1, Math.ceil(numbers.length / 4 / WIDTH));
  const data = new Float32Array(rows * WIDTH * 4);
  data.set(numbers);
  const map = new DataTexture(data, WIDTH, rows, RGBAFormat, FloatType);
  map.minFilter = map.magFilter = NearestFilter;
  map.needsUpdate = true;
  return (index) => textureLoad(map, ivec2(index.bitAnd(WIDTH - 1), index.shiftRight(10))) as unknown as V4;
}

/** Everything the shaders need to know about every shape and kind, in a few textures. */
export class Library {
  readonly shapes: Shape[] = [];
  readonly names: string[];
  /** First shape of each kind; its sizes follow. */
  readonly first: number[] = [];
  readonly wood: (index: I) => V4;
  readonly limbs: (index: I) => V4;
  readonly leaves: (index: I) => V4;
  /** Two rows per shape: wood start and count, leaf start and count; height, spread, limb start and count. */
  readonly shape: (index: I) => V4;
  /** Four rows per kind: bark; twig; leaf and atlas cell; autumn and 1 for evergreens. */
  readonly kind: (index: I) => V4;
  /** For each shape, how much wider its thin wood must be when only part of the list is drawn, in 32 steps. */
  readonly widen: Float32Array[] = [];

  constructor(readonly kinds: Record<string, Kind>) {
    this.names = Object.keys(kinds);
    const table4: number[] = [];
    const looks: number[] = [];
    const lists = { wood: [] as Float32Array[], limbs: [] as Float32Array[], leaves: [] as Float32Array[] };
    const start = { wood: 0, limbs: 0, leaves: 0 };
    const known = new Map<Shape, number>();
    for (const kind of Object.values(kinds)) {
      looks.push(...kind.bark, 0, ...kind.twig, 0, ...kind.leaf, kind.cell, ...kind.autumn, kind.evergreen ? 1 : 0);
      this.first.push(known.get(kind.shapes[0]!) ?? this.shapes.length);
      for (const shape of kind.shapes) {
        if (known.has(shape)) continue;
        known.set(shape, this.shapes.length);
        this.shapes.push(shape);
        this.widen.push(widening(shape.wood));
        table4.push(start.wood, shape.wood.length / 8, start.leaves, shape.leaves.length / 12, shape.height, shape.spread, start.limbs, shape.limbs.length / 12);
        for (const list of ["wood", "limbs", "leaves"] as const) {
          lists[list].push(shape[list]);
          start[list] += shape[list].length / 4;
        }
      }
    }
    this.wood = table(join(lists.wood));
    this.limbs = table(join(lists.limbs));
    this.leaves = table(join(lists.leaves));
    this.shape = table(Float32Array.from(table4));
    this.kind = table(Float32Array.from(looks));
  }

  /** The shape whose natural height is closest to a plant's. */
  shapeFor(kind: number, height: number, luck: number): number {
    const shapes = this.kinds[this.names[kind]!]!.shapes;
    let best = 0;
    if (shapes[0]!.height === shapes.at(-1)!.height || Math.abs(shapes[0]!.height - shapes.at(-1)!.height) < 0.6) best = Math.floor(luck * shapes.length);
    else shapes.forEach((s, i) => Math.abs(Math.log(s.height / height)) < Math.abs(Math.log(shapes[best]!.height / height)) && (best = i));
    return this.first[kind]! + best;
  }
}

function join(parts: Float32Array[]): Float32Array {
  const out = new Float32Array(parts.reduce((sum, p) => sum + p.length, 0));
  let at = 0;
  for (const part of parts) out.set(part, at), (at += part.length);
  return out;
}

function widening(wood: Float32Array): Float32Array {
  const count = wood.length / 8;
  const area = (i: number) => (wood[i * 8 + 3]! + wood[i * 8 + 7]!) * Math.hypot(wood[i * 8]! - wood[i * 8 + 4]!, wood[i * 8 + 1]! - wood[i * 8 + 5]!, wood[i * 8 + 2]! - wood[i * 8 + 6]!);
  let total = 0;
  for (let i = 0; i < count; i++) total += area(i);
  const out = new Float32Array(33);
  let all = 0;
  let thin = 0;
  for (let step = 1, i = 0; step <= 32; step++) {
    for (; i < (count * step) / 32; i++) {
      all += area(i);
      if (wood[i * 8 + 3]! < LIMB) thin += area(i);
    }
    out[step] = Math.min(4.5, 1 + (total - all) / Math.max(thin, total * 0.02));
  }
  out[0] = out[1]!;
  return out;
}

// --- Vertex shader pieces. ---

const corner = int(vertexIndex).bitAnd(3);
/** -1 or 1 across, 0 or 1 along. */
export const across = float(corner.bitAnd(1)).mul(2).sub(1);
export const along = float(corner.shiftRight(1));
export const quad = int(vertexIndex).shiftRight(2);

/** x y z and turn; width scale, height scale, shape, kind; share of parts to draw, thickness of thin wood, luck 0..1, 1 to leave out thick wood. */
const place = attribute<"vec4">("place", "vec4");
const form = attribute<"vec4">("form", "vec4");
const detail = attribute<"vec4">("detail", "vec4");

export const turned = (p: V3): V3 => {
  const [s, c] = [sin(place.w), cos(place.w)];
  return vec3(p.x.mul(c).add(p.z.mul(s)), p.y, p.z.mul(c).sub(p.x.mul(s)));
};
const scaled = (p: V3): V3 => turned(p.mul(vec3(form.x, form.y, form.x)));

export const column = (matrix: unknown, i: number) => (matrix as { element(i: I): V4 }).element(int(i));

/** Towards the eye, or towards the light when shadows are drawn. */
export const facing = (p: V3): V3 => {
  const flat = column(cameraProjectionMatrix, 3).w.greaterThan(0.5);
  return normalize(select(flat, column(cameraWorldMatrix, 2).xyz, cameraPosition.sub(p)));
};

/** How far wind has pushed a point, `p` measured from the root in metres. The same for wood and leaves, so they stay together. */
const swayed = (p: V3, tall: F): V3 => {
  const speed = min(length(shared.wind), 18);
  const blow = shared.wind.div(max(length(shared.wind), 0.01));
  const high = p.y.div(max(tall, 1)).clamp(0, 1.2);
  const gust = sin(time.mul(0.8).sub(place.x.add(place.z).mul(0.07))).mul(0.35).add(sin(time.mul(2.1).add(detail.z.mul(6.3))).mul(0.22)).add(0.6);
  const bend = high.mul(high).mul(speed).mul(gust).mul(tall.mul(0.0012).add(0.004));
  const out = length(p.xz).mul(speed).mul(0.0022);
  const shake = vec3(sin(time.mul(2.3).add(p.y.mul(1.1)).add(p.x)), sin(time.mul(1.7).add(p.x.add(p.z).mul(0.9))), sin(time.mul(2.6).add(p.z).add(p.y)));
  return vec3(blow.x.mul(bend), 0, blow.y.mul(bend)).add(shake.mul(out));
};

const unpack = (e: V2): V3 => {
  const y = e.x.abs().add(e.y.abs()).oneMinus();
  const t = y.negate().max(0);
  return normalize(vec3(e.x.add(select(e.x.greaterThanEqual(0), t.negate(), t)), y, e.y.add(select(e.y.greaterThanEqual(0), t.negate(), t))));
};

export const settle = (p: V3): V3 => {
  (positionPrevious as unknown as V3).assign(p);
  return p;
};

export interface Parts {
  position: V3;
  uv: V2;
  tint: V3;
  autumn: V3;
  /** Openness, edges, dirt, luck: see CLAUDE.md. */
  wear: V4;
}

const HIDDEN = vec3(0, -1e4, 0);

/** Every branch and twig as a strip that turns to the eye, shaded as if round. */
export function woodParts(library: Library): Parts {
  const row = library.shape(int(form.z).mul(2)).toVar();
  const at = int(row.x).add(quad.mul(2));
  const a = library.wood(at).toVar();
  const b = library.wood(at.add(1)).toVar();
  const here = mix(a, b, along).toVar();
  const uvOut = varyingProperty("vec2", "vWoodUv");
  const tintOut = varyingProperty("vec3", "vWoodTint");
  const wearOut = varyingProperty("vec4", "vWoodWear");
  const position = Fn(() => {
    const drawn = row.y.mul(detail.x);
    const index = float(quad);
    const thick = max(a.w, b.w);
    const skip = index.greaterThanEqual(drawn).or(detail.w.greaterThan(0.5).and(thick.greaterThan(LIMB)));
    const fade = drawn.sub(index).div(drawn.mul(0.25).add(1)).clamp(0, 1);
    const p = scaled(here.xyz).toVar();
    const axis = normalize(scaled(b.xyz.sub(a.xyz)));
    const flare = exp(here.y.div(here.w.mul(2).add(0.02)).negate()).mul(0.55).add(1);
    const r = here.w.mul(form.x).mul(mix(detail.y, float(1), smoothstep(0.012, LIMB, here.w))).mul(select(detail.x.lessThan(0.999), fade, float(1))).mul(flare).toVar();
    const root = place.xyz;
    p.addAssign(swayed(p, row.y.mul(0).add(library.shape(int(form.z).mul(2).add(1)).x.mul(form.y))));
    p.y.subAssign(select(here.y.lessThan(0.001), float(0.25), float(0)));
    const eye = facing(p.add(root)).toVar();
    const side = normalize(cross(axis, eye)).toVar();
    const front = normalize(cross(side, axis));
    // Snow lies along the top of level branches and makes them look thicker.
    const level = axis.y.abs().oneMinus();
    const lift = shared.snowCover.mul(level).mul(smoothstep(0.002, 0.02, r).mul(0.014).add(0.003)).mul(across.mul(side.y.sign()).max(0));
    normalLocal.assign(normalize(side.mul(across).add(front.mul(0.4)).add(vec3(0, lift.mul(60), 0))));
    uvOut.assign(vec2(across.mul(r).mul(1.57), here.y.add(length(here.xz).mul(0.7)).mul(form.y)));
    const kind = int(form.w).mul(4);
    tintOut.assign(mix(library.kind(kind.add(1)).rgb, library.kind(kind).rgb, smoothstep(0.004, 0.024, here.w)).mul(detail.z.mul(0.3).add(0.85)));
    wearOut.assign(vec4(1, 0, 0, detail.z));
    return settle(select(skip, HIDDEN, p.add(root).add(side.mul(across.mul(r))).add(vec3(0, lift, 0))));
  })();
  return { position, uv: uvOut, tint: tintOut, autumn: tintOut, wear: wearOut };
}

/** Sides of a round limb close up. */
export const SIDES = 12;

/** The thick wood as round tubes with a root flare, for trees within reach. */
export function limbParts(library: Library): Parts {
  const row = library.shape(int(form.z).mul(2).add(1)).toVar();
  const segment = quad.div(SIDES);
  const at = int(row.z).add(segment.mul(3));
  const a = library.limbs(at).toVar();
  const b = library.limbs(at.add(1)).toVar();
  const ends = library.limbs(at.add(2)).toVar();
  const here = mix(a, b, along).toVar();
  const uvOut = varyingProperty("vec2", "vLimbUv");
  const tintOut = varyingProperty("vec3", "vLimbTint");
  const wearOut = varyingProperty("vec4", "vLimbWear");
  const position = Fn(() => {
    const middle = normalize(b.xyz.sub(a.xyz));
    const axis = select(along.greaterThan(0.5), unpack(ends.zw), unpack(ends.xy)).toVar();
    const helper = select(middle.y.abs().greaterThan(0.8), vec3(1, 0, 0), vec3(0, 1, 0));
    const side = normalize(cross(axis, helper)).toVar();
    const other = cross(axis, side);
    const angle = float(quad.mod(SIDES)).add(across.mul(0.5).add(0.5)).mul((Math.PI * 2) / SIDES).toVar();
    const out = side.mul(cos(angle)).add(other.mul(sin(angle))).toVar();
    // Roots spread in five or so ridges where the trunk meets the ground; the trunk is never quite round.
    const world = angle.add(detail.z.mul(6.3));
    const root = exp(here.y.div(here.w.mul(2)).negate()).mul(smoothstep(0.03, 0.08, here.w));
    const ridge = sin(world.mul(5)).mul(0.28).add(sin(world.mul(3).add(1.3)).mul(0.2)).add(0.55);
    const lump = sin(world.mul(2).add(here.y.mul(1.7))).mul(0.035).add(sin(world.mul(4).sub(here.y.mul(3.1))).mul(0.02));
    const r = here.w.mul(root.mul(ridge).add(lump).add(1));
    const p = scaled(here.xyz).toVar();
    p.addAssign(swayed(p, row.x.mul(form.y)));
    p.addAssign(turned(out).mul(r).mul(form.x));
    p.y.subAssign(select(here.y.lessThan(0.001), float(0.3), float(0)));
    normalLocal.assign(normalize(turned(out).add(vec3(0, root.mul(0.35), 0))));
    const round = exp(floor(a.w.log2()).mul(Math.LN2)).mul(1.4);
    uvOut.assign(vec2(angle.mul(round).mul(form.x), here.y.add(length(here.xz).mul(0.7)).mul(form.y)));
    const kind = int(form.w).mul(4);
    tintOut.assign(library.kind(kind).rgb.mul(detail.z.mul(0.3).add(0.85)));
    // Dirt and shade gather at the foot.
    wearOut.assign(vec4(float(1).sub(root.mul(0.45)), ridge.mul(root).mul(0.5), root.mul(0.6), detail.z));
    return settle(select(segment.greaterThanEqual(int(row.w)), HIDDEN, p.add(place.xyz)));
  })();
  return { position, uv: uvOut, tint: tintOut, autumn: tintOut, wear: wearOut };
}

/** How many leaves a tree still has: each turns at its own time, and conifers always keep theirs. */
export const leafiness = (evergreen: F, luck: F): F => max(evergreen, shared.leaves.mul(1.25).sub(luck.mul(0.12)).clamp(0, 1));

/** Sprigs of leaves or needles as cards that half turn to the eye, so none is ever seen edge on. */
export function leafParts(library: Library): Parts {
  const row = library.shape(int(form.z).mul(2)).toVar();
  const at = int(row.z).add(quad.mul(3));
  const a = library.leaves(at).toVar();
  const b = library.leaves(at.add(1)).toVar();
  const c = library.leaves(at.add(2)).toVar();
  const uvOut = varyingProperty("vec2", "vLeafUv");
  const tintOut = varyingProperty("vec3", "vLeafTint");
  const autumnOut = varyingProperty("vec3", "vLeafAutumn");
  const wearOut = varyingProperty("vec4", "vLeafWear");
  const position = Fn(() => {
    const drawn = row.w.mul(detail.x);
    const index = float(quad);
    const kind = int(form.w).mul(4);
    const leaf = library.kind(kind.add(2)).toVar();
    const fall = library.kind(kind.add(3)).toVar();
    const alive = smoothstep(c.x.mul(0.85), c.x.mul(0.85).add(0.15), leafiness(fall.w, detail.z)).toVar();
    const fade = drawn.sub(index).div(drawn.mul(0.25).add(1)).clamp(0, 1);
    const size = alive.mul(select(detail.x.lessThan(0.999), fade, float(1))).mul(detail.x.inverseSqrt().min(2.7)).mul(form.x.add(form.y).mul(0.5)).toVar();
    const p = scaled(a.xyz).toVar();
    p.addAssign(swayed(p, library.shape(int(form.z).mul(2).add(1)).x.mul(form.y)));
    p.addAssign(place.xyz);
    const d = normalize(turned(b.xyz)).toVar();
    const eye = facing(p);
    const best = normalize(cross(d, eye)).toVar();
    const spin = c.x.mul(43.7);
    const own = normalize(cross(d, vec3(sin(spin), cos(spin.mul(1.7)), cos(spin)))).toVar();
    own.mulAssign(select(own.dot(best).lessThan(0), float(-1), float(1)));
    const side = normalize(mix(own, best, 0.55));
    const flutter = sin(time.mul(5).add(c.x.mul(90)).add(p.x.mul(2))).mul(min(length(shared.wind), 15)).mul(0.012).mul(along).mul(fall.w.mul(-0.7).add(1));
    normalLocal.assign(normalize(turned(unpack(c.zw))));
    const flip = select(fract(c.x.mul(57)).greaterThan(0.5), across, across.negate());
    const cell = vec2(leaf.w.mod(4), select(leaf.w.lessThan(4), float(1), float(0)));
    uvOut.assign(cell.add(vec2(flip.mul(SPRIG_HALF).add(0.5), along.mul(0.985).add(0.005))).mul(vec2(0.25, 0.5)));
    const vary = fract(c.x.mul(31.7)).mul(0.35).add(0.8).mul(detail.z.mul(0.24).add(0.88));
    tintOut.assign(leaf.rgb.mul(vary));
    autumnOut.assign(fall.rgb.mul(vary));
    wearOut.assign(vec4(c.y, 0, 0, fract(detail.z.mul(7.3).add(c.x.mul(0.35)))));
    const point = p.add(d.mul(a.w.mul(size).mul(along))).add(side.mul(b.w.mul(size).mul(across).add(flutter.mul(a.w))));
    return settle(select(index.greaterThanEqual(drawn).or(alive.lessThan(0.02)), HIDDEN, point));
  })();
  return { position, uv: uvOut, tint: tintOut, autumn: autumnOut, wear: wearOut };
}

/** A surface from the materials module that reads our parts instead of mesh attributes. */
export function surface(world: World, name: string, parts: Parts): NodeMaterial {
  const base = world.material(name) as NodeMaterial & { with?: (inputs: Omit<Parts, "position">) => NodeMaterial };
  let material: NodeMaterial;
  if (base.with) material = base.with(parts);
  else {
    // The plain stand-in library: enough to see shapes with.
    const plain = new MeshStandardNodeMaterial({ roughness: 0.9 });
    plain.colorNode = mix(parts.tint, parts.autumn, shared.autumn).mul(parts.wear.x);
    if (name === "leaf") plain.maskNode = standInLeaf(parts.uv).greaterThan(0.5);
    material = plain;
  }
  if (name === "leaf") material.side = DoubleSide;
  material.positionNode = parts.position;
  return material;
}

let sheet: DataTexture | null = null;
function standInLeaf(at: V2): F {
  if (!sheet) {
    const [w, h] = [512, 512];
    const data = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const [u, v] = [((x / w) * 4) % 1, ((y / h) * 2) % 1];
        const needles = y < h / 2 && x < w / 2;
        const s = Math.abs(u - 0.5) * 2;
        const leaf = Math.sin(v * 26 + (u > 0.5 ? 1.6 : 0)) * 0.5 + 0.5;
        const on = needles ? s < 0.85 * (1 - v * 0.7) && (Math.sin((v - s * 0.35) * 150) > 0 || s < 0.06) : s < 0.95 * Math.sin(Math.PI * Math.min(1, v * 0.9 + 0.1)) && (leaf > s * 0.9 || s < 0.04);
        data[(y * w + x) * 4 + 3] = on ? 255 : 0;
      }
    }
    sheet = new DataTexture(data, w, h);
    sheet.generateMipmaps = true;
    sheet.needsUpdate = true;
  }
  return texture(sheet, at).a as unknown as F;
}

// --- Drawing. ---

/** A strip of numbered corners shared by every plant mesh, four per part. */
export function cornerGeometry(parts: number): { index: BufferAttribute; blank: BufferAttribute } {
  const index = new Uint32Array(parts * 6);
  for (let q = 0; q < parts; q++) index.set([0, 1, 2, 2, 1, 3].map((c) => c + q * 4), q * 6);
  return { index: new BufferAttribute(index, 1), blank: new BufferAttribute(new Float32Array(parts * 12), 3) };
}

/** Instances of any shape that need at most `parts` parts each: one draw. */
class Batch {
  readonly mesh: Mesh;
  private readonly data: InstancedBufferAttribute[];
  private readonly geometry = new InstancedBufferGeometry();
  count = 0;

  constructor(readonly parts: number, private readonly room: number, material: NodeMaterial, corners: ReturnType<typeof cornerGeometry>, layer: number) {
    this.geometry.setIndex(corners.index);
    this.geometry.setAttribute("position", corners.blank);
    this.geometry.setAttribute("normal", corners.blank);
    this.data = ["place", "form", "detail"].map((name) => {
      const attribute = new InstancedBufferAttribute(new Float32Array(room * 4), 4);
      attribute.setUsage(DynamicDrawUsage);
      this.geometry.setAttribute(name, attribute);
      return attribute;
    });
    this.geometry.setDrawRange(0, parts * 6);
    this.geometry.instanceCount = 0;
    this.mesh = new Mesh(this.geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.layers.set(layer);
    this.mesh.castShadow = layer === 1;
    this.mesh.receiveShadow = layer === 0;
  }

  push(p: Plant, share: number, widen: number, roundLimbs: boolean): void {
    if (this.count === this.room) return;
    const i = this.count++ * 4;
    this.data[0]!.array.set([p.x, p.y, p.z, p.turn], i);
    this.data[1]!.array.set([p.wide, p.tall, p.shape, p.kind], i);
    this.data[2]!.array.set([share, widen, p.luck, roundLimbs ? 1 : 0], i);
  }

  done(): void {
    this.geometry.instanceCount = this.count;
    this.mesh.visible = this.count > 0;
    if (this.count) {
      for (const attribute of this.data) {
        attribute.clearUpdateRanges();
        attribute.addUpdateRange(0, this.count * 4);
        attribute.needsUpdate = true;
      }
    }
  }

  get triangles(): number {
    return this.count * this.parts * 2;
  }
}

const CELL = 16;

/** Chooses what to draw of each plant near the viewer. Far plants are left to impostors.ts. */
export class PlantField {
  readonly objects: Object3D[] = [];
  /** Metres at which pictures take over from built plants, for a plant 13 m tall. */
  readonly impostorFrom: number;
  private readonly batches: { wood: Batch[]; leaves: Batch[]; limbs: Batch; shadowWood: Batch[]; shadowLeaves: Batch[] };
  private readonly cells = new Map<number, Plant[]>();
  private readonly frustum = new Frustum();
  private readonly matrix = new Matrix4();
  private readonly ball = new Sphere();
  private readonly eye = new Vector3();
  /** Full detail reaches this far for a tall tree; shrinks when a thicket would cost too much. */
  private reach: number;

  constructor(private readonly world: World, private readonly library: Library, plants: Plant[]) {
    const budget = BUDGET[world.tier];
    this.reach = budget.full;
    this.impostorFrom = budget.impostor;
    for (const plant of plants) {
      const key = cellKey(plant.x, plant.z);
      const cell = this.cells.get(key);
      if (cell) cell.push(plant);
      else this.cells.set(key, [plant]);
    }
    const most = (list: "wood" | "leaves", numbers: number) => Math.max(...library.shapes.map((s) => s[list].length / numbers));
    const limbs = Math.max(...library.shapes.map((s) => s.limbs.length / 12)) * SIDES;
    const corners = cornerGeometry(Math.max(most("wood", 8), most("leaves", 12), limbs));
    const wood = surface(world, "bark", woodParts(library));
    const leaves = surface(world, "leaf", leafParts(library));
    const round = surface(world, "bark", limbParts(library));
    const ladder = (top: number, steps: number, material: NodeMaterial, layer: number) =>
      Array.from({ length: steps }, (_, i) => new Batch(Math.ceil(top / 2.2 ** i), i === 0 ? 24 : 40 * 2 ** i, material, corners, layer));
    this.batches = {
      wood: ladder(most("wood", 8), 6, wood, 0),
      leaves: ladder(most("leaves", 12), 6, leaves, 0),
      limbs: new Batch(limbs, 24, round, corners, 0),
      shadowWood: ladder(most("wood", 8) / 4, 4, wood, 1),
      shadowLeaves: ladder(most("leaves", 12) / 3, 4, leaves, 1),
    };
    this.objects = Object.values(this.batches).flat().map((b) => b.mesh);
  }

  update(): void {
    const { camera, tier } = this.world;
    const budget = BUDGET[tier];
    camera.updateMatrixWorld();
    this.eye.setFromMatrixPosition(camera.matrixWorld);
    viewer.value.copy(this.eye);
    this.frustum.setFromProjectionMatrix(this.matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), camera.coordinateSystem);
    const all = Object.values(this.batches).flat();
    for (const batch of all) batch.count = 0;
    const bare = shared.leaves.value < 0.03;
    const far = this.impostorFrom * 1.35;
    const reachCells = Math.ceil(far / CELL);
    const [cx, cz] = [Math.floor(this.eye.x / CELL), Math.floor(this.eye.z / CELL)];

    for (let i = -reachCells; i <= reachCells; i++) {
      for (let j = -reachCells; j <= reachCells; j++) {
        for (const plant of this.cells.get(key2(cx + i, cz + j)) ?? []) {
          const distance = Math.hypot(plant.x - this.eye.x, plant.z - this.eye.z, Math.max(0, this.eye.y - plant.y - plant.height));
          const near = distance / plant.importance;
          if (near > far) continue;
          const shape = this.library.shapes[plant.shape]!;
          const share = Math.min(1, (this.reach / Math.max(near, 0.1)) ** 1.55);
          // Hand over to the picture: its fade is finished at 1.2, so thin out after that.
          const leaving = 1 - smooth(1.2, 1.35, near / this.impostorFrom);
          const evergreen = plant.evergreen;
          this.ball.center.set(plant.x, plant.y + plant.height * 0.5, plant.z);
          this.ball.radius = Math.hypot(plant.height * 0.5, plant.spread) * 1.05;
          if (this.frustum.intersectsSphere(this.ball)) {
            const round = near < this.reach * 1.6 && shape.limbs.length > 0;
            if (round) this.batches.limbs.push(plant, 1, 1, false);
            // Leaves hide most twigs, so leafy trees can do with fewer.
            const woodShare = share * leaving * (evergreen || !bare ? 0.7 : 1);
            this.add(this.batches.wood, plant, shape.wood.length / 8, woodShare, round);
            if (evergreen || !bare) this.add(this.batches.leaves, plant, shape.leaves.length / 12, share * leaving, false);
          }
          if (near < budget.shadow) {
            const shadow = Math.min(0.3, share * 0.45) * (1 - smooth(0.85, 1, near / budget.shadow));
            this.add(this.batches.shadowWood, plant, shape.wood.length / 8, shadow * (evergreen || !bare ? 0.5 : 1), false);
            if (evergreen || !bare) this.add(this.batches.shadowLeaves, plant, shape.leaves.length / 12, shadow, false);
          }
        }
      }
    }
    for (const batch of all) batch.done();
    // Shadow copies are drawn for two of the three shadow distances.
    const cost = all.reduce((sum, b) => sum + b.triangles * (b.mesh.layers.mask === 2 ? 2 : 1), 0);
    // More detail where there are few trees, less in a thicket. Moves slowly, and detail is seamless, so nobody sees it.
    const wish = this.reach * Math.min(Math.max((budget.triangles / Math.max(cost, 1)) ** 0.5, 0.8), 1.25);
    this.reach += (Math.min(Math.max(wish, budget.full * 0.6), budget.full * 4) - this.reach) * 0.15;
  }

  private add(ladder: Batch[], plant: Plant, count: number, share: number, round: boolean): void {
    const parts = count * share;
    if (parts < 4) return;
    let batch = ladder[0]!;
    for (const step of ladder) if (step.parts >= parts) batch = step;
    const s = Math.min(share, batch.parts / count);
    const widen = this.library.widen[plant.shape]!;
    batch.push(plant, s, widen[Math.max(1, Math.round(s * 32))]!, round);
  }
}

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};
const key2 = (i: number, j: number) => (i + 512) * 1024 + j + 512;
const cellKey = (x: number, z: number) => key2(Math.floor(x / CELL), Math.floor(z / CELL));
