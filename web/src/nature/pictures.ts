import {
  AddEquation, Color, CustomBlending, DepthTexture, DoubleSide, InstancedBufferAttribute, InstancedBufferGeometry, LinearFilter, LinearMipmapLinearFilter, Mesh, NoBlending, NodeMaterial, OneFactor,
  OneMinusSrcAlphaFactor, OneMinusSrcColorFactor, OrthographicCamera, RenderTarget, RGBAFormat, Scene, type Texture,
} from "three/webgpu";
import { attribute, cos, cross, float, floor, Fn, fract, int, length, max, mix, normalize, select, sin, smoothstep, step, texture, varyingProperty, vec2, vec3, vec4 } from "three/tsl";
import type { World } from "../world/world";
import { SPRIG_HALF } from "./grow";
import { CELL } from "./species";
import { across, along, cornerGeometry, quad, shapeOf, unfold, type F, type Library, type V2, type V3, type V4 } from "./plants";

/** Plants lower than this many metres are photographed as shrubs. */
const SHRUB = 3;

/** One picture: a shape seen from `angle` round and `pitch` above level, at a column and row of the sheet, with one kind of sprig. */
export interface Shot {
  shape: number;
  column: number;
  row: number;
  cell: number;
  angle: number;
  pitch: number;
}

/** The directions right, up and towards the eye for a picture. */
export const view = (angle: F, pitch: F) => {
  const [sa, ca, sp, cp] = [sin(angle), cos(angle), sin(pitch), cos(pitch)];
  return { right: vec3(ca, 0, sa.negate()), up: vec3(sa.mul(sp).negate(), cp, ca.mul(sp).negate()), eye: vec3(sa.mul(cp), sp, ca.mul(cp)) };
};

/** What a picture covers: half its width, its lowest point and its height, in the shape's own metres. */
export const frame = (height: F, spread: F, pitch: F) => {
  const half = spread.mul(1.03);
  const low = half.mul(sin(pitch)).negate();
  return { half, low, high: height.mul(1.02).mul(cos(pitch)).sub(low.mul(2)) };
};

/** Where in the pictures of whole twigs a corner of a card looks. */
export const twigAt = (cell: F, x: F, y: F): V2 => vec2(cell.mod(4), floor(cell.div(4))).add(vec2(x.mul(0.5 / 1.03).add(0.5), y.div(1.02).oneMinus())).mul(vec2(0.25, 0.5));

/**
 * The sheet of sprigs that the leaf surface cuts its shapes from, or null while it is still being painted: until then
 * the materials module shows a single pixel without any leaf, and pictures taken of that are of bare trees.
 */
export function sprigSheet(world: Pick<World, "material">): Texture | null {
  let sheet: Texture<{ width: number }> | null = null;
  (world.material("leaf") as NodeMaterial).maskNode!.traverse((node: unknown) => {
    const { isTextureNode, value } = node as { isTextureNode?: boolean; value: Texture<{ width: number }> };
    if (isTextureNode) sheet = value;
  });
  if (!sheet) throw new Error("The leaf surface has no picture");
  return (sheet as Texture<{ width: number }>).image.width > 1 ? sheet : null;
}

/** A sheet of pictures that stays empty until `take` draws it with the finished sprigs. */
export interface Pictures {
  target: RenderTarget;
  take(sprigs: Texture): void;
}

/**
 * Draws shapes into a sheet of small pictures, once, as soon as the sprigs are painted. Values are multiplied by coverage, so
 * smaller versions of the sheet average correctly. A `leaf` sheet can stand in for the leaf surface's own picture:
 * red brightness, green 0 for wood to 1 for leaf, blue thickness, alpha coverage. A `parts` sheet keeps wood and
 * leaves apart, so one picture serves summer and winter: red and green are wood and its tone, blue and alpha
 * leaves and their shade. With `twigs`, the pictures of whole twigs, trees are made of those: single sprigs are
 * smaller than a pixel of a far tree and would get lost. On shrubs the sprigs are large enough to see, so they lie in
 * front of the twigs. A pine carries its needles in tufts with sky between them, which whole twigs would fill.
 */
export function photograph(world: World, library: Library, shots: Shot[], columns: number, rows: number, wide: number, tall: number, sheet: "leaf" | "parts", twigs?: Texture): Pictures {
  const target = new RenderTarget(columns * wide, rows * tall, {
    format: RGBAFormat, depthTexture: new DepthTexture(columns * wide, rows * tall), generateMipmaps: true, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter, anisotropy: 4,
  });
  const take = (sprigs: Texture) => {
    draw(world, library, shots, target, columns, rows, sheet, sprigs, twigs);
    // Only needed to sort the leaves. It takes as much memory as the pictures themselves.
    target.depthTexture!.dispose();
  };
  return { target, take };
}

function draw(world: World, library: Library, shots: Shot[], target: RenderTarget, columns: number, rows: number, sheet: "leaf" | "parts", sprigs: Texture, twigs?: Texture): void {
  const { renderer } = world;
  const [wide, tall] = [target.width / columns, target.height / rows];
  const tile = attribute<"vec4">("tile", "vec4");
  const aim = attribute<"vec2">("aim", "vec2");
  const eye = view(aim.x, aim.y);
  const row = shapeOf(library, tile.x, 0).toVar();
  const size = shapeOf(library, tile.x, 1).toVar();
  const box = frame(size.x, size.y, aim.y);
  const project = (p: V3): V2 => vec2(p.dot(eye.right).div(box.half).mul(0.5).add(0.5), p.dot(eye.up).sub(box.low).div(box.high));
  const clip = (at: V2, depth: F, shown: ReturnType<F["lessThan"]>): V4 => {
    const place = tile.yz.add(vec2(at.x, at.y.oneMinus())).div(vec2(columns, rows));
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
  wood.fragmentNode = sheet === "leaf" ? vec4(cover.mul(0.5), 0, cover, cover) : vec4(cover, cover.mul(tone), 0, 0);
  // In a `parts` sheet every channel fills up by itself, so the wood leaves the leaf channels as they are.
  Object.assign(wood, {
    side: DoubleSide, transparent: true, forceSinglePass: true, depthTest: false, depthWrite: false,
    blending: CustomBlending, blendEquation: AddEquation, blendSrc: OneFactor, blendDst: sheet === "leaf" ? OneMinusSrcAlphaFactor : OneMinusSrcColorFactor,
  });

  const cards = (list: "leaves" | "sprays") => {
    const leaves = new NodeMaterial();
    const whole = list === "sprays";
    const range = shapeOf(library, tile.x, whole ? 2 : 0).toVar();
    const at = varyingProperty("vec2", "vAt");
    const shade = varyingProperty("float", "vShade");
    const spot = varyingProperty("vec2", "vSpot");
    leaves.vertexNode = Fn(() => {
      const start = int(whole ? range.x : range.z).add(quad.mul(3));
      const a = library[list](start).toVar();
      const b = library[list](start.add(1)).toVar();
      const c = library[list](start.add(2)).toVar();
      const d = unfold(b.xyz, eye.eye).toVar();
      const best = normalize(cross(d, eye.eye)).toVar();
      const spin = c.x.mul(43.7);
      const loose = vec3(sin(spin), cos(spin.mul(1.7)), cos(spin));
      // Fans of needles lie flat, as in `leafParts`.
      const flat = whole ? select(tile.w.equal(CELL.spruce).or(tile.w.equal(CELL.pine)), loose.mul(0.35).add(vec3(0, 1, 0)), loose) : loose;
      const own = normalize(cross(d, flat)).toVar();
      own.mulAssign(select(own.dot(best).lessThan(0), float(-1), float(1)));
      const p = a.xyz.add(d.mul(a.w.mul(along))).add(normalize(mix(own, best, 0.55)).mul(b.w.mul(across))).toVar();
      if (whole) at.assign(twigAt(tile.w, across, along));
      else at.assign(vec2(tile.w.mod(4), step(tile.w, 3.5)).add(vec2(across.mul(SPRIG_HALF).add(0.5), along.mul(0.985).add(0.005))).mul(vec2(0.25, 0.5)));
      shade.assign(c.y.mul(fract(c.x.mul(31.7)).mul(sheet === "leaf" ? 0.5 : 0.25).add(sheet === "leaf" ? 0.75 : 0.85)));
      // Sprigs at the back of a twig lie in the shade of those in front.
      if (sheet === "leaf") shade.mulAssign(smoothstep(size.x.mul(-0.14), size.x.mul(0.12), p.dot(eye.eye)).mul(0.6).add(0.5));
      else {
        // All leaves of a shrub are close to its outside and equally light. Clumps, depth and height give it light and dark,
        // without making it darker as a whole than the trees beside it.
        const clump = sin(p.x.mul(11).add(1)).mul(sin(p.y.mul(13).add(2))).mul(sin(p.z.mul(11).add(3))).mul(0.45).add(1);
        const front = smoothstep(size.y.mul(-0.6), size.y.mul(0.7), p.dot(eye.eye)).mul(0.45).add(0.62);
        const top = smoothstep(0, size.x.mul(0.8), p.y).mul(0.3).add(0.75);
        shade.mulAssign(select(size.x.lessThan(SHRUB), clump.mul(front).mul(top).mul(whole ? 1.1 : 1.4), float(1)));
      }
      spot.assign(project(p));
      return clip(spot, p.dot(eye.eye).div(size.x.add(size.y).mul(2)).negate().add(0.5), float(quad).lessThan(whole ? range.y : range.w));
    })();
    const picture = whole ? twigs! : sprigs;
    leaves.fragmentNode = Fn(() => {
      const sprig = texture(picture, at).toVar();
      // Nothing may hang over into the picture beside it.
      spot.sub(0.5).abs().greaterThan(0.5).any().discard();
      sprig.a.lessThan(whole ? 0.35 : 0.5).discard();
      if (whole) return vec4(0, 0, 1, shade.mul(sprig.r.div(sprig.a).mul(2).clamp(0.45, 1)));
      // Every leaf catches the light in its own way, or a twig becomes one flat patch.
      const glint = mix(float(1), fract(sprig.g.mul(9.7)).mul(0.7).add(0.65), smoothstep(0.2, 0.35, sprig.g));
      return sheet === "leaf" ? vec4(sprig.r.mul(shade).mul(glint), sprig.g, sprig.b, 1) : vec4(0, 0, 1, shade.mul(sprig.r.mul(1.4).add(0.45).clamp(0.5, 1.1)));
    })();
    return Object.assign(leaves, { side: DoubleSide, transparent: true, forceSinglePass: true, blending: NoBlending });
  };

  const camera = new OrthographicCamera();
  const old = { target: renderer.getRenderTarget(), mrt: renderer.getMRT(), alpha: renderer.getClearAlpha(), colour: renderer.getClearColor(new Color()), clear: renderer.autoClear };
  renderer.setMRT(null);
  renderer.setClearColor(0x000000, 0);
  renderer.setRenderTarget(target);
  const scene = new Scene();
  const twiggy = ({ shape, cell }: Shot) => !!twigs && shape < library.shapes.length && library.shapes[shape]!.sprays.length > 0 && cell !== CELL.pine;
  const leafy = (s: Shot) => !twiggy(s) || (library.shapes[s.shape]!.height < SHRUB && s.cell !== CELL.spruce);
  for (const [list, material, shown] of [["wood", wood, shots], ["leaves", cards("leaves"), shots.filter(leafy)], ["sprays", twigs && cards("sprays"), shots.filter(twiggy)]] as const) {
    if (!material || !shown.length) continue;
    const tiles = new InstancedBufferAttribute(Float32Array.from(shown.flatMap((s) => [s.shape, s.column, s.row, s.cell])), 4);
    const aims = new InstancedBufferAttribute(Float32Array.from(shown.flatMap((s) => [s.angle, s.pitch])), 2);
    const corners = cornerGeometry(library.most[list]);
    const geometry = new InstancedBufferGeometry();
    geometry.setIndex(corners.index);
    geometry.setAttribute("position", corners.blank);
    geometry.setAttribute("tile", tiles);
    geometry.setAttribute("aim", aims);
    geometry.instanceCount = shown.length;
    const mesh = new Mesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.renderOrder = (list === "wood") === (sheet === "leaf") ? 0 : 1;
    scene.add(mesh);
  }
  renderer.render(scene, camera);
  for (const mesh of scene.children as Mesh<InstancedBufferGeometry, NodeMaterial>[]) mesh.geometry.dispose(), mesh.material.dispose();
  renderer.setRenderTarget(old.target);
  renderer.setMRT(old.mrt);
  renderer.setClearColor(old.colour, old.alpha);
  renderer.autoClear = old.clear;
}
