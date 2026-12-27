import {
  DepthTexture, FloatType, LinearMipmapLinearFilter, PerspectiveCamera, Vector3, type InstancedBufferGeometry, type Material, type Object3D, type RenderTarget, type Scene,
  type WebGPURenderer,
} from "three/webgpu";
import { Break, cameraPosition, dFdx, dFdy, Discard, float, Fn, If, Loop, max, mix, positionWorld, texture, uv, vec2, vec3, vec4 } from "three/tsl";
import { aside, Pass, perFrame, swappable, target, type Float, type Vec3, type Vec4 } from "./gpu";
import { sphereDirection, sphereUv, type SkyView } from "./sky";

const BASE = float(0);
const [NEAR, FAR] = [0.3, 20_000];
/** Metres after which a reflected ray no longer cares how far things are. */
const REACH = 1500;
/** Window glass takes everything to be this far away, in metres. See `pane`. */
const COMMON = 30;
/** The spots around a pixel of a side, as shares of its width, where something nearer is looked for. The pixel itself comes last. */
const AROUND = [...[0.006, 0.012].flatMap((far) => Array.from({ length: 8 }, (_, i) => [far * Math.cos((i * Math.PI) / 4), far * Math.sin((i * Math.PI) / 4)])), [0, 0]] as [number, number][];
/** The share of those spots that something near has to fill to take the rest with it. A tree does, a lamp post does not. */
const CROWDED = 0.35;
/** Six views, each a quarter turn wide: where to look, and which way is up. */
const SIDES = [
  [1, 0, 0, 0, 1, 0], [-1, 0, 0, 0, 1, 0], [0, 0, 1, 0, 1, 0], [0, 0, -1, 0, 1, 0], [0, 1, 0, 0, 0, 1], [0, -1, 0, 0, 0, -1],
] as const;

/** A side is drawn in this many rows and columns, each piece in a frame of its own, so that no frame has to carry it all. */
const CUTS = 2;

/**
 * What stands around the viewer, for glass to reflect: buildings, trees, windows and lamps with their distances. One side
 * is drawn over a few frames, and only after the viewer has walked on or the light has changed. Alpha holds one over the
 * distance, nothing for sky. It puts things in the right place for a puddle that lies somewhere else than the viewer.
 */
export class Mirror {
  private readonly side: RenderTarget;
  private readonly depth: DepthTexture;
  private readonly made: [RenderTarget, RenderTarget];
  private readonly shown;
  /** The picture before, which fades out while the new one fades in. */
  private readonly older;
  private readonly fold: Pass;
  private readonly camera = new PerspectiveCamera(90, 1, NEAR, FAR);
  private readonly ahead = perFrame(new Vector3());
  private readonly right = perFrame(new Vector3());
  private readonly above = perFrame(new Vector3());
  /** Where the finished picture was taken from, and whether there is one. */
  private readonly centre = perFrame(new Vector3());
  private readonly olderCentre = perFrame(new Vector3());
  private readonly fade = perFrame(1);
  private readonly known = perFrame(0);
  private readonly spot = new Vector3();
  private next = 0;
  private piece = 0;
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
    this.older = swappable(this.made[0].texture);
    // Layer 1 has the trees behind the viewer, which nobody sees except as shadows and in glass.
    this.camera.layers.enable(1);

    this.fold = new Pass("mirror fold", Fn(() => {
      const d = sphereDirection(uv()).toVar();
      const deep = d.dot(this.ahead).toVar();
      const [x, y] = [d.dot(this.right).toVar(), d.dot(this.above).toVar()];
      // Each direction belongs to the side it points at most.
      Discard(max(x.abs(), y.abs()).greaterThan(deep.mul(1.004)));
      const place = vec2(x, y.negate()).div(deep.max(0.01)).mul(0.5).add(0.5).toVar();
      // 1 at the near end, 0 far away. The nearest thing within about a degree counts, so that a tree and the sky between
      // its twigs move as one. Around a thin thing it would take a wide strip of what is behind it to the wrong place.
      const here = float(0).toVar();
      const close = float(0).toVar();
      const all = float(0).toVar();
      for (const [ax, ay] of AROUND) {
        const stored = texture(this.depth).sample(place.add(vec2(ax, ay))).level(BASE).r as unknown as Float;
        here.assign(reversed ? stored : stored.oneMinus());
        close.assign(close.max(here));
        all.addAssign(here);
      }
      close.assign(all.greaterThan(close.mul(CROWDED * AROUND.length)).select(close, here));
      const near = close.mul(FAR - NEAR).add(NEAR).div(NEAR * FAR).mul(deep);
      const colour = texture(this.side.texture).sample(place).level(BASE).rgb;
      const safe = colour.greaterThanEqual(0).all().and(colour.lessThan(60000).all());
      return vec4(safe.select(colour.min(60), vec3(0)), close.lessThan(1e-7).select(0, near));
    })());
  }

  /**
   * What window glass mirrors in a direction. A wall of glass stands far from where the picture was taken, so the true place
   * of each thing in it can only be guessed, and wherever the guess changes from pixel to pixel, straight things fold. With one
   * distance for everything they stay straight. They are then not quite in their places, which nobody can tell.
   */
  pane(direction: Vec3, roughness: Float): Vec3 {
    return Fn(() => {
      const from = (centre: Vec3) => direction.mul(COMMON).add(cameraPosition).sub(centre).normalize().toVar() as unknown as Vec3;
      const way = from(this.centre as unknown as Vec3);
      const blur = this.blur(way, roughness).toVar();
      const seen = this.shown.sample(sphereUv(way)).level(blur).rgb.toVar();
      If(this.fade.lessThan(1), () => {
        seen.assign(mix(this.older.sample(sphereUv(from(this.olderCentre as unknown as Vec3))).level(blur).rgb, seen, this.fade));
      });
      return mix(this.sky.soft(direction, roughness), seen, this.known);
    })() as unknown as Vec3;
  }

  /** Where the picture is squeezed together, a blurrier copy keeps it calm. The map has about 340 texels per radian. */
  private blur(way: Vec3, roughness: Float): Float {
    return roughness.mul(9).max(dFdx(way).length().max(dFdy(way).length()).mul(340).clamp(1, 6).log2()) as unknown as Float;
  }

  /** The place a ray from this surface strikes, or a point very far along it for open sky. w is 1 once there is a picture. */
  hit(direction: Vec3): Vec4 {
    return Fn(() => {
      const from = positionWorld.sub(this.centre).toVar();
      // Above 1, the place so far along the ray lies behind what the picture shows in its direction.
      const depth = (along: Float) => {
        const spot = from.add(direction.mul(along)).toVar();
        return spot.length().mul(this.shown.sample(sphereUv(spot.normalize() as unknown as Vec3)).level(float(1)).a);
      };
      const found = float(REACH).toVar();
      const clear = float(0).toVar();
      const before = float(0).toVar();
      const along = float(0.7).toVar();
      Loop(16, () => {
        If(depth(along).lessThan(1), () => {
          clear.assign(1);
        }).ElseIf(clear.greaterThan(0), () => {
          // Between the last step and this one the ray went behind something. Where?
          const [low, high] = [before.toVar(), along.toVar()];
          Loop(4, () => {
            const middle = low.add(high).mul(0.5).toVar();
            const behind = depth(middle).greaterThan(1).toVar();
            high.assign(behind.select(middle, high));
            low.assign(behind.select(low, middle));
          });
          found.assign(high);
          // Close behind it, the ray has struck it. Far behind, it only passes out of sight there and goes on.
          If(depth(high).lessThan(1.12), () => Break());
          clear.assign(0);
        });
        before.assign(along);
        along.mulAssign(1.62);
      });
      // A ray that came back into sight and met nothing more goes to the sky.
      const open = clear.greaterThan(0).and(along.greaterThan(REACH));
      return vec4(positionWorld.add(direction.mul(open.select(float(REACH), found))), this.known);
    })() as unknown as Vec4;
  }

  /** Light that comes from a direction once `hit` is known: the surroundings with the sky behind them, or only sky before there is a picture. */
  look(direction: Vec3, roughness: Float, hit: Vec4): Vec3 {
    return Fn(() => {
      const far = hit.xyz.sub(positionWorld).length();
      const way = positionWorld.add(direction.mul(far)).sub(this.centre).normalize().toVar();
      const seen = this.shown.sample(sphereUv(way as unknown as Vec3)).level(this.blur(way as unknown as Vec3, roughness)).rgb;
      return mix(this.sky.soft(direction, roughness), seen, hit.w);
    })() as unknown as Vec3;
  }

  /** The light or the look of things has changed: make a new picture at the next chance. */
  renew(): void {
    this.stale = true;
  }

  /** The viewer or the season has jumped, so the old picture is wrong: reflect only sky until there is a new one. */
  restart(): void {
    this.next = 0;
    this.piece = 0;
    this.wait = 0;
    this.known.value = 0;
    this.stale = true;
  }

  /** Draws the next piece of a side when one is due. Call after the main picture, which must see things' last places first. */
  update(renderer: WebGPURenderer, scene: Scene, outputs: Parameters<WebGPURenderer["setMRT"]>[0], eye: Vector3, dt: number): void {
    if (this.spot.distanceTo(eye) > 100) this.restart();
    if (this.fade.value < 1) {
      // The older picture is still in use, so no new one may be drawn over it.
      this.fade.value = Math.min(this.fade.value + dt / 0.6, 1);
      return;
    }
    if (this.next === 0 && this.piece === 0) {
      if (!this.stale && this.spot.distanceTo(eye) < 5) return;
      this.spot.copy(eye);
      this.stale = false;
    }
    if (this.wait-- > 0) return;
    // Until there is a first picture, all of a side at once, to have it soon. Later its last step only puts it in place.
    const [cuts, steps] = this.known.value ? [CUTS, CUTS * CUTS + 1] : [1, 1];
    this.wait = this.known.value ? 1 : 2;

    const { camera, side } = this;
    if (this.piece === 0) {
      const [ax, ay, az, ux, uy, uz] = SIDES[this.next]!;
      this.ahead.value.set(ax, ay, az);
      this.above.value.set(ux, uy, uz);
      this.right.value.crossVectors(this.ahead.value, this.above.value);
      camera.position.copy(this.spot);
      camera.up.copy(this.above.value);
      camera.lookAt(this.ahead.value.clone().add(this.spot));
      camera.updateMatrixWorld();
    }
    aside(renderer, () => {
      if (this.piece < cuts * cuts) {
        const width = side.width / cuts;
        const [x, y] = [(this.piece % cuts) * width, Math.floor(this.piece / cuts) * width];
        camera.setViewOffset(side.width, side.width, x, y, width, width);
        side.viewport.set(x, y, width, width);
        renderer.setMRT(outputs);
        renderer.setRenderObjectFunction(solid(renderer));
        renderer.setRenderTarget(side);
        renderer.autoClear = this.piece === 0;
        const out = scene.children.filter((o) => o.visible && LEFT_OUT.has(o.userData["module"]));
        for (const each of out) each.visible = false;
        renderer.render(scene, camera);
        for (const each of out) each.visible = true;
        renderer.autoClear = true;
        renderer.setMRT(null);
        renderer.setRenderObjectFunction(null);
      }
      if (this.piece < steps - 1) return;
      const made = this.made[this.writing]!;
      // The smaller copies are of use only once all sides are there.
      made.texture.mipmapsAutoUpdate = this.next === SIDES.length - 1;
      this.fold.run(renderer, made, this.next > 0);
    });
    if (++this.piece < steps) return;
    this.piece = 0;
    if (++this.next < SIDES.length) return;
    this.next = 0;
    this.older.value = this.shown.value;
    this.olderCentre.value.copy(this.centre.value);
    this.shown.value = this.made[this.writing]!.texture;
    this.centre.value.copy(this.spot);
    this.fade.value = this.known.value ? 0 : 1;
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

/** Leaves out films such as falling snow, and shadow shapes that were never meant to be seen. */
function solid(renderer: WebGPURenderer): DrawObject {
  return (drawer ??= ((object: Object3D, scene: Scene, camera: never, geometry: InstancedBufferGeometry, material: Material, ...rest: never[]) => {
    if (material.transparent && !material.depthWrite) return;
    if (object.layers.mask === 2 && !geometry.isInstancedBufferGeometry) return;
    (renderer.renderObject as (...all: unknown[]) => void)(object, scene, camera, geometry, material, ...rest);
  }) as unknown as DrawObject);
}
