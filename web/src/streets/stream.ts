import { BufferAttribute, BufferGeometry, Mesh, Vector3, type Material } from "three/webgpu";
import type { World } from "../world/world";
import type { Look, Packed } from "./shape";

/** Metres across one chunk. */
export const CHUNK = 48;
export const chunkOf = (x: number, z: number) => `${Math.floor(x / CHUNK)},${Math.floor(z / CHUNK)}`;

export type Made = Map<Look, Packed[]>;
type Field = "position" | "normal" | "uv" | "tint" | "wear" | "glow";
const WIDTH: Record<Field, number> = { position: 3, normal: 3, uv: 2, tint: 4, wear: 4, glow: 4 };
const FIELDS = Object.keys(WIDTH) as Field[];

/** Looks that lie flat or let light through, so they cast no shadow. */
const FLAT = new Set<Look>(["kerb", "paint", "asphalt", "snow", "glass", "lamp"]);

/**
 * Everything standing on the streets, joined into one mesh per material around the camera.
 * Chunks are built a few at a time: detailed close by, simple further out.
 */
export class Stream {
  private readonly meshes = new Map<Look, Mesh>();
  private readonly made = new Map<string, Made>();
  private shown = "";
  private readonly eye = new Vector3();
  private readonly near: number;
  private readonly far: number;

  /** `make` returns what one chunk ("col,row") holds. */
  constructor(private readonly world: World, private readonly make: (chunk: string, near: boolean) => Made) {
    [this.near, this.far] = world.tier === "phone" ? [22, 110] : [50, 280];
  }

  /** Chunks to show from here, nearest first; a name ending in "+" is detailed. */
  private wanted(): string[] {
    this.world.camera.getWorldPosition(this.eye);
    const { x, z } = this.eye;
    const up = Math.max(this.eye.y - this.world.terrain.heightAt(x, z) - 4, 0);
    const span = Math.ceil(this.far / CHUNK);
    const [c0, r0] = [Math.floor(x / CHUNK), Math.floor(z / CHUNK)];
    const out: [number, string][] = [];
    for (let r = r0 - span; r <= r0 + span; r++) {
      for (let c = c0 - span; c <= c0 + span; c++) {
        const away = Math.hypot(Math.max(c * CHUNK - x, 0, x - (c + 1) * CHUNK), Math.max(r * CHUNK - z, 0, z - (r + 1) * CHUNK), up);
        if (away < this.far) out.push([away, `${c},${r}${away < this.near ? "+" : ""}`]);
      }
    }
    return out.sort((a, b) => a[0] - b[0]).map(([, name]) => name);
  }

  /** Builds missing chunks for about `budget` milliseconds. */
  update(budget: number): void {
    const wanted = this.wanted();
    const start = performance.now();
    let missing = 0;
    for (const name of wanted) {
      if (this.made.has(name)) continue;
      if (performance.now() - start < budget) this.made.set(name, this.make(name.replace("+", ""), name.endsWith("+")));
      else missing++;
    }
    // Joining takes a few milliseconds, so it waits until everything close is there.
    if (missing && this.shown) return;
    const ready = wanted.filter((name) => this.made.has(name));
    const now = ready.join(" ");
    if (now === this.shown) return;
    this.shown = now;
    this.join(ready);
    if (this.made.size > 420) {
      const keep = new Set(wanted);
      for (const name of this.made.keys()) if (!keep.has(name)) this.made.delete(name);
    }
  }

  private join(names: string[]): void {
    const parts = new Map<Look, Packed[]>();
    for (const name of names) {
      for (const [look, list] of this.made.get(name)!) {
        const all = parts.get(look);
        if (all) all.push(...list);
        else parts.set(look, [...list]);
      }
    }
    for (const [look, mesh] of this.meshes) if (!parts.has(look)) mesh.visible = false;
    for (const [look, list] of parts) {
      const points = list.reduce((sum, p) => sum + p.position.length / 3, 0);
      const corners = list.reduce((sum, p) => sum + p.index.length, 0);
      const mesh = this.meshFor(look, points, corners);
      const { geometry } = mesh;
      const index = geometry.index!;
      const target = index.array as Uint32Array;
      let v = 0;
      let i = 0;
      for (const p of list) {
        for (const field of FIELDS) {
          const name = slot(look, field);
          if (name) (geometry.getAttribute(name) as BufferAttribute).array.set(p[field], v * WIDTH[field]);
        }
        for (let k = 0; k < p.index.length; k++) target[i++] = p.index[k]! + v;
        v += p.position.length / 3;
      }
      for (const attribute of Object.values(geometry.attributes)) (attribute as BufferAttribute).needsUpdate = true;
      index.needsUpdate = true;
      geometry.setDrawRange(0, corners);
      mesh.visible = corners > 0;
    }
  }

  private meshFor(look: Look, points: number, corners: number): Mesh {
    let mesh = this.meshes.get(look);
    if (!mesh) {
      mesh = new Mesh(new BufferGeometry(), this.material(look));
      mesh.name = `streets ${look}`;
      mesh.frustumCulled = false;
      mesh.matrixAutoUpdate = false;
      mesh.receiveShadow = true;
      mesh.castShadow = !FLAT.has(look);
      this.meshes.set(look, mesh);
      this.world.scene.add(mesh);
    }
    const old = mesh.geometry;
    if (!old.index || old.index.count < corners || old.getAttribute("position").count < points) {
      const fresh = new BufferGeometry();
      const room = Math.ceil(points * 1.35);
      for (const field of FIELDS) {
        const name = slot(look, field);
        if (!name) continue;
        const bytes = field === "tint" || field === "wear" || field === "glow";
        fresh.setAttribute(name, new BufferAttribute(bytes ? new Uint8Array(room * 4) : new Float32Array(room * WIDTH[field]), WIDTH[field], bytes));
      }
      fresh.setIndex(new BufferAttribute(new Uint32Array(Math.ceil(corners * 1.35)), 1));
      mesh.geometry = fresh;
      old.dispose();
    }
    return mesh;
  }

  private material(look: Look): Material {
    if (look === "tinted" || look === "snow") return this.world.material(look);
    return this.world.material(`${look === "kerb" ? "concrete" : look}#vertex`);
  }
}

/** Name of a field in the mesh, or "" when the material does not read it. */
function slot(look: Look, field: Field): string {
  if (look === "tinted") return field === "wear" ? "finish" : field;
  return field === "wear" ? "color" : field === "glow" ? "" : field;
}

/** A single thing as a mesh of its own. */
export function looseMesh(part: Packed, material: Material): Mesh {
  const geometry = new BufferGeometry();
  for (const field of FIELDS) geometry.setAttribute(slot("tinted", field), new BufferAttribute(part[field], WIDTH[field], part[field] instanceof Uint8Array));
  geometry.setIndex(new BufferAttribute(part.index, 1));
  const mesh = new Mesh(geometry, material);
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}
