import type { WebGPURenderer } from "three/webgpu";

const KEY = "cold-snap-lost";
/** Milliseconds in which the page loads itself anew only once. */
const PAUSE = 10 * 60_000;

/**
 * Browsers take the graphics chip away when memory is short, on phones above all, and three.js r188 never draws again.
 * Then the page loads anew. A page that is too large for the phone would do so for ever, so a second loss
 * within ten minutes calls `stopped` instead.
 */
export function repairLoss(renderer: WebGPURenderer, stopped: () => void): void {
  const report = renderer.onDeviceLost as (info: object) => void;
  renderer.onDeviceLost = (info: object) => {
    report.call(renderer, info);
    if (!first(Date.now())) return stopped();
    // Phones mostly do this to pages nobody sees, and would do it to the new one too.
    if (!document.hidden) location.reload();
    else document.addEventListener("visibilitychange", () => location.reload(), { once: true });
  };
}

/** Whether this is the first loss in ten minutes. Without a place to note it, better no new page than one after another. */
function first(now: number): boolean {
  try {
    const last = Number(sessionStorage.getItem(KEY));
    sessionStorage.setItem(KEY, String(now));
    return now - last > PAUSE;
  } catch {
    return false;
  }
}
