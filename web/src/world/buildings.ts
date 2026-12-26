import { BufferAttribute, BufferGeometry, ShapeUtils, Vector2, Vector3 } from "three/webgpu";

export interface Building {
  id: string;
  name: string | null;
  faces: [number, number, number][][];
  /** Only for a bridge the City drew with walls down to the street: the height of its floor. The ground below is open. */
  over?: number;
}

/**
 * All buildings as one mesh of flat faces.
 * `uv` is metres along the wall and metres up; `wall` is 1 on walls and 0 on roofs.
 */
export function buildingGeometry(buildings: Building[]): BufferGeometry {
  const position: number[] = [];
  const normal: number[] = [];
  const uv: number[] = [];
  const wall: number[] = [];
  const n = new Vector3();

  for (const { faces } of buildings) {
    for (const face of faces) {
      faceNormal(face, n);
      if (n.lengthSq() === 0) continue;
      const isWall = Math.abs(n.y) < 0.3;
      // Horizontal direction along the wall. Roofs just use world x and z.
      const along = isWall ? new Vector3(n.z, 0, -n.x).normalize() : new Vector3(1, 0, 0);
      const flat = face.map(([x, y, z]) => new Vector2(x * along.x + z * along.z, isWall ? y : z));

      for (const triangle of ShapeUtils.triangulateShape(flat, [])) {
        const [a, b, c] = triangle.map((i) => new Vector3(...face[i]!)) as [Vector3, Vector3, Vector3];
        const flipped = b.clone().sub(a).cross(c.clone().sub(a)).dot(n) < 0;
        for (const i of flipped ? [triangle[0]!, triangle[2]!, triangle[1]!] : triangle) {
          position.push(...face[i]!);
          normal.push(n.x, n.y, n.z);
          uv.push(flat[i]!.x, flat[i]!.y);
          wall.push(isWall ? 1 : 0);
        }
      }
    }
  }

  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(position), 3));
  geometry.setAttribute("normal", new BufferAttribute(new Float32Array(normal), 3));
  geometry.setAttribute("uv", new BufferAttribute(new Float32Array(uv), 2));
  geometry.setAttribute("wall", new BufferAttribute(new Float32Array(wall), 1));
  return geometry;
}

/** Newell's method: works for any flat outline, including concave ones. */
function faceNormal(face: Building["faces"][number], out: Vector3): Vector3 {
  out.set(0, 0, 0);
  for (let i = 0; i < face.length; i++) {
    const [ax, ay, az] = face[i]!;
    const [bx, by, bz] = face[(i + 1) % face.length]!;
    out.x += (ay - by) * (az + bz);
    out.y += (az - bz) * (ax + bx);
    out.z += (ax - bx) * (ay + by);
  }
  return out.normalize();
}
