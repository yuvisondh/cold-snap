import { describe, expect, it } from "vitest";
import type { World } from "../world/world";
import { Marks } from "./marks";
import type { Motion } from "./motion";
import type { CrowdRenderer } from "./renderer";

describe("footprints", () => {
  const weather = { precipitation: "none", intensity: 0, snowDepth: 0.2 };
  const world = { tier: "laptop", weather, heightAt: () => 0, snowAt: () => weather.snowDepth };
  const pose = { x: 0, y: 0, z: 0, heading: 0, phase: 0, snow: 0.05, clip: { name: "walk", stride: 1.4 } };
  const people = {
    seen: [{ actor: { row: 1, pose }, distance: 5, visible: true }],
    jointOf: (_: unknown, bone: number, into: number[]) => Object.assign(into, [pose.x, 0.1, bone % 2 ? pose.z : pose.z - 0.1]),
  };
  const marks = new Marks(world as unknown as World, { landingOf: () => 0 } as unknown as Motion);
  /** Walks this many seconds and says how many prints can be seen then. */
  const walk = (seconds: number, stride = 1) => {
    for (let t = 0; t < seconds; t += 1 / 30) {
      pose.phase += stride / 30;
      pose.z -= (stride * 1.4) / 30;
      marks.update(1 / 30, people as unknown as CrowdRenderer);
    }
    const more = marks["prints"]!["rows"][1]!;
    return Array.from({ length: more.count }, (_, i) => more.getW(i) > 0 && marks["clock"].value - more.getZ(i) < 260).filter(Boolean).length;
  };

  it("stay where somebody walked, and go when somebody chooses other weather", () => {
    const seen = walk(10);
    expect(seen).toBeGreaterThanOrEqual(18);
    expect(walk(5, 0)).toBe(seen);
    weather.snowDepth = 0;
    pose.snow = 0;
    expect(walk(1)).toBe(0);
  });
});
