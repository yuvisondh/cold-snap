import { BufferAttribute, BufferGeometry, InstancedMesh, Matrix4, Quaternion, Vector3, type Object3D } from "three/webgpu";
import { abs, attribute, float, fract, instanceIndex, mix, mx_noise_float, normalWorldGeometry, positionWorld, select, smoothstep, vec3, vec4 } from "three/tsl";
import type { SurfaceMaterial } from "../materials";
import { seeded } from "../world/random";
import type { World } from "../world/world";
import { patchy, type Standing } from "./grass";
import type { TreeFile } from "./place";
import { viewer } from "./plants";
import { carve, melt, surface } from "./sdf";

/** Metres to which the fine and the coarse mesh are drawn, and how fine they are. */
const REACH = { laptop: { near: 14, far: 90, fine: 0.055, coarse: 0.13 }, phone: { near: 5, far: 35, fine: 0.09, coarse: 0.13 } };
/** Height of the soil in the stone's own measure, where the stone is about 1 across: half sunk, as stones left by a glacier are. */
const SOIL = -0.1;

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};

const random = seeded(77);
const CUTS = Array.from({ length: 9 }, () => ({ n: new Vector3(random() - 0.5, (random() - 0.4) * 0.9, random() - 0.5).normalize(), at: 0.27 + random() * 0.15 }));

/** A field stone rounded by ice with a few broken faces, and the soil that has settled round its foot. */
function stone(x: number, y: number, z: number): [distance: number, soil: number] {
  // Far from both surfaces a rough distance will do, and the noise costs most of the time.
  const rough = Math.min(Math.hypot(x, y, z) - 0.47, y - SOIL);
  if (Math.abs(rough) > 0.26) return [rough, 0];
  const bump = patchy(x * 3 + y * 2 + 9, z * 3 - y * 1.7 + 9, 1, 11) * 0.06 + patchy(x * 9 + y * 7 + 9, z * 9 - y * 8 + 9, 1, 12) * 0.022;
  let rock = Math.hypot(x, y, z) - 0.47 - bump;
  for (const { n, at } of CUTS) rock = carve(rock, x * n.x + y * n.y + z * n.z - at - bump * 0.6, 0.032);
  // A low, uneven bank against the stone that dips under the lawn further out.
  const out = Math.hypot(x, z) + (patchy(x * 2 + 5, z * 2 + 5, 1, 13) - 0.5) * 0.25;
  const bank = SOIL + 0.035 * patchy(x * 4 + 3, z * 4 + 3, 1, 14) - smooth(0.52, 0.95, out) * 0.11;
  return melt(rock, y - bank, 0.13);
}

function build(step: number): BufferGeometry {
  const geometry = surface((x, y, z) => stone(x, y, z)[0], [-1.05, -0.3, -1.05], [1.05, 0.62, 1.05], step);
  const position = geometry.getAttribute("position");
  // Triangles that lie below the lawn are never seen.
  const all = geometry.getIndex()!.array;
  const index: number[] = [];
  for (let i = 0; i < all.length; i += 3) {
    const corners = [all[i]!, all[i + 1]!, all[i + 2]!];
    if (corners.some((c) => position.getY(c) > SOIL - 0.06)) index.push(...corners);
  }
  geometry.setIndex(index);
  // How much each point is soil, how near the damp foot of the stone it lies, and how far out the bank thins into the lawn.
  const soil = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i++) {
    const [x, y, z] = [position.getX(i), position.getY(i), position.getZ(i)];
    soil.set([stone(x, y, z)[1], 1 - smooth(0, 0.26, y - SOIL), smooth(0.5, 0.74, Math.hypot(x, z))], i * 3);
  }
  geometry.setAttribute("soil", new BufferAttribute(soil, 3));
  return geometry;
}

/** Boulders between the shrubs and on the lawns: lichen on their weathered sides, moss and gravel where they meet the soil. */
export class Rocks {
  readonly objects: Object3D[];
  /** Where they lie, for the grass that grows round them. */
  readonly stones: Standing[] = [];
  private readonly near: InstancedMesh;
  private readonly far: InstancedMesh;
  private readonly matrices: Matrix4[] = [];
  private readonly at = new Vector3(Infinity, 0, 0);

  constructor(private readonly world: World, city: TreeFile) {
    const own = seeded(31);
    const { terrain } = world;
    for (const [x, z, kind, height, spread] of city.rows) {
      if (kind !== city.kinds.indexOf("boulder")) continue;
      const turn = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), own() * 6.283);
      const scale = new Vector3(spread * (1.5 + own() * 0.6), height * 1.25, spread * (1.3 + own() * 0.5));
      const matrix = new Matrix4().compose(new Vector3(), turn, scale);
      // Leaning with the ground, so the bank of soil meets a slope on every side.
      const [dx, dz] = [terrain.heightAt(x + 0.6, z) - terrain.heightAt(x - 0.6, z), terrain.heightAt(x, z + 0.6) - terrain.heightAt(x, z - 0.6)];
      matrix.premultiply(new Matrix4().set(1, 0, 0, x, dx / 1.2, 1, dz / 1.2, terrain.heightAt(x, z) - SOIL * scale.y, 0, 0, 1, z, 0, 0, 0, 1));
      this.matrices.push(matrix);
      this.stones.push({ x, z, spread: (scale.x + scale.z) / 4, trunk: 0, evergreen: false });
    }
    const n = abs(normalWorldGeometry);
    const at = positionWorld;
    const uv = select(n.y.greaterThan(n.x.max(n.z)), at.xz, select(n.x.greaterThan(n.z), at.zy, at.xy));
    const luck = fract(float(instanceIndex).mul(0.618));
    const fine = mx_noise_float(at.mul(47)).toVar();
    const spots = mx_noise_float(at.mul(19)).mul(0.5).add(fine.mul(0.35)).toVar();
    // Speckled grain, and darker where rain has run down the sides for a few thousand years.
    const runs = mx_noise_float(vec3(at.x.mul(7), at.y.mul(1.3), at.z.mul(7))).mul(n.y.oneMinus());
    const rock = mix(vec3(0.23, 0.215, 0.2), vec3(0.32, 0.27, 0.23), luck).mul(spots.mul(0.7).add(1)).mul(runs.mul(0.7).add(0.95).clamp(0.5, 1.2)).toVar();
    const where = mx_noise_float(at.mul(2.3).add(luck.mul(40))).add(normalWorldGeometry.y.mul(0.35)).toVar();
    const lichen = smoothstep(0.12, 0.2, spots).mul(smoothstep(0.05, 0.4, where));
    const crust = mix(vec3(0.42, 0.42, 0.33), vec3(0.5, 0.27, 0.07), smoothstep(0.1, 0.3, mx_noise_float(at.mul(3.1).add(17))));
    // From the stone down: bare rock, moss where it stays damp, then earth with gravel washed off the stone.
    const foot = attribute<"vec3">("soil", "vec3");
    const soil = foot.x.add(spots.mul(0.35)).toVar();
    const moss = smoothstep(0.35, 0.75, foot.y.add(spots.mul(0.9))).mul(smoothstep(-0.55, 0, where));
    const gravel = smoothstep(0.22, 0.3, fine.add(spots.mul(0.4)));
    const earth = mix(vec3(0.1, 0.075, 0.05).mul(spots.add(1)), rock.mul(where.mul(0.6).add(0.75)), gravel);
    const tint = mix(mix(mix(rock, crust, lichen.mul(0.8)), vec3(0.06, 0.085, 0.02).mul(spots.add(1)), moss.mul(0.85)), earth, smoothstep(0.4, 0.6, soil));
    // The stone family is cut into blocks; stucco is the same grain without joints.
    const material = (world.material("stucco#8d877c") as SurfaceMaterial).with({ uv, tint, wear: vec4(1, 0, 0, luck) });
    // Further out only single stones of the gravel are left, so the bank has no rim.
    material.maskNode = fine.mul(0.9).add(spots.mul(0.4)).add(0.5).greaterThan(foot.z);
    const make = () => {
      const mesh = new InstancedMesh(new BufferGeometry(), material, this.matrices.length);
      mesh.count = 0;
      mesh.name = "rocks";
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.receiveShadow = true;
      return mesh;
    };
    this.near = make();
    this.far = make();
    this.near.castShadow = world.tier === "laptop";
    this.objects = [this.near, this.far];
  }

  update(): void {
    if (this.at.distanceTo(viewer.value) < 2) return;
    this.at.copy(viewer.value);
    const { near, far, fine, coarse } = REACH[this.world.tier];
    this.near.count = this.far.count = 0;
    for (const [i, { x, z }] of this.stones.entries()) {
      const away = Math.hypot(x - this.at.x, z - this.at.z);
      if (away > far) continue;
      const mesh = away < near ? this.near : this.far;
      mesh.setMatrixAt(mesh.count++, this.matrices[i]!);
    }
    for (const [mesh, step] of [[this.near, fine], [this.far, coarse]] as const) {
      mesh.visible = mesh.count > 0;
      // Built when the first boulder comes into reach, so it does not hold up the start of the page.
      if (mesh.visible && !mesh.geometry.index) mesh.geometry = build(step);
      mesh.instanceMatrix.needsUpdate = true;
    }
  }
}
