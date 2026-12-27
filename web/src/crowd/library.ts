import {
  DataArrayTexture, DataTexture, FloatType, LinearFilter, LinearMipmapLinearFilter, NoColorSpace, RedFormat, RedIntegerFormat, RGBAFormat, RGBAIntegerFormat,
  SRGBColorSpace, UnsignedByteType, UnsignedIntType, type Texture,
} from "three/webgpu";
import { chipOnly } from "../world/upload";

/** Everything blender/people/ packed for the browser: body parts, garments, their pictures and their points. */

/** What can have a colour of its own. A corner point has room for 16 of them. */
export const SLOTS = ["skin", "hair", "top", "bottom", "shoes", "jacket", "second", "hat", "scarf", "glove", "bag", "own", "umbrella", "arms"] as const;
export type Slot = (typeof SLOTS)[number];
export type Sex = "f" | "m";

export interface Part {
  name: string;
  kind: string;
  sex: Sex;
  person?: string;
  style?: string;
  /** Average brightness of each region, linear. */
  tone: Partial<Record<Slot, number>>;
  /** Height of the edge where what is under it ends: a coat over trousers, a boot, a gaiter over the chin. Metres. */
  hem?: number;
  skin?: number[];
  /** First point in the shared list, how many are there, and where the extra close-up points start. */
  points: [number, number, number];
  /** Start and length of the triangle list for near, mid and far. */
  tris: [number, number][];
}

interface Manifest {
  slots: string[];
  layers: number;
  span: number;
  counts: { low: [number, number]; near: [number, number] };
  parts: Part[];
}

const COLUMNS = 17;
/** Points per row of the point textures. */
export const POINTS_WIDE = 1024;
const LOWEST = -1.2;

const file = (name: string) => `${import.meta.env.BASE_URL}people/${name}`;

async function unzip(name: string): Promise<Uint8Array> {
  const answer = await fetch(file(name));
  if (!answer.ok) throw new Error(`Could not load ${name}: ${answer.status}`);
  const bytes = new Uint8Array(await answer.arrayBuffer());
  // Some servers unpack .gz files on the way.
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return bytes;
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
}

/** Undoes the packing: columns of zigzag differences, five of 16 bits and twelve of 8. */
function unpack(bytes: Uint8Array, points: number, corners: number): { columns: Uint16Array[]; corners: Uint16Array } {
  let at = 0;
  const wide = (n: number) => {
    const out = new Uint16Array(n);
    for (let i = 0, last = 0; i < n; i++) {
      const z = bytes[at + i]! | (bytes[at + n + i]! << 8);
      out[i] = last = (last + ((z >> 1) ^ -(z & 1))) & 0xffff;
    }
    at += n * 2;
    return out;
  };
  const narrow = (n: number) => {
    const out = new Uint16Array(n);
    for (let i = 0, last = 0; i < n; i++) {
      const z = bytes[at + i]!;
      out[i] = last = (last + ((z >> 1) ^ -(z & 1))) & 0xff;
    }
    at += n;
    return out;
  };
  const columns = Array.from({ length: COLUMNS }, (_, c) => (c < 5 ? wide(points) : narrow(points)));
  return { columns, corners: wide(corners) };
}

export class Library {
  readonly parts: Part[];
  /** Two whole-number textures, one pixel per point. See `write` for what is in them. */
  readonly points: DataTexture;
  readonly weights: DataTexture;
  /** Average brightness by picture (row) and slot (column). */
  readonly tones: DataTexture;
  /** True once the close-up triangles are there. */
  detailed = false;
  private readonly lists: [near: Uint16Array, low: Uint16Array];
  private readonly heights: Float32Array;
  private readonly slotOf: Uint8Array;

  private constructor(private readonly manifest: Manifest, low: Uint8Array, readonly colour: Texture, readonly surface: Texture, detail: boolean) {
    this.parts = manifest.parts;
    const total = manifest.counts.low[0] + (detail ? manifest.counts.near[0] : 0);
    const rows = Math.ceil(total / POINTS_WIDE);
    this.points = new DataTexture(new Uint32Array(POINTS_WIDE * rows * 4), POINTS_WIDE, rows, RGBAIntegerFormat, UnsignedIntType);
    this.weights = new DataTexture(new Uint32Array(POINTS_WIDE * rows), POINTS_WIDE, rows, RedIntegerFormat, UnsignedIntType);
    this.heights = new Float32Array(total);
    this.slotOf = new Uint8Array(total);
    const [points, corners] = manifest.counts.low;
    const first = unpack(low, points, corners);
    this.write(first.columns, 0);
    this.lists = [new Uint16Array(0), first.corners];
    this.tones = this.measure(first.columns[16]!);
  }

  /** Phones do without `detail`: no room for the fine shapes, and of the surface pictures only the gaps between strands. */
  static async load(size: 512 | 256, detail: boolean): Promise<Library> {
    const manifest = (await (await fetch(file("people.json"))).json()) as Manifest;
    const [low, colour, surface] = await Promise.all([
      unzip("low.bin.gz"),
      sheet(`colour-${size}.webp`, manifest.layers, size, "colour"),
      sheet(`surface-${size}.webp`, manifest.layers, size, detail ? "surface" : "gaps"),
    ]);
    return new Library(manifest, low, colour, surface, detail);
  }

  /** Adds the points and triangles only needed within a few metres. */
  async loadDetail(): Promise<void> {
    const [points, corners] = this.manifest.counts.near;
    const extra = unpack(await unzip("near.bin.gz"), points, corners);
    this.write(extra.columns, this.manifest.counts.low[0]);
    this.lists[0] = extra.corners;
    this.detailed = true;
  }

  part(kind: string, name: string): Part {
    const found = this.parts.find((p) => p.kind === kind && p.name === name);
    if (!found) throw new Error(`No ${kind} called ${name}`);
    return found;
  }

  has(kind: string, name: string): boolean {
    return this.parts.some((p) => p.kind === kind && p.name === name);
  }

  /** Calls back with the three points of every triangle of a part. Level: 0 near, 1 mid, 2 far. */
  triangles(part: Part, level: number, each: (a: number, b: number, c: number) => void): void {
    const list = this.lists[level === 0 ? 0 : 1];
    const [start, length] = part.tris[level]!;
    const [low, shared, near] = part.points;
    const extra = this.manifest.counts.low[0] + near - shared;
    const point = (i: number) => (list[i]! < shared ? low + list[i]! : extra + list[i]!);
    for (let i = start; i < start + length; i += 3) each(point(i), point(i + 1), point(i + 2));
  }

  /** Height of a point on the body as modelled, metres. */
  height(point: number): number {
    return this.heights[point]!;
  }

  slot(point: number): Slot {
    return SLOTS[this.slotOf[point]!]!;
  }

  /** Point and normal as modelled, and its four bones with their weights, for bending a shape on the processor. */
  read(point: number): { at: [number, number, number]; normal: [number, number, number]; bones: { bone: number; share: number }[] } {
    const data = this.points.image.data as unknown as Uint32Array;
    const weight = (this.weights.image.data as unknown as Uint32Array)[point]!;
    const [a, b, , d] = data.subarray(point * 4, point * 4 + 4) as unknown as [number, number, number, number];
    const place = (v: number) => ((v & 0xffff) * this.manifest.span) / 65535 + LOWEST;
    const [ox, oy] = [((b >>> 16) & 255) / 127.5 - 1, (b >>> 24) / 127.5 - 1];
    const nz = 1 - Math.abs(ox) - Math.abs(oy);
    const fold = Math.max(-nz, 0);
    return {
      at: [place(a), place(a >>> 16), place(b)],
      normal: [ox - fold * Math.sign(ox), oy - fold * Math.sign(oy), nz],
      bones: [0, 1, 2, 3].map((k) => ({ bone: (d >>> (10 + k * 5)) & 31, share: (weight >>> (k * 8)) & 255 })).filter((w) => w.share),
    };
  }

  /**
   * points: x|y, z|normal, u|v, slot (4 bits) | picture (6) | four bones (5 each); weights: four of 8 bits.
   * Positions are 16 bits over `span` metres from -1.2.
   */
  private write(c: Uint16Array[], from: number): void {
    const data = this.points.image.data as unknown as Uint32Array;
    const weights = this.weights.image.data as unknown as Uint32Array;
    const n = c[0]!.length;
    const scale = this.manifest.span / 65535;
    for (let i = 0; i < n; i++) {
      const at = (from + i) * 4;
      data[at] = c[0]![i]! | (c[1]![i]! << 16);
      data[at + 1] = c[2]![i]! | (c[5]![i]! << 16) | (c[6]![i]! << 24);
      data[at + 2] = c[3]![i]! | (c[4]![i]! << 16);
      data[at + 3] = c[15]![i]! | (c[16]![i]! << 4) | (c[7]![i]! << 10) | (c[8]![i]! << 15) | (c[9]![i]! << 20) | (c[10]![i]! << 25);
      weights[from + i] = c[11]![i]! | (c[12]![i]! << 8) | (c[13]![i]! << 16) | (c[14]![i]! << 24);
      this.heights[from + i] = c[1]![i]! * scale + LOWEST;
      this.slotOf[from + i] = c[15]![i]!;
    }
    this.points.needsUpdate = this.weights.needsUpdate = true;
  }

  private measure(layers: Uint16Array): DataTexture {
    const { layers: count } = this.manifest;
    const sum = new Float32Array(count * SLOTS.length);
    const seen = new Float32Array(count * SLOTS.length);
    for (const part of this.parts) {
      const [low, shared] = part.points;
      for (let i = low; i < low + shared; i++) {
        const cell = layers[i]! * SLOTS.length + this.slotOf[i]!;
        sum[cell]! += part.tone[this.slot(i)] ?? 0.2;
        seen[cell]!++;
      }
    }
    const texture = new DataTexture(sum.map((v, i) => (seen[i] ? Math.max(v / seen[i]!, 0.01) : 0.2)), SLOTS.length, count, RedFormat, FloatType);
    texture.needsUpdate = true;
    return chipOnly(texture);
  }

  get span(): number {
    return this.manifest.span;
  }
}

/** Cuts a sheet of square pictures, eight across, into the layers of one texture. Of `gaps` only the third channel is kept. */
async function sheet(name: string, layers: number, size: number, what: "colour" | "surface" | "gaps"): Promise<Texture> {
  const answer = await fetch(file(name));
  if (!answer.ok) throw new Error(`Could not load ${name}: ${answer.status}`);
  // Alpha is a separate mask here, so it must not darken the colours.
  const image = await createImageBitmap(await answer.blob(), { premultiplyAlpha: "none", colorSpaceConversion: "none" });
  const wide = what === "gaps" ? 1 : 4;
  const data = new Uint8Array(size * size * wide * layers);
  const pixels = readPixels(image);
  for (let layer = 0; layer < layers; layer++) {
    const [left, top] = [(layer % 8) * size, Math.floor(layer / 8) * size];
    for (let y = 0; y < size; y++) {
      const from = ((top + y) * image.width + left) * 4;
      const to = (layer * size + y) * size * wide;
      if (wide === 4) data.set(pixels.subarray(from, from + size * 4), to);
      else for (let x = 0; x < size; x++) data[to + x] = pixels[from + x * 4 + 2]!;
    }
  }
  image.close();
  const texture = new DataArrayTexture(data, size, size, layers);
  Object.assign(texture, {
    format: wide === 4 ? RGBAFormat : RedFormat, type: UnsignedByteType, colorSpace: what === "colour" ? SRGBColorSpace : NoColorSpace,
    minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter, generateMipmaps: true, anisotropy: what === "colour" ? 4 : 2, needsUpdate: true,
  });
  return chipOnly(texture);
}

/** A 2D canvas multiplies colour by alpha, which loses colour where the mask is empty. WebGL gives the bytes as they are. */
function readPixels(image: ImageBitmap): Uint8Array {
  const gl = new OffscreenCanvas(1, 1).getContext("webgl2");
  if (!gl) throw new Error("This browser cannot unpack the people pictures");
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
  gl.bindFramebuffer(gl.FRAMEBUFFER, gl.createFramebuffer());
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture, 0);
  const pixels = new Uint8Array(image.width * image.height * 4);
  gl.readPixels(0, 0, image.width, image.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
  gl.getExtension("WEBGL_lose_context")?.loseContext();
  return pixels;
}
