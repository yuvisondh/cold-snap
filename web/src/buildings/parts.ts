// Free of three.js, because the worker that reads the models uses it too.

/** Triangles of one material family, in world metres. `tint` is square-rooted linear colour, as the materials expect. */
export interface Part {
  family: string;
  position: Float32Array;
  normal: Int8Array;
  uv: Float32Array;
  /** Openness, exposed edge, dirt, random number. */
  colour: Uint8Array;
  tint: Uint8Array;
  index: Uint32Array;
}

/** "#8a5a44" as four bytes: the square root of each linear channel, so dark colours keep their steps. */
export function tintOf(hex: string): number[] {
  const linear = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v < 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return [...linear, 1].map((v) => Math.round(Math.sqrt(v) * 255));
}

/** Joins parts of the same family. Returns one part per family. */
export function join(parts: Part[]): Part[] {
  const families = new Map<string, Part[]>();
  for (const part of parts) {
    const same = families.get(part.family);
    if (same) same.push(part);
    else families.set(part.family, [part]);
  }
  return [...families].map(([family, same]) => {
    const vertices = same.reduce((n, p) => n + p.position.length / 3, 0);
    const out: Part = {
      family, position: new Float32Array(vertices * 3), normal: new Int8Array(vertices * 4), uv: new Float32Array(vertices * 2),
      colour: new Uint8Array(vertices * 4), tint: new Uint8Array(vertices * 4), index: new Uint32Array(same.reduce((n, p) => n + p.index.length, 0)),
    };
    let v = 0;
    let i = 0;
    for (const p of same) {
      out.position.set(p.position, v * 3);
      out.normal.set(p.normal, v * 4);
      out.uv.set(p.uv, v * 2);
      out.colour.set(p.colour, v * 4);
      out.tint.set(p.tint, v * 4);
      for (let k = 0; k < p.index.length; k++) out.index[i + k] = p.index[k]! + v;
      v += p.position.length / 3;
      i += p.index.length;
    }
    return out;
  });
}
