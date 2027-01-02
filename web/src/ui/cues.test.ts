import { expect, test } from "vitest";
import places from "../../../data/campus/places.json";
import { nav } from "../player/walkers.testkit";
import { cueOf, soon } from "./cues";

test("every step of real routes becomes a picture and at most two words", () => {
  const ids = places.map((p) => p.id);
  const seen = new Set<string>();
  for (let i = 0; i < ids.length; i++) {
    for (const options of [{ preferIndoor: false, stepFree: false }, { preferIndoor: true, stepFree: true }]) {
      const route = nav.route(i % 5 ? ids[i]! : "STATION", ids[(i * 7 + 11) % ids.length]!, options);
      for (const [k, step] of route?.steps.entries() ?? []) {
        const cue = cueOf(route!, k);
        seen.add(cue.words);
        expect(cue.words.split(" ").length, step.text).toBeLessThanOrEqual(2);
        // "Ahead" is only right for sentences that really say to go on.
        if (cue.words === "Ahead") expect(step.text).toMatch(/^(Leave .+ and )?(walk|go through|keep going|continue)/i);
        if (/^(Enter|Go into)/.test(step.text)) expect(cue.name, step.text).toBeTruthy();
        // Every building on the way is said by its letters.
        if (cue.glyph === "enter" && cue.name) expect(soon(cue), step.text).toMatch(/^enter ([A-Z][A-Z0-9]+|University Station)$/);
      }
    }
  }
  for (const word of ["Left", "Right", "Outside", "Enter", "Tunnel", "Stairs up", "Stairs down", "Elevator"]) expect(seen).toContain(word);
});

test("an elevator to a known floor says its name", () => {
  const step = (text: string) => ({ kind: "indoor" as const, text, metres: 0, seconds: 40, points: [] });
  const route = { metres: 0, seconds: 0, indoorShare: 1, steps: ["up to floor 8", "down to floor 1", "down to the basement"].map((where) => step(`Take the elevator ${where}`)) };
  expect(route.steps.map((_, i) => cueOf(route, i))).toMatchObject([{ glyph: "arrow", words: "Floor 8" }, { glyph: "down", words: "Floor 1" }, { glyph: "down", words: "Basement" }]);
});

test("an elevator says how many floors", () => {
  const step = (text: string) => ({ kind: "indoor" as const, text, metres: 0, seconds: 40, points: [] });
  const route = { metres: 0, seconds: 0, indoorShare: 1, steps: [step("Take the elevator down 1 floor"), step("Take the elevator up 2 floors to Social Sciences")] };
  expect(cueOf(route, 0)).toMatchObject({ glyph: "down", words: "Down 1" });
  expect(cueOf(route, 1)).toMatchObject({ glyph: "arrow", words: "Up 2" });
});

test("a steep ramp is no part of a building's name", () => {
  const step = (text: string) => ({ kind: "indoor" as const, text, metres: 0, seconds: 40, points: [] });
  const cues = ["Go into Social Sciences, up a steep ramp", "Go through Social Sciences to SS 9, down a steep ramp"].map((text) => cueOf({ metres: 0, seconds: 0, indoorShare: 1, steps: [step(text)] }, 0));
  expect(cues.map(({ words, name }) => [words, name])).toEqual([["Enter", "Social Sciences"], ["Ahead", "Social Sciences"]]);
});
