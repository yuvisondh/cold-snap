import { BufferAttribute, BufferGeometry, Mesh, MeshBasicMaterial, ShapeUtils, Vector2 } from "three/webgpu";
import { Edge, heightOf, type Piece, type Plan } from "./plan";

/** Metres per block of solid things. The player module loads whole blocks, so they stay small. */
const BLOCK = 16;

/**
 * What nobody can walk through indoors: walls, the sides of doors and ceilings, as plain meshes that are never drawn.
 * Floors are not in it, because `floorAt` answers for them.
 */
export function solidsOf({ pieces, walls }: Plan): Mesh[] {
  const blocks = new Map<string, number[]>();
  const add = (x: number, z: number, ...points: number[]) => {
    const name = `${Math.floor(x / BLOCK)},${Math.floor(z / BLOCK)}`;
    const list = blocks.get(name);
    if (list) list.push(...points);
    else blocks.set(name, [...points]);
  };

  for (const [i, x1, z1, x2, z2, kind] of walls) {
    if (kind === Edge.Step || kind === Edge.Header) continue;
    const piece = pieces[i]!;
    const parts = Math.ceil(Math.hypot(x2 - x1, z2 - z1) / BLOCK);
    for (let k = 0; k < parts; k++) {
      const [ax, az] = [x1 + ((x2 - x1) * k) / parts, z1 + ((z2 - z1) * k) / parts];
      const [bx, bz] = [x1 + ((x2 - x1) * (k + 1)) / parts, z1 + ((z2 - z1) * (k + 1)) / parts];
      const [ay, by] = [heightOf(piece, ax, az), heightOf(piece, bx, bz)];
      add((ax + bx) / 2, (az + bz) / 2, ax, ay, az, bx, by, bz, bx, by + piece.h, bz, ax, ay, az, bx, by + piece.h, bz, ax, ay + piece.h, az);
    }
  }
  for (const piece of pieces) {
    for (const [a, b, c] of triangles(piece)) {
      add((a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, ...[a, b, c].flatMap(([x, z]) => [x, heightOf(piece, x, z) + piece.h, z]));
    }
  }
  const unseen = new MeshBasicMaterial();
  return [...blocks.values()].map((points) => {
    const geometry = new BufferGeometry().setAttribute("position", new BufferAttribute(Float32Array.from(points), 3));
    return new Mesh(geometry, unseen);
  });
}

type XZ = [number, number];

/** A floor area as triangles, seen from above. */
export function triangles({ rings }: Piece): [XZ, XZ, XZ][] {
  const loops = rings.map((ring) => Array.from({ length: ring.length / 2 }, (_, i) => new Vector2(ring[i * 2], ring[i * 2 + 1])));
  const all = loops.flat();
  return ShapeUtils.triangulateShape(loops[0]!, loops.slice(1)).map((t) => t.map((i): XZ => [all[i]!.x, all[i]!.y]) as [XZ, XZ, XZ]);
}
