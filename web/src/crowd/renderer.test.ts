import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { normalViewGeometry } from "three/tsl";
import { DataArrayTexture, type Mesh, NodeMaterial, PerspectiveCamera, Scene, WebGPURenderer } from "three/webgpu";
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
function stage(tier: World["tier"] = "laptop") {
  const laptop = tier === "laptop";
  const library = new (Library as unknown as new (...of: unknown[]) => Library)(json("people.json"), new Uint8Array(gunzipSync(read("low.bin.gz"))), new DataArrayTexture(), new DataArrayTexture(), laptop);
  const raw = read("motion.bin");
  const motion = new Motion(json("motion.json"), new Int16Array(raw.buffer, raw.byteOffset, raw.length / 2));
  const camera = new PerspectiveCamera(60, 16 / 9, 0.1, 1000);
  const world = { tier, camera, material: () => ({ with: () => Object.assign(new NodeMaterial(), { normalNode: normalViewGeometry, colorNode: normalViewGeometry }) }) } as unknown as World;
  const wardrobe = new Wardrobe(library, chooseFigures(library, "cool", 2, 1), laptop);
  const renderer = new CrowdRenderer(world, library, motion, wardrobe, 2);
  const actor: Actor = { row: 1, figure: wardrobe.figures[1]!, pose: makePose(motion.clip("f", "breathe"), () => 0.5), shown: true, seed: 0.5 };
  return { library, renderer, actor };
}

/** The vertex program of a mesh, as the browser would get it. No graphics card is needed to write it. */
function vertexProgram(mesh: Mesh, camera: PerspectiveCamera): string {
  const renderer = new WebGPURenderer({ canvas: { width: 1, height: 1, style: {}, addEventListener() {}, removeEventListener() {} } as unknown as HTMLCanvasElement });
  const { backend } = renderer as unknown as { backend: { renderer: unknown; capabilities: { getUniformBufferLimit(): number }; createNodeBuilder(mesh: Mesh, renderer: unknown): Record<string, unknown> & { context: object; build(): void; vertexShader: string } } };
  Object.assign(renderer, { hasFeature: () => true, _bindings: { getSharedBindGroup: (group: unknown) => group } });
  backend.renderer = renderer;
  backend.capabilities.getUniformBufferLimit = () => 65536;
  const builder = backend.createNodeBuilder(mesh, renderer);
  Object.assign(builder, { scene: new Scene(), material: mesh.material, camera });
  Object.assign(builder.context, { material: mesh.material });
  builder.build();
  return builder.vertexShader;
}

describe("the shape of people", () => {
  it("turns its normals along with the body, or light would take everybody for a floor", () => {
    const { renderer } = stage();
    const seen = renderer["draws"].filter((d) => !d.mesh.castShadow);
    expect(seen.length).toBeGreaterThan(0);
    for (const { mesh } of seen) {
      const program = vertexProgram(mesh, renderer["world"].camera as PerspectiveCamera);
      // The last value given to the normal, looked up through the variables it is passed on by.
      const given = (name: string): string => {
        const value = [...program.matchAll(new RegExp(`\\b${name} = ([^;]+);`, "g"))].at(-1)?.[1] ?? "";
        const passed = /^(?:varyings\.)?(\w+)(?:\.xyz)?$/.exec(value)?.[1];
        return passed ? given(passed) : value;
      };
      expect(given("normalLocal")).toContain("dot(");
    }
  });
});

describe("people on phones", () => {
  it("take no room for the fine shapes, which phones never load", () => {
    const { library, renderer, actor } = stage("phone");
    const [low] = json("people.json").counts.low;
    expect(library.points.image.data!.length / 4).toBeLessThan(low * 1.1);
    expect(renderer["draws"].length).toBe(6);
    Object.assign(actor.pose, { x: 0, y: 0, z: -2 });
    renderer.update([actor]);
    expect(renderer.counts.filter((d) => d.people === 1 && d.triangles > 0).length).toBe(4); // skin, cloth and the shadows of both
  });
});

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
