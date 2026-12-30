import type { InstancedMesh, Light, Material, Mesh, Object3D, Scene } from "three/webgpu";

/** How many things are handed over at once. Few, so that a countdown can stop the work between two of them. */
const BATCH = 4;
/** Frames between two looks for new things. */
const PAUSE = 10;

/** Buffers a drawing may read. Copies need two more than their shape: where each is, and where it was a frame ago. */
const BUFFERS = 8;

/** Things of one kind share what takes long to build: the surface, for corners that carry the same data. */
function kind(mesh: Mesh): string {
  const { geometry, castShadow, receiveShadow, layers } = mesh;
  const corners = Object.keys(geometry.attributes).sort().map((name) => {
    const { array, itemSize, normalized } = geometry.attributes[name]!;
    return `${name} ${array?.constructor.name} ${itemSize} ${normalized}`;
  });
  // three.js writes the greatest number of copies into the shader.
  const { instanceMatrix, instanceColor } = mesh as InstancedMesh;
  const many = instanceMatrix ? `${instanceMatrix.count} ${!!instanceColor}` : "one";
  // With too many buffers for that, it writes a shader for each set of copies, which no other can use.
  const own = instanceMatrix && corners.length + (instanceColor ? 3 : 2) > BUFFERS ? mesh.uuid : "";
  return [[mesh.material].flat().map((m: Material) => m.uuid), corners, !!geometry.index, many, own, castShadow, receiveShadow, layers.mask].join();
}

/** Whether there is something to draw. Some modules keep an empty mesh until they know its shape. */
const filled = ({ geometry }: Mesh): boolean => !!geometry.attributes["position"]?.count && geometry.index?.count !== 0;

export interface Passes {
  /** Builds what the picture needs to show these things, between frames. */
  colour: (things: Object3D[]) => Promise<void>;
  /** Builds what their shadows need, for a few milliseconds. Gives back those it did not reach. */
  shadow: (things: Object3D[]) => Object3D[];
}

/**
 * Gets things ready for the graphics chip before anybody sees them. Building a surface, its pipeline and its textures
 * takes 10 to 300 ms, and three.js does it in the very frame in which a thing is first drawn.
 */
export class Ahead {
  private readonly met = new WeakSet<Object3D>();
  private readonly kinds = new Set<string>();
  /** Surfaces in use, whose textures are loaded. */
  private readonly loaded = new WeakSet<Material | Material[]>();
  private waiting: Object3D[] = [];
  private casting: Object3D[] = [];
  private promises: { things: Set<Object3D>; done: () => void }[] = [];
  private busy = false;
  private started = false;
  private count = 0;

  /** `near` says whether a thing may be seen soon. Others are left alone if they need new textures, to save the memory of small devices. */
  constructor(private readonly passes: Passes, private readonly near: (thing: Mesh) => boolean) {}

  /** Call once per frame, after the first pictures are on screen. */
  update(scene: Scene): void {
    this.started = true;
    if (this.count++ % PAUSE === 0) this.waiting.push(...this.pick(scene));
    if (this.casting.length) {
      const left = new Set(this.passes.shadow(this.casting));
      // What is never drawn would keep everything behind it waiting for ever.
      if (left.size === this.casting.length) left.clear();
      this.finish(this.casting.filter((thing) => !left.has(thing)));
      this.casting = [...left];
    } else if (!this.busy && this.waiting.length) void this.next(this.waiting.splice(0, BATCH));
  }

  /** Resolves when a thing can be shown without holding up a frame. It need not be in the scene yet. */
  prepare(thing: Object3D): Promise<void> {
    // Behind the loading screen nobody has to wait. The whole scene is asked for last, and built many things at a time.
    if (!this.started) return (thing as Scene).isScene ? this.all(thing as Scene) : Promise.resolve();
    const things = this.fresh(thing);
    if (!things.length) return Promise.resolve();
    for (const each of things) {
      this.met.add(each);
      this.loaded.add(each.material);
      this.kinds.add(kind(each));
    }
    this.waiting.unshift(...things);
    return new Promise((done) => this.promises.push({ things: new Set(things), done }));
  }

  private async all(scene: Scene): Promise<void> {
    scene.updateMatrixWorld();
    const things = this.pick(scene);
    // Whatever fails here is built when it is drawn, where three.js reports it.
    await this.passes.colour(things).catch(() => {});
    this.casting.push(...things);
  }

  /** One of each kind that is new and near. */
  private pick(scene: Scene): Mesh[] {
    return this.fresh(scene).filter((thing) => {
      if (!this.near(thing) && !this.loaded.has(thing.material)) return false;
      this.met.add(thing);
      this.loaded.add(thing.material);
      const its = kind(thing);
      if (this.kinds.has(its)) return false;
      this.kinds.add(its);
      return true;
    });
  }

  private fresh(root: Object3D): Mesh[] {
    const found: Mesh[] = [];
    root.traverse((thing) => { if ((thing as Mesh).isMesh && !this.met.has(thing) && filled(thing as Mesh)) found.push(thing as Mesh); });
    return found;
  }

  private async next(things: Object3D[]): Promise<void> {
    this.busy = true;
    // A thing that cannot be built now fails again when it is drawn, where three.js reports it.
    await this.passes.colour(things).catch(() => {});
    this.casting.push(...things);
    this.busy = false;
  }

  private finish(things: Object3D[]): void {
    this.promises = this.promises.filter(({ things: open, done }) => {
      for (const thing of things) open.delete(thing);
      if (!open.size) done();
      return open.size > 0;
    });
  }
}

/**
 * Leaves only these things and the lights under `root`, all in view for as long as `use` runs. three.js picks what to
 * build in the same way as what to draw, so it would skip whatever is hidden or behind the camera.
 */
export function shown(things: Object3D[], root: Object3D, use: () => void): void {
  const { children } = root;
  root.children = [...children.filter((o) => (o as Light).isLight), ...things];
  const before = things.map(({ visible, frustumCulled, children }) => ({ visible, frustumCulled, children }));
  for (const thing of things) Object.assign(thing, { visible: true, frustumCulled: false, children: [] });
  try {
    use();
  } finally {
    root.children = children;
    things.forEach((thing, i) => Object.assign(thing, before[i]));
  }
}
