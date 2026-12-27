import { DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, NodeMaterial, PlaneGeometry, type Node } from "three/webgpu";
import { cos, exp, float, instancedBufferAttribute, length, positionGeometry, sin, smoothstep, uniform, varying, vec2, vec3 } from "three/tsl";
import { shared } from "../world/shared";
import type { World } from "../world/world";
import { BONE, type Motion } from "./motion";
import type { Actor, CrowdRenderer } from "./renderer";

type F = Node<"float">;
type V2 = Node<"vec2">;
type V3 = Node<"vec3">;
type V4 = Node<"vec4">;

/** What people do to the ground they stand on. Laptops get prints in the snow; phones, which have no contact shading, a soft dark patch. One draw. */
export class Marks {
  readonly meshes: Mesh[];
  private readonly patches: Flat | null;
  private readonly prints: Flat | null;
  /** Phase of everybody's walk a moment ago, by row. */
  private readonly phases = new Float64Array(512).fill(NaN);
  private lefts = false;
  private rights = false;
  private next = 0;
  // Room for sums, used again for everybody.
  private readonly left: Sole = { x: 0.5, y: 0.5, z: 0.5 };
  private readonly right: Sole = { x: 0.5, y: 0.5, z: 0.5 };
  private readonly heel: [number, number, number] = [0.5, 0.5, 0.5];
  private readonly ball: [number, number, number] = [0.5, 0.5, 0.5];
  private readonly clock = uniform(0);
  /** Metres of snow that the prints were made in. */
  private depth = 0;

  constructor(private readonly world: World, private readonly motion: Motion) {
    const laptop = world.tier === "laptop";
    this.patches = laptop ? null : new Flat(30, 4, ([spot, soles, slope, more]) => patch(spot!, soles!, slope!, more!));
    this.prints = laptop ? new Flat(PRINTS, 2, ([spot, more]) => print(spot!, more!, this.clock)) : null;
    if (this.prints) this.prints.count = PRINTS;
    this.meshes = [this.patches, this.prints].flatMap((f) => f?.mesh ?? []);
  }

  update(dt: number, people: CrowdRenderer): void {
    const { world, patches, prints } = this;
    // Falling snow fills old prints.
    const { precipitation, intensity, snowDepth } = world.weather;
    this.clock.value += dt * (precipitation === "snow" ? 1 + intensity * 4 : 1);
    // Somebody chose other weather: old prints would hang in the air or lie under the snow.
    if (Math.abs(snowDepth - this.depth) > 0.03) {
      this.depth = snowDepth;
      this.clock.value += LASTS;
    }
    if (patches) patches.count = 0;
    for (const { actor, distance, visible } of people.seen) {
      if (distance > 45) break;
      const { pose } = actor;
      const near = distance < 25;
      if (prints ? !near || !this.lands(actor) : !visible) continue;
      const left = this.sole(people, actor, BONE.leftFoot, this.left), right = this.sole(people, actor, BONE.rightFoot, this.right);
      const top = pose.y + pose.snow;
      const slope = near ? this.slope(pose.x, pose.y, pose.z) : FLAT;
      const a = (pose.heading * Math.PI) / 180;
      if (visible && patches && patches.count < patches.most) {
        const sits = pose.clip.name === "sit";
        patches.set(patches.count++, [pose.x, top + 0.008 + distance * 0.0006, pose.z, a], [left.x - pose.x, left.z - pose.z, right.x - pose.x, right.z - pose.z],
          [slope[0]!, slope[1]!, left.y, right.y], [sits ? 0.35 : 1, Math.min((45 - distance) / 12, 1), 0, 0]);
      }
      if (prints) this.stamp(left, right, a, slope);
    }
    patches?.end();
    prints?.end();
  }

  /** The middle of a sole. */
  private sole(people: CrowdRenderer, actor: Actor, foot: number, into: Sole): Sole {
    const heel = people.jointOf(actor, foot, this.heel), ball = people.jointOf(actor, foot + 1, this.ball);
    into.x = heel[0] * 0.35 + ball[0] * 0.65;
    into.y = Math.min(heel[1] - 0.09, ball[1] - 0.02) - actor.pose.y;
    into.z = heel[2] * 0.35 + ball[2] * 0.65;
    return into;
  }

  /** Whether a foot of somebody who walks on snow has come down since the last frame. */
  private lands({ row, pose }: Actor): boolean {
    const last = this.phases[row]!;
    const now = pose.phase - this.motion.landingOf(pose.clip) - 0.1;
    this.phases[row] = now;
    this.lefts = Math.floor(now) !== Math.floor(last);
    this.rights = Math.floor(now - 0.5) !== Math.floor(last - 0.5);
    return pose.clip.stride > 0 && pose.snow >= 0.006 && now > last && now - last <= 0.3 && (this.lefts || this.rights);
  }

  /** Leaves a print where a foot has just come down. */
  private stamp(left: Sole, right: Sole, a: number, slope: number[]): void {
    for (const sole of [left, right]) {
      if (!(sole === left ? this.lefts : this.rights)) continue;
      const { x, z } = sole;
      const snow = this.world.snowAt(x, z);
      if (snow < 0.012) continue;
      const y = this.world.heightAt(x, z) + snow + 0.009;
      this.prints!.set(this.next, [x, y, z, a + (sole === left ? -0.1 : 0.1)], [slope[0]!, slope[1]!, this.clock.value, Math.min(snow * 9, 1)]);
      this.next = (this.next + 1) % PRINTS;
    }
  }

  /** How the ground rises along x and z, or flat where the person does not stand on it. */
  private slope(x: number, y: number, z: number): [number, number] {
    const { world } = this;
    const at = (dx: number, dz: number) => world.heightAt(x + dx, z + dz);
    if (Math.abs(at(0, 0) - y) > 0.3) return [0, 0];
    const limit = (v: number) => Math.min(Math.max(v / 0.6, -0.35), 0.35);
    return [limit(at(0.3, 0) - at(-0.3, 0)), limit(at(0, 0.3) - at(0, -0.3))];
  }
}

interface Sole {
  x: number;
  /** Metres above where it rests. */
  y: number;
  z: number;
}

const FLAT: [number, number] = [0, 0];
const PRINTS = 700;
/** Seconds a print lasts in dry weather. */
const LASTS = 260;

/** Many flat squares in one draw, each with a few numbers of its own. */
class Flat {
  readonly mesh: Mesh;
  count = 0;
  private readonly rows: InstancedBufferAttribute[];
  private readonly geometry = new InstancedBufferGeometry();
  private changed = true;

  constructor(readonly most: number, rows: number, material: (rows: V4[]) => NodeMaterial) {
    const flat = new PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    this.geometry.setIndex(flat.index);
    this.geometry.setAttribute("position", flat.getAttribute("position"));
    this.geometry.instanceCount = 0;
    this.rows = Array.from({ length: rows }, () => new InstancedBufferAttribute(new Float32Array(most * 4), 4).setUsage(DynamicDrawUsage) as InstancedBufferAttribute);
    this.mesh = new Mesh(this.geometry, material(this.rows.map((r) => instancedBufferAttribute(r, "vec4") as unknown as V4)));
    Object.assign(this.mesh.material, { transparent: true, depthWrite: false, lights: false, fog: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8 });
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
  }

  set(i: number, ...values: number[][]): void {
    values.forEach((v, k) => this.rows[k]!.setXYZW(i, v[0]!, v[1]!, v[2]!, v[3]!));
    this.changed = true;
  }

  end(): void {
    this.geometry.instanceCount = this.count;
    this.mesh.visible = this.count > 0;
    if (this.changed) for (const r of this.rows) r.needsUpdate = true;
    this.changed = false;
  }
}

/** Lays a square on sloping ground. */
function lay(material: NodeMaterial, spot: V4, slope: V2, offset: V2): void {
  material.positionNode = spot.xyz.add(vec3(offset.x, offset.dot(slope), offset.y)) as unknown as V3;
}

/** Light kept from the ground by the body above it, and darker right at each sole that touches it. */
function patch(spot: V4, soles: V4, slope: V4, more: V4): NodeMaterial {
  const material = new NodeMaterial();
  const offset = positionGeometry.xz.mul(1.7) as unknown as V2;
  lay(material, spot, slope.xy as unknown as V2, offset);
  const p = varying(offset) as unknown as V2;
  const [feet, lift, turn, share] = [varying(soles), varying(slope.zw), varying(vec2(sin(spot.w), cos(spot.w))), varying(more.xy)] as unknown as [V4, V2, V2, V2];
  const sole = (at: V2, up: F) => {
    const d = p.sub(at);
    const along = d.x.mul(turn.x).sub(d.y.mul(turn.y)), across = d.x.mul(turn.y).add(d.y.mul(turn.x));
    const far = length(vec2(along.div(0.17), across.div(0.075)));
    return smoothstep(0.6, 1.9, far).oneMinus().mul(float(1).sub(up.max(0).div(0.12)).clamp(0, 1)).mul(0.62);
  };
  const body = exp(p.dot(p).div(-0.13)).sub(0.004).max(0).mul(0.36).mul(share.x);
  const clear = body.oneMinus().mul(sole(feet.xy as unknown as V2, lift.x as unknown as F).oneMinus()).mul(sole(feet.zw as unknown as V2, lift.y as unknown as F).oneMinus());
  material.colorNode = vec3(0);
  material.opacityNode = clear.oneMinus().mul(share.y);
  return material;
}

/** A boot print: a dent whose far wall catches the sun and whose near wall lies in shade. */
function print(spot: V4, more: V4, clock: F): NodeMaterial {
  const material = new NodeMaterial();
  const [s, c] = [sin(spot.w), cos(spot.w)];
  const q = positionGeometry.xz.mul(vec2(0.2, 0.42));
  // Local y points backwards, away from the heading.
  lay(material, spot, more.xy as unknown as V2, vec2(q.x.mul(c).sub(q.y.mul(s)), q.x.mul(s).add(q.y.mul(c))) as unknown as V2);
  const p = varying(q) as unknown as V2;
  const sun = varying(vec2(shared.sunDirection.x.mul(c).add(shared.sunDirection.z.mul(s)), shared.sunDirection.z.mul(c).sub(shared.sunDirection.x.mul(s)))) as unknown as V2;
  // Distance to a sole: a wide ball and a narrower heel.
  const outline = (at: V2) => length(at.sub(vec2(0, -0.045)).div(vec2(0.056, 0.092))).sub(1).mul(0.056).min(length(at.sub(vec2(0, 0.09)).div(vec2(0.042, 0.052))).sub(1).mul(0.042));
  const inside = smoothstep(0.006, -0.012, outline(p));
  const lean = outline(p.add(sun.mul(0.016)) as unknown as V2).sub(outline(p)).div(0.016).clamp(-1, 1);
  const edge = smoothstep(0.022, 0, outline(p).abs());
  const age = varying(clock.sub(more.z).div(LASTS)) as unknown as F;
  const depth = varying(more.w) as unknown as F;
  const dark = inside.mul(0.17).add(edge.mul(lean.max(0)).mul(0.3));
  const lit = edge.mul(lean.negate().max(0)).mul(0.22);
  material.colorNode = shared.skyLight.rgb.add(shared.sunColour.rgb.mul(0.8)).div(Math.PI).mul(lit.div(dark.add(lit).max(0.001)));
  material.opacityNode = dark.add(lit).mul(depth).mul(smoothstep(1, 0.6, age)).mul(age.lessThan(1).select(1, 0));
  // Beside its colour every point writes what lighting needs for contact shading. The empty rest of the square must not, or it shows as a pale plate.
  material.alphaTest = 0.015;
  return material;
}
