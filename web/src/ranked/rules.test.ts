import { describe, expect, test } from "vitest";
import { seeded } from "../world/random";
import { addDays, closesAt, dayOf, finalAt, isDay, mondayOf, momentOf, weekday } from "./calendar";
import { TYPES } from "./contract";
import { added, readList, taught } from "./lists";
import { drawName, PAIRS } from "./names";
import { better, justAbove, kept, learned, pointsFor, ranked } from "./points";
import { SAMPLE } from "./sample";
import { keyOf, marker, plain } from "./words";

describe("the day in Calgary", () => {
  const at = (text: string) => Date.parse(text);

  test("turns at midnight, six hours behind world time, in winter and in summer", () => {
    expect(dayOf(at("2027-01-15T05:59:59Z"))).toBe("2027-01-14");
    expect(dayOf(at("2027-01-15T06:00:00Z"))).toBe("2027-01-15");
    expect(dayOf(at("2027-07-15T05:59:59Z"))).toBe("2027-07-14");
    expect(dayOf(at("2027-07-15T06:00:00Z"))).toBe("2027-07-15");
  });

  test("did not change its clocks on 1 November 2026", () => {
    for (const day of ["2026-10-31", "2026-11-01", "2026-11-02"]) {
      expect(new Date(momentOf(day)).toISOString()).toBe(`${day}T06:00:00.000Z`);
      expect(closesAt(day) - momentOf(day)).toBe(24 * 3_600_000);
    }
    // The computer's own time zone tables agree, where they are new enough to know the law.
    expect(new Date("2027-01-15T18:00:00Z").toLocaleTimeString("en-CA", { timeZone: "America/Edmonton", hour12: false })).toBe("12:00:00");
  });

  test("a new offset is one more row in the table", () => {
    const table = [{ from: 0, hours: -6 }, { from: at("2028-11-05T08:00:00Z"), hours: -7 }];
    expect(dayOf(at("2028-11-06T06:30:00Z"), table)).toBe("2028-11-05");
    expect(closesAt("2028-11-04", table)).toBe(at("2028-11-05T06:00:00Z"));
    expect(closesAt("2028-11-05", table)).toBe(at("2028-11-06T07:00:00Z")); // that day has 25 hours
    expect(finalAt("2028-11-05", table)).toBe(at("2028-11-06T16:00:00Z"));
    for (let t = at("2028-11-04T00:00:00Z"); t < at("2028-11-08T00:00:00Z"); t += 1_800_000) {
      const day = dayOf(t, table);
      expect(momentOf(day, 0, table)).toBeLessThanOrEqual(t);
      expect(closesAt(day, table)).toBeGreaterThan(t);
    }
  });

  test("is final at nine the next morning, and a week begins on Monday", () => {
    expect(finalAt("2027-01-15")).toBe(at("2027-01-16T15:00:00Z"));
    expect([weekday("2027-01-15"), weekday("2027-01-17"), mondayOf("2027-01-17"), addDays("2026-12-31", 1)]).toEqual([5, 7, "2027-01-11", "2027-01-01"]);
    expect(["2027-01-15", "2027-02-30", "2027-1-5", "latest", "../secret"].map(isDay)).toEqual([true, false, false, false, false]);
  });
});

describe("marking", () => {
  const [month, picnic, family, beach, paper] = SAMPLE.map(marker) as [ReturnType<typeof marker>, ...ReturnType<typeof marker>[]];
  const say = (mark: ReturnType<typeof marker>, text: string) => { const { state, entry, guess } = mark(text); return [state, entry, guess]; };

  test.each([
    ["the word itself", month, "January", "January"],
    ["another language, with and without accents", month, "Décembre", "December"],
    ["the same", month, "decembre", "December"],
    ["a short form", month, "  FEB. ", "February"],
    ["small words around it", picnic, "maybe a picnic blanket", "blanket"],
    ["the plural", picnic, "coolers", "cooler"],
    ["the singular of a word in -es", picnic, "paper plate", "plates"],
    ["stretched letters", family, "mommmm", "mother"],
    ["an apostrophe left out", beach, "mermaids purse", "mermaid's purse"],
    ["two answers: the first counts", beach, "sand and shells", "sand"],
    ["the same with a slash", beach, "crab/lobster", "crab"],
    ["filler words", beach, "people with their towels", "towels"],
    ["more filler words", beach, "really big rocks", "rocks"],
    ["a word that makes no difference", paper, "paper airplane", "plane"],
    ["a general word", picnic, "snacks", "food"],
  ])("%s", (_, mark, text, entry) => {
    expect(say(mark, text)).toEqual(["right", entry, false]);
  });

  test.each([
    [month, "Janury", "January"], [month, "agust", "August"], [picnic, "sandwhich", "sandwiches"], [picnic, "bakset", "basket"],
    [beach, "sadn", "sand"], [family, "brothr", "brother"], [beach, "san", "sand"],
  ])("a spelling mistake is asked about, not counted: %#", (mark, text, entry) => {
    expect(say(mark, text)).toEqual(["right", entry, true]);
  });

  test("known wrong answers, nothing at all, and what a person must decide", () => {
    expect(say(month, "Easter")).toEqual(["wrong", "Easter", false]);
    expect(say(month, "eastr")).toEqual(["unsure", "Easter", false]);
    for (const text of ["", "   ", "idk", "I don't know", "???", "x", "🙂"]) expect(month(text).state).toBe("nothing");
    expect(say(picnic, "guitar")).toEqual(["unsure", null, false]);
    expect(picnic("my grandmother's famous cheese").note).toBe("has in it: cheese");
  });

  test("never guesses between two entries", () => {
    const mark = marker({ answers: [{ names: ["marten"], group: "rare" }, { names: ["martin"], group: "rare" }], wrong: [], drop: [] });
    expect(mark("martenn")).toMatchObject({ state: "right", entry: "marten", guess: true });
    expect(mark("martan")).toEqual({ state: "unsure", entry: null, note: "near: marten / martin", guess: false, inside: null });
  });

  test("random letters do not land on an answer", () => {
    const random = seeded(7);
    const letters = () => Array.from({ length: 3 + Math.floor(random() * 8) }, () => "abcdefghijklmnopqrstuvwxyz"[Math.floor(random() * 26)]).join("");
    let hits = 0;
    for (let i = 0; i < 3000; i++) for (const mark of [month, picnic, family, beach, paper]) if (mark!(letters()).state === "right") hits++;
    expect(hits / 15000).toBeLessThan(0.01);
  });

  test("strange text is only text", () => {
    for (const text of ["<script>alert(1)</script>", "'; drop table round; --", "a".repeat(60), "\u0000\u202e", "ا ل ش", "नमस्ते", "\ud800", "𝕛𝕒𝕟", "(((((((((", "...", "and or and or"]) {
      expect(["right", "unsure", "nothing", "wrong"]).toContain(month(text).state);
    }
    expect(say(month, "𝕛𝕒𝕟")).toEqual(["right", "January", false]);
    expect(plain("नमस्ते")).toBe(plain("नमस्ते".normalize("NFD")));
    expect(keyOf("the")).toBe("the"); // a name made of small words only stays a name
  });

  test("two words that differ only in the vowel signs of Hindi, Punjabi or Thai are two words", () => {
    for (const [one, other] of [["पानी", "पेन"], ["ਚੂਹਾ", "ਚਾਹ"], ["ปู", "ปา"]] as const) expect(keyOf(one)).not.toBe(keyOf(other));
    // Accents and the dots beneath a letter still make no difference.
    expect(keyOf("café")).toBe(keyOf("cafe"));
    expect(keyOf("सड़क")).toBe(keyOf("सडक"));
    // An emoji ends in a mark, too, and is no letter.
    expect(plain("sun ☀️ and 1️⃣ moon ❤️")).toBe("sun and 1 moon");
  });
});

describe("points", () => {
  const plainAnswer = { estimate: 0.225, ai: false, gem: false };

  test("ten more each time the crowd halves", () => {
    expect([1000, 500, 250, 125].map((others) => pointsFor({ estimate: 0, ai: false, gem: false }, others, 2000 - 20))).toEqual([10, 20, 30, 40]);
  });

  test("never under 10 or over 90; an AI's idea never over 50", () => {
    expect(pointsFor(plainAnswer, 20, 20)).toBe(10);
    expect(pointsFor({ estimate: 0.0001, ai: false, gem: false }, 0, 5000)).toBe(90);
    expect(pointsFor({ estimate: 0.0001, ai: true, gem: false }, 0, 5000)).toBe(50);
    expect(pointsFor({ estimate: 0.3, ai: true, gem: false }, 5, 20)).toBe(pointsFor({ estimate: 0.3, ai: false, gem: false }, 5, 20));
  });

  test("the example of the design: four others of twenty said the first thought", () => {
    expect(pointsFor(plainAnswer, 4, 19)).toBe(22);
    expect(pointsFor({ estimate: 0.027, ai: false, gem: false }, 1, 19)).toBe(47);
    expect(pointsFor({ estimate: 0.009, ai: false, gem: false }, 0, 19)).toBe(78);
  });

  test("the gem is worth 100 until more than 3 people, or 5 in 100, have it", () => {
    const gem = { estimate: 0.005, ai: false, gem: true };
    expect([0, 2, 3].map((others) => pointsFor(gem, others, 10))).toEqual([100, 100, pointsFor({ ...gem, gem: false }, 3, 10)]);
    expect([9, 10].map((others) => pointsFor(gem, others, 199) === 100)).toEqual([true, false]);
  });

  test("the finder keeps two thirds of what was first shown", () => {
    for (let first = 10; first <= 100; first++) expect(kept(10, first)).toBeGreaterThanOrEqual((first * 2) / 3);
    expect([kept(25, 90), kept(80, 90), kept(80, 71)]).toEqual([60, 80, 80]);
  });

  test("each copy costs the points of everybody who gave it, and points rise when others answer something else", () => {
    const answer = { estimate: 0.005, ai: false, gem: false };
    let last = 101;
    for (let others = 0; others < 60; others++) {
      const now = pointsFor(answer, others, 100);
      expect(now).toBeLessThanOrEqual(others < 8 ? last - 1 : last); // later copies can disappear in the rounding
      last = now;
    }
    expect(pointsFor(answer, 2, 200)).toBeGreaterThan(pointsFor(answer, 2, 50));
  });

  test("estimates move towards what students really said", () => {
    expect(learned(0.225, 0, 0)).toBe(0.225);
    expect(learned(0.005, 40, 180)).toBeCloseTo(0.2005);
  });

  test("the near miss is the answer just above, and of equal ones the nearest on the list", () => {
    const list = [90, 78, 20, 65, 78, 90].map((points, i) => ({ name: "abcdef"[i], points }));
    expect(justAbove(list, 3)?.name).toBe("e");
    expect(justAbove(list, 2)?.name).toBe("d");
    expect(justAbove(list, 0)).toBeNull();
  });

  test("equal points: less time first; without the clock they share the place", () => {
    const all = [{ points: 300, seconds: 50 }, { points: 310, seconds: 99 }, { points: 300, seconds: 40 }, { points: 300, seconds: 50 }, { points: 10, seconds: 1 }];
    expect(ranked(all, true).map(({ place, points, seconds }) => [place, points, seconds])).toEqual([[1, 310, 99], [2, 300, 40], [3, 300, 50], [3, 300, 50], [5, 10, 1]]);
    expect(ranked(all, false).map(({ place }) => place)).toEqual([1, 2, 2, 2, 5]);
    expect(better({ points: 1, seconds: 0 }, { points: 2, seconds: 99 }, true)).toBeGreaterThan(0);
  });
});

describe("lists", () => {
  test("the shares of a list follow its groups", () => {
    const month = SAMPLE[0]!;
    const of = (name: string) => month.answers.find((answer) => answer.names[0] === name)!;
    expect(of("January").estimate).toBeCloseTo(0.225);
    expect(of("July").estimate).toBeCloseTo(0.075);
    expect(of("November").estimate).toBeCloseTo(0.07 / 3);
    expect(SAMPLE[1]!.answers.find((answer) => answer.group === "general word")!.estimate).toBeCloseTo(0.15);
    expect([of("February").gem, of("September").ai, of("July").ai]).toEqual([true, true, false]);
  });

  test("every sample question can be played: a gem that no AI offers, and each spelling finds its own entry", () => {
    expect(SAMPLE.map((question) => question.type).sort()).toEqual(Object.keys(TYPES).sort());
    for (const question of SAMPLE) {
      expect(question.text.split(" ").length).toBeLessThanOrEqual(12);
      expect(question.answers.filter((answer) => answer.gem).length).toBeGreaterThan(0);
      expect(question.answers.filter((answer) => answer.gem && answer.ai)).toEqual([]);
      const mark = marker(question);
      for (const { names } of question.answers) for (const name of names) expect([name, mark(name)]).toEqual([name, { state: "right", entry: names[0], note: "", guess: false, inside: null }]);
    }
  });

  test("a damaged file says in words what to mend", () => {
    const head = "question: Name a thing\ntype: Words\n";
    expect(() => readList("x", "type: Words\n[common]\na")).toThrow("x: it needs a line with question:");
    expect(() => readList("x", "question: Name a thing\nbuilding: AB\n[common]\na")).toThrow("one with type:");
    for (const type of ["words", "constructor"]) expect(() => readList("x", `question: Name a thing\ntype: ${type}\n[common]\na`)).toThrow(`x: the type "${type}" does not exist`);
    expect(() => readList("x", head)).toThrow("no answers");
    expect(() => readList("x", `${head}gems: b\n[common]\na`)).toThrow('the gem "b" is not the first name of a line');
    expect(() => readList("x", `${head}[comon]\na`)).toThrow("[comon] does not exist");
    expect(() => readList("x", "question Name a thing")).toThrow("no colon");
  });

  test("a person can add an answer, or a spelling of one, and the list keeps what it learned", () => {
    const month = SAMPLE[0]!;
    const more = added(added(month, "Smarch", null), "Jänner", "January");
    expect(marker(more)("smarch")).toMatchObject({ state: "right", entry: "Smarch" });
    expect(marker(more)("jänner")).toMatchObject({ state: "right", entry: "January" });
    expect(more.answers[0]!.estimate).toBeCloseTo(0.225);
    expect(pointsFor(more.answers.at(-1)!, 0, 0)).toBe(90);
    expect(marker(month)("smarch")).toMatchObject({ entry: "March", guess: true }); // the list it came from is untouched
    expect(taught(month, [{ answer: "January", estimate: 0.4, names: [] }]).answers[0]!.estimate).toBe(0.4);
  });
});

describe("built names", () => {
  test("thousands of pairs, all plain letters and short enough for the board", () => {
    expect(new Set(PAIRS).size).toBe(PAIRS.length);
    expect(PAIRS.length).toBeGreaterThan(3000);
    for (const pair of PAIRS) expect(pair).toMatch(/^[A-Z][a-z]+ [A-Z][a-z]+$/);
    expect(Math.max(...PAIRS.map((pair) => pair.length))).toBeLessThanOrEqual(18);
  });

  test("a drawn name is a pair and a number from 2 to 99", () => {
    const random = seeded(1);
    for (let i = 0; i < 500; i++) {
      const [, pair, number] = /^(.+) (\d+)$/.exec(drawName(random))!;
      expect(PAIRS).toContain(pair);
      expect([Number(number) >= 2 && Number(number) <= 99, [13, 14, 18, 67, 69, 88].includes(Number(number))]).toEqual([true, false]);
    }
    expect(drawName(() => 0)).not.toBe(drawName(() => 0.9999999));
  });
});
