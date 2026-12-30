import { BufferAttribute, DataTexture, Mesh, MeshStandardNodeMaterial, PerspectiveCamera, PlaneGeometry, Scene, Texture, WebGPURenderer, type NodeBuilder } from "three/webgpu";
import { lights, texture, vec3 } from "three/tsl";
import { expect, test } from "vitest";
import { CampusLight, type Parts, type RoomLight } from "./campus-light";

/** How often street lamps were asked to light a surface. */
let shone = 0;
const parts = {
  campus: { map: texture(new Texture()) }, sky: { mirrored: () => vec3(0.5) }, clouds: null, shadows: null, bounce: null, mirror: null,
  lamps: { shine: () => { shone++; } },
} as unknown as Parts;

/** The program three.js writes for the pixels of a wall. No graphics chip is needed for that. */
function program(room: boolean, forceWebGL: boolean) {
  const canvas = { width: 1, height: 1, style: {}, addEventListener() {}, removeEventListener() {} } as unknown as HTMLCanvasElement;
  const renderer = new WebGPURenderer({ canvas, forceWebGL });
  Object.assign(renderer, { _bindings: { getSharedBindGroup: (group: object) => group } });
  const geometry = new PlaneGeometry();
  if (room) {
    const picture = new DataTexture(new Uint8Array(4), 1, 1);
    geometry.setAttribute("sheet", new BufferAttribute(new Uint16Array(8), 2, true));
    geometry.setAttribute("tint", new BufferAttribute(new Uint8Array(16), 4, true));
    geometry.userData.rooms = { picture, lamps: [[1, 0.8, 0.6], [1, 0.9, 0.8]], sky: 2 } satisfies RoomLight;
  }
  const material = new MeshStandardNodeMaterial();
  const mesh = new Mesh(geometry, material);
  const backend = renderer.backend as unknown as { createNodeBuilder(mesh: Mesh, renderer: WebGPURenderer): NodeBuilder & { build(): void; vertexShader: string; fragmentShader: string } };
  const builder = backend.createNodeBuilder(mesh, renderer);
  Object.assign(builder, { scene: new Scene(), material, camera: new PerspectiveCamera(), lightsNode: lights([new CampusLight(parts)]) });
  shone = 0;
  builder.build();
  return { fragment: builder.fragmentShader, vertex: builder.vertexShader, shone };
}

test("a wall in a room takes its light from the room's picture and asks nobody outdoors", () => {
  for (const webgl of [false, true]) {
    const [inside, outside] = [program(true, webgl), program(false, webgl)];
    expect(inside.vertex).toMatch(/sheet/);
    expect([inside.shone, outside.shone]).toEqual([0, 1]);
    // WebGL needs a second picture to know which object it draws.
    expect(inside.fragment.match(webgl ? /texture(Lod)?\(/g : /textureSample(Level)?\(/g)).toHaveLength(webgl ? 2 : 1);
    expect(outside.vertex).not.toMatch(/sheet/);
  }
});
