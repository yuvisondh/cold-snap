import RAPIER from "@dimforge/rapier3d-compat";
import { InstancedMesh, Matrix4, Quaternion, Vector3, type BufferGeometry, type Mesh } from "three/webgpu";
import type { Leaf } from "../interiors/doors";
import type { Door } from "../interiors/plan";
import type { Building } from "../world/buildings";
import type { Fronts } from "../nav";
import type { World } from "../world/world";
import { PERSON } from "./walker";
import { wallMesh, type Drawn, type Front, type WallMesh, type Ways } from "./walls";

/** Everything solid within this distance of the person is loaded; it is dropped again past `FAR`. */
const NEAR = 24;
const FAR = 34;
const CELL = 8;
/** Things this close are loaded at once, the rest one per step, so no single frame pays for a whole city block. */
const URGENT = 9;
/** Cell size of the lookup tables. */
const HASH = 16;

const WALL = 1, POST = 2, THING = 4, LIGHT = 8, BODY = 16, GROUND = 32, ROOM = 64, FURNITURE = 128, LEAF = 256;
const groups = (member: number, hits: number) => (member << 16) | hits;
const FOR_WALKING = groups(0x7fff, WALL | POST | THING | LEAF);
const FOR_CAMERA = groups(0x7fff, WALL | THING);
const FOR_ROOMS = groups(0x7fff, THING | ROOM | FURNITURE | LEAF);
/** In a doorway and on its step somebody stands between the walls of the room and those of the building. */
const FOR_DOORWAYS = groups(0x7fff, WALL | THING | ROOM | FURNITURE | LEAF);
/** Metres from the middle of a door within which that is. */
const DOORWAY = 1.4;
/** The camera looks past the leaves of doors: they would push it about whenever they swing. */
const FOR_LOOKING_INSIDE = groups(0x7fff, THING | ROOM | FURNITURE);
const FOR_DECKS = groups(0x7fff, THING);
const FOR_FURNITURE = groups(0x7fff, FURNITURE);
const FOR_CEILINGS = groups(0x7fff, ROOM);
/** What the kinds of `userData.collider` count as, when they are not simply things. */
const MEMBER: Record<string, number> = { wall: WALL, room: ROOM, furniture: FURNITURE };
const UPRIGHT = { x: 0, y: 0, z: 0, w: 1 };
const DOWN = { x: 0, y: -1, z: 0 };
const UP = { x: 0, y: 1, z: 0 };

/**
 * Metres behind the leaf of a door from which people walk round it, how squarely they go at it (1: straight), how far out
 * its door is open then, how squarely they go at the doorway if they mean to pass it, and metres from its frame at which they do.
 */
const ROUND = 0.8, AGAINST = 0.35, SHUT = 0.6, INTO = 0.5, BESIDE = 0.5;
/** The person stops this far from a wall. */
const SKIN = 0.02;
/** Middle of the sweep shape above the feet. */
const MIDDLE = PERSON.step + (PERSON.height - PERSON.step) / 2;
const HALF = (PERSON.height - PERSON.step) / 2 - PERSON.radius;

interface Item {
  minX: number; maxX: number; minZ: number; maxZ: number;
  /** The mesh in `world.solids` it belongs to. */
  mesh?: Mesh;
  load(): Loaded;
}
interface Loaded { colliders: RAPIER.Collider[]; light?: Light }

/** A cone or bin that can be knocked over. */
interface Light {
  body: RAPIER.RigidBody;
  mesh: InstancedMesh;
  index: number;
  scale: Vector3;
  /** From the body's middle to the model's origin. */
  offset: Vector3;
  ground: RAPIER.Collider | null;
  groundX: number;
  groundZ: number;
}

type Source = Pick<World, "buildings" | "solids" | "posts" | "heightAt"> & {
  /** For walls far from the person: `heightAt` draws a piece of detailed ground for every new place it is asked about. */
  terrain: Pick<World["terrain"], "heightAt">;
  /** Ids of City shapes whose model brings its own "wall" mesh. Owner: buildings. */
  replaced?: string[];
  /** Knows the doors of the rooms, and where the leaves beside the person stand now. Owner: interiors. */
  indoor?: { leaves?: readonly Leaf[]; doors?: readonly Pick<Door, "x" | "y" | "z" | "ax" | "az">[] } | null;
};
type Box = [minX: number, maxX: number, minZ: number, maxZ: number];

/**
 * Everything solid, held in a Rapier world that only contains what is near the person.
 *
 * A mesh in `world.solids` may set `userData.collider`:
 *   "mesh" its triangles (default for a Mesh; needed for anything people walk on),
 *   "box"  its bounding box (default for each instance of an InstancedMesh),
 *   "hull" its convex outline,
 *   "wall" its triangles, but like City walls ignored while the person is in a modelled interior,
 *   "room" its triangles, only while the person is in a modelled interior, so tunnel walls do not stop anybody on the lawn,
 *   "furniture" the same, and people can stand on it,
 *   "push" a light object that can be knocked over, with `userData.mass` in kg (InstancedMesh only).
 * `userData.away = true` takes the whole mesh out, such as benches in winter. It may change at any time.
 */
export class Obstacles {
  /** `fronts`: the walls that people see. Without them all City walls stand, opened wherever a walking line crosses. */
  static async load(source: Source, ways: Ways, skip: string[] = [], fronts?: Fronts): Promise<Obstacles> {
    await RAPIER.init();
    return new Obstacles(source, ways, skip, fronts);
  }

  /** Set while the person is in a modelled interior: rooms and other `world.solids` count there, not City walls or posts. */
  indoors = false;
  private readonly physics = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  private readonly controller = this.physics.createCharacterController(SKIN);
  private readonly sweepShape: RAPIER.Collider;
  private readonly person: RAPIER.RigidBody;
  private readonly footBall = new RAPIER.Ball(PERSON.radius * 0.6);
  private readonly cameraBall = new RAPIER.Ball(0.2);
  /** Slightly thinner than the person, so touching a wall does not count as being inside it. */
  private readonly slim = new RAPIER.Capsule(HALF, PERSON.radius - 0.03);
  /** As wide as the gaps that a person gets through. */
  private readonly wide = new RAPIER.Capsule(HALF, PERSON.radius + SKIN);
  private readonly cells = new Map<number, Item[]>();
  private readonly loaded = new Map<Item, Loaded>();
  private readonly lights = new Set<Light>();
  /** The outer walls among everything loaded, by the number of their collider. */
  private readonly facades = new Map<number, WallMesh>();
  /** Things to load soon, nearest first. */
  private waiting: Item[] = [];
  private readonly unprepared: (() => void)[] = [];
  /** Every mesh of `world.solids` known here, and whether it was away when last looked at. */
  private readonly away: boolean[] = [];
  private seenPosts = 0;
  private cellX = NaN;
  private cellZ = NaN;

  private constructor(private readonly source: Source, ways: Ways, skip: string[], fronts?: Fronts) {
    this.physics.timestep = 1 / 60;
    // Who comes down on the edge of something with less than the feet slides off it.
    this.controller.setMinSlopeSlideAngle(Math.asin((this.footBall.radius / (PERSON.radius + SKIN)) * 0.95));
    this.sweepShape = this.physics.createCollider(RAPIER.ColliderDesc.capsule(HALF, PERSON.radius).setCollisionGroups(0));
    this.person = this.physics.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased());
    this.physics.createCollider(
      RAPIER.ColliderDesc.capsule(PERSON.height / 2 - PERSON.radius, PERSON.radius).setCollisionGroups(groups(BODY, LIGHT)),
      this.person,
    );
    const nearby = indexWays(ways);
    const drawn = new Map<string, Front[]>(Object.keys(fronts?.shapes ?? {}).map((id) => [id, []]));
    for (const wall of fronts?.walls ?? []) drawn.get(wall[0])!.push(wall);
    for (const building of source.buildings) {
      if (!skip.includes(building.id)) this.add(this.buildingItem(building, nearby, fronts && (drawn.get(building.id) ?? null)));
    }
  }

  /** Loads what is near a point and drops what is far. Call before moving. Cheap while staying within a few metres. */
  settle(x: number, z: number): void {
    const grew = this.indexNew();
    const season = this.lookForAway();
    const cellX = Math.floor(x / CELL);
    const cellZ = Math.floor(z / CELL);
    if (grew || season || cellX !== this.cellX || cellZ !== this.cellZ) {
      this.cellX = cellX;
      this.cellZ = cellZ;
      this.choose((cellX + 0.5) * CELL, (cellZ + 0.5) * CELL);
    }
    let changed = false;
    while (this.waiting.length) {
      const next = this.waiting[0]!;
      if (changed && distance(next, x, z) > URGENT) break;
      this.waiting.shift();
      const entry = next.load();
      this.loaded.set(next, entry);
      if (entry.light) this.lights.add(entry.light);
      changed = true;
    }
    if (this.turnLeaves(this.source.indoor?.leaves ?? [])) changed = true;
    if (this.lights.size) {
      this.supportLights(x, z);
      this.physics.step();
      this.drawLights();
    } else if (changed) {
      // Rapier only finds new shapes after a step.
      this.physics.step();
    }
  }

  private readonly leaves: { solid: RAPIER.Collider; at: string }[] = [];
  /** Puts the leaves of doors where they stand now. Answers whether one has moved, come or gone. */
  private turnLeaves(now: readonly Leaf[]): boolean {
    let moved = false;
    for (let i = 0; i < Math.max(now.length, this.leaves.length); i++) {
      const leaf = now[i];
      const at = leaf ? `${leaf.x},${leaf.y},${leaf.z},${leaf.ux},${leaf.uz}` : "";
      if (this.leaves[i]?.at === at) continue;
      moved = true;
      if (!leaf) {
        this.leaves[i]!.at = at;
        this.leaves[i]!.solid.setEnabled(false);
        continue;
      }
      const shape = RAPIER.ColliderDesc.cuboid(leaf.long / 2, leaf.high / 2, leaf.thick / 2).setCollisionGroups(groups(LEAF, LIGHT));
      const { solid } = (this.leaves[i] = { solid: this.leaves[i]?.solid ?? this.physics.createCollider(shape), at });
      const half = Math.atan2(-leaf.uz, leaf.ux) / 2;
      solid.setEnabled(true);
      solid.setTranslation({ x: leaf.x, y: leaf.y + leaf.high / 2, z: leaf.z });
      solid.setRotation({ x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) });
    }
    return moved;
  }

  /**
   * The leaf of an open door stands across the way of whoever comes slantwise from beside the door. They would end up
   * between it and the wall, so people walk round its outer edge, and whoever grazes the frame walks past it. This is the
   * direction for that, and a spot in the doorway if they mean to go in. Null without need.
   */
  roundLeaf(x: number, y: number, z: number, dx: number, dz: number): { x: number; z: number; door: { x: number; z: number } | null } | null {
    const leaves = this.source.indoor?.leaves ?? [];
    let grazed: ReturnType<Obstacles["roundLeaf"]> = null;
    for (let i = 0; i < leaves.length; i++) {
      const leaf = leaves[i]!, other = leaves[i ^ 1]!;
      if (y < leaf.y - 0.6 || y > leaf.y + leaf.high) continue;
      const { ux, uz, long } = leaf;
      const [px, pz] = [leaf.x - (ux * long) / 2, leaf.z - (uz * long) / 2];
      const [wx, wz] = [other.x - (other.ux * long) / 2 - px, other.z - (other.uz * long) / 2 - pz];
      // The way through the leaf that leads into the doorway, where the other leaf hangs. A shut door has none.
      let [nx, nz] = [-uz, ux];
      const open = nx * wx + nz * wz;
      if (Math.abs(open) < SHUT) continue;
      if (open < 0) [nx, nz] = [-nx, -nz];
      // Into the building or out of it: past the doorway, seen from where they stand.
      const wide = Math.sqrt(wx * wx + wz * wz);
      const [mx, mz] = [px + wx / 2, pz + wz / 2];
      const before = (wz * (x - mx) - wx * (z - mz)) / wide;
      const side = before > 0 ? -1 / wide : 1 / wide;
      const [ix, iz] = [wz * side, -wx * side];
      const aim = dx * ix + dz * iz > INTO ? { x: mx + ix * 0.3, z: mz + iz * 0.3 } : null;
      // Beside the doorway by less than half a metre they mean the door as well, not the wall behind its leaf.
      const beside = Math.abs((x - mx) * wx + (z - mz) * wz) / wide - wide / 2;
      const meant = aim && beside < BESIDE;
      const behind = -((x - px) * nx + (z - pz) * nz), along = (x - px) * ux + (z - pz) * uz;
      const left = Math.min((long + PERSON.radius + SKIN - along) / 0.15, 1);
      // Not from the other side of the wall in which the door hangs.
      if (behind >= 0 && behind < ROUND && along > 0 && left > 0 && (meant || dx * nx + dz * nz > AGAINST)) {
        return { x: ux * left + dx * (1 - left), z: uz * left + dz * (1 - left), door: aim };
      }
      if (meant && Math.abs(before) < BESIDE && beside > -PERSON.radius - 0.1) grazed = { x: aim.x - x, z: aim.z - z, door: aim };
    }
    return grazed;
  }

  /** Loads everything waiting now. For a person who has just been placed somewhere. */
  finish(x: number, z: number): void {
    do this.settle(x, z); while (this.waiting.length);
  }

  /** Works out the walls of one more building ahead of time. Call once a frame until it returns false. */
  prepare(): boolean {
    this.unprepared.pop()?.();
    return this.unprepared.length > 0;
  }

  /** Forgets everything loaded, so a run that starts at the same place always sees the same world. */
  reset(): void {
    for (const [item, entry] of this.loaded) this.unload(item, entry);
    this.waiting = [];
    this.cellX = NaN;
  }

  /** What a person who stands here cannot walk through. */
  private solidAt(x: number, y: number, z: number): number {
    if (!this.indoors) return FOR_WALKING;
    return this.source.indoor?.doors?.some((d) => Math.hypot(d.x - x, d.z - z) < DOORWAY && Math.abs(d.y - y) < 1) ? FOR_DOORWAYS : FOR_ROOMS;
  }

  /** Moves a standing person as far as solid things allow, sliding along them. Writes the allowed move to `out`. */
  sweep(x: number, y: number, z: number, dx: number, dy: number, dz: number, out: { x: number; y: number; z: number }): void {
    this.sweepShape.setTranslation({ x, y: y + MIDDLE, z });
    this.controller.computeColliderMovement(this.sweepShape, { x: dx, y: dy, z: dz }, undefined, this.solidAt(x, y, z));
    const moved = this.controller.computedMovement();
    out.x = moved.x;
    out.y = moved.y;
    out.z = moved.z;
  }

  /** Tells light objects where the person is, so they get pushed. */
  follow(x: number, y: number, z: number): void {
    if (this.lights.size) this.person.setNextKinematicTranslation({ x, y: y + PERSON.height / 2, z });
  }

  /** Whether a person standing here would be stuck in something solid, or with `walks`, could not get here on foot. */
  blocked(x: number, y: number, z: number, walks = false): boolean {
    return this.physics.intersectionWithShape({ x, y: y + MIDDLE, z }, UPRIGHT, walks ? this.wide : this.slim, undefined, this.solidAt(x, y, z)) !== null;
  }

  /** Height of the deck, bench or stair under the feet, at most `depth` below them, or -Infinity. In a `room` only furniture counts. */
  deckUnder(x: number, y: number, z: number, depth: number, room = false): number {
    const radius = this.footBall.radius;
    const from = y + PERSON.step + radius;
    const hit = this.physics.castShape({ x, y: from, z }, UPRIGHT, DOWN, this.footBall, 0, PERSON.step + depth, true, undefined, room ? FOR_FURNITURE : FOR_DECKS);
    return hit ? from - radius - hit.time_of_impact : -Infinity;
  }

  /** Height of the ceiling of a room over a point, or Infinity. */
  ceilingOver(x: number, y: number, z: number): number {
    const hit = this.physics.castRay(new RAPIER.Ray({ x, y, z }, UP), 3, true, undefined, FOR_CEILINGS);
    return hit ? y + hit.timeOfImpact : Infinity;
  }

  /** How high feet may come in a jump so that the head passes below the bar of a door, or Infinity. They sink towards it from 1 m before, never suddenly. */
  belowBar(x: number, y: number, z: number): number {
    for (const d of this.source.indoor?.doors ?? []) {
      const out = Math.abs((x - d.x) * d.ax + (z - d.z) * d.az + 0.05);
      if (out < 1.2 && Math.abs(d.y - y) < 1 && Math.abs((x - d.x) * d.az - (z - d.z) * d.ax) < 1.17) return Math.max(y - 0.05, d.y + 0.44 + Math.max(0, out - 0.2) / 2);
    }
    return Infinity;
  }

  /** How far a small ball can travel from a point along a unit direction, up to `max`: past rooms, or past outer walls. For the camera and for taps. */
  clearance(x: number, y: number, z: number, dx: number, dy: number, dz: number, max: number, inRoom = this.indoors): number {
    const hit = this.physics.castShape({ x, y, z }, UPRIGHT, { x: dx, y: dy, z: dz }, this.cameraBall, 0, max, false, undefined, inRoom ? FOR_LOOKING_INSIDE : FOR_CAMERA);
    return hit ? hit.time_of_impact : max;
  }

  /** How far that ball can travel in a level direction, and the level direction out of the wall that it meets. Null when it meets none. */
  wallTowards(x: number, y: number, z: number, dx: number, dz: number, max: number): { far: number; x: number; z: number } | null {
    const hit = this.physics.castShape({ x, y, z }, UPRIGHT, { x: dx, y: 0, z: dz }, this.cameraBall, 0, max, false, undefined, this.indoors ? FOR_LOOKING_INSIDE : FOR_CAMERA);
    if (!hit) return null;
    const { x: nx, z: nz } = hit.normal1;
    const level = Math.sqrt(nx * nx + nz * nz);
    // An edge from above or below counts as a wall right ahead.
    if (level < 0.5) return { far: hit.time_of_impact, x: -dx, z: -dz };
    const out = nx * dx + nz * dz > 0 ? -level : level;
    return { far: hit.time_of_impact, x: nx / out, z: nz / out };
  }

  /** The first outer wall in a level direction: how far it is, and whether its inner side is what one sees. */
  facade(x: number, y: number, z: number, dx: number, dz: number, max: number): { far: number; inner: boolean } | null {
    const hit = this.physics.castRay(new RAPIER.Ray({ x, y, z }, { x: dx, y: 0, z: dz }), max, false, undefined, groups(0x7fff, WALL));
    const mesh = hit && this.facades.get(hit.collider.handle);
    if (!mesh) return null;
    const far = hit.timeOfImpact;
    return { far, inner: seenFromInside(mesh, x + dx * far, y, z + dz * far, dx, dz) };
  }

  /** How many things are loaded now. */
  get size(): number {
    return this.loaded.size;
  }

  /** Drops what is far away and lists what to load. */
  private choose(x: number, z: number): void {
    for (const [item, entry] of this.loaded) if (distance(item, x, z) > FAR) this.unload(item, entry);
    const found = new Set<Item>();
    for (const cell of cellsIn([x - NEAR, x + NEAR, z - NEAR, z + NEAR])) {
      for (const item of this.cells.get(cell) ?? []) if (!this.loaded.has(item) && !item.mesh?.userData.away && distance(item, x, z) <= NEAR) found.add(item);
    }
    this.waiting = [...found].sort((a, b) => distance(a, x, z) - distance(b, x, z));
  }

  private add(item: Item): void {
    for (const cell of cellsIn([item.minX, item.maxX, item.minZ, item.maxZ])) {
      const list = this.cells.get(cell);
      if (list) list.push(item);
      else this.cells.set(cell, [item]);
    }
  }

  private unload(item: Item, { colliders, light }: Loaded): void {
    if (light) {
      if (light.ground) this.physics.removeCollider(light.ground, false);
      this.physics.removeRigidBody(light.body);
      this.lights.delete(light);
    }
    for (const collider of colliders) {
      this.facades.delete(collider.handle);
      this.physics.removeCollider(collider, false);
    }
    this.loaded.delete(item);
  }

  /** Other modules add to `world.solids` and `world.posts` whenever they finish loading. */
  private indexNew(): boolean {
    const { solids, posts } = this.source;
    if (this.away.length === solids.length && this.seenPosts === posts.length) return false;
    for (; this.seenPosts < posts.length; this.seenPosts++) {
      const [x, z, radius] = posts[this.seenPosts]!;
      this.add({
        minX: x - radius, maxX: x + radius, minZ: z - radius, maxZ: z + radius,
        load: () => ({
          colliders: [this.physics.createCollider(
            RAPIER.ColliderDesc.cylinder(2, radius).setTranslation(x, this.source.heightAt(x, z) + 1, z).setCollisionGroups(groups(POST, LIGHT)),
          )],
        }),
      });
    }
    while (this.away.length < solids.length) {
      const mesh = solids[this.away.length]!;
      for (const item of this.solidItems(mesh)) this.add(item);
      this.away.push(!!mesh.userData.away);
    }
    return true;
  }

  /** Notices meshes that went away or came back, and drops the loaded parts of those that went. */
  private lookForAway(): boolean {
    let changed = false;
    for (let i = 0; i < this.away.length; i++) {
      const now = !!this.source.solids[i]!.userData.away;
      if (now === this.away[i]) continue;
      this.away[i] = now;
      changed = true;
    }
    if (changed) for (const [item, entry] of this.loaded) if (item.mesh?.userData.away) this.unload(item, entry);
    return changed;
  }

  private buildingItem(building: Building, nearby: (box: Box) => Ways, drawn?: Drawn): Item {
    const points = [...building.faces.flat(), ...(drawn ?? []).flatMap(([, x1, z1, x2, z2]) => [[x1, 0, z1], [x2, 0, z2]] as const)];
    const xs = points.map((p) => p[0]);
    const zs = points.map((p) => p[2]);
    const box: Box = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
    let mesh: WallMesh;
    let shape: RAPIER.ColliderDesc | null | undefined;
    const prepare = () => {
      if (shape !== undefined) return;
      mesh = wallMesh(building, nearby(box), (x, z) => this.source.terrain.heightAt(x, z), drawn);
      shape = mesh.indices.length ? RAPIER.ColliderDesc.trimesh(mesh.vertices, mesh.indices).setCollisionGroups(groups(WALL, LIGHT)) : null;
    };
    this.unprepared.push(prepare);
    return {
      minX: box[0], maxX: box[1], minZ: box[2], maxZ: box[3],
      load: () => {
        if (this.source.replaced?.includes(building.id)) return { colliders: [] };
        prepare();
        if (!shape) return { colliders: [] };
        const collider = this.physics.createCollider(shape);
        this.facades.set(collider.handle, mesh);
        return { colliders: [collider] };
      },
    };
  }

  private solidItems(mesh: Mesh): Item[] {
    mesh.updateWorldMatrix(true, false);
    const instanced = mesh instanceof InstancedMesh;
    const kind: string = mesh.userData.collider ?? (instanced ? "box" : "mesh");
    const { geometry } = mesh;
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    const items: Item[] = [];
    for (let i = 0; i < (instanced ? mesh.count : 1); i++) {
      const matrix = new Matrix4();
      if (instanced) mesh.getMatrixAt(i, matrix);
      matrix.premultiply(mesh.matrixWorld);
      const outer = geometry.boundingBox!.clone().applyMatrix4(matrix);
      items.push({
        minX: outer.min.x, maxX: outer.max.x, minZ: outer.min.z, maxZ: outer.max.z, mesh,
        load: () => kind === "push" && instanced
          ? this.loadLight(mesh, i)
          : { colliders: [this.physics.createCollider(shapeOf(geometry, matrix, kind).setCollisionGroups(groups(MEMBER[kind] ?? THING, LIGHT)))] },
      });
    }
    return items;
  }

  private loadLight(mesh: InstancedMesh, index: number): Loaded {
    // Read again each time: it may have been knocked over before.
    const { position, rotation, scale } = worldPose(mesh, index);
    const box = mesh.geometry.boundingBox!;
    const half = box.getSize(new Vector3()).multiply(scale).multiplyScalar(0.5);
    const middle = box.getCenter(new Vector3()).multiply(scale);
    const centre = middle.clone().applyQuaternion(rotation).add(position);
    const body = this.physics.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic().setTranslation(centre.x, centre.y, centre.z).setRotation(rotation).setSleeping(true).setAngularDamping(1.5).setLinearDamping(0.4),
    );
    this.physics.createCollider(
      RAPIER.ColliderDesc.cuboid(half.x, half.y, half.z).setMass(mesh.userData.mass ?? 4).setFriction(0.7).setRestitution(0.15)
        .setCollisionGroups(groups(LIGHT, WALL | POST | THING | LIGHT | BODY | GROUND | ROOM | FURNITURE)),
      body,
    );
    return { colliders: [], light: { body, mesh, index, scale, offset: middle.negate(), ground: null, groundX: 0, groundZ: 0 } };
  }

  /** Each light object close to the person gets a small patch of ground to stand on, which follows it. */
  private supportLights(x: number, z: number): void {
    for (const light of this.lights) {
      const at = light.body.translation();
      if (Math.hypot(at.x - x, at.z - z) > 4 && light.body.isSleeping()) continue;
      const floor = this.source.heightAt(at.x, at.z);
      if (at.y < floor - 0.5) light.body.setTranslation({ x: at.x, y: floor + 0.5, z: at.z }, true);
      if (light.ground && Math.abs(at.x - light.groundX) < 1 && Math.abs(at.z - light.groundZ) < 1) continue;
      if (light.ground) this.physics.removeCollider(light.ground, false);
      const n = 8;
      const size = 4;
      const heights = new Float32Array((n + 1) * (n + 1));
      for (let column = 0; column <= n; column++) {
        for (let row = 0; row <= n; row++) {
          heights[column * (n + 1) + row] = this.source.heightAt(at.x + (column / n - 0.5) * size, at.z + (row / n - 0.5) * size);
        }
      }
      light.ground = this.physics.createCollider(
        RAPIER.ColliderDesc.heightfield(n, n, heights, { x: size, y: 1, z: size }).setTranslation(at.x, 0, at.z).setCollisionGroups(groups(GROUND, LIGHT)),
      );
      light.groundX = at.x;
      light.groundZ = at.z;
    }
  }

  private drawLights(): void {
    for (const { body, mesh, index, scale, offset } of this.lights) {
      if (body.isSleeping()) continue;
      const rotation = new Quaternion().copy(body.rotation() as Quaternion);
      const position = offset.clone().applyQuaternion(rotation).add(body.translation() as Vector3);
      const matrix = new Matrix4().compose(position, rotation, scale).premultiply(new Matrix4().copy(mesh.matrixWorld).invert());
      mesh.setMatrixAt(index, matrix);
      mesh.instanceMatrix.needsUpdate = true;
    }
  }
}

const key = (a: number, b: number) => (a + 512) * 1024 + b + 512;

function* cellsIn([minX, maxX, minZ, maxZ]: Box): Generator<number> {
  for (let a = Math.floor(minX / HASH); a <= Math.floor(maxX / HASH); a++) {
    for (let b = Math.floor(minZ / HASH); b <= Math.floor(maxZ / HASH); b++) yield key(a, b);
  }
}

function distance(item: Item, x: number, z: number): number {
  return Math.hypot(Math.max(item.minX - x, 0, x - item.maxX), Math.max(item.minZ - z, 0, z - item.maxZ));
}

function worldPose(mesh: InstancedMesh, index: number) {
  const pose = { position: new Vector3(), rotation: new Quaternion(), scale: new Vector3() };
  const matrix = new Matrix4();
  mesh.getMatrixAt(index, matrix);
  matrix.premultiply(mesh.matrixWorld).decompose(pose.position, pose.rotation, pose.scale);
  return pose;
}

function shapeOf(geometry: BufferGeometry, matrix: Matrix4, kind: string): RAPIER.ColliderDesc {
  if (kind === "box") {
    const rotation = new Quaternion();
    const scale = new Vector3();
    matrix.decompose(new Vector3(), rotation, scale);
    const half = geometry.boundingBox!.getSize(new Vector3()).multiply(scale).multiplyScalar(0.5);
    const middle = geometry.boundingBox!.getCenter(new Vector3()).applyMatrix4(matrix);
    return RAPIER.ColliderDesc.cuboid(half.x, half.y, half.z).setTranslation(middle.x, middle.y, middle.z).setRotation(rotation);
  }
  const points = geometry.getAttribute("position");
  const vertices = new Float32Array(points.count * 3);
  const v = new Vector3();
  for (let i = 0; i < points.count; i++) v.fromBufferAttribute(points, i).applyMatrix4(matrix).toArray(vertices, i * 3);
  const hull = kind === "hull" ? RAPIER.ColliderDesc.convexHull(vertices) : null;
  if (hull) return hull;
  const index = geometry.index?.array ?? Uint32Array.from({ length: points.count }, (_, i) => i);
  return RAPIER.ColliderDesc.trimesh(vertices, Uint32Array.from(index));
}

/** Groups walking lines by area once, so each building only looks at the few that touch it. */
function indexWays({ lines, doors }: Ways): (box: Box) => Ways {
  const cells = new Map<number, Ways["lines"]>();
  for (const line of lines) {
    const [x1, z1, x2, z2] = line;
    for (const cell of cellsIn([Math.min(x1, x2), Math.max(x1, x2), Math.min(z1, z2), Math.max(z1, z2)])) {
      const list = cells.get(cell);
      if (list) list.push(line);
      else cells.set(cell, [line]);
    }
  }
  return (box) => {
    const [minX, maxX, minZ, maxZ] = box;
    const found = new Set<Ways["lines"][number]>();
    for (const cell of cellsIn(box)) for (const line of cells.get(cell) ?? []) found.add(line);
    return { lines: [...found], doors: doors.filter((d) => d.x > minX - 5 && d.x < maxX + 5 && d.z > minZ - 5 && d.z < maxZ + 5) };
  };
}

/** Whether somebody who looks along (dx, dz) sees the inner side of the wall at a point on it. A screen with two outer sides has no inner one. */
function seenFromInside({ vertices: v, indices }: WallMesh, x: number, y: number, z: number, dx: number, dz: number): boolean {
  const near = 0.01;
  let inside = false;
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [indices[t]! * 3, indices[t + 1]! * 3, indices[t + 2]! * 3];
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = [v[a]!, v[a + 1]!, v[a + 2]!, v[b]!, v[b + 1]!, v[b + 2]!, v[c]!, v[c + 1]!, v[c + 2]!];
    if (x < Math.min(ax, bx, cx) - near || x > Math.max(ax, bx, cx) + near || z < Math.min(az, bz, cz) - near || z > Math.max(az, bz, cz) + near) continue;
    if (y < Math.min(ay, by, cy) - near || y > Math.max(ay, by, cy) + near) continue;
    const nx = (by - ay) * (cz - az) - (bz - az) * (cy - ay);
    const ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
    const nz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    const size = Math.hypot(nx, ny, nz);
    const facing = nx * dx + nz * dz;
    // At a corner the next wall is just as near, but seen from its end.
    if (Math.abs(facing) < size * 0.05 || Math.abs((x - ax) * nx + (y - ay) * ny + (z - az) * nz) > near * size) continue;
    if (facing > 0) return false;
    inside = true;
  }
  return inside;
}
