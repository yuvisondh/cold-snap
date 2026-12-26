import { BufferAttribute, BufferGeometry, Color } from "three/webgpu";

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

const colour = new Color();

/** "#8a5a44" as four bytes: the square root of each linear channel, so dark colours keep their steps. */
export function tintOf(hex: string): number[] {
  colour.set(hex);
  return [colour.r, colour.g, colour.b, 1].map((v) => Math.round(Math.sqrt(v) * 255));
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

export function attributes(part: Part): BufferGeometry {
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(part.position, 3));
  geometry.setAttribute("normal", new BufferAttribute(part.normal, 4, true));
  geometry.setAttribute("uv", new BufferAttribute(part.uv, 2));
  geometry.setAttribute("color", new BufferAttribute(part.colour, 4, true));
  geometry.setAttribute("tint", new BufferAttribute(part.tint, 4, true));
  geometry.setIndex(new BufferAttribute(part.index, 1));
  return geometry;
}

/** One geometry with a group per part, in order. */
export function geometryOf(parts: Part[]): BufferGeometry {
  const geometry = attributes(join(parts.map((p) => ({ ...p, family: "" })))[0]!);
  let start = 0;
  parts.forEach((p, i) => {
    geometry.addGroup(start, p.index.length, i);
    start += p.index.length;
  });
  return geometry;
}
