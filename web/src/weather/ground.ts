import { InstancedBufferAttribute, type Mesh, type Node } from "three/webgpu";
import {
  cameraPosition, cameraProjectionMatrix, cameraViewMatrix, float, floor, Fn, fract, instancedBufferAttribute, instanceIndex, Loop, mix, positionGeometry,
  select, sin, smoothstep, uniform, varying, vec2, vec3, vec4,
} from "three/tsl";
import type { World } from "../world/world";
import { ahead, cardMaterial, cards, motion, fade, type Air, type F, type V2, type V3 } from "./air";
import type { Eave } from "./cover";

const view = cameraViewMatrix as Node<"mat4">;

/**
 * Snow blown along the ground: long, low, see-through wisps that gather into snaking bands.
 * Real drifting snow stays below the knee and runs in lines that wander across the wind.
 */
export class Drift {
  readonly mesh: Mesh;
  private readonly strength = uniform(0);

  constructor(air: Air, private readonly most: number) {
    const material = cardMaterial();
    const BOX = 72;
    // Wisps ride at nearly the full wind; sixteenths keep the wrapped distance in step with the box.
    const pace = floor(air.random(3).mul(5)).add(12).div(16);
    const middle = cameraPosition.xz.add(ahead.xz.mul(24));
    const start = vec2(air.random(0), air.random(1)).mul(BOX).add(air.travel.mul(pace));
    const inBox = fract(start.sub(middle).div(BOX).add(0.5)).sub(0.5).toVar();
    const flat = inBox.mul(BOX).add(middle).toVar() as unknown as V2;
    const along = air.wind.div(air.speed.max(0.1)).toVar();
    const across = vec2(along.y.negate(), along.x);

    // Bands: lines along the wind that bend slowly from side to side, broken by passing gusts.
    const down = flat.dot(along);
    const wander = air.noise.sample(vec2(down.div(46).sub(air.clock.mul(0.05)), flat.dot(across).div(60))).level(float(0));
    const line = sin(flat.dot(across).mul(1.15).add(wander.r.mul(16)).add(wander.g.mul(9)));
    const puff = air.noise.sample(flat.sub(air.travel.mul(0.8)).div(38)).level(float(0)).b;
    const band = smoothstep(0.15, 0.95, line).mul(0.85).add(0.15).mul(smoothstep(0.36, 0.62, puff));

    const height = air.random(4).pow(2.2).mul(0.34).add(0.02);
    const ground = air.groundAt(flat);
    const at = vec3(flat.x, ground.add(height), flat.y).toVar() as unknown as V3;
    const speed = vec3(air.wind.x, 0, air.wind.y).mul(pace);
    const open = select(air.roofAt(flat).greaterThan(ground.add(1)), 0, 1);
    const far = cameraPosition.sub(at).length();
    const side = fade(0.75, 1, inBox.abs().mul(2).x.max(inBox.abs().mul(2).y));

    // A card along the wind that leans towards the eye, so it is seen from above and from the side.
    const eye = view.mul(vec4(at, 1)).xyz.toVar();
    const forward = view.mul(vec4(along.x, 0, along.y, 0)).xyz;
    const up = forward.cross(eye).normalize();
    const size = vec2(air.random(5).mul(2.4).add(1.3).mul(air.speed.div(8).clamp(0.6, 1.6)), air.random(6).mul(0.2).add(0.1).add(far.mul(0.006)));
    const corner = positionGeometry.xy;
    const place = eye.add(forward.mul(corner.x.mul(size.x))).add(up.mul(corner.y.mul(size.y)));
    const alpha = band.mul(open).mul(side).mul(this.strength).mul(far.smoothstep(1, 7)).mul(height.mul(-1.8).add(1)).mul(0.5);
    material.vertexNode = select(alpha.lessThan(0.004).or(eye.z.greaterThan(-0.1)), vec4(2, 2, 2, 1), cameraProjectionMatrix.mul(vec4(place, 1)));
    material.colorNode = varying(air.lightAt(at).mul(0.95));
    material.mrtNode = motion(air, at, at.sub(speed.mul(air.step)) as unknown as V3);
    const shape = varying(corner.mul(2)) as unknown as V2;
    const streaks = air.noise.sample(varying(vec2(corner.x.mul(0.3).add(air.random(7)), corner.y.mul(0.16).add(air.random(8))))).g;
    material.opacityNode = varying(alpha).mul(fade(0.1, 1, shape.x.abs())).mul(fade(0, 1, shape.y.abs())).mul(smoothstep(0.28, 0.6, streaks));
    this.mesh = cards(material, most);
    this.mesh.visible = false;
  }

  /** Loose snow lifts at about 6 m/s and streams above 12. Wet or crusted snow stays down. */
  update(cover: number, temperature: number, windSpeed: number, falling: number): void {
    const cold = Math.min(Math.max(-temperature / 2, 0), 1);
    const lift = Math.min(Math.max((windSpeed - 5.5) / 7, 0), 1);
    this.strength.value = lift * cold * cover * (0.75 + 0.25 * falling);
    this.mesh.visible = this.strength.value > 0.02;
    this.mesh.count = Math.round(this.most * (0.35 + 0.65 * lift));
  }
}

/** Drops hitting the ground, and drips from roof edges in rain or thaw. */
export class Splashes {
  readonly mesh: Mesh;
  private readonly amount = uniform(0);
  private readonly dripping = uniform(0);
  private readonly starts: InstancedBufferAttribute;
  private readonly drips: number;
  private near = { x: 1e9, z: 1e9 };

  constructor(air: Air, private readonly world: World, private readonly edges: Eave[], most: number) {
    const material = cardMaterial();
    this.drips = Math.round(most * 0.3);
    this.starts = new InstancedBufferAttribute(new Float32Array(most * 4), 4);
    const from = instancedBufferAttribute(this.starts, "vec4") as unknown as Node<"vec4">;
    const isDrip = instanceIndex.lessThan(this.drips);

    // Each instance repeats: a splash lives 0.16 s, a drip falls and then splashes.
    const fallTime = from.y.sub(from.w).max(0).div(4.9).sqrt();
    const LIFE = 0.17;
    const period = select(isDrip, fallTime.add(LIFE).add(air.random(1).mul(2.6).add(0.25).div(this.dripping.max(0.2))), float(LIFE + 0.05).add(air.random(1).mul(0.12)));
    const beat = air.clock.div(period).add(air.random(2)).toVar();
    const turn = floor(beat).toVar();
    const seconds = fract(beat).mul(period).toVar();
    const again = (salt: number) => fract(sin(turn.mul(12.9898).add(instanceIndex.toFloat().mul(0.7548).add(salt * 7.13))).mul(43758.5453));

    // Splashes land anew each time, denser near the eye.
    const angle = again(1).mul(6.283);
    const reach = again(2).pow(0.75).mul(15).add(0.5);
    const spread = cameraPosition.xz.add(ahead.xz.mul(5)).add(vec2(sin(angle), sin(angle.add(1.571))).mul(reach));
    const flat = select(isDrip, from.xz, spread).toVar() as unknown as V2;
    const falling = isDrip.and(seconds.lessThan(fallTime));
    const ground = select(isDrip, from.w, air.groundAt(flat)).toVar();
    const dropped = seconds.mul(seconds).mul(4.9);
    const at = vec3(flat.x, select(falling, from.y.sub(dropped), ground.add(0.004)), flat.y).toVar() as unknown as V3;
    const life = select(isDrip, seconds.sub(fallTime), seconds).div(LIFE).clamp(0, 1).toVar();
    const open = select(isDrip, 1, select(air.roofAt(flat).greaterThan(ground.add(1)), 0, 1));
    const present = select(isDrip, select(from.w.lessThan(from.y), this.dripping.min(1), 0), this.amount);

    const eye = view.mul(vec4(at, 1)).xyz.toVar();
    const up = view.mul(vec4(0, 1, 0, 0)).xyz;
    const pixel = air.pixel.mul(eye.z.negate());
    const wide = air.random(4).mul(0.05).add(0.035).max(pixel.mul(3));
    const speed = seconds.mul(9.8);
    const long = speed.div(40).add(0.008);
    const drop = float(0.006).max(pixel.mul(1.3));
    const corner = positionGeometry.xy;
    const offset = select(falling, vec3(corner.x.mul(drop), 0, 0).add(up.mul(corner.y.mul(long))), vec3(corner.x.mul(wide), 0, 0).add(up.mul(corner.y.add(0.5).mul(wide).mul(0.8))));
    const alpha = present.mul(open).mul(select(falling, float(0.9).mul(float(0.006).div(drop).pow(0.5)), life.oneMinus().mul(0.62)))
      .mul(select(life.greaterThanEqual(1), 0, 1)).mul(eye.length().smoothstep(0.4, 1));
    const seen = alpha.greaterThan(0.004).and(eye.z.lessThan(-0.1));
    material.vertexNode = select(seen, cameraProjectionMatrix.mul(vec4(eye.add(offset), 1)), vec4(2, 2, 2, 1));
    material.colorNode = varying(air.lightAt(at).mul(1.05));
    material.mrtNode = motion(air, at, at);

    const [age, isDrop, faint, spin] = [varying(life), varying(select(falling, 1, 0)), varying(alpha), varying(again(3))] as unknown as [F, F, F, F];
    const uv = varying(vec2(corner.x.mul(2), corner.y.add(0.5))) as unknown as V2;
    // A few beads thrown up and out on little arcs, over a short-lived sheet where the drop went in.
    const crown = Fn(() => {
      const sum = fade(0.1, 0.4, vec2(uv.x.div(age.mul(1.6).add(0.4)), uv.y.mul(2.4)).length()).mul(fade(0.1, 0.55, age)).mul(0.8).toVar();
      Loop(6, ({ i }) => {
        const pick = (salt: number) => fract(sin(i.toFloat().mul(17.3).add(spin.mul(91.7)).add(salt)).mul(4375.85));
        const throwOut = pick(1).mul(2).sub(1).mul(age.mul(0.9).add(0.06));
        const bead = vec2(throwOut, pick(2).mul(0.75).add(0.25).mul(age).mul(age.oneMinus()).mul(3.6));
        sum.addAssign(fade(0.3, 1, uv.sub(bead).length().div(pick(3).mul(0.07).add(0.035))).mul(0.9));
      });
      return sum.min(1);
    })();
    material.opacityNode = faint.mul(mix(crown, fade(0.2, 1, uv.x.abs()), isDrop));
    this.mesh = cards(material, most);
    this.mesh.visible = false;
  }

  update(rain: number, thaw: number, wetness: number): void {
    // Roofs keep dripping for a while after the rain stops.
    this.dripping.value = Math.max(rain * 1.2, thaw, wetness > 0.85 ? 0.25 : 0);
    this.amount.value = Math.min(rain * 2.5, 1);
    this.mesh.visible = this.amount.value > 0.02 || this.dripping.value > 0.05;
    if (!this.mesh.visible) return;
    const total = this.starts.count;
    this.mesh.count = this.amount.value > 0.02 ? Math.round(this.drips + (total - this.drips) * Math.min(rain ** 0.7, 1)) : this.drips;
    const { x, z } = this.world.camera.position;
    if (Math.hypot(x - this.near.x, z - this.near.z) > 6) this.placeDrips(x, z);
  }

  /** Spreads the drips over the roof edges around the camera, by length. */
  private placeDrips(x: number, z: number): void {
    this.near = { x, z };
    const reach = 38;
    const close = this.edges.filter((e) => Math.hypot((e.ax + e.bx) / 2 - x, (e.az + e.bz) / 2 - z) < reach + Math.hypot(e.ax - e.bx, e.az - e.bz) / 2);
    const lengths = close.map((e) => Math.hypot(e.ax - e.bx, e.az - e.bz));
    const total = lengths.reduce((a, b) => a + b, 0);
    const array = this.starts.array as Float32Array;
    array.fill(0);
    let edge = 0;
    let passed = 0;
    // About three drip points a metre, fewer when there is a lot of edge.
    const points = Math.min(this.drips, Math.round(total * 3));
    for (let i = 0; i < points; i++) {
      // Even steps along all edges, nudged so drips do not line up.
      const wanted = ((i + 0.5 + 0.4 * Math.sin(i * 12.99)) / points) * total;
      while (edge < close.length - 1 && passed + lengths[edge]! < wanted) passed += lengths[edge++]!;
      const e = close[edge]!;
      const t = Math.min(Math.max((wanted - passed) / lengths[edge]!, 0), 1);
      const [px, pz] = [e.ax + (e.bx - e.ax) * t, e.az + (e.bz - e.az) * t];
      if (Math.hypot(px - x, pz - z) > reach) continue;
      array.set([px, e.y, pz, e.bottom], i * 4);
    }
    this.starts.needsUpdate = true;
  }
}
