import { PerspectiveCamera } from "three/webgpu";
import { expect, test, vi } from "vitest";
import cityStreets from "../../../data/city/streets.json";
import { PersonCamera } from "./camera";
import { underOf } from "./footing";
import { heapAt, heightAt } from "./site.testkit";
import { Follow } from "./route";
import { campus } from "./walkers.testkit";

vi.setConfig({ testTimeout: 60000 });

const { heaps } = cityStreets;
const FULL = { speed: 1, sprint: true };
const STAND = { angle: 0, push: 0, pace: 1, jump: false } as const;

test.each([0, 0.2])("nobody stands or walks inside a ploughed heap, with %s m of snow", async (depth) => {
  const topAt = (x: number, z: number) => heightAt(x, z) + heapAt(x, z, depth);
  const { walker, obstacles, footing } = await campus({ bare: true, heightAt: topAt, heapAt: (x, z) => heapAt(x, z, depth) });
  const camera = new PerspectiveCamera(54, 16 / 9, 0.1, 100);
  const view = new PersonCamera(camera, () => obstacles, underOf(footing));
  let [highest, buried, under] = [0, -Infinity, -Infinity];
  const stuck: string[] = [];
  for (const [x, z, radius] of heaps as [number, number, number][]) {
    walker.place(x, z, 0);
    highest = Math.max(highest, walker.y - heightAt(walker.x, walker.z));
    // Right across the middle, from one side to the other.
    const [from, to] = [{ x: x - radius - 2, z }, { x: x + radius + 2, z }];
    walker.place(from.x, from.z, 90);
    view.snap(walker);
    const follow = new Follow([from, to]);
    for (let i = 0; i < 60 * 12; i++) {
      const input = follow.next(walker.x, walker.z);
      if (!input) break;
      walker.step(input, FULL);
      view.update(1 / 60, walker, { turn: 0, tilt: 0, zoom: 1 }, { firstPerson: false, calm: false, guided: true });
      buried = Math.max(buried, topAt(walker.x, walker.z) - walker.y);
      under = Math.max(under, topAt(camera.position.x, camera.position.z) - camera.position.y);
    }
    if (Math.hypot(to.x - walker.x, to.z - walker.z) > 1.5) stuck.push(`${x}, ${z}`);
  }
  expect(buried).toBeLessThan(0.05);
  expect(under).toBeLessThan(0);
  // On some slopes the bare ground beside the heap is too steep to walk up. A heap itself stops nobody.
  expect(stuck.length, stuck.join("; ")).toBeLessThan(10);
  if (depth) expect(highest).toBeGreaterThan(0.7);
  else expect(highest).toBeLessThan(0.01);
});

test("a heap that grows lifts whoever stands there, and sets them down when it melts", async () => {
  let depth = 0;
  const { walker } = await campus({ bare: true, heightAt: (x, z) => heightAt(x, z) + heapAt(x, z, depth), heapAt: (x, z) => heapAt(x, z, depth) });
  const [x, z] = (heaps as [number, number, number][]).reduce((a, b) => (b[2] > a[2] ? b : a));
  walker.place(x, z, 0);
  const ground = walker.y;
  for (const [target, change] of [[0.3, 0.002], [0, -0.002]] as const) {
    while (Math.abs(depth - target) > 0.001) {
      depth += change;
      walker.step(STAND, FULL);
      expect(heightAt(walker.x, walker.z) + heapAt(walker.x, walker.z, depth) - walker.y).toBeLessThan(0.05);
    }
    for (let i = 0; i < 60; i++) walker.step(STAND, FULL);
    if (target) expect(walker.y).toBeGreaterThan(ground + 0.8);
  }
  expect(walker.y).toBeCloseTo(ground, 1);
});
