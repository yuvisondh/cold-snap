import { Mesh } from "three/webgpu";
import { expect, test } from "vitest";
import { campus } from "../player/walkers.testkit";
import type { Walker } from "../player/walker";
import { drawn, terrain } from "./drawn.testkit";
import { across, PLATFORM, STATION } from "./place";
import { buildStation } from "./station";
import { redLine, trackPieces } from "./track";

const land = (x: number, z: number) => terrain.heightAt(x, z);
const { north, south, crossovers } = redLine(land);
/** What vehicles puts into `world.solids`. The drawn ground has a trench of 3.4 m under the stones. */
const solids = [buildStation(land, "laptop").solid, ...trackPieces(north, south, crossovers, land, "laptop").map((piece) => piece.ballast)].map((b) => new Mesh(b.surfaceGeometry()));

/** Walks so many metres in a direction and calls `look` after every step. */
function walk(walker: Walker, dx: number, dz: number, metres: number, look?: () => void): void {
  const angle = Math.round((Math.atan2(dx, -dz) / (2 * Math.PI)) * 256) & 255;
  for (let i = 0; i < (metres / 1.6) * 60; i++) {
    walker.step({ angle, push: 15, pace: 0, jump: false }, { speed: 1, sprint: true });
    look?.();
  }
}

/** Metres from the middle of the nearer track, and from its rails down to the person's feet. */
function rails({ x, y, z }: Walker): { beside: number; below: number } {
  const [n, s] = [north.nearest(x, z), south.nearest(x, z)];
  const [line, near] = n.distance < s.distance ? [north, n] : [south, s];
  return { beside: near.distance, below: line.at(near.s).y - y };
}

test("people who cross the tracks walk on the stones", async () => {
  const { walker } = await campus({ heightAt: drawn, solids });
  for (const s of [110, 155, 200, 245, 290, 515, 560, 605, 650, 695]) {
    const p = north.at(s);
    const gap = south.nearest(p.x, p.z).distance;
    for (const [from, way] of [[7, 1], [-gap - 7, -1]] as const) {
      walker.place(p.x - p.dz * from, p.z + p.dx * from, 0);
      let [deepest, closest] = [0, Infinity];
      walk(walker, p.dz * way, -p.dx * way, gap + 14, () => {
        const { beside, below } = rails(walker);
        closest = Math.min(closest, beside);
        if (beside < 3) deepest = Math.max(deepest, below);
      });
      const place = `at ${p.x.toFixed(0)}, ${p.z.toFixed(0)}`;
      expect(closest, place).toBeLessThan(0.5);
      expect(deepest, place).toBeLessThan(0.7);
    }
  }
}, 60000);

test("the step down from the platform is about a metre, and people can walk away along the track", async () => {
  const { walker } = await campus({ heightAt: drawn, solids });
  const [ax, az] = STATION.across;
  // The last is the corner at (421, -266), where the railings end.
  for (const [a, b, way] of [[20, 4, 1], [20, -1.5, -1], [-20, 4, 1], [-40, 5.2, 1]] as const) {
    walker.place(STATION.x + STATION.along[0] * a + ax * b, STATION.z + STATION.along[1] * a + az * b, 0, PLATFORM.y);
    const top = walker.y;
    walk(walker, ax * way, az * way, 3);
    expect(rails(walker).beside, `from ${a}, ${b}`).toBeLessThan(1.8);
    expect(top - walker.y, `from ${a}, ${b}`).toBeGreaterThan(0.9);
    expect(top - walker.y, `from ${a}, ${b}`).toBeLessThan(1.3);
  }
  walk(walker, -STATION.along[0], -STATION.along[1], 60);
  expect(across(walker.x, walker.z)[0]).toBeLessThan(PLATFORM.start - 40);
  expect(rails(walker).below).toBeLessThan(0.3);
}, 60000);

test("people who drop into the cutting south of the station can walk out again", async () => {
  const { walker } = await campus({ heightAt: drawn, solids });
  // From the land above the wall, 2 to 3 m up, on the side of the road and on the side of the houses.
  for (const [s, from, way] of [[66, 5, 1], [84, 5, 1], [66, -9, -1], [96, -9, -1]] as const) {
    const p = north.at(s);
    const place = `at ${p.x.toFixed(0)}, ${p.z.toFixed(0)}, ${from}`;
    walker.place(p.x - p.dz * from, p.z + p.dx * from, 0);
    expect(-rails(walker).below, place).toBeGreaterThan(1.2);
    walk(walker, p.dz * way, -p.dx * way, 5);
    expect(rails(walker).beside, place).toBeLessThan(3);
    expect(Math.abs(rails(walker).below), place).toBeLessThan(0.7);
    for (let next = s + 6; next < 200; next += 6) {
      const { x, z } = north.at(next);
      walk(walker, x - walker.x, z - walker.z, Math.hypot(x - walker.x, z - walker.z));
    }
    const { dx, dz } = north.at(200);
    walk(walker, dz, -dx, 20);
    expect(rails(walker).beside, place).toBeGreaterThan(5);
  }
}, 60000);
