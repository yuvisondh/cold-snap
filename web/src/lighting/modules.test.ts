import { WebGPURenderer } from "three/webgpu";
import { afterEach, expect, test, vi } from "vitest";
import { lendModules } from "./modules";

/** The real renderer of three.js, with a graphics chip that only takes notes. */
function start(forceWebGL = false) {
  const canvas = { width: 1, height: 1, style: {}, addEventListener() {}, removeEventListener() {} } as unknown as HTMLCanvasElement;
  const renderer = new WebGPURenderer({ canvas, forceWebGL });
  const orders: GPUShaderModuleDescriptor[] = [];
  const backend = renderer.backend as unknown as {
    device: unknown; get(stage: object): { module: GPUProgrammableStage }; createProgram(stage: object): void;
  };
  backend.device = { createShaderModule: (order: GPUShaderModuleDescriptor) => (orders.push({ ...order }), { number: orders.length }) };
  return { renderer, backend, orders };
}
const stage = () => ({ stage: "fragment", name: "snow", code: "fn main() {}" });

afterEach(() => vi.unstubAllGlobals());

test("three.js gets what its own code would have made", () => {
  const [own, lent] = [start(), start()];
  lendModules(lent.renderer);
  const [a, b] = [stage(), stage()];
  own.backend.createProgram(a);
  lent.backend.createProgram(b);
  // The way three.js copies it into the order for a program.
  expect(Object.assign({}, lent.backend.get(b).module)).toEqual(Object.assign({}, own.backend.get(a).module));
  expect(lent.orders.map(({ label, code }) => [label, code])).toEqual(own.orders.map(({ label, code }) => [label, code]));
  expect(own.orders).toHaveLength(1);
});

test("a module is shared while it is there and made again after it was cleared away", () => {
  let cleared = false;
  vi.stubGlobal("WeakRef", class { constructor(private readonly it: object) {} deref() { return cleared ? undefined : this.it; } });
  const { renderer, backend, orders } = start();
  lendModules(renderer);
  const snow = stage();
  backend.createProgram(snow);
  const first = backend.get(snow).module.module;
  expect(backend.get(snow).module.module).toBe(first);
  expect(orders).toHaveLength(1);
  cleared = true;
  expect(backend.get(snow).module.module).not.toBe(first);
  expect(orders).toHaveLength(2);
});

test("WebGL builds its programs as before", () => {
  const { renderer, backend } = start(true);
  const { createProgram } = backend;
  lendModules(renderer);
  expect(backend.createProgram).toBe(createProgram);
});
