import { BufferAttribute, BufferGeometry } from "three/webgpu";
import { join, type Part } from "./parts";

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
