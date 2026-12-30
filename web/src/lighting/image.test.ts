import { Color, Group, Mesh, PerspectiveCamera, Scene, type RenderTarget, type WebGPURenderer } from "three/webgpu";
import { expect, test } from "vitest";
import { Image } from "./image";

/** Notes for which picture things are made ready. */
function listener() {
  let target: RenderTarget | null = null;
  const seen: { things: string[]; target: RenderTarget | null; depth: boolean }[] = [];
  const renderer = {
    // As the app makes it: the canvas itself has no depth.
    depth: false,
    getRenderTarget: () => target,
    setRenderTarget: (to: RenderTarget | null) => void (target = to),
    getClearColor: (to: Color) => to,
    compileAsync: async (group: Group) => void seen.push({ things: group.children.map((o) => o.name), target, depth: renderer.depth }),
  };
  const rest = new Proxy(renderer, { get: (own, name) => (own as Record<string | symbol, unknown>)[name] ?? (() => null), set: (own, name, value) => name !== "depth" || Reflect.set(own, name, value) });
  return { renderer: rest as unknown as WebGPURenderer, seen };
}

test("things are made ready for the picture they are drawn into", async () => {
  const [tree, snow] = [new Mesh(), new Mesh()];
  tree.name = "tree";
  snow.name = "snow";
  snow.userData["weather"] = true;
  for (const temporal of [true, false]) {
    const { renderer, seen } = listener();
    const image = new Image({ temporal, occlusion: false, bloom: false, beams: null, mist: null, crossed: null, reversed: true });
    await image.prepare(renderer, new Scene(), new PerspectiveCamera(), [tree, snow]);
    // Only smoothing over time needs falling snow in a picture of its own.
    expect(seen.map(({ things }) => things)).toEqual(temporal ? [["tree"], ["snow"]] : [["tree", "snow"]]);
    expect(seen.map(({ target }) => target?.samples)).toEqual(temporal ? [0, 0] : [4]);
    // Built without depth, everything would be built a second time in the frame that first shows it.
    expect(seen.every(({ depth }) => depth)).toBe(true);
    expect(renderer.depth).toBe(false);
  }
});
