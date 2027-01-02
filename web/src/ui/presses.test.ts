import { expect, test } from "vitest";
import { Presses } from "./presses";

/** Whether somebody walks after these presses: on the open picture or not, and when. */
const walks = (double: boolean, ...presses: [open: boolean, at: number][]) => {
  const all = new Presses();
  for (const [open, at] of presses) all.press(open, at);
  return all.walks(double);
};

test("a double click and a tap on the open picture walk", () => {
  expect(walks(true, [true, 1000], [true, 1200])).toBe(true);
  expect(walks(false, [true, 1000])).toBe(true);
  expect(walks(false, [true, 1000], [true, 1200])).toBe(true);
});

test("nothing walks on the start page or beside something open", () => {
  expect(walks(true, [false, 1000], [false, 1200])).toBe(false);
  expect(walks(false, [false, 1000])).toBe(false);
});

test("a double click or double tap that closes something does not walk as well", () => {
  expect(walks(true, [false, 1000], [true, 1200])).toBe(false);
  // However slow somebody has set their double click.
  expect(walks(true, [false, 1000], [true, 1900])).toBe(false);
  expect(walks(false, [false, 1000], [true, 1200])).toBe(false);
  expect(walks(false, [false, 1000], [true, 2000])).toBe(true);
});
