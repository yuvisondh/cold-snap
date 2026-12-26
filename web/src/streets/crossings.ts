import type { Thing } from "./furniture";
import type { Heights, MappedStreets } from "./heights";
import { chunkOf } from "./shape";

/** Compass degrees of a direction on the map (z points south). */
const compass = (dx: number, dz: number) => ((Math.atan2(dx, -dz) * 180) / Math.PI + 360) % 360;

/** Yellow plates at the foot of the ramps on both sides of the painted crossings, for one chunk. */
export function plates(crossings: MappedStreets["crossings"], chunk: string, heights: Heights): Thing[] {
  const out: Thing[] = [];
  for (const [ax, az, bx, bz] of crossings) {
    const long = Math.hypot(bx - ax, bz - az);
    if (long < 3) continue;
    for (const [x, z, dx, dz] of [[ax, az, ax - bx, az - bz], [bx, bz, bx - ax, bz - az]] as const) {
      if (chunkOf(x, z) !== chunk) continue;
      // From the end of the paint outwards to the back of the curb, where the ramp starts.
      for (let d = 0; d < 1.6; d += 0.1) {
        const [px, pz] = [x + (dx / long) * d, z + (dz / long) * d];
        const s = heights.sample(px, pz)!;
        if (s.low > -0.55) continue;
        const ramp = s.curb > 0.05 && s.curb < 0.7 && s.clear > 0.3 && s.wall > 0.8;
        if (ramp && !out.some((t) => Math.hypot(t.x - px, t.z - pz) < 1.4)) out.push({ k: "tactile", x: px, z: pz, h: compass(dx, dz) });
        break;
      }
    }
  }
  return out;
}
