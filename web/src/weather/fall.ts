import type { Mesh } from "three/webgpu";
import { cameraPosition, float, floor, fract, instanceIndex, mix, select, sin, smoothstep, uniform, vec2, vec3 } from "three/tsl";
import { shared } from "../world/shared";
import { ahead, cardMaterial, cards, drawStreak, fade, LAP, type Air, type F, type V2, type V3 } from "./air";

/**
 * Where each falling particle is. Three nested boxes travel with the camera, 12, 36 and 72 m wide:
 * small flakes near, larger soft ones far, so the air looks full to the horizon with few particles.
 * Leaving a box on one side means entering it on the other.
 */
export function fallPlace(air: Air, dropped: F, raining: F) {
  const share = instanceIndex.mod(20).toFloat();
  const width = select(share.lessThan(5), 12, select(share.lessThan(13), 36, 72)).toVar() as unknown as F;
  const box = vec3(width, width.mul(0.5), width).toVar();
  // Sixteenths keep the wrapped distances in step with every box.
  const pace = floor(air.random(3).mul(9)).add(12).div(16);
  const start = vec3(air.random(0), air.random(1), air.random(2)).mul(box)
    .add(vec3(air.travel.x, dropped.mul(pace).negate(), air.travel.y));
  const middle = cameraPosition.add(ahead.mul(width).mul(0.4)).add(vec3(0, box.y.mul(0.3).mul(ahead.y.abs().oneMinus()), 0)).toVar();
  const inBox = fract(start.sub(middle).div(box).add(0.5)).sub(0.5).toVar();
  const base = inBox.mul(box).add(middle).toVar() as unknown as V3;

  // Eddies carry neighbours together; each flake also flutters on its own; walls throw it about.
  const own = air.random(4).mul(6.283);
  const lively = air.calm.oneMinus().mul(raining.mul(-0.8).add(1));
  const sway = (from: V3, turn: F, seconds: F): V3 => {
    const push = air.pushAt(from.xz as V2).toVar();
    const phase = from.x.mul(0.31).add(from.z.mul(0.23)).add(from.y.mul(0.4)).add(turn);
    const eddy = vec3(sin(phase), sin(phase.mul(1.7).add(1)).mul(0.5), sin(phase.add(1.8))).mul(air.speed.mul(0.05).add(0.15));
    const flutter = vec3(sin(seconds.mul(2.1).add(own)), 0, sin(seconds.mul(1.7).add(own.mul(2.3)))).mul(0.07);
    const roll = from.y.mul(0.8).add(from.x.mul(0.6)).add(from.z.mul(0.5)).sub(turn.mul(2.6));
    const reach = push.length().mul(air.speed.mul(0.16).min(1.8));
    const swirl = vec3(push.x, 0, push.y).mul(sin(roll).add(0.7)).add(vec3(push.y.negate(), 0, push.x).mul(sin(roll.mul(0.7).add(2))))
      .add(vec3(0, push.length().mul(sin(roll.add(1.57))).mul(0.8), 0)).mul(reach);
    return eddy.add(flutter).mul(lively).add(swirl.mul(lively)) as unknown as V3;
  };
  const turnRate = air.speed.mul(0.22).add(0.5);
  const at = base.add(sway(base, air.stir as unknown as F, air.clock as unknown as F)).toVar() as unknown as V3;
  const rate = mix(float(1.25), float(7.6), raining).mul(pace);
  const back = base.sub(vec3(air.wind.x, rate.negate(), air.wind.y).mul(air.step)).toVar() as unknown as V3;
  const before = back.add(sway(back, air.stir.sub(turnRate.mul(air.step)) as unknown as F, air.clock.sub(air.step) as unknown as F)) as unknown as V3;

  const clear = at.y.sub(air.topAt(at.xz as V2));
  // Fade at the sides of the box, and keep big far flakes away from the camera.
  const side = inBox.abs().mul(2);
  const inside = fade(0.8, 1, side.x.max(side.y).max(side.z));
  const distance = at.sub(cameraPosition).length();
  const nearest = select(share.lessThan(5), 0, select(share.lessThan(13), 3.5, 11));
  const beyond = select(share.lessThan(5), 1, smoothstep(nearest, nearest.mul(1.6), distance));
  const visible = select(clear.greaterThan(0), 1, 0).mul(inside).mul(beyond) as unknown as F;
  return { at, before, visible, clear, width };
}

/** Snow and rain share one draw. They never fall at the same time, so one switch changes the look. */
export class Fall {
  readonly mesh: Mesh;
  private readonly dropped = uniform(0);
  private readonly raining = uniform(0);
  /** Up to 1: how wet, large and heavy the flakes are. */
  private readonly wet = uniform(0);

  constructor(private readonly air: Air, private readonly most: number) {
    const material = cardMaterial();
    const { raining } = this;
    const { at, before, visible, width } = fallPlace(air, this.dropped as unknown as F, raining as unknown as F);

    const grade = air.random(5);
    // Large joined flakes, as in Calgary's calm heavy snowfalls. Far ones stand for a few together.
    const flake = mix(float(0.008), float(0.026), grade.pow(1.5)).mul(this.wet.mul(0.5).add(0.85)).mul(width.div(12).pow(0.82));
    const drop = mix(float(0.002), float(0.004), grade).mul(width.div(12).pow(0.6));
    const light = air.lightAt(at);
    // Drops bend the light of the whole sky towards the eye, flakes scatter it.
    const colour = mix(light.mul(1.1), light.mul(0.55).add(shared.haze.mul(0.95)), raining) as unknown as V3;
    const { shape, stretch } = drawStreak(material, air, {
      at, before, colour,
      size: mix(flake, drop, raining) as unknown as F,
      alpha: visible.mul(mix(float(0.95), float(0.7), raining)) as unknown as F,
      fade: mix(float(0.7), float(1.25), raining) as unknown as F,
      // Eyes see soft dots in ordinary snow and streaks only in a storm.
      shutter: mix(mix(float(1 / 400), float(1 / 85), smoothstep(4, 9, air.speed)), float(1 / 45), raining) as unknown as F,
    });
    // A round end on each side of the streak; flakes seen close are ragged clumps.
    const beyond = shape.x.abs().sub(stretch).max(0);
    const ragged = air.noise.sample(shape.mul(0.11).add(vec2(stretch, stretch))).r.sub(0.5).mul(raining.oneMinus()).mul(0.7);
    const outline = fade(0.05, 1, vec2(beyond, shape.y).length().add(ragged));
    material.opacityNode = (material.opacityNode as F).mul(outline);
    this.mesh = cards(material, most);
    this.mesh.visible = false;
  }

  update(dt: number, kind: "none" | "rain" | "snow", intensity: number, temperature: number): void {
    const rain = kind === "rain";
    this.raining.value = rain ? 1 : 0;
    this.wet.value = Math.min(Math.max((temperature + 6) / 6, 0), 1);
    this.dropped.value = (this.dropped.value + dt * (rain ? 7.6 : 1.25)) % LAP;
    this.mesh.visible = intensity > 0.004;
    // Few flakes already read as snow, so the number grows quickly at first.
    this.mesh.count = Math.max(1, Math.round(this.most * Math.min(intensity ** 0.55, 1) * (this.air.calm.value ? 0.5 : 1)));
  }
}
