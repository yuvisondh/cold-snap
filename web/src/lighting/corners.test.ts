import { BoxGeometry, Mesh, MeshStandardNodeMaterial, PerspectiveCamera, Scene, WebGPURenderer, type NodeBuilder } from "three/webgpu";
import { cameraProjectionMatrix, Fn, If, normalViewGeometry, normalWorldGeometry, positionLocal, positionView, positionViewDirection, positionWorld, sin, varying, vec3, vec4 } from "three/tsl";
import { expect, test } from "vitest";
import { leanCorners } from "./corners";

type Change = (material: MeshStandardNodeMaterial) => void;

/** The program three.js writes for a surface that asks for its place and normal in every way. No graphics chip is needed for that. */
function program(change: Change = () => {}, forceWebGL = false) {
  const canvas = { width: 1, height: 1, style: {}, addEventListener() {}, removeEventListener() {} } as unknown as HTMLCanvasElement;
  const renderer = new WebGPURenderer({ canvas, forceWebGL });
  Object.assign(renderer, { _bindings: { getSharedBindGroup: (group: object) => group } });
  const material = new MeshStandardNodeMaterial();
  material.colorNode = Fn(() => {
    const colour = vec3(0).toVar();
    If(positionView.z.lessThan(-3), () => { colour.assign(sin(positionWorld).add(normalWorldGeometry)); });
    return colour.add(positionWorld).add(normalWorldGeometry).add(normalViewGeometry).add(positionViewDirection);
  })();
  change(material);
  const mesh = new Mesh(new BoxGeometry(), material);
  const backend = renderer.backend as unknown as { createNodeBuilder(mesh: Mesh, renderer: WebGPURenderer): NodeBuilder & { build(): void; vertexShader: string; fragmentShader: string } };
  const builder = backend.createNodeBuilder(mesh, renderer);
  Object.assign(builder, { scene: new Scene(), material, camera: new PerspectiveCamera() });
  builder.build();
  const { vertexShader: vertex, fragmentShader: fragment } = builder;
  const carried = forceWebGL ? fragment.matchAll(/^in \w+ (\w+);/gm) : fragment.matchAll(/@location\( \d+ \) (v_\w+|nodeVarying\d+) :/g);
  return { vertex, fragment, carried: [...carried].map(([, name]) => name).sort() };
}

const ALL = ["v_normalViewGeometry", "v_normalWorldGeometry", "v_positionView", "v_positionViewDirection", "v_positionWorld"];
/** Puts its corners on the screen itself, as breath and falling snow do. */
const placed: Change = (material) => { material.vertexNode = cameraProjectionMatrix.mul(vec4(positionLocal, 1)); };
const own = [program(), program(undefined, true), program(placed)];
leanCorners();

test("a corner brings its view position and view normal, and pixels work out the rest", () => {
  for (const [i, webgl] of [false, true].entries()) {
    expect(own[i]!.carried).toEqual(ALL);
    const { fragment, carried } = program(undefined, webgl);
    expect(carried).toEqual(["v_normalViewGeometry", "v_positionView"]);
    expect(fragment).toMatch(/cameraWorldMatrix \* vec4(<f32>)?\( v_positionView, 1\.0 \)/);
    // What was first asked for inside a branch is worked out again after it.
    expect(fragment.match(/\bnormalWorldGeometry = /g)).toHaveLength(2);
  }
});

test("what the corners themselves need is worked out there as before", () => {
  const { vertex, carried } = program((material) => { material.emissiveNode = varying(sin(positionWorld)); });
  expect(vertex).toMatch(/v_positionWorld = \( object\.\w+ \* vec4<f32>\( positionLocal, 1\.0 \) \)\.xyz/);
  expect(carried).toEqual([expect.stringMatching(/^nodeVarying/), "v_normalViewGeometry", "v_positionView"]);
});

test("a material that puts its corners on the screen itself is left alone", () => {
  expect(program(placed)).toEqual(own[2]);
});
