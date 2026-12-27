import type { InstancedBufferGeometry } from "three/webgpu";
import { describe, expect, it } from "vitest";
import type { World } from "../world/world";
import { Breath, cover, MOST } from "./breath";
import type { Actor } from "./renderer";

const FRAME = 1 / 60;

function stage(temperature = -5) {
  const world = { camera: { position: { x: 0, y: 1.7, z: 3 } }, weather: { temperature }, player: { indoors: false }, lamps: [] as World["lamps"] };
  const person = (row: number, x = 0) => ({ row, seed: (row * 0.37 + 0.5) % 1, shown: true, pose: { x, y: 0, z: 0, heading: 0, look: 0, leanForward: 0, height: 1, sex: "f" } });
  const visitor = person(0), others: ReturnType<typeof person>[] = [];
  const breath = new Breath(world as unknown as World);
  const clouds = () => (breath.mesh.visible ? (breath.mesh.geometry as InstancedBufferGeometry).instanceCount : 0);
  /** Runs for some seconds and returns how many clouds hung in each frame. */
  const run = (seconds: number, move?: () => void) => Array.from({ length: Math.round(seconds / FRAME) }, () => {
    move?.();
    breath.update(FRAME, visitor as unknown as Actor, others as unknown as Actor[]);
    return clouds();
  });
  return { world, visitor, others, person, run, breath };
}

describe("breath in the cold", () => {
  it("is faint: 15 % at most, nothing in mild air", () => {
    for (const t of [-40, -20, -5, 0]) expect(cover(t)).toBeLessThanOrEqual(0.15);
    expect(cover(-5)).toBeGreaterThan(0.08);
    expect(cover(8)).toBe(0);
    expect(Math.max(...stage(8).run(5))).toBe(0);
  });

  it("is one cloud a breath, gone in about a second", () => {
    const seen = stage().run(34);
    expect(Math.max(...seen)).toBe(1);
    const seconds = seen.filter(Boolean).length * FRAME, breaths = seen.filter((n, i) => n && !seen[i - 1]).length;
    expect(breaths).toBeGreaterThanOrEqual(9);
    expect(seconds / breaths).toBeLessThan(1.25);
  });

  it("does not stay behind when somebody jumps to another place", () => {
    const { run, visitor, breath } = stage();
    while (!run(FRAME)[0]);
    visitor.pose.x = 6;
    expect(run(FRAME)).toEqual([0]);
    // The next one is at the new place.
    while (!run(FRAME)[0]);
    expect((breath.mesh.geometry as InstancedBufferGeometry).getAttribute("at").getX(0)).toBeGreaterThan(5);
  });

  it("stays outdoors", () => {
    const { run, world } = stage();
    world.player.indoors = true;
    expect(Math.max(...run(5))).toBe(0);
  });

  it("shines near lamps and not far from them", () => {
    const { run, world, breath } = stage();
    const red = () => breath["lit"].getX(0);
    world.lamps.push({ x: 3, y: 4, z: 0, colour: [40, 30, 20] }, { x: 60, y: 4, z: 0, colour: [4000, 3000, 2000] });
    while (!run(FRAME)[0]);
    expect(red()).toBeGreaterThan(40 / 20);
    expect(red()).toBeLessThan(40 / 9);
  });

  it("comes faster from a runner", () => {
    const { run, visitor, world } = stage();
    const starts = (seen: number[]) => seen.filter((n, i) => n && !seen[i - 1]).length;
    const calm = starts(run(20));
    expect(starts(run(20, () => { visitor.pose.x += 4 * FRAME; world.camera.position.x += 4 * FRAME; }))).toBeGreaterThan(calm * 1.5);
  });

  it("needs few cards in a crowd of 64 at -20", () => {
    const { run, others, person } = stage(-20);
    for (let row = 1; row <= 64; row++) others.push(person(row, (row % 16) - 8));
    const seen = run(20);
    expect(MOST).toBeLessThanOrEqual(14);
    expect(Math.max(...seen)).toBeLessThanOrEqual(MOST);
  });
});
