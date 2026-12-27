import { LinearFilter, RedFormat, Vector2, Vector3, type WebGPURenderer } from "three/webgpu";
import { Break, float, Fn, If, interleavedGradientNoise, Loop, max, mix, screenCoordinate, smoothstep, texture, texture3D, uv, vec2, vec3, vec4 } from "three/tsl";
import { shared } from "../world/shared";
import { aside, fall, Pass, perFrame, swappable, target, type Float, type Vec2, type Vec3, type Vec4 } from "./gpu";
import { light } from "./light";
import { cloudNoise } from "./noise";

const EARTH = 6371000;
/** Always read the full-size picture, never a smaller copy. */
const BASE = float(0);
/** Heights above campus of the billowing layer and of the thin high sheet. */
const HIGH = 6500;
/** Side of the square of ground covered by the cloud shadow map, centred on campus. */
const SHADOW_SPAN = 4096;
const SHADOW_CENTRE = vec2(-320, 50);

/** The upper half of the sky laid out on a square, evenly in all directions. */
export const domeUv = Fn(([d]: [Vec3]): Vec2 => {
  const p = d.xz.div(d.x.abs().add(d.y.max(0)).add(d.z.abs()));
  return vec2(p.x.add(p.y), p.x.sub(p.y)).mul(0.5).add(0.5);
}) as unknown as (d: Vec3) => Vec2;

const domeDirection = (place: Vec2): Vec3 => {
  const t = place.mul(2).sub(1);
  const p = vec2(t.x.add(t.y), t.x.sub(t.y)).mul(0.5);
  return vec3(p.x, float(1).sub(p.x.abs()).sub(p.y.abs()), p.y).normalize();
};

/** Distance along a view direction to a height above the curved ground. */
const reach = (up: Float, height: Float | number): Float => {
  const rise = up.mul(EARTH);
  return rise.mul(rise).add((typeof height === "number" ? float(height) : height).mul(2 * EARTH)).sqrt().sub(rise);
};

/**
 * Clouds are marched into a picture of the whole sky, a few tiles per frame, not into the camera image. They are so far
 * away that walking does not change them, turning the head costs nothing, and mirrors and glass can read the same picture.
 */
export class Clouds {
  readonly noise = cloudNoise();
  private readonly domes;
  private readonly older;
  private readonly newer;
  private readonly blend = perFrame(1);
  private readonly offset = perFrame(0);
  /** Metres the clouds move until the live ones reach the sky being painted, and how far that sky is ahead of the one before. */
  private readonly late = perFrame(new Vector2());
  private readonly moved = perFrame(new Vector2());
  /** Share of a new sky that is painted afresh; the rest is the one before, moved on. It takes the grain out. */
  private readonly renew = perFrame(1);
  private readonly painted = new Vector2();
  private skies = 0;
  private covered = 0;
  private readonly pass: Pass;
  private readonly shadowPass: Pass;
  private readonly shadowTarget = target("cloud shadows", 128, 128, { format: RedFormat, magFilter: LinearFilter });
  private readonly shadowMap = texture(this.shadowTarget.texture);
  /** The high ice cloud of the day: how much of it, its angle to the wind, and how drawn out it is. */
  private readonly ice = perFrame(new Vector3());
  /** Where the wind blows to up there: without the gusts at the ground, and the same for all pieces of one sky. */
  private readonly along = perFrame(new Vector2(1, 0));
  private readonly heading = new Vector2(1, 0);
  /** How far the wind has carried the clouds since the start, in metres. */
  private readonly blown = new Vector2();
  private tile = 0;
  private writing = 0;
  private turn = 0;

  /** `tiles` is how many frames one new sky takes; `steps` how finely a cloud is sampled. */
  constructor(private readonly size: number, private readonly tiles: number, steps: number, lightSteps: number) {
    this.domes = [0, 1, 2].map((i) => target(`clouds ${i}`, size, size));
    this.older = swappable(this.domes[1]!.texture);
    this.newer = swappable(this.domes[2]!.texture);
    this.pass = new Pass("clouds", this.march(steps, lightSteps));
    this.shadowPass = new Pass("cloud shadows", vec4(this.shade(uv().sub(0.5).mul(SHADOW_SPAN).add(SHADOW_CENTRE)), 0, 0, 1));
  }

  private readonly bottom = mix(float(1500), float(900), smoothstep(0.6, 1, light.cover));
  private readonly depth = mix(float(700), float(1100), light.cover);

  /** Light lost per metre at a point, given in metres from campus with the height separate. */
  private readonly density = this.body(false);
  /** The same with the finest curls, for what the eye sees of a cloud. */
  private readonly curled = this.body(true);

  private body(curls: boolean) {
    return Fn(([p, height, crisp]: [Vec3, Float, Float]): Float => {
      const level = height.sub(this.bottom).div(this.depth).toVar();
      const q = p.sub(vec3(light.drift.x, 0, light.drift.y));
      const shape = texture3D(this.noise, vec3(q.x, height, q.z).div(vec3(7400, 5200, 7400))).level(BASE).r;
      // Fields of cloud and open sky, a few kilometres apart, unless the sky is closed.
      const field = texture3D(this.noise, vec3(q.x.div(31000), 0.37, q.z.div(31000))).level(BASE).r.sub(0.5);
      const cover = light.cover.add(field.mul(light.cover).mul(light.cover.oneMinus()).mul(1.8)).toVar();
      // More than a few fair-weather clouds are made of round cells a few hundred metres wide. They tear the edges, until the
      // sky closes, and hang from the underside. The sun does not see the hollows between them: it would shine in below the base.
      const lumps = smoothstep(0.14, 0.34, light.cover).mul(crisp.mul(2.5).min(1)).toVar();
      const torn = lumps.mul(fall(0.55, 0.85, light.cover)).toVar();
      const cells = texture3D(this.noise, vec3(q.x, height, q.z).div(vec3(2600, 4000, 2600))).level(BASE).g.sub(0.5).toVar();
      if (curls) level.subAssign(float(0.5).sub(cells).mul(lumps).mul(0.21));
      const rise = smoothstep(0, 0.12, level).mul(mix(fall(0.35, 1, level), fall(0.8, 1, level), smoothstep(0.7, 1, light.cover)));
      const body = shape.add(cells.mul(torn).mul(0.33)).sub(cover.max(0).pow(mix(float(1.7), float(0.6), cover.saturate())).mul(1.08).oneMinus()).mul(2.6).mul(rise).toVar();
      If(body.greaterThan(0), () => {
        const wisps = texture3D(this.noise, vec3(q.x, height, q.z).div(1150)).level(BASE).g.toVar();
        if (curls) wisps.assign(mix(wisps, texture3D(this.noise, vec3(q.z, height, q.x).div(293)).level(BASE).g, crisp.mul(crisp).mul(0.4)));
        // Firm cloud ends in billows. The thin edge of a small cloud frays into threads instead of falling apart into balls.
        const loss = mix(wisps, wisps.oneMinus(), max(smoothstep(0.08, 0.45, body), torn));
        body.subAssign(mix(float(0.5), loss, crisp).mul(mix(float(0.42), float(0.7), torn)).mul(body.oneMinus().max(0)));
      });
      return body.saturate().mul(0.028);
    }) as unknown as (p: Vec3, height: Float, crisp: Float) => Float;
  }

  /** Share of sunlight that gets through the clouds to a point on the ground. */
  private shade(place: Vec2): Float {
    return Fn(() => {
      const sun = shared.sunDirection;
      // A low sun looks through a long stretch of sky and would nearly always find a cloud. Kept short, light and shade alternate.
      const up = sun.y.max(0.32);
      const total = float(0).toVar();
      Loop(5, ({ i }) => {
        const height = this.bottom.add(this.depth.mul(float(i).add(0.5).div(5)));
        const at = place.add(sun.xz.div(up).mul(height));
        total.addAssign(this.density(vec3(at.x, 0, at.y), height, float(0)));
      });
      // Even a thin cloud takes a little, and light scattered forward softens the darkest ones.
      return total.mul(this.depth).div(5).mul(1.4).negate().exp().mul(0.94).add(0.06);
    })() as unknown as Float;
  }

  private march(steps: number, lightSteps: number) {
    return Fn(() => {
      const d = domeDirection(uv()).toVar();
      const up = d.y.max(0.004).toVar();
      const sun = shared.sunDirection;
      const towards = d.dot(sun).toVar();
      const colour = vec3(0).toVar();
      const clear = float(1).toVar();
      const near = reach(up, this.bottom).toVar();
      const far = reach(up, this.bottom.add(this.depth)).toVar();
      const stride = far.sub(near).div(steps).toVar();
      const drawnAt = vec3(this.late.x, 0, this.late.y);
      const travelled = near.add(stride.mul(interleavedGradientNoise(screenCoordinate.xy.add(this.offset)).mul(0.7).add(0.15))).toVar();
      const lobe = (g: number) => float((1 - g * g) / (4 * Math.PI)).div(float(1 + g * g).sub(towards.mul(2 * g)).pow(1.5));

      // Wisps too small for this distance only turn into speckle.
      const crisp = near.div(9000).negate().exp().toVar();

      Loop(steps, () => {
        const p = d.mul(travelled).add(drawnAt).toVar();
        // Height above ground that falls away over the horizon.
        const height = p.y.add(travelled.mul(travelled).div(2 * EARTH)).toVar();
        const amount = this.curled(p, height, crisp).toVar();
        If(amount.greaterThan(0.00002), () => {
          const shadow = float(0).toVar();
          Loop({ start: 0, end: lightSteps, type: "int", condition: "<" }, ({ i }) => {
            const ahead = float(45).mul(float(2.1).pow(float(i)));
            shadow.addAssign(this.density(p.add(sun.mul(ahead)), height.add(sun.y.mul(ahead)), crisp).mul(ahead).mul(1.1));
          });
          // Three rounds of scattering, each softer and less directed than the one before.
          const sunlit = shadow.negate().exp().mul(lobe(0.75).mul(0.75).add(lobe(-0.2).mul(0.25)))
            .add(shadow.mul(-0.4).exp().mul(lobe(0.35)).mul(0.65))
            .add(shadow.mul(-0.12).exp().mul(0.3 / (4 * Math.PI)));
          const level = height.sub(this.bottom).div(this.depth).saturate();
          const around = light.cloudShade.mul(level.mul(0.75).add(0.45)).add(shared.groundLight.mul(level.oneMinus().mul(0.09)));
          const lit = light.lowCloudSun.mul(sunlit).mul(2.1).add(around);
          const through = amount.mul(stride).negate().exp();
          colour.addAssign(lit.mul(clear).mul(through.oneMinus()));
          clear.mulAssign(through);
        });
        If(clear.lessThan(0.01), () => Break());
        travelled.addAssign(stride);
      });

      // Far clouds sink into the air in front of them.
      const distance = near.div(48000).negate().exp().toVar();
      colour.mulAssign(distance);
      clear.assign(mix(float(1), clear, distance));

      // Behind them, thin ice cloud, or the great sheet of a chinook with its clear band over the mountains.
      const sheetAt = reach(up, mix(float(HIGH), float(4600), light.arch)).toVar();
      const place = d.xz.mul(sheetAt).toVar();
      const carried = light.drift.sub(this.late).toVar();
      const q = place.sub(carried.mul(1.6)).toVar();
      const [cos, sin] = [this.ice.y.cos().toVar(), this.ice.y.sin().toVar()];
      const wind = vec2(this.along.x.mul(cos).sub(this.along.y.mul(sin)), this.along.x.mul(sin).add(this.along.y.mul(cos))).toVar();
      // On some days streaks along the wind, bent, broken up and gathered in patches, on others soft veils, on many nothing.
      const bend = texture3D(this.noise, vec3(q.x.div(61000), 0.9, q.y.div(61000))).level(BASE).r.sub(0.5).toVar();
      const streak = vec2(q.dot(wind).div(mix(float(15000), float(26000), this.ice.z)), q.dot(vec2(wind.y.negate(), wind.x)).div(13000).add(bend.mul(0.7))).toVar();
      const coarse = texture3D(this.noise, vec3(streak.x, streak.y, 0.2)).level(BASE).r;
      const fine = texture3D(this.noise, vec3(streak.x.mul(2.3), streak.y.mul(2.6), 0.7)).level(BASE);
      const ice = smoothstep(float(0.55).sub(light.cover.mul(0.35)), 1.3, coarse.mul(0.66).add(fine.r.mul(0.2)).add(fine.g.mul(0.14)).add(bend.mul(0.5))).mul(mix(this.ice.x.mul(0.36), float(0.6), light.cover.mul(light.cover)));
      const edge = texture3D(this.noise, vec3(place.y.div(52000), 0.61, carried.x.div(90000))).level(BASE).r.sub(0.5).mul(9000);
      const sheet = smoothstep(-19500, -14500, place.x.add(edge)).mul(fine.g.mul(0.35).add(coarse.mul(0.25)).add(0.55)).mul(0.97);
      const cover = mix(ice, sheet, light.arch).mul(near.div(90000).negate().exp()).toVar();
      const thick = mix(float(1), sheet.oneMinus().mul(0.75).add(0.25), light.arch);
      const glow = lobe(0.7).mul(0.8).add(0.1).mul(thick);
      const tint = light.highCloudSun.mul(glow).mul(1.5).add(light.cloudShade.mul(mix(float(1.15), float(0.8), light.arch)));
      colour.addAssign(tint.mul(cover).mul(clear));
      clear.mulAssign(cover.oneMinus());
      const from = d.mul(near.add(far).mul(0.5)).sub(vec3(this.moved.x, 0, this.moved.y)).normalize();
      return mix(this.newer.sample(domeUv(from)).level(BASE), vec4(colour, clear), this.renew);
    })();
  }

  /** Light added by clouds (rgb) and share of the sky behind that shows through (a). `d` must point up. */
  at(d: Vec3): Vec4 {
    const place = domeUv(d);
    return mix(this.older.sample(place).level(BASE), this.newer.sample(place).level(BASE), this.blend) as unknown as Vec4;
  }

  /** Sunlight reaching a place on the ground through the clouds, 0 to 1. */
  shadowAt(xz: Vec2): Float {
    return max(this.shadowMap.sample(xz.sub(SHADOW_CENTRE).div(SHADOW_SPAN).add(0.5)).level(BASE).r, 0) as unknown as Float;
  }

  /** The light has changed at once: nothing of the sky so far is worth keeping. */
  restart(): void {
    this.skies = this.tile = 0;
  }

  /** Paints the next `pieces` of sky, or all of it at once. Tells when nothing shows any more of a sky with other clouds. */
  update(renderer: WebGPURenderer, atOnce: boolean, pieces = 1): boolean {
    let changed = false;
    if (!atOnce && !pieces) return changed;
    aside(renderer, () => {
      if (atOnce || this.tile % 2 === 0) this.shadowPass.run(renderer, this.shadowTarget);
      const side = Math.sqrt(this.tiles);
      const tile = this.size / side;
      const cover = light.cover.value;
      for (let left = atOnce ? this.tiles : pieces; left > 0; left--) {
        if (atOnce || this.tile === 0) {
          // Another amount of cloud is another sky, which must not show through.
          if (Math.abs(cover - this.covered) > 0.03) this.skies = 0;
          this.covered = cover;
          this.moved.value.copy(light.drift.value).sub(this.painted);
          this.painted.copy(light.drift.value);
          this.along.value.copy(this.heading);
          this.renew.value = Math.max(1 / ++this.skies, 0.35);
        }
        this.late.value.copy(light.drift.value).sub(this.painted);
        // All pieces of one sky have the same amount of cloud, or their edges would show while the weather changes.
        light.cover.value = this.covered;
        const into = this.domes[this.writing]!;
        into.scissorTest = !atOnce;
        into.scissor.set((this.tile % side) * tile, Math.floor(this.tile / side) * tile, tile, tile);
        this.pass.run(renderer, into, true);
        if (atOnce) this.tile = this.tiles - 1;
        if (++this.tile < this.tiles) continue;
        // A finished sky fades in while the next one is painted.
        this.tile = 0;
        changed ||= atOnce || this.skies === 2;
        this.turn = (this.turn + 1) % 8;
        this.offset.value = this.turn * 5.588238;
        this.older.value = atOnce ? into.texture : this.newer.value;
        this.newer.value = into.texture;
        this.writing = this.domes.findIndex((dome) => dome.texture !== this.older.value && dome.texture !== this.newer.value);
        if (atOnce) break;
      }
      light.cover.value = cover;
    });
    this.blend.value = (this.tile + 1) / this.tiles;
    return changed;
  }

  /** Moves the clouds with the wind at their height, which is stronger than at the ground. Every day has its own sky. */
  drift(dt: number, time: number, windFrom: number): void {
    const to = ((windFrom + 180) * Math.PI) / 180;
    this.heading.set(Math.sin(to), -Math.cos(to));
    this.blown.addScaledVector(shared.wind.value as Vector2, 3 * dt);
    // One day turns into the next without a jump: at most 60 km in 24 hours, slower than any wind.
    const days = time / 86_400_000;
    const luck = (row: number) => {
      const on = (day: number) => { const v = Math.sin(day * 12.9898 + row * 78.233) * 43758.5453; return v - Math.floor(v); };
      return on(Math.floor(days)) + (on(Math.floor(days) + 1) - on(Math.floor(days))) * (days % 1);
    };
    light.drift.value.set(this.blown.x + luck(0) * 60_000, this.blown.y + luck(1) * 60_000);
    this.ice.value.set(Math.min(Math.max((luck(2) - 0.3) * 1.8, 0), 1), (luck(3) - 0.5) * 1.6, luck(4));
  }
}
