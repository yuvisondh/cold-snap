import type { DepthTexture } from "three/webgpu";
import {
  float, Fn, fract, getViewPosition, If, interleavedGradientNoise, ivec2, Loop, max, mix, screenCoordinate, texture, texture3D, time, uv, vec2, vec3, vec4,
} from "three/tsl";
import { shared } from "../world/shared";
import { mapUv, type CampusMap } from "./campus";
import type { Clouds } from "./clouds";
import type { Eye } from "./eye";
import { Pass, target, type Float, type Vec2, type Vec3 } from "./gpu";
import { light } from "./light";
import { enlarge } from "./occlusion";
import type { Shadows } from "./shadows";

const BASE = float(0);
const STEPS = 14;
/** Light lost per metre where mist lies thickest. */
const THICK = 0.07;
/** Seconds a patch of mist is carried along before it is let go and another has taken over. */
const CARRY = 24;

/** Morning mist lying in the hollows: it creeps along the drift that weather works out and glows in the low sun. */
export class GroundMist {
  /** Red: sunlight caught, green: sky light caught, blue: share of the light behind that gets through, alpha: distance. */
  private readonly rough = target("ground mist rough", 1, 1);
  private readonly made = target("ground mist", 1, 1);
  private readonly pass: Pass;
  private readonly smooth: Pass;

  constructor(depth: DepthTexture, eye: Eye, private readonly campus: CampusMap, clouds: Clouds, shadows: Shadows) {
    const depths = texture(depth);
    const amount = this.amount(clouds);
    this.pass = new Pass(
      "ground mist",
      Fn(() => {
        const place = uv();
        const p = (getViewPosition as unknown as (place: Vec2, depth: Float, back: unknown) => Vec3)(place, depths.sample(place).level(BASE).r as unknown as Float, eye.unproject).toVar();
        const distance = p.length().toVar();
        const d = eye.world.mul(vec4(p.div(distance), 0)).xyz.toVar();
        // Looking up, the ray is soon above all mist.
        const far = distance.min(260).min(float(14).div(d.y.max(0.001))).toVar();
        const noise = interleavedGradientNoise(screenCoordinate.xy.add(light.frame.mul(5.588238))).toVar();
        const [sun, sky] = [float(0).toVar(), float(0).toVar()];
        const clear = float(1).toVar();
        const before = float(0).toVar();
        Loop(STEPS, ({ i }) => {
          const to = float(i).add(1).div(STEPS).pow(1.7).mul(far).toVar();
          const spot = eye.position.add(d.mul(mix(before, to, noise))).toVar();
          const here = amount(spot as unknown as Vec3).toVar();
          If(here.greaterThan(0.0002), () => {
            const kept = here.mul(to.sub(before)).negate().exp().toVar();
            const caught = clear.mul(kept.oneMinus()).toVar();
            sky.addAssign(caught);
            sun.addAssign(caught.mul(shadows.inAir(spot as unknown as Vec3)).mul(clouds.shadowAt(spot.xz as unknown as Vec2)));
            clear.mulAssign(kept);
          });
          before.assign(to);
        });
        // Droplets throw most light forwards. What bounces between them comes out evenly.
        const g = 0.65;
        const forward = float((1 - g * g) / (4 * Math.PI)).div(float(1 + g * g).sub(d.dot(shared.sunDirection).mul(2 * g)).pow(1.5));
        return vec4(sun.mul(mix(float(1 / (4 * Math.PI)), forward, 0.6)), sky, clear, p.z.negate().min(60000));
      })(),
    );
    // A ray between trunks meets the sun in one step or in none, which would sparkle. Its neighbours looked at other places.
    const rough = texture(this.rough.texture);
    this.smooth = new Pass(
      "ground mist",
      Fn(() => {
        const at = ivec2(screenCoordinate.xy).toVar();
        const here = rough.load(at).toVar();
        const sum = vec3(0).toVar();
        const total = float(0).toVar();
        const brightness = (colour: unknown) => (colour as Vec3).dot(vec3(0.21, 0.72, 0.07));
        const sunny = brightness(shared.sunColour).toVar();
        const shaded = brightness((shared.skyLight as unknown as Vec3).add(shared.groundLight as unknown as Vec3)).div(2 * Math.PI).max(1e-6).toVar();
        for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) {
          const texel = rough.load(at.add(ivec2(x, y))).toVar();
          // Only what lies at a similar distance, so that no trunk gets a rim. Beyond the edge the distance reads as 0.
          const near = texel.a.sub(here.a).abs().div(here.a.mul(0.08).add(0.05)).negate().exp();
          // One lucky step in the sun outshines all its neighbours and would leave a blotch, elsewhere in every frame when
          // the camera moves. The more a texel outshines shaded mist, the less it counts. Even sunlight stays as it is.
          const w = near.div(texel.r.mul(sunny).div(texel.g.add(0.001).mul(shaded)).add(1)).toVar();
          sum.addAssign(texel.rgb.mul(w));
          total.addAssign(w);
        }
        return vec4(sum.div(total), here.a);
      })(),
    );
  }

  /** Light lost per metre at a place in the air. */
  private amount(clouds: Clouds) {
    // Swells some twenty metres wide with small wisps on them.
    const patches = (xz: Vec2, height: Float) => texture3D(clouds.noise, vec3(xz.x, height, xz.y).div(vec3(90, 14, 90))).level(BASE).rg.dot(vec2(0.6, 0.4)) as unknown as Float;
    return Fn(([place]: [Vec3]): Float => {
      const cell = shared.mistMap.sample(mapUv(place.xz)).level(BASE).toVar();
      const height = place.y.sub(this.campus.map.sample(mapUv(place.xz)).level(BASE).a).max(0).toVar();
      const found = float(0).toVar();
      If(cell.b.greaterThan(0.01).and(height.lessThan(3)), () => {
        // A pattern carried along for ever would be torn apart where the drift differs. Two copies take turns instead,
        // each starting afresh while the other is the one that shows. Both carry the same pattern, or the mist would seem to breathe.
        const along = cell.rg.mul(2).sub(1).mul(0.35).add(shared.wind.mul(0.25)).toVar();
        const turn = fract(time.div(CARRY)).toVar();
        const other = fract(turn.add(0.5)).toVar();
        const one = patches(place.xz.sub(along.mul(turn.mul(CARRY))) as unknown as Vec2, height);
        const two = patches(place.xz.sub(along.mul(other.mul(CARRY))) as unknown as Vec2, height);
        const lumps = mix(one, two, turn.sub(0.5).abs().mul(2)).toVar();
        // Knee to chest high.
        const top = mix(float(0.25), float(1.3), lumps.sub(0.25).mul(2).saturate()).toVar();
        found.assign(cell.b.mul(height.div(top).pow(2).negate().exp()).mul(lumps.mul(1.4)).mul(shared.mist).mul(THICK));
      });
      return found;
    }) as unknown as (place: Vec3) => Float;
  }

  setSize(width: number, height: number): void {
    for (const each of [this.rough, this.made]) each.setSize(Math.ceil(width / 4), Math.ceil(height / 4));
  }

  run(renderer: Parameters<Pass["run"]>[0]): void {
    if (shared.mist.value === 0) return;
    this.pass.run(renderer, this.rough);
    this.smooth.run(renderer, this.made);
  }

  /** Lays the mist over the light that comes from a distance. */
  over(colour: Vec3, place: Vec2, distance: Float): Vec3 {
    return Fn(() => {
      const seen = vec3(colour).toVar();
      If(shared.mist.greaterThan(0), () => {
        const mist = enlarge(this.made.texture, place, distance, (texel) => texel.a).toVar();
        const around = (shared.skyLight as unknown as Vec3).add(shared.groundLight as unknown as Vec3).div(2 * Math.PI);
        seen.assign(seen.mul(mist.b).add((shared.sunColour as unknown as Vec3).mul(mist.r)).add(around.mul(mist.g)));
      });
      return max(seen, 0);
    })() as unknown as Vec3;
  }
}
