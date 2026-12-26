import { expect, test } from "vitest";
import { raceBetween } from "./challenge";
import { checkRun } from "./check";
import { ghostAt } from "./recording";
import { finishRun, resultOf, shareText } from "./results";
import { Run } from "./run";
import { openSave } from "./save";
import { COLD, MILD, runRace } from "./test-runner";

const race = raceBetween("STATION", "ICT")!;
// The straight line crosses open ground until it meets the Earth Sciences building.
const inside = (p: number) => p > 0.72;

test("replaying a recording gives exactly the same result", () => {
  for (const weather of [COLD, MILD]) {
    const run = runRace(race, weather, { indoors: inside });
    expect(run.state).toBe("finished");
    const again = checkRun(race, weather, run.recording);
    if (!again.ok) throw new Error(again.reason);
    expect(again.progress.finishMs).toBe(run.elapsedMs);
    expect(again.progress.warmth).toBe(run.warmth);
    expect(again.progress.indoorShare).toBe(run.indoorShare);
    expect(resultOf(race, again.progress)).toEqual(resultOf(race, run.progress));
  }
});

test("a real run takes 1.5 to 4 minutes and a recording stays small", () => {
  const run = runRace(race, MILD);
  expect(run.elapsedMs).toBeGreaterThan(75_000);
  expect(run.elapsedMs).toBeLessThan(240_000);
  expect(run.recording.length).toBeLessThan(4000);
});

test("the finish time is measured between samples, not rounded to them", () => {
  const speeds = [5.0, 5.001, 5.002].map((speed) => runRace(race, MILD, { speed }).elapsedMs);
  expect(speeds[0]).toBeGreaterThan(speeds[1]!);
  expect(speeds[1]).toBeGreaterThan(speeds[2]!);
  expect(speeds[0]! - speeds[2]!).toBeLessThan(120);
});

test("running out of warmth slows you down but still lets you finish", () => {
  const frozen = runRace(race, { ...COLD, feelsLike: -45 });
  expect(frozen.state).toBe("finished");
  expect(frozen.warmth).toBeLessThan(0.05);
  expect(frozen.elapsedMs).toBeGreaterThan(runRace(race, MILD).elapsedMs * 1.3);
});

test("a jump, a wrong start and ten minutes of waiting each stop the run", () => {
  const jump = runRace(race, MILD, { meddle: (step, at) => { if (step === 600) at.x -= 40; } });
  expect([jump.state, jump.stoppedBy]).toEqual(["stopped", "jump"]);
  const start = runRace(race, MILD, { meddle: (step, at) => { if (step === 0) at.z += 20; } });
  expect([start.state, start.stoppedBy]).toEqual(["stopped", "start"]);
  const idle = runRace(race, MILD, { speed: 0 });
  expect([idle.state, idle.stoppedBy]).toEqual(["stopped", "time"]);
  expect(finishRun(idle, openSave(null))).toBeNull();
});

test("a lift ride keeps the run going, any other teleport ends it", () => {
  const { from } = race;
  const after = (step: number, indoors: boolean) => {
    const run = new Run(race, MILD, "practice");
    for (let i = 0; i < 60; i++) run.tick({ x: from.x, y: 0, z: from.z, indoors });
    run.tick({ x: from.x + step, y: 4, z: from.z, indoors, teleported: true });
    for (let i = 0; i < 60; i++) run.tick({ x: from.x + step, y: 4, z: from.z, indoors });
    return run.stoppedBy;
  };
  expect(after(1.4, true)).toBeNull();
  expect(after(1.4, false)).toBe("jump");
  expect(after(5, true)).toBe("jump");
});

test("a ghost follows the same path at the same times", () => {
  const seen: { x: number; z: number }[] = [];
  const run = runRace(race, MILD, { meddle: (_, at) => seen.push({ ...at }) });
  for (const step of [0, 7, 60, 333, 2000]) {
    const ghost = ghostAt(run.recording, (step / 60) * 1000)!;
    expect(Math.hypot(ghost.x - seen[step]!.x, ghost.z - seen[step]!.z)).toBeLessThan(0.1);
  }
  // Due west is 270 degrees.
  expect(Math.abs(ghostAt(run.recording, 20_000)!.heading - 270)).toBeLessThan(1.5);
  const end = ghostAt(run.recording, 9_999_999)!;
  expect(Math.hypot(end.x - seen.at(-1)!.x, end.z - seen.at(-1)!.z)).toBeLessThan(1.5);
  expect(ghostAt("not a recording", 0)).toBeNull();
});

test("the share text has the agreed shape and names no building on the way", () => {
  const text = shareText({ ...race, number: 12 }, { ms: 108_900, indoorShare: 0.798, blocks: ["🟦", "🟧", "🟧", "🟧"] });
  expect(text).toBe("Cold Snap #12\nStation → ICT 1:48\n80% indoors 🟦🟧🟧🟧");
  expect(shareText(race, { ms: 60_000, indoorShare: 0, blocks: ["🟦"] })).toMatch(/^Cold Snap practice\n/);
});

test("one block per started half minute, blue outside and orange inside", () => {
  const { blocks, ms, indoorShare } = resultOf(race, runRace(race, MILD, { indoors: inside }).progress);
  expect(blocks).toHaveLength(Math.ceil(ms / 30_000));
  expect(blocks[0]).toBe("🟦");
  expect(blocks.at(-1)).toBe("🟧");
  expect(indoorShare).toBeGreaterThan(0.1);
});
