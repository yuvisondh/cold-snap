import { AdditiveBlending, DynamicDrawUsage, InstancedInterleavedBuffer, InterleavedBufferAttribute, InstancedMesh, Matrix4, MeshBasicNodeMaterial, PlaneGeometry, type Node } from "three/webgpu";
import { attribute, cameraPosition, exp, float, mix, normalize, positionGeometry, smoothstep, uv, vec2, vec3, cross } from "three/tsl";
import { shared } from "../world/shared";
import type { Pose } from "./line";

/**
 * Light from headlights on the road: one soft patch in front of every near vehicle, added on top of the ground.
 * It is a flat shape a few centimetres up, so it does not light walls or people.
 */
export class Beams {
  readonly mesh: InstancedMesh;
  private readonly matrix = new Matrix4();

  constructor(private readonly capacity: number) {
    // Starts at the bumper, 20 m long and 9 m wide.
    const plane = new PlaneGeometry(9, 20).rotateX(-Math.PI / 2).rotateY(Math.PI).translate(0, 0, 10);
    const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8 });
    const p = positionGeometry;
    const away = p.z.max(0.3);
    // Two cones, a bright near field and a longer, weaker reach.
    const spread = away.mul(0.2).add(0.55);
    const cone = exp(p.x.abs().sub(0.62).div(spread).pow(2).negate());
    const reach = smoothstep(0, 2.5, away).mul(exp(away.mul(-0.16))).mul(smoothstep(20, 13, away));
    // Snow throws back far more light than asphalt.
    const ground = mix(vec3(0.07, 0.068, 0.064), vec3(0.6, 0.6, 0.62), shared.snowCover.mul(0.6));
    material.colorNode = ground.mul(vec3(1, 0.9, 0.74)).mul(cone.mul(reach)).mul(shared.night.mul(5));
    this.mesh = new InstancedMesh(plane, material, capacity);
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
  }

  begin(): void {
    this.mesh.count = 0;
  }

  /** `front` is the vehicle's front end on the road and `rise` its slope. */
  add(front: Pose, rise: number): void {
    if (this.mesh.count >= this.capacity) return;
    const { x, y, z, dx, dz } = front;
    this.matrix.set(dz, 0, dx, x, 0, 1, rise, y + 0.05, -dx, 0, dz, z, 0, 0, 0, 1);
    this.mesh.setMatrixAt(this.mesh.count++, this.matrix);
  }

  end(): void {
    this.mesh.visible = this.mesh.count > 0;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

/** Soft puffs that always face the camera: exhaust in the cold, spray from wet roads and snow dust. */
export class Puffs {
  readonly mesh: InstancedMesh;
  private readonly data: InstancedInterleavedBuffer;
  private readonly life: Float32Array;
  private readonly state: { x: number; y: number; z: number; vx: number; vy: number; vz: number; size: number; grow: number; alpha: number; ttl: number }[] = [];
  private next = 0;

  constructor(private readonly capacity: number, private readonly random: () => number) {
    const plane = new PlaneGeometry(2, 2);
    // Centre and size; then strength and turn.
    this.data = new InstancedInterleavedBuffer(new Float32Array(capacity * 8), 8, 1);
    this.data.setUsage(DynamicDrawUsage);
    plane.setAttribute("spot", new InterleavedBufferAttribute(this.data, 4, 0));
    plane.setAttribute("puff", new InterleavedBufferAttribute(this.data, 4, 4));
    this.life = new Float32Array(capacity);
    const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
    const spot = attribute<"vec4">("spot", "vec4");
    const puff = attribute<"vec4">("puff", "vec4");
    const view = normalize(cameraPosition.sub(spot.xyz));
    const right = normalize(cross(vec3(0, 1, 0), view));
    const up = cross(view, right);
    const corner = positionGeometry.xy;
    material.positionNode = spot.xyz.add(right.mul(corner.x.mul(spot.w))).add(up.mul(corner.y.mul(spot.w))) as Node<"vec3">;
    const p = uv().sub(0.5).mul(2);
    // A lumpy disc: three overlapping soft blobs, turned differently for every puff.
    const blob = (x: number, y: number, size: number) => {
      const c = vec2(puff.y.cos().mul(x).sub(puff.y.sin().mul(y)), puff.y.sin().mul(x).add(puff.y.cos().mul(y)));
      return exp(p.sub(c).length().div(size).pow(2).negate());
    };
    const shape = blob(0.25, 0.1, 0.42).add(blob(-0.3, 0.15, 0.36)).add(blob(0, -0.3, 0.34)).mul(0.62).mul(smoothstep(1, 0.55, p.length()));
    const [sky, sun] = [shared.skyLight, shared.sunColour] as unknown as [Node<"vec3">, Node<"vec3">];
    material.colorNode = sky.add(sun.mul(0.22)).mul(0.3).add(vec3(0.05, 0.043, 0.034).mul(shared.night));
    material.opacityNode = shape.mul(puff.x).min(float(0.7));
    this.mesh = new InstancedMesh(plane, material, capacity);
    for (let i = 0; i < capacity; i++) {
      this.mesh.setMatrixAt(i, new Matrix4());
      this.state.push({ x: 0, y: -100, z: 0, vx: 0, vy: 0, vz: 0, size: 0, grow: 0, alpha: 0, ttl: 1 });
    }
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
  }

  /** Lets go of one puff; the oldest one makes room. */
  add(x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, grow: number, alpha: number, ttl: number): void {
    const i = this.next;
    this.next = (i + 1) % this.capacity;
    this.state[i] = { x, y, z, vx, vy, vz, size, grow, alpha, ttl };
    this.life[i] = ttl;
    (this.data.array as Float32Array)[i * 8 + 5] = this.random() * 6.28;
  }

  update(dt: number, windX: number, windZ: number): void {
    const to = this.data.array as Float32Array;
    let alive = false;
    for (let i = 0; i < this.capacity; i++) {
      const p = this.state[i]!;
      const life = (this.life[i] = Math.max(0, this.life[i]! - dt));
      if (life > 0) {
        alive = true;
        // Puffs are soon carried by the wind instead of their own speed.
        const calm = Math.exp(-dt * 2.2);
        p.vx = windX * 0.6 + (p.vx - windX * 0.6) * calm;
        p.vz = windZ * 0.6 + (p.vz - windZ * 0.6) * calm;
        p.vy *= Math.exp(-dt * 1.2);
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
        p.size += p.grow * dt;
      }
      const age = 1 - life / p.ttl;
      to[i * 8] = p.x;
      to[i * 8 + 1] = p.y;
      to[i * 8 + 2] = p.z;
      to[i * 8 + 3] = life > 0 ? p.size : 0;
      to[i * 8 + 4] = p.alpha * Math.min(age * 8, 1) * (1 - age) ** 1.4;
    }
    this.mesh.visible = alive;
    this.data.needsUpdate = true;
  }
}

