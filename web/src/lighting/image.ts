import {
  DepthTexture, FloatType, Group, LinearSRGBColorSpace, Matrix4, NoToneMapping, Scene, Vector2, type Object3D, type PerspectiveCamera, type RenderTarget,
  type WebGPURenderer,
} from "three/webgpu";
import {
  agxToneMapping, emissive, float, Fn, getViewPosition, If, interleavedGradientNoise, ivec2, luminance, max, mix, mrt, output, screenCoordinate, sRGBTransferOETF, texture, textureSize,
  uv, vec2, vec3, vec4, velocity,
} from "three/tsl";
import { shared } from "../world/shared";
import { shown } from "./ahead";
import { DARK, directPart, sunPart } from "./campus-light";
import { Eye } from "./eye";
import { aside, Pass, perFrame, swappable, target, type Float, type Vec2, type Vec3, type Vec4 } from "./gpu";
import { light } from "./light";
import { Occlusion } from "./occlusion";
import type { Beams } from "./haze";
import type { GroundMist } from "./mist";

const BASE = float(0);
const HALTON = Array.from({ length: 16 }, (_, i) => [halton(i + 1, 2) - 0.5, halton(i + 1, 3) - 0.5] as const);

/** Bright light squeezed below 1, so one glaring pixel cannot outweigh its neighbours. `open` undoes it. */
const squeeze = (c: Vec3): Vec3 => c.div(max(c.r, max(c.g, c.b)).add(1)) as unknown as Vec3;
const open = (c: Vec3): Vec3 => c.div(max(c.r, max(c.g, c.b)).oneMinus().max(0.0005)) as unknown as Vec3;

export interface ImageParts {
  occlusion: boolean;
  temporal: boolean;
  bloom: boolean;
  beams: ((depth: DepthTexture, eye: Eye) => Beams) | null;
  mist: ((depth: DepthTexture, eye: Eye) => GroundMist) | null;
  /** Whether somebody's shadow crosses a place on the ground, 0 or 1. */
  crossed: ((place: Vec3) => Float) | null;
  /** The renderer stores near as 1 and far as 0. */
  reversed: boolean;
}

/** From the scene to the finished picture: occlusion, sun beams, smoothing over time, glow, exposure and film curve. */
export class Image {
  private readonly eye = new Eye();
  private readonly drawn: RenderTarget;
  private readonly depth = new DepthTexture(1, 1, FloatType);
  private readonly lit = target("lit", 1, 1);
  /** Snowflakes, drops and leaves in the air, kept apart from the picture behind them. Without smoothing over time they are drawn with the rest. */
  private readonly falling: RenderTarget | null;
  private readonly fallScene = new Scene();
  private readonly fallsNow = perFrame(0);
  private readonly history = [target("history a", 1, 1), target("history b", 1, 1)] as const;
  private readonly glows = Array.from({ length: 6 }, (_, i) => target(`glow ${i}`, 1, 1));
  private readonly meters = [target("meter a", 1, 1), target("meter b", 1, 1)] as const;
  private readonly occlusion: Occlusion | null;
  private readonly beams: Beams | null;
  private readonly mist: GroundMist | null;
  private readonly combine: Pass;
  private readonly settle: Pass;
  private readonly first: Pass;
  private readonly down: Pass;
  private readonly up: Pass;
  private readonly measure: Pass;
  private readonly finish: Pass;
  private readonly past = swappable(this.history[0].texture);
  private readonly now = swappable(this.history[1].texture);
  private readonly source = swappable(this.lit.texture);
  private readonly wider = swappable(this.lit.texture);
  private readonly meterPast = swappable(this.meters[0].texture);
  private readonly meterNow = swappable(this.meters[1].texture);
  /** What the scene pass writes besides colour. */
  readonly outputs = mrt({ output, velocity: vec4(velocity as unknown as Vec2, shares()) });
  private readonly jitter = perFrame(new Vector2());
  private readonly exposure = perFrame(1);
  private readonly fresh = perFrame(1);
  /** Frames since the last cut. */
  private since = 0;
  private readonly pace = perFrame(1);
  private readonly still = new Matrix4();
  private readonly shift = new Matrix4();
  private readonly size = new Vector2();
  private scale = 1;
  private turn = 0;

  constructor(private readonly parts: ImageParts) {
    const { temporal, bloom } = parts;
    this.depth.name = "Lighting / depth";
    // Only the mean of the four samples is used, so a browser that can keeps them on the chip while drawing and gives them no memory.
    const samples = temporal ? { count: 2, depthTexture: this.depth } : { samples: 4, storeMultisampledColorBuffer: false, storeMultisampledDepthBuffer: false };
    this.drawn = target("scene", 1, 1, { depthBuffer: true, ...samples });
    this.drawn.textures[0]!.name = "output";
    if (temporal) this.drawn.textures[1]!.name = "velocity";

    this.falling = temporal ? target("falling", 1, 1, { depthBuffer: true, depthTexture: this.depth }) : null;

    this.occlusion = parts.occlusion && temporal ? new Occlusion(this.depth, this.eye, this.drawn.textures[1]!) : null;
    this.beams = parts.beams && temporal ? parts.beams(this.depth, this.eye) : null;
    this.mist = parts.mist && temporal ? parts.mist(this.depth, this.eye) : null;
    this.combine = new Pass("combine", this.combined());
    this.settle = new Pass("smooth over time", temporal ? this.settled() : texture(this.lit.texture, uv()));
    this.first = new Pass("glow first", this.brightest());
    this.down = new Pass("glow down", around(this.source, 1));
    this.up = new Pass("glow up", mix(this.source.sample(uv()).level(BASE), around(this.wider, 1), 0.62));
    this.measure = new Pass("meter", this.metered());
    this.finish = new Pass("finish", this.finished(bloom));
  }

  /** Scene light with small shadows taken out of it and light in the air added, squeezed ready for smoothing. */
  private combined() {
    const colours = texture(this.drawn.texture);
    const depths = texture(this.depth);
    return Fn(() => {
      const place = uv();
      const colour = colours.sample(place).level(BASE).rgb.toVar();
      if (this.occlusion || this.beams || this.mist) {
        const depth = depths.sample(place).level(BASE).r;
        const p = (getViewPosition as unknown as (place: Vec2, depth: Float, back: unknown) => Vec3)(place, depth as unknown as Float, this.eye.unproject).toVar();
        const distance = p.z.negate().toVar();
        if (this.occlusion) {
          const share = texture(this.drawn.textures[1]!).sample(place).level(BASE).zw.toVar();
          const shade = this.occlusion.at(place, distance).toVar();
          const clear = light.haze.mul(distance).negate().exp();
          // Creases keep a little light, because light also bounces around inside them.
          const ambient = shade.x.mul(this.occlusion.touchAt(distance).pow(1.5)).mul(0.9).add(0.1);
          colour.mulAssign(float(1).sub(share.x.mul(ambient.oneMinus()).mul(clear)).sub(share.y.mul(shade.y.oneMinus())).max(0));
        }
        if (this.mist) colour.assign(this.mist.over(colour, place, distance));
        if (this.beams) colour.addAssign(this.beams.at(place, distance));
      }
      // Guards against a broken pixel, which would otherwise spread through the glow.
      const safe = colour.greaterThanEqual(0).all().and(colour.lessThan(60000).all());
      return vec4(squeeze(safe.select(colour, vec3(0)).mul(this.exposure)), 1);
    })();
  }

  /** Blends each frame, drawn a fraction of a pixel aside, into the picture so far. Also enlarges it to the screen. */
  private settled() {
    const fresh = texture(this.lit.texture);
    const moves = texture(this.drawn.textures[1]!);
    const depths = texture(this.depth);
    return Fn(() => {
      const size = vec2(textureSize(fresh) as unknown as Vec2).toVar();
      const wide = vec2(textureSize(this.past) as unknown as Vec2).toVar();
      const spot = uv().mul(size).toVar();
      const nearest = spot.sub(vec2(0.5).add(this.jitter)).round().toVar();
      const zoom = wide.div(size).min(1.99).toVar();

      const total = vec3(0).toVar();
      const weights = float(0).toVar();
      const mean = vec3(0).toVar();
      const square = vec3(0).toVar();
      const low = vec3(9).toVar();
      const high = vec3(0).toVar();
      const front = float(this.parts.reversed ? -1 : 9e9).toVar();
      const frontAt = ivec2(nearest).toVar();
      for (let y = -1; y <= 1; y++) {
        for (let x = -1; x <= 1; x++) {
          const at = ivec2(nearest.add(vec2(x, y)).clamp(vec2(0), size.sub(1))).toVar();
          const c = fresh.load(at).rgb.toVar();
          const off = spot.sub(nearest.add(vec2(x, y)).add(0.5).add(this.jitter)).mul(zoom);
          const d2 = off.dot(off).toVar();
          const w = d2.mul(-1.9).exp();
          total.addAssign(c.mul(w));
          weights.addAssign(w);
          const tone = split(c as unknown as Vec3).toVar();
          mean.addAssign(tone);
          square.addAssign(tone.mul(tone));
          low.assign(low.min(tone));
          high.assign(high.max(tone));
          // Edges move with whatever is in front.
          if ((x === 0) === (y === 0)) {
            const depth = depths.load(at).r.toVar();
            If(this.parts.reversed ? depth.greaterThan(front) : depth.lessThan(front), () => {
              front.assign(depth);
              frontAt.assign(at);
            });
          }
        }
      }
      const current = split(total.div(weights) as unknown as Vec3).toVar();
      const move = moves.load(frontAt).xy.mul(vec2(0.5, -0.5)).toVar();
      const before = uv().sub(move).toVar();
      const inside = before.greaterThan(0).all().and(before.lessThan(1).all());
      mean.divAssign(9);
      const spread = square.div(9).sub(mean.mul(mean)).max(0).sqrt().toVar();
      const speed = move.mul(size).length().toVar();
      // What cannot be true any more, judged by the pixels around it, is pulled back to them.
      const loose = mix(float(1.25), float(0.85), speed.div(8).saturate());
      const [least, most] = [mean.sub(spread.mul(loose)).max(low), mean.add(spread.mul(loose)).min(high)];
      const old = split(sharpRead(this.past, before as unknown as Vec2, wide as unknown as Vec2)).toVar();
      const half = most.sub(least).mul(0.5).add(0.0005);
      const centre = most.add(least).mul(0.5);
      const out = old.sub(centre).div(half).abs().toVar();
      const beyond = max(out.x, max(out.y, out.z));
      old.assign(beyond.greaterThan(1).select(centre.add(old.sub(centre).div(beyond)), old));
      const share = weights.div(3).saturate().mul(0.11).add(0.015).add(speed.div(30).saturate().mul(0.12)).toVar();
      if (this.parts.crossed) {
        // The ground stands still while a walker's shadow moves over it. Slow smoothing would wipe out the thin legs.
        const p = (getViewPosition as unknown as (place: Vec2, depth: Float, back: unknown) => Vec3)(uv(), front, this.eye.unproject).toVar();
        If(shared.sunColour.g.greaterThan(DARK).and(p.z.greaterThan(-30)), () => {
          share.assign(share.max(this.parts.crossed!(this.eye.world.mul(vec4(p, 1)).xyz as unknown as Vec3).mul(0.4)));
        });
      }
      const blend = inside.select(max(share, this.fresh), 1);
      return vec4(merge(mix(old, current, blend) as unknown as Vec3).max(0), 1);
    })();
  }

  private brightest() {
    return Fn(() => {
      const dot = vec2(textureSize(this.now) as unknown as Vec2).reciprocal();
      const sum = vec3(0).toVar();
      for (const [x, y] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) sum.addAssign(this.now.sample(uv().add(dot.mul(vec2(x, y)))).level(BASE).rgb);
      return vec4(open(sum.div(4) as unknown as Vec3).min(80), 1);
    })();
  }

  /** The eye's own reading of the picture, following it slowly. It only corrects the planned exposure by a little. */
  private metered() {
    const small = texture(this.glows[4]!.texture);
    return Fn(() => {
      const total = float(0).toVar();
      const weights = float(0).toVar();
      for (let y = 0; y < 5; y++) {
        for (let x = 0; x < 7; x++) {
          const place = [(x + 0.5) / 7, (y + 0.5) / 5] as const;
          // People look at what is in front of them, not at the sky above it.
          const w = Math.exp(-5 * ((place[0] - 0.5) ** 2 + (place[1] - 0.62) ** 2));
          total.addAssign(luminance(small.sample(vec2(...place)).level(BASE).rgb).max(0.002).log2().mul(w));
          weights.addAssign(w);
        }
      }
      const seen = total.div(weights);
      // Middle grey is a fifth. In deep shade by day the eye opens up well over a stop. Night stays night.
      const wanted = float(-1.9).sub(seen).mul(0.55).clamp(-0.4, mix(float(1.3), float(0.3), shared.night));
      return vec4(mix(this.meterPast.sample(vec2(0.5)).level(BASE).r, wanted, this.pace), 0, 0, 1);
    })();
  }

  private finished(bloom: boolean) {
    return Fn(() => {
      const place = uv();
      const dot = vec2(textureSize(this.now) as unknown as Vec2).reciprocal();
      const read = (x: number, y: number) => this.now.sample(place.add(dot.mul(vec2(x, y)))).level(BASE).rgb.toVar();
      const [c, n, s, e, w] = [read(0, 0), read(0, -1), read(0, 1), read(1, 0), read(-1, 0)];
      // Sharpen a little, but never past the neighbours, so no light rims appear.
      const [least, most] = [c.min(n).min(s).min(e).min(w), c.max(n).max(s).max(e).max(w)];
      const crisp = this.parts.temporal ? c.add(c.sub(n.add(s).add(e).add(w).div(4)).mul(0.55)).clamp(least, most) : c;
      const colour = open(crisp as unknown as Vec3).toVar();
      if (bloom) colour.assign(mix(colour, this.source.sample(place).level(BASE).rgb, 0.045));
      if (this.falling) {
        const { texture: drops } = this.falling;
        If(this.fallsNow.greaterThan(0), () => {
          const air = texture(drops).sample(place).level(BASE).toVar();
          colour.assign(colour.mul(air.a.oneMinus()).add(air.rgb.mul(this.exposure)));
        });
      }
      colour.mulAssign(this.meterNow.sample(vec2(0.5)).level(BASE).r.exp2());
      // A lens passes a little less light towards its corners.
      const aside = place.sub(0.5).toVar();
      colour.mulAssign(aside.dot(aside).mul(0.36).oneMinus());
      const film = develop(colour as unknown as Vec3);
      const grain = interleavedGradientNoise(screenCoordinate.xy.add(light.frame.mul(2.3))).sub(0.5).div(255);
      return vec4((sRGBTransferOETF(film) as unknown as Vec3).add(grain), 1);
    })();
  }

  private resize(renderer: WebGPURenderer): boolean {
    const { width, height } = renderer.getDrawingBufferSize(this.size);
    const [w, h] = [Math.max(Math.round(width * this.scale), 8), Math.max(Math.round(height * this.scale), 8)];
    const sameScreen = this.history[0].width === width && this.history[0].height === height;
    if (sameScreen && this.drawn.width === w && this.drawn.height === h) return false;
    this.drawn.setSize(w, h);
    this.lit.setSize(w, h);
    this.falling?.setSize(w, h);
    this.occlusion?.setSize(w, h);
    this.beams?.setSize(w, h);
    this.mist?.setSize(w, h);
    this.eye.size.value.set(w, h);
    for (const each of this.history) each.setSize(width, height);
    this.glows.forEach((each, i) => each.setSize(Math.max(width >> (i + 1), 2), Math.max(height >> (i + 1), 2)));
    // The picture so far has the size of the screen, so it still holds when only the drawn size changes.
    return !sameScreen;
  }

  /**
   * Builds what these things need to be drawn into the picture, a little between each two frames. Their surfaces and
   * pipelines are then ready when they first come into view.
   */
  async prepare(renderer: WebGPURenderer, scene: Scene, camera: PerspectiveCamera, things: Object3D[]): Promise<void> {
    const falls = things.filter((o) => this.falling && o.userData["weather"]);
    for (const [list, target, outputs] of [[things.filter((o) => !falls.includes(o)), this.drawn, this.parts.temporal ? this.outputs : null], [falls, this.falling, null]] as const) {
      const seen = list.filter((o) => o.layers.test(camera.layers));
      if (!seen.length) continue;
      let built = Promise.resolve();
      const group = new Group();
      group.matrixWorldAutoUpdate = false;
      shown(seen, group, () => aside(renderer, () => {
        renderer.setMRT(outputs);
        renderer.setRenderTarget(target);
        // three.js asks the canvas here, which has no depth, and not the target. It would build everything a second time when it is drawn.
        const { depth } = renderer;
        renderer.depth = target!.depthBuffer;
        built = renderer.compileAsync(group, camera, scene);
        renderer.depth = depth;
      }));
      await built;
    }
  }

  /** Share of the screen's width and height that is really drawn. The rest comes from earlier frames. */
  setScale(scale: number): void {
    this.scale = scale;
  }

  /** `jump` means the view or the light changed at once, so nothing old may be mixed in. While `settling`, brightness follows at once. */
  render(renderer: WebGPURenderer, scene: Scene, camera: PerspectiveCamera, exposure: number, dt: number, jump: boolean, settling: boolean): void {
    const { temporal, bloom } = this.parts;
    const restart = this.resize(renderer) || jump;
    this.exposure.value = exposure;
    // After a cut the first frames count equally, so that a few of them already make a smooth picture.
    this.since = restart ? 1 : this.since + 1;
    this.fresh.value = this.since < 10 ? 1 / this.since : 0;
    this.pace.value = restart || settling ? 1 : 1 - Math.exp(-dt / 0.9);
    this.turn++;
    light.frame.value = temporal ? this.turn % 64 : 0;

    aside(renderer, () => {
      if (temporal) {
        const [x, y] = HALTON[this.turn % HALTON.length]!;
        this.jitter.value.set(x, y);
        this.still.copy(camera.projectionMatrix);
        velocity.setProjectionMatrix(this.still);
        camera.projectionMatrix.premultiply(this.shift.makeTranslation((-2 * x) / this.drawn.width, (2 * y) / this.drawn.height, 0));
        camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
        renderer.setMRT(this.outputs);
      }
      camera.updateMatrixWorld();
      this.eye.look(camera);
      // What falls crosses the picture too fast for smoothing over time: it would leave no trace itself, and tear holes
      // into whatever stands behind it. It is drawn on its own and laid over the finished picture.
      const falls = this.falling ? scene.children.filter((o) => o.visible && o.userData["weather"]) : [];
      for (const each of falls) each.visible = false;
      renderer.setRenderTarget(this.drawn);
      renderer.render(scene, camera);
      renderer.setMRT(null);
      for (const each of falls) each.visible = true;
      if (temporal) {
        velocity.setProjectionMatrix(null as unknown as Matrix4);
        // Made afresh, not put back: three.js turns the camera to reversed depth only while it draws the first frame.
        camera.updateProjectionMatrix();
      }

      this.fallsNow.value = falls.length;
      if (falls.length) {
        this.fallScene.children = falls;
        renderer.setRenderTarget(this.falling);
        renderer.autoClearDepth = false;
        renderer.render(this.fallScene, camera);
        renderer.autoClearDepth = true;
      }

      this.occlusion?.run(renderer);
      this.beams?.run(renderer);
      this.mist?.run(renderer);
      this.combine.run(renderer, this.lit);
      const [into, from] = this.turn % 2 ? [this.history[1], this.history[0]] : [this.history[0], this.history[1]];
      this.past.value = from.texture;
      this.now.value = temporal ? into.texture : this.lit.texture;
      if (temporal) this.settle.run(renderer, into);

      this.first.run(renderer, this.glows[0]!);
      for (let i = 1; i < this.glows.length; i++) {
        this.source.value = this.glows[i - 1]!.texture;
        this.down.run(renderer, this.glows[i]!);
      }
      const [meterInto, meterFrom] = this.turn % 2 ? [this.meters[1], this.meters[0]] : [this.meters[0], this.meters[1]];
      this.meterPast.value = meterFrom.texture;
      this.meterNow.value = meterInto.texture;
      this.measure.run(renderer, meterInto);
      if (bloom) this.spread(renderer);
      this.source.value = this.rising[0]!.texture;

      const { toneMapping, outputColorSpace } = renderer;
      renderer.toneMapping = NoToneMapping;
      renderer.outputColorSpace = LinearSRGBColorSpace;
      this.finish.run(renderer, null);
      Object.assign(renderer, { toneMapping, outputColorSpace });
    });
  }

  private readonly rising = this.glows.slice(0, 5).map((_, i) => target(`glow up ${i}`, 1, 1));

  /** Adds the wide glows back into the narrow ones, from the smallest up. */
  private spread(renderer: WebGPURenderer): void {
    for (let i = this.rising.length - 1; i >= 0; i--) {
      const into = this.rising[i]!;
      into.setSize(this.glows[i]!.width, this.glows[i]!.height);
      this.source.value = this.glows[i]!.texture;
      this.wider.value = (this.rising[i + 1] ?? this.glows[i + 1]!).texture;
      this.up.run(renderer, into);
    }
  }
}

/** How much of a pixel's light came straight from the sun, and how much from all around. Later passes shade each on its own. */
function shares() {
  return Fn((builder: unknown) => {
    const total = luminance(output.rgb).max(1e-5);
    const direct = luminance(directPart).add(luminance(emissive as unknown as Vec3)).div(total);
    const around = direct.oneMinus().saturate();
    // A crown full of leaves already knows how deep inside each sprig sits, and leaves pass light on to each other.
    if ((builder as { material: { sheet?: boolean } }).material.sheet) around.mulAssign(shared.leaves.mul(-0.5).add(1));
    return vec2(around, luminance(sunPart).div(total).saturate());
  })();
}

/** Average of a picture around each point, reaching `reach` of its pixels out. */
function around(source: { sample(place: Vec2): { level(at: Float): Vec4 } } & object, reach: number): Vec4 {
  return Fn(() => {
    const dot = vec2(textureSize(source as never) as unknown as Vec2).reciprocal().mul(reach).toVar();
    const sum = source.sample(uv() as unknown as Vec2).level(BASE).mul(4).toVar();
    for (const [x, y] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) sum.addAssign(source.sample(uv().add(dot.mul(vec2(x, y))) as unknown as Vec2).level(BASE).mul(2));
    for (const [x, y] of [[-2, 0], [2, 0], [0, -2], [0, 2]] as const) sum.addAssign(source.sample(uv().add(dot.mul(vec2(x, y))) as unknown as Vec2).level(BASE));
    return sum.div(16);
  })() as unknown as Vec4;
}

/** Brightness and two colour differences, so that clamping does not shift hues. */
const split = (c: Vec3): Vec3 => vec3(c.r.add(c.b).mul(0.25).add(c.g.mul(0.5)), c.r.sub(c.b).mul(0.5), c.g.mul(0.5).sub(c.r.add(c.b).mul(0.25))) as unknown as Vec3;
const merge = (t: Vec3): Vec3 => vec3(t.x.add(t.y).sub(t.z), t.x.add(t.z), t.x.sub(t.y).sub(t.z)) as unknown as Vec3;

/** Reads between pixels with a curve that keeps detail, in five looks. */
function sharpRead(source: { sample(place: Vec2): { level(at: Float): Vec4 } }, place: Vec2, size: Vec2): Vec3 {
  const spot = place.mul(size);
  const middle = spot.sub(0.5).floor().add(0.5).toVar();
  const f = spot.sub(middle).toVar();
  const w0 = f.mul(f.mul(f.mul(-0.5).add(1)).sub(0.5)).toVar();
  const w1 = f.mul(f).mul(f.mul(1.5).sub(2.5)).add(1);
  const w2 = f.mul(f.mul(f.mul(-1.5).add(2)).add(0.5));
  const w3 = f.mul(f).mul(f.mul(0.5).sub(0.5)).toVar();
  const w12 = w1.add(w2).toVar();
  const p0 = middle.sub(1).div(size).toVar();
  const p3 = middle.add(2).div(size).toVar();
  const p12 = middle.add(w2.div(w12)).div(size).toVar();
  const at = (x: Float, y: Float, w: Float) => source.sample(vec2(x, y) as unknown as Vec2).level(BASE).rgb.mul(w);
  const [a, b, c, d, e] = [w12.x.mul(w0.y), w0.x.mul(w12.y), w12.x.mul(w12.y), w3.x.mul(w12.y), w12.x.mul(w3.y)];
  const sum = at(p12.x, p0.y, a).add(at(p0.x, p12.y, b)).add(at(p12.x, p12.y, c)).add(at(p3.x, p12.y, d)).add(at(p12.x, p3.y, e));
  return sum.div(a.add(b).add(c).add(d).add(e)).max(0) as unknown as Vec3;
}

/** The film curve: soft highlights that keep their colour, then a touch more contrast and colour than the flat original. */
function develop(colour: Vec3): Vec3 {
  const flat = (agxToneMapping as unknown as (colour: Vec3, exposure: Float) => Vec3)(colour, float(1.35)).toVar();
  const grey = luminance(flat).toVar();
  const curved = grey.pow(1.16).mul(1.1);
  const rich = mix(vec3(grey), flat, 1.14).max(0).div(grey.max(1e-4)).mul(curved);
  return rich.clamp(0, 1) as unknown as Vec3;
}

function halton(index: number, base: number): number {
  let [result, share] = [0, 1];
  for (let i = index; i > 0; i = Math.floor(i / base)) {
    share /= base;
    result += share * (i % base);
  }
  return result;
}
