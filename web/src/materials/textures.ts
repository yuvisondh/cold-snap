import {
  DataArrayTexture, DataTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, type Texture,
} from "three/webgpu";

/** Layer numbers, in the order of LAYERS in textures/bake.py, with the metres one repeat covers. */
export const LAYERS = {
  concrete: [0, 2.4], asphalt: [1, 1.6], gravel: [2, 1], turf: [3, 1.2], soil: [4, 1.6], brick: [5, 0.8128],
  paver: [6, 1.6], stone: [7, 2], wood: [8, 1], bark: [9, 1], snow: [10, 2], metal: [11, 1], fabric: [12, 0.25],
  masks: [13, 6], noise: [14, 8],
} as const;
export type LayerName = keyof typeof LAYERS;

export interface Textures {
  /** Red brightness (0.5 leaves the base colour alone), green and blue slope along u and v, alpha height. */
  layers: DataArrayTexture;
  /** 4 x 2 sprigs. Red brightness, green twig 0 to leaf 1, blue thickness, alpha coverage. */
  leaves: DataTexture;
}

const urls = import.meta.glob<string>("./textures/*/*.webp", { eager: true, query: "?url", import: "default" });

/** Each file holds four grey pictures, 2 x 2. Returns them interleaved as RGBA, or writes them into `out`. */
async function unpack(url: string, out?: Uint8Array) {
  const blob = await (await fetch(url)).blob();
  const bitmap = await createImageBitmap(blob, { colorSpaceConversion: "none", premultiplyAlpha: "none" });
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
  return { data, w, h };
}

export async function loadTextures(tier: "laptop" | "phone"): Promise<Textures> {
  const size = tier === "phone" ? 512 : 1024;
  const names = Object.keys(LAYERS) as LayerName[];
  const url = (name: string) => urls[`./textures/${tier}/${name}.webp`]!;
  const all = new Uint8Array(size * size * 4 * names.length);
  const [leaf] = await Promise.all([
    unpack(url("leaves")),
    ...names.map((name) => unpack(url(name), all.subarray(LAYERS[name][0] * size * size * 4))),
  ]);
  const layers = new DataArrayTexture(all, size, size, names.length);
  layers.wrapS = layers.wrapT = RepeatWrapping;
  layers.generateMipmaps = true;
  smooth(layers, tier === "phone" ? 2 : 6);

  const leaves = new DataTexture(leaf.data, leaf.w, leaf.h);
  leaves.mipmaps = coverageMips(leaf.data, leaf.w, leaf.h);
  smooth(leaves, 2);
  return { layers, leaves };
}

function smooth(texture: Texture, anisotropy: number): void {
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.anisotropy = anisotropy;
  texture.needsUpdate = true;
}

/**
 * Smaller copies of the leaf picture in which every sprig keeps the same share of solid pixels,
 * so trees do not thin out or thicken with distance.
 */
export function coverageMips(data: Uint8Array, width: number, height: number) {
  const mips = [{ data, width, height }];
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
    const [w, h] = [from.width / 2, from.height / 2];
    const next = { data: new Uint8Array(w * h * 4), width: w, height: h };
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const a = (y * 2 * from.width + x * 2) * 4;
        for (let c = 0; c < 4; c++) {
          next.data[(y * w + x) * 4 + c] = (from.data[a + c]! + from.data[a + 4 + c]! + from.data[a + from.width * 4 + c]! + from.data[a + from.width * 4 + 4 + c]!) / 4;
        }
      }
    }
    mips.push(next);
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
