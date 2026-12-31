import {
  DataArrayTexture, DataTexture, LinearFilter, LinearMipmapLinearFilter, NearestFilter, RedFormat, RepeatWrapping, RGBAFormat, type TextureNode, type WebGPURenderer,
} from "three/webgpu";
import { texture } from "three/tsl";
import { chipOnly } from "../world/upload";
import { later } from "./later";
import type { Picture } from "./maps";
import { LAYERS } from "./textures";
import type { Delivery, Order } from "./worker";

type Name = keyof Delivery;
/**
 * Read these with `.sample(uv)`. They show one pixel of flat colour first, and `value` changes only once the graphics
 * chip has the real picture. Nature relies on both to know when the leaves have arrived.
 */
export type Textures = Record<Name, TextureNode<"vec4">>;

const DEPTH = Object.keys(LAYERS).length;

/** `flat` is one pixel: no slope, no cracks, bare trees, lawn everywhere. */
const RULES: Record<Name, { flat: number[]; format?: typeof RedFormat; smooth: "no" | "yes" | "far"; anisotropy?: number }> = {
  lanes: { flat: [128, 0, 128, 128], smooth: "yes" },
  across: { flat: [0], format: RedFormat, smooth: "no" },
  around: { flat: [128, 0, 0, 128], smooth: "far" },
  cover: { flat: [0, 0, 0, 0], smooth: "far" },
  leaves: { flat: [128, 255, 80, 0], smooth: "far", anisotropy: 2 },
  layers: { flat: Object.keys(LAYERS).flatMap((name) => (name === "masks" ? [0, 0, 0, 0] : [128, 128, 128, 160])), smooth: "far", anisotropy: 6 },
};

function make(name: Name, sizes: Picture[]): DataTexture | DataArrayTexture {
  const { format, smooth, anisotropy } = RULES[name];
  const { data, width, height } = sizes[0]!;
  const made = name === "layers" ? new DataArrayTexture(data, width, height, DEPTH) : new DataTexture(data, width, height);
  if (name === "layers") made.wrapS = made.wrapT = RepeatWrapping;
  made.format = format ?? RGBAFormat;
  made.magFilter = smooth === "no" ? NearestFilter : LinearFilter;
  made.minFilter = smooth === "no" ? NearestFilter : smooth === "yes" ? LinearFilter : LinearMipmapLinearFilter;
  if (sizes.length > 1) made.mipmaps = sizes;
  else made.generateMipmaps = smooth === "far";
  if (anisotropy) made.anisotropy = anisotropy;
  made.needsUpdate = true;
  return made;
}

/**
 * Starts the worker that paints and unpacks everything, and returns at once.
 * What it sends goes to the graphics chip in pieces, one per frame: leaves first, because far trees are photographed
 * from them, then the maps, then the surface layers one by one. `leaves` and `all` resolve when those can be seen.
 */
export function loadTextures(renderer: WebGPURenderer, order: Order): { textures: Textures; leaves: Promise<void>; all: Promise<void> } {
  const nodes = Object.fromEntries(
    Object.entries(RULES).map(([name, { flat }]) => [name, texture(make(name as Name, [{ data: new Uint8Array(flat), width: 1, height: 1 }]))]),
  ) as Record<string, TextureNode<"vec4">> as Textures;
  const frame = () => new Promise(requestAnimationFrame);
  const show = async (name: Name, sizes: Picture[]) => {
    const real = make(name, sizes);
    if (order.tier === "phone") real.anisotropy = Math.min(real.anisotropy, 2);
    const pieces = real instanceof DataArrayTexture ? DEPTH : 1;
    for (let i = 0; i < pieces; i++) {
      await frame();
      if (i === pieces - 1) chipOnly(real);
      if (real instanceof DataArrayTexture) real.addLayerUpdate(i);
      real.needsUpdate = true;
      renderer.initTexture(real);
    }
    nodes[name].value = real;
  };
  const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  const [leaves, all] = [later<void>(), later<void>()];
  let queue = Promise.resolve();
  worker.onmessage = ({ data }: MessageEvent<Delivery>) => {
    for (const [name, sizes] of Object.entries(data)) queue = queue.then(() => show(name as Name, sizes));
    if (data.leaves) queue = queue.then(leaves.resolve);
    if (!data.layers) return;
    queue = queue.then(all.resolve);
    worker.terminate();
  };
  worker.postMessage(order);
  return { textures: nodes, leaves: leaves.promise, all: all.promise };
}
