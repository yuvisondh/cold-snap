import { DoubleSide, Vector2, type Mesh, type Node } from "three/webgpu";
import {
  cameraPosition, cameraProjectionMatrix, cameraViewMatrix, cos, floor, fract, instanceIndex, mix, positionGeometry, select, sin, smoothstep, uniform,
  varying, vec3, vec4,
} from "three/tsl";
import { shared } from "../world/shared";
import { ahead, cardMaterial, cards, LAP, fade, motion, type Air, type V2, type V3 } from "./air";

/** Autumn leaves: some tumble down from the trees, most lie on the ground and scuttle along in the gusts. */
export class Leaves {
  readonly mesh: Mesh;
  private readonly strength = uniform(0);
  private readonly dropped = uniform(0);
  /** Distance the gusts have pushed leaves along the ground. It stands still between gusts. */
  private readonly scuttled = uniform(new Vector2());
  private readonly rolled = uniform(0);
  private readonly rush = uniform(0);
  /** Share of the sun that broken cloud lets through on average. Where each cloud's shadow lies, only lighting knows. */
  private readonly open = uniform(1);

  constructor(private readonly air: Air, private readonly most: number) {
    const material = cardMaterial();
    material.side = DoubleSide;
    const flying = instanceIndex.mod(4).lessThan(1);
    const box = select(flying, vec3(36, 12, 36), vec3(36, 1, 36)).toVar();
    const pace = floor(air.random(3).mul(9)).add(6).div(16);
    const slide = select(flying, air.travel, this.scuttled);
    const start = vec3(air.random(0), air.random(1), air.random(2)).mul(box).add(vec3(slide.x.mul(pace), this.dropped.mul(pace).negate(), slide.y.mul(pace)));
    const middle = cameraPosition.add(vec3(ahead.x.mul(12), 3.5, ahead.z.mul(12)));
    const inBox = fract(start.sub(middle).div(box).add(0.5)).sub(0.5).toVar();
    const base = inBox.mul(box).add(middle).toVar();
    const own = air.random(4).mul(6.283);
    const turn = select(flying, air.clock.mul(air.random(5).mul(3).add(2.5)), this.rolled.mul(pace).mul(2.4)).add(own).toVar();
    const ground = air.groundAt(base.xz as V2).toVar();
    const hop = sin(turn).abs().mul(this.rush).mul(air.random(6).pow(3)).mul(0.45);
    // Falling leaves swing from side to side.
    const swing = vec3(sin(turn.mul(0.6)), 0, cos(turn.mul(0.47))).mul(select(flying, 0.35, 0));
    const at = vec3(base.x, select(flying, base.y, ground.add(0.012).add(hop)), base.z).add(swing).toVar() as unknown as V3;
    const covered = air.roofAt(at.xz as V2).greaterThan(select(flying, at.y, ground.add(1)));
    const side = fade(0.8, 1, inBox.abs().mul(2).x.max(inBox.abs().mul(2).z));

    // Lying leaves are nearly flat with curled edges; moving ones turn over and over.
    const tumble = select(flying, turn, sin(turn).mul(this.rush.mul(1.4)).add(air.random(7).sub(0.5).mul(0.7)));
    const spin = own.add(turn.mul(select(flying, 0.7, 0.3)));
    const right = vec3(cos(spin), sin(tumble).mul(0.4), sin(spin)).normalize();
    const front = vec3(sin(spin).negate().mul(cos(tumble)), sin(tumble), cos(spin).mul(cos(tumble))).normalize();
    const size = air.random(8).mul(0.035).add(0.045);
    const corner = positionGeometry.xy;
    const place = at.add(right.mul(corner.x.mul(size).mul(0.8))).add(front.mul(corner.y.mul(size)));
    const alpha = this.strength.mul(side).mul(select(covered, 0, 1)).mul(at.sub(cameraPosition).length().smoothstep(air.near, air.near.mul(2)));
    const shown = air.random(9).lessThan(alpha);
    material.vertexNode = select(shown, cameraProjectionMatrix.mul(cameraViewMatrix as Node<"mat4">).mul(vec4(place, 1)), vec4(2, 2, 2, 1));

    // Poplar and elm gold, some still green, some already brown.
    const tone = air.random(10);
    const gold = mix(vec3(0.62, 0.36, 0.05), vec3(0.7, 0.5, 0.09), air.random(11));
    const albedo = select(tone.lessThan(0.62), gold, select(tone.lessThan(0.88), vec3(0.27, 0.14, 0.055), vec3(0.3, 0.33, 0.07)));
    // A flying leaf is thin enough to shine from both sides. A lying one is lit from above like the lawn, and between the
    // blades it gets less of the sky and hardly any of a very low sun.
    const normal = front.cross(right).normalize().toVar();
    const slant = normal.dot(shared.sunDirection).toVar();
    const above = slant.mul(select(normal.y.lessThan(0), -1, 1)).max(0).mul(shared.sunDirection.y.mul(4).clamp(0, 1));
    const sky = select(flying, mix(shared.groundLight, shared.skyLight, 0.7), shared.skyLight.mul(0.7));
    const sun = shared.sunColour.mul(select(flying, slant.abs(), above)).mul(air.sunAt(at)).mul(this.open);
    // Leaves on the ground are duller than those that have just let go.
    material.colorNode = varying(sky.add(sun).add(air.lampsAt(at)).div(Math.PI).mul(albedo).mul(select(flying, 1, 0.7)));
    const speed = select(flying, vec3(air.wind.x.mul(pace), pace.mul(-1.1), air.wind.y.mul(pace)), vec3(0, 0, 0));
    material.mrtNode = motion(air, at, at.sub(speed.mul(air.step)) as unknown as V3);
    // A pointed oval with a stem line.
    const uv = varying(corner.mul(2)) as unknown as V2;
    const wide = fade(-0.35, 1, uv.y).mul(smoothstep(-1, -0.45, uv.y)).mul(0.95);
    const rib = smoothstep(0.03, 0.09, uv.x.abs()).mul(0.25).add(0.75);
    material.colorNode = (material.colorNode as unknown as V3).mul(rib);
    material.opacityNode = smoothstep(0, 0.12, wide.sub(uv.x.abs()));
    material.alphaTest = 0.4;
    material.transparent = false;
    material.depthWrite = true;
    this.mesh = cards(material, most);
    this.mesh.visible = false;
  }

  update(dt: number, leaves: number, autumn: number, snowCover: number, wetness: number, cloudCover: number): void {
    // Most fall while the trees thin out; those on the ground stay until snow covers them.
    this.strength.value = autumn * Math.min(1.25 - leaves * 0.75, 1) * (1 - Math.min(snowCover * 1.6, 1));
    this.mesh.visible = this.strength.value > 0.02;
    if (!this.mesh.visible) return;
    this.open.value = 1 - 0.7 * cloudCover;
    const { wind, speed } = this.air;
    this.mesh.count = Math.round(this.most * (this.air.calm.value ? 0.6 : 1));
    this.dropped.value = (this.dropped.value + dt * 1.1) % LAP;
    // Wet leaves stick.
    const rush = Math.min(Math.max((speed.value - 2.6 - wetness * 3) / 3, 0), 1);
    this.rush.value += (rush - this.rush.value) * Math.min(dt * 3, 1);
    const run = this.rush.value * 0.7 * dt;
    this.scuttled.value.set((this.scuttled.value.x + wind.value.x * run) % LAP, (this.scuttled.value.y + wind.value.y * run) % LAP);
    this.rolled.value = (this.rolled.value + speed.value * run) % 10_000;
  }
}
