import {
  DepthTexture, DoubleSide, FloatType, Matrix4, NearestFilter, NoBlending, NodeMaterial, OrthographicCamera, RenderTarget, Vector3, Vector4,
  Scene, type Material, type Mesh, type Object3D, type WebGPURenderer,
} from "three/webgpu";
import { float, Fn, If, int, interleavedGradientNoise, ivec2, max, screenCoordinate, texture, vec2, vec3, vec4 } from "three/tsl";
import { shown } from "./ahead";
import { mapUv, type CampusMap } from "./campus";
import { aside, perFrame, type Float, type Vec2, type Vec3 } from "./gpu";
import { light } from "./light";

/** How far towards the sun a cascade looks for things that throw shadows: a tall tower at a very low sun. */
const REACH = 900;
/** Who moves so far from one frame to the next that a map drawn a frame ago would light them through where they stood. */
const WALKERS = new Set(["crowd", "player"]);
/** Half the sun's width as an angle, a little widened for the glow around it. */
const SUN_RADIUS = 0.0047 * 1.25;

/** Milliseconds of a frame for shadows of things nobody has seen yet. */
const SPARE = 4;

const golden = (i: number, count: number, spread: number): [number, number] => {
  const r = (i / count) ** spread;
  return [Math.cos(i * 2.39996) * r, Math.sin(i * 2.39996) * r];
};

/**
 * What one cascade holds, as the sun sees it: metres to each side of its centre, and metres of depth behind its near plane.
 * A low sun looks along the ground, which then leaves at the far plane long before it leaves at the sides.
 */
export const extent = (radius: number) => ({ side: radius, deep: REACH + radius * 1.5 });

export interface ShadowQuality {
  /** Metres each cascade reaches from its centre, near to far. */
  radii: number[];
  /** How far ahead of the camera each cascade is centred, as a share of its reach. */
  ahead: number[];
  size: number;
  /** Which cascade each frame redraws, over and over. -1 for none. */
  order: number[];
  /** Looks at what is in the way, to set how soft a shadow is. 0 gives every shadow the same narrow edge. */
  search: number;
  taps: number;
}

/**
 * Sun shadows. Each cascade is a square of ground around the camera, seen from the sun. Shadows are sharp where they
 * start and soften with distance, as the real sun is half a degree wide. Beyond the last cascade the campus map takes over.
 */
export class Shadows {
  private readonly target: RenderTarget;
  private readonly cameras: OrthographicCamera[];
  /** Per cascade: centre across and up as the sun sees it, half width, depth of the near plane. */
  private readonly boxes;
  private readonly material = new NodeMaterial();
  private readonly across = perFrame(new Vector3(1, 0, 0));
  private readonly upward = perFrame(new Vector3(0, 1, 0));
  private readonly away = perFrame(new Vector3(0, 0, 1));
  private readonly aim = new Vector3();
  private readonly centre = new Vector3();
  private readonly turn = new Matrix4();
  private readonly depth: DepthTexture;
  /** Only people and animals, drawn every frame over the ground of the nearest cascade, which leaves them out. The layer after the last cascade. */
  private readonly walkers = new Scene();
  private count = 0;

  /** `reversed` when the renderer stores near as 1 and far as 0. */
  constructor(private readonly quality: ShadowQuality, private readonly campus: CampusMap, private readonly reversed: boolean) {
    const { radii, size } = quality;
    const depth = (this.depth = new DepthTexture(size, size, FloatType));
    depth.image.depth = radii.length + 1;
    (depth as unknown as { isArrayTexture: boolean }).isArrayTexture = true;
    depth.name = "Lighting / sun shadows";
    depth.minFilter = depth.magFilter = NearestFilter;
    this.target = new RenderTarget(size, size, { depth: radii.length + 1, count: 0, useArrayDepthTexture: true } as object);
    this.target.depthTexture = depth;
    this.walkers.matrixWorldAutoUpdate = false;
    this.boxes = radii.map((radius) => perFrame(new Vector4(0, 0, radius, 0)));
    this.cameras = radii.map((radius) => {
      const camera = new OrthographicCamera(-radius, radius, radius, -radius, 0, extent(radius).deep);
      // Layer 1 holds things that only cast shadows.
      camera.layers.enable(1);
      return camera;
    });
    this.material.colorNode = vec4(0, 0, 0, 1);
    this.material.name = "Sun shadow";
    this.material.blending = NoBlending;
    this.material.fog = false;
    (this.material as unknown as { isShadowPassMaterial: boolean }).isShadowPassMaterial = true;
  }

  /** Redraws the cascades that are due. `view` is where the camera looks, `sun` points at the light. World matrices must be up to date. */
  update(renderer: WebGPURenderer, scene: Scene, eye: Vector3, view: Vector3, sun: Vector3, all: boolean): void {
    // Turning the grid moves every shadow edge a little, so it follows the sun in small steps instead of every frame.
    const lost = this.follow(sun);
    const { order } = this.quality;
    const turn = order[this.count++ % order.length];
    const due = this.cameras.map((_, i) => all || lost || i === turn);
    const walkers = (this.walkers.children = scene.children.filter((o) => o.visible && WALKERS.has(o.userData["module"])));

    const { overrideMaterial } = scene;
    scene.overrideMaterial = this.walkers.overrideMaterial = this.material;
    aside(renderer, () => {
      this.cameras.forEach((camera, i) => {
        if (!due[i]) return;
        // In the widest map a texel is a quarter of a metre: only buildings and trees, which bring shapes of their own.
        renderer.setRenderObjectFunction(cast(renderer, i > 1));
        this.aimCamera(camera, i, this.centre.copy(eye).addScaledVector(view, this.quality.radii[i]! * this.quality.ahead[i]!));
        renderer.setRenderTarget(this.target, i);
        for (const o of walkers) o.visible = i > 0;
        renderer.render(scene, camera);
      });
      for (const o of walkers) o.visible = true;
      renderer.setRenderObjectFunction(cast(renderer, false));
      renderer.setRenderTarget(this.target, this.cameras.length);
      renderer.render(this.walkers, this.cameras[0]!);
    });
    scene.overrideMaterial = overrideMaterial;
  }

  /**
   * Draws things that have cast no shadow yet, until some milliseconds are spent, and gives back the rest. They land in
   * the map of walkers, which is drawn afresh later in the frame. Call before `update`.
   */
  prepare(renderer: WebGPURenderer, scene: Scene, things: Object3D[]): Object3D[] {
    const casters = things.filter((o) => o.castShadow);
    if (!casters.length) return [];
    const left = new Set(casters);
    const until = performance.now() + SPARE;
    const draw = cast(renderer, false) as unknown as (object: Object3D, ...rest: unknown[]) => void;
    const { overrideMaterial } = scene;
    scene.overrideMaterial = this.material;
    shown(casters, scene, () => aside(renderer, () => {
      renderer.setRenderObjectFunction(((object: Object3D, ...rest: unknown[]) => {
        if (left.size < casters.length && performance.now() > until) return;
        // One triangle builds all there is to build. Whole shapes would make this frame much heavier than any other.
        const { drawRange } = (object as Mesh).geometry;
        const { count } = drawRange;
        drawRange.count = 3;
        draw(object, ...rest);
        drawRange.count = count;
        left.delete(object);
      }) as unknown as DrawObject);
      renderer.setRenderTarget(this.target, this.cameras.length);
      renderer.render(scene, this.cameras[0]!);
    }));
    scene.overrideMaterial = overrideMaterial;
    return [...left];
  }

  /** Turns the grid of all cascades towards the sun. True when it went so far that the maps already drawn no longer fit. */
  private follow(sun: Vector3): boolean {
    const angle = this.aim.angleTo(sun);
    if (angle < 0.0004) return false;
    const centres = this.cameras.map(({ position }) => position.clone().addScaledVector(this.away.value, REACH));
    this.aim.copy(sun);
    this.turn.lookAt(sun, new Vector3(), Math.abs(sun.y) > 0.99 ? new Vector3(0, 0, 1) : new Vector3(0, 1, 0));
    this.turn.extractBasis(this.across.value, this.upward.value, this.away.value);
    this.away.value.negate();
    // Drawing every map again at once would make one slow frame every few seconds. Turned about the ground in its middle,
    // a map still fits to about a texel until its own turn comes.
    centres.forEach((centre, i) => {
      const box = this.boxes[i]!.value;
      box.set(centre.dot(this.across.value), centre.dot(this.upward.value), box.z, centre.dot(this.away.value) - REACH);
    });
    return angle > 0.003;
  }

  private aimCamera(camera: OrthographicCamera, i: number, centre: Vector3): void {
    const radius = this.quality.radii[i]!;
    const texel = (radius * 2) / this.quality.size;
    const snap = (value: number) => Math.round(value / texel) * texel;
    // Whole-texel steps keep edges still while walking.
    const [x, y] = [snap(centre.dot(this.across.value)), snap(centre.dot(this.upward.value))];
    const near = Math.round(centre.dot(this.away.value)) - REACH;
    this.boxes[i]!.value.set(x, y, radius, near);
    camera.position.set(0, 0, 0).addScaledVector(this.across.value, x).addScaledVector(this.upward.value, y).addScaledVector(this.away.value, near);
    camera.quaternion.setFromRotationMatrix(this.turn);
    camera.updateMatrixWorld();
  }

  /** How far from the sun's side the nearest thing at a texel is, 0 to 1, or very far where the map is empty. */
  private stored(texel: unknown, layer: unknown): Float {
    const depth = texture(this.depth).load(texel as never).depth(layer as never) as unknown as Float;
    const far = (this.reversed ? depth.oneMinus() : depth).toVar();
    // Where nothing was drawn nothing stands in the way, however far behind the map the place in question lies.
    return far.lessThan(1).select(far, 1e6) as unknown as Float;
  }

  /** Whether a cascade holds a place, given across, up and away from the sun. `edge` draws its borders in a little. */
  private holds(i: number, q: Vec3, edge: Float) {
    const box = this.boxes[i]!;
    const { side, deep } = extent(this.quality.radii[i]!);
    const depth = q.z.sub(box.w);
    return max(q.x.sub(box.x).abs(), q.y.sub(box.y).abs()).lessThan(edge.mul(side)).and(depth.greaterThan(0)).and(depth.sub(REACH).lessThan(edge.mul(deep - REACH)));
  }

  /** Share of the sun seen from a surface point, 0 to 1. Cheap for surfaces that face away. */
  readonly at = Fn(([place, normal]: [Vec3, Vec3]): Float => {
    const { radii, size, search, taps } = this.quality;
    const facing = normal.dot(this.away).negate().toVar();
    const lit = float(0).toVar();
    If(facing.greaterThan(0), () => {
      const noise = interleavedGradientNoise(screenCoordinate.xy.add(light.frame.mul(5.588238))).toVar();
      const q = vec3(place.dot(this.across), place.dot(this.upward), place.dot(this.away)).toVar();
      const layer = int(radii.length).toVar();
      const box = vec4(0).toVar();
      const range = float(1).toVar();
      // Neighbouring cascades are mixed grain by grain, which averages to a smooth change.
      const edge = noise.mul(-0.1).add(0.97);
      for (let i = radii.length - 1; i >= 0; i--) {
        If(this.holds(i, q as unknown as Vec3, edge as unknown as Float), () => {
          layer.assign(i);
          box.assign(this.boxes[i]!);
          range.assign(extent(radii[i]!).deep);
        });
      }
      If(layer.equal(radii.length), () => {
        lit.assign(this.campus.sunAt(place.add(normal.mul(2.5))));
      }).Else(() => {
        const texels = float(size).div(box.z.mul(2)).toVar();
        const middle = vec2(q.x.sub(box.x), q.y.sub(box.y).negate()).mul(texels).add(size / 2).toVar();
        const grain = texels.reciprocal().toVar();
        // On a flat surface the depth at a neighbouring point is known exactly, so it cannot shade itself.
        const slope = vec2(normal.dot(this.across), normal.dot(this.upward).negate()).div(facing.max(0.12)).toVar();
        const here = q.z.sub(box.w).sub(grain.mul(0.6).add(0.004)).toVar();
        const spin = noise.mul(Math.PI * 2).toVar();
        const [c, s] = [spin.cos().toVar(), spin.sin().toVar()];
        const nearest = (texel: Vec2): Float => {
          const found = this.stored(ivec2(texel), layer).toVar();
          If(layer.equal(0), () => {
            found.assign(found.min(this.stored(ivec2(texel), int(radii.length))));
          });
          return found.mul(range) as unknown as Float;
        };
        // The map knows the depth in the middle of a texel. Compared with any other point, ground under a low sun shades itself in stripes.
        const behindAt = (offset: Vec2): Float => {
          const texel = middle.add(offset.mul(texels)).floor().toVar();
          return here.add(texel.add(0.5).sub(middle).div(texels).dot(slope)).sub(nearest(texel)) as unknown as Float;
        };
        const around = ([x, y]: [number, number]): Vec2 => vec2(c.mul(x).sub(s.mul(y)), s.mul(x).add(c.mul(y)));

        if (!search) {
          // Four neighbours, blended by position: steady without smoothing over time.
          const corner = middle.sub(0.5).floor().toVar();
          const part = middle.sub(0.5).sub(corner).toVar();
          for (const [x, y] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) {
            const texel = corner.add(vec2(x, y));
            const share = (x ? part.x : part.x.oneMinus()).mul(y ? part.y : part.y.oneMinus());
            const offset = texel.add(0.5).sub(middle).div(texels);
            lit.addAssign(here.add(offset.dot(slope)).lessThan(nearest(texel as unknown as Vec2)).select(share, 0));
          }
          return;
        }

        // How far above are the things in the way?
        const reach = facing.mul(0.75).add(0.25);
        const gap = float(0).toVar();
        const found = float(0).toVar();
        for (let i = 0; i < search; i++) {
          const offset = around(golden(i, search - 1, 1)).mul(reach).toVar();
          const behind = behindAt(offset).toVar();
          If(behind.greaterThan(offset.length().mul(0.05)), () => {
            gap.addAssign(behind);
            found.addAssign(1);
          });
        }
        If(found.equal(0), () => {
          lit.assign(1);
        }).Else(() => {
          const soft = gap.div(found).mul(SUN_RADIUS).clamp(grain.mul(1.1), 1).toVar();
          for (let i = 0; i < taps; i++) {
            const offset = around(golden(i + 0.5, taps, 0.5)).mul(soft).toVar();
            lit.addAssign(behindAt(offset).lessThan(soft.mul(0.06)).select(1 / taps, 0));
          }
        });
      });
    });
    return lit;
  }) as unknown as (place: Vec3, normal: Vec3) => Float;

  /** 1 on ground that somebody's shadow is crossing or has just left, 0 elsewhere. */
  crossed(place: Vec3): Float {
    const box = this.boxes[0]!;
    const { radii, size } = this.quality;
    const texels = size / (radii[0]! * 2);
    return Fn(() => {
      const hit = float(0).toVar();
      const above = place.y.sub(this.campus.map.sample(mapUv(place.xz)).level(int(0)).a);
      const q = vec3(place.dot(this.across), place.dot(this.upward), place.dot(this.away)).toVar();
      If(above.abs().lessThan(0.3).and(this.holds(0, q as unknown as Vec3, float(0.96) as unknown as Float)), () => {
        const spot = vec2(q.x.sub(box.x), q.y.sub(box.y).negate()).mul(texels).add(size / 2).toVar();
        const here = q.z.sub(box.w).sub(0.1).div(extent(radii[0]!).deep).toVar();
        // A walker leaves a shadow's width behind in a few frames, so look about 15 cm around.
        for (const [x, y] of [[0, 0], [-0.16, 0], [0.16, 0], [0, -0.16], [0, 0.16]] as const) {
          hit.assign(hit.max(this.stored(ivec2(spot.add(vec2(x, y).mul(texels))), int(radii.length)).lessThan(here).select(1, 0)));
        }
      });
      return hit;
    })() as unknown as Float;
  }

  /** Quick answer for a point in the air: one look at the middle cascade near by, the campus map further out. */
  inAir(place: Vec3): Float {
    const { radii, size } = this.quality;
    const i = Math.min(1, radii.length - 1);
    const box = this.boxes[i]!;
    return Fn(() => {
      const q = vec3(place.dot(this.across), place.dot(this.upward), place.dot(this.away)).toVar();
      const lit = float(0).toVar();
      If(this.holds(i, q as unknown as Vec3, float(1) as unknown as Float), () => {
        const spot = vec2(q.x.sub(box.x), q.y.sub(box.y).negate()).div(box.z.mul(2)).add(0.5).mul(size);
        const depth = this.stored(ivec2(spot), int(i));
        lit.assign(q.z.sub(box.w).div(extent(radii[i]!).deep).lessThan(depth).select(1, 0));
      }).Else(() => {
        lit.assign(this.campus.sunAt(place));
      });
      return lit;
    })() as unknown as Float;
  }

  dispose(): void {
    this.target.dispose();
    this.material.dispose();
  }
}

type DrawObject = NonNullable<ReturnType<WebGPURenderer["getRenderObjectFunction"]>>;
const casters = new Map<boolean, DrawObject>();

/** Draws only what casts shadows, from both sides, so thin walls and open shells work too. `large` leaves out small things. */
function cast(renderer: WebGPURenderer, large: boolean): DrawObject {
  const known = casters.get(large);
  if (known) return known;
  const made = ((object: Object3D, scene: Scene, camera: never, geometry: never, material: Material, ...rest: never[]) => {
    if (!object.castShadow || (large && object.layers.mask !== 2)) return;
    material.shadowSide ??= DoubleSide;
    (renderer.renderObject as (...all: unknown[]) => void)(object, scene, camera, geometry, material, ...rest);
  }) as unknown as DrawObject;
  casters.set(large, made);
  return made;
}
