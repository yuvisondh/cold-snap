import { afterEach, expect, test, vi } from "vitest";
import type { Part } from "./parts";
import type { Answer, Ask } from "./worker";

/** Stands in for the browser's worker. The test gives its answers. */
class Reader extends EventTarget {
  static all: Reader[] = [];
  asked: Ask[] = [];
  ended = false;
  constructor() {
    super();
    Reader.all.push(this);
  }
  postMessage(ask: Ask) {
    this.asked.push(ask);
  }
  terminate() {
    this.ended = true;
  }
  answer(data: Answer) {
    if (!this.ended) this.dispatchEvent(new MessageEvent("message", { data }));
  }
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("the reader of models ends when nobody asks, and a building that comes close later still loads", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("Worker", Reader);
  vi.stubGlobal("document", { baseURI: "http://localhost/" });
  const { loadModel } = await import("./models");
  const parts = (family: string) => [{ family } as Part];

  const [first, second] = [loadModel("MT", 2), loadModel("ES", 2)];
  const [reader] = Reader.all as [Reader];
  expect(Reader.all).toHaveLength(1);
  reader.answer({ ticket: reader.asked[0]!.ticket, parts: parts("glass") });
  expect(await first).toEqual(parts("glass"));
  // One is still being read, however long it takes.
  vi.advanceTimersByTime(60_000);
  expect(reader.ended).toBe(false);
  reader.answer({ ticket: reader.asked[1]!.ticket, parts: parts("precast") });
  expect(await second).toEqual(parts("precast"));

  // A wish within the pause keeps it.
  vi.advanceTimersByTime(4000);
  const third = loadModel("SA", 1);
  vi.advanceTimersByTime(4000);
  expect(reader.ended).toBe(false);
  reader.answer({ ticket: reader.asked[2]!.ticket, parts: parts("brick") });
  await third;
  vi.advanceTimersByTime(10_000);
  expect(reader.ended).toBe(true);

  const later = loadModel("EEEL", 0);
  const again = Reader.all[1]!;
  expect(again.asked[0]!.url).toBe("http://localhost/models/EEEL-0.glb.gz");
  again.answer({ ticket: again.asked[0]!.ticket, parts: parts("wood") });
  expect(await later).toEqual(parts("wood"));

  // A reader that breaks says so, and the next wish gets a new one.
  const broken = loadModel("EEEL", 1);
  again.dispatchEvent(Object.assign(new Event("error"), { message: "no memory" }));
  await expect(broken).rejects.toThrow("no memory");
  expect(again.ended).toBe(true);
  void loadModel("EEEL", 1);
  expect(Reader.all[2]!.asked).toHaveLength(1);
});
