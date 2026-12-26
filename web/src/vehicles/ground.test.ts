import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Ground } from "./ground";
import { Line } from "./line";
import { onDeck } from "./overpass";

/** Terrain at 0 m and drawn ground 0.1 m lower, counting how often the slow one is asked. */
function fake() {
  const asked = { count: 0 };
  const world = { terrain: { heightAt: () => 0 }, heightAt: () => (asked.count++, -0.1) };
  return { ground: new Ground(world as unknown as ConstructorParameters<typeof Ground>[0]), asked };
}

/** The camera has stood here long enough for streets to have the exact ground ready. */
function arrive(ground: Ground, x: number, z: number): void {
  ground.begin(x, z);
  now += 4000;
  ground.begin(x, z);
}

// The clock stands still, so a busy machine cannot use up a frame's share of time.
let now = 0;
beforeEach(() => {
  now = 0;
  vi.spyOn(performance, "now").mockImplementation(() => now);
});
afterEach(() => void vi.restoreAllMocks());

test("nothing asks for exact heights before the first frame or far from the camera", () => {
  const { ground, asked } = fake();
  const road = new Line([[0, 0], [400, 0]], 2, false).drapeLater(ground);
  for (let s = 0; s < 400; s += 1) expect(road.at(s).y).toBe(0);
  arrive(ground, 200, 500);
  for (let s = 0; s < 400; s += 1) road.at(s);
  expect(asked.count).toBe(0);
});

test("a road near the camera gets its exact height once that has loaded, and keeps it", () => {
  const { ground, asked } = fake();
  const road = new Line([[0, 0], [400, 0]], 2, false).drapeLater(ground);
  road.at(200);
  ground.begin(200, 0);
  expect(road.at(200).y).toBe(0);
  arrive(ground, 200, 0);
  expect(road.at(200).y).toBeCloseTo(-0.1, 5);
  expect(road.at(300).y).toBe(0);
  const before = asked.count;
  arrive(ground, 1000, 0);
  expect(road.at(200).y).toBeCloseTo(-0.1, 5);
  expect(asked.count).toBe(before);
});

test("when a frame's share of time is used up, the rest waits for the next frame", () => {
  const { ground, asked } = fake();
  arrive(ground, 0, 0);
  now += 5;
  expect(ground.exact(1, 1)).toBeNull();
  expect(asked.count).toBe(0);
  ground.begin(0, 0);
  expect(ground.exact(1, 1)).toBe(-0.1);
});

test("the bridge deck never drops to the ground below it", () => {
  const { ground } = fake();
  arrive(ground, 247, -563);
  const deck = onDeck(ground.rough, ground.exact);
  expect(deck(247.7, -562.9)).toBeCloseTo(0, 5);
  expect(deck(230, -590)).toBeCloseTo(-0.1, 5);
});
