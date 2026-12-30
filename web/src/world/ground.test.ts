import { readFileSync } from "node:fs";
import { afterEach, expect, test, vi } from "vitest";
import type { Building } from "./buildings";
import { GroundMap, type Surface } from "./ground";
import { CAMPUS } from "./world";

/** Lines measured in every row of points, for how much of a point an area covers. */
const LINES = 4;

/** A canvas that fills areas as browsers do: soft edges, and red multiplied by the cover in whole steps, so that a faint edge comes back too red. */
class Canvas {
  private readonly red: Uint8Array;
  private readonly cover: Uint8Array;
  private rings: [number, number][][] = [];
  fillStyle = "";

  constructor(public width: number, public height: number) {
    this.red = new Uint8Array(width * height);
    this.cover = new Uint8Array(width * height);
  }
  getContext() { return this; }
  beginPath() { this.rings = []; }
  moveTo(x: number, y: number) { this.rings.push([[x, y]]); }
  lineTo(x: number, y: number) { this.rings.at(-1)!.push([x, y]); }
  closePath() {}

  fill() {
    const red = Number(/\d+/.exec(this.fillStyle)![0]);
    const sides = this.rings.flatMap((ring) => ring.map((a, i) => [a, ring[(i + 1) % ring.length]!] as const));
    const rows = this.rings.flat().map(([, y]) => y);
    const last = Math.min(this.height - 1, Math.floor(rows.reduce((a, b) => Math.max(a, b), 0)));
    for (let row = Math.max(0, Math.floor(rows.reduce((a, b) => Math.min(a, b), Infinity))); row <= last; row++) {
      const share = new Map<number, number>();
      for (let line = 0; line < LINES; line++) {
        const y = row + (line + 0.5) / LINES;
        const cuts = sides.filter(([a, b]) => a[1] > y !== b[1] > y).map(([a, b]) => a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0])).sort((a, b) => a - b);
        for (let i = 0; i + 1 < cuts.length; i += 2) {
          const [from, to] = [Math.max(cuts[i]!, 0), Math.min(cuts[i + 1]!, this.width)];
          for (let col = Math.floor(from); col < to; col++) share.set(col, (share.get(col) ?? 0) + (Math.min(to, col + 1) - Math.max(from, col)) / LINES);
        }
      }
      for (const [col, part] of share) {
        const at = row * this.width + col;
        const cover = Math.round(part * 255);
        this.red[at] = Math.round((red * cover + this.red[at]! * (255 - cover)) / 255);
        this.cover[at] = cover + Math.round((this.cover[at]! * (255 - cover)) / 255);
      }
    }
  }

  getImageData(_: number, top: number, width: number, height: number) {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let i = 0, at = top * width; i < data.length; i += 4, at++) {
      if (this.cover[at]) data[i] = (this.red[at]! * 255) / this.cover[at]!;
      data[i + 3] = this.cover[at]!;
    }
    return { data };
  }
}

afterEach(() => vi.unstubAllGlobals());

test("every point of the campus has a kind of ground, faint edges too", () => {
  vi.stubGlobal("OffscreenCanvas", Canvas);
  const read = <T>(path: string): T => JSON.parse(readFileSync(new URL(`../../../data/${path}`, import.meta.url), "utf8"));
  const ground = new GroundMap([...read<Surface[]>("city/surfaces.json"), ...read<Surface[]>("osm/surfaces.json")], read<Building[]>("city/buildings.json"), CAMPUS);
  const met = new Map<string, number>();
  for (let z = CAMPUS.minZ + 0.25; z < CAMPUS.maxZ; z += 0.5) {
    for (let x = CAMPUS.minX + 0.25; x < CAMPUS.maxX; x += 0.5) {
      const kind = String(ground.kindAt(x, z));
      met.set(kind, (met.get(kind) ?? 0) + 1);
    }
  }
  expect([...met.keys()].sort()).toEqual(["building", "concrete", "grass", "gravel", "path", "paved", "road", "sidewalk", "water"]);
  expect(met.get("building")! / 1_925_744).toBeCloseTo(1, 2);
});
