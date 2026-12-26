import RAPIER from "@dimforge/rapier3d-compat";
import { InstancedMesh, Matrix4, Quaternion, Vector3, type BufferGeometry, type Mesh } from "three/webgpu";
import type { Building } from "../world/buildings";
import type { World } from "../world/world";
import { PERSON } from "./walker";
import { wallMesh, type Ways } from "./walls";

/** Everything solid within this distance of the person is loaded; it is dropped again past `FAR`. */
const NEAR = 24;
const FAR = 34;
const CELL = 8;
/** Things this close are loaded at once, the rest one per step, so no single frame pays for a whole city block. */
const URGENT = 9;
/** Cell size of the lookup tables. */
const HASH = 16;

const WALL = 1, POST = 2, THING = 4, LIGHT = 8, BODY = 16, GROUND = 32, ROOM = 64;
const groups = (member: number, hits: number) => (member << 16) | hits;
const FOR_WALKING = groups(0x7fff, WALL | POST | THING);
const FOR_CAMERA = groups(0x7fff, WALL | THING);
const FOR_ROOMS = groups(0x7fff, THING | ROOM);
const FOR_DECKS = groups(0x7fff, THING);
const UPRIGHT = { x: 0, y: 0, z: 0, w: 1 };
const DOWN = { x: 0, y: -1, z: 0 };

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
 *   "push" a light object that can be knocked over, with `userData.mass` in kg (InstancedMesh only).
 * `userData.away = true` takes the whole mesh out, such as benches in winter. It may change at any time.
 */
export class Obstacles {
  static async load(source: Source, ways: Ways, skip: string[] = []): Promise<Obstacles> {
    await RAPIER.init();
    return new Obstacles(source, ways, skip);
  }

  /** Set while the person is in a modelled interior: rooms and other `world.solids` count there, not City walls or posts. */
  indoors = false;
  private readonly physics = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  private readonly controller = this.physics.createCharacterController(0.02);
  private readonly sweepShape: RAPIER.Collider;
  private readonly person: RAPIER.RigidBody;
  private readonly footBall = new RAPIER.Ball(PERSON.radius * 0.6);
  private readonly cameraBall = new RAPIER.Ball(0.2);
  /** Slightly thinner than the person, so touching a wall does not count as being inside it. */
  private readonly slim = new RAPIER.Capsule(HALF, PERSON.radius - 0.03);
  private readonly cells = new Map<number, Item[]>();
  private readonly loaded = new Map<Item, Loaded>();
  private readonly lights = new Set<Light>();
  /** Things to load soon, nearest first. */
  private waiting: Item[] = [];
  private readonly unprepared: (() => void)[] = [];
  /** Every mesh of `world.solids` known here, and whether it was away when last looked at. */
  private readonly away: boolean[] = [];
  private seenPosts = 0;
  private cellX = NaN;
  private cellZ = NaN;

  private constructor(private readonly source: Source, ways: Ways, skip: string[]) {
    this.physics.timestep = 1 / 60;
    this.sweepShape = this.physics.createCollider(RAPIER.ColliderDesc.capsule(HALF, PERSON.radius).setCollisionGroups(0));
    this.person = this.physics.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased());
    this.physics.createCollider(
      RAPIER.ColliderDesc.capsule(PERSON.height / 2 - PERSON.radius, PERSON.radius).setCollisionGroups(groups(BODY, LIGHT)),
      this.person,
    );
    const nearby = indexWays(ways);
    for (const building of source.buildings) {
      if (!skip.includes(building.id)) this.add(this.buildingItem(building, nearby));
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
    if (this.lights.size) {
      this.supportLights(x, z);
      this.physics.step();
      this.drawLights();
    } else if (changed) {
      // Rapier only finds new shapes after a step.
      this.physics.step();
    }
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

  /** Moves a standing person as far as solid things allow, sliding along them. Writes the allowed move to `out`. */
  sweep(x: number, y: number, z: number, dx: number, dy: number, dz: number, out: { x: number; y: number; z: number }): void {
    this.sweepShape.setTranslation({ x, y: y + MIDDLE, z });
    this.controller.computeColliderMovement(this.sweepShape, { x: dx, y: dy, z: dz }, undefined, this.indoors ? FOR_ROOMS : FOR_WALKING);
    const moved = this.controller.computedMovement();
    out.x = moved.x;
    out.y = moved.y;
    out.z = moved.z;
  }

  /** Tells light objects where the person is, so they get pushed. */
  follow(x: number, y: number, z: number): void {
    if (this.lights.size) this.person.setNextKinematicTranslation({ x, y: y + PERSON.height / 2, z });
  }

  /** Whether a person standing here would be stuck in something solid. */
  blocked(x: number, y: number, z: number): boolean {
    return this.physics.intersectionWithShape({ x, y: y + MIDDLE, z }, UPRIGHT, this.slim, undefined, this.indoors ? FOR_ROOMS : FOR_WALKING) !== null;
  }

  /** Height of the deck, bench or stair under the feet, at most `depth` below them, or -Infinity. */
  deckUnder(x: number, y: number, z: number, depth: number): number {
    const radius = this.footBall.radius;
    const from = y + PERSON.step + radius;
    const hit = this.physics.castShape({ x, y: from, z }, UPRIGHT, DOWN, this.footBall, 0, PERSON.step + depth, true, undefined, FOR_DECKS);
    return hit ? from - radius - hit.time_of_impact : -Infinity;
  }

  /** How far a small ball can travel from a point along a unit direction, up to `max`: past rooms, or past outer walls. For the camera and for taps. */
  clearance(x: number, y: number, z: number, dx: number, dy: number, dz: number, max: number, inRoom = this.indoors): number {
    const hit = this.physics.castShape({ x, y, z }, UPRIGHT, { x: dx, y: dy, z: dz }, this.cameraBall, 0, max, false, undefined, inRoom ? FOR_ROOMS : FOR_CAMERA);
    return hit ? hit.time_of_impact : max;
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
    for (const collider of colliders) this.physics.removeCollider(collider, false);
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

  private buildingItem(building: Building, nearby: (box: Box) => Ways): Item {
    const points = building.faces.flat();
    const xs = points.map((p) => p[0]);
    const zs = points.map((p) => p[2]);
    const box: Box = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
    let shape: RAPIER.ColliderDesc | null | undefined;
    const prepare = () => {
      if (shape !== undefined) return;
      const { vertices, indices } = wallMesh(building, nearby(box), (x, z) => this.source.terrain.heightAt(x, z));
      shape = indices.length ? RAPIER.ColliderDesc.trimesh(vertices, indices).setCollisionGroups(groups(WALL, LIGHT)) : null;
    };
    this.unprepared.push(prepare);
    return {
      minX: box[0], maxX: box[1], minZ: box[2], maxZ: box[3],
      load: () => {
        if (this.source.replaced?.includes(building.id)) return { colliders: [] };
        prepare();
        return { colliders: shape ? [this.physics.createCollider(shape)] : [] };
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
          : { colliders: [this.physics.createCollider(shapeOf(geometry, matrix, kind).setCollisionGroups(groups(kind === "wall" ? WALL : kind === "room" ? ROOM : THING, LIGHT)))] },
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
        .setCollisionGroups(groups(LIGHT, WALL | POST | THING | LIGHT | BODY | GROUND | ROOM)),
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
