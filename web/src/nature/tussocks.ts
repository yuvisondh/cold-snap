import { BufferAttribute, InstancedBufferAttribute, InstancedBufferGeometry, Mesh } from "three/webgpu";
import {
  attribute, cos, float, Fn, fract, int, length, max, min, normalize, normalLocal, select, sin, smoothstep, time, varyingProperty, vec2, vec3, vec4, vertexIndex,
} from "three/tsl";
import type { SurfaceMaterial } from "../materials";
import { seeded } from "../world/random";
import { shared } from "../world/shared";
import type { World } from "../world/world";
import type { Planted } from "./areas";
import { airy, settle, viewer, type F, type V2, type V3, type V4 } from "./plants";

const CELL = 8;
/** `from`: where the single blades of grass.ts begin to shrink. Beyond `full` fewer and wider tussocks stand in. */
const LIMITS = {
  laptop: { from: 19, full: 26, reach: 85, room: 6000, blades: 7 },
  phone: { from: 7, full: 10, reach: 42, room: 1800, blades: 6 },
};

/** Prairie grass further away than single blades reach: a fan of broad blades per tussock. */
export class Tussocks {
  readonly mesh: Mesh;
  private readonly geometry = new InstancedBufferGeometry();
  private readonly spots: InstancedBufferAttribute;
  private readonly cells = new Map<string, Float32Array>();
  private at = "";

  constructor(private readonly world: World, private readonly planted: Planted) {
    const { room, blades } = LIMITS[world.tier];
    this.geometry.setIndex(Array.from({ length: blades * 3 }, (_, i) => i));
    const blank = new BufferAttribute(new Float32Array(blades * 9), 3);
    this.geometry.setAttribute("position", blank);
    this.geometry.setAttribute("normal", blank);
    this.spots = new InstancedBufferAttribute(new Float32Array(room * 4), 4);
    this.geometry.setAttribute("spot", this.spots);
    this.geometry.instanceCount = 0;
    const parts = fan(LIMITS[world.tier]);
    const material = airy(world, (world.material("grass") as SurfaceMaterial).with(parts), 0.4);
    material.positionNode = parts.position;
    this.mesh = new Mesh(this.geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.mesh.visible = false;
    this.mesh.name = "tussocks";
  }

  update(): void {
    const { full, reach, room } = LIMITS[this.world.tier];
    const eye = viewer.value;
    const key = `${Math.floor(eye.x / 4)},${Math.floor(eye.y / 4)},${Math.floor(eye.z / 4)}`;
    if (key === this.at) return;
    this.at = key;
    let count = 0;
    const spots = this.spots.array as Float32Array;
    for (const [n, { bounds }] of this.planted.prairie.entries()) {
      if (Math.hypot(Math.max(bounds.x0 - eye.x, eye.x - bounds.x1, 0), Math.max(bounds.z0 - eye.z, eye.z - bounds.z1, 0)) > reach) continue;
      for (let i = Math.floor(bounds.x0 / CELL); i * CELL < bounds.x1; i++) {
        for (let j = Math.floor(bounds.z0 / CELL); j * CELL < bounds.z1; j++) {
          const [x, z] = [(i + 0.5) * CELL, (j + 0.5) * CELL];
          const away = Math.hypot(x - eye.x, z - eye.z, eye.y - this.world.terrain.heightAt(x, z)) - CELL * 0.7;
          if (away > reach) continue;
          const name = `${n},${i},${j}`;
          let cell = this.cells.get(name);
          if (!cell) this.cells.set(name, (cell = this.scatter(n, i, j)));
          // The first ones of a cell are as evenly spread as all of them.
          const share = Math.min(1, (full / Math.max(away, 1)) ** 1.7);
          for (let k = 0; k < cell.length * share && count < room; k += 4) spots.set(cell.subarray(k, k + 4), count++ * 4);
        }
      }
    }
    this.geometry.instanceCount = count;
    this.mesh.visible = count > 0;
    this.spots.clearUpdateRanges();
    this.spots.addUpdateRange(0, count * 4);
    this.spots.needsUpdate = count > 0;
  }

  /** x, y, z and a random number for every tussock of one lawn in one cell. */
  private scatter(n: number, i: number, j: number): Float32Array {
    const random = seeded(i * 7919 + j * 104729 + 5);
    const lawn = this.planted.prairie[n]!;
    const out: number[] = [];
    for (let k = 0; k < (CELL / 0.4) ** 2; k++) {
      const [x, z] = [(i + random()) * CELL, (j + random()) * CELL];
      const luck = random();
      if (lawn.depth(x, z) > 0.95) out.push(x, this.world.terrain.heightAt(x, z), z, luck);
    }
    return Float32Array.from(out);
  }
}

function fan({ blades, from, full, reach }: (typeof LIMITS)["laptop"]): { position: V3; uv: V2; wear: V4; dry: F } {
  const spot = attribute<"vec4">("spot", "vec4");
  const uv = varyingProperty("vec2", "vTussockUv");
  const wear = varyingProperty("vec4", "vTussockWear");
  const position = Fn(() => {
    const blade = float(int(vertexIndex).div(3));
    const corner = int(vertexIndex).mod(3);
    const luck = fract(blade.mul(0.618034).add(spot.w.mul(7.7))).toVar();
    const root = spot.xyz;
    const eye = viewer.sub(root).toVar();
    const away = length(eye).toVar();
    const size = smoothstep(from, full, away).mul(smoothstep(reach, reach * 0.8, away));
    // Broader where fewer stand, so the lawn stays as full.
    const stand = max(away.div(full), 1).pow(0.8).toVar();
    const turn = blade.div(blades).add(spot.w).mul(6.2832).add(luck).toVar();
    const lean = vec3(cos(turn), 0, sin(turn));
    const tall = luck.mul(0.22).add(0.3).mul(spot.w.mul(0.4).add(0.8)).mul(shared.leaves.mul(0.22).add(0.78)).mul(size).toVar();
    const t = select(corner.lessThan(2), float(0), float(1));
    const edge = select(corner.equal(2), float(0), float(corner).mul(2).sub(1));
    const side = normalize(vec3(eye.z.negate(), 0, eye.x.add(0.0001)));
    const speed = min(length(shared.wind), 15);
    const gust = sin(time.mul(1.9).sub(root.x.mul(shared.wind.x).add(root.z.mul(shared.wind.y)).mul(0.11)).add(luck)).mul(0.5).add(0.6);
    const blow = shared.wind.div(max(length(shared.wind), 0.01)).mul(speed).mul(gust).mul(0.035);
    normalLocal.assign(normalize(vec3(0, 0.75, 0).add(normalize(eye).mul(0.45))));
    uv.assign(vec2(edge, t));
    wear.assign(vec4(1, 0, 0, luck.mul(0.7).add(0.3)));
    const p = root.add(lean.mul(float(0.05).add(t.mul(tall).mul(0.55)).mul(stand))).add(vec3(0, t.mul(tall).sub(0.02), 0))
      .add(vec3(blow.x, 0, blow.y).mul(t.mul(tall))).add(side.mul(edge.mul(0.045).mul(stand).mul(size)));
    return settle(select(tall.greaterThan(max(shared.snowDepth.mul(0.8), 0.02)), p, vec3(0, -1e4, 0)));
  })();
  return { position, uv, wear, dry: shared.straw as unknown as F };
}
