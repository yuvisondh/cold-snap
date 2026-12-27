import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import roads from "../../../data/osm/roads.json";
import { CAMPUS } from "../world/world";
import { carSize } from "./car";
import { buildLanes, type Road } from "./lanes";
import type { XZ } from "./line";

interface Row { p: number[]; w: number; f: number[]; l: number[]; r: number[]; end: boolean; track?: boolean }
const mapped = JSON.parse(readFileSync(new URL("../../../data/osm/streets.json", import.meta.url), "utf8")) as { ramps: Row[] };
/** Sides of a sunken way at least this high are upright walls, as streets builds them. */
const LEAST = 0.4;

/** The inner face of every wall beside a sunken way, as pieces from corner to corner. */
function walls(): { row: number; a: XZ; b: XZ }[] {
  return mapped.ramps.flatMap((ramp, row) => {
    const at = ramp.f.map((_, i): XZ => [ramp.p[2 * i]!, ramp.p[2 * i + 1]!]);
    const out: { row: number; a: XZ; b: XZ }[] = [];
    for (const [side, rim] of [[1, ramp.l], [-1, ramp.r]] as const) for (let i = 1; i < at.length; i++) {
      if (Math.max(rim[i - 1]! - ramp.f[i - 1]!, rim[i]! - ramp.f[i]!) < LEAST) continue;
      const [p, q] = [at[i - 1]!, at[i]!];
      const long = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
      const [lx, lz] = [((q[1] - p[1]) / long) * side * ramp.w / 2, (-(q[0] - p[0]) / long) * side * ramp.w / 2];
      out.push({ row, a: [p[0] + lx, p[1] + lz], b: [q[0] + lx, q[1] + lz] });
    }
    return out;
  });
}

function apart([x, z]: XZ, a: XZ, b: XZ): number {
  const [dx, dz] = [b[0] - a[0], b[1] - a[1]];
  const t = Math.min(Math.max(((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1), 0), 1);
  return Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t);
}

/** Half the width of the widest car. */
const half = Math.max(...(["sedan", "suv", "pickup", "van", "plow"] as const).map((kind) => carSize(kind).width / 2));

const lanes = buildLanes(roads as unknown as Road[], CAMPUS, []);

test("no car's way runs into the wall of a sunken way", () => {
  const faces = walls();
  expect(mapped.ramps.length).toBe(13);
  expect(new Set(faces.map(({ row }) => row)).size).toBe(13);
  const hits = new Map<string, { least: number; metres: number; at: string }>();
  for (const { id, line, turn, high } of lanes) {
    if (high) continue;
    for (let s = 0; s <= line.length; s += 0.5) {
      const p = line.at(s);
      for (const { row, a, b } of faces) {
        const gap = apart([p.x, p.z], a, b);
        if (gap >= half) continue;
        const key = `${turn ? "turn" : "lane"} ${id}, sunken way ${row}`;
        const old = hits.get(key);
        hits.set(key, { least: Math.min(old?.least ?? 9, gap), metres: (old?.metres ?? 0) + 0.5, at: old?.at ?? `${p.x.toFixed(0)}, ${p.z.toFixed(0)}` });
      }
    }
  }
  expect([...hits].map(([key, h]) => `${key}: ${h.metres} m from ${h.at}, middle of the car ${h.least.toFixed(2)} m from the wall`)).toEqual([]);
}, 60000);

test("ordinary cars stay out of the delivery way behind the lift gate at Craigie Hall", () => {
  // The middle of the way and of its stub to University Drive.
  for (const [x, z] of [[27.5, 127.1], [48.8, 164.5]] as const) for (const { line } of lanes) expect(line.nearest(x, z).distance).toBeGreaterThan(5);
});
