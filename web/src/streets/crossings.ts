import type { Thing } from "./furniture";
import type { CityStreets, Heights, MappedStreets } from "./heights";

/** Compass degrees of a direction on the map (z points south). */
const compass = (dx: number, dz: number) => ((Math.atan2(dx, -dz) * 180) / Math.PI + 360) % 360;

/** Yellow plates at the foot of the ramps on both sides of a painted crossing. */
export function plates(crossings: MappedStreets["crossings"], heights: Heights): Thing[] {
  const out: Thing[] = [];
  for (const [ax, az, bx, bz] of crossings) {
    const long = Math.hypot(bx - ax, bz - az);
    if (long < 3) continue;
    for (const [x, z, dx, dz] of [[ax, az, ax - bx, az - bz], [bx, bz, bx - ax, bz - az]] as const) {
      // From the end of the paint outwards to the back of the curb, where the ramp starts.
      for (let d = 0; d < 1.6; d += 0.1) {
        const [px, pz] = [x + (dx / long) * d, z + (dz / long) * d];
        const s = heights.sample(px, pz);
        if (s.low > -0.55) continue;
        const ramp = s.curb > 0.05 && s.curb < 0.7 && s.clear > 0.3 && s.wall > 0.8;
        if (ramp && !out.some((t) => Math.hypot(t.x - px, t.z - pz) < 1.4)) out.push({ k: "tactile", x: px, z: pz, h: compass(dx, dz) });
        break;
      }
    }
  }
  return out;
}

/**
 * Traffic lights. The City gives one point per junction; the poles stand where Calgary puts them:
 * on the far right corner as seen from each stop bar, with an arm over the lanes.
 */
export function signals(city: CityStreets, heights: Heights): Thing[] {
  const out: Thing[] = [];
  for (const [sx, sz] of city.signals) {
    let first: [number, number] | null = null;
    for (const bar of city.paint.bar) {
      // Bars run from the middle of the road to the right-hand curb.
      const [ax, az, bx, bz] = [bar[0]!, bar[1]!, bar.at(-2)!, bar.at(-1)!];
      const wide = Math.hypot(bx - ax, bz - az);
      if (Math.hypot((ax + bx) / 2 - sx, (az + bz) / 2 - sz) > 38 || wide < 2) continue;
      const [rx, rz] = [(bx - ax) / wide, (bz - az) / wide];
      const [tx, tz] = [rz, -rx];
      if ((sx - ax) * tx + (sz - az) * tz < 0) continue;
      let crossed = false;
      for (let d = 5; d < 60; d += 0.5) {
        const [px, pz] = [bx + rx * 0.5 + tx * d, bz + rz * 0.5 + tz * d];
        const s = heights.sample(px, pz);
        crossed ||= s.low > 2;
        if (!crossed || s.low > -0.9 || s.wall < 0.6) continue;
        first ??= [tx, tz];
        const along = Math.abs(tx * first[0] + tz * first[1]) > 0.7;
        if (!out.some((o) => Math.hypot(o.x - px, o.z - pz) < 1.5)) out.push({ k: "signal", x: px, z: pz, h: compass(-tx, -tz), n: Math.min(Math.max(wide - 0.5, 3.5), 9), c: along ? "green" : "red" });
        break;
      }
    }
  }
  return out;
}
