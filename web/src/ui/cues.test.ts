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
        const next = soon(route!, k), line = next ? `${next.words} ${next.name ?? ""}`.trim() : "";
        // "Then ahead" says nothing, and nobody new knows the letters of a building.
        expect(line, step.text).not.toMatch(/ahead|[A-Z]{2}/);
        if (cue.words === "Ahead") expect(next === null, step.text).toBe(/^(Leave .+ and )?(walk|keep going)/i.test(step.text));
        // "Then bridge" leaves open which one.
        expect(line, step.text).not.toMatch(/(bridge|tunnel)( to)?$/);
        // A bridge that ends at a flight is named after what stands behind that.
        if (next?.name) expect([step.text, ...(/bridge|tunnel/.test(step.text) ? route!.steps.slice(k).map((s) => s.text) : [])].join()).toContain(next.name);
      }
    }
  }
  for (const word of ["Left", "Right", "Outside", "Enter", "Tunnel", "Stairs up", "Stairs down", "Elevator"]) expect(seen).toContain(word);
});

test("what comes next is said by its full name where the line has room for it, and otherwise by what one does", () => {
  const line = (...texts: string[]) => {
    const steps = ["Walk 90 m north along the path", ...texts].map((text) => ({ kind: "indoor" as const, text, metres: 0, seconds: 40, points: [] })), next = soon({ metres: 0, seconds: 0, indoorShare: 1, steps }, 1);
    return next && [next.words, next.name].filter(Boolean).join(" ");
  };
  expect(line("Enter Administration and go through it")).toBe("enter Administration");
  expect(line("Go into Taylor Institute for Teaching and Learning")).toBe("go inside");
  expect(line("Cross the indoor bridge to Social Sciences")).toBe("bridge to Social Sciences");
  expect(line("Cross the indoor bridge to Education Classroom Block")).toBe("Education Classroom Block");
  expect(line("Cross the indoor bridge to Information and Communication Technology")).toBeNull();
  expect(line("Cross the indoor bridge", "Take the stairs down", "Go through Science Theatres")).toBe("bridge to Science Theatres");
  expect(line("Take the tunnel", "Take the stairs up", "Keep going through Science B to SB 9901")).toBe("tunnel to Science B");
  expect(line("Cross the bridge", "Walk 55 m north along the path", "Enter Science B and go through it")).toBeNull();
  expect(line("Go through Science Theatres to ICT 9901")).toBe("Science Theatres");
  expect(line("Continue into Science B")).toBe("Science B");
  expect(line("Go through Information and Communication Technology")).toBe("the next building");
  // Nothing new comes: one is in it already, or walks on.
  expect(line("Keep going through Science B")).toBeNull();
  expect(line("Walk 30 m north along the path")).toBeNull();
  expect([line("Turn left and walk 30 m along the path"), line("Take the stairs down"), line("Take the elevator")]).toEqual(["left", "stairs down", "elevator"]);
  // "Then floor 8" does not say how one gets there.
  expect(["up to floor 8", "down to the basement", "up 3 floors", "down 1 floor", "up to floor 10 to ICT 9901"].map((where) => line(`Take the elevator ${where}`)))
    .toEqual(["elevator to floor 8", "elevator to the basement", "elevator up 3 floors", "elevator down 1 floor", "elevator to floor 10"]);
});

test("an elevator to a known floor says its name", () => {
  const step = (text: string) => ({ kind: "indoor" as const, text, metres: 0, seconds: 40, points: [] });
  const route = { metres: 0, seconds: 0, indoorShare: 1, steps: ["up to floor 8", "down to floor 1", "down to the basement"].map((where) => step(`Take the elevator ${where}`)) };
  expect(route.steps.map((_, i) => cueOf(route, i))).toMatchObject(["up to floor 8", "down to floor 1", "down to the basement"].map((to) => ({ glyph: "lift", words: "Elevator", to })));
});

test("an elevator says how many floors", () => {
  const step = (text: string) => ({ kind: "indoor" as const, text, metres: 0, seconds: 40, points: [] });
  const route = { metres: 0, seconds: 0, indoorShare: 1, steps: [step("Take the elevator down 1 floor"), step("Take the elevator up 2 floors to Social Sciences")] };
  // An arrow down would say "turn back", as it does elsewhere.
  expect(cueOf(route, 0)).toMatchObject({ glyph: "lift", words: "Elevator", to: "down 1 floor" });
  expect(cueOf(route, 1)).toMatchObject({ glyph: "lift", words: "Elevator", to: "up 2 floors" });
});

test("the picture of stairs goes the way they go", () => {
  const route = { metres: 0, seconds: 0, indoorShare: 1, steps: ["up", "down", "down to Science B"].map((where) => ({ kind: "stairs" as const, text: `Take the stairs ${where}`, metres: 0, seconds: 40, points: [] })) };
  expect(route.steps.map((_, i) => cueOf(route, i))).toMatchObject([{ glyph: "stairs", words: "Stairs up" }, { glyph: "stairsDown", words: "Stairs down" }, { glyph: "stairsDown", words: "Stairs down" }]);
});

test("a steep ramp is no part of a building's name", () => {
  const step = (text: string) => ({ kind: "indoor" as const, text, metres: 0, seconds: 40, points: [] });
  const cues = ["Go into Social Sciences, up a steep ramp", "Go through Social Sciences to SS 9, down a steep ramp"].map((text) => cueOf({ metres: 0, seconds: 0, indoorShare: 1, steps: [step(text)] }, 0));
  expect(cues.map(({ words, name }) => [words, name])).toEqual([["Enter", "Social Sciences"], ["Ahead", "Social Sciences"]]);
});
