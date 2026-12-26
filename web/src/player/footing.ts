import type { GroundKind } from "../world/ground";
import { shared } from "../world/shared";
import type { World } from "../world/world";
import type { Roofs } from "./roofs";
import { chance, clamp, type Footing, type Walker } from "./walker";

/** Share of the fallen snow left on ground that gets cleared. */
const CLEARED: Partial<Record<GroundKind, number>> = { road: 0.12, paved: 0.25, sidewalk: 0.2, concrete: 0.25, path: 0.3 };

/** What the ground is like underfoot, from the weather and the map. */
export function footingOf(world: World, roofs: Roofs): Footing {
  return {
    heightAt: (x, z) => world.heightAt(x, z),
    snowAt: (x, z) => shared.snowDepth.value * (CLEARED[world.ground.kindAt(x, z)] ?? 1),
    slipAt(x, z) {
      const { temperature, wetness, snowDepth } = world.weather;
      const wet = Math.min(1, wetness * 1.5 + snowDepth * 2);
      if (!wet || !(world.ground.kindAt(x, z) in CLEARED)) return 0;
      if (temperature > 1) return 0.1 * wet;
      // Frozen puddles: smooth blobs a few metres across, in the same places for everyone.
      return clamp((blobs(x / 3.5, z / 3.5) - 0.62) * 6, 0, 1) * wet;
    },
    indoorsAt: (x, z) => (roofs.at(x, z)?.top ?? -Infinity) > world.heightAt(x, z) + 2.2,
  };
}

function blobs(x: number, z: number): number {
  const a = Math.floor(x);
  const b = Math.floor(z);
  const u = x - a;
  const v = z - b;
  const s = u * u * (3 - 2 * u);
  const t = v * v * (3 - 2 * v);
  return (chance(a, b) * (1 - s) + chance(a + 1, b) * s) * (1 - t) + (chance(a, b + 1) * (1 - s) + chance(a + 1, b + 1) * s) * t;
}

const SOUNDS: Record<GroundKind, string> = {
  grass: "grass", road: "asphalt", paved: "asphalt", sidewalk: "concrete", concrete: "concrete", path: "asphalt", gravel: "gravel", water: "water", building: "tile",
};

/** What a footstep sounds like here: one of SOUNDS, or snow, ice, deck. */
export function soundUnder(world: World, footing: Footing, { x, y, z, indoors }: Walker): string {
  if (y > world.heightAt(x, z) + 0.3) return "deck";
  if (indoors) return "tile";
  if (footing.snowAt(x, z) > 0.015) return "snow";
  if (footing.slipAt(x, z) > 0.5) return "ice";
  return SOUNDS[world.ground.kindAt(x, z)];
}
