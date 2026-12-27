import {
  DoubleSide, MeshPhysicalNodeMaterial, PhysicalLightingModel, Vector4,
  type LightingModelDirectInput, type Node, type NodeBuilder,
} from "three/webgpu";
import {
  attribute, cameraViewMatrix, cameraWorldMatrix, cross, dFdx, dFdy, diffuseColor, faceDirection, float, floor, Fn, fract, If, instanceIndex, int, materialColor, materialReference, max, mix,
  normalGeometry, normalView, normalViewGeometry, positionGeometry, positionView, positionViewDirection, property, roughness, select, smoothstep, textureSize, uniform, uv, vec2, vec3, vec4,
} from "three/tsl";
import { shared } from "../world/shared";
import type { Textures } from "./load";
import { LAYERS, type LayerName } from "./textures";

export type F = Node<"float">;
export type V2 = Node<"vec2">;
export type V3 = Node<"vec3">;
export type V4 = Node<"vec4">;

/** What a mesh can feed a surface instead of its attributes. Colours are linear albedo. */
export interface Inputs {
  uv?: V2;
  tint?: V3;
  autumn?: V3;
  /** Red openness to the sky, green worn edges, blue dirt, alpha a random number. */
  wear?: V4;
  /** Leaves only: replaces the leaf picture. Red brightness, green twig 0 to leaf 1, blue thickness, alpha coverage. */
  leaf?: V4;
  /** Leaves only: how much snow can lie here, 0 to 1. */
  snow?: F;
  /** Grass only: from lawn colour (0) to straw (1). Blades turn one after the other. */
  dry?: F;
}

/** Every material this folder returns. Clones share textures and shader programs. */
export class SurfaceMaterial extends MeshPhysicalNodeMaterial {
  /** Resolves once the pictures this surface reads are on the graphics chip. Until then it draws flat stand-ins, so wait for it before you photograph the surface or keep one of its textures. */
  ready: Promise<void> = Promise.resolve();
  uvNode: V2 | null = null;
  tintNode: V3 | null = null;
  autumnNode: V3 | null = null;
  wearNode: V4 | null = null;
  leafNode: V4 | null = null;
  /** Leaves: how much snow can lie here. Ground, from streets: how close the sheet of snow is, 1 at its rim. Both 0 to 1. */
  snowNode: F | null = null;
  dryNode: F | null = null;
  /**
   * Ground only, from streets: x charcoal instead of pale pavers, y the flush concrete strip around them, both 0 to 1.
   * z metres to the edge of the paving, negative in the lawn; w how far to trust z, which is only known near the camera.
   */
  layNode: V4 | null = null;
  /** Light that enters and leaves again: rgb its colour, alpha the share that comes through from behind. */
  scatterNode: V4 | null = null;
  /** With `scatterNode`: so thin that the light of the sky behind comes through too, as in leaves. */
  sheet = false;
  /** Double glazing: the normal of the pane behind, in view space. It mirrors the surroundings a second time. */
  innerNode: V3 | null = null;
  /** Ground only: where it is wet enough to mirror real buildings, trees and lamps and not just the sky, 0 to 1. */
  poolNode: F | null = null;
  /** Vehicles: how much of the sky's brightness their sides find in the street they mirror, 0 to 1. */
  streetNode: F | null = null;
  /** Rebuilds `maskNode` for a clone's inputs. Shadows use the mask too, where no material is at hand. */
  maskFor: ((material: SurfaceMaterial) => Node<"bool">) | null = null;
  /** Numbers for the shared shader; see `Look` in solid.ts. */
  readonly a = new Vector4();
  readonly b = new Vector4();
  readonly c = new Vector4();
  readonly d = new Vector4();
  readonly e = new Vector4();
  readonly f = new Vector4();

  /** A copy that reads the given nodes instead of the mesh's attributes. */
  with(inputs: Inputs): SurfaceMaterial {
    const copy = this.clone();
    copy.uvNode = inputs.uv ?? this.uvNode;
    copy.tintNode = inputs.tint ?? this.tintNode;
    copy.autumnNode = inputs.autumn ?? this.autumnNode;
    copy.wearNode = inputs.wear ?? this.wearNode;
    copy.leafNode = inputs.leaf ?? this.leafNode;
    copy.snowNode = inputs.snow ?? this.snowNode;
    copy.dryNode = inputs.dry ?? this.dryNode;
    if (this.maskFor) copy.maskNode = this.maskFor(copy);
    return copy;
  }

  override setupLightingModel(): PhysicalLightingModel {
    return this.poolNode ? new PoolModel() : this.sheet ? new SheetModel() : this.scatterNode ? new ScatterModel() : this.innerNode ? new PaneModel() : this.streetNode ? new StreetModel() : new PhysicalLightingModel();
  }
}

/** Snow, ice, skin and leaves: light bends round the shadow line and shines through from behind. */
class ScatterModel extends PhysicalLightingModel {
  override direct(light: LightingModelDirectInput, builder: NodeBuilder): void {
    const scatter = (builder.material as SurfaceMaterial).scatterNode!;
    const facing = normalView.dot(light.lightDirection as V3);
    const wrapped = facing.add(0.5).div(1.5).clamp(0, 1).pow(2).sub(facing.clamp(0, 1)).max(0);
    const against = positionViewDirection.negate().dot(light.lightDirection as V3).clamp(0, 1).pow(4).mul(1.5).add(0.6);
    const through = facing.negate().clamp(0, 1).mul(scatter.a).mul(against);
    (light.reflectedLight.directDiffuse as V3).addAssign((light.lightColor as V3).mul(scatter.rgb).mul(diffuseColor.rgb).mul(wrapped.add(through)).div(Math.PI));
    super.direct(light, builder);
  }
}

/** Radiance from a world direction, given by the lighting module. */
interface Surroundings {
  (direction: V3, roughness: F): V3;
  /** Where the direction meets a building or the ground: xyz, and w = 1, or w = 0 for open sky. */
  hit?(direction: V3): V4;
  /** Radiance from the real surroundings, once `hit` is known. */
  mirror?(direction: V3, roughness: F, hit: V4): V3;
}

/** Leaves: what the sky sends from behind comes through as well, not only the sun. */
class SheetModel extends ScatterModel {
  /** Whole sprigs share one direction, so the sun would glint on all their leaves at once. In a real crown few of them face it. */
  override direct(light: LightingModelDirectInput, builder: NodeBuilder): void {
    const shine = light.reflectedLight.directSpecular as V3;
    const before = shine.toVar();
    super.direct(light, builder);
    shine.assign(mix(before, shine, 0.2));
  }

  override indirectDiffuse(builder: NodeBuilder): void {
    super.indirectDiffuse(builder);
    const scatter = (builder.material as SurfaceMaterial).scatterNode!;
    const { ambientOcclusion, irradiance, reflectedLight } = (builder as unknown as { context: { ambientOcclusion: F; irradiance: V3; reflectedLight: { indirectDiffuse: V3 } } }).context;
    reflectedLight.indirectDiffuse.addAssign(irradiance.mul(ambientOcclusion).mul(scatter.rgb).mul(scatter.a.mul(1.5)).mul(diffuseColor.rgb).div(Math.PI));
  }
}

/** Two panes a finger apart. They never lie quite parallel, so everything they mirror is seen twice, slightly shifted. */
class PaneModel extends PhysicalLightingModel {
  indirectRadiance(at: Surroundings, builder: NodeBuilder): void {
    const mirrored = (normal: V3) => positionViewDirection.negate().reflect(normal).normalize().transformDirection(cameraWorldMatrix) as V3;
    const [front, back] = [mirrored(normalView as V3).toVar(), mirrored((builder.material as SurfaceMaterial).innerNode!)];
    const hit = at.hit?.(front).toVar();
    const see = (direction: V3) => (hit ? at.mirror!(direction, roughness as F, hit) : at(direction, roughness as F));
    (builder as unknown as { context: { radiance: { addAssign(value: V3): void } } }).context.radiance.addAssign(see(front).add(see(back)).mul(0.5));
  }
}

/** Vehicles: smooth sides mirror the street beside them, which the blurred sky knows nothing of. */
class StreetModel extends PhysicalLightingModel {
  override indirectRadiance(at: Surroundings, builder: NodeBuilder): void {
    const street = (builder.material as SurfaceMaterial).streetNode!;
    super.indirectRadiance((direction: V3, blur: F) => at(direction, blur).mul(street) as unknown as V3, builder);
  }
}

/** Ground with puddles. */
class PoolModel extends ScatterModel {
  override indirectRadiance(at: Surroundings, builder: NodeBuilder): void {
    const { hit, mirror } = at;
    const pool = (builder.material as SurfaceMaterial).poolNode!;
    super.indirectRadiance(!hit || !mirror ? at : (direction: V3, blur: F) => Fn(() => {
      const light = at(direction, blur).toVar();
      If(pool.greaterThan(0.01), () => { light.assign(mix(light, mirror(direction, blur, hit(direction)), pool)); });
      return light;
    })(), builder);
  }
}

// --- Results of a surface's main function, read by the material's other slots. ---

export const out = {
  rough: property("float", "sRough"),
  metal: property("float", "sMetal"),
  normal: property("vec3", "sNormal"),
  open: property("float", "sOpen"),
  glow: property("vec3", "sGlow"),
  scatter: property("vec4", "sScatter"),
  /** Normal of the inner pane, and the colour glass mirrors at a right angle. */
  inner: property("vec3", "sInner"),
  coat: property("vec3", "sCoat"),
  /** Strength of reflections. */
  gloss: property("float", "sGloss"),
  pool: property("float", "sPool"),
};

/** Connects a function that returns the colour and fills `out`. */
export function connect(material: SurfaceMaterial, colour: Node<"vec3"> | Node<"vec4">, uses: { glow?: boolean; scatter?: boolean; street?: boolean } = {}): SurfaceMaterial {
  material.colorNode = colour;
  material.roughnessNode = out.rough;
  material.metalnessNode = out.metal;
  material.normalNode = out.normal;
  material.aoNode = out.open;
  if (uses.glow) material.emissiveNode = out.glow;
  if (uses.scatter) material.scatterNode = out.scatter;
  if (uses.street) material.streetNode = out.gloss;
  return material;
}

// --- What the mesh or a clone supplies. ---

const surfaceOf = (builder: NodeBuilder) => builder.material as SurfaceMaterial;

/** Metres along the surface. Meshes without uvs are mapped from their own axes. */
export const surfaceUv = /*@__PURE__*/ Fn((builder: NodeBuilder): V2 => {
  const given = surfaceOf(builder).uvNode;
  if (given) return vec2(given);
  if (builder.geometry!.hasAttribute("uv")) return uv();
  const n = normalGeometry.abs();
  const p = positionGeometry;
  return select(n.y.greaterThan(0.7), p.xz, select(n.x.greaterThan(n.z), p.zy, p.xy));
});

/** Base colour: a node, the mesh's `tint` (three linear numbers, or four bytes to be squared), or the name's colour. */
export const surfaceTint = /*@__PURE__*/ Fn((builder: NodeBuilder): V3 => {
  const given = surfaceOf(builder).tintNode;
  if (given) return vec3(given);
  const tint = builder.geometry!.getAttribute("tint");
  if (!tint) return (materialColor as unknown as V4).rgb;
  if (tint.itemSize === 3) return attribute<"vec3">("tint", "vec3");
  const packed = attribute<"vec4">("tint", "vec4").rgb;
  return packed.mul(packed);
});

export const surfaceSnow = /*@__PURE__*/ Fn((builder: NodeBuilder): F => {
  const given = surfaceOf(builder).snowNode;
  return given ? float(given) : float(0);
});

export const surfaceLay = /*@__PURE__*/ Fn((builder: NodeBuilder): V4 => {
  const given = surfaceOf(builder).layNode;
  return given ? vec4(given) : vec4(0);
});

export const surfaceWear = /*@__PURE__*/ Fn((builder: NodeBuilder): V4 => {
  const given = surfaceOf(builder).wearNode;
  if (given) return vec4(given);
  const colour = builder.geometry!.getAttribute("color");
  if (!colour) return vec4(1, 0, 0, 0.5);
  return colour.itemSize === 4 ? attribute<"vec4">("color", "vec4") : vec4(attribute<"vec3">("color", "vec3"), 0.5);
});

/** How freshly ploughed snow is, 0 to 1. Only from a `wear` node: in vertex colours the fourth value means something else. */
export const surfaceBroken = /*@__PURE__*/ Fn((builder: NodeBuilder): F => {
  const given = surfaceOf(builder).wearNode;
  return given ? vec4(given).a : float(0);
});

/** Moves noise per copy, so instanced things are not stained alike. */
export const instanceShift = vec2(float(instanceIndex).mul(3.71), float(instanceIndex).mul(1.37));

export const look = (name: "a" | "b" | "c" | "d" | "e" | "f") => materialReference(name, "vec4") as unknown as V4;

// --- Sampling. ---

export type Sampler = ReturnType<typeof sampler>;

/** Reads a layer at a position in metres. Give the slopes `dx` and `dy` inside a branch or loop. */
export function sampler(layers: Textures["layers"]) {
  const at = (layer: Node<"int">, coord: V2, dx?: V2, dy?: V2): V4 => {
    const sample = layers.sample(coord).depth(layer);
    return (dx && dy ? sample.grad(dx, dy) : sample) as unknown as V4;
  };
  return {
    at,
    /**
     * Reads a layer from two shifted places and swaps between them along `drift` (slow noise, 0 to 1), so its repeat
     * cannot be seen on a long wall. Shifts are eighths of a tile, which keeps boards in line.
     */
    loose(layer: Node<"int">, coord: V2, drift: F, dx: V2, dy: V2): V4 {
      const k = drift.mul(9);
      const shifted = (n: F) => at(layer, coord.add(fract(n.mul(vec2(0.375, 0.625)))), dx, dy).toVar();
      const [one, two] = [shifted(floor(k)), shifted(floor(k).add(1))];
      return mix(one, two, smoothstep(0.25, 0.75, fract(k).sub(one.r.sub(two.r).mul(0.3))));
    },
    layer(name: LayerName, metres: V2, dx?: V2, dy?: V2): V4 {
      const [index, size] = LAYERS[name];
      return at(int(index), metres.div(size), dx?.div(size), dy?.div(size));
    },
    /** Four soft patterns: broad, medium, vertical streaks, fine. `size` is the metres one repeat covers. */
    noise: (metres: V2, size: number): V4 => at(int(LAYERS.noise[0]), metres.div(size)),
    /** The same patterns without anything finer than `least` metres, for shapes with smooth outlines. `pixel` is the width of a pixel in metres. */
    soft: (metres: V2, size: number, least: number, pixel: F): V4 =>
      layers.sample(metres.div(size)).depth(int(LAYERS.noise[0])).level(max(pixel, least).div(size).mul(float(textureSize(layers, 0).x)).log2()) as unknown as V4,
  };
}

/** Two directions along the surface, following growing u and v, in view space. Correct for any uvs. */
export const tangents = (coord: V2, normal: V3): { t: V3; b: V3 } => {
  const [px, py, sx, sy] = [dFdx(positionView), dFdy(positionView), dFdx(coord), dFdy(coord)];
  const across = cross(py, normal);
  const along = cross(normal, px);
  const t = across.mul(sx.x).add(along.mul(sy.x)).toVar();
  const b = across.mul(sx.y).add(along.mul(sy.y)).toVar();
  const scale = t.dot(t).max(b.dot(b)).max(1e-20).inverseSqrt().toVar();
  return { t: t.mul(scale), b: b.mul(scale) };
};

/** Tilts the surface by packed slopes (0.5 is flat). */
export const bump = (normal: V3, t: V3, b: V3, slopes: V2, strength: F | number): V3 => {
  const s = slopes.sub(0.5).mul(2).mul(strength);
  return normal.add(t.mul(s.x)).add(b.mul(s.y)).normalize();
};

/** The mesh's own normal, facing the viewer on two-sided surfaces. */
export const plainNormal = /*@__PURE__*/ Fn((builder: NodeBuilder): V3 =>
  builder.material!.side === DoubleSide ? normalViewGeometry.mul(faceDirection) : normalViewGeometry.toVec3());

/** How much a view-space direction points up, -1 to 1. */
export const upward = (direction: V3): F => direction.dot(cameraViewMatrix.mul(vec4(0, 1, 0, 0)).xyz);

export const luminance = (colour: V3): F => colour.dot(vec3(0.2126, 0.7152, 0.0722));

// --- Weather that only surfaces need, set by index.ts each frame. ---

export const local = {
  /** 0 to 1: rime on cold surfaces, puddles frozen over, rain falling now. */
  frost: uniform(0),
  frozen: uniform(0),
  /** Meltwater and rain running off, 0 to 1. */
  stream: uniform(0),
  rain: uniform(0),
};

export const SNOW = vec3(0.79, 0.81, 0.84);
/** What wheels throw up: `dust` in summer, dried road salt while snow lies about. */
export const spray = (dust: V3): V3 => mix(dust, vec3(0.42, 0.42, 0.41), smoothstep(0.02, 0.4, shared.snowCover)) as V3;

/** Snow lying on things: thick on open tops, thin at edges and under cover, caught on ledges of rough walls. */
export function snowMask(up: F, ledge: F, open: F, noise: F, height: F): F {
  const shelf = smoothstep(0.3, 0.8, mix(up, ledge, 0.3));
  const amount = shared.snowCover.mul(1.5).mul(shelf).mul(open.mul(1.25).sub(0.25).clamp(0, 1));
  return smoothstep(0.12, 0.36, amount.sub(noise.mul(0.42)).sub(height.mul(0.16)));
}

/** Water darkens open-grained materials and makes everything smoother. Changes `colour` and `rough`. */
export function soak(colour: V3, rough: F, wet: F, porous: F): void {
  colour.mulAssign(mix(float(1), mix(float(0.92), float(0.42), porous), wet));
  rough.assign(mix(rough, mix(float(0.12), float(0.42), porous), wet.mul(0.85)));
}
