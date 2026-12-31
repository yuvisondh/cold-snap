import { BoxGeometry, Mesh, MeshBasicMaterial } from "three/webgpu";
import { expect, test } from "vitest";
import { Search } from "./put";
import { CAMPUS } from "../world/world";
import { floors, site } from "./site.testkit";
import { campus, roofs } from "./walkers.testkit";

const wall = (w: number, d: number, x: number, z: number) => {
  const mesh = new Mesh(new BoxGeometry(w, 3, d), new MeshBasicMaterial());
  mesh.position.set(x, 1.5, z);
  mesh.updateMatrixWorld();
  return mesh;
};
/** A yard of 6 by 6 m round 0, 0. Its wall to the east has a gap of so many metres. */
const yard = (gap: number) => [
  wall(6.4, 0.2, 0, -3.1), wall(6.4, 0.2, 0, 3.1), wall(0.2, 6.4, -3.1, 0),
  ...[-1, 1].map((side) => wall(0.2, 3.1 - gap / 2, 3.1, side * (1.55 + gap / 4))),
];
const search = async (gap: number, floorAt?: (x: number, z: number) => number | null) => {
  const { obstacles, footing } = await campus({ bare: true, heightAt: () => 0, solids: yard(gap), floorAt });
  return (x = 0, z = 0) => new Search(obstacles, footing, x, z);
};

test("whoever stands in a yard gets out through a gap that a body fits through, and only then", async () => {
  expect((await search(0))().wayOut(0)).toBeNull();
  expect((await search(0.5))().wayOut(0)).toBeNull();
  const way = (await search(1.2))().wayOut(0)!;
  expect(Math.hypot(...way.at(-1)!)).toBeGreaterThan(16);
  // Step by step, and through the gap.
  for (const [i, [x, z]] of way.entries()) if (i) expect(Math.hypot(x - way[i - 1]![0], z - way[i - 1]![1])).toBeLessThan(0.5);
  expect(way.filter(([x, z]) => Math.max(Math.abs(x), Math.abs(z)) < 3.4 && Math.max(Math.abs(x), Math.abs(z)) > 2.9).every(([x, z]) => x > 0 && Math.abs(z) < 0.4)).toBe(true);
});

test("a room is a way out as well", async () => {
  const way = (await search(0, (x, z) => (x < -2 && Math.abs(z) < 1 ? 0 : null)))().wayOut(0)!;
  expect(way.at(-1)![0]).toBeLessThan(-2);
});

test("nobody is put into a closed yard, and in an open one everybody stays where they are", async () => {
  const [x, z] = (await search(0))(2.5).nearest(0, () => 0)!;
  expect(x).toBeGreaterThan(3.2);
  expect(Math.abs(z)).toBeLessThan(1);
  expect((await search(1.2))(2.5).nearest(0, () => 0)).toEqual([2.5, 0]);
});

test("nobody is put down beyond the end of the campus", async () => {
  const end = CAMPUS.maxX - 4;
  const { walker } = await campus({ bare: true, heightAt: () => 0, solids: [wall(1.2, 60, end - 0.4, 0)] });
  // The nearest free spot is outside, and from there the first step would lead back through the wall.
  walker.place(end + 2, 0);
  expect(walker.x).toBeLessThan(end - 1);
  walker.step({ angle: 0, push: 0, pace: 0, jump: false }, { speed: 1, sprint: true });
  expect(walker.x).toBeLessThan(end - 1);
});

test.each([0, 0.2])("whoever is put down on open ground stands exactly there, with %s m of snow", async (snow) => {
  const { walker, obstacles, footing } = await site(snow);
  const moved: string[] = [];
  let places = 0;
  for (let x = -1000; x < 450; x += 23) for (let z = -480; z < 420; z += 23) {
    const y = footing.heightAt(x, z);
    if (roofs.at(x, z) || floors.floorAt(x, z, y) !== null) continue;
    obstacles.finish(x, z);
    obstacles.indoors = false;
    // Nothing stands within three metres.
    const free = Array.from({ length: 16 }, (_, i) => (i / 8) * Math.PI).every((a) => obstacles.clearance(x, y + 1, z, Math.sin(a), 0, -Math.cos(a), 3, false) === 3);
    if (!free || obstacles.blocked(x, y, z)) continue;
    places++;
    walker.place(x, z);
    if (walker.x !== x || walker.z !== z) moved.push(`${x}, ${z} to ${walker.x.toFixed(1)}, ${walker.z.toFixed(1)}`);
  }
  expect(places).toBeGreaterThan(1000);
  expect(moved).toEqual([]);
}, 60_000);

test("a search in the largest closed place takes no longer than a picture or two", async () => {
  // 20 m of open ground inside walls, so no way leads out and every place is looked at.
  const { obstacles, footing } = await campus({ bare: true, heightAt: () => 0, solids: [wall(20, 0.2, 0, -10), wall(20, 0.2, 0, 10), wall(0.2, 20, -10, 0), wall(0.2, 20, 10, 0)] });
  let looks = 0;
  const { blocked } = obstacles;
  obstacles.blocked = (...at) => (looks++, blocked.apply(obstacles, at));
  expect(new Search(obstacles, footing, 0, 0).nearest(0, () => 0)).toBeNull();
  expect(looks).toBeLessThan(1500);
});

test("whoever has room stays there when no way out is found in time, and nobody is looked after for longer than that", async () => {
  // The same place. The doors nearby lead nowhere either.
  const { walker, obstacles, footing } = await campus({ bare: true, heightAt: () => 0, solids: [wall(20, 0.2, 0, -10), wall(20, 0.2, 0, 10), wall(0.2, 20, -10, 0), wall(0.2, 20, 10, 0)] });
  footing.doorsNear = () => Array.from({ length: 12 }, (_, i) => ({ x: i - 6, z: 9.6 }));
  let looks = 0;
  const { blocked } = obstacles;
  obstacles.blocked = (...at) => (looks++, blocked.apply(obstacles, at));
  for (const [x, z, stays] of [[0, 0, true], [3, -4, true], [9.6, 0, false], [9.85, 0, false]] as const) {
    looks = 0;
    walker.place(x, z);
    expect(looks).toBeLessThan(1800);
    if (stays) expect([walker.x, walker.z]).toEqual([x, z]);
  }
});
