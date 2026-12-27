import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { vec3 } from "three/tsl";
import { NodeMaterial, PerspectiveCamera } from "three/webgpu";
import { describe, expect, it } from "vitest";
import type { World } from "../world/world";
import { chooseFigures, Wardrobe } from "./figures";
import { Library } from "./library";
import { Motion, POSE } from "./motion";
import { makePose } from "./people";
import { CrowdRenderer, type Actor } from "./renderer";

const read = (name: string) => readFileSync(new URL(`../../public/people/${name}`, import.meta.url));
const json = (name: string) => JSON.parse(read(name).toString());

/** One person in front of a camera at 0, 0. */
function stage() {
  const library = new (Library as unknown as new (...of: unknown[]) => Library)(json("people.json"), new Uint8Array(gunzipSync(read("low.bin.gz"))), {}, {});
  const raw = read("motion.bin");
  const motion = new Motion(json("motion.json"), new Int16Array(raw.buffer, raw.byteOffset, raw.length / 2));
  const camera = new PerspectiveCamera(60, 16 / 9, 0.1, 1000);
  const world = { tier: "laptop", camera, material: () => ({ with: () => Object.assign(new NodeMaterial(), { normalNode: vec3(0, 1, 0) }) }) } as unknown as World;
  const wardrobe = new Wardrobe(library, chooseFigures(library, "cool", 2, 1), true);
  const renderer = new CrowdRenderer(world, library, motion, wardrobe, 2);
  const actor: Actor = { row: 1, figure: wardrobe.figures[1]!, pose: makePose(motion.clip("f", "breathe"), () => 0.5), shown: true, seed: 0.5 };
  return { renderer, actor };
}

describe("the pose of people", () => {
  it("of the last frame is never an old one, so nobody smears who comes back into sight", () => {
    const { renderer, actor } = stage();
    const inside = renderer as unknown as { poses: { image: { data: Float32Array } }[]; frame: number };
    /** Shows one frame with the person here, and says how far they moved since the frame before, as the picture is told. */
    const moved = (x: number, z: number) => {
      Object.assign(actor.pose, { x, y: 0, z });
      renderer.update([actor]);
      const [now, last] = [0, 1].map((k) => inside.poses[(inside.frame + k) & 1]!.image.data.subarray(POSE, 2 * POSE));
      return Math.hypot(now![3]! - last![3]!, now![11]! - last![11]!);
    };
    expect(moved(0, -10)).toBe(0);
    expect(moved(0.02, -10)).toBeCloseTo(0.02, 4);
    for (const z of [60, 62, 64]) moved(0, z); // far behind the camera nobody is drawn
    expect(moved(0, -20)).toBe(0);
    expect(moved(0.02, -20)).toBeCloseTo(0.02, 4);
  });

  it("throws its own shadow close by, and a simpler one that stands behind it further away", () => {
    const { renderer, actor } = stage();
    const drawn = (z: number) => {
      Object.assign(actor.pose, { x: 0, y: 0, z });
      renderer.update([actor]);
      const all = renderer["draws"].filter((d) => d.count).map((d) => ({ casts: d.mesh.castShadow, from: d["who"].getY(0), push: d["who"].getW(0) }));
      return [all.filter((d) => !d.casts), all.filter((d) => d.casts)] as const;
    };
    // Any other shape lets the sun through at the hairline, or throws patches on the face.
    for (const z of [-4, -10]) {
      const [seen, shadow] = drawn(z);
      expect(shadow.map((d) => d.from)).toEqual(seen.map((d) => d.from));
      for (const { push } of shadow) expect(push).toBeLessThan(0.01);
    }
    const [seen, shadow] = drawn(-30);
    expect([seen.length, shadow.length]).toEqual([1, 1]);
    expect(shadow[0]!.push).toBeCloseTo(0.03);
  });
});
