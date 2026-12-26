import { Mesh } from "three/webgpu";
import { expect, test, vi } from "vitest";
import { STATION } from "../nav";
import { buildStation } from "../vehicles/station";
import { Follow } from "./route";
import { campus, nav, places, terrain } from "./walkers.testkit";

// These walk the whole campus, which takes a while on a busy machine.
vi.setConfig({ testTimeout: 120000 });

const FULL = { speed: 1, sprint: true };
const heightAt = (x: number, z: number) => terrain.heightAt(x, z);
const station = buildStation(heightAt, "laptop");
const onStation = () => campus({ solids: [new Mesh(station.solid.surfaceGeometry())] });
/** Along the platform to the south and across it to the east, in metres from its middle. */
const spot = (a: number, b: number) => ({ x: 434.5 + 0.4433 * a + 0.8964 * b, z: -226.5 + 0.8964 * a - 0.4433 * b });

test("walks from the station's upper doors over the bridge and along real routes to every building", { timeout: 120000 }, async () => {
  const { walker } = await onStation();
  const failures: string[] = [];
  for (const { id } of places) {
    const route = nav.route(STATION, id, { preferIndoor: false, stepFree: false }, heightAt);
    if (!route) { failures.push(`${id}: no route`); continue; }
    const points = route.steps.flatMap((s) => s.points);
    walker.place(points[0]!.x, points[0]!.z, 0, 10);
    if (Math.abs(walker.y - 10) > 0.3) { failures.push(`starts at height ${walker.y.toFixed(1)}`); break; }
    const follow = new Follow(points);
    for (let input = follow.next(walker.x, walker.z); input; input = follow.next(walker.x, walker.z)) walker.step(input, FULL);
    const end = points.at(-1)!;
    const left = Math.hypot(end.x - walker.x, end.z - walker.z);
    // The follower stops 1.5 m before the end of the line, which can be a little beside it.
    if (left > 2) failures.push(`${id}: ${left.toFixed(0)} m short at ${walker.x.toFixed(1)}, ${walker.y.toFixed(1)}, ${walker.z.toFixed(1)}`);
  }
  expect(failures).toEqual([]);
});

test("walks from the platform up the station stairs to the bridge", async () => {
  const { walker } = await onStation();
  const start = spot(20, 1);
  walker.place(start.x, start.z, 0);
  expect(walker.y).toBeLessThan(6);
  const line = [start, spot(12, 0.4), spot(0, 0.4), spot(-10, 0.4), spot(-20.85, 0.4), spot(-20.85, -12)];
  const follow = new Follow(line);
  for (let input = follow.next(walker.x, walker.z); input; input = follow.next(walker.x, walker.z)) walker.step(input, FULL);
  const end = line.at(-1)!;
  expect(Math.hypot(end.x - walker.x, end.z - walker.z), `at ${walker.x.toFixed(1)}, ${walker.y.toFixed(1)}, ${walker.z.toFixed(1)}`).toBeLessThan(1.5);
  expect(walker.y).toBeCloseTo(10, 0);
});
