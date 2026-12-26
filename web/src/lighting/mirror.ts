import {
  DepthTexture, FloatType, LinearMipmapLinearFilter, PerspectiveCamera, Vector3, type InstancedBufferGeometry, type Material, type Object3D, type RenderTarget, type Scene,
  type WebGPURenderer,
} from "three/webgpu";
import { Discard, float, Fn, Loop, max, mix, positionWorld, smoothstep, texture, uv, vec2, vec3, vec4 } from "three/tsl";
import { aside, Pass, perFrame, swappable, target, type Float, type Vec3, type Vec4 } from "./gpu";
import { sphereDirection, sphereUv, type SkyView } from "./sky";

const BASE = float(0);
const [NEAR, FAR] = [0.3, 1500];
/** Distance written where nothing but sky is. */
const SKY = 9000;
/** Six views, each a quarter turn wide: where to look, and which way is up. */
const SIDES = [
  [1, 0, 0, 0, 1, 0], [-1, 0, 0, 0, 1, 0], [0, 0, 1, 0, 1, 0], [0, 0, -1, 0, 1, 0], [0, 1, 0, 0, 0, 1], [0, -1, 0, 0, 0, -1],
] as const;

/**
 * What stands around the viewer, for glass to reflect: buildings, trees, windows and lamps with their distances. One side
 * is drawn every few frames, and only after the viewer has walked on or the light has changed. The distances put things in
 * the right place for a pane that stands somewhere else than the viewer.
 */
export class Mirror {
  private readonly side: RenderTarget;
  private readonly depth: DepthTexture;
  private readonly made: [RenderTarget, RenderTarget];
  private readonly shown;
  private readonly fold: Pass;
  private readonly camera = new PerspectiveCamera(90, 1, NEAR, FAR);
  private readonly ahead = perFrame(new Vector3());
  private readonly right = perFrame(new Vector3());
  private readonly above = perFrame(new Vector3());
  /** Where the finished picture was taken from, and whether there is one. */
  private readonly centre = perFrame(new Vector3());
  private readonly known = perFrame(0);
  private readonly spot = new Vector3();
  private next = 0;
  private writing = 0;
  private wait = 0;
  private stale = true;

  constructor(private readonly sky: SkyView, size: number, reversed: boolean) {
    // Made like the main picture, so that both use the same shader programs.
    this.depth = new DepthTexture(size, size, FloatType);
    this.side = target("mirror side", size, size, { count: 2, depthBuffer: true, depthTexture: this.depth });
    this.side.textures[0]!.name = "output";
    this.side.textures[1]!.name = "velocity";
    const make = (name: string) => target(name, size * 2, size * 2, { minFilter: LinearMipmapLinearFilter, generateMipmaps: true });
    this.made = [make("mirror a"), make("mirror b")];
    this.shown = swappable(this.made[1].texture);
    // Layer 1 has the trees behind the viewer, which nobody sees except as shadows and in glass.
    this.camera.layers.enable(1);

    this.fold = new Pass("mirror fold", Fn(() => {
      const d = sphereDirection(uv()).toVar();
      const deep = d.dot(this.ahead).toVar();
      const [x, y] = [d.dot(this.right).toVar(), d.dot(this.above).toVar()];
      // Each direction belongs to the side it points at most.
      Discard(max(x.abs(), y.abs()).greaterThan(deep.mul(1.004)));
      const place = vec2(x, y.negate()).div(deep.max(0.01)).mul(0.5).add(0.5).toVar();
      const stored = texture(this.depth).sample(place).level(BASE).r as unknown as Float;
      const depth = reversed ? stored.oneMinus() : stored;
      const distance = float(NEAR * FAR).div(float(FAR).sub(depth.mul(FAR - NEAR))).div(deep.max(0.01));
      const colour = texture(this.side.texture).sample(place).level(BASE).rgb;
      const safe = colour.greaterThanEqual(0).all().and(colour.lessThan(60000).all());
      return vec4(safe.select(colour.min(60), vec3(0)), depth.greaterThan(0.99999).select(SKY, distance));
    })());
  }

  /** The thing a ray from this surface strikes: its place, and how sure that is (0 for open sky). */
  hit(direction: Vec3): Vec4 {
    return Fn(() => {
      const from = positionWorld.sub(this.centre).toVar();
      const along = float(40).toVar();
      const miss = float(1).toVar();
      // The picture knows how far things are from its own centre. A few guesses find where the ray meets them.
      Loop(4, () => {
        const way = from.add(direction.mul(along)).toVar();
        const look = way.normalize().toVar();
        const far = this.shown.sample(sphereUv(look as unknown as Vec3)).level(BASE).a.toVar();
        const found = look.mul(far).toVar();
        along.assign(found.sub(from).dot(direction).max(0.5));
        miss.assign(found.sub(from.add(direction.mul(along))).length().div(far.max(2)).add(smoothstep(FAR * 0.6, FAR, far)));
      });
      return vec4(positionWorld.add(direction.mul(along)), smoothstep(0.1, 0.24, miss).oneMinus().mul(this.known));
    })() as unknown as Vec4;
  }

  /** Light that comes from a direction: real surroundings where `hit` found any, sky elsewhere. */
  look(direction: Vec3, roughness: Float, hit: Vec4): Vec3 {
    return Fn(() => {
      const far = hit.xyz.sub(positionWorld).length();
      const way = positionWorld.add(direction.mul(far)).sub(this.centre).normalize();
      const seen = this.shown.sample(sphereUv(way as unknown as Vec3)).level(roughness.mul(9)).rgb;
      return mix(this.sky.soft(direction, roughness), seen, hit.w);
    })() as unknown as Vec3;
  }

  /** The light or the look of things has changed: make a new picture at the next chance. */
  renew(): void {
    this.stale = true;
  }

  /** Draws the next side when one is due. Call after the main picture, which must see things' last places first. */
  update(renderer: WebGPURenderer, scene: Scene, outputs: Parameters<WebGPURenderer["setMRT"]>[0], eye: Vector3): void {
    if (this.next === 0) {
      if (!this.stale && this.spot.distanceTo(eye) < 5) return;
      this.spot.copy(eye);
      this.stale = false;
    }
    if (this.wait-- > 0) return;
    this.wait = this.known.value ? 7 : 2;

    const [ax, ay, az, ux, uy, uz] = SIDES[this.next]!;
    this.ahead.value.set(ax, ay, az);
    this.above.value.set(ux, uy, uz);
    this.right.value.crossVectors(this.ahead.value, this.above.value);
    this.camera.position.copy(this.spot);
    this.camera.up.copy(this.above.value);
    this.camera.lookAt(this.ahead.value.clone().add(this.spot));
    this.camera.updateMatrixWorld();
    aside(renderer, () => {
      renderer.setMRT(outputs);
      renderer.setRenderObjectFunction(solid(renderer));
      renderer.setRenderTarget(this.side);
      renderer.render(scene, this.camera);
      renderer.setMRT(null);
      renderer.setRenderObjectFunction(null);
      this.fold.run(renderer, this.made[this.writing]!, this.next > 0);
    });
    if (++this.next < SIDES.length) return;
    this.next = 0;
    this.shown.value = this.made[this.writing]!.texture;
    this.centre.value.copy(this.spot);
    this.known.value = 1;
    this.writing = 1 - this.writing;
  }

  dispose(): void {
    for (const each of [this.side, ...this.made]) each.dispose();
  }
}

type DrawObject = NonNullable<ReturnType<WebGPURenderer["getRenderObjectFunction"]>>;
let drawer: DrawObject | undefined;

/** Things that would stand still in the glass while they move outside, or that nobody misses there. */
const LEFT_OUT = new Set(["crowd", "vehicles", "player", "weather", "interiors", "ui"]);

/** Leaves out what moves, films such as falling snow, and shadow shapes that were never meant to be seen. */
function solid(renderer: WebGPURenderer): DrawObject {
  return (drawer ??= ((object: Object3D, scene: Scene, camera: never, geometry: InstancedBufferGeometry, material: Material, ...rest: never[]) => {
    if (LEFT_OUT.has(object.userData.module) || (material.transparent && !material.depthWrite)) return;
    if (object.layers.mask === 2 && !geometry.isInstancedBufferGeometry) return;
    (renderer.renderObject as (...all: unknown[]) => void)(object, scene, camera, geometry, material, ...rest);
  }) as unknown as DrawObject);
}
