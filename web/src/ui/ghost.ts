import { BufferGeometry, CapsuleGeometry, Color, Float32BufferAttribute, Mesh, MeshBasicNodeMaterial, Vector3 } from "three/webgpu";
import { attribute, cameraPosition, cos, dot, float, luminance, normalWorld, positionGeometry, positionWorld, sin, smoothstep, uniform, vec3 } from "three/tsl";
import { shared } from "../world/shared";

/** Even light for things drawn over the world: from the sky and sun, with a little of their own at night. */
export const overlayLight = luminance(shared.skyLight.rgb).add(luminance(shared.sunColour.rgb).mul(0.45)).div(Math.PI).add(0.075);

/** One limb: a capsule from a to b that swings around a pivot height. `swing` is the reach in radians, its sign the side. */
type Limb = { from: [number, number, number]; to: [number, number, number]; radius: number; pivot: number; swing: number };
const LIMBS: Limb[] = [
  { from: [0, 0.98, 0], to: [0, 1.4, -0.05], radius: 0.17, pivot: 0, swing: 0 },
  { from: [0, 1.66, -0.08], to: [0, 1.7, -0.08], radius: 0.11, pivot: 0, swing: 0 },
  ...[-1, 1].flatMap((side): Limb[] => [
    { from: [side * 0.1, 0.9, 0], to: [side * 0.1, 0.08, 0], radius: 0.085, pivot: 0.92, swing: side * 0.75 },
    { from: [side * 0.24, 1.4, -0.03], to: [side * 0.27, 1.08, 0.02], radius: 0.06, pivot: 1.42, swing: -side * 0.8 },
    { from: [side * 0.27, 1.08, 0.02], to: [side * 0.2, 1.1, -0.26], radius: 0.05, pivot: 1.42, swing: -side * 0.8 },
  ]),
];

/** A simple runner facing north (-z), feet at 0. Used until the crowd module offers its own figure. */
function runner(): BufferGeometry {
  const position: number[] = [], normal: number[] = [], limb: number[] = [];
  for (const { from, to, radius, pivot, swing } of LIMBS) {
    const [dx, dy, dz] = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
    const length = Math.hypot(dx, dy, dz);
    const piece = new CapsuleGeometry(radius, length, 4, 10).toNonIndexed();
    piece.rotateX(Math.PI / 2);
    piece.lookAt(new Vector3(dx, dy, dz));
    piece.translate((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, (from[2] + to[2]) / 2);
    position.push(...piece.getAttribute("position").array);
    normal.push(...piece.getAttribute("normal").array);
    for (let i = 0; i < piece.getAttribute("position").count; i++) limb.push(pivot, swing);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(position, 3));
  geometry.setAttribute("normal", new Float32BufferAttribute(normal, 3));
  geometry.setAttribute("limb", new Float32BufferAttribute(limb, 2));
  return geometry;
}

/** A see-through runner that glows at its edges, like breath in cold air. */
export class GhostRunner {
  readonly mesh: Mesh;
  private readonly phase = uniform(0);
  private readonly reach = uniform(0);
  private distance = 0;
  private at = { x: 0, z: 0 };

  constructor(colour: string) {
    const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
    const limb = attribute<"vec2">("limb", "vec2");
    const angle = sin(this.phase.mul(Math.PI * 2)).mul(limb.y).mul(this.reach);
    const p = positionGeometry.sub(vec3(0, limb.x, 0));
    material.positionNode = vec3(p.x, p.y.mul(cos(angle)).sub(p.z.mul(sin(angle))).add(limb.x), p.y.mul(sin(angle)).add(p.z.mul(cos(angle))));
    const away = cameraPosition.sub(positionWorld);
    const edge = float(1).sub(dot(normalWorld, away.normalize()).abs());
    material.colorNode = uniform(new Color(colour)).mul(overlayLight).mul(edge.mul(0.9).add(0.55));
    // Thin when it runs right in front of the camera, so it never blocks the way.
    material.opacityNode = edge.pow(1.6).mul(0.75).add(0.16).mul(smoothstep(0.8, 4, away.length()));
    this.mesh = new Mesh(runner(), material);
    this.mesh.visible = false;
    this.mesh.renderOrder = 3;
  }

  place(x: number, y: number, z: number, heading: number, seconds: number): void {
    const moved = Math.hypot(x - this.at.x, z - this.at.z);
    this.at = { x, z };
    const speed = moved > 3 || seconds <= 0 ? 0 : moved / seconds;
    this.distance += moved > 3 ? 0 : moved;
    // Two steps, longer when faster.
    const stride = 1.3 + speed * 0.42;
    this.phase.value = (this.distance / stride) % 1;
    this.reach.value += (Math.min(1, speed / 4) - this.reach.value) * Math.min(1, seconds * 8);
    this.mesh.position.set(x, y + Math.abs(Math.sin(this.phase.value * Math.PI * 2)) * 0.06 * this.reach.value, z);
    this.mesh.rotation.y = (-heading * Math.PI) / 180;
    this.mesh.visible = true;
  }
}
