import {
  BufferAttribute, DataTexture, DoubleSide, DynamicDrawUsage, FloatType, Frustum, InstancedBufferAttribute, InstancedBufferGeometry, Matrix4, Mesh, MeshBasicNodeMaterial,
  type NodeMaterial, RedFormat, RGBAFormat, Sphere, Vector3, type Node, type NodeBuilder, type Object3D,
} from "three/webgpu";
import {
  cameraPosition, cross, dFdx, dFdy, dot, faceDirection, float, Fn, If, instancedBufferAttribute, int, ivec2, mix, normalLocal, positionPrevious, positionView,
  texture, textureLoad, uint, uniform, varyingProperty, vec2, vec3, vec4, vertexIndex,
} from "three/tsl";
import type { SurfaceMaterial } from "../materials";
import { shared } from "../world/shared";
import type { World } from "../world/world";
import { Wardrobe, type Figure } from "./figures";
import { POINTS_WIDE, SLOTS, type Library, type Slot } from "./library";
import { BONES, POSE, type Motion, type Pose } from "./motion";

type F = Node<"float">;
type I = Node<"int">;
type U = Node<"uint">;
type V2 = Node<"vec2">;
type V3 = Node<"vec3">;
type V4 = Node<"vec4">;

/** A person as the renderer sees them. `row` is their line in the pose and colour textures. */
export interface Actor {
  row: number;
  figure: Figure;
  pose: Pose;
  /** False hides the person without giving up their row. */
  shown: boolean;
  /** 0 to 1 number that never changes, for small differences. */
  seed: number;
  /** Changes the finished pose in `out`, such as feet on uneven ground. */
  finish?(out: Float32Array, at: number): void;
}

/** Somebody drawn this frame. */
interface Seen {
  actor: Actor;
  distance: number;
  visible: boolean;
}

const TEXELS = BONES * 3;
/**
 * Metres that the shapes which throw shadows stand further from the sun: those that are drawn as well, and simpler ones. Where a
 * simpler shape sticks out a little, people would lie in patches of their own shadow. But the further behind it stands, the more
 * sun gets in under hair and hats, so close by everybody throws their own shape. Along the light, the shadow on the ground stays the same.
 */
const BEHIND = { own: 0.005, simpler: 0.03 };
/** Closest and middle distance in metres, the most people drawn at each, and the most who throw a shadow of each shape. */
const LEVELS = {
  laptop: { near: 6.5, mid: 25, nearMost: 5, midMost: 34, shadows: [3, 8, 46] },
  phone: { near: 4, mid: 14, nearMost: 2, midMost: 10, shadows: [1, 2, 14] },
};
/**
 * How much nearer to the eye scarves and packs are drawn, metres: close by, at the middle distance and far away. What a jacket
 * covers is drawn as much further away, and trousers twice as much, as shirts hang over them. The simple shapes are not exact
 * enough to lie over each other everywhere.
 */
export const LIFT = [0, 0.015, 0.045];
/** Furthest a person is drawn at all: about four pixels tall. */
const FURTHEST = 380;

/**
 * Draws everybody. All body parts live in textures, and a person is a list of corners into them, so each level of
 * detail is one or two draws however many different people there are. Bones are placed on the processor, because
 * that lets heads turn and bodies lean; the graphics card bends the skin.
 */
export class CrowdRenderer {
  readonly objects: Object3D[] = [];
  /** Colours: one row per person, one pixel per slot. */
  readonly colours: DataTexture;
  private readonly poses: [DataTexture, DataTexture];
  private readonly current;
  private readonly previous;
  private readonly corners;
  private readonly draws: Draw[] = [];
  private frame = 1;
  /** 0 to 1 while snow falls. */
  readonly snowing = uniform(0);
  private readonly levels;
  private readonly frustum = new Frustum();
  private readonly view = new Matrix4();
  private readonly ball = new Sphere(new Vector3(), 1.25);
  /** Everybody drawn this frame, nearest first. */
  readonly seen: Seen[] = [];
  /** One entry for each row, used again every frame. */
  private readonly entries: Seen[];
  /** The frame each row was last written in. */
  private readonly written = new Uint32Array(512);

  constructor(private readonly world: World, private readonly library: Library, private readonly motion: Motion, private wardrobe: Wardrobe, readonly rows: number) {
    const laptop = world.tier === "laptop";
    this.levels = LEVELS[world.tier];
    this.entries = Array.from({ length: rows }, () => ({ actor: null as unknown as Actor, distance: 0.5, visible: false }));
    const sheet = (wide: number) => {
      const t = new DataTexture(new Float32Array(wide * rows * 4), wide, rows, RGBAFormat, FloatType);
      t.needsUpdate = true;
      return t;
    };
    this.poses = [sheet(TEXELS), sheet(TEXELS)];
    this.colours = sheet(SLOTS.length);
    this.current = textureLoad(this.poses[0], ivec2(0, 0));
    this.previous = textureLoad(this.poses[1], ivec2(0, 0));
    this.corners = textureLoad(wardrobe.corners, ivec2(0, 0));

    // Longest list any person has at each level; shorter ones collapse to nothing.
    const capacity = { near: this.levels.nearMost, mid: this.levels.midMost };
    const [near, mid, far] = this.levels.shadows as [number, number, number];
    this.draws.push(
      this.draw("skin", capacity.mid, 2, 3, laptop), this.draw("cloth", capacity.mid, 3, 3, laptop), this.draw("far", rows, 4, 2, false),
      this.draw("shadow", mid, 2, 3, false), this.draw("shadow", mid, 3, 3, false), this.draw("shadow", far, 4, 2, false),
    );
    // Phones never load the fine shapes.
    if (laptop) this.draws.push(
      this.draw("skin", capacity.near, 0, 4, true), this.draw("cloth", capacity.near, 1, 4, true),
      this.draw("shadow", near, 0, 4, false), this.draw("shadow", near, 1, 4, false),
    );
    this.objects.push(...this.draws.map((d) => d.mesh));
  }

  /** Changes everybody's clothes. */
  wear(wardrobe: Wardrobe): void {
    const old = this.wardrobe;
    this.wardrobe = wardrobe;
    this.corners.value = wardrobe.corners;
    old.corners.dispose();
  }

  recolour(): void {
    this.colours.needsUpdate = true;
  }

  /** Call when a person appears or is moved far at once, so no motion streak is drawn. */
  jumped(actor: Actor): void {
    this.written[actor.row] = 0;
  }

  update(actors: readonly Actor[]): void {
    const { camera } = this.world;
    camera.updateMatrixWorld();
    this.view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.view, camera.coordinateSystem);
    this.frame++;
    const [now, last] = [this.poses[this.frame & 1]!, this.poses[(this.frame & 1) ^ 1]!];
    const data = now.image.data as unknown as Float32Array;
    const before = last.image.data as unknown as Float32Array;
    // A narrow lens brings people closer.
    const zoom = Math.tan((camera.fov * Math.PI) / 360) / Math.tan(Math.PI / 6);
    const { seen, levels } = this;
    seen.length = 0;
    for (const actor of actors) {
      if (!actor.shown) continue;
      const { x, y, z } = actor.pose;
      const dx = x - camera.position.x, dy = y + 1 - camera.position.y, dz = z - camera.position.z;
      const distance = Math.sqrt(dx * dx + dy * dy + dz * dz) * zoom;
      if (distance > FURTHEST) continue;
      this.ball.center.set(x, y + 0.95, z);
      const visible = this.frustum.intersectsSphere(this.ball);
      if (!visible && distance > 45) continue;
      const at = actor.row * TEXELS * 4;
      this.motion.write(actor.pose, data, at);
      actor.finish?.(data, at);
      // Whoever was out of sight or jumped has an old pose there, which would smear them over the way between.
      if (this.written[actor.row] !== this.frame - 1) {
        for (let i = at; i < at + POSE; i++) before[i] = data[i]!;
        last.needsUpdate = true;
      }
      this.written[actor.row] = this.frame;
      const entry = this.entries[actor.row]!;
      entry.actor = actor;
      entry.distance = distance;
      entry.visible = visible;
      seen.push(entry);
    }
    now.needsUpdate = true;
    this.current.value = now;
    this.previous.value = last;

    seen.sort((a, b) => a.distance - b.distance);
    for (const draw of this.draws) draw.begin();
    const [midSkin, midCloth, far, midSkinShadow, midClothShadow, farShadow, ...finest] = this.draws as [Draw, Draw, Draw, Draw, Draw, Draw, ...Draw[]];
    const [nearSkin, nearCloth, nearSkinShadow, nearClothShadow] = finest as [Draw, Draw, Draw, Draw]; // there once `detailed` is true
    let [close, middle] = [0, 0];
    const detailed = this.library.detailed;
    for (const { actor, distance, visible } of seen) {
      const { lists } = actor.figure;
      const near = distance < levels.near && close < levels.nearMost;
      const fine = near && visible && detailed && !!lists[0];
      if (distance < 45) {
        if (fine && !nearSkinShadow.full) nearSkinShadow.add(actor, lists[0]!, BEHIND.own), nearClothShadow.add(actor, lists[1]!, BEHIND.own);
        // Who stands beside or behind the camera may still throw a shadow into the picture.
        else if ((near || (visible && distance < levels.mid)) && !midSkinShadow.full) midSkinShadow.add(actor, lists[2]!, BEHIND.own), midClothShadow.add(actor, lists[3]!, BEHIND.own);
        else farShadow.add(actor, lists[4]!, BEHIND.simpler);
      }
      if (near) close++;
      if (visible) {
        if (fine) nearSkin.add(actor, lists[0]!), nearCloth.add(actor, lists[1]!);
        else if (distance < levels.mid && middle < levels.midMost) middle++, midSkin.add(actor, lists[2]!), midCloth.add(actor, lists[3]!);
        else far.add(actor, lists[4]!);
      }
    }
    for (const draw of this.draws) draw.end();
  }

  /** Where a joint of somebody in `seen` is, written to `into`. */
  jointOf({ row, pose }: Actor, bone: number, into: [number, number, number]): [number, number, number] {
    return this.motion.jointAt(pose.sex, bone, this.poses[this.frame & 1]!.image.data as unknown as Float32Array, row * TEXELS * 4, into);
  }

  /** What is drawn now, for checks. */
  get counts(): { people: number; triangles: number }[] {
    return this.draws.map((d) => ({ people: d.count, triangles: (d.count * d.longest) / 3 }));
  }

  private draw(look: "skin" | "cloth" | "far" | "shadow", most: number, list: number, bones: number, bumpy: boolean): Draw {
    const longest = Math.max(...this.wardrobe.figures.map((f) => f.lists[list]?.[1] ?? 0), list < 2 ? 27_000 : list < 4 ? 7500 : 1500);
    return new Draw(most, longest, look === "shadow", (who) => this.material(look, who, list >> 1, bones, bumpy));
  }

  /** The materials module makes the surface; this only says where the skin is, which way it faces and what colour it has. */
  private material(look: "skin" | "cloth" | "far" | "shadow", who: V4, level: number, bones: number, bumpy: boolean): NodeMaterial {
    const { library } = this;
    const lift = LIFT[level]!;
    const place = varyingProperty("vec2", "vPersonUv") as unknown as V2;
    const layer = varyingProperty("float", "vPersonLayer") as unknown as F;
    const dye = varyingProperty("vec4", "vPersonDye") as unknown as V4;
    const gloss = varyingProperty("float", "vPersonGloss") as unknown as F;
    // Which way the skin faces, and whether it is cloth. A plain variable would not do for the first: nothing seems to read it,
    // so three would drop what the If() below gives to it, and light would take everybody for a floor.
    const facing = varyingProperty("vec4", "vPersonFacing") as unknown as V4;
    const cloth = facing.w as unknown as F;
    const load = (from: typeof this.current, x: I, y: I) => (from as unknown as { load(at: Node): V4 }).load(ivec2(x, y));

    const bend = Fn((builder: NodeBuilder) => {
      const row = int(who.x).toVar() as I;
      const corner = int(vertexIndex).toVar() as I;
      const at = vec3(0, -1000, 0).toVar();
      const was = vec3(0, -1000, 0).toVar();
      If(corner.lessThan(int(who.z)), () => {
        const c = int(who.y).add(corner).toVar() as I;
        const point = int((load(this.corners as unknown as typeof this.current, c.mod(Wardrobe.wide) as I, c.div(Wardrobe.wide) as I) as unknown as Node<"uvec4">).x).toVar() as I;
        const pixel = ivec2(point.mod(POINTS_WIDE), point.div(POINTS_WIDE)).toVar();
        const packed = (textureLoad(library.points, pixel) as unknown as Node<"uvec4">).toVar();
        const weigh = (textureLoad(library.weights, pixel) as unknown as Node<"uvec4">).x.toVar() as U;
        const bits = (v: U, from: number, count: number) => float(v.shiftRight(uint(from)).bitAnd(uint(2 ** count - 1))) as F;
        const spot = vec4(vec3(bits(packed.x, 0, 16), bits(packed.x, 16, 16), bits(packed.y, 0, 16)).div(65535).mul(library.span).sub(1.2), 1).toVar();
        // Normals are folded onto a square.
        const o = vec2(bits(packed.y, 16, 8), bits(packed.y, 24, 8)).div(255).mul(2).sub(1).toVar();
        const nz = float(1).sub(o.x.abs()).sub(o.y.abs()).toVar();
        const fold = nz.negate().max(0);
        const normal = vec3(o.x.sub(fold.mul(o.x.sign())), o.y.sub(fold.mul(o.y.sign())), nz).normalize().toVar();

        const rows = [0, 1, 2].map(() => vec4(0).toVar());
        const old = [0, 1, 2].map(() => vec4(0).toVar());
        const total = float(0).toVar();
        const moves = needsMotion(builder);
        for (let k = 0; k < bones; k++) {
          const share = bits(weigh, k * 8, 8).toVar();
          const add = () => {
            const first = int(packed.w.shiftRight(uint(10 + k * 5)).bitAnd(uint(31))).mul(3).toVar() as I;
            rows.forEach((r, j) => r.addAssign(load(this.current, first.add(j) as I, row).mul(share)));
            // The strongest bone is enough to know how a point moved since the last picture.
            if (k === 0 && moves) old.forEach((r, j) => r.assign(load(this.previous, first.add(j) as I, row)));
            total.addAssign(share);
          };
          if (k === 0) add();
          else If(share.greaterThan(0), add);
        }
        const by = total.reciprocal();
        const through = (m: V4[], v: V4) => vec3(dot(m[0]!, v), dot(m[1]!, v), dot(m[2]!, v)) as V3;
        at.assign(through(rows as V4[], spot).mul(by));
        if (moves) {
          // Measured with the same single bone now and then, so standing still gives no motion at all.
          const first = int(packed.w.shiftRight(uint(10)).bitAnd(uint(31))).mul(3).toVar() as I;
          const today = [0, 1, 2].map((j) => load(this.current, first.add(j) as I, row));
          was.assign(at.add(through(old as V4[], spot)).sub(through(today, spot)));
        }

        const slot = int(packed.w.bitAnd(uint(15))).toVar() as I;
        const is = (name: Slot) => slot.equal(SLOTS.indexOf(name));
        const hips = spot.y.greaterThan(0.6).and(spot.y.lessThan(1));
        const under = hips.select(is("bottom").select(2 * lift, is("top").select(lift, 0)), 0);
        // What is drawn further away must not lie in its own shadow.
        if (look === "shadow") at.subAssign(shared.sunDirection.mul(who.w.add(under)));
        else if (lift) {
          // Along the line of sight, so that nothing changes its shape or its place in the picture.
          const nearer = cameraPosition.sub(at).normalize().mul(is("scarf").or(is("bag")).select(lift, under.negate())).toVar();
          at.addAssign(nearer);
          if (moves) was.addAssign(nearer);
        }
        const picture = int(packed.w.shiftRight(uint(4)).bitAnd(uint(63))).toVar() as I;
        const colour = textureLoad(this.colours, ivec2(slot, row)).toVar();
        const tone = textureLoad(library.tones, ivec2(slot, picture)).x;
        place.assign(vec2(bits(packed.z, 0, 16), bits(packed.z, 16, 16)).div(65535));
        layer.assign(float(picture));
        dye.assign(vec4(colour.rgb.div(tone), colour.a));
        // Strands and threads shade each other, so they mirror far less of the sky than their smooth shapes would.
        gloss.assign(slot.equal(SLOTS.indexOf("hair")).select(0.15, 0.4));
        const worn = slot.greaterThan(SLOTS.indexOf("hair")).and(slot.notEqual(SLOTS.indexOf("arms"))).select(1, 0);
        facing.assign(vec4(through(rows as V4[], vec4(normal, 0)).normalize(), worn));
      });
      normalLocal.assign(facing.xyz);
      if (needsMotion(builder)) positionPrevious.assign(was);
      return at;
    })() as unknown as V3;

    const picture = (from: Library["colour"]) => texture(from, place).depth(int(layer.add(0.5))) as unknown as V4;
    // Between strands of hair one sees through, and so does the sun. Phones have a picture of these gaps alone.
    const gaps = picture(library.surface);
    const strands = level < 2 ? (library.surface.format === RedFormat ? gaps.x : gaps.z).greaterThan(0.42) : null;
    if (look === "shadow") {
      const plain = new MeshBasicNodeMaterial({ side: DoubleSide });
      plain.positionNode = bend;
      plain.maskNode = strands;
      return plain;
    }
    const paint = Fn(() => {
      const seen = picture(library.colour).toVar();
      const light = seen.rgb.dot(vec3(0.2126, 0.7152, 0.0722));
      return mix(seen.rgb, dye.rgb.mul(light), dye.a.mul(seen.a)).min(0.85);
    })() as unknown as V3;
    // Snow only settles on clothes, and only while it falls: 0.2 of open sky is what the surface under them takes for shelter.
    // It never snows on skin or hair, but shelter would add the dirt of corners, which makes faces grey.
    const base = this.world.material(look === "skin" ? "skin#ffffff" : "fabric#ffffff") as SurfaceMaterial;
    // Far people are cloth all over, so what shelter takes from skin and hair is given back, or faces would darken on the way.
    const tint = look === "far" ? paint.mul(mix(float(1.28), float(1), cloth)) as V3 : paint;
    const material = base.with({ uv: place.mul(1.1) as unknown as V2, tint, wear: vec4(look === "skin" ? float(1) : mix(float(0.2), float(0.62), this.snowing.mul(cloth)), 0, 0, who.w) as V4 });
    material.positionNode = bend;
    material.side = DoubleSide;
    material.specularIntensityNode = gloss;
    // Strips of hair are seen from both sides but belong to one round head, so their normals must not turn over.
    if (look === "skin") material.normalNode = (material.normalNode as V3).mul(faceDirection) as unknown as V3;
    if (strands) material.maskNode = strands;
    if (bumpy) {
      const smooth = material.normalNode as V3;
      material.normalNode = Fn(() => {
        const n = vec3(smooth).toVar();
        const slopes = picture(library.surface).xy.mul(2).sub(1).toVar();
        // Directions of growing u and v on the surface, from how both change across the screen.
        const [px, py, sx, sy] = [dFdx(positionView), dFdy(positionView), dFdx(place), dFdy(place)];
        const [across, along] = [cross(py, n), cross(n, px)];
        const t = across.mul(sx.x).add(along.mul(sy.x)).toVar();
        const b = across.mul(sx.y).add(along.mul(sy.y)).toVar();
        const scale = t.dot(t).max(b.dot(b)).max(1e-20).inverseSqrt();
        return n.add(t.mul(scale).mul(slopes.x)).sub(b.mul(scale).mul(slopes.y)).normalize();
      })() as unknown as V3;
    }
    return material;
  }

}

/** Whether this program also needs last frame's places, for motion blur-free anti-aliasing. Not in three's types yet. */
export const needsMotion = (builder: NodeBuilder): boolean => (builder as unknown as { needsPreviousData(): boolean }).needsPreviousData();

/** One draw call: a number of people, each with their own list of corners. */
class Draw {
  readonly mesh: Mesh;
  count = 0;
  longest = 0;
  private readonly who: InstancedBufferAttribute;
  private readonly geometry = new InstancedBufferGeometry();

  constructor(private readonly most: number, corners: number, shadowOnly: boolean, material: (who: V4) => NodeMaterial) {
    this.who = new InstancedBufferAttribute(new Float32Array(most * 4), 4).setUsage(DynamicDrawUsage) as InstancedBufferAttribute;
    // The real points come from textures. These only tell the engine how many corners there may be.
    this.geometry.setAttribute("position", new BufferAttribute(new Float32Array(corners * 3), 3));
    this.geometry.setAttribute("normal", new BufferAttribute(new Int8Array(corners * 4), 4, true));
    this.geometry.instanceCount = 0;
    this.mesh = new Mesh(this.geometry, material(instancedBufferAttribute(this.who, "vec4") as unknown as V4));
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = !shadowOnly;
    this.mesh.castShadow = shadowOnly;
    if (shadowOnly) {
      // Drawn from the sun and never from the eye.
      this.mesh.onBeforeRender = (_renderer, _scene, camera) => {
        this.geometry.instanceCount = "isOrthographicCamera" in camera ? this.count : 0;
      };
    }
  }

  get full(): boolean {
    return this.count >= this.most;
  }

  begin(): void {
    this.count = 0;
    this.longest = 0;
  }

  /** `own` is a number for this person: their seed for how worn things are, or `BEHIND` for shadows. */
  add(actor: Actor, [start, length]: [number, number], own = actor.seed): void {
    if (this.full) return;
    this.who.setXYZW(this.count++, actor.row, start, length, own);
    this.longest = Math.max(this.longest, length);
  }

  end(): void {
    this.geometry.instanceCount = this.count;
    this.geometry.setDrawRange(0, this.longest);
    this.who.needsUpdate = true;
    this.mesh.visible = this.count > 0;
  }
}
