import { mrt, output, velocity } from "three/tsl";
import { type InstancedMesh, type Material, PerspectiveCamera, Scene, WebGPURenderer } from "three/webgpu";
import { expect, test } from "vitest";
import type { World } from "../world/world";
import { Fleet } from "./fleet";

/** The vertex program of a mesh, as the browser would get it. No graphics card is needed to write it. */
function vertexProgram(mesh: InstancedMesh, camera: PerspectiveCamera, moving: boolean): string {
  const renderer = new WebGPURenderer({ canvas: { width: 1, height: 1, style: {}, addEventListener() {}, removeEventListener() {} } as unknown as HTMLCanvasElement });
  const { backend } = renderer as unknown as { backend: { renderer: unknown; capabilities: { getUniformBufferLimit(): number }; createNodeBuilder(mesh: InstancedMesh, renderer: unknown): Record<string, unknown> & { context: object; build(): void; vertexShader: string } } };
  Object.assign(renderer, { hasFeature: () => true, _bindings: { getSharedBindGroup: (group: unknown) => group } });
  // Laptops smooth over time, for which every point also needs its place in the last frame.
  if (moving) renderer.setMRT(mrt({ output, velocity }));
  backend.renderer = renderer;
  backend.capabilities.getUniformBufferLimit = () => 65536;
  const builder = backend.createNodeBuilder(mesh, renderer);
  Object.assign(builder, { scene: new Scene(), material: mesh.material, camera });
  Object.assign(builder.context, { material: mesh.material });
  builder.build();
  return builder.vertexShader;
}

// A program costs a phone some megabytes, and three.js writes the length of an instance list into its text.
test.each([["phone", 3], ["laptop", 6]] as const)("vehicles of one look share one program on a %s", (tier, most) => {
  const camera = new PerspectiveCamera();
  const world = { tier, camera, material: () => { throw new Error("no textures here"); } } as unknown as World;
  const models = new Fleet(world, () => 0.5).meshes.filter(({ name }) => ["trains", "buses", "cars"].includes(name));
  expect(models.length).toBeGreaterThan(15);
  expect(new Set(models.map((mesh) => (mesh.material as Material).uuid + vertexProgram(mesh, camera, tier === "laptop"))).size).toBeLessThanOrEqual(most);
});
