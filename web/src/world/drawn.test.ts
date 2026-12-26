import { expect, test, vi } from "vitest";
import { drawn, drawnBeat, undrawn, watchShaders } from "./drawn";

test("the campus counts as drawn only when no shader is missing", async () => {
  const body = { dataset: {} as Record<string, string> };
  vi.stubGlobal("document", { body });
  const waiting: { done: (made: null) => void; fail: (e: Error) => void }[] = [];
  const device = { createRenderPipelineAsync: (_plan: { label?: string }) => new Promise<unknown>((done, fail) => waiting.push({ done, fail })) };
  watchShaders({ backend: { device } });
  watchShaders({ backend: { device } });
  const beat = (frames: number) => { for (let i = 0; i < frames; i++) drawnBeat(0.1); };
  const made = [device.createRenderPipelineAsync({ label: "lawn" }), device.createRenderPipelineAsync({ label: "wall" })];
  beat(20);
  expect(drawn()).toBe(false);
  expect(undrawn()).toEqual(["lawn", "wall"]);
  waiting[0]!.done(null);
  await made[0];
  beat(20);
  expect(drawn()).toBe(false);
  // A shader that cannot be made must not keep anybody waiting.
  waiting[1]!.fail(new Error("no"));
  await made[1]!.catch(() => {});
  beat(1);
  expect(body.dataset.drawn).toBeUndefined();
  beat(4);
  expect(drawn()).toBe(true);
  expect(body.dataset.drawn).toBe("true");
  // Later parts of the campus, or another season, can ask for more.
  const more = device.createRenderPipelineAsync({ label: "leaves" });
  beat(1);
  expect(body.dataset.drawn).toBe("false");
  waiting[2]!.done(null);
  await more;
  beat(5);
  expect(body.dataset.drawn).toBe("true");
  vi.unstubAllGlobals();
});
