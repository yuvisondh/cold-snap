/*
 * three.js leaves out whatever has no finished shader yet. On a busy or slow machine that is the whole campus for
 * some seconds: only sky over a grey plain. This tells when nothing is missing any more, and keeps
 * `data-drawn` on the page's body up to date for the checks.
 */
type Maker = { createRenderPipelineAsync(plan: { label?: string }): Promise<unknown> };

const missing = new Map<object, string>();
let watched: Maker | null = null;
let calm = 0;

/** Call once after `renderer.init()`. The WebGL fallback does not tell, so there everything counts as drawn. */
export function watchShaders(renderer: unknown): void {
  const device = (renderer as { backend: { device?: Maker } }).backend.device ?? null;
  if (!device || device === watched) return;
  watched = device;
  const make = device.createRenderPipelineAsync.bind(device);
  device.createRenderPipelineAsync = (plan) => {
    const made = make(plan);
    missing.set(made, plan.label ?? "");
    const done = () => { missing.delete(made); };
    made.then(done, done);
    return made;
  };
}

/** Call once a frame, because each picture can ask for more. */
export function drawnBeat(seconds: number): void {
  const before = drawn();
  calm = missing.size ? 0 : calm + seconds;
  if (drawn() !== before) document.body.dataset.drawn = String(!before);
}

/** True once a few pictures in a row were whole. */
export const drawn = (): boolean => calm > 0.35;

/** What still waits for its shader, by the names three.js gives: kind, material and number. */
export const undrawn = (): string[] => [...missing.values()];
