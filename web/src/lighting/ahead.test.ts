import { BoxGeometry, BufferAttribute, BufferGeometry, Group, InstancedMesh, Mesh, MeshBasicNodeMaterial, Scene, type Object3D } from "three/webgpu";
import { expect, test } from "vitest";
import { Ahead, shown } from "./ahead";

/** A thing with a surface of its own. */
const thing = () => new Mesh(new BoxGeometry(), new MeshBasicNodeMaterial());

/** An `Ahead` that notes what it builds. Shadows take one thing per frame. */
function make(near = (_: Object3D) => true) {
  const colour: Object3D[] = [];
  const shadow: Object3D[] = [];
  const ahead = new Ahead({
    colour: async (things) => void colour.push(...things),
    shadow: ([first, ...rest]) => { shadow.push(first!); return rest; },
  }, near);
  const scene = new Scene();
  const run = async (frames: number) => { for (let i = 0; i < frames; i++) { ahead.update(scene); await Promise.resolve(); await Promise.resolve(); } };
  return { ahead, scene, colour, shadow, run };
}

test("everything in the scene is made ready once, hidden things too", async () => {
  const { scene, colour, shadow, run } = make();
  const things = Array.from({ length: 9 }, thing);
  things[3]!.visible = false;
  scene.add(...things.slice(0, 8));
  scene.children[0]!.add(things[8]!);
  await run(60);
  expect(new Set(colour)).toEqual(new Set(things));
  expect(colour).toHaveLength(9);
  expect(shadow).toHaveLength(9);
  scene.add(thing());
  await run(30);
  expect(colour).toHaveLength(10);
});

test("one of a kind is enough, and empty shapes wait until they are filled", async () => {
  const { ahead, scene, colour, run } = make();
  const first = thing();
  const same = new Mesh(new BoxGeometry(2, 2, 2), first.material);
  const other = new Mesh(new BoxGeometry().deleteAttribute("uv"), first.material);
  const empty = new Mesh(new BufferGeometry(), new MeshBasicNodeMaterial());
  scene.add(first, same, other, empty);
  await run(40);
  expect(colour).toEqual([first, other]);
  empty.geometry = new BoxGeometry();
  await run(40);
  expect(colour).toEqual([first, other, empty]);
  // Whoever asks is about to show the thing, so then its corners are loaded too.
  void ahead.prepare(new Mesh(new BoxGeometry(3, 3, 3), first.material));
  await run(40);
  expect(colour).toHaveLength(4);
});

test("copies of a shape with many numbers per corner are made ready one by one", async () => {
  const { scene, colour, run } = make();
  const material = new MeshBasicNodeMaterial();
  const copies = (extra: number) => {
    const shape = new BoxGeometry();
    for (let i = 0; i < extra; i++) shape.setAttribute(`extra${i}`, new BufferAttribute(new Float32Array(24), 1));
    return new InstancedMesh(shape, material, 5);
  };
  // three.js shares one shader between such things only while no more than eight buffers are needed, with two for the places.
  const [few, alike, many, more] = [copies(3), copies(3), copies(4), copies(4)] as const;
  scene.add(few, alike, many, more);
  await run(60);
  expect(colour).toEqual([few, many, more]);
});

test("a thing that is far away waits until it is near", async () => {
  let close = false;
  const { scene, colour, run } = make(() => close);
  const first = thing();
  scene.add(first);
  await run(30);
  expect(colour).toHaveLength(0);
  close = true;
  await run(30);
  expect(colour).toHaveLength(1);
  // Its surface is there now, so another shape with it costs a small device no texture.
  close = false;
  scene.add(new Mesh(new BoxGeometry().deleteAttribute("uv"), first.material), thing());
  await run(30);
  expect(colour).toHaveLength(2);
});

test("asking for a thing puts it first and says when it is done", async () => {
  const { ahead, scene, colour, run } = make();
  await ahead.prepare(thing()); // Behind the loading screen nobody has to wait.
  expect(colour).toHaveLength(0);
  scene.add(...Array.from({ length: 40 }, thing));
  await run(2);
  const room = new Group().add(thing(), thing());
  let done = false;
  void ahead.prepare(room).then(() => (done = true));
  const before = colour.length;
  await run(3);
  expect(done).toBe(false);
  await run(12);
  expect(done).toBe(true);
  expect(colour.indexOf(room.children[0]!)).toBeLessThan(before + 4);
  // Asked again, there is nothing left to do.
  await ahead.prepare(room);
});

test("behind the loading screen one of each kind is built in one go", async () => {
  const { ahead, scene, colour, shadow, run } = make((thing) => thing.name !== "far");
  const [first, far, late] = [thing(), thing(), thing()];
  far.name = "far";
  scene.add(first, new Mesh(new BoxGeometry(2, 2, 2), first.material), ...Array.from({ length: 20 }, thing), far);
  await ahead.prepare(scene);
  expect(colour).toHaveLength(21);
  expect(colour).not.toContain(far);
  // Their shadows follow, and nothing is built twice.
  scene.add(late);
  await run(40);
  expect(colour).toHaveLength(22);
  expect(shadow).toHaveLength(22);
});

test("a thing that never casts its shadow does not hold up the others", async () => {
  const colour: Object3D[] = [];
  const stuck = thing();
  const ahead = new Ahead({
    colour: async (things) => void colour.push(...things),
    shadow: (things) => things.filter((o) => o === stuck),
  }, () => true);
  const scene = new Scene();
  scene.add(...Array.from({ length: 11 }, thing));
  ahead.update(scene);
  let done = false;
  void ahead.prepare(stuck).then(() => (done = true));
  for (let i = 0; i < 40; i++) { ahead.update(scene); await Promise.resolve(); await Promise.resolve(); }
  expect(colour).toHaveLength(12);
  expect(done).toBe(true);
});

test("things go back to how they were, even when drawing fails", () => {
  const scene = new Scene();
  const [hidden, other, child] = [new Mesh(), new Mesh(), new Mesh()];
  hidden.visible = false;
  hidden.add(child);
  scene.add(hidden, other);
  const { children } = scene;
  expect(() => shown([hidden], scene, () => {
    expect(scene.children).toEqual([hidden]);
    expect([hidden.visible, hidden.frustumCulled, hidden.children.length]).toEqual([true, false, 0]);
    throw new Error("no");
  })).toThrow("no");
  expect(scene.children).toBe(children);
  expect([hidden.visible, hidden.frustumCulled]).toEqual([false, true]);
  expect(hidden.children).toEqual([child]);
});
