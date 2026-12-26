import { half, type Picture } from "./maps";

// No three.js in here: this runs in a worker (see worker.ts).

/** Layer numbers, in the order of LAYERS in textures/bake.py, with the metres one repeat covers. */
export const LAYERS = {
  concrete: [0, 2.4], asphalt: [1, 1.6], gravel: [2, 1], turf: [3, 1.2], soil: [4, 1.6], brick: [5, 0.8128],
  paver: [6, 1.6], stone: [7, 2], wood: [8, 1], bark: [9, 1], snow: [10, 2], metal: [11, 1], fabric: [12, 0.25],
  masks: [13, 6], noise: [14, 8],
} as const;
export type LayerName = keyof typeof LAYERS;

const urls = import.meta.glob<string>("./textures/*/*.webp", { eager: true, query: "?url", import: "default" });

/** Each file holds four grey pictures, 2 x 2. Returns them interleaved as RGBA, or writes them into `out`. */
function unpack(bitmap: ImageBitmap, out?: Uint8Array): Picture {
  const { width, height } = bitmap;
  const context = new OffscreenCanvas(width, height).getContext("2d", { willReadFrequently: true })!;
  context.drawImage(bitmap, 0, 0);
  bitmap.close();
  const pixels = context.getImageData(0, 0, width, height).data;
  const w = width / 2;
  const h = height / 2;
  const data = out ?? new Uint8Array(w * h * 4);
  const right = w * 4;
  const below = h * width * 4;
  for (let y = 0, o = 0; y < h; y++) {
    for (let i = y * width * 4, end = i + right; i < end; i += 4) {
      data[o++] = pixels[i]!;
      data[o++] = pixels[i + right]!;
      data[o++] = pixels[i + below]!;
      data[o++] = pixels[i + below + right]!;
    }
  }
  return { data, width: w, height: h };
}

const load = async (tier: string, name: string) => (await fetch(urls[`./textures/${tier}/${name}.webp`]!)).blob();
const decode = (blob: Blob) => createImageBitmap(blob, { colorSpaceConversion: "none", premultiplyAlpha: "none" });

/** 4 x 2 sprigs in every size: red brightness, green twig 0 to leaf 1, blue thickness, alpha coverage. */
export async function unpackLeaves(tier: "laptop" | "phone"): Promise<Picture[]> {
  const { data, width, height } = unpack(await load(tier, "leaves").then(decode));
  return coverageMips(data, width, height);
}

/** All of LAYERS, one after the other: red brightness (0.5 leaves the base colour alone), green and blue slope along u and v, alpha height. */
export async function unpackLayers(tier: "laptop" | "phone"): Promise<Picture> {
  const size = tier === "phone" ? 512 : 1024;
  const names = Object.keys(LAYERS) as LayerName[];
  const files = names.map((name) => load(tier, name));
  const data = new Uint8Array(size * size * 4 * names.length);
  // Each needs 32 MB while it is unpacked, so the browser decodes only one ahead.
  let next = files[0]!.then(decode);
  for (const [i, name] of names.entries()) {
    const bitmap = await next;
    if (i + 1 < files.length) next = files[i + 1]!.then(decode);
    unpack(bitmap, data.subarray(LAYERS[name][0] * size * size * 4));
  }
  return { data, width: size, height: size };
}

/**
 * Smaller copies of the leaf picture in which every sprig keeps the same share of solid pixels,
 * so trees do not thin out or thicken with distance.
 */
export function coverageMips(data: Uint8Array, width: number, height: number): Picture[] {
  const mips: Picture[] = [{ data, width, height }];
  const cells = Array.from({ length: 8 }, (_, i) => [i % 4, i >> 2] as const);
  const alphas = (level: (typeof mips)[number], [cx, cy]: readonly [number, number]) => {
    const [w, h] = [level.width / 4, level.height / 2];
    const found = new Uint8Array(w * h);
    for (let y = 0, o = 0; y < h; y++) for (let x = 0; x < w; x++) found[o++] = level.data[((cy * h + y) * level.width + cx * w + x) * 4 + 3]!;
    return found;
  };
  const share = cells.map((cell) => alphas(mips[0]!, cell).reduce((n, a) => n + (a > 127 ? 1 : 0), 0) / ((width * height) / 8));
  while (mips.at(-1)!.width > 4) {
    const from = mips.at(-1)!;
    mips.push(half(from.data, from.width, from.height));
  }
  // Rescale coverage after shrinking, so each level is made from untouched pixels.
  for (const level of mips.slice(1)) {
    if (level.height < 2) continue;
    cells.forEach((cell, i) => {
      const sorted = alphas(level, cell).sort();
      const edge = Math.max(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * (1 - share[i]!)))]!, 8);
      const [w, h] = [level.width / 4, level.height / 2];
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const at = ((cell[1] * h + y) * level.width + cell[0] * w + x) * 4 + 3;
          level.data[at] = Math.min(255, (level.data[at]! * 128) / edge);
        }
      }
    });
  }
  return mips;
}
