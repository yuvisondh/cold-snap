import { WebGPURenderer } from "three/webgpu";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { repairLoss } from "./lost";

const reload = vi.fn();
const notes = new Map<string, string>();
const page = Object.assign(new EventTarget(), { hidden: false });

beforeEach(() => {
  vi.useFakeTimers({ now: Date.UTC(2027, 0, 11, 9) });
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("location", { reload });
  vi.stubGlobal("document", page);
  vi.stubGlobal("sessionStorage", { getItem: (key: string) => notes.get(key) ?? null, setItem: (key: string, text: string) => notes.set(key, text) });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  reload.mockClear();
  notes.clear();
  page.hidden = false;
});

/** A new page with the real renderer of three.js. Its graphics chip goes away with `lose`. */
function open() {
  const canvas = { width: 1, height: 1, style: {}, addEventListener() {}, removeEventListener() {} } as unknown as HTMLCanvasElement;
  const renderer = new WebGPURenderer({ canvas });
  const stopped = vi.fn();
  repairLoss(renderer, stopped);
  return { stopped, renderer, lose: () => (renderer.onDeviceLost as (info: object) => void)({ api: "WebGPU", message: "out of memory", reason: "unknown" }) };
}

test("the page loads anew once, and a second loss soon after stops", () => {
  const one = open();
  one.lose();
  expect(reload).toHaveBeenCalledOnce();
  expect(one.stopped).not.toHaveBeenCalled();
  expect((one.renderer as unknown as { _isDeviceLost: boolean })._isDeviceLost).toBe(true);
  vi.advanceTimersByTime(20_000);
  const two = open();
  two.lose();
  expect(reload).toHaveBeenCalledOnce();
  expect(two.stopped).toHaveBeenCalledOnce();
});

test("a loss much later loads anew again", () => {
  open().lose();
  vi.advanceTimersByTime(11 * 60_000);
  open().lose();
  expect(reload).toHaveBeenCalledTimes(2);
});

test("a page in the background waits until somebody looks", () => {
  page.hidden = true;
  open().lose();
  expect(reload).not.toHaveBeenCalled();
  page.dispatchEvent(new Event("visibilitychange"));
  expect(reload).toHaveBeenCalledOnce();
});

test("without a place for the note the page never loads itself anew", () => {
  vi.stubGlobal("sessionStorage", { getItem() { throw new Error("blocked"); } });
  const { stopped, lose } = open();
  lose();
  expect(reload).not.toHaveBeenCalled();
  expect(stopped).toHaveBeenCalledOnce();
});
