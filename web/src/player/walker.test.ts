import { readFileSync, readdirSync } from "node:fs";
import { BoxGeometry, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial } from "three/webgpu";
import { expect, test, vi } from "vitest";
import { seeded } from "../world/random";
import { CAMPUS } from "../world/world";
import { buildings, campus, roofs, terrain } from "./walkers.testkit";
import { PACE, STAND, TICK, TOP_SPEED, chance, type Input, type Walker } from "./walker";
import { wallMesh } from "./walls";

// These walk the whole campus, which takes a while on a busy machine.
vi.setConfig({ testTimeout: 120000 });

const FULL = { speed: 1, sprint: true };
const go = (angle: number, pace: 0 | 1 | 2 = 1): Input => ({ angle, push: 15, pace, jump: false });
const NORTH = 0, EAST = 64, SOUTH = 128;
const run = (walker: Walker, input: Input, seconds: number) => {
  for (let i = 0; i < seconds / TICK; i++) walker.step(input, FULL);
};
const flat = (x: number, z: number) => (void x, void z, 0);
const box = (w: number, h: number, d: number, x: number, y: number, z: number) => {
  const mesh = new Mesh(new BoxGeometry(w, h, d), new MeshBasicMaterial());
  mesh.position.set(x, y, z);
  return mesh;
};

test("reaches the agreed speeds in under a second and stops in about a metre and a half", async () => {
  const { walker } = await campus({ bare: true, heightAt: flat });
  for (const pace of [0, 1, 2] as const) {
    walker.place(0, 0, 0);
    run(walker, go(EAST, pace), 0.9);
    expect(walker.speed).toBeCloseTo(PACE[pace], 1);
    expect(walker.heading).toBeCloseTo(90, 0);
    const from = walker.x;
    run(walker, STAND, 1);
    expect(walker.speed).toBe(0);
    expect(walker.x - from).toBeLessThan(1.6);
  }
});

test("the game's speed limit takes hold within half a second", async () => {
  const { walker } = await campus({ bare: true, heightAt: flat });
  walker.place(0, 0, 0);
  run(walker, go(EAST, 2), 1);
  for (let i = 0; i < 30; i++) walker.step(go(EAST, 2), { speed: 0.35, sprint: true });
  expect(walker.speed).toBeLessThan(PACE[2] * 0.35 + 0.05);
});

test("City walls stop a person from every side, except at doors", { timeout: 60000 }, async () => {
  const { walker } = await campus();
  let tried = 0;
  let entered = 0;
  for (const building of buildings) {
    const xs = building.faces.flat().map((p) => p[0]);
    const zs = building.faces.flat().map((p) => p[2]);
    const [minX, maxX, minZ, maxZ] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
    // Buildings nobody has a path into must be fully closed.
    if (building.id === "1371864" || wallMesh(building, { lines: [], doors: [] }, (x, z) => terrain.heightAt(x, z)).indices.length === 0) continue;
    if (minX < -400 || maxX > 350 || minZ < -450 || maxZ > 450 || (maxX - minX) * (maxZ - minZ) < 60) continue;
    const [cx, cz] = [(minX + maxX) / 2, (minZ + maxZ) / 2];
    for (const [x, z, angle] of [[cx, maxZ + 3, NORTH], [cx, minZ - 3, SOUTH], [minX - 3, cz, EAST]] as const) {
      if (roofs.at(x, z)) continue;
      walker.place(x, z);
      if (roofs.at(walker.x, walker.z)) continue;
      tried++;
      run(walker, go(angle, 2), 4);
      if (roofs.at(walker.x, walker.z)?.id === building.id) entered++;
    }
  }
  console.log(`${tried} approaches, ${entered} ended inside through a doorway`);
  expect(tried).toBeGreaterThan(100);
  expect(entered / tried).toBeLessThan(0.25);
});

test("steps over a curb, up 35 cm and up a 40 degree slope, but not a 60 cm wall or a 55 degree slope", async () => {
  const height = { value: 0.15, slope: 0 };
  const { walker } = await campus({ bare: true, heightAt: (x) => (height.slope ? Math.max(0, x - 5) * height.slope : x > 5 ? height.value : 0) });
  const reach = (value: number, degrees = 0) => {
    height.value = value;
    height.slope = Math.tan((degrees * Math.PI) / 180);
    walker.place(0, 0, 90);
    run(walker, go(EAST), 4);
    return walker.x;
  };
  expect(reach(0.15)).toBeGreaterThan(12);
  expect(reach(0.34)).toBeGreaterThan(12);
  expect(reach(0, 40)).toBeGreaterThan(8);
  expect(reach(0.6)).toBeLessThan(5);
  expect(reach(0, 55)).toBeLessThan(6);
});

test("slides along a wall, a ledge and a row of posts instead of stopping", async () => {
  const slant = 80; // A little south of east, into the wall.
  const wall = await campus({ bare: true, heightAt: flat, solids: [box(40, 3, 1, 15, 1.5, 1.5)] });
  const ledge = await campus({ bare: true, heightAt: (_, z) => (z > 1 ? 2 : 0) });
  for (const { walker } of [wall, ledge]) {
    walker.place(0, 0, 90);
    run(walker, go(slant), 5);
    expect(walker.z).toBeLessThan(1.1);
    expect(walker.x).toBeGreaterThan(13);
  }
  const posts = await campus({ bare: true, heightAt: flat, posts: Array.from({ length: 30 }, (_, i) => [2 + i, 1, 0.2]) });
  posts.walker.place(0, 0, 90);
  run(posts.walker, go(slant), 6);
  expect(posts.walker.x).toBeGreaterThan(10);
  expect(posts.walker.z).toBeLessThan(1);
});

test("walks up a ramp onto a bridge, stays on it, and passes underneath it", async () => {
  const ramp = box(12, 0.3, 4, 0, 0, 0);
  ramp.rotation.z = (30 * Math.PI) / 180;
  ramp.position.set(9.95, 3, 0);
  const deck = box(20, 0.3, 4, 25, 6, 0);
  const { walker } = await campus({ bare: true, heightAt: flat, solids: [ramp, deck] });
  walker.place(0, 0, 90);
  run(walker, go(EAST), 8);
  expect(walker.x).toBeGreaterThan(20);
  expect(walker.y).toBeCloseTo(6.15, 1);
  run(walker, go(NORTH), 3);
  expect(walker.y).toBe(0);
  run(walker, go(SOUTH), 3);
  expect(walker.y).toBe(0);
  walker.place(25, 0, 90, 6);
  expect(walker.y).toBeCloseTo(6.15, 1);
});

test("goes through a door, down into a tunnel under a lawn and up again, and only there", async () => {
  // A City building from x 5 to 15 without any doorway cut into it.
  // Its corners go round to the left, as those of the City do: a wall has an inner and an outer side.
  const corners = [[5, -8], [5, 8], [15, 8], [15, -8]] as const;
  const faces = corners.map(([x, z], i) => {
    const [nx, nz] = corners[(i + 1) % 4]!;
    return [[x, 0, z], [nx, 0, nz], [nx, 6, nz], [x, 6, z]] as [number, number, number][];
  });
  // Its corridor starts 0.6 m outside the wall, dives to 4 m deep, runs under the lawn and comes up at x 36.
  const floorAt = (x: number, z: number, y: number) => {
    if (Math.abs(z) > 1.2 || x < 4.4 || x > 36) return null;
    const floor = x < 7 ? 0 : x < 14 ? -4 * ((x - 7) / 7) : x < 28 ? -4 : -4 + 4 * ((x - 28) / 8);
    return floor < y + 0.4 && floor > y - 1 ? floor : null;
  };
  const { walker } = await campus({ bare: true, heightAt: flat, floorAt, buildings: [{ id: "a", name: null, faces }] });
  walker.place(0, 4, 90);
  run(walker, go(EAST), 3);
  expect(walker.x).toBeLessThan(5);

  walker.place(0, 0, 90);
  run(walker, go(EAST), 6);
  expect(walker.x).toBeGreaterThan(17);
  expect(walker.y).toBe(-4);
  expect(walker.indoors).toBe(true);
  // No drawn wall here, but nobody climbs out through the lawn.
  run(walker, go(NORTH), 2);
  expect(walker.y).toBe(-4);
  walker.place(20, 0, 90);
  expect([walker.y, walker.indoors]).toEqual([0, false]);
  walker.place(20, 0, 90, -4);
  expect([walker.y, walker.indoors]).toEqual([-4, true]);
  run(walker, go(EAST), 6);
  expect(walker.x).toBeGreaterThan(37);
  expect([walker.y, walker.indoors]).toEqual([0, false]);
});

test("a building model can replace its City shape with its own walls", async () => {
  const wall = (x: number) => [[x, 0, -8], [x, 0, 8], [x, 6, 8], [x, 6, -8]] as [number, number, number][];
  const own = box(0.3, 6, 16, 9, 3, 0);
  own.userData.collider = "wall";
  const { walker } = await campus({ bare: true, heightAt: flat, solids: [own], buildings: [{ id: "a", name: null, faces: [wall(5)] }], replaced: ["a"] });
  walker.place(0, 0, 90);
  run(walker, go(EAST), 5);
  expect(walker.x).toBeGreaterThan(8);
  expect(walker.x).toBeLessThan(9);
});

test("a standing bus is solid and a moving car makes room for itself", async () => {
  const bus = { x: 6, y: 0, z: 0, heading: 0, length: 12, width: 2.6, speed: 0 };
  const { walker } = await campus({ bare: true, heightAt: flat, traffic: () => [bus] });
  walker.place(0, 0, 90);
  run(walker, go(EAST), 4);
  expect(walker.x).toBeGreaterThan(4);
  expect(walker.x).toBeLessThan(4.7);
  expect(walker.speed).toBeLessThan(0.5);

  // A car passes straight through where somebody stands: they end up beside it, not carried along.
  const car = { x: -20, y: 0, z: 0.3, heading: 90, length: 4.6, width: 1.9, speed: 11 };
  const other = await campus({ bare: true, heightAt: flat, traffic: () => [car] });
  other.walker.place(0, 0, 90);
  for (let i = 0; i < 240; i++) {
    car.x += 11 / 60;
    other.walker.step(STAND, FULL);
  }
  expect(Math.abs(other.walker.z - car.z)).toBeGreaterThan(1.1);
  expect(Math.abs(other.walker.x)).toBeLessThan(0.5);
});

test("the physics engine stays out of the files that load first", () => {
  const folder = new URL("./", import.meta.url);
  for (const file of readdirSync(folder)) {
    if (!file.endsWith(".ts") || file.includes(".test") || file === "obstacles.ts") continue;
    const text = readFileSync(new URL(file, folder), "utf8");
    expect(text, file).not.toMatch(/^import (?!type )[^;]*"(\.\/obstacles|@dimforge\/rapier3d-compat)"/m);
  }
});

test("jumps onto a low wall but not over a tall one", async () => {
  const { walker } = await campus({ bare: true, heightAt: flat, solids: [box(1, 0.6, 9, 5, 0.3, 0), box(1, 2, 9, 12, 1, 0)] });
  walker.place(0, 0, 90);
  run(walker, go(EAST), 3);
  expect(walker.x).toBeLessThan(4.6);
  for (let i = 0; i < 240; i++) walker.step({ ...go(EAST), jump: i % 40 === 0 }, FULL);
  expect(walker.x).toBeGreaterThan(8);
  expect(walker.x).toBeLessThan(11.6);
});

test("snow slows, ice stretches the stop and can make a runner stumble", async () => {
  const snowy = await campus({ bare: true, heightAt: flat, snow: 0.25 });
  snowy.walker.place(0, 0, 0);
  run(snowy.walker, go(EAST), 2);
  expect(snowy.walker.speed).toBeLessThan(PACE[1] * 0.7);

  const icy = await campus({ bare: true, heightAt: flat, slip: 1 });
  icy.walker.place(0, 0, 0);
  let stumbled = 0;
  for (let i = 0; i < 60 * 30; i++) {
    icy.walker.step(go(EAST, 2), FULL);
    if (icy.walker.stumble === 1) stumbled++;
  }
  expect(stumbled).toBeGreaterThan(1);
  const from = icy.walker.x;
  run(icy.walker, STAND, 3);
  expect(icy.walker.x - from).toBeGreaterThan(2.5);
});

test("a light object is knocked over, stays on the ground and does not stop the person", async () => {
  const cones = new InstancedMesh(new BoxGeometry(0.3, 0.7, 0.3).translate(0, 0.35, 0), new MeshBasicMaterial(), 2);
  cones.setMatrixAt(0, new Matrix4().makeTranslation(4, 0, 0.05));
  cones.setMatrixAt(1, new Matrix4().makeTranslation(4, 0, 6));
  cones.userData = { collider: "push", mass: 4 };
  const { walker } = await campus({ bare: true, heightAt: flat, solids: [cones] });
  walker.place(0, 0, 90);
  run(walker, go(EAST, 2), 3);
  const [hit, missed] = [new Matrix4(), new Matrix4()];
  cones.getMatrixAt(0, hit);
  cones.getMatrixAt(1, missed);
  expect(walker.x).toBeGreaterThan(14);
  expect(Math.hypot(hit.elements[12]! - 4, hit.elements[14]!)).toBeGreaterThan(0.5);
  expect(hit.elements[13]).toBeGreaterThan(-0.05);
  expect(hit.elements[13]).toBeLessThan(0.8);
  expect(missed.elements[12]).toBe(4);
});

/** Presses random buttons for a while, on the real campus. */
function wander(seed: number): (i: number) => Input {
  const random = seeded(seed);
  let input = STAND;
  return (i) => {
    if (i % 25 === 0) input = { angle: Math.floor(random() * 256), push: Math.floor(random() * 16), pace: Math.floor(random() * 3) as 0 | 1 | 2, jump: random() < 0.15 };
    return input;
  };
}

test("things of another season are not solid, also when the season changes beside the person", async () => {
  const bench = box(1, 1, 4, 3, 0.5, 0);
  const cones = new InstancedMesh(new BoxGeometry(0.4, 0.7, 0.4).translate(0, 0.35, 0), new MeshBasicMaterial(), 1);
  cones.setMatrixAt(0, new Matrix4().makeTranslation(1.2, 0, 0));
  cones.userData = { collider: "push", mass: 4 };
  bench.userData.away = cones.userData.away = true;
  const { walker, obstacles } = await campus({ bare: true, heightAt: flat, solids: [bench, cones] });
  walker.place(0, 0, 90);
  expect(obstacles.size).toBe(0);
  run(walker, go(EAST), 2);
  expect(walker.x).toBeGreaterThan(5);

  walker.place(0, 0, 90);
  bench.userData.away = cones.userData.away = false;
  run(walker, go(EAST), 2);
  expect(walker.x).toBeLessThan(2.3);
  expect(obstacles.size).toBe(2);

  bench.userData.away = cones.userData.away = true;
  run(walker, go(EAST), 2);
  expect(walker.x).toBeGreaterThan(5);
  // Coming back on top of somebody moves them out of it.
  walker.place(3, 0, 90);
  bench.userData.away = false;
  run(walker, STAND, 1);
  expect(obstacles.blocked(walker.x, walker.y, walker.z)).toBe(false);
});

test("the same inputs give exactly the same path, whatever happened before", async () => {
  const path = async (detour: boolean) => {
    const { walker } = await campus({ slip: 0.6 });
    if (detour) walker.place(-200, -30), run(walker, go(NORTH, 2), 5);
    walker.place(60, -20, 220);
    const next = wander(7);
    let trace = 0;
    for (let i = 0; i < 60 * 120; i++) walker.step(next(i), FULL), trace += walker.x * walker.z * (i % 7);
    return [walker.x, walker.y, walker.z, walker.vx, trace];
  };
  expect(await path(false)).toEqual(await path(true));
});

test("10,000 random pushes never leave the world, sink into the ground or break the speed limit", { timeout: 60000 }, async () => {
  const { walker } = await campus();
  const random = seeded(3);
  walker.place(60, -20);
  for (let i = 0; i < 10000; i++) {
    if (i % 200 === 0) walker.place(CAMPUS.minX + random() * 1848, CAMPUS.minZ + random() * 1592);
    // Shoved in any direction, up to 60 m/s, as if hit by a train.
    walker.vx += (random() - 0.5) * 120 * (random() < 0.3 ? 1 : 0.1);
    walker.vz += (random() - 0.5) * 120 * (random() < 0.3 ? 1 : 0.1);
    walker.vy = random() < 0.1 ? random() * 20 : walker.vy;
    if (walker.vy > 0) walker.grounded = false;
    for (let k = 0; k < 4; k++) walker.step(STAND, FULL);
    expect(walker.x >= CAMPUS.minX && walker.x <= CAMPUS.maxX && walker.z >= CAMPUS.minZ && walker.z <= CAMPUS.maxZ).toBe(true);
    expect(walker.y).toBeGreaterThan(terrain.heightAt(walker.x, walker.z) - 0.001);
  }
  const next = wander(11);
  walker.place(60, -20);
  for (let i = 0; i < 60 * 60; i++) {
    const { x, z } = walker;
    walker.step(next(i), FULL);
    expect(Math.hypot(walker.x - x, walker.z - z)).toBeLessThan(TOP_SPEED * TICK + 1e-6);
  }
});

test("a dropped person lands on the ground and nothing breaks with bad numbers", async () => {
  const { walker } = await campus();
  walker.place(60, -20);
  walker.y += 30;
  walker.grounded = false;
  run(walker, STAND, 4);
  expect(walker.y).toBeCloseTo(terrain.heightAt(walker.x, walker.z), 5);
  walker.x = NaN;
  run(walker, STAND, 1);
  expect(walker.x).toBeCloseTo(60, 0);
});

test("the spread of slippery spots is even", () => {
  let low = 0;
  for (let i = 0; i < 100; i++) for (let k = 0; k < 100; k++) if (chance(i - 50, k - 50) < 0.2) low++;
  expect(low).toBeGreaterThan(1800);
  expect(low).toBeLessThan(2200);
});
