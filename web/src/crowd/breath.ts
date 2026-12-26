import { DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, NodeMaterial, PlaneGeometry, type Node } from "three/webgpu";
import { cameraProjectionMatrix, cameraViewMatrix, instancedBufferAttribute, luminance, smoothstep, uv, vec3, vec4 } from "three/tsl";
import { shared } from "../world/shared";
import type { World } from "../world/world";
import { keepBelow } from "./marks";
import type { Actor } from "./renderer";

const MOST = 14;
const NEAR = 15;
/** Seconds between breaths, and how long a cloud hangs. */
const [CYCLE, HANGS] = [3.4, 1.5];

/** Small clouds in front of the faces of people nearby when it is cold. One draw. */
export class Breath {
  readonly mesh: Mesh;
  private readonly at: InstancedBufferAttribute;
  /** Where each person last breathed out, and when. */
  private readonly puffs = new Map<number, { x: number; y: number; z: number; start: number }>();
  private clock = 0;

  constructor(private readonly world: World) {
    const geometry = new InstancedBufferGeometry();
    const flat = new PlaneGeometry(1, 1);
    geometry.setIndex(flat.index);
    geometry.setAttribute("position", flat.getAttribute("position"));
    geometry.setAttribute("uv", flat.getAttribute("uv"));
    geometry.instanceCount = 0;
    this.at = new InstancedBufferAttribute(new Float32Array(MOST * 4), 4).setUsage(DynamicDrawUsage) as InstancedBufferAttribute;
    const puff = instancedBufferAttribute(this.at, "vec4") as unknown as Node<"vec4">;
    const age = puff.w;
    const material = new NodeMaterial();
    Object.assign(material, { transparent: true, depthWrite: false, lights: false });
    const spread = uv().sub(0.5).mul(age.mul(0.34).add(0.09));
    material.vertexNode = cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(puff.xyz, 1)).add(vec4(spread, 0, 0)));
    material.colorNode = vec3(luminance(shared.skyLight).add(luminance(shared.sunColour).mul(0.35)).div(Math.PI).add(0.03));
    const soft = uv().sub(0.5).length().mul(2).oneMinus().clamp(0, 1).pow(1.6);
    material.opacityNode = soft.mul(smoothstep(0, 0.12, age)).mul(age.oneMinus().pow(1.3)).mul(0.34);
    material.mrtNode = keepBelow();
    this.mesh = new Mesh(geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
    this.mesh.visible = false;
  }

  update(dt: number, people: readonly Actor[]): void {
    this.clock += dt;
    const { camera, weather } = this.world;
    let count = 0;
    if (weather.temperature < 3) {
      for (const { pose, row, seed, shown } of people) {
        if (count >= MOST) break;
        if (!shown || (pose.x - camera.position.x) ** 2 + (pose.z - camera.position.z) ** 2 > NEAR ** 2) continue;
        const round = Math.floor(this.clock / CYCLE + seed);
        const start = (round - seed) * CYCLE;
        let puff = this.puffs.get(row);
        if (!puff || puff.start !== start) {
          const a = (pose.heading * Math.PI) / 180 - pose.look;
          const reach = 0.14 + pose.leanForward * 1.5;
          puff = { x: pose.x + Math.sin(a) * reach, y: pose.y + pose.height * (pose.sex === "f" ? 1.53 : 1.62), z: pose.z - Math.cos(a) * reach, start };
          this.puffs.set(row, puff);
        }
        const age = (this.clock - start) / HANGS;
        if (age >= 1) continue;
        // It drifts with the wind and rises a little.
        const drift = age * HANGS * 0.25;
        this.at.setXYZW(count++, puff.x + shared.wind.value.x * drift * 0.4, puff.y + age * 0.08, puff.z + shared.wind.value.y * drift * 0.4, age);
      }
    } else if (this.puffs.size) this.puffs.clear();
    (this.mesh.geometry as InstancedBufferGeometry).instanceCount = count;
    this.mesh.visible = count > 0;
    this.at.needsUpdate = true;
  }
}
