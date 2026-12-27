import RAPIER from "@dimforge/rapier3d-compat";
import { readFileSync } from "node:fs";
import { beforeAll, expect, test } from "vitest";
import { terrain } from "../player/walkers.testkit";
import type { V3 } from "./build";
import { boxOf, contains, Floors, heightOf, type Plan } from "./plan";
import type { Sheet } from "./sheet";
import { Shell } from "./shell";
import { REACH, View } from "./view";

const plan: Plan = JSON.parse(readFileSync(new URL("../../../data/osm/indoor.json", import.meta.url), "utf8"));
const floors = new Floors(plan.pieces);
const EYE = 1.65;
/** Metres between the places where someone stands and looks. */
const GRID = 5;
const FAR = 400;

/** Stands in for the painted pictures, which need a browser. */
const frames = Array.from({ length: 60 }, () => [0, 0, 1, 1] as const);
const sheet = {
  posters: frames, menus: frames, vending: frames, rooms: frames, screens: frames, arrows: { left: frames[0], up: frames[0], right: frames[0] },
  exit: frames[0], frog: frames[0], mural: frames[0], name: () => ({ frame: frames[0], wide: 8 }),
} as unknown as Sheet;

beforeAll(() => RAPIER.init());

/** All around at eye height, and evenly over the floor and the ceiling. */
const looks: V3[] = [];
const toward = (heading: number, pitch: number): V3 => [Math.sin(heading) * Math.cos(pitch), Math.sin(pitch), -Math.cos(heading) * Math.cos(pitch)];
for (let k = 0; k < 360; k++) for (const pitch of [-0.026, 0, 0.035]) looks.push(toward((k * 1.0037 * Math.PI) / 180, pitch));
for (let k = 0; k < 160; k++) looks.push(toward(k * 2.39996, Math.asin(-0.95 + (1.9 * k) / 160)));

/** The rooms of one kind of device as solid surfaces, and rays through what the page draws of them. */
class Rooms {
  private readonly physics = new RAPIER.World({ x: 0, y: 0, z: 0 });
  private readonly shell: Shell;
  private readonly made = new Map<string, number | null>();
  /** Triangles of each surface; windows, skylights and doors have none and stop every ray. */
  private readonly size = new Map<number, number>();

  constructor(private readonly tier: "laptop" | "phone") {
    this.shell = new Shell(plan, floors, { ground: (x, z) => terrain.heightAt(x, z), names: new Map(), simple: tier === "phone", slush: () => 0 });
    this.shell.sheet = sheet;
    for (const { spot, wide, high } of this.shell.panes()) this.opening([spot.at(-0.05, -0.05, 0), spot.at(wide + 0.05, -0.05, 0), spot.at(wide + 0.05, high + 0.05, 0), spot.at(-0.05, high + 0.05, 0)]);
    for (const [x, y, z] of this.shell.skies()) this.opening([[x - 1.75, y, z - 1.75], [x + 1.75, y, z - 1.75], [x + 1.75, y, z + 1.75], [x - 1.75, y, z + 1.75]]);
    for (const d of plan.doors) {
      for (const deep of [0, 0.3]) this.opening(([[-1.25, 0], [1.25, 0], [1.25, 2.52], [-1.25, 2.52]] as const).map(([u, up]) => [d.x + d.az * u - d.ax * deep, d.y + up, d.z - d.ax * u - d.az * deep]));
    }
  }

  private add(position: Float32Array, index: Uint32Array): number {
    return this.physics.createCollider(RAPIER.ColliderDesc.trimesh(position, index)).handle;
  }

  private opening(corners: V3[]): void {
    this.add(new Float32Array(corners.flat()), new Uint32Array([0, 1, 2, 0, 2, 3]));
  }

  private surface(name: string, far: boolean): number | null {
    const key = name + far;
    let handle = this.made.get(key);
    if (handle !== undefined) return handle;
    const [position, index]: [number[], number[]] = [[], []];
    for (const part of this.shell.shell(name, far).values()) {
      const first = position.length / 3;
      // A thin wall has two faces in one place: a millimetre apart, the one that looks at the eye comes first.
      part.position.forEach((v, i) => position.push(v + part.normal[i]! / 1000));
      for (const i of part.index) index.push(first + i);
    }
    handle = index.length ? this.add(new Float32Array(position), new Uint32Array(index)) : null;
    if (handle !== null) this.size.set(handle, index.length / 3);
    this.made.set(key, handle);
    return handle;
  }

  /** Where someone can look out between the rooms the page draws from this spot. */
  leaks(x: number, y: number, z: number): V3[] {
    const view = new View(plan, floors, (name) => this.shell.has(name));
    const near = view.around(x, z, REACH[this.tier].shell);
    const drawn = new Set([...near.map((name) => this.surface(name, false)), ...view.inside({ x, y, z }).filter((name) => !near.includes(name)).map((name) => this.surface(name, true))]);
    this.physics.step();
    const free = ([dx, dy, dz]: V3): boolean => {
      // The back of a surface is not drawn: the ray goes on behind it.
      for (let [from, k] = [0, 0]; k < 12; k++) {
        const hit = this.physics.castRayAndGetNormal(new RAPIER.Ray({ x: x + dx * from, y: y + dy * from, z: z + dz * from }, { x: dx, y: dy, z: dz }), FAR, true,
          undefined, undefined, undefined, undefined, (c) => !this.size.has(c.handle) || drawn.has(c.handle));
        if (!hit) return true;
        const size = this.size.get(hit.collider.handle);
        if (size === undefined || hit.featureId === 0) return false;
        from += hit.timeOfImpact + 0.002;
      }
      return true;
    };
    // Something that ends half a degree farther on is a joint between two parts, not a hole.
    return looks.filter((look) => {
      if (!free(look)) return false;
      const [heading, pitch] = [Math.atan2(look[0], -look[2]), Math.asin(look[1])];
      const around = Array.from({ length: 8 }, (_, k) => toward(heading + (Math.sin(k * 0.785) * 0.0087) / Math.cos(pitch), pitch + Math.cos(k * 0.785) * 0.0087));
      return around.filter(free).length > 3;
    });
  }
}

for (const tier of ["laptop", "phone"] as const) {
  test(`from every room one sees the outside only through glass and doors, on a ${tier}`, { timeout: 240000 }, () => {
    const rooms = new Rooms(tier);
    const wrong: string[] = [];
    let spots = 0;
    for (const piece of plan.pieces) {
      // The plan leaves out a metre of wall in the library's western corner.
      if (piece.place === "TFDL" && piece.use === "library") continue;
      const [minX, maxX, minZ, maxZ] = boxOf(piece.rings[0]!);
      for (let x = Math.ceil(minX / GRID) * GRID + 0.14; x < maxX; x += GRID) {
        for (let z = Math.ceil(minZ / GRID) * GRID + 0.29; z < maxZ; z += GRID) {
          if (![[0, 0], [0.35, 0], [-0.35, 0], [0, 0.35], [0, -0.35]].every(([dx, dz]) => contains(piece.rings, x + dx!, z + dz!))) continue;
          // Someone in the doorway looks past the frame.
          if (plan.doors.some((d) => Math.hypot(d.x + d.ax * 0.5 - x, d.z + d.az * 0.5 - z) < 1.6)) continue;
          spots++;
          const floor = heightOf(piece, x, z);
          const holes = rooms.leaks(x, floor + EYE, z);
          if (holes.length) wrong.push(`${piece.place} ${piece.use ?? piece.kind} at ${x.toFixed(1)}, ${floor.toFixed(2)}, ${z.toFixed(1)}: ${holes.length} rays, one toward ${holes[0]!.map((v) => v.toFixed(3)).join(", ")}`);
        }
      }
    }
    expect(spots).toBeGreaterThan(1000);
    if (wrong.length) console.log(wrong.join("\n"));
    expect(wrong).toEqual([]);
  });
}
