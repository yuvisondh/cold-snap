import { Matrix4, Quaternion, Vector3 } from "three";
import { seeded } from "../world/random";
import type { World } from "../world/world";
import type { Block } from "./blocks";
import { KINDS as FURNITURE, type Kind, type Thing } from "./furniture";
import type { Heights } from "./heights";
import { chunkOf, pack, Shape, type Look, type Packed } from "./shape";
import { SIGN_KINDS } from "./signs";

const KINDS: Record<string, Kind> = { ...FURNITURE, ...SIGN_KINDS };
const UP = new Vector3(0, 1, 0);

/** Everything placed on its own spot: lamps, seats, bins, signs. */
export class Props {
  private readonly chunks = new Map<string, Thing[]>();
  private readonly models = new Map<string, Shape>();
  private readonly spot = new Matrix4();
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

  build(chunk: string, near: boolean, into: Map<Look, Packed[]>): void {
    this.place(this.chunks.get(chunk) ?? [], near, into);
  }

  place(things: Thing[], near: boolean, into: Map<Look, Packed[]>): void {
    for (const thing of things) {
      const kind = KINDS[thing.k];
      if (!kind || kind.push) continue;
      const y = near ? this.heights.heightAt(thing.x, thing.z) : this.heights.base(thing.x, thing.z);
      this.spot.makeRotationY(turn(thing.h));
      if (kind.flat) {
        if (!near) continue;
        const h = (dx: number, dz: number) => this.heights.heightAt(thing.x + dx, thing.z + dz);
        this.at.set(h(-0.3, 0) - h(0.3, 0), 0.6, h(0, -0.3) - h(0, 0.3)).normalize();
        this.spot.premultiply(this.lean.makeRotationFromQuaternion(this.tilt.setFromUnitVectors(UP, this.at)));
      }
      this.spot.setPosition(this.at.set(thing.x, y, thing.z));
      for (const [look, packed] of pack(this.model(thing, near), this.spot)) {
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

  /** What the other modules need to know: light, obstacles, and light things people can knock over. */
  plan(): { lamps: World["lamps"]; posts: World["posts"]; blocks: Block[]; loose: { part: Packed; mass: number; places: [number, number, number, number][] }[] } {
    const lamps: World["lamps"] = [];
    const posts: World["posts"] = [];
    const blocks: Block[] = [];
    const loose = new Map<string, { part: Packed; mass: number; places: [number, number, number, number][] }>();
    for (const thing of this.things) {
      const kind = KINDS[thing.k];
      if (!kind) continue;
      const y = this.heights.base(thing.x, thing.z);
      const angle = turn(thing.h);
      if (kind.light) {
        const { colour, out } = kind.light;
        lamps.push({ x: thing.x + Math.sin(angle) * out, y: y + (thing.n ?? 4.5) - 0.02, z: thing.z + Math.cos(angle) * out, colour });
      }
      if (kind.post) posts.push([thing.x, thing.z, kind.post]);
      if (kind.push) {
        const known = loose.get(thing.k) ?? { part: pack(this.model(thing, true), new Matrix4()).get("tinted")!, mass: kind.push, places: [] };
        loose.set(thing.k, known);
        known.places.push([thing.x, y, thing.z, angle]);
      } else if (kind.box) {
        const [w, h, d] = kind.box;
        blocks.push([thing.x, y + h / 2, thing.z, w, h, d, angle]);
      }
    }
    return { lamps, posts, blocks, loose: [...loose.values()] };
  }
}

/** Compass degrees to a turn around y for models that face +z. */
const turn = (heading: number) => Math.PI - (heading * Math.PI) / 180;
