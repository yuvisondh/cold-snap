import {
  BufferAttribute, DataTexture, FloatType, Frustum, InstancedBufferAttribute, InstancedBufferGeometry, Matrix4, Mesh, NearestFilter, RGBAFormat, Sphere,
  Vector3, type InstancedMesh, type Node, type NodeMaterial, type Object3D, type Texture,
} from "three/webgpu";
import {
  attribute, cameraPosition, cameraProjectionMatrix, cameraWorldMatrix, cos, cross, deltaTime, exp, float, floor, Fn, fract, frameId, fwidth, int, interleavedGradientNoise, ivec2, length, max, min, mix, mrt, normalLocal,
  normalize, positionPrevious, screenCoordinate, select, sin, smoothstep, texture, textureLoad, time, uniform, varyingProperty, vec2, vec3, vec4, velocity, vertexIndex,
} from "three/tsl";
import type { SurfaceMaterial } from "../materials";
import { shared } from "../world/shared";
import type { World } from "../world/world";
import { LIMB, SPRIG_HALF, type Shape } from "./grow";
import { photograph, twigAt, type Pictures } from "./pictures";
import type { Plant } from "./place";
import { CELL as SPRIG, type Kind } from "./species";

const BARE = SPRIG.bare;

export type F = Node<"float">;
export type I = Node<"int">;
export type V2 = Node<"vec2">;
export type V3 = Node<"vec3">;
export type V4 = Node<"vec4">;

/** Row 0, 1 or 2 of a shape's numbers in the library. */
export const shapeOf = (library: Library, shape: F, row: 0 | 1 | 2): V4 => library.shape(int(shape).mul(3).add(row));

/** What nature may spend, by device. Triangles count everything nature draws, the main picture and shadows together. */
export const BUDGET = {
  laptop: { full: 8, triangles: 470_000, shadow: 26, impostor: 56, tile: 112, twig: 512, steps: { wood: 7, leaves: 4, sprays: 5, shadow: 4 } },
  phone: { full: 3, triangles: 200_000, shadow: 9, impostor: 20, tile: 64, twig: 256, steps: { wood: 3, leaves: 2, sprays: 2, shadow: 1 } },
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
  readonly sprays: (index: I) => V4;
  /** Three rows per shape: wood start and count, leaf start and count; height, spread, limb start and count; spray start and count. */
  readonly shape: (index: I) => V4;
  /** Four rows per kind: bark; twig and 1 for green stems; leaf and atlas cell; autumn and 1 for evergreens. */
  readonly kind: (index: I) => V4;
  /** For each shape, how much wider its thin wood must be when only part of the list is drawn, in 32 steps. */
  readonly widen: Float32Array[] = [];

  /** The atlas cell of each shape's sprigs. */
  readonly cells: number[] = [];
  /** The longest list among all shapes. */
  readonly most = { wood: 0, limbs: 0, leaves: 0, sprays: 0 };

  /** `twigs` are the shapes photographed for the sprays. They sit in the tables after the plants. */
  constructor(readonly kinds: Record<string, Kind>, readonly twigs: Shape[]) {
    this.names = Object.keys(kinds);
    const looks: number[] = [];
    for (const kind of Object.values(kinds)) {
      looks.push(...kind.bark, 0, ...kind.twig, kind.juicy ? 1 : 0, ...kind.leaf, kind.cell, ...kind.autumn, kind.evergreen ? 1 : 0);
      const known = this.shapes.indexOf(kind.shapes[0]!);
      this.first.push(known < 0 ? this.shapes.length : known);
      if (known >= 0) continue;
      for (const shape of kind.shapes) {
        this.shapes.push(shape);
        this.cells.push(kind.cell);
        // Sprays carry the fine twigs themselves, so little is missing when the thin wood is left out.
        this.widen.push(widening(shape.wood).map((w) => Math.min(w, shape.sprays.length ? 1.5 : 4.5)));
      }
    }
    const rows: number[] = [];
    const lists = { wood: [] as Float32Array[], limbs: [] as Float32Array[], leaves: [] as Float32Array[], sprays: [] as Float32Array[] };
    const start = { wood: 0, limbs: 0, leaves: 0, sprays: 0 };
    for (const shape of [...this.shapes, ...twigs]) {
      const count = { wood: shape.wood.length / 8, limbs: shape.limbs.length / 12, leaves: shape.leaves.length / 12, sprays: shape.sprays.length / 12 };
      rows.push(start.wood, count.wood, start.leaves, count.leaves, shape.height, shape.spread, start.limbs, count.limbs, start.sprays, count.sprays, 0, 0);
      for (const list of ["wood", "limbs", "leaves", "sprays"] as const) {
        lists[list].push(shape[list]);
        start[list] += shape[list].length / 4;
        this.most[list] = Math.max(this.most[list], count[list]);
      }
    }
    this.wood = table(join(lists.wood));
    this.limbs = table(join(lists.limbs));
    this.leaves = table(join(lists.leaves));
    this.sprays = table(join(lists.sprays));
    this.shape = table(Float32Array.from(rows));
    this.kind = table(Float32Array.from(looks));
  }

  /** The shape whose natural height is closest to a plant's. */
  shapeFor(kind: number, height: number, luck: number): number {
    const shapes = this.kinds[this.names[kind]!]!.shapes;
    const off = shapes.map((s) => Math.abs(Math.log(s.height / height)));
    // Shapes of about the same size take turns.
    const best = off.flatMap((o, i) => (o < Math.min(...off) + 0.13 ? [i] : []));
    return this.first[kind]! + best[Math.floor(luck * best.length)]!;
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
    out[step] = 1 + (total - all) / Math.max(thin, total * 0.02);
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

/** x y z and turn; width scale, height scale, shape, kind; share of parts to draw, size of cards or thickness of thin wood, luck 0..1, 1 to leave out thick wood. */
const place = attribute<"vec4">("place", "vec4");
const form = attribute<"vec4">("form", "vec4");
const detail = attribute<"vec4">("detail", "vec4");

export const turned = (p: V3): V3 => {
  const [s, c] = [sin(place.w), cos(place.w)];
  return vec3(p.x.mul(c).add(p.z.mul(s)), p.y, p.z.mul(c).sub(p.x.mul(s)));
};
/** No tree stands quite upright: how far one leans over for each metre up, by its own random number. */
export const leaning = (luck: F): V3 => {
  const turn = luck.mul(83.7);
  return vec3(cos(turn), 0, sin(turn)).mul(fract(luck.mul(29.3)).pow(2).mul(0.06));
};
const scaled = (p: V3): V3 => {
  const q = turned(p.mul(vec3(form.x, form.y, form.x)));
  return q.add(leaning(detail.z).mul(q.y));
};

export const column = (matrix: unknown, i: number) => (matrix as { element(i: I): V4 }).element(int(i));

/** Towards the eye, or towards the light when shadows are drawn. */
export const facing = (p: V3): V3 => {
  const flat = column(cameraProjectionMatrix, 3).w.greaterThan(0.5);
  return normalize(select(flat, column(cameraWorldMatrix, 2).xyz, cameraPosition.sub(p)));
};

/** How far wind has pushed a point, `p` measured from the root in metres. The same for wood and leaves, so they stay together. */
const swayed = (p: V3, tall: F, when: F = time): V3 => {
  const speed = min(length(shared.wind), 18);
  const blow = shared.wind.div(max(length(shared.wind), 0.01));
  const high = p.y.div(max(tall, 1)).clamp(0, 1.2);
  const gust = sin(when.mul(0.8).sub(place.x.add(place.z).mul(0.07))).mul(0.35).add(sin(when.mul(2.1).add(detail.z.mul(6.3))).mul(0.22)).add(0.6);
  const bend = high.mul(high).mul(speed).mul(gust).mul(tall.mul(0.0012).add(0.004));
  const out = length(p.xz).mul(speed).mul(0.0022);
  const shake = vec3(sin(when.mul(2.3).add(p.y.mul(1.1)).add(p.x)), sin(when.mul(1.7).add(p.x.add(p.z).mul(0.9))), sin(when.mul(2.6).add(p.z).add(p.y)));
  return vec3(blow.x.mul(bend), 0, blow.y.mul(bend)).add(shake.mul(out));
};

const unpack = (e: V2): V3 => {
  const y = e.x.abs().add(e.y.abs()).oneMinus();
  const t = y.negate().max(0);
  return normalize(vec3(e.x.add(select(e.x.greaterThanEqual(0), t.negate(), t)), y, e.y.add(select(e.y.greaterThanEqual(0), t.negate(), t))));
};

/** When the last frame was drawn. */
export const before: F = time.sub(deltaTime);
/** Sets where a point was in the last frame, `moved` metres ago. Without it, smoothing over time smears whatever the wind moves. */
export const settle = (p: V3, moved: V3 = vec3(0)): V3 => {
  (positionPrevious as unknown as V3).assign(p.sub(moved));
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

/** Wood inside an evergreen crown stands in the shade of its needles all day. */
const inside = (evergreen: F, y: F, height: F): F => mix(float(1), float(0.4), evergreen.mul(smoothstep(0.06, 0.16, y.div(height))));

/** How green the stems are: reeds are until they dry with the prairie grass. `green` is 1 for such plants. */
export const juicy = (green: F): F => green.mul(shared.straw.oneMinus());
/** Lighter and darker plants of one kind. Among reeds (`green` 1) some are bleached, and snow lies in the bent ones. */
export const toned = (colour: V3, luck: F, green: F): V3 => mix(
  colour.mul(mix(luck.mul(0.3).add(0.85), luck.mul(0.95).add(0.5), green)), vec3(0.62, 0.66, 0.72),
  green.mul(shared.snowCover).mul(smoothstep(0.55, 0.25, luck)).mul(0.55),
) as V3;

/** Every branch and twig as a strip that turns to the eye, shaded as if round. */
export function woodParts(library: Library): Parts {
  const row = shapeOf(library, form.z, 0).toVar();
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
    const flare = exp(here.y.max(0).div(here.w.mul(2).add(0.02)).negate()).mul(0.55).add(1);
    const r = here.w.mul(form.x).mul(mix(detail.y, float(1), smoothstep(0.012, LIMB, here.w))).mul(select(detail.x.lessThan(0.999), fade, float(1))).mul(flare)
      // Never much thinner than a pixel, or fine twigs break up into dots.
      .max(length(viewer.sub(place.xyz.add(p))).mul(0.00025).mul(smoothstep(0, 0.4, fade))).toVar();
    const root = place.xyz;
    const tall = shapeOf(library, form.z, 1).x.mul(form.y).toVar();
    const sway = swayed(p, tall).toVar();
    const moved = sway.sub(swayed(p, tall, before)).toVar();
    p.addAssign(sway);
    p.y.subAssign(select(here.y.lessThan(0.001), float(0.25), float(0)));
    // Each strip turns to the eye about its own axis, so two of them gape where the wood bends. They overlap to close the wedge.
    p.addAssign(axis.mul(r.mul(along.sub(0.5).mul(0.5))));
    const eye = facing(p.add(root)).toVar();
    const side = normalize(cross(axis, eye)).toVar();
    const front = normalize(cross(side, axis));
    // Snow lies along the top of level branches and makes them look thicker.
    const level = axis.y.abs().oneMinus();
    const lift = shared.snowCover.mul(level).mul(smoothstep(0.002, 0.02, r).mul(0.014).add(0.003)).mul(across.mul(side.y.sign()).max(0));
    normalLocal.assign(normalize(side.mul(across).add(front.mul(0.4)).add(vec3(0, lift.mul(60), 0))));
    uvOut.assign(vec2(across.mul(r).mul(1.57), here.y.add(length(here.xz).mul(0.7)).mul(form.y)));
    const kind = int(form.w).mul(4);
    const dark = inside(library.kind(kind.add(3)).w, here.y, shapeOf(library, form.z, 1).x);
    const twig = library.kind(kind.add(1)).toVar();
    const stem = mix(twig.rgb, library.kind(kind.add(2)).rgb, juicy(twig.w).mul(smoothstep(0.007, 0.005, here.w)));
    tintOut.assign(toned(mix(stem, library.kind(kind).rgb, smoothstep(0.004, 0.024, here.w)), detail.z, twig.w).mul(dark));
    wearOut.assign(vec4(dark, 0, 0, detail.z));
    return settle(select(skip, HIDDEN, p.add(root).add(side.mul(across.mul(r))).add(vec3(0, lift, 0))), moved);
  })();
  return { position, uv: uvOut, tint: tintOut, autumn: tintOut, wear: wearOut };
}

/** Sides of a round limb close up. */
export const SIDES = 12;

/** The thick wood as round tubes with a root flare, for trees within reach. */
export function limbParts(library: Library): Parts {
  const row = shapeOf(library, form.z, 1).toVar();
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
    const root = exp(here.y.max(0).div(here.w.mul(2)).negate()).mul(smoothstep(0.03, 0.08, here.w));
    const ridge = sin(world.mul(5)).mul(0.28).add(sin(world.mul(3).add(1.3)).mul(0.2)).add(0.55);
    const lump = sin(world.mul(2).add(here.y.mul(1.7))).mul(0.035).add(sin(world.mul(4).sub(here.y.mul(3.1))).mul(0.02));
    const r = here.w.mul(root.mul(ridge).add(lump).add(1));
    const p = scaled(here.xyz).toVar();
    const sway = swayed(p, row.x.mul(form.y)).toVar();
    const moved = sway.sub(swayed(p, row.x.mul(form.y), before)).toVar();
    p.addAssign(sway);
    p.addAssign(turned(out).mul(r).mul(form.x));
    p.y.subAssign(select(here.y.lessThan(0.001), float(0.3), float(0)));
    normalLocal.assign(normalize(turned(out).add(vec3(0, root.mul(0.35), 0))));
    const round = exp(floor(a.w.log2()).mul(Math.LN2)).mul(1.4);
    uvOut.assign(vec2(angle.mul(round).mul(form.x), here.y.add(length(here.xz).mul(0.7)).mul(form.y)));
    const kind = int(form.w).mul(4);
    const dark = inside(library.kind(kind.add(3)).w, here.y, row.x);
    tintOut.assign(library.kind(kind).rgb.mul(detail.z.mul(0.3).add(0.85)).mul(dark));
    // Dirt and shade gather at the foot.
    wearOut.assign(vec4(float(1).sub(root.mul(0.45)).mul(dark), ridge.mul(root).mul(0.5), root.mul(0.6), detail.z));
    return settle(select(segment.greaterThanEqual(int(row.w)), HIDDEN, p.add(place.xyz)), moved);
  })();
  return { position, uv: uvOut, tint: tintOut, autumn: tintOut, wear: wearOut };
}

/** How many leaves a tree still has: each turns at its own time, and conifers always keep theirs. */
export const leafiness = (evergreen: F, luck: F): F => max(evergreen, shared.leaves.mul(1.25).sub(luck.mul(0.12)).clamp(0, 1));

/** Noise that is different at every pixel, and every frame when the picture is smoothed over time. */
export const grain = (moving: boolean): F => interleavedGradientNoise(moving ? screenCoordinate.xy.add(float(frameId).mod(32).mul(5.588238)) : screenCoordinate.xy);

/**
 * A twig that points at the eye, turned most of the way out of the line of sight. Its flat picture would shrink to a blob
 * hanging in the air, where a real one shows its side shoots all around.
 */
export const unfold = (d: V3, eye: V3): V3 => normalize(d.sub(eye.mul(d.dot(eye).mul(0.65))));

/** Extra snow on evergreens (`needles` 1) that creep along the ground: they lie half buried, with a white back. */
export const laden = (needles: F, tall: F): F => needles.mul(smoothstep(1.3, 0.5, tall)).mul(0.2);

/**
 * Sprigs of leaves or needles as cards that half turn to the eye, so none is ever seen edge on. With `sheet`, the
 * same for sprays: pictures of whole twigs, which stay on as bare wood when their leaves have fallen.
 */
export function leafParts(library: Library, sheet: Texture | null, soft: "moving" | "still" | "sharp"): Parts & { leaf?: V4; snow: F } {
  const row = shapeOf(library, form.z, sheet ? 2 : 0).toVar();
  const list = sheet ? library.sprays : library.leaves;
  const count = sheet ? row.y : row.w;
  const at = int(sheet ? row.x : row.z).add(quad.mul(3));
  const a = list(at).toVar();
  const b = list(at.add(1)).toVar();
  const c = list(at.add(2)).toVar();
  const name = sheet ? "vSpray" : "vLeaf";
  const uvOut = varyingProperty("vec2", `${name}Uv`);
  const tintOut = varyingProperty("vec3", `${name}Tint`);
  const autumnOut = varyingProperty("vec3", `${name}Autumn`);
  const wearOut = varyingProperty("vec4", `${name}Wear`);
  const luckOut = varyingProperty("float", `${name}Luck`);
  const snowOut = varyingProperty("float", `${name}Snow`);
  const position = Fn(() => {
    const drawn = count.mul(detail.x);
    const index = float(quad);
    const kind = int(form.w).mul(4);
    const leaf = library.kind(kind.add(2)).toVar();
    const fall = library.kind(kind.add(3)).toVar();
    const alive = smoothstep(c.x.mul(0.85), c.x.mul(0.85).add(0.15), leafiness(fall.w, detail.z)).toVar();
    const left = drawn.sub(index).div(drawn.mul(0.25).add(1)).clamp(0, 1);
    // The last bit of a shrinking card would hang in the air as a dot.
    const fade = select(left.lessThan(0.2), float(0), left);
    const size = select(detail.x.lessThan(0.999), fade, float(1)).mul(detail.y).mul(form.x.add(form.y).mul(0.5)).toVar();
    if (!sheet) size.mulAssign(alive);
    const p = scaled(a.xyz).toVar();
    const tall = shapeOf(library, form.z, 1).x.mul(form.y).toVar();
    const sway = swayed(p, tall).toVar();
    const moved = sway.sub(swayed(p, tall, before)).toVar();
    p.addAssign(sway);
    p.addAssign(place.xyz);
    const eye = facing(p);
    const d = unfold(normalize(turned(b.xyz)), eye).toVar();
    const best = normalize(cross(d, eye)).toVar();
    const spin = c.x.mul(43.7);
    // Fans of needles lie flat, everything else is turned at random.
    const loose = vec3(sin(spin), cos(spin.mul(1.7)), cos(spin));
    const own = normalize(cross(d, sheet ? mix(loose, loose.mul(0.35).add(vec3(0, 1, 0)), fall.w) : loose)).toVar();
    own.mulAssign(select(own.dot(best).lessThan(0), float(-1), float(1)));
    const side = normalize(mix(own, best, 0.55));
    const beat = c.x.mul(90).add(place.x.mul(2)).toVar();
    const strength = min(length(shared.wind), 15).mul(sheet ? 0.006 : 0.012).mul(along).mul(fall.w.mul(-0.7).add(1)).mul(a.w).toVar();
    const flutter = sin(time.mul(5).add(beat)).mul(strength).toVar();
    moved.addAssign(side.mul(flutter.sub(sin(before.mul(5).add(beat)).mul(strength))));
    // Lit as part of the round crown, a little bent at the edges so a card is no sheet of paper.
    normalLocal.assign(normalize(turned(unpack(c.zw)).add(side.mul(across.mul(0.28))).add(d.mul(along.sub(0.5).mul(0.3)))));
    const bare = alive.lessThan(0.5);
    // The bare twigs of a birch hang in narrow strands.
    const half = b.w.mul(size).mul(sheet ? select(bare.and(leaf.w.equal(SPRIG.birch)), float(0.5), float(1)) : 1)
      // The few that still look short are narrowed as well, or their leaves would be squashed into flat streaks.
      .mul(mix(float(0.3), float(1), smoothstep(0, 0.45, length(cross(d, eye)))));
    const flip = select(fract(c.x.mul(57)).greaterThan(0.5), across, across.negate());
    const vary = fract(c.x.mul(31.7)).mul(0.35).add(0.8).mul(detail.z.mul(0.24).add(0.88));
    tintOut.assign(leaf.rgb.mul(vary));
    // Shrubs carry young, paler leaves on the outside and old, dull ones within.
    tintOut.mulAssign(mix(float(1), mix(vec3(0.82, 0.86, 0.9), vec3(1.42, 1.34, 1.2), smoothstep(0.35, 0.95, c.y)), smoothstep(3.4, 2.8, tall).mul(fall.w.oneMinus())));
    if (sheet) {
      const cell = select(bare, float(BARE), leaf.w);
      uvOut.assign(twigAt(cell, flip, along));
      tintOut.assign(select(bare, library.kind(kind.add(1)).rgb.mul(detail.z.mul(0.3).add(0.85)), tintOut));
    } else {
      const cell = vec2(leaf.w.mod(4), select(leaf.w.lessThan(4), float(1), float(0)));
      uvOut.assign(cell.add(vec2(flip.mul(SPRIG_HALF).add(0.5), along.mul(0.985).add(0.005))).mul(vec2(0.25, 0.5)));
    }
    autumnOut.assign(fall.rgb.mul(vary));
    luckOut.assign(fract(c.x.mul(91.3).add(detail.z)));
    // Leaves shade each other, so none is quite open: that also keeps the sky from shining in whole cards.
    wearOut.assign(vec4(c.y.mul(0.8), 0, 0, fract(detail.z.mul(7.3).add(c.x.mul(0.35)))));
    const point = p.add(d.mul(a.w.mul(size).mul(along))).add(side.mul(half.mul(across).add(flutter)));
    // Snow rests on the upper side of a bough and leaves its underside dark.
    const above = side.y.mul(across).add(d.y.mul(along.sub(0.5)).mul(1.2)).add(eye.y.max(0).mul(0.5));
    snowOut.assign(above.mul(1.1).add(fall.w.mul(0.25)).add(0.5).clamp(0, 1).mul(c.y.mul(0.6).add(0.4)).add(laden(fall.w, tall)));
    if (sheet) snowOut.mulAssign(select(bare, float(0.75), float(1)));
    const gone = index.greaterThanEqual(drawn);
    return settle(select(sheet ? gone : gone.or(alive.lessThan(0.02)), HIDDEN, point), moved);
  })();
  const parts = { position, uv: uvOut, tint: tintOut, autumn: autumnOut, wear: wearOut, snow: snowOut };
  if (!sheet) return parts;
  // The sheet is multiplied by coverage. Edges and fine twigs are shown at some pixels and not at others.
  const seen = texture(sheet, uvOut).bias(float(-1)).toVar();
  // Each card has its own pattern of pixels, so many faint twigs behind each other add up to a haze. Leaves are solid while
  // each is larger than a pixel: see-through ones, layer upon layer, melt into one another like wet paint.
  const dots = fract(grain(soft === "moving").add(luckOut));
  const texels = length(fwidth(uvOut).mul(vec2(4, 2)).mul((sheet.image as { height: number }).height / 2));
  const firm = mix(float(0.42), dots.mul(0.4).add(0.2), smoothstep(12, 36, texels));
  const which = seen.g.div(max(seen.a, 0.001)).toVar();
  const isLeaf = smoothstep(0.15, 0.3, which).toVar();
  const enough = soft === "sharp" ? float(0.3) : mix(dots.mul(0.75).add(0.01), firm, isLeaf);
  // Leaves of one twig face different parts of the sky. Lit alike, the whole card shines like a pane.
  const open = mix(float(1), fract(which.mul(13.3)).mul(0.6).add(0.45), isLeaf);
  return { ...parts, wear: vec4(wearOut.x.mul(open), wearOut.yzw) as V4, leaf: vec4(seen.rgb.div(max(seen.a, 0.001)), select(seen.a.greaterThan(enough), float(1), float(0))) as V4 };
}

/** The sheet of twig pictures, four across and two down, in atlas cell order. */
export function photographTwigs(world: World, library: Library): Pictures {
  const size = BUDGET[world.tier].twig;
  const shots = library.twigs.map((_, i) => ({ shape: library.shapes.length + i, column: i % 4, row: Math.floor(i / 4), cell: i, angle: 0, pitch: 0 }));
  return photograph(world, library, shots, 4, 2, size, size, "leaf");
}

/**
 * Limits how much the lighting module's search for corners may darken a plant. It takes every gap between blades and
 * needles for a deep hole, and left black specks; blades and leaves let light through. `most` is the share it may take.
 */
export function airy<M extends NodeMaterial>(world: World, material: M, most: number): M {
  if (world.tier === "laptop") material.mrtNode = mrt({ velocity: vec4(velocity.xy, most * 0.7, most * 0.3) });
  return material;
}

/** A surface from the materials module that reads our parts instead of mesh attributes. */
export function surface(world: World, name: string, parts: Parts & { leaf?: V4; snow?: F }): NodeMaterial {
  const material = (world.material(name) as SurfaceMaterial).with(parts);
  material.positionNode = parts.position;
  return name === "leaf" ? airy(world, material, 0.6) : material;
}

// --- Drawing. ---

/** A strip of numbered corners shared by every plant mesh, four per part. */
export function cornerGeometry(parts: number): { index: BufferAttribute; blank: BufferAttribute } {
  const index = new Uint32Array(parts * 6);
  for (let q = 0; q < parts; q++) index.set([0, 1, 2, 2, 1, 3].map((c) => c + q * 4), q * 6);
  return { index: new BufferAttribute(index, 1), blank: new BufferAttribute(new Float32Array(parts * 12), 3) };
}

/** Triangles a mesh adds to a frame. Things that only cast shadows are drawn for two of the three shadow distances. */
export function cost(mesh: Mesh): number {
  const { geometry, visible, layers, castShadow } = mesh;
  if (!visible || !geometry.index) return 0;
  const many = (mesh as Partial<InstancedMesh>).isInstancedMesh ? mesh.count : (geometry as InstancedBufferGeometry).instanceCount;
  return (Math.min(geometry.index.count, geometry.drawRange.count) / 3) * many * (layers.mask === 2 ? 2 : castShadow ? 3 : 1);
}

/**
 * Instances of any shape that need at most `parts` parts each: one draw. The buffers are not marked dynamic,
 * because three.js uploads dynamic ones in full every frame, changed or not.
 */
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
}

const CELL = 16;

/** Chooses what to draw of each plant near the viewer. Far plants are left to impostors.ts. */
export class PlantField {
  readonly objects: Object3D[] = [];
  /** Metres at which pictures take over from built plants, for a plant 13 m tall. */
  readonly impostorFrom: number;
  private readonly batches: { wood: Batch[]; leaves: Batch[]; sprays: Batch[]; limbs: Batch; shadowWood: Batch[]; shadowSprays: Batch[] };
  private readonly cells = new Map<number, Plant[]>();
  private readonly frustum = new Frustum();
  private readonly matrix = new Matrix4();
  private readonly ball = new Sphere();
  private readonly eye = new Vector3();
  /** Full detail reaches this far for a tall tree; shrinks when a thicket would cost too much. */
  private reach: number;
  /** Set while `reach` still moves: the lists need another round although the view stands still. */
  settling = true;

  constructor(private readonly world: World, private readonly library: Library, plants: Plant[], sheet: Texture) {
    const budget = BUDGET[world.tier];
    this.reach = budget.full;
    this.impostorFrom = budget.impostor;
    for (const plant of plants) {
      const key = cellKey(plant.x, plant.z);
      const cell = this.cells.get(key);
      if (cell) cell.push(plant);
      else this.cells.set(key, [plant]);
    }
    const { most } = library;
    const corners = cornerGeometry(Math.max(most.wood, most.leaves, most.limbs * SIDES));
    const wood = surface(world, "bark", woodParts(library));
    const leaves = surface(world, "leaf", leafParts(library, null, "sharp"));
    const sprays = surface(world, "leaf", leafParts(library, sheet, world.tier === "laptop" ? "moving" : "sharp"));
    const shade = surface(world, "leaf", leafParts(library, sheet, "still"));
    const round = surface(world, "bark", limbParts(library));
    const ladder = (top: number, steps: number, material: NodeMaterial, layer: number) =>
      Array.from({ length: steps }, (_, i) => new Batch(Math.ceil(top / finer ** i), i === 0 ? 24 : Math.round(48 * 1.8 ** i), material, corners, layer));
    const { steps } = budget;
    // A plant is drawn with the next larger size that holds its parts. Finer steps waste fewer triangles for a few more draws.
    const finer = world.tier === "laptop" ? 1.7 : 2.2;
    this.batches = {
      wood: ladder(most.wood, steps.wood, wood, 0),
      leaves: ladder(most.leaves, steps.leaves, leaves, 0),
      sprays: ladder(most.sprays, steps.sprays, sprays, 0),
      limbs: new Batch(most.limbs * SIDES, 24, round, corners, 0),
      shadowWood: ladder(most.wood / 8, steps.shadow, wood, 1),
      shadowSprays: ladder(most.sprays / 1.5, steps.shadow, shade, 1),
    };
    for (const [name, list] of Object.entries(this.batches)) for (const { mesh } of [list].flat()) mesh.name = name;
    this.objects = Object.values(this.batches).flat().map((b) => b.mesh);
  }

  /** `others` is what the rest of nature draws at the moment: trees near by make do with what is left. */
  update(others = 0): void {
    const { camera, tier } = this.world;
    const budget = BUDGET[tier];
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
          // Hand over to the picture: its fade is finished at 1.2, so thin out after that.
          const leaving = 1 - smooth(1.2, 1.35, near / this.impostorFrom);
          const { reach } = this;
          // Close up every sprig is there; further away sprays of the same leaves take their place.
          const sprigs = 1 - smooth(1, 1.9, near / reach);
          const thinned = Math.min(1, (6 * reach) / near);
          // Bare ones only where single twigs no longer show, or they look like nests in the crown.
          const hasSprays = shape.sprays.length > 0;
          // A bare shrub is all stems: they cost little, and twigs would only be a haze between them.
          const stems = bare && !plant.evergreen && plant.trunk === 0 && hasSprays;
          // Conifers keep half of them close up as well: they fill the inside of the crown and hide the trunk.
          const taking = bare && !plant.evergreen ? smooth(1.3, 2.6, near / reach) : smooth(0.8, 1.6, near / reach);
          const sprays = stems ? 0 : Math.max(taking, plant.evergreen ? 0.5 : 0) * thinned * leaving;
          const spread = Math.min(1.3, thinned ** -0.5);
          // The stems of a shrub in leaf show below its crown at any distance.
          const least = plant.trunk === 0 && hasSprays ? 0.5 : 0;
          const wood = (stems ? 1 : Math.max(least, Math.min(1, (reach / Math.max(near, 0.1)) ** (hasSprays ? 1.7 : 1.3)))) * leaving;
          const leafy = plant.evergreen || !bare;
          this.ball.center.set(plant.x, plant.y + plant.height * 0.5, plant.z);
          this.ball.radius = Math.hypot(plant.height * 0.5, plant.spread) * 1.05;
          if (this.frustum.intersectsSphere(this.ball)) {
            const round = near < reach * 1.6 && shape.limbs.length > 0;
            if (round) this.batches.limbs.push(plant, 1, 1, false);
            this.add(this.batches.wood, plant, shape.wood.length / 8, wood * (leafy && hasSprays ? 0.7 : 1), 0, round);
            if (leafy) this.add(this.batches.leaves, plant, shape.leaves.length / 12, sprigs, 1, false);
            this.add(this.batches.sprays, plant, shape.sprays.length / 12, sprays, spread, false);
          }
          // Low plants float without the shade at their foot, so theirs reaches as far as that of trees.
          const cast = plant.trunk === 0 ? distance : near;
          if (cast < budget.shadow) {
            const kept = 1 - smooth(0.85, 1, cast / budget.shadow);
            this.add(this.batches.shadowWood, plant, shape.wood.length / 8, Math.min(0.12, wood * 0.3) * kept, 0, false);
            this.add(this.batches.shadowSprays, plant, shape.sprays.length / 12, Math.min(0.6, thinned) * kept, 1.2, false);
          }
        }
      }
    }
    for (const batch of all) batch.done();
    const now = all.reduce((sum, b) => sum + cost(b.mesh), 0);
    // More detail where there are few trees, less in a thicket. Moves slowly, and detail is seamless, so nobody sees it.
    const left = Math.max(budget.triangles - others, budget.triangles * 0.25);
    const wish = this.reach * Math.min(Math.max((left / Math.max(now, 1)) ** 0.5, 0.8), 1.25);
    const change = (Math.min(Math.max(wish, budget.full * 0.4), budget.full * 4) - this.reach) * 0.15;
    this.reach += change;
    this.settling = Math.abs(change) > this.reach * 0.004;
  }

  /** `grow` is the size of the parts, or 0 for wood, which is thickened to make up for what is left out. */
  private add(ladder: Batch[], plant: Plant, count: number, share: number, grow: number, round: boolean): void {
    const parts = count * share;
    if (parts < 3) return;
    let batch = ladder[0]!;
    for (const step of ladder) if (step.parts >= parts) batch = step;
    const s = Math.min(share, batch.parts / count);
    batch.push(plant, s, grow || this.library.widen[plant.shape]![Math.max(1, Math.round(s * 32))]!, round);
  }
}

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};
const key2 = (i: number, j: number) => (i + 512) * 1024 + j + 512;
const cellKey = (x: number, z: number) => key2(Math.floor(x / CELL), Math.floor(z / CELL));
