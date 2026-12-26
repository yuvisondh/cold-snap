import { DataTexture, DynamicDrawUsage, FloatType, InstancedBufferAttribute, InstancedBufferGeometry, BufferAttribute, Mesh, RGBAFormat, type Node, type NodeBuilder } from "three/webgpu";
import { attribute, dot, Fn, instancedBufferAttribute, int, ivec2, mix, normalLocal, positionGeometry, positionPrevious, textureLoad, varying, vec2, vec3, vec4 } from "three/tsl";
import type { SurfaceMaterial } from "../materials";
import type { World } from "../world/world";
import { needsMotion } from "./renderer";
import { Wildlife, type Around, type Beast, type Bone, type Kind } from "./wildlife";

type V2 = Node<"vec2">;
type V3 = Node<"vec3">;
type V4 = Node<"vec4">;

interface Entry {
  name: Kind;
  points: number;
  corners: number;
  at: number;
  bones: Bone[];
}

const BONES = 8;
/** Animals further than this are a pixel or two. */
const FURTHEST = 110;

/** Draws the animals, one mesh for each kind, and moves them. */
export class Animals {
  readonly meshes: Mesh[] = [];
  readonly wildlife: Wildlife;
  private readonly sheets: [DataTexture, DataTexture];
  private readonly current;
  private readonly previous;
  private readonly draws = {} as Record<Kind, { mesh: Mesh; who: InstancedBufferAttribute; count: number }>;
  private readonly kinds: Kind[];
  private flip = 0;

  private constructor(private readonly world: World, entries: Entry[], raw: ArrayBuffer, random: () => number) {
    const bones = Object.fromEntries(entries.map((e) => [e.name, e.bones])) as Record<Kind, Bone[]>;
    const land = { kindAt: (x: number, z: number) => world.ground.kindAt(x, z), heightAt: (x: number, z: number) => world.heightAt(x, z) + world.snowAt(x, z) * 0.8, posts: world.posts };
    this.wildlife = new Wildlife(land, bones, world.tier, random);
    const rows = this.wildlife.beasts.length;
    const sheet = () => {
      const t = new DataTexture(new Float32Array(BONES * 3 * rows * 4), BONES * 3, rows, RGBAFormat, FloatType);
      t.needsUpdate = true;
      return t;
    };
    this.sheets = [sheet(), sheet()];
    this.current = textureLoad(this.sheets[0], ivec2(0, 0));
    this.previous = textureLoad(this.sheets[1], ivec2(0, 0));
    this.kinds = entries.map((e) => e.name);
    for (const entry of entries) this.make(entry, raw);
  }

  static async load(world: World, random: () => number): Promise<Animals> {
    const base = `${import.meta.env.BASE_URL}people/`;
    const [entries, raw] = await Promise.all([fetch(`${base}animals.json`).then((r) => r.json() as Promise<Entry[]>), fetch(`${base}animals.bin`).then((r) => r.arrayBuffer())]);
    return new Animals(world, entries, raw, random);
  }

  private make({ name, points, corners, at }: Entry, raw: ArrayBuffer): void {
    const count = this.wildlife.beasts.filter((b) => b.kind === name).length;
    const geometry = new InstancedBufferGeometry();
    let from = at;
    const take = (bytes: number) => raw.slice(from, (from += bytes));
    geometry.setAttribute("position", new BufferAttribute(new Float32Array(take(points * 12)), 3));
    geometry.setIndex(new BufferAttribute(new Uint16Array(take(corners * 2)), 1));
    geometry.setAttribute("normal", new BufferAttribute(new Int8Array(take(points * 4)), 4, true));
    geometry.setAttribute("coatA", new BufferAttribute(new Uint8Array(take(points * 4)), 4, true));
    geometry.setAttribute("coatB", new BufferAttribute(new Uint8Array(take(points * 4)), 4, true));
    geometry.setAttribute("held", new BufferAttribute(Float32Array.from(new Uint8Array(take(points * 4)), (v, i) => (i % 4 < 2 ? v : v / 255)), 4));
    geometry.instanceCount = 0;
    // Row in the bone sheet, share of the second coat, and a number of its own.
    const who = new InstancedBufferAttribute(new Float32Array(count * 4), 4).setUsage(DynamicDrawUsage) as InstancedBufferAttribute;
    const one = instancedBufferAttribute(who, "vec4") as unknown as V4;
    const held = attribute("held", "vec4") as unknown as V4;

    const load = (sheet: typeof this.current, bone: Node<"float">, r: number) => (sheet as unknown as { load(at: Node): V4 }).load(ivec2(int(bone).mul(3).add(r), int(one.x)));
    const rows = (sheet: typeof this.current) => [0, 1, 2].map((r) => load(sheet, held.x as never, r).mul(held.z).add(load(sheet, held.y as never, r).mul(held.w)));
    const through = (m: ReturnType<typeof rows>, v: V4) => vec3(dot(m[0]!, v), dot(m[1]!, v), dot(m[2]!, v)) as unknown as V3;
    const place = Fn((builder: NodeBuilder) => {
      const now = rows(this.current).map((r) => r.toVar());
      normalLocal.assign(through(now as never, vec4((attribute("normal", "vec4") as unknown as V4).xyz, 0) as unknown as V4).normalize());
      if (needsMotion(builder)) positionPrevious.assign(through(rows(this.previous), vec4(positionGeometry, 1) as unknown as V4));
      return through(now as never, vec4(positionGeometry, 1) as unknown as V4);
    })() as unknown as V3;

    // Coats are stored evenly spaced for the eye.
    const coat = varying(mix((attribute("coatA", "vec4") as unknown as V4).xyz, (attribute("coatB", "vec4") as unknown as V4).xyz, one.y).pow(2.2)) as unknown as V3;
    const fur = this.world.material("fabric#ffffff") as SurfaceMaterial;
    const around = varying(vec2(positionGeometry.x.add(positionGeometry.y), positionGeometry.z).mul(3)) as unknown as V2;
    const material = fur.with({ uv: around, tint: coat, wear: vec4(0.1, 0, 0, one.z) as unknown as V4 });
    material.positionNode = place;
    const mesh = new Mesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.visible = false;
    this.meshes.push(mesh);
    this.draws[name] = { mesh, who, count: 0 };
  }

  update(dt: number, around: Around): void {
    this.wildlife.update(dt, around);
    this.flip ^= 1;
    const [now, last] = [this.sheets[this.flip]!, this.sheets[this.flip ^ 1]!];
    const data = now.image.data as unknown as Float32Array;
    const eye = this.world.camera.position;
    for (const kind of this.kinds) this.draws[kind].count = 0;
    // White hares in winter: they change over in autumn and spring.
    const white = around.month >= 11 || around.month <= 3 ? 1 : around.month === 4 || around.month === 10 ? 0.45 : 0;
    const { beasts } = this.wildlife;
    for (let row = 0; row < beasts.length; row++) {
      const b = beasts[row]!;
      if (!b.shown || (b.x - eye.x) ** 2 + (b.y - eye.y) ** 2 + (b.z - eye.z) ** 2 > FURTHEST ** 2) continue;
      this.wildlife.write(b, data, row * BONES * 12);
      const draw = this.draws[b.kind];
      draw.who.setXYZW(draw.count++, row, this.coatOf(b, white), b.seed, 0);
    }
    now.needsUpdate = true;
    this.current.value = now;
    this.previous.value = last;
    for (const kind of this.kinds) {
      const { mesh, who, count } = this.draws[kind];
      (mesh.geometry as InstancedBufferGeometry).instanceCount = count;
      mesh.visible = count > 0;
      who.needsUpdate = true;
    }
  }

  private coatOf(b: Beast, white: number): number {
    // Most squirrels on campus are the black kind.
    return b.kind === "hare" ? white : b.kind === "squirrel" ? (b.seed < 0.6 ? 1 : 0) : 0;
  }
}
