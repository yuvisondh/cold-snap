import { Data3DTexture, LinearFilter, RepeatWrapping, RGFormat } from "three/webgpu";
import { seeded } from "../world/random";

/**
 * Repeating cloud patterns: red is billowy shape, green is fine wisps. Red is spread evenly over 0 to 1, so a
 * threshold of 0.7 leaves exactly 30% of the sky cloudy.
 */
export function cloudNoise(size = 64): Data3DTexture {
  const total = size ** 3;
  const shape = new Float32Array(total);
  const wisps = new Float32Array(total);
  const cells = [4, 8, 16].map((n, i) => scatter(n, 11 + i));
  const [soft4, soft8, soft16] = [4, 8, 16].map((n, i) => lattice(n, 21 + i)) as [Field, Field, Field];
  const [cells4, cells8, cells16] = cells as [Field, Field, Field];
  for (let z = 0, i = 0; z < size; z++) {
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++, i++) {
        const [u, v, w] = [x / size, y / size, z / size];
        const [near4, near8] = [cells4(u, v, w), cells8(u, v, w)];
        const smooth = soft4(u, v, w) * 0.55 + soft8(u, v, w) * 0.3 + soft16(u, v, w) * 0.15;
        shape[i] = smooth * 0.62 + (1 - near4) * 0.28 + (1 - near8) * 0.1;
        wisps[i] = (1 - near8) * 0.6 + (1 - cells16(u, v, w)) * 0.4;
      }
    }
  }
  const even = [level(shape), level(wisps)];
  const data = new Uint8Array(total * 2);
  for (let i = 0; i < total; i++) {
    data[i * 2] = even[0]!(shape[i]!) * 255;
    data[i * 2 + 1] = even[1]!(wisps[i]!) * 255;
  }
  const texture = new Data3DTexture(data, size, size, size);
  texture.format = RGFormat;
  texture.wrapS = texture.wrapT = texture.wrapR = RepeatWrapping;
  texture.magFilter = texture.minFilter = LinearFilter;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  return texture;
}

type Field = (u: number, v: number, w: number) => number;

/** Distance to the nearest of one random point per cell, 0 to 1. */
function scatter(n: number, seed: number): Field {
  const random = seeded(seed);
  const points = Float32Array.from({ length: n ** 3 * 3 }, random);
  return (u, v, w) => {
    const [x, y, z] = [u * n, v * n, w * n];
    const [i, j, k] = [Math.floor(x), Math.floor(y), Math.floor(z)];
    let best = 9;
    for (let c = k - 1; c <= k + 1; c++) {
      for (let b = j - 1; b <= j + 1; b++) {
        for (let a = i - 1; a <= i + 1; a++) {
          const at = (((c + n) % n) * n * n + ((b + n) % n) * n + ((a + n) % n)) * 3;
          const [dx, dy, dz] = [a + points[at]! - x, b + points[at + 1]! - y, c + points[at + 2]! - z];
          best = Math.min(best, dx * dx + dy * dy + dz * dz);
        }
      }
    }
    return Math.min(Math.sqrt(best), 1);
  };
}

/** Smoothly blended random values on a grid, 0 to 1. */
function lattice(n: number, seed: number): Field {
  const random = seeded(seed);
  const values = Float32Array.from({ length: n ** 3 }, random);
  const at = (a: number, b: number, c: number) => values[((c % n) * n + (b % n)) * n + (a % n)]!;
  const ease = (t: number) => t * t * (3 - 2 * t);
  const mix = (a: number, b: number, t: number) => a + (b - a) * t;
  return (u, v, w) => {
    const [x, y, z] = [u * n, v * n, w * n];
    const [i, j, k] = [Math.floor(x), Math.floor(y), Math.floor(z)];
    const [a, b, c] = [ease(x - i), ease(y - j), ease(z - k)];
    const sheet = (d: number) => mix(mix(at(i, j, d), at(i + 1, j, d), a), mix(at(i, j + 1, d), at(i + 1, j + 1, d), a), b);
    return mix(sheet(k), sheet(k + 1), c);
  };
}

/** Maps values so that they are spread evenly over 0 to 1. */
function level(values: Float32Array): (value: number) => number {
  const sorted = Float32Array.from({ length: 4096 }, (_, i) => values[Math.floor((i * values.length) / 4096)]!).sort();
  return (value) => {
    let [low, high] = [0, sorted.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (sorted[middle]! < value) low = middle + 1;
      else high = middle;
    }
    return low / sorted.length;
  };
}
