import { BufferAttribute, BufferGeometry, Mesh, MeshBasicMaterial, ShapeUtils, Vector2 } from "three/webgpu";
import { Edge, heightOf, type Piece, type Plan } from "./plan";

/** Metres per block of solid things. The player module loads whole blocks, so they stay small. */
const BLOCK = 16;
/** Things between these heights are solid up to the second one: people hop on a bench, but not on a plant or on a table with chairs round it. */
const CLIMB = [0.5, 0.95] as const;

/** A box standing on the floor: its middle, the direction of its width, and its size. */
export interface Block { x: number; y: number; z: number; ux: number; uz: number; wide: number; deep: number; tall: number }

/**
 * What nobody can walk through indoors: walls, the sides of doors, ceilings and furniture, as plain meshes that are never drawn.
 * Floors are not in it, because `floorAt` answers for them.
 */
export function solidsOf({ pieces, walls }: Plan, things: Iterable<Block> = []): Mesh[] {
  // Solid only for people inside: tunnels and lower floors run under and through the ground outside. People can stand on furniture.
  const kinds = { room: new Map<string, number[]>(), furniture: new Map<string, number[]>() };
  const add = (kind: keyof typeof kinds, x: number, z: number, ...points: number[]) => {
    const name = `${Math.floor(x / BLOCK)},${Math.floor(z / BLOCK)}`;
    const list = kinds[kind].get(name);
    if (list) list.push(...points);
    else kinds[kind].set(name, [...points]);
  };

  for (const [i, x1, z1, x2, z2, kind] of walls) {
    if (kind === Edge.Step || kind === Edge.Header) continue;
    const piece = pieces[i]!;
    const parts = Math.ceil(Math.hypot(x2 - x1, z2 - z1) / BLOCK);
    for (let k = 0; k < parts; k++) {
      const [ax, az] = [x1 + ((x2 - x1) * k) / parts, z1 + ((z2 - z1) * k) / parts];
      const [bx, bz] = [x1 + ((x2 - x1) * (k + 1)) / parts, z1 + ((z2 - z1) * (k + 1)) / parts];
      const [ay, by] = [heightOf(piece, ax, az), heightOf(piece, bx, bz)];
      add("room", (ax + bx) / 2, (az + bz) / 2, ax, ay, az, bx, by, bz, bx, by + piece.h, bz, ax, ay, az, bx, by + piece.h, bz, ax, ay + piece.h, az);
    }
  }
  for (const piece of pieces) {
    for (const [a, b, c] of triangles(piece.rings)) {
      add("room", (a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, ...[a, b, c].flatMap(([x, z]) => [x, heightOf(piece, x, z) + piece.h, z]));
    }
  }
  for (const block of things) {
    const { x, y, z } = block;
    const tall = block.tall > CLIMB[0] ? Math.max(block.tall, CLIMB[1]) : block.tall;
    const ring = corners(block);
    ring.forEach(([ax, az], k) => {
      const [bx, bz] = ring[(k + 1) % 4]!;
      add("furniture", x, z, ax, y, az, bx, y, bz, bx, y + tall, bz, ax, y, az, bx, y + tall, bz, ax, y + tall, az);
    });
    const [a, b, c, d] = ring.map(([px, pz]) => [px, y + tall, pz]);
    add("furniture", x, z, ...a!, ...b!, ...c!, ...a!, ...c!, ...d!);
  }
  const unseen = new MeshBasicMaterial();
  return Object.entries(kinds).flatMap(([kind, blocks]) => [...blocks.values()].map((points) => {
    const geometry = new BufferGeometry().setAttribute("position", new BufferAttribute(Float32Array.from(points), 3));
    const mesh = new Mesh(geometry, unseen);
    mesh.userData.collider = kind;
    return mesh;
  }));
}

type XZ = [number, number];

/** The four corners of a block on the floor. */
export function corners({ x, z, ux, uz, wide, deep }: Block): XZ[] {
  const corner = (a: number, b: number): XZ => [x + ux * wide * a - uz * deep * b, z + uz * wide * a + ux * deep * b];
  return [corner(-0.5, -0.5), corner(0.5, -0.5), corner(0.5, 0.5), corner(-0.5, 0.5)];
}

/** A floor area as triangles, seen from above. */
export function triangles(rings: Piece["rings"]): [XZ, XZ, XZ][] {
  const loops = rings.map((ring) => Array.from({ length: ring.length / 2 }, (_, i) => new Vector2(ring[i * 2], ring[i * 2 + 1])));
  const all = loops.flat();
  return ShapeUtils.triangulateShape(loops[0]!, loops.slice(1)).map((t) => t.map((i): XZ => [all[i]!.x, all[i]!.y]) as [XZ, XZ, XZ]);
}
