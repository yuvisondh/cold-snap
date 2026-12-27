import { expect, test } from "vitest";
import { PLATFORM, STATION } from "../vehicles/place";
import { redLine } from "../vehicles/track";
import type { World } from "../world/world";
import { soundUnder } from "./footing";
import { heightAt, site } from "./site.testkit";
import { terrain } from "./walkers.testkit";

test("steps sound like stones on the tracks, not on the platform or beside them", async () => {
  const { walker, footing } = await site(0);
  const world = { terrain, heightAt, heapAt: () => 0, ground: { kindAt: () => "grass" } } as unknown as World;
  const sound = (x: number, z: number, y?: number) => {
    walker.place(x, z, 0, y);
    return soundUnder(world, footing, walker);
  };
  const { north, south } = redLine((x, z) => terrain.heightAt(x, z));
  for (const [line, places] of [[north, [110, 200, 290, 560, 650]], [south, [500, 560, 650, 900, 1000]]] as const) {
    for (const s of places) {
      const { x, z, dx, dz } = line.at(s);
      expect(sound(x, z), `on the track at ${x.toFixed(0)}, ${z.toFixed(0)}`).toBe("gravel");
      // Put down on the stones, not in the trench below them.
      expect(line.at(s).y - walker.y).toBeLessThan(0.4);
      // Trains keep right, so nine metres to the right is off the stones.
      expect(sound(x - dz * 9, z + dx * 9), `beside the track at ${x.toFixed(0)}, ${z.toFixed(0)}`).toBe("grass");
    }
  }
  for (const [a, b] of [[20, 4], [20, -1.5], [-20, 4]] as const) {
    expect(sound(STATION.x + STATION.along[0] * a + STATION.across[0] * b, STATION.z + STATION.along[1] * a + STATION.across[1] * b, PLATFORM.y), `on the platform at ${a}, ${b}`).toBe("deck");
  }
}, 60_000);
