import type { DepthTexture, NodeBuilder } from "three/webgpu";
import {
  cameraPosition, float, Fn, getViewPosition, If, interleavedGradientNoise, Loop, mix, normalize, output, positionWorld, screenCoordinate, texture, texture3D, uv, vec3, vec4,
} from "three/tsl";
import type { Weather } from "../contracts";
import { shared } from "../world/shared";
import { mapUv, type CampusMap } from "./campus";
import { hasRoomLight } from "./campus-light";
import type { Clouds } from "./clouds";
import type { Eye } from "./eye";
import { fall, Pass, target, type Float, type Vec2, type Vec3, type Vec4 } from "./gpu";
import { light } from "./light";
import { enlarge } from "./occlusion";
import type { Shadows } from "./shadows";
import type { SkyView } from "./sky";

const BASE = float(0);
/** Height at which blowing snow has thinned to a third. */
const DRIFT_HEIGHT = 1.6;

/** Light lost per metre: clear prairie air, thicker with rain and snow. `drift` is snow blown along the ground. */
export function thickness(weather: Weather): { air: number; drift: number } {
  const { precipitation, intensity, windSpeed, snowDepth, temperature, cloudCover } = weather;
  // Snow hides things beyond 2500 m when light, 660 m when steady and 250 m in a storm. Heavy rain does so beyond 3000 m.
  const falling = precipitation === "snow" ? 0.0156 * intensity ** 1.91 : precipitation === "rain" ? 0.0013 * intensity : 0;
  const air = 0.00005 + 0.00012 * cloudCover + falling;
  const loose = Math.min(snowDepth / 0.05, 1) * Math.min(Math.max((-1 - temperature) / 3, 0), 1);
  return { air, drift: loose * Math.min(Math.max((windSpeed - 7) / 9, 0), 1) * 0.02 };
}

/** Puts the air between camera and surface over the finished colour of a material. For `scene.fogNode`. */
export function airLight(sky: SkyView, campus: CampusMap, noise: Clouds["noise"] | null) {
  return Fn((builder: NodeBuilder) => {
    const way = positionWorld.sub(cameraPosition).toVar();
    const distance = way.length().toVar();
    const d = way.div(distance.max(0.001)).toVar();
    const lost = light.haze.mul(distance).toVar();
    if (noise) {
      // How far the wind has carried the air so far. Clouds go three times as fast. Gusts must not tear the pattern away.
      const carried = light.drift.div(3);
      // Snow falls in curtains that the wind carries along.
      If(light.haze.greaterThan(0.0008), () => {
        const spot = positionWorld.xz.mul(0.5).add(cameraPosition.xz.mul(0.5)).sub(carried).div(260);
        lost.mulAssign(texture3D(noise, vec3(spot.x, positionWorld.y.div(300), spot.y)).level(BASE).r.mul(0.7).add(0.65));
      });
      If(light.groundHaze.greaterThan(0), () => {
        const ground = (p: Vec3) => p.y.sub(campus.map.sample(mapUv(p.xz)).level(BASE).a).max(0).div(-DRIFT_HEIGHT).exp();
        const spot = positionWorld.xz.sub(carried).div(55);
        const gust = texture3D(noise, vec3(spot.x, 0.3, spot.y)).level(BASE).r;
        const amount = ground(positionWorld as unknown as Vec3).add(ground(cameraPosition as unknown as Vec3)).mul(0.5).mul(gust.mul(gust).mul(2));
        lost.addAssign(light.groundHaze.mul(distance.min(140)).mul(amount));
      });
    }
    // Inside a building the air is clear, however it storms outside.
    if (hasRoomLight(builder)) lost.mulAssign(light.indoor.a.lessThan(0).select(1, 0));
    const colour = sky.soft(normalize(vec3(d.x, d.y.max(0).mul(0.5).add(0.05), d.z)), float(0.5));
    return vec4(mix(colour, output.rgb, lost.negate().exp()), output.a);
  })() as unknown as Vec4;
}

/** Sunlight caught by the air itself: beams through trees and between buildings, marched at a quarter of the size. */
export class Beams {
  private readonly made = target("sun beams", 1, 1);
  private readonly pass: Pass;

  constructor(depth: DepthTexture, eye: Eye, clouds: Clouds, shadows: Shadows) {
    const depths = texture(depth);
    this.pass = new Pass(
      "sun beams",
      Fn(() => {
        const place = uv();
        const p = (getViewPosition as unknown as (place: Vec2, depth: Float, back: unknown) => Vec3)(place, depths.sample(place).level(BASE).r as unknown as Float, eye.unproject).toVar();
        const distance = p.length().toVar();
        const d = eye.world.mul(vec4(p.div(distance), 0)).xyz.toVar();
        const far = distance.min(260).toVar();
        const sum = float(0).toVar();
        // A little frost or dust always hangs in the air, most of it while the sun is low and the air near the ground is
        // still. Enough for beams between trees and buildings, not for fog.
        const still = fall(0.12, 0.42, shared.sunDirection.y);
        const thick = light.haze.mul(0.8).min(0.006).add(0.00013).add(still.mul(0.0005)).toVar();
        const noise = interleavedGradientNoise(screenCoordinate.xy.add(light.frame.mul(5.588238))).toVar();
        const steps = 14;
        const before = float(0).toVar();
        Loop(steps, ({ i }) => {
          // Short steps near the camera, long ones far away.
          const to = float(i).add(1).div(steps).pow(1.7).mul(far).toVar();
          const spot = eye.position.add(d.mul(mix(before, to, noise))).toVar();
          const seen = shadows.inAir(spot).mul(clouds.shadowAt(spot.xz));
          sum.addAssign(seen.mul(to.sub(before)).mul(thick.mul(to).negate().exp()));
          before.assign(to);
        });
        const towards = d.dot(shared.sunDirection);
        const g = 0.72;
        const lobe = float((1 - g * g) / (4 * Math.PI)).div(float(1 + g * g).sub(towards.mul(2 * g)).pow(1.5)).add(0.02);
        // Beams look bright only against the shade around them, so high sun shows few.
        const low = fall(0.2, 0.75, shared.sunDirection.y).mul(0.7).add(0.3);
        return vec4(shared.sunColour.mul(sum.mul(thick).mul(lobe).mul(low)), p.z.negate().min(60000));
      })(),
    );
  }

  setSize(width: number, height: number): void {
    this.made.setSize(Math.ceil(width / 4), Math.ceil(height / 4));
  }

  run(renderer: Parameters<Pass["run"]>[0]): void {
    this.pass.run(renderer, this.made);
  }

  at(place: Vec2, distance: Float): Vec3 {
    return enlarge(this.made.texture, place, distance, (texel) => texel.a).rgb as unknown as Vec3;
  }
}
