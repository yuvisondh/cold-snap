import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { fakePage } from "./page.testkit";

fakePage();
const { polite, say, urgent } = await import("./voice");
const wait = (ms: number) => vi.advanceTimersByTime(ms);
beforeAll(() => { vi.useFakeTimers(); });
beforeEach(() => { wait(5000); polite.textContent = ""; });
afterAll(() => { vi.useRealTimers(); });

test("a line that follows at once is read after the one before it, not in its place", () => {
  say("Finding a new way from here");
  wait(20);
  say("Dining Centre. 7 min, 530 m. Steep part.");
  wait(150);
  say("Turn left");
  wait(60);
  expect(polite.textContent).toBe("Finding a new way from here. Dining Centre. 7 min, 530 m. Steep part. Turn left");
});

test("a line that comes later stands alone", () => {
  say("Turn left");
  wait(1500);
  say("Turn right");
  wait(60);
  expect(polite.textContent).toBe("Turn right");
});

test("the same line twice is read once more, not twice in a row", () => {
  say("Turn left");
  wait(300);
  say("Turn left");
  expect(polite.textContent).toBe("");
  wait(60);
  expect(polite.textContent).toBe("Turn left");
});

test("an urgent line takes the place of the one before it", () => {
  say("1", true);
  wait(300);
  say("Go", true);
  wait(60);
  expect([urgent.textContent, polite.textContent]).toEqual(["Go", ""]);
});
