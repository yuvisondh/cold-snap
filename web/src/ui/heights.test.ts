import { Mesh } from "three/webgpu";
import { expect, test } from "vitest";
import { STATION } from "../nav";
import { nav, terrain } from "../player/walkers.testkit";
import { buildStation } from "../vehicles/station";
import { followFloor } from "./heights";

const heightAt = (x: number, z: number) => terrain.heightAt(x, z);

test("a route from the station runs over the bridge, down the stairs and on along the ground", () => {
  const route = nav.route(STATION, "ENA", { preferIndoor: false, stepFree: false }, heightAt)!;
  followFloor(route, 10, { solids: [new Mesh(buildStation(heightAt, "laptop").solid.surfaceGeometry())], indoor: null, heightAt });
  const points = route.steps.flatMap((step) => step.points);
  expect(points[0]!.y).toBeCloseTo(10, 0);
  // The end of the deck, 30 m on, and the foot of the stairs right below it.
  const above = points.filter((p) => Math.hypot(p.x - 394.14, p.z + 229.2) < 4).map((p) => Math.round(p.y));
  expect(above).toContain(10);
  expect(above).toContain(4);
  const end = points.at(-1)!;
  expect(end.y).toBeCloseTo(heightAt(end.x, end.z), 1);
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1]!, points[i]!];
    expect(Math.abs(b.y - a.y), `between points ${i - 1} and ${i}`).toBeLessThan(0.6 + 0.75 * Math.hypot(b.x - a.x, b.z - a.z));
  }
});

test("without a deck a route stays on the ground", () => {
  const route = nav.route("AD", "ICT", { preferIndoor: false, stepFree: false }, heightAt)!;
  const [start] = route.steps[0]!.points;
  followFloor(route, start!.y, { solids: [], indoor: null, heightAt });
  for (const p of route.steps.flatMap((step) => step.points)) expect(p.y).toBeCloseTo(heightAt(p.x, p.z), 5);
});
