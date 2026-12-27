import type { Part, Shape } from "../streets/shape";

/**
 * Snow lying on a seat, a table or a pier: a pillow w by d metres, turned round its middle at x, y, z.
 * The first uv number says how far a point rises with the depth of the snow; see `lifted` in stage.ts.
 */
export function cap(s: Shape, x: number, y: number, z: number, w: number, d: number, turn = 0, share = 1): void {
  s.use("snow", "#ffffff");
  const part = s.parts.get("snow")!;
  // Rows across the pillow: at the rim, just inside it, then the top.
  const rows = (size: number) => {
    const r = Math.min(0.07, size * 0.22);
    const inner = s.near ? [0.45, 1] : [1];
    const out = [0, ...inner.map((t) => t * r)];
    const mid = s.near ? Math.max(Math.round(size / 0.5), 1) : 1;
    for (let i = 1; i < mid; i++) out.push(r + ((size - 2 * r) * i) / mid);
    return [...out, ...inner.map((t) => size - t * r).reverse(), size].map((v) => v - size / 2);
  };
  const [us, vs] = [rows(w), rows(d)];
  const first = part.position.length / 3;
  const [sin, cos] = [Math.sin(turn), Math.cos(turn)];
  const rim = (v: number, size: number) => Math.max(Math.min(1, (size / 2 - Math.abs(v)) / Math.min(0.07, size * 0.22)), 0);
  for (const v of vs) {
    for (const u of us) {
      const [a, b] = [rim(u, w), rim(v, d)];
      // Round shoulders, and a little unevenness on top.
      const round = Math.sqrt(1 - (1 - a) ** 2) * Math.sqrt(1 - (1 - b) ** 2);
      const high = round * (0.8 + 0.2 * s.chance()) * share;
      const [nx, nz] = [Math.sign(u) * (1 - a), Math.sign(v) * (1 - b)];
      const l = Math.hypot(nx, 0.55, nz);
      push(part, x + u * cos + v * sin, y + 0.002, z - u * sin + v * cos, (nx * cos + nz * sin) / l, 0.55 / l, (nz * cos - nx * sin) / l, high);
    }
  }
  const n = us.length;
  for (let r = 0; r < vs.length - 1; r++) {
    for (let c = 0; c < n - 1; c++) {
      const i = first + r * n + c;
      part.index.push(i, i + n, i + 1, i + 1, i + n, i + n + 1);
    }
  }
}

/** The same for round things. */
export function roundCap(s: Shape, x: number, y: number, z: number, radius: number, share = 1): void {
  s.use("snow", "#ffffff");
  const part = s.parts.get("snow")!;
  const sides = s.near ? 14 : 7;
  const first = part.position.length / 3;
  push(part, x, y + 0.002, z, 0, 1, 0, share);
  const rings: [number, number][] = s.near ? [[0.7, 0.96], [0.92, 0.7], [1, 0]] : [[1, 0.4]];
  for (const [r, high] of rings) {
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2;
      const [sx, sz] = [Math.sin(a), Math.cos(a)];
      const l = Math.hypot(r, 0.7);
      push(part, x + sx * radius * r, y + 0.002, z + sz * radius * r, (sx * r) / l, 0.7 / l, (sz * r) / l, high * share);
    }
  }
  for (let i = 0; i < sides; i++) {
    const j = (i + 1) % sides;
    part.index.push(first, first + 1 + i, first + 1 + j);
    for (let k = 0; k < rings.length - 1; k++) {
      const [a, b] = [first + 1 + k * sides, first + 1 + (k + 1) * sides];
      part.index.push(a + i, b + i, b + j, a + i, b + j, a + j);
    }
  }
}

/** Snow over a round back that lies along z: `half` wide to each side, `top` high. It thins out towards the steep sides. */
export function saddle(s: Shape, half: number, top: number, length: number, share = 1): void {
  s.use("snow", "#ffffff");
  const part = s.parts.get("snow")!;
  const [round, long] = s.near ? [12, 4] : [6, 1];
  const first = part.position.length / 3;
  for (let r = 0; r <= long; r++) {
    const z = (r / long - 0.5) * length;
    for (let i = 0; i <= round; i++) {
      const a = Math.PI * (0.1 + (0.8 * i) / round);
      const [c, q] = [Math.cos(a), Math.sin(a)];
      const l = Math.hypot(c / half, q / top);
      const end = r === 0 || r === long ? 0.75 : 1;
      push(part, c * half, q * top + 0.002, z, c / half / l, q / top / l, 0, Math.max(q - 0.31, 0) ** 0.6 * end * (0.9 + 0.2 * s.chance()) * share);
    }
  }
  for (let r = 0; r < long; r++) {
    for (let i = 0; i < round; i++) {
      const k = first + r * (round + 1) + i;
      part.index.push(k, k + 1, k + round + 2, k, k + round + 2, k + round + 1);
    }
  }
}

/** Snow on a lump of rock: three corners make a triangle, `high` says how far each rises. Triangles that stay bare are left out. */
export function crust(s: Shape, position: readonly number[], normal: readonly number[], high: readonly number[]): void {
  s.use("snow", "#ffffff");
  const part = s.parts.get("snow")!;
  for (let i = 0; i < high.length; i += 3) {
    if (!high[i] && !high[i + 1] && !high[i + 2]) continue;
    const first = part.position.length / 3;
    for (let k = i; k < i + 3; k++) push(part, position[k * 3]!, position[k * 3 + 1]! + 0.002, position[k * 3 + 2]!, normal[k * 3]!, normal[k * 3 + 1]!, normal[k * 3 + 2]!, high[k]!);
    part.index.push(first, first + 1, first + 2);
  }
}

function push(part: Part, x: number, y: number, z: number, nx: number, ny: number, nz: number, high: number): void {
  part.position.push(x, y, z);
  part.normal.push(nx, ny, nz);
  part.uv.push(high, 0);
  part.tint.push(255, 255, 255, 255);
  part.wear.push(255, 0, 0, 128);
  part.glow.push(0, 0, 0, 0);
}
