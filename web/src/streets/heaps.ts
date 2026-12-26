import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { BufferAttribute, IcosahedronGeometry, InstancedMesh, Matrix4, Quaternion, Vector3, type BufferGeometry } from "three/webgpu";
import { seeded } from "../world/random";
import { shared } from "../world/shared";
import type { World } from "../world/world";
import type { Heights } from "./heights";

const UP = new Vector3(0, 1, 0);

/** Metres from the camera to where heaps get simple, and to where they are left out. */
const [CLOSE, GONE] = [60, 600];

/** Loads of snow ploughs leave at the corners of parking lots: lumpy, dirty, and as high as the winter was snowy. */
export function createHeaps(world: World, heaps: [number, number, number][], heights: Heights) {
  const phone = world.tier === "phone";
  const [close, away] = [phone ? 5 : 11, phone ? 2 : 5].map((detail) => {
    const mesh = new InstancedMesh(mound(detail), world.material("snow"), heaps.length);
    mesh.name = "streets heaps";
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.count = 0;
    return mesh;
  }) as [InstancedMesh, InstancedMesh];
  const place = new Matrix4();
  const turn = new Quaternion();
  const eye = new Vector3();
  const from = new Vector3(Infinity, 0, 0);
  let shown = -1;
  return {
    meshes: [close, away],
    update(): void {
      const depth = shared.snowDepth.value;
      world.camera.getWorldPosition(eye);
      if (Math.abs(depth - shown) < 0.004 && eye.distanceTo(from) < 8) return;
      shown = depth;
      from.copy(eye);
      const full = Math.min(Math.sqrt(depth / 0.3), 1.3);
      close.count = away.count = 0;
      heaps.forEach(([x, z, radius], i) => {
        const far = Math.hypot(x - eye.x, z - eye.z);
        if (depth <= 0.03 || far > GONE) return;
        turn.setFromAxisAngle(UP, i * 2.4);
        place.compose(new Vector3(x, heights.base(x, z) - 0.15, z), turn, new Vector3(radius * (0.6 + 0.4 * full), radius * 0.62 * full, radius * (0.5 + 0.35 * full)));
        const mesh = far < CLOSE ? close : away;
        mesh.setMatrixAt(mesh.count++, place);
      });
      for (const mesh of [close, away]) {
        mesh.visible = mesh.count > 0;
        mesh.instanceMatrix.needsUpdate = true;
        mesh.computeBoundingSphere();
      }
    },
  };
}

/** Upper half of a ball with blocks and lumps, one metre in radius, dirt in its colour attribute. */
function mound(detail: number): BufferGeometry {
  const ball = new IcosahedronGeometry(1, detail);
  // Shared corners give a smooth surface.
  ball.deleteAttribute("normal");
  ball.deleteAttribute("uv");
  const geometry = mergeVertices(ball);
  const random = seeded(12);
  const lumps = Array.from({ length: 46 }, () => {
    const [a, y] = [random() * Math.PI * 2, random() * 0.95];
    const r = Math.sqrt(1 - y * y);
    return { at: new Vector3(Math.cos(a) * r, y, Math.sin(a) * r), size: 0.12 + random() * 0.3, high: 0.05 + random() * 0.17 };
  });
  const position = geometry.getAttribute("position") as BufferAttribute;
  const colour = new Uint8Array(position.count * 4);
  const v = new Vector3();
  for (let i = 0; i < position.count; i++) {
    v.fromBufferAttribute(position, i);
    let push = 0;
    for (const { at, size, high } of lumps) push = Math.max(push, high * Math.max(1 - v.distanceTo(at) / size, 0) ** 0.7);
    const flat = Math.max(v.y, -0.12);
    colour.set([255 - 130 * Math.max(0.4 - flat, 0), 0, 70 + 110 * Math.max(0.55 - flat, 0) + 60 * push * 4 * random(), 128], i * 4);
    // Peaks are blunt and feet run out flat.
    position.setXYZ(i, v.x * (1 + push), Math.max(flat, 0) ** 1.25 * (1 + push) - (flat < 0 ? 0.12 : 0), v.z * (1 + push));
  }
  geometry.setAttribute("color", new BufferAttribute(colour, 4, true));
  // The underside lies in the ground.
  const corners = [...geometry.index!.array];
  const under = (k: number) => position.getY(corners[k]!) < -0.119;
  geometry.setIndex(corners.filter((_, k) => { const t = k - (k % 3); return !(under(t) && under(t + 1) && under(t + 2)); }));
  geometry.computeVertexNormals();
  return geometry;
}
