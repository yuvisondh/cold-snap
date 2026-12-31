import { describe, expect, it } from "vitest";
import { shareText } from "./share";

describe("the message at the end", () => {
  const doors = [
    { state: "fits", points: 10, gem: false }, { state: "fits", points: 43, gem: false }, { state: "nothing", points: 0, gem: false },
    { state: "fits", points: 90, gem: false }, { state: "fits", points: 100, gem: true }, { state: "out", points: 0, gem: false },
  ] as const;
  it("has a row for each question and no answers", () => {
    expect(shareText([...doors], 243, "30 December").split("\n")).toEqual([
      "Cold Snap, 30 December", "243 points", "", "🟨 Full house", "⬛🟨 Good company", "▫️ No answer", "⬛⬛⬛🟨 Last light on", "⬛⬛⬛⬛🌟 Hidden gem",
    ]);
  });
});
