import { Box3, Frustum, Matrix4, Mesh, Vector3, type BufferAttribute, type Camera, type Material } from "three/webgpu";
import { chipOnlyShape } from "../world/upload";
import { attributes } from "./geometry";
import { join, type Part } from "./parts";

/** Metres around what a camera sees that go into the list along with it, so that walking seldom writes it anew. */
const MARGIN = 15;
/** How many drawings an owner stays in the list after a camera last saw it. The shadow squares take turns, a round is 8 at most. */
const KEEP = 240;

const frustum = new Frustum();
const matrix = new Matrix4();
const eye = new Vector3();

/**
 * Many still things drawn as one mesh per material family. Each belongs to an owner
 * that can be hidden: the triangle list is then rewritten, the points stay in place.
 */
export class Pool {
  readonly meshes: Mesh[] = [];
  private readonly ranges: { owner: string; index: Uint32Array }[][] = [];
  private readonly hidden = new Set<string>();
  private stale = false;
  /** Per owner of a watched pool: the box around it, the same with a margin, the drawing that last saw it, and whether it is in the list. */
  private readonly places = new Map<string, { box: Box3; wide: Box3; seen: number; listed: boolean }>();
  private drawings = 0;
  /** Where each camera stood at its last drawing. */
  private readonly cameras = new WeakMap<Camera, Vector3>();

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
      this.meshes.push(new Mesh(chipOnlyShape(attributes(whole), ["index"]), material(family)));
    }
  }

  show(owner: string, visible: boolean): void {
    if (this.hidden.has(owner) !== visible) return;
    if (visible) this.hidden.delete(owner);
    else this.hidden.add(owner);
    this.stale = true;
  }

  /**
   * Leaves out owners that no camera has in view. Asked at every drawing with the camera it is for, so an owner is there
   * from the first drawing that needs it, also after a jump, and nobody has to know where the cameras are.
   */
  watch(owners: Map<string, Part[]>): void {
    for (const [owner, parts] of owners) {
      const box = new Box3();
      for (const { position } of parts) box.union(new Box3().setFromArray(position));
      this.places.set(owner, { box, wide: box.clone().expandByScalar(MARGIN), seen: -KEEP, listed: true });
    }
    for (const mesh of this.meshes) {
      mesh.onBeforeRender = (_renderer, _scene, camera) => {
        this.look(camera);
        this.update();
      };
    }
  }

  private look(camera: Camera): void {
    frustum.setFromProjectionMatrix(matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), camera.coordinateSystem, camera.reversedDepth);
    const now = ++this.drawings;
    // A camera that is new or has jumped makes a fresh start: what was in view before it would only be drawn for nothing.
    const last = this.cameras.get(camera);
    const jumped = !last || last.distanceTo(eye.setFromMatrixPosition(camera.matrixWorld)) > MARGIN;
    this.cameras.set(camera, (last ?? new Vector3()).setFromMatrixPosition(camera.matrixWorld));
    if (jumped) for (const place of this.places.values()) place.seen = now - KEEP;
    let missing = false;
    for (const place of this.places.values()) {
      if (!frustum.intersectsBox(place.box)) continue;
      place.seen = now;
      missing ||= !place.listed;
    }
    if (!missing && !jumped && now % KEEP !== 1) return;
    for (const place of this.places.values()) {
      // The first pictures after a jump draw several maps at once, so the margin waits until somebody walks.
      if (!jumped && frustum.intersectsBox(place.wide)) place.seen = now;
      const listed = now - place.seen < KEEP;
      this.stale ||= listed !== place.listed;
      place.listed = listed;
    }
  }

  /** Call once per frame, unless the pool is watched. Does nothing unless something was shown or hidden. */
  update(): void {
    if (!this.stale) return;
    this.stale = false;
    this.meshes.forEach((mesh, i) => {
      const { geometry } = mesh;
      const index = geometry.index as BufferAttribute;
      let at = 0;
      for (const range of this.ranges[i]!) {
        if (this.hidden.has(range.owner) || this.places.get(range.owner)?.listed === false) continue;
        (index.array as Uint32Array).set(range.index, at);
        at += range.index.length;
      }
      geometry.setDrawRange(0, at);
      // Nobody asks a hidden mesh what it has in view.
      mesh.visible = at > 0 || this.places.size > 0;
      index.clearUpdateRanges();
      index.addUpdateRange(0, at);
      index.needsUpdate = true;
    });
  }
}
