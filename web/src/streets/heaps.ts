import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { BufferAttribute, IcosahedronGeometry, InstancedMesh, Matrix4, Quaternion, Vector3, type BufferGeometry } from "three/webgpu";
import { seeded } from "../world/random";
import { shared } from "../world/shared";
import type { World } from "../world/world";
import { tileKey, type CityStreets, type Heights } from "./heights";

const UP = new Vector3(0, 1, 0);

/** Metres from the camera to where large heaps get simple, and to where they are left out. Small ones do so sooner. */
const [CLOSE, GONE] = [60, 600];

/** Above 1, peaks are blunt and feet run out flat. */
const HUMP = 1.25;

/** x, z, metres across from the middle, and how far it is turned in radians: with the heap, so that it stays as it is when others go. */
type Heap = CityStreets["heaps"][number];
/** How deep the foot of a heap lies in the ground. */
const SUNK = 0.15;
/** Lumps reach this far beyond the smooth shape, which is one metre in radius. */
const REACH = 1.25;

/** Half length, height and half width of a heap, or null when there is too little snow for one. */
function sizeOf(radius: number, depth: number): [number, number, number] | null {
  if (depth <= 0.03) return null;
  const full = Math.min(Math.sqrt(depth / 0.3), 1.3);
  return [radius * (0.6 + 0.4 * full), radius * 0.62 * full, radius * (0.5 + 0.35 * full)];
}

/** Where the drawn shape of a heap goes, or null when there is too little snow for one. */
export function heapPlace([x, z, radius, turn]: Heap, depth: number, base: (x: number, z: number) => number): Matrix4 | null {
  const size = sizeOf(radius, depth);
  return size && new Matrix4().compose(new Vector3(x, base(x, z) - SUNK, z), new Quaternion().setFromAxisAngle(UP, turn), new Vector3(...size));
}

/** Metres of ploughed snow standing on `ground` at a point, for this depth of snow on the lawns. Heaps are placed by the ground without curbs, `base`. */
export function heapHeights(heaps: Heap[], ground: (x: number, z: number) => number, base = ground): (x: number, z: number, depth: number) => number {
  const cell = 8;
  const near = new Map<number, number[]>();
  heaps.forEach(([x, z, radius], i) => {
    const reach = radius * REACH * 1.13;
    for (let cx = Math.floor((x - reach) / cell); cx <= Math.floor((x + reach) / cell); cx++) {
      for (let cz = Math.floor((z - reach) / cell); cz <= Math.floor((z + reach) / cell); cz++) {
        const name = tileKey(cx, cz);
        near.set(name, [...(near.get(name) ?? []), i]);
      }
    }
  });
  let top: ReturnType<typeof topOf> | null = null;
  return (x, z, depth) => {
    let high = 0;
    for (const i of near.get(tileKey(Math.floor(x / cell), Math.floor(z / cell))) ?? []) {
      const [hx, hz, radius, turn] = heaps[i]!;
      const size = sizeOf(radius, depth);
      if (!size) return 0;
      const [c, s] = [Math.cos(turn), Math.sin(turn)];
      const [dx, dz] = [x - hx, z - hz];
      top ??= topOf(mound(11));
      const up = top((dx * c - dz * s) / size[0], (dx * s + dz * c) / size[2]);
      if (up > 0) high = Math.max(high, base(hx, hz) - SUNK + size[1] * up - ground(x, z));
    }
    return high;
  };
}

/** Height of the upper side of a mound at a point of its plan, 0 beside it. */
function topOf(shape: BufferGeometry): (x: number, z: number) => number {
  const n = 96;
  const step = (REACH * 2) / (n - 1);
  const high = new Float32Array(n * n);
  const position = shape.getAttribute("position");
  const corners = shape.index!.array;
  for (let t = 0; t < corners.length; t += 3) {
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = [0, 1, 2].flatMap((k) => { const i = corners[t + k]!; return [position.getX(i), position.getY(i), position.getZ(i)]; }) as [number, number, number, number, number, number, number, number, number];
    const area = (bx - ax) * (cz - az) - (cx - ax) * (bz - az);
    if (Math.abs(area) < 1e-9) continue;
    const from = (v: number) => Math.max(Math.ceil((v + REACH) / step), 0);
    const to = (v: number) => Math.min(Math.floor((v + REACH) / step), n - 1);
    for (let j = from(Math.min(az, bz, cz)); j <= to(Math.max(az, bz, cz)); j++) {
      for (let i = from(Math.min(ax, bx, cx)); i <= to(Math.max(ax, bx, cx)); i++) {
        const [x, z] = [i * step - REACH, j * step - REACH];
        const b = ((x - ax) * (cz - az) - (cx - ax) * (z - az)) / area;
        const c = ((bx - ax) * (z - az) - (x - ax) * (bz - az)) / area;
        if (b >= -1e-6 && c >= -1e-6 && b + c <= 1 + 1e-6) high[j * n + i] = Math.max(high[j * n + i]!, ay + (by - ay) * b + (cy - ay) * c);
      }
    }
  }
  return (x, z) => {
    const [u, v] = [(x + REACH) / step, (z + REACH) / step];
    const [i, j] = [Math.floor(u), Math.floor(v)];
    if (i < 0 || j < 0 || i >= n - 1 || j >= n - 1) return 0;
    const at = (a: number, b: number) => high[(j + b) * n + i + a]!;
    return (at(0, 0) * (1 - u + i) + at(1, 0) * (u - i)) * (1 - v + j) + (at(0, 1) * (1 - u + i) + at(1, 1) * (u - i)) * (v - j);
  };
}

/** Loads of snow ploughs leave at the corners of parking lots, and shovels at the corners of lawns: lumpy, dirty, and as high as the winter was snowy. */
export function createHeaps(world: World, heaps: Heap[], heights: Heights) {
  const phone = world.tier === "phone";
  const [close, away] = [phone ? 5 : 11, phone ? 2 : 5].map((detail) => {
    const mesh = new InstancedMesh(mound(detail), world.material("snow"), heaps.length);
    mesh.name = "streets heaps";
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.count = 0;
    return mesh;
  }) as [InstancedMesh, InstancedMesh];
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
      close.count = away.count = 0;
      heaps.forEach((heap) => {
        const [x, z, radius] = heap;
        const far = Math.hypot(x - eye.x, z - eye.z);
        const large = Math.min(radius / 1.6, 1);
        const place = far > GONE * large ** 2 ? null : heapPlace(heap, depth, (x, z) => heights.base(x, z));
        if (!place) return;
        const mesh = far < CLOSE * large ? close : away;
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
export function mound(detail: number): BufferGeometry {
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
    position.setXYZ(i, v.x * (1 + push), Math.max(flat, 0) ** HUMP * (1 + push) - (flat < 0 ? 0.12 : 0), v.z * (1 + push));
  }
  geometry.setAttribute("color", new BufferAttribute(colour, 4, true));
  // The underside lies in the ground.
  const corners = [...geometry.index!.array];
  const under = (k: number) => position.getY(corners[k]!) < -0.119;
  geometry.setIndex(corners.filter((_, k) => { const t = k - (k % 3); return !(under(t) && under(t + 1) && under(t + 2)); }));
  geometry.computeVertexNormals();
  return geometry;
}
