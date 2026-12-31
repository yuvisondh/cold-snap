import { describe, expect, it } from "vitest";
import { at, CROWD, held, LEVELS, levelOf, lightsAt, planFor, START, wordsFor, YOURS, SPREAD, type Given } from "./timeline";
import { revealScene } from "./scene";
import { boxFor } from "./stage";
import { morningOver, nightOf } from "./still";
import { lamp, lamps, orderOf, TABLE, type Window } from "./windows";

const given = (points: number, more: Partial<Given> = {}): Given => ({ points, others: 40, players: 411, gem: points === 100, ai: false, ...more });
const every = Array.from({ length: 81 }, (_, i) => i + 10).concat(100);

describe("the waves", () => {
  it("halve the lights each time and count ten more", () => {
    const { waves } = planFor(given(90));
    expect(waves.map((wave) => wave.points)).toEqual([10, 20, 30, 40, 50, 60, 70, 80, 90]);
    expect(waves.map((wave) => wave.lights)).toEqual([128, 64, 32, 16, 8, 4, 2, 1, 1]);
  });
  it("end at the points of the answer, whatever they are", () => {
    for (const points of every) {
      const { waves, level } = planFor(given(points));
      expect(waves.at(-1)!.points).toBe(level.id === "gem" ? 90 : points);
      expect(waves.at(-1)!.lights).toBe(level.id === "gem" ? 1 : lightsAt(points));
    }
  });
  it("leave one light alone exactly when that is the name of the level", () => {
    for (const points of every) if (points < 100) expect(lightsAt(points) === 1, String(points)).toBe(points >= 80);
    expect(lightsAt(80)).toBe(1);
    expect(levelOf(80).name).toBe("Last light on");
  });
  it("leave two for an answer that an AI gives too", () => {
    const plan = planFor(given(50, { ai: true }));
    expect(plan.waves.at(-1)!.lights).toBe(2);
    expect(plan.words.note).toBe("An AI says it too, so it stops at 50.");
  });
});

describe("the order of things", () => {
  it("is your window, everybody else, the waves, a silence, the name", () => {
    for (const points of every) {
      const plan = planFor(given(points)), times = plan.waves.map((wave) => wave.at);
      expect(YOURS).toBeLessThan(SPREAD.from);
      expect(SPREAD.to).toBeLessThan(START);
      expect(times).toEqual([...times].sort((a, b) => a - b));
      expect(plan.name - times.at(-1)!).toBeGreaterThanOrEqual(240 + 130);
      expect(plan.end).toBeGreaterThan(plan.name);
    }
  });
  it("takes longer for a rarer answer, and never long", () => {
    const names = every.map((points) => planFor(given(points)).name);
    expect(names).toEqual([...names].sort((a, b) => a - b));
    expect(names[0]).toBeLessThan(1500);
    expect(planFor(given(90)).name).toBeLessThan(3800);
    expect(planFor(given(100)).end).toBeLessThan(6000);
  });
  it("goes dark at most three times a second in one place", () => {
    const times = planFor(given(90)).waves.map((wave) => wave.at);
    // A window goes dark once and comes back once at most, so nothing can flash. The waves themselves keep their distance, too.
    for (let i = 1; i < times.length; i++) expect(times[i]! - times[i - 1]!).toBeGreaterThanOrEqual(200);
  });
});

describe("a moment", () => {
  it("tells nothing before it is time", () => {
    for (const points of every) {
      const plan = planFor(given(points));
      expect(at(plan, START - 1)).toMatchObject({ points: 0, lights: CROWD, named: false });
      expect(at(plan, plan.name - 1).named).toBe(false);
      expect(at(plan, plan.name)).toMatchObject({ named: true, points });
    }
    // Two answers look the same until the first of them has ended.
    expect(at(planFor(given(30)), 1500).points).toBe(at(planFor(given(90)), 1500).points);
  });
  it("can be ended at any time, always with the same last picture", () => {
    for (const points of every) {
      const plan = planFor(given(points));
      expect(at(plan, Infinity)).toEqual(at(plan, plan.end));
      expect(at(plan, Infinity)).toMatchObject({ points, named: true, done: true, back: plan.back });
    }
  });
  it("goes back further for a rarer answer and never forwards", () => {
    expect(planFor(given(10)).back).toBe(0);
    expect(planFor(given(90)).back).toBe(1);
    const plan = planFor(given(70));
    let before = 0;
    for (let t = 0; t < plan.end; t += 16) { const { back } = at(plan, t); expect(back).toBeGreaterThanOrEqual(before); before = back; }
  });
  it("waits at the first wave for a slow server", () => {
    expect(held(500, null)).toBe(500);
    expect(held(5000, null)).toBe(START - 1);
    expect(held(5000, 120)).toBe(5000);
    expect(held(5000, 4900)).toBe(START - 1 + 100);
  });
  it("shows only the last picture when things should not move", () => {
    const plan = planFor(given(90), true);
    expect(plan.name).toBeLessThanOrEqual(200);
    expect(at(plan, 0)).toMatchObject({ points: 90, waves: 9, back: 1 });
  });
});

describe("levels and words", () => {
  it("have five names, by points", () => {
    expect(LEVELS.map((level) => level.name)).toEqual(["Full house", "Good company", "Night owls", "Last light on", "Hidden gem"]);
    expect([10, 29, 30, 49, 50, 79, 80, 90, 100].map((points) => levelOf(points).id)).toEqual(["full", "full", "company", "company", "owls", "owls", "last", "last", "gem"]);
  });
  it("say only what was counted", () => {
    const words = (points: number, others: number, players: number, more = {}) => wordsFor(given(points, { others, players, ...more }));
    expect(words(10, 250, 411).line).toBe("More than half say it.");
    expect(words(35, 40, 411).line).toBe("About one in ten says it.");
    expect(words(80, 1, 411).line).toBe("One other says it.");
    expect(words(80, 3, 411).line).toBe("Three others say it.");
    expect(words(90, 0, 411).line).toBe("Nobody else so far.");
    expect(words(84, 0, 9).line).toBe("Nobody else so far.");
    expect(words(100, 2, 411).line).toBe("3 of 412 found it.");
    expect(words(100, 0, 411).line).toBe("You are the first to find it.");
    expect(words(90, 0, 0).line).toBe("You are the first one here.");
  });
  it("say what we expect while fewer than twenty have played, so that no two levels share a sentence", () => {
    const words = (points: number, others: number, players: number) => wordsFor(given(points, { others, players })).line;
    expect([21, 38, 62, 84].map((points) => words(points, 2, 18))).toEqual(["We expect many to say it.", "We expect some to say it.", "We expect a few to say it.", "We expect hardly anyone to say it."]);
    expect([21, 38, 62, 84].map((points) => words(points, 0, 9))).toEqual(["Nobody else yet. We expect many.", "Nobody else yet. We expect some.", "Nobody else yet. We expect a few.", "Nobody else so far."]);
    expect(words(21, 0, 0)).toBe("You are the first one here. We expect many.");
    // The twentieth player gets the count.
    expect(words(38, 2, 19)).toBe("Two others say it.");
  });
  it("say so while the points are estimated", () => {
    expect(wordsFor(given(60, { others: 0, players: 20 })).note).toBe("Estimated.");
    expect(wordsFor(given(60, { others: 0, players: 50 })).note).toBeNull();
    expect(wordsFor(given(15, { others: 9, players: 20 })).note).toBe("Warm in here. Estimated.");
  });
  it("say when a sixth answer does not count", () => {
    expect(wordsFor(given(60, { spare: true })).note).toBe("Not among your best five.");
    expect(wordsFor(given(50, { spare: true, ai: true })).note).toContain("An AI");
  });
});

describe("the windows", () => {
  // A made-up tower of 12 by 15 windows and 300 more around it.
  const windows: Window[] = [[0, 0, 0, 0]];
  for (let y = 0; y < 15; y++) for (let x = 0; x < 12; x++) windows.push([0.6 + x * 0.008, 0.35 + y * 0.018, 200 + ((x * 7 + y * 3) % 9) * 20, 1]);
  for (let i = 0; i < 300; i++) windows.push([(i % 30) / 30, 0.4 + Math.floor(i / 30) * 0.05, 40, 0]);
  const left = (points: number, seed: number, time = Infinity, more = {}) => {
    const plan = planFor(given(points, more)), order = orderOf(windows, seed, plan.ai);
    return windows.map((_, i) => i).slice(1).filter((i) => lamp(plan, order, i, time) > 0.5);
  };
  it("are all dark at first, then all lit", () => {
    expect(left(60, 1, 0)).toHaveLength(0);
    expect(left(60, 1, START - 1)).toHaveLength(windows.length - 1);
    expect(left(60, 1, YOURS + 120)).toEqual([orderOf(windows, 1).yours]);
  });
  it("go dark by halves", () => {
    for (const points of [10, 20, 30]) expect(left(points, 3, planFor(given(points)).name - 61).length / (windows.length - 1)).toBeCloseTo(2 ** (-points / 10), 1);
    expect(left(50, 3)).toHaveLength(8);
    expect(left(70, 3)).toHaveLength(2);
  });
  it("fill the house again for a common answer, dimmer than those who said the same", () => {
    const plan = planFor(given(20)), order = orderOf(windows, 3), all = windows.map((_, i) => lamp(plan, order, i, Infinity)).slice(1);
    expect(Math.min(...all)).toBe(0.5);
    expect(all.filter((bright) => bright === 1).length / all.length).toBeCloseTo(0.25, 1);
    expect(lamp(planFor(given(35)), order, order.rank.findIndex((rank) => rank > 200), Infinity)).toBe(0);
  });
  it("leave yours alone for the last light, for every question", () => {
    for (let seed = 1; seed < 40; seed++) expect(left(80, seed)).toEqual([orderOf(windows, seed).yours]);
  });
  it("come back everywhere for the gem, after a moment with only yours", () => {
    const plan = planFor(given(100));
    expect(left(100, 5, plan.dawn! - 1)).toEqual([orderOf(windows, 5).yours]);
    expect(left(100, 5)).toHaveLength(windows.length - 1);
  });
  it("show the one next door for an answer of an AI", () => {
    const order = orderOf(windows, 2, true);
    expect(left(50, 2, Infinity, { ai: true }).sort()).toEqual([order.yours, order.next].sort());
    const table = lamps(planFor(given(50, { ai: true })), order, Infinity, new Uint8Array(TABLE * TABLE * 4));
    expect([table[order.next * 4 + 2], table[order.yours * 4 + 1]]).toEqual([255, 255]);
  });
  it("never leave you in the dark once the level has its name", () => {
    // The rims of every level.
    for (const points of [10, 29, 30, 49, 50, 79, 80, 85, 90, 100]) {
      const plan = planFor(given(points)), order = orderOf(windows, points), table = new Uint8Array(TABLE * TABLE * 4);
      let lamp = 1, glow = 1;
      for (let t = plan.name; t < plan.end + 3000; t += 15) {
        const scene = revealScene(plan, order, t, { evening: 1, night: 0 }, [0.4, 0.05, 0.42, 0.72], table);
        lamp = Math.min(lamp, table[order.yours * 4]! / 255); glow = Math.min(glow, scene.glow);
      }
      expect(lamp, `the lamp at ${points} points`).toBeGreaterThan(0.4);
      if (points >= 80 && points < 100) expect(glow, `the glow at ${points} points`).toBeGreaterThan(0.25);
    }
  });
  it("are drawn the same again for the same question", () => {
    expect(orderOf(windows, 7)).toEqual(orderOf(windows, 7));
    expect(new Set([1, 2, 3, 4, 5, 6].map((seed) => orderOf(windows, seed).yours)).size).toBeGreaterThan(3);
  });
});

describe("the picture", () => {
  const tower = [0.594, 0.335, 0.12, 0.3];
  it("fills the page at every size and never shows a place outside itself", () => {
    // A phone upright and on its side, a tablet, old and wide screens, a narrow pane.
    for (const [width, height] of [[390, 844], [844, 390], [768, 1024], [1024, 768], [1280, 720], [1440, 900], [2560, 1080], [320, 900], [900, 900]] as const)
      for (const back of [0, 0.3, 1]) for (const focus of [0, 1]) for (const lift of [0, 1]) for (const free of [[0.4, 0.05, 0.42, 0.72], [0.04, 0.19, 0.92, 0.39]] as const) {
        const [x, y, w, h] = boxFor(width, height, { free, back, focus, lift }, tower, [0.62, 0.4]), what = `${width}x${height} back ${back} focus ${focus} lift ${lift}`;
        expect(Math.min(x, y), what).toBeGreaterThanOrEqual(0);
        expect(Math.max(x + w, y + h), what).toBeLessThanOrEqual(1 + 1e-9);
        // Nothing is stretched: the part shown has the shape of the page.
        expect((w * 16) / (h * 9), what).toBeCloseTo(width / height, 6);
      }
  });
  it("has the same windows on without WebGL2", () => {
    const of = (...points: number[][]) => new Uint8ClampedArray(points.flatMap(([r, g, b]) => [r!, g!, b!, 255]));
    const dark = of([10, 12, 20], [10, 12, 20], [200, 200, 200]), lit = of([110, 90, 60], [110, 90, 60], [200, 200, 200]), rooms = of([1, 0, 0], [2, 0, 0], [0, 0, 0]);
    const table = new Uint8Array(TABLE * TABLE * 4); table[4] = 255;
    const out = nightOf(dark, lit, rooms, table, { hush: 1, dawn: 0 }, new Uint8ClampedArray(12));
    expect(out[0]!).toBeGreaterThan(150);
    expect(out[4]!).toBeLessThan(15);
    // A street lamp steps back with the crowd.
    expect(out[8]!).toBeLessThan(80);
  });
  it("turns red behind the mountains for a hidden gem, also without WebGL2", () => {
    const rows = (dawn: number) => { const night = new Uint8ClampedArray(100 * 4).map((_, i) => [20, 26, 44, 255][i % 4]!); return morningOver(night, new Uint8ClampedArray(100 * 4).fill(150), 1, dawn); };
    const at = (picture: Uint8ClampedArray, row: number) => [...picture.slice(row * 4, row * 4 + 3)] as [number, number, number];
    expect(at(rows(0), 34)).toEqual([20, 26, 44]);
    const [red, green, blue] = at(rows(1), 34);
    expect(red).toBeGreaterThan(140); expect(red).toBeGreaterThan(green * 1.5); expect(green).toBeGreaterThan(blue);
    // The ground at the bottom hardly sees it yet.
    expect(at(rows(1), 99)[0]).toBeLessThan(red / 2);
  });
});
