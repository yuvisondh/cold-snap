import {
  AddEquation, Color, CustomBlending, DoubleSide, DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry, LinearFilter, LinearMipmapLinearFilter, Mesh, NodeMaterial,
  OneFactor, OrthographicCamera, OneMinusSrcColorFactor, RenderTarget, RGFormat, Scene, type Node, type Object3D,
} from "three/webgpu";
import {
  atan, attribute, cameraProjectionMatrix, cos, cross, float, floor, Fn, fract, frameId, int, length, max, mix, normalLocal, normalize, screenCoordinate, select, sin,
  smoothstep, step, texture, varyingProperty, vec2, vec3, vec4,
} from "three/tsl";
import type { SurfaceMaterial } from "../materials";
import type { World } from "../world/world";
import type { Plant } from "./place";
import {
  across, along, BUDGET, column, cornerGeometry, facing, leafiness, quad, settle, shapeOf, viewer, type F, type I, type Library, type V2, type V3, type V4,
} from "./plants";
import { SPRIG_HALF } from "./grow";

/** Heights of the eye the pictures are taken from, in radians above level. */
const PITCH = [0.06, 0.74];
const TALL = 1.6;

/**
 * Far plants are pictures of the near ones, taken when the site loads: bare wood in one, leaves in the other, so
 * one set of pictures serves every season. All far plants together are a single draw.
 */
export class Impostors {
  readonly objects: Object3D[];
  private readonly geometry = new InstancedBufferGeometry();
  private readonly shadowGeometry = new InstancedBufferGeometry();
  private readonly data: InstancedBufferAttribute[];
  private readonly cells: { x: number; z: number; plants: Plant[] }[] = [];
  private at = { x: Infinity, z: Infinity };

  constructor(world: World, library: Library, plants: Plant[]) {
    const phone = world.tier === "phone";
    const turns = phone ? 4 : 6;
    const wide = BUDGET[world.tier].tile;
    const pictures = bake(world, library, turns, wide, Math.round(wide * TALL));

    const corners = cornerGeometry(1);
    this.data = ["place", "form", "detail"].map((name) => {
      const buffer = new InstancedBufferAttribute(new Float32Array(plants.length * 4), 4);
      buffer.setUsage(DynamicDrawUsage);
      for (const geometry of [this.geometry, this.shadowGeometry]) geometry.setAttribute(name, buffer);
      return buffer;
    });
    for (const geometry of [this.geometry, this.shadowGeometry]) {
      geometry.setIndex(corners.index);
      geometry.setAttribute("position", corners.blank);
      geometry.setAttribute("normal", corners.blank);
      geometry.instanceCount = 0;
    }

    const make = (shadow: boolean) => {
      const parts = pictureParts(library, pictures, turns, shadow, world.tier);
      const material = (world.material("leaf") as SurfaceMaterial).with(parts);
      material.positionNode = parts.position;
      const mesh = new Mesh(shadow ? this.shadowGeometry : this.geometry, material);
      mesh.frustumCulled = false;
      mesh.layers.set(shadow ? 1 : 0);
      mesh.castShadow = shadow;
      mesh.receiveShadow = !shadow;
      return mesh;
    };
    this.objects = [make(false), make(true)];

    const size = 48;
    const cells = new Map<string, Plant[]>();
    for (const plant of plants) {
      const key = `${Math.floor(plant.x / size)},${Math.floor(plant.z / size)}`;
      const cell = cells.get(key);
      if (cell) cell.push(plant);
      else cells.set(key, [plant]);
    }
    for (const [key, list] of cells) {
      const [i, j] = key.split(",").map(Number) as [number, number];
      // Trees first, so shrubs can be left out where they are too far to see.
      this.cells.push({ x: (i + 0.5) * size, z: (j + 0.5) * size, plants: list.sort((a, b) => b.importance - a.importance) });
    }
  }

  /** Puts nearby plants first, which is all shadows need. Only when the viewer has moved a good way. */
  update(eye: { x: number; z: number }): void {
    if (Math.hypot(eye.x - this.at.x, eye.z - this.at.z) < 10) return;
    this.at = { x: eye.x, z: eye.z };
    const away = (c: { x: number; z: number }) => Math.hypot(c.x - eye.x, c.z - eye.z);
    this.cells.sort((a, b) => away(a) - away(b));
    const [place, form, detail] = this.data.map((d) => d.array as Float32Array) as [Float32Array, Float32Array, Float32Array];
    let count = 0;
    let shadows = 0;
    for (const cell of this.cells) {
      const distance = away(cell);
      for (const p of cell.plants) {
        if (p.trunk === 0 && distance > 60 + 330 * p.importance) break;
        const i = count++ * 4;
        place[i] = p.x, place[i + 1] = p.y, place[i + 2] = p.z, place[i + 3] = p.turn;
        form[i] = p.wide, form[i + 1] = p.tall, form[i + 2] = p.shape, form[i + 3] = p.kind;
        detail[i] = p.luck, detail[i + 1] = p.importance;
      }
      if (distance < 250) shadows = count;
    }
    this.geometry.instanceCount = count;
    this.shadowGeometry.instanceCount = shadows;
    for (const buffer of this.data) {
      buffer.clearUpdateRanges();
      buffer.addUpdateRange(0, count * 4);
      buffer.needsUpdate = true;
    }
  }
}

interface Pictures {
  wood: RenderTarget;
  leaves: RenderTarget;
}

/** Where picture `turn`, `pitch` of a shape sits in the atlas: column and row. */
const tileOf = (shape: F, turn: F, pitch: F, turns: number): V2 => vec2(turn.add(pitch.mul(turns)), shape);

/** The directions right, up and towards the eye for a picture taken from `angle` round and `pitch` up. */
const view = (angle: F, pitch: F) => {
  const [sa, ca, sp, cp] = [sin(angle), cos(angle), sin(pitch), cos(pitch)];
  return { right: vec3(ca, 0, sa.negate()), up: vec3(sa.mul(sp).negate(), cp, ca.mul(sp).negate()), eye: vec3(sa.mul(cp), sp, ca.mul(cp)) };
};

/** What a picture covers: half its width, its lowest point and its height, in the shape's own metres. */
const frame = (size: V4, pitch: F) => {
  const half = size.y.mul(1.03);
  const low = half.mul(sin(pitch)).negate();
  return { half, low, high: size.x.mul(1.02).mul(cos(pitch)).sub(low.mul(2)) };
};

function bake(world: World, library: Library, turns: number, wide: number, tall: number): Pictures {
  const { renderer } = world;
  const columns = turns * PITCH.length;
  const rows = library.shapes.length;
  const target = (depthBuffer: boolean) => new RenderTarget(columns * wide, rows * tall, {
    format: RGFormat, depthBuffer, generateMipmaps: true, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter,
  });
  const pictures = { wood: target(false), leaves: target(true) };

  const tiles = new Float32Array(columns * rows * 4);
  for (let r = 0, i = 0; r < rows; r++) for (let c = 0; c < columns; c++) tiles.set([r, c % turns, Math.floor(c / turns), 0], 4 * i++);
  const tile = attribute<"vec4">("tile", "vec4");
  const pitch = select(tile.z.greaterThan(0.5), float(PITCH[1]!), float(PITCH[0]!));
  const eye = view(tile.y.mul((Math.PI * 2) / turns), pitch);
  const row = library.shape(int(tile.x).mul(2)).toVar();
  const size = library.shape(int(tile.x).mul(2).add(1)).toVar();
  const box = frame(size, pitch);
  const project = (p: V3): V2 => vec2(p.dot(eye.right).div(box.half).mul(0.5).add(0.5), p.dot(eye.up).sub(box.low).div(box.high));
  const clip = (at: V2, depth: F, shown: Node<"bool">): V4 => {
    const place = tileOf(tile.x, tile.y, tile.z, turns).add(vec2(at.x, at.y.oneMinus())).div(vec2(columns, rows));
    return select(shown, vec4(place.x.mul(2).sub(1), float(1).sub(place.y.mul(2)), depth, 1), vec4(0, 0, -5, 1));
  };

  const wood = new NodeMaterial();
  const cover = varyingProperty("float", "vCover");
  const tone = varyingProperty("float", "vTone");
  wood.vertexNode = Fn(() => {
    const start = int(row.x).add(quad.mul(2));
    const a = library.wood(start).toVar();
    const b = library.wood(start.add(1)).toVar();
    const here = mix(a, b, along).toVar();
    const axis = project(b.xyz).sub(project(a.xyz)).mul(vec2(wide, tall)).toVar();
    const side = vec2(axis.y.negate(), axis.x).div(max(length(axis), 0.001));
    // Never thinner than a pixel: finer twigs become fainter instead of breaking up.
    const texel = box.half.mul(2 / wide);
    const drawn = max(here.w, texel.mul(0.55));
    cover.assign(here.w.div(drawn));
    tone.assign(smoothstep(0.004, 0.024, here.w));
    const at = project(here.xyz).add(side.mul(across.mul(drawn).div(texel)).div(vec2(wide, tall)));
    return clip(at, float(0.5), float(quad).lessThan(row.y));
  })();
  wood.fragmentNode = vec4(cover, cover.mul(tone), 0, 1);
  Object.assign(wood, {
    side: DoubleSide, transparent: true, depthTest: false, depthWrite: false, blending: CustomBlending, blendEquation: AddEquation,
    blendSrc: OneFactor, blendDst: OneMinusSrcColorFactor,
  });

  const leaves = new NodeMaterial();
  const at = varyingProperty("vec2", "vAt");
  const shade = varyingProperty("float", "vShade");
  leaves.vertexNode = Fn(() => {
    const start = int(row.z).add(quad.mul(3));
    const a = library.leaves(start).toVar();
    const b = library.leaves(start.add(1)).toVar();
    const c = library.leaves(start.add(2)).toVar();
    const best = normalize(cross(b.xyz, eye.eye)).toVar();
    const spin = c.x.mul(43.7);
    const own = normalize(cross(b.xyz, vec3(sin(spin), cos(spin.mul(1.7)), cos(spin)))).toVar();
    own.mulAssign(select(own.dot(best).lessThan(0), float(-1), float(1)));
    const p = a.xyz.add(b.xyz.mul(a.w.mul(along))).add(normalize(mix(own, best, 0.55)).mul(b.w.mul(across))).toVar();
    // Every kind that uses this shape has the same sprig, written beside the tile.
    const cell = float(tile.w);
    at.assign(vec2(cell.mod(4), step(cell, 3.5)).add(vec2(across.mul(SPRIG_HALF).add(0.5), along.mul(0.985).add(0.005))).mul(vec2(0.25, 0.5)));
    shade.assign(c.y.mul(fract(c.x.mul(31.7)).mul(0.25).add(0.85)));
    return clip(project(p), p.dot(eye.eye).div(size.x.add(size.y).mul(2)).negate().add(0.5), float(quad).lessThan(row.w));
  })();
  const mask = (world.material("leaf") as SurfaceMaterial).with({ uv: at }).maskNode!;
  leaves.fragmentNode = Fn(() => {
    (mask as Node<"bool">).not().discard();
    return vec4(1, shade, 0, 1);
  })();
  leaves.side = DoubleSide;

  library.names.forEach((name, k) => {
    const kind = library.kinds[name]!;
    kind.shapes.forEach((_, s) => {
      for (let c = 0; c < columns; c++) tiles[((library.first[k]! + s) * columns + c) * 4 + 3] = kind.cell;
    });
  });

  const camera = new OrthographicCamera();
  const old = renderer.getRenderTarget();
  const mrt = renderer.getMRT();
  renderer.setMRT(null);
  const clear = renderer.getClearAlpha();
  const colour = renderer.getClearColor(new Color());
  renderer.setClearColor(0x000000, 0);
  for (const [list, material, numbers] of [["wood", wood, 8], ["leaves", leaves, 12]] as const) {
    const parts = Math.max(...library.shapes.map((s) => s[list].length / numbers));
    const corners = cornerGeometry(parts);
    const geometry = new InstancedBufferGeometry();
    geometry.setIndex(corners.index);
    geometry.setAttribute("position", corners.blank);
    geometry.setAttribute("tile", new InstancedBufferAttribute(tiles, 4));
    geometry.instanceCount = columns * rows;
    const mesh = new Mesh(geometry, material);
    mesh.frustumCulled = false;
    const scene = new Scene();
    scene.add(mesh);
    renderer.setRenderTarget(pictures[list]);
    renderer.render(scene, camera);
    geometry.dispose();
    material.dispose();
  }
  renderer.setRenderTarget(old);
  renderer.setMRT(mrt);
  renderer.setClearColor(colour, clear);
  return pictures;
}

const place = attribute<"vec4">("place", "vec4");
const form = attribute<"vec4">("form", "vec4");
const detail = attribute<"vec4">("detail", "vec4");

/** Noise that is different at every pixel, and every frame when the picture is smoothed over time. */
export const grain = (moving: boolean): F => {
  const at = moving ? screenCoordinate.xy.add(float(frameId).mod(32).mul(5.588238)) : screenCoordinate.xy;
  return fract(fract(at.dot(vec2(0.06711056, 0.00583715))).mul(52.9829189));
};

function pictureParts(library: Library, pictures: Pictures, turns: number, shadow: boolean, tier: World["tier"]) {
  const budget = BUDGET[tier];
  const rows = library.shapes.length;
  const columns = turns * PITCH.length;
  const uvA = varyingProperty("vec2", "vPicA");
  const uvB = varyingProperty("vec2", "vPicB");
  /** Share of the next view round, how much of the plant shows, leaves left, luck. */
  const mixOut = varyingProperty("vec4", "vPicMix");
  const barkOut = varyingProperty("vec3", "vPicBark");
  const twigOut = varyingProperty("vec3", "vPicTwig");
  const leafOut = varyingProperty("vec3", "vPicLeaf");
  const fallOut = varyingProperty("vec3", "vPicFall");

  const position = Fn(() => {
    const size = shapeOf(library, form.z, 1).toVar();
    const root = place.xyz;
    const middle = root.add(vec3(0, size.x.mul(form.y).mul(0.5), 0));
    const eye = facing(middle).toVar();
    const angle = atan(eye.x, eye.z).toVar();
    const high = eye.y.asin().greaterThan(detail.x.mul(0.16).add(0.3));
    const pitch = select(high, float(PITCH[1]!), float(PITCH[0]!)).toVar();
    const { right, up } = view(angle, pitch);
    const box = frame(size, pitch);
    const x = across.mul(box.half);
    const y = box.low.add(along.mul(box.high));
    const p = root.add(right.mul(x).add(up.mul(y)).mul(vec3(form.x, form.y, form.x)));

    const turn = fract(angle.sub(place.w).div(Math.PI * 2).add(1)).mul(turns).toVar();
    const first = floor(turn);
    const at = vec2(across.mul(0.5).add(0.5), along.oneMinus());
    const tile = (t: F) => tileOf(form.z, t.mod(turns), select(high, float(1), float(0)), turns).add(at).div(vec2(columns, rows));
    uvA.assign(tile(first));
    uvB.assign(tile(first.add(1)));

    const near = length(viewer.sub(root).mul(vec3(1, 0.6, 1))).div(detail.y).toVar();
    // The widest shadow map shows every tree as a picture; the sharp ones only those without a built shadow.
    const widest = column(cameraProjectionMatrix, 0).x.lessThan(2 / 150);
    const shown = shadow ? select(widest, float(1), smoothstep(budget.shadow * 0.85, budget.shadow, near)) : smoothstep(budget.impostor, budget.impostor * 1.2, near);
    const kind = int(form.w).mul(4);
    const leaf = library.kind(kind.add(2)).toVar();
    const fall = library.kind(kind.add(3)).toVar();
    const luck = detail.x.mul(0.24).add(0.88);
    mixOut.assign(vec4(smoothstep(0.35, 0.65, fract(turn)), shown, leafiness(fall.w, detail.x), detail.x));
    barkOut.assign(library.kind(kind).rgb.mul(detail.x.mul(0.3).add(0.85)));
    twigOut.assign(library.kind(kind.add(1)).rgb.mul(detail.x.mul(0.3).add(0.85)));
    leafOut.assign(leaf.rgb.mul(luck));
    fallOut.assign(fall.rgb.mul(luck));
    // Rounded like a crown: the edges face sideways, the top faces the sky.
    normalLocal.assign(normalize(right.mul(across.mul(0.85)).add(vec3(0, along.mul(0.95).add(0.05), 0)).add(eye.mul(0.75))));
    return settle(select(shown.lessThan(0.004), vec3(0, -1e4, 0), p));
  })();

  const noise = grain(!shadow && tier === "laptop").toVar();
  const at = select(fract(noise.mul(7.13)).lessThan(mixOut.x), uvB, uvA).toVar();
  const slope = [uvA.dFdx(), uvA.dFdy()] as const;
  const wood = texture(pictures.wood.texture, at).grad(...slope).rg.toVar();
  const leaves = texture(pictures.leaves.texture, at).grad(...slope).rg.toVar();
  const leafCover = leaves.x.mul(mixOut.z).mul(1.15).clamp(0, 1);
  const woodCover = wood.x.mul(1.25).clamp(0, 1);
  const cover = leafCover.add(woodCover.mul(leafCover.oneMinus()));
  const isLeaf = leafCover.div(max(cover, 0.001)).toVar();
  const shown = cover.mul(mixOut.y).greaterThan(shadow ? noise.mul(0.7).add(0.15) : tier === "phone" ? noise.mul(0.4).add(0.3) : noise.mul(0.92).add(0.04));
  const tone = wood.y.div(max(wood.x, 0.001));
  const shade = leaves.y.div(max(leaves.x, 0.001));
  const picked = select(isLeaf.greaterThan(fract(noise.mul(3.71)).mul(0.6).add(0.2)), float(1), float(0));
  return {
    position,
    uv: at as V2,
    tint: mix(mix(twigOut, barkOut, tone), leafOut, picked) as V3,
    autumn: fallOut as V3,
    wear: vec4(mix(float(1), shade, picked), 0, 0, mixOut.w) as V4,
    leaf: vec4(0.48, picked.mul(0.6), 0.25, select(shown, float(1), float(0))) as V4,
  };
}

export type { I };
