import { Mesh, type BufferAttribute, type Material } from "three/webgpu";
import { attributes } from "./geometry";
import { join, type Part } from "./parts";

/**
 * Many still things drawn as one mesh per material family. Each belongs to an owner
 * that can be hidden: the triangle list is then rewritten, the points stay in place.
 */
export class Pool {
  readonly meshes: Mesh[] = [];
  private readonly ranges: { owner: string; index: Uint32Array }[][] = [];
  private readonly hidden = new Set<string>();
  private stale = false;

  constructor(owners: Map<string, Part[]>, material: (family: string) => Material) {
    const families = new Map<string, { owner: string; part: Part }[]>();
    for (const [owner, parts] of owners) {
      for (const part of parts) {
        const same = families.get(part.family);
        if (same) same.push({ owner, part });
        else families.set(part.family, [{ owner, part }]);
      }
    }
    for (const [family, pieces] of families) {
      const whole = join(pieces.map((p) => p.part))[0]!;
      let at = 0;
      this.ranges.push(pieces.map(({ owner, part }) => ({ owner, index: whole.index.slice(at, (at += part.index.length)) })));
      this.meshes.push(new Mesh(attributes(whole), material(family)));
    }
  }

  show(owner: string, visible: boolean): void {
    if (this.hidden.has(owner) !== visible) return;
    if (visible) this.hidden.delete(owner);
    else this.hidden.add(owner);
    this.stale = true;
  }

  /** Call once per frame. Does nothing unless something was shown or hidden. */
  update(): void {
    if (!this.stale) return;
    this.stale = false;
    this.meshes.forEach((mesh, i) => {
      const { geometry } = mesh;
      const index = geometry.index as BufferAttribute;
      let at = 0;
      for (const range of this.ranges[i]!) {
        if (this.hidden.has(range.owner)) continue;
        (index.array as Uint32Array).set(range.index, at);
        at += range.index.length;
      }
      geometry.setDrawRange(0, at);
      mesh.visible = at > 0;
      index.needsUpdate = true;
    });
  }
}
