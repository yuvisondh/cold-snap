import rail from "../../../data/osm/rail.json";
import { across, PLATFORM } from "../vehicles/place";
import type { GroundKind } from "../world/ground";
import type { World } from "../world/world";
import type { Under } from "./camera";
import type { Roofs } from "./roofs";
import { chance, clamp, type Footing, type Walker } from "./walker";

/** Hard ground, where meltwater stands and freezes. */
const HARD: GroundKind[] = ["road", "paved", "sidewalk", "concrete", "path"];

/** What the ground is like underfoot, from the weather and the map. */
export function footingOf(world: World, roofs: Roofs): Footing {
  return {
    // Ploughed heaps carry a person and stop the camera like the ground does.
    heightAt: (x, z) => world.heightAt(x, z) + world.heapAt(x, z),
    heapAt: (x, z) => world.heapAt(x, z),
    surveyAt: (x, z) => world.terrain.heightAt(x, z),
    snowAt: (x, z) => world.snowAt(x, z),
    slipAt(x, z) {
      const { temperature, wetness, snowDepth } = world.weather;
      const wet = Math.min(1, wetness * 1.5 + snowDepth * 2);
      if (!wet || !HARD.includes(world.ground.kindAt(x, z))) return 0;
      if (temperature > 1) return 0.1 * wet;
      // Frozen puddles: smooth blobs a few metres across, in the same places for everyone.
      return clamp((blobs(x / 3.5, z / 3.5) - 0.62) * 6, 0, 1) * wet;
    },
    traffic: () => world.traffic,
    floorAt: (x, z, y) => world.indoor?.floorAt(x, z, y) ?? null,
    wallBetween: (x1, z1, x2, z2, y) => world.indoor?.between(x1, z1, x2, z2, y) ?? null,
    wallsNear: (x, z, y, reach) => world.indoor?.near(x, z, y, reach) ?? [],
    coveredAt: (x, y, z) => (roofs.at(x, z)?.top ?? -Infinity) > y + 0.5,
    // With modelled interiors, indoors means inside one of them. Without, any City roof will do.
    roofedAt: (x, z) => !world.indoor && (roofs.at(x, z)?.top ?? -Infinity) > world.heightAt(x, z) + 2.2,
  };
}

/** What is below the camera. Rooms count when their floor is at most about 4 m down. */
export function underOf({ heightAt, snowAt, floorAt }: Pick<Footing, "heightAt" | "snowAt" | "floorAt">): Under {
  return (x, y, z) => {
    for (const down of [0.3, 1.7, 3.1]) {
      const floor = floorAt(x, z, y - down);
      if (floor !== null) return { top: floor, room: true };
    }
    const ground = heightAt(x, z);
    return { top: y > ground + 1.2 ? ground : ground + snowAt(x, z), room: false };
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

/** Half the width of the bed of stones under a track. */
const BED = 3.1;

/** Whether something solid at this height is the stones of the tracks, not the platform beside them or a bridge above. */
function onStones(world: World, x: number, y: number, z: number): boolean {
  const along = across(x, z)[0] - PLATFORM.start;
  const beside = along > 0 && along < PLATFORM.end - PLATFORM.start;
  if (y > (beside ? PLATFORM.y + along * PLATFORM.slope - PLATFORM.step / 2 : world.terrain.heightAt(x, z) + 1)) return false;
  return (rail.tracks as { points: number[][] }[]).some(({ points }) => points.some(([bx, bz], i) => {
    if (!i) return false;
    const [ax, az] = points[i - 1]!;
    const [dx, dz] = [bx! - ax!, bz! - az!];
    const t = clamp(((x - ax!) * dx + (z - az!) * dz) / (dx * dx + dz * dz || 1), 0, 1);
    return Math.hypot(x - ax! - dx * t, z - az! - dz * t) < BED;
  }));
}

/** What a footstep sounds like here: one of SOUNDS, or snow, ice, deck. */
export function soundUnder(world: World, footing: Footing, { x, y, z, indoors }: Walker): string {
  if (indoors) return "tile";
  if (world.heapAt(x, z) > 0.05) return "snow";
  if (y > world.heightAt(x, z) + 0.3) return onStones(world, x, y, z) ? "gravel" : "deck";
  if (footing.snowAt(x, z) > 0.015) return "snow";
  if (footing.slipAt(x, z) > 0.5) return "ice";
  return SOUNDS[world.ground.kindAt(x, z)];
}
