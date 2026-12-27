import type { WebGPURenderer } from "three/webgpu";

/** One stage of a program as three.js r188 passes it to its backend. */
interface Stage { stage: string; name: string; code: string }

/** The inner parts of three.js r188 used here: `renderer.backend` with these five, and `module` in its notes on a stage. */
interface Backend {
  isWebGPUBackend?: boolean;
  device: GPUDevice;
  get(stage: Stage): { module?: GPUProgrammableStage };
  createProgram(stage: Stage): void;
}

/**
 * three.js keeps the shader module of every stage as long as it is drawn with, and Chrome holds about a megabyte for each.
 * Once a program is built nobody needs them. Here a module is made when a program asks for it and is not held on to, so
 * the browser clears it away; a later program with the same code gets a new one. Call before anything is drawn.
 */
export function lendModules(renderer: WebGPURenderer): void {
  const backend = renderer.backend as unknown as Backend;
  if (!backend.isWebGPUBackend) return;
  backend.createProgram = (stage) => {
    let lent: WeakRef<GPUShaderModule> | undefined;
    backend.get(stage).module = {
      get module() {
        const there = lent?.deref();
        if (there) return there;
        const made = backend.device.createShaderModule({ label: stage.stage + (stage.name && `_${stage.name}`), code: stage.code });
        lent = new WeakRef(made);
        return made;
      },
      entryPoint: "main",
    };
  };
}
