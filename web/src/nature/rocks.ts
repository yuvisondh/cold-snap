import { IcosahedronGeometry, InstancedMesh, Matrix4, Quaternion, Vector3, type BufferGeometry, type Object3D } from "three/webgpu";
import { abs, float, fract, instanceIndex, mix, mx_noise_float, normalWorldGeometry, positionWorld, select, smoothstep, vec3, vec4 } from "three/tsl";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import type { SurfaceMaterial } from "../materials";
import { seeded } from "../world/random";
import type { World } from "../world/world";
import { patchy } from "./grass";
import type { TreeFile } from "./place";
import { viewer } from "./plants";

const REACH = { laptop: { near: 14, far: 90 }, phone: { near: 5, far: 35 } };

/** A field stone about 1 m across: rounded by ice, with a few broken faces. */
function stone(detail: number): BufferGeometry {
  const ball = new IcosahedronGeometry(0.5, detail);
  ball.deleteAttribute("uv");
  ball.deleteAttribute("normal");
  const geometry = mergeVertices(ball, 1e-4);
  const random = seeded(77);
  const cuts = Array.from({ length: 9 }, () => ({ n: new Vector3(random() - 0.5, (random() - 0.4) * 0.9, random() - 0.5).normalize(), at: 0.33 + random() * 0.13 }));
  const position = geometry.getAttribute("position");
  const p = new Vector3();
  for (let i = 0; i < position.count; i++) {
    p.fromBufferAttribute(position, i);
    for (const { n, at } of cuts) p.addScaledVector(n, -Math.max(0, p.dot(n) - at) * 0.86);
    const bump = patchy(p.x * 3 + p.y * 2 + 9, p.z * 3 - p.y * 1.7 + 9, 1, 11) * 0.09 + patchy(p.x * 9 + p.y * 7 + 9, p.z * 9 - p.y * 8 + 9, 1, 12) * 0.028;
    p.multiplyScalar(0.94 + bump);
    position.setXYZ(i, p.x, p.y, p.z);
  }
  geometry.computeVertexNormals();
  return geometry;
}

/** Boulders between the shrubs and on the lawns, with lichen on their weathered sides. */
export class Rocks {
  readonly objects: Object3D[];
  private readonly near: InstancedMesh;
  private readonly far: InstancedMesh;
  private readonly rocks: { x: number; z: number; matrix: Matrix4 }[];
  private readonly at = new Vector3(Infinity, 0, 0);

  constructor(private readonly world: World, city: TreeFile) {
    const random = seeded(31);
    const kind = city.kinds.indexOf("boulder");
    this.rocks = city.rows.filter((r) => r[2] === kind).map(([x, z, , height, spread]) => {
      const turn = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), random() * 6.283);
      // Half sunk into the soil, as stones left by a glacier are.
      const place = new Vector3(x, world.terrain.heightAt(x, z) + height * 0.12, z);
      return { x, z, matrix: new Matrix4().compose(place, turn, new Vector3(spread * (1.5 + random() * 0.6), height * 1.25, spread * (1.3 + random() * 0.5))) };
    });
    const n = abs(normalWorldGeometry);
    const at = positionWorld;
    const uv = select(n.y.greaterThan(n.x.max(n.z)), at.xz, select(n.x.greaterThan(n.z), at.zy, at.xy));
    const own = fract(float(instanceIndex).mul(0.618));
    const rock = mix(vec3(0.27, 0.255, 0.24), vec3(0.36, 0.31, 0.27), own);
    const spots = mx_noise_float(at.mul(19)).mul(0.5).add(mx_noise_float(at.mul(47)).mul(0.35));
    const where = mx_noise_float(at.mul(2.3).add(own.mul(40))).add(normalWorldGeometry.y.mul(0.35));
    const lichen = smoothstep(0.12, 0.2, spots).mul(smoothstep(0.05, 0.4, where));
    const colour = mix(vec3(0.42, 0.42, 0.33), vec3(0.5, 0.27, 0.07), smoothstep(0.1, 0.3, mx_noise_float(at.mul(3.1).add(17))));
    // The stone family is cut into blocks; stucco is the same grain without joints.
    const material = (world.material("stucco#8d877c") as SurfaceMaterial).with({ uv, tint: mix(rock, colour, lichen.mul(0.8)), wear: vec4(1, 0, 0, own) });
    const make = (detail: number) => {
      const mesh = new InstancedMesh(stone(detail), material, this.rocks.length);
      mesh.count = 0;
      mesh.frustumCulled = false;
      mesh.receiveShadow = true;
      return mesh;
    };
    this.near = make(world.tier === "laptop" ? 9 : 4);
    this.far = make(2);
    this.near.castShadow = true;
    this.objects = [this.near, this.far];
  }

  update(): void {
    if (this.at.distanceTo(viewer.value) < 2) return;
    this.at.copy(viewer.value);
    const { near, far } = REACH[this.world.tier];
    this.near.count = this.far.count = 0;
    for (const { x, z, matrix } of this.rocks) {
      const away = Math.hypot(x - this.at.x, z - this.at.z);
      if (away > far) continue;
      const mesh = away < near ? this.near : this.far;
      mesh.setMatrixAt(mesh.count++, matrix);
    }
    for (const mesh of [this.near, this.far]) {
      mesh.visible = mesh.count > 0;
      mesh.instanceMatrix.needsUpdate = true;
    }
  }
}
