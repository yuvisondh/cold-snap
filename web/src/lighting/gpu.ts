import {
  HalfFloatType, LinearFilter, NodeMaterial, QuadMesh, RendererUtils, RenderTarget, RGBAFormat, type Node, type Texture, type TextureNode, type WebGPURenderer,
} from "three/webgpu";
import { renderGroup, smoothstep, texture, uniform } from "three/tsl";

export type Vec2 = Node<"vec2">;
export type Vec3 = Node<"vec3">;
export type Vec4 = Node<"vec4">;
export type Float = Node<"float">;

export function target(name: string, width: number, height: number, options: object = {}): RenderTarget {
  const made = new RenderTarget(width, height, {
    type: HalfFloatType, format: RGBAFormat, depthBuffer: false, magFilter: LinearFilter, minFilter: LinearFilter, ...options,
  });
  made.texture.name = `Lighting / ${name}`;
  return made;
}

let saved: ReturnType<typeof RendererUtils.resetRendererState> | undefined;

/** Runs drawing code without disturbing whatever the renderer was set up for. */
export function aside(renderer: WebGPURenderer, draw: () => void): void {
  saved = RendererUtils.resetRendererState(renderer, saved!);
  renderer.setClearColor(0x000000, 0);
  draw();
  RendererUtils.restoreRendererState(renderer, saved);
}

/** A picture-sized calculation: one shader over every texel of a target. */
export class Pass {
  readonly material = new NodeMaterial();
  private readonly quad = new QuadMesh(this.material);

  constructor(name: string, result: Node) {
    this.material.name = this.quad.name = `Lighting / ${name}`;
    this.material.fragmentNode = result as Vec4;
    this.material.depthTest = this.material.depthWrite = false;
  }

  /** `keep` leaves what the target already holds, for work spread over tiles or added up over frames. */
  run(renderer: WebGPURenderer, into: RenderTarget | null, keep = false): void {
    renderer.setRenderTarget(into);
    renderer.autoClear = !keep;
    this.quad.render(renderer);
    renderer.autoClear = true;
  }
}

/** A shader value set once per frame. In the shared group it reaches every material, also ones three.js thinks are unchanged. */
export const perFrame = ((value: never) => uniform(value).setGroup(renderGroup)) as unknown as typeof uniform;

/** 1 below `low`, 0 above `high`, smooth between. (`smoothstep` with its ends swapped is not defined on every chip.) */
export const fall = (low: number, high: number, x: Float): Float => smoothstep(low, high, x).oneMinus() as unknown as Float;

/** A texture node whose picture can be swapped between passes. */
export const swappable = (first: Texture): TextureNode => texture(first) as TextureNode;
