import { Data3DTexture, DataTexture, LinearFilter, LinearMipmapLinearFilter, RedFormat, RepeatWrapping, RGBAFormat } from "three/webgpu";
import { seeded } from "../world/random";

/** Repeating value noise with several octaves, 0 to 1. `cells` is the size of the first octave. */
function fractalNoise(seed: number, cells: number, octaves: number) {
  const random = seeded(seed);
  const lattice = Float32Array.from({ length: 4096 }, random);
  const at = (x: number, y: number, z: number, wrap: number) =>
    lattice[((x % wrap) * 73 + (y % wrap) * 179 + (z % wrap) * 283) & 4095]!;
  const ease = (t: number) => t * t * (3 - 2 * t);
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

  return (u: number, v: number, w: number) => {
    let sum = 0;
    let weight = 0.5;
    let total = 0;
    for (let o = 0, n = cells; o < octaves; o++, n *= 2, weight /= 2) {
      const [x, y, z] = [u * n, v * n, w * n];
      const [i, j, k] = [Math.floor(x), Math.floor(y), Math.floor(z)];
      const [a, b, c] = [ease(x - i), ease(y - j), ease(z - k)];
      const plane = (d: number) =>
        lerp(lerp(at(i, j, d, n), at(i + 1, j, d, n), a), lerp(at(i, j + 1, d, n), at(i + 1, j + 1, d, n), a), b);
      sum += weight * lerp(plane(k), plane(k + 1), c);
      total += weight;
    }
    return sum / total;
  };
}

/** Four independent noise patterns in one repeating texture. */
export function surfaceNoise(size = 256): DataTexture {
  const channels = [fractalNoise(1, 4, 5), fractalNoise(2, 8, 5), fractalNoise(3, 16, 4), fractalNoise(4, 64, 2)];
  const data = new Uint8Array(size * size * 4);
  for (let y = 0, i = 0; y < size; y++) {
    for (let x = 0; x < size; x++) for (const noise of channels) data[i++] = noise(x / size, y / size, 0) * 255;
  }
  const texture = new DataTexture(data, size, size, RGBAFormat);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

export function cloudNoise(size = 64): Data3DTexture {
  const noise = fractalNoise(5, 4, 4);
  const data = new Uint8Array(size ** 3);
  for (let z = 0, i = 0; z < size; z++) {
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) data[i++] = noise(x / size, y / size, z / size) * 255;
  }
  const texture = new Data3DTexture(data, size, size, size);
  texture.format = RedFormat;
  texture.wrapS = texture.wrapT = texture.wrapR = RepeatWrapping;
  texture.magFilter = texture.minFilter = LinearFilter;
  texture.needsUpdate = true;
  return texture;
}
