import { BufferAttribute, BufferGeometry, CanvasTexture, Quaternion, SRGBColorSpace, Vector3 } from "three/webgpu";
import { seeded } from "../world/random";

export interface TreeShape {
  bark: BufferGeometry;
  leaves: BufferGeometry;
}

const UP = new Vector3(0, 1, 0);

const DEPTH = 4;

/**
 * Fractal tree: every branch splits into smaller copies of itself, ending in leaf cards.
 * `far` keeps the same shape but drops twigs and uses fewer, larger cards, for trees seen from a distance.
 */
export function growTree(seed: number, far: boolean): TreeShape {
  const random = seeded(seed);
  const bark = new MeshData();
  const leaves = new MeshData();

  const branch = (start: Vector3, direction: Vector3, length: number, radius: number, level: number) => {
    const sides = far ? 3 : level === DEPTH ? 7 : level > 1 ? 5 : 3;
    const middle = start.clone().addScaledVector(direction, length * 0.5);
    middle.x += (random() - 0.5) * length * 0.12;
    middle.z += (random() - 0.5) * length * 0.12;
    const end = start.clone().addScaledVector(direction, length);
    if (!far || level >= 2) bark.tube([start, middle, end], [radius, radius * 0.82, radius * 0.62], sides);

    const cards = far ? (level === 1 ? 2 : 0) : level <= 2 ? 3 : 0;
    const size = far ? 1.7 : 0.75;
    for (let i = 0; i < cards; i++) leaves.card(start.clone().lerp(end, 0.35 + random() * 0.65), size + random() * 0.5, random);
    if (level === (far ? 1 : 0)) return;

    const count = level === DEPTH ? 5 : 3;
    const spin = random() * Math.PI * 2;
    for (let i = 0; i < count; i++) {
      const angle = spin + (i / count) * Math.PI * 2 + random() * 0.6;
      const tilt = 0.4 + random() * 0.45;
      const side = new Vector3(Math.cos(angle), 0, Math.sin(angle)).applyQuaternion(new Quaternion().setFromUnitVectors(UP, direction));
      const child = direction.clone().multiplyScalar(Math.cos(tilt)).addScaledVector(side, Math.sin(tilt));
      child.y += 0.12;
      const from = start.clone().lerp(end, 0.6 + 0.4 * ((i + 1) / count));
      branch(from, child.normalize(), length * (0.62 + random() * 0.16), radius * 0.55, level - 1);
    }
    // The leader keeps growing upwards, which gives aspens their narrow crown.
    branch(end, direction.clone().lerp(UP, 0.3).normalize(), length * 0.7, radius * 0.6, level - 1);
  };

  branch(new Vector3(0, -0.2, 0), new Vector3((random() - 0.5) * 0.08, 1, (random() - 0.5) * 0.08).normalize(), 3.4, 0.17, DEPTH);
  return { bark: bark.build(), leaves: leaves.build() };
}

class MeshData {
  private position: number[] = [];
  private normal: number[] = [];
  private uv: number[] = [];
  private index: number[] = [];

  tube(points: Vector3[], radii: number[], sides: number): void {
    const first = this.position.length / 3;
    const axis = points.at(-1)!.clone().sub(points[0]!).normalize();
    const turn = new Quaternion().setFromUnitVectors(UP, axis);
    points.forEach((point, ring) => {
      for (let s = 0; s <= sides; s++) {
        const angle = (s / sides) * Math.PI * 2;
        const n = new Vector3(Math.cos(angle), 0, Math.sin(angle)).applyQuaternion(turn);
        this.position.push(...point.clone().addScaledVector(n, radii[ring]!).toArray());
        this.normal.push(...n.toArray());
        this.uv.push(s / sides, ring);
      }
    });
    for (let ring = 0; ring < points.length - 1; ring++) {
      for (let s = 0; s < sides; s++) {
        const a = first + ring * (sides + 1) + s;
        const b = a + sides + 1;
        this.index.push(a, b, a + 1, a + 1, b, b + 1);
      }
    }
  }

  /** A leaf-cluster quad. Its normals point away from the trunk so the crown shades as one soft shape. */
  card(centre: Vector3, size: number, random: () => number): void {
    const first = this.position.length / 3;
    const turn = new Quaternion().setFromAxisAngle(UP, random() * Math.PI * 2);
    turn.multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), (random() - 0.5) * 1.6));
    const outward = new Vector3(centre.x, 1.2, centre.z).normalize();
    for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1]] as const) {
      const corner = new Vector3((u - 0.5) * size, (v - 0.5) * size, 0).applyQuaternion(turn).add(centre);
      this.position.push(...corner.toArray());
      this.normal.push(...outward.toArray());
      this.uv.push(u, v);
    }
    this.index.push(first, first + 1, first + 2, first, first + 2, first + 3);
  }

  build(): BufferGeometry {
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new BufferAttribute(new Float32Array(this.position), 3));
    geometry.setAttribute("normal", new BufferAttribute(new Float32Array(this.normal), 3));
    geometry.setAttribute("uv", new BufferAttribute(new Float32Array(this.uv), 2));
    geometry.setIndex(this.index);
    return geometry;
  }
}

/** Leaf cluster with a cut-out background (alpha mask). */
export function leafTexture(): CanvasTexture {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const context = canvas.getContext("2d")!;
  const random = seeded(7);
  for (let i = 0; i < 46; i++) {
    const angle = random() * Math.PI * 2;
    const reach = Math.sqrt(random()) * size * 0.4;
    context.save();
    context.translate(size / 2 + Math.cos(angle) * reach, size / 2 + Math.sin(angle) * reach);
    context.rotate(random() * Math.PI * 2);
    context.fillStyle = `hsl(${74 + random() * 26} ${38 + random() * 18}% ${24 + random() * 20}%)`;
    context.beginPath();
    context.ellipse(0, 0, 17, 12, 0, 0, Math.PI * 2);
    context.fill();
    context.restore();
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}
