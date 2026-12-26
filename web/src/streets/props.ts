import { BoxGeometry, Matrix4, Mesh, MeshBasicMaterial, Quaternion, Vector3 } from "three/webgpu";
import { seeded } from "../world/random";
import type { World } from "../world/world";
import { KINDS as FURNITURE, type Kind, type Thing } from "./furniture";
import type { Heights } from "./heights";
import { pack, Shape } from "./shape";
import { SIGN_KINDS } from "./signs";
import { chunkOf, looseMesh, type Made } from "./stream";

const KINDS: Record<string, Kind> = { ...FURNITURE, ...SIGN_KINDS };
const UP = new Vector3(0, 1, 0);

/** Everything placed on its own spot: lamps, seats, bins, signs. */
export class Props {
  private readonly chunks = new Map<string, Thing[]>();
  private readonly models = new Map<string, Shape>();
  private readonly place = new Matrix4();
  private readonly at = new Vector3();
  private readonly lean = new Matrix4();
  private readonly tilt = new Quaternion();

  constructor(private readonly things: Thing[], private readonly heights: Heights) {
    for (const thing of things) {
      const name = chunkOf(thing.x, thing.z);
      const list = this.chunks.get(name);
      if (list) list.push(thing);
      else this.chunks.set(name, [thing]);
    }
  }

  build(chunk: string, near: boolean, into: Made): void {
    for (const thing of this.chunks.get(chunk) ?? []) {
      const kind = KINDS[thing.k];
      if (!kind || kind.push) continue;
      const y = near ? this.heights.heightAt(thing.x, thing.z) : this.heights.base(thing.x, thing.z);
      this.place.makeRotationY(turn(thing.h));
      if (kind.flat) {
        if (!near) continue;
        const h = (dx: number, dz: number) => this.heights.heightAt(thing.x + dx, thing.z + dz);
        this.at.set(h(-0.3, 0) - h(0.3, 0), 0.6, h(0, -0.3) - h(0, 0.3)).normalize();
        this.place.premultiply(this.lean.makeRotationFromQuaternion(this.tilt.setFromUnitVectors(UP, this.at)));
      }
      this.place.setPosition(this.at.set(thing.x, y, thing.z));
      for (const [look, packed] of pack(this.model(thing, near), this.place)) {
        const list = into.get(look);
        if (list) list.push(packed);
        else into.set(look, [packed]);
      }
    }
  }

  /** Things that look alike share one model; a few versions of each keep rows from looking copied. */
  private model(thing: Thing, near: boolean): Shape {
    const version = Math.abs(Math.floor(thing.x * 7.3 + thing.z * 3.1)) % 5;
    const name = [thing.k, near, version, thing.n, thing.t, thing.c].join("|");
    let shape = this.models.get(name);
    if (!shape) {
      if (this.models.size > 400) this.models.clear();
      shape = new Shape(near, seeded(version * 977 + thing.k.length * 31 + (thing.t?.length ?? 0)));
      KINDS[thing.k]!.make(shape, thing);
      this.models.set(name, shape);
    }
    return shape;
  }

  /** Things people can knock over are meshes of their own, so that the player module can move them. */
  private loose(world: World, thing: Thing, mass: number, y: number, angle: number): void {
    const mesh = looseMesh(pack(this.model(thing, true), new Matrix4()).get("tinted")!, world.material("tinted"));
    mesh.position.set(thing.x, y, thing.z);
    mesh.rotation.y = angle;
    mesh.updateMatrixWorld();
    mesh.userData = { collider: "push", mass };
    world.scene.add(mesh);
    world.solids.push(mesh);
  }

  /** Tells the other modules about light and obstacles. */
  register(world: World): void {
    const unseen = new MeshBasicMaterial({ visible: false });
    for (const thing of this.things) {
      const kind = KINDS[thing.k];
      if (!kind) continue;
      const y = this.heights.base(thing.x, thing.z);
      const angle = turn(thing.h);
      if (kind.light) {
        const { colour, out } = kind.light;
        world.lamps.push({ x: thing.x + Math.sin(angle) * out, y: y + (thing.n ?? 4.5) - 0.02, z: thing.z + Math.cos(angle) * out, colour });
      }
      if (kind.post) world.posts.push([thing.x, thing.z, kind.post]);
      if (kind.push) this.loose(world, thing, kind.push, y, angle);
      else if (kind.box) {
        const [w, h, d] = kind.box;
        const solid = new Mesh(new BoxGeometry(w, h, d), unseen);
        solid.position.set(thing.x, y + h / 2, thing.z);
        solid.rotation.y = angle;
        solid.updateMatrixWorld();
        solid.userData.collider = "box";
        world.solids.push(solid);
      }
    }
  }
}

/** Compass degrees to a turn around y for models that face +z. */
const turn = (heading: number) => Math.PI - (heading * Math.PI) / 180;
