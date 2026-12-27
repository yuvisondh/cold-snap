import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { PerspectiveCamera, Vector3, type BufferGeometry } from "three/webgpu";
import { expect, test } from "vitest";
import { Terrain } from "../world/terrain";
import { CAMPUS } from "../world/world";
import { Arc } from "./arc";
import { drawnHeight } from "./lie";
import { LOOK, LOOK_STEP, nearGeometry } from "./near";
import { DROP, landGeometry, meta, read, roofGeometry, treeGeometry, type Tier } from "./shape";

const file = (path: string) => {
  const raw = readFileSync(new URL(`../../../data/${path}`, import.meta.url));
  const bytes = raw[0] === 0x1f && raw[1] === 0x8b ? gunzipSync(raw) : raw;
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
};
const terrain = new Terrain(new Uint16Array(file("city/terrain.bin")));
const heightAt = (x: number, z: number) => terrain.heightAt(x, z);
const build = (tier: Tier) => {
  const data = read(file(`distance/${tier}.bin`), tier);
  const land = landGeometry(data, heightAt);
  const ground = drawnHeight(land, data.spokes, heightAt);
  return { data, land, ground, roofs: roofGeometry(data), near: nearGeometry(data.near, ground), trees: treeGeometry(data) };
};
const parts = ({ land, roofs, near, trees }: ReturnType<typeof build>): BufferGeometry[] => [land, roofs, near, trees];

test("the drawn campus and the hole in the land are the same rectangle", () => {
  const [[x, z], [hx, hz]] = [meta.middle, meta.half] as [[number, number], [number, number]];
  expect([x - hx, x + hx, z - hz, z + hz]).toEqual([CAMPUS.minX, CAMPUS.maxX, CAMPUS.minZ, CAMPUS.maxZ]);
});

/** Places a visitor or a photo can look from, with the wide picture of a laptop. */
function* cameras(): Generator<PerspectiveCamera> {
  const camera = new PerspectiveCamera(60, 16 / 9, 0.1, 200_000);
  for (const [x, z] of [[-324, 52], [-1160, 360], [560, 800], [-1200, -700], [560, -700], [-324, 830]] as const) {
    for (const up of [1.7, 25, 110, 300]) {
      for (let k = 0; k < 12; k++) {
        for (const tilt of [0, -0.35]) {
          camera.position.set(x, heightAt(x, z) + up, z);
          const angle = (k / 12) * 2 * Math.PI;
          camera.lookAt(x + Math.sin(angle), camera.position.y + tilt, z - Math.cos(angle));
          camera.updateMatrixWorld();
          yield camera;
        }
      }
    }
  }
}

for (const [tier, most] of [["laptop", 150_000], ["phone", 50_000]] as const) {
  test(`${tier}: few triangles in the worst view, and none left out that shows`, () => {
    const all = parts(build(tier)).map((geometry) => {
      // Every triangle by one corner; those must be found in the drawn part whenever they are in view.
      const [position, index] = [geometry.getAttribute("position"), geometry.index!];
      const corners = Array.from({ length: Math.floor(index.count / 3 / 97) }, (_, i) => index.getX(i * 97 * 3));
      return { geometry, position, corners, stamp: new Uint16Array(position.count), arc: new Arc(geometry, geometry.userData.pieces, meta.middle) };
    });
    let worst = 0;
    let where = "";
    let missed = 0;
    let view = 0;
    const point = new Vector3();
    for (const camera of cameras()) {
      let drawn = 0;
      view++;
      for (const { geometry, position, corners, stamp, arc } of all) {
        arc.aim(camera);
        const { start, count } = geometry.drawRange;
        drawn += count / 3;
        const order = geometry.index!.array;
        for (let i = start; i < start + count; i++) stamp[order[i]!] = view;
        for (const v of corners) {
          point.fromBufferAttribute(position, v).project(camera);
          if (Math.abs(point.x) < 1 && Math.abs(point.y) < 1 && point.z < 1 && point.z > -1 && stamp[v] !== view) missed++;
        }
      }
      if (drawn > worst) [worst, where] = [drawn, `${camera.position.toArray().map(Math.round)} towards ${camera.getWorldDirection(point).toArray().map((v) => v.toFixed(2))}`];
    }
    console.log(tier, "worst view", Math.round(worst), "triangles from", where, "all around", all.map(({ geometry }) => geometry.index!.count / 6));
    expect(missed).toBe(0);
    expect(worst).toBeLessThan(most);
  }, 60_000);

  test(`${tier}: sound numbers, all facing out`, () => {
    const made = build(tier);
    for (const part of parts(made)) {
      const [position, index] = [part.getAttribute("position"), part.index!];
      expect(position.array.every(Number.isFinite)).toBe(true);
      let highest = 0;
      for (let i = 0; i < index.count; i++) highest = Math.max(highest, index.getX(i));
      expect(highest).toBe(position.count - 1);
    }
    // Seen from above, ground and roofs must show their front.
    const up = made.land.getAttribute("normal");
    for (let i = 0; i < up.count; i++) expect(up.getY(i)).toBeGreaterThan(0);
    for (const roofs of [made.roofs, made.near]) {
      const [at, order, normal] = [roofs.getAttribute("position"), roofs.index!, roofs.getAttribute("normal")];
      // Slivers of less than 0.05 m² may lean any way.
      let wrong = 0;
      for (let i = 0; i < order.count; i += 3) {
        const [a, b, c] = [order.getX(i), order.getX(i + 1), order.getX(i + 2)];
        const u = [at.getX(b) - at.getX(a), at.getY(b) - at.getY(a), at.getZ(b) - at.getZ(a)] as const;
        const v = [at.getX(c) - at.getX(a), at.getY(c) - at.getY(a), at.getZ(c) - at.getZ(a)] as const;
        const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]] as const;
        if (n[0] * normal.getX(a) + n[1] * normal.getY(a) + n[2] * normal.getZ(a) < -0.1 || normal.getY(a) < -0.02) wrong++;
      }
      expect(wrong).toBe(0);
    }
  });

  test(`${tier}: walls of the first blocks reach their roofs, and stand in the ground`, () => {
    const { near, data } = build(tier);
    const [position, more, uv] = ["position", "more", "uv"].map((name) => near.getAttribute(name)!);
    let lowest = 0;
    let strays = 0;
    for (let i = 0; i < position!.count; i++) {
      const [x, z] = [position!.getX(i), position!.getZ(i)];
      const away = Math.max(CAMPUS.minX - x, x - CAMPUS.maxX, CAMPUS.minZ - z, z - CAMPUS.maxZ);
      if (Number.isNaN(uv!.getX(i) + more!.getX(i)) || away > 620) strays++;
      if (uv!.getY(i) < 0) lowest = Math.min(lowest, uv!.getY(i));
    }
    expect(strays).toBe(0);
    expect(lowest).toBeLessThan(-1);
    expect(near.userData.pieces.length).toBeGreaterThan(data.near.blocks);
  });

  test(`${tier}: the land starts at the campus edge at the same height, tucked under it`, () => {
    const { land, data } = build(tier);
    const at = land.getAttribute("position");
    const row = data.rings.length + 1;
    for (let i = 0; i < data.spokes.length; i++) {
      const [x, y, z] = [at.getX(i * row + 1), at.getY(i * row + 1), at.getZ(i * row + 1)];
      const inside = Math.max(CAMPUS.minX - x, x - CAMPUS.maxX, CAMPUS.minZ - z, z - CAMPUS.maxZ);
      expect(Math.abs(inside)).toBeLessThan(0.01);
      expect(Math.abs(y - heightAt(x, z))).toBeLessThan(0.01);
      expect(at.getY(i * row)).toBeLessThan(heightAt(at.getX(i * row), at.getZ(i * row)) - 1);
    }
  });

  test(`${tier}: the land beyond follows the campus ground all along the edge and never lies over it`, () => {
    const { land } = build(tier);
    const [at, order] = [land.getAttribute("position"), land.index!];
    const inside = (v: number) => Math.min(at.getX(v) - CAMPUS.minX, CAMPUS.maxX - at.getX(v), at.getZ(v) - CAMPUS.minZ, CAMPUS.maxZ - at.getZ(v));
    // Further in it would cover the railway in its cutting south of the station.
    for (let v = 0; v < at.count; v++) expect(inside(v), `point ${v}`).toBeLessThan(DROP.in + 0.01);
    let [metres, worst] = [0, 0];
    for (let i = 0; i < order.count; i++) {
      const [a, b] = [order.getX(i), order.getX(i % 3 === 2 ? i - 2 : i + 1)];
      if (Math.abs(inside(a)) > 0.01 || Math.abs(inside(b)) > 0.01) continue;
      const long = Math.hypot(at.getX(b) - at.getX(a), at.getZ(b) - at.getZ(a));
      metres += long;
      for (let m = 0; m <= long; m += 0.5) {
        const [x, y, z] = (["getX", "getY", "getZ"] as const).map((of) => at[of](a) + ((at[of](b) - at[of](a)) * m) / long) as [number, number, number];
        worst = Math.max(worst, Math.abs(y - heightAt(x, z)));
      }
    }
    // Once for the land and once for the drop.
    expect(metres / 2).toBeCloseTo(2 * (CAMPUS.maxX - CAMPUS.minX + CAMPUS.maxZ - CAMPUS.minZ), 0);
    expect(worst).toBeLessThan(0.3);
  });

  test(`${tier}: garden fences stand on the land as it is drawn`, () => {
    const { land, ground, near } = build(tier);
    // The ground the fences ask for is that of the triangles: compared in the middle of each one near campus.
    const [at, order] = [land.getAttribute("position"), land.index!];
    let [asked, wrong] = [0, 0];
    for (let i = 0; i < order.count; i += 3) {
      const [x, y, z] = (["getX", "getY", "getZ"] as const).map((of) => (at[of](order.getX(i)) + at[of](order.getX(i + 1)) + at[of](order.getX(i + 2))) / 3) as [number, number, number];
      const away = Math.max(CAMPUS.minX - x, x - CAMPUS.maxX, CAMPUS.minZ - z, z - CAMPUS.maxZ);
      if (away < 0.01 || away > 500) continue;
      asked++;
      if (Math.abs(ground(x, z) - y) > 0.01) wrong++;
    }
    expect(asked).toBeGreaterThan(1000);
    expect(wrong).toBe(0);
    const [spot, tint] = [near.getAttribute("position"), near.getAttribute("tint")];
    let [panels, off] = [0, 0];
    for (let i = 0; i < spot.count; i++) {
      if (Math.round((tint.getW(i) * 255) / LOOK_STEP) !== LOOK.fence) continue;
      // Four corners each, the two lower ones first and 20 cm in the ground.
      for (let share = 0; share <= 1; share += 0.05) {
        const [x, y, z] = (["getX", "getY", "getZ"] as const).map((of) => spot[of](i) + (spot[of](i + 1) - spot[of](i)) * share) as [number, number, number];
        off = Math.max(off, Math.abs(y + 0.2 - ground(x, z)));
      }
      i += 3;
      panels++;
    }
    expect(panels).toBeGreaterThan(400);
    // 10 cm, and a hair for kinks between the points looked at.
    expect(off).toBeLessThan(0.13);
  });
}
