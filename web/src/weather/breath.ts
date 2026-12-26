import { InstancedBufferAttribute, type Mesh, type Node } from "three/webgpu";
import { cameraProjectionMatrix, cameraViewMatrix, instancedBufferAttribute, positionGeometry, select, smoothstep, varying, vec2, vec3, vec4 } from "three/tsl";
import type { World } from "../world/world";
import { cardMaterial, cards, motion, fade, type Air, type F, type V2, type V3 } from "./air";

const PUFFS = 48;
const PER_BREATH = 6;

/** White breath in the cold: a few soft puffs per breath, faster when running. */
export class Breath {
  readonly mesh: Mesh;
  /** Where each puff left the mouth, and when. */
  private readonly born = new InstancedBufferAttribute(new Float32Array(PUFFS * 4).fill(-100), 4);
  /** Its first speed, and how dense it is. */
  private readonly thrown = new InstancedBufferAttribute(new Float32Array(PUFFS * 4), 4);
  private next = 0;
  private phase = 0;
  private left = 0;
  private wait = 0;

  constructor(private readonly air: Air, private readonly world: World) {
    const material = cardMaterial();
    const born = instancedBufferAttribute(this.born, "vec4") as unknown as Node<"vec4">;
    const thrown = instancedBufferAttribute(this.thrown, "vec4") as unknown as Node<"vec4">;
    const LIFE = 1.9;
    const age = air.clock.sub(born.w).toVar();
    const life = age.div(LIFE).clamp(0, 1).toVar();
    // Shot out, stopped by the air within a hand's width or two, then the wind takes over and it rises.
    const place = (t: F) => born.xyz.add(thrown.xyz.mul(t.mul(-3.2).exp().oneMinus().div(3.2)))
      .add(vec3(air.wind.x, 0.22, air.wind.y).mul(t.sub(t.mul(-1.4).exp().oneMinus().div(1.4)))) as unknown as V3;
    const at = place(age as unknown as F).toVar() as unknown as V3;
    const size = life.sqrt().mul(0.42).add(0.05);
    const eye = (cameraViewMatrix as Node<"mat4">).mul(vec4(at, 1)).xyz.toVar();
    const alpha = thrown.w.mul(smoothstep(0, 0.05, life)).mul(life.oneMinus().pow(1.6)).mul(eye.length().smoothstep(0.25, 0.8)).mul(0.34);
    const corner = positionGeometry.xy;
    material.vertexNode = select(alpha.lessThan(0.003).or(eye.z.greaterThan(-0.1)), vec4(2, 2, 2, 1), cameraProjectionMatrix.mul(vec4(eye.add(vec3(corner.mul(size), 0)), 1)));
    material.colorNode = varying(air.lightAt(at));
    material.mrtNode = motion(air, at, place(age.sub(air.step) as unknown as F));
    const uv = varying(corner.mul(2)) as unknown as V2;
    const curl = air.noise.sample(varying(corner.mul(0.28).add(vec2(born.w.mul(0.37), born.w.mul(0.61))).add(vec2(0, life.mul(-0.05)))));
    const edge = uv.length().add(curl.r.sub(0.5).mul(1.1));
    material.opacityNode = varying(alpha).mul(fade(0, 1, edge)).mul(curl.g.mul(1.2).add(0.4)).mul(fade(0.7, 1, uv.length()));
    this.mesh = cards(material, PUFFS);
    this.mesh.visible = false;
  }

  update(dt: number, temperature: number): void {
    const { player } = this.world;
    // Breath shows from about 7 °C down and is thick by -10 °C.
    const thick = player.indoors ? 0 : Math.min(Math.max((7 - temperature) / 17, 0), 1);
    this.mesh.visible = thick > 0.02;
    if (!this.mesh.visible) return;
    const effort = Math.min(player.speed / 5, 1);
    this.phase += dt / (3.6 - 2.3 * effort);
    if (this.phase >= 1) this.phase %= 1, (this.left = PER_BREATH), (this.wait = 0);
    this.wait -= dt;
    if (this.left === 0 || this.wait > 0) return;
    this.left--;
    this.wait = 0.09 - 0.04 * effort;

    const heading = (player.heading * Math.PI) / 180;
    const [x, z] = [Math.sin(heading), -Math.cos(heading)];
    const i = this.next;
    this.next = (this.next + 1) % PUFFS;
    const shake = () => (Math.random() - 0.5) * 0.25;
    const push = 0.9 + 0.8 * effort;
    this.born.setXYZW(i, player.x + x * 0.16, player.y + 1.56, player.z + z * 0.16, this.air.clock.value);
    this.thrown.setXYZW(i, x * (push + player.speed) + shake(), -0.18 + shake(), z * (push + player.speed) + shake(), thick * (0.75 + 0.5 * Math.random()));
    this.born.needsUpdate = this.thrown.needsUpdate = true;
  }
}
