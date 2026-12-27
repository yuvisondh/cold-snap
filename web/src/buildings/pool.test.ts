import { readFileSync } from "node:fs";
import { Matrix4, MeshBasicNodeMaterial, OrthographicCamera, Scene, Vector3, type BufferAttribute, type Camera, type WebGPURenderer } from "three/webgpu";
import { expect, test } from "vitest";
import views from "../../../qa/views.json";
import type { CampusMap } from "../lighting/campus";
import { Shadows } from "../lighting/shadows";
import { sunAt } from "../lighting/sun";
import type { Building } from "../world/buildings";
import { Terrain } from "../world/terrain";
import type { Part } from "./parts";
import { Pool } from "./pool";

const root = new URL("../../../", import.meta.url);
const buildings = (JSON.parse(readFileSync(new URL("data/city/buildings.json", root), "utf8")) as Building[]).filter((b) => b.faces.length > 0);
const bytes = readFileSync(new URL("data/city/terrain.bin", root));
const terrain = new Terrain(new Uint16Array(bytes.buffer, bytes.byteOffset, bytes.length / 2));

/** A City building as bare triangles. */
function bare({ faces }: Building): Part {
  const index: number[] = [];
  let first = 0;
  for (const face of faces) {
    for (let i = 2; i < face.length; i++) index.push(first, first + i - 1, first + i);
    first += face.length;
  }
  return {
    family: "caster", position: Float32Array.from(faces.flat(2)), normal: new Int8Array(first * 4), uv: new Float32Array(first * 2),
    colour: new Uint8Array(first * 4), tint: new Uint8Array(first * 4), index: Uint32Array.from(index),
  };
}
const parts = buildings.map(bare);
const whole = parts.reduce((n, p) => n + p.index.length, 0);
/** For each corner of the joined mesh, the number of its building. */
const ownerOf = Uint32Array.from(parts.flatMap((p, i) => Array<number>(p.position.length / 3).fill(i)));

/** The squares lighting draws in turn on each kind of machine. The pool knows none of these numbers, only the camera of each drawing. */
const SQUARES = {
  laptop: { radii: [14, 60, 260], ahead: [0.55, 0.35, 0], size: 2048, order: [0, 1, 0, 2, 0, 1, 0, 1], search: 5, taps: 6 },
  phone: { radii: [25, 110], ahead: [0.5, 0.2], size: 1024, order: [0, -1, 0, 1, 0, -1], search: 0, taps: 0 },
};
const TIMES = { "January noon": "2026-01-15T12:15-07:00", "late December": "2026-12-28T15:45-07:00", "last sun": "2026-12-28T16:20-07:00", July: "2026-07-15T15:00-06:00" };
const PLACES = [[-48, -306], ...Object.values(views).map(({ at }) => at.split(",").map(Number))] as [number, number][];

/** The largest share of the campus drawn into a square, at any place and hour. */
const SHARE = { laptop: 0.55, phone: 0.35 };

/** The pool as lighting's own shadow code draws it. `drawn` is told of every map. */
function campus(tier: keyof typeof SQUARES, drawn: (camera: Camera, pool: Pool) => void) {
  const owners = new Map(buildings.map((b, i) => [b.id, [parts[i]!]]));
  const pool = new Pool(owners, () => new MeshBasicNodeMaterial());
  pool.watch(owners);
  const [mesh] = pool.meshes;
  const shadows = new Shadows(SQUARES[tier], {} as CampusMap, true);
  let map = 0;
  const renderer = new Proxy({}, {
    get: (_, name) =>
      name === "setRenderTarget" ? (_target: unknown, layer: number) => (map = layer)
      : name === "render" ? (scene: Scene, camera: Camera) => {
        if (map === SQUARES[tier].radii.length) return; // The map of walkers.
        // Three asks only a mesh that is visible.
        if (mesh!.visible) mesh!.onBeforeRender(renderer as never, scene, camera, mesh!.geometry, mesh!.material as never, null as never);
        drawn(camera, pool);
      }
      : () => null,
  }) as WebGPURenderer;
  const scene = new Scene();
  const draw = (x: number, z: number, heading: number, sun: Vector3, all = false) =>
    shadows.update(renderer, scene, new Vector3(x, terrain.heightAt(x, z) + 1.7, z), new Vector3(Math.sin(heading), 0, -Math.cos(heading)), sun, all);
  return { pool, draw };
}

/** How many of its corners each building has in the list that is drawn. */
function listed(pool: Pool): Uint32Array {
  const { index, drawRange } = pool.meshes[0]!.geometry;
  const counts = new Uint32Array(parts.length);
  // Before the first cut the range is endless.
  for (let i = 0; i < Math.min(drawRange.count, index!.count); i++) counts[ownerOf[index!.array[i]!]!]!++;
  return counts;
}

/** Corners of each building and the middle between two of them, so that no long wall slips through. */
const points = parts.map(({ position, index }) => {
  const out: number[] = [];
  index.forEach((v, k) => {
    const next = index[k % 3 === 2 ? k - 2 : k + 1]!;
    for (const share of [0, 0.5]) for (let j = 0; j < 3; j++) out.push(position[v * 3 + j]! * (1 - share) + position[next * 3 + j]! * share);
  });
  return Float32Array.from(out);
});

/** The first building with a point inside the camera's picture that is not drawn whole, or null. */
function missing(camera: Camera, pool: Pool): string | null {
  const counts = listed(pool);
  const m = new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).elements;
  const i = points.findIndex((p, i) => {
    if (counts[i] === parts[i]!.index.length) return false;
    for (let k = 0; k < p.length; k += 3) {
      let inside = true;
      for (let j = 0; inside && j < 3; j++) inside = Math.abs(m[j]! * p[k]! + m[j + 4]! * p[k + 1]! + m[j + 8]! * p[k + 2]! + m[j + 12]!) < 1;
      if (inside) return true;
    }
    return false;
  });
  return i < 0 ? null : buildings[i]!.id;
}

for (const tier of ["laptop", "phone"] as const) {
  test(`${tier}: whatever throws a shadow into a square is drawn there, and most of the campus is not`, () => {
    const gaps: string[] = [];
    let [maps, where] = [0, ""];
    const { draw } = campus(tier, (camera, pool) => {
      maps++;
      const id = missing(camera, pool);
      if (id) gaps.push(`${id} at ${where}`);
    });
    for (const [when, time] of Object.entries(TIMES)) {
      const sun = new Vector3(...sunAt(Date.parse(time)).direction);
      for (const [x, z] of PLACES) {
        where = `${x}, ${z}, ${when}`;
        for (const heading of [0, 2, 4]) draw(x, z, heading, sun, true);
        // Standing still, the list soon holds only what the squares of this place need.
        const here = campus(tier, () => {});
        for (let i = 0; i < 20; i++) here.draw(x, z, 1, sun, !i);
        expect(here.pool.meshes[0]!.geometry.drawRange.count / whole, where).toBeLessThan(SHARE[tier]);
      }
    }
    expect(gaps).toEqual([]);
    expect(maps).toBe(PLACES.length * 12 * SQUARES[tier].radii.length);
  }, 60_000);
}

for (const tier of ["laptop", "phone"] as const) {
  test(`${tier}: the first drawings after opening and after a jump leave out as much as later ones`, () => {
    let where = "";
    const gaps: string[] = [];
    const large: string[] = [];
    const { pool, draw } = campus(tier, (camera, pool) => {
      const id = missing(camera, pool);
      if (id) gaps.push(`${id} ${where}`);
      const share = pool.meshes[0]!.geometry.drawRange.count / whole;
      if (!(share < SHARE[tier])) large.push(`${share.toFixed(2)} ${where}`);
    });
    // Lighting first looks at every roof of the campus from below, once.
    const below = new OrthographicCamera(-3000, 3000, 3000, -3000, 0, 8000);
    below.position.y = -3000;
    below.lookAt(0, 0, 0);
    below.updateMatrixWorld();
    const [mesh] = pool.meshes;
    mesh!.onBeforeRender(null as never, null as never, below, mesh!.geometry, mesh!.material as never, null as never);
    expect(listed(pool)).toEqual(Uint32Array.from(parts, (p) => p.index.length));

    for (const [when, time] of Object.entries(TIMES)) {
      const sun = new Vector3(...sunAt(Date.parse(time)).direction);
      // Every place after the one before it. A new hour draws all squares at once, a search only the one whose turn it is.
      PLACES.forEach(([x, z], jump) => {
        for (let i = 0; i < 12; i++) {
          where = `at ${x}, ${z}, ${when}, picture ${i}`;
          draw(x, z, 1, sun, !jump && i < 6);
        }
      });
    }
    expect(gaps).toEqual([]);
    expect(large).toEqual([]);
  }, 60_000);

  test(`${tier}: a run across campus seldom writes the list anew, and back from an empty place the buildings are there at once`, () => {
    let maps = 0;
    const gaps: string[] = [];
    const { pool, draw } = campus(tier, (camera, pool) => {
      const id = ++maps % 25 ? null : missing(camera, pool);
      if (id) gaps.push(id);
    });
    const { index, drawRange } = pool.meshes[0]!.geometry;
    const sun = new Vector3(...sunAt(Date.parse(TIMES["late December"])).direction);
    draw(100, 32, 0, sun, true);
    const start = (index as BufferAttribute).version;
    // From the tower to EEEL at 5 m/s and 60 pictures a second, looking about.
    const seconds = 74;
    for (let i = 0; i < seconds * 60; i++) {
      const t = i / (seconds * 60);
      draw(100 - 148 * t, 32 - 338 * t, Math.sin(i / 60), sun);
    }
    expect(gaps).toEqual([]);
    expect((index as BufferAttribute).version - start).toBeLessThan(seconds / 2);

    for (let i = 0; i < 1000; i++) draw(20_000, 20_000, 0, sun, !i);
    expect(drawRange.count).toBe(0);
    draw(100, 32, 0, sun, true);
    expect(drawRange.count).toBeGreaterThan(0);
    expect(pool.meshes[0]!.visible).toBe(true);
  }, 60_000);
}

test("a building is there again after it was hidden, though the script has let go of its corners", () => {
  const owners = new Map(buildings.slice(0, 20).map((b, i) => [b.id, [parts[i]!]]));
  const pool = new Pool(owners, () => new MeshBasicNodeMaterial());
  const { index, attributes, drawRange, boundingSphere } = pool.meshes[0]!.geometry;
  const before = index!.array.slice();
  // What the graphics chip answers once it has a list.
  for (const list of [...Object.values(attributes), index!]) (list as BufferAttribute).onUploadCallback();
  expect(attributes["position"]!.array).toHaveLength(0);
  expect(boundingSphere!.radius).toBeGreaterThan(10);

  const third = buildings[2]!.id;
  pool.show(third, false);
  pool.update();
  expect(drawRange.count).toBe(before.length - parts[2]!.index.length);
  pool.show(third, true);
  pool.update();
  expect(drawRange.count).toBe(before.length);
  expect(index!.array).toEqual(before);
});
