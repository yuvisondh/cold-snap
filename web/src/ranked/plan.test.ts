/** The days ahead: put together by the program, shown to the owner in the evening, changed there, and told in time when lists run out. */
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { addPlan, later, others, planAhead, runsDry, swap } from "../../../api/ranked/days";
import { readApart, readLists } from "../../../api/ranked/local";
import { memoryStore } from "../../../api/ranked/memory";
import { night } from "../../../api/ranked/night";
import { sqliteStore } from "../../../api/ranked/sqlite";
import type { Store } from "../../../api/ranked/store";
import { addDays, practice, readList, SAMPLE, TYPES, weekday, type PastRound, type Question, type Type } from "./index";
import { at, newGame, SECRET } from "./server.testkit";

const NAMES = Object.keys(TYPES) as Type[];
const MONDAY = "2027-01-18";
const STORES = [["memory", memoryStore], ["one file", () => sqliteStore(":memory:")]] as [string, () => Store][];

/** Lists without a day, numbered through: so many of each type, in the order of TYPES. */
function some(...many: number[]): Question[] {
  let n = 0;
  return NAMES.flatMap((type, t) => Array.from({ length: many[t] ?? many[0]! }, (_, i): Question => {
    const list = `${String(++n).padStart(3, "0")}-zq`;
    return { ...SECRET.find((question) => question.type === type)!, list, day: "", text: `Name ${type} thing ${i + 1}` };
  }));
}
const numbers = (questions: Question[]): number[] => questions.map(({ list }) => Number.parseInt(list, 10));
const planned = async (store: Store, lists: Question[], from: string, many: number, apart?: number[][]) => {
  const made = await planAhead(store, lists, from, many, apart);
  for (const plan of made.plans) await addPlan(store, plan);
  return made;
};
const weekdays = (from: string, many: number): string[] => { const days: string[] = []; for (let day = from; days.length < many; day = addDays(day, 1)) if (weekday(day) <= 5) days.push(day); return days; };

describe("putting days together", () => {
  test("20 lists of each type fill a year of weekdays: one of each type, 27 days of rest, new ones first", async () => {
    const { plans, missing } = await planAhead(memoryStore(), some(20), MONDAY, 260);
    expect([plans.length, missing.length]).toEqual([260, 0]);
    const last = new Map<string, string>();
    for (const [n, { day, questions, again }] of plans.entries()) {
      expect(questions.map(({ type }) => type).sort()).toEqual(NAMES.toSorted());
      expect(again.length).toBe(n < 20 ? 0 : 6);
      for (const { list } of questions) {
        if (last.has(list)) expect(addDays(last.get(list)!, 27) < day).toBe(true);
        last.set(list, day);
      }
    }
  });

  test("the same lists give the same days, in whatever order they come, at once or evening by evening", async () => {
    const lists = [...some(9, 14, 9, 11, 10, 12), ...some(1).map((question) => ({ ...question, day: "2", list: `9${question.list}` })), ...some(1).map((question) => ({ ...question, day: "zq", list: `8${question.list}` }))];
    const apart = [[1, 10, 24], [2, 33], [34, 45, 55, 3]];
    const short = async (order: Question[]) => (await planAhead(memoryStore(), order, MONDAY, 40, apart)).plans.map(({ day, questions }) => [day, ...numbers(questions)]);
    const once = await short(lists);
    expect(once.length).toBeGreaterThan(10);
    expect(await short(lists.toReversed())).toEqual(once);
    expect(await short(lists.toSorted((a, b) => (a.list.at(2)! < b.list.at(2)! ? -1 : 1)))).toEqual(once);
    const store = memoryStore();
    for (const day of weekdays(MONDAY, 40)) await planned(store, lists, day, 1, apart);
    const slowly = await Promise.all((await store.pending()).map(async (day) => [day, ...numbers((await store.day(day))!.questions)]));
    expect(slowly).toEqual(once);
  });

  test("lists come in the order of their numbers, also above 99", async () => {
    // The first list of each type is 97 to 102, the second 103 to 108, the third 109 to 114.
    const lists = some(3).map((question, n) => ({ ...question, list: `${97 + (n % 3) * 6 + Math.floor(n / 3)}-zq` }));
    const { plans } = await planAhead(memoryStore(), lists, MONDAY, 3);
    expect(plans.map(({ questions }) => numbers(questions))).toEqual([97, 103, 109].map((first) => [0, 1, 2, 3, 4, 5].map((n) => first + n)));
  });

  test("lists that must not meet never do, and that costs no day while there is another way", async () => {
    // Every Nature list may only meet one Making list.
    const lists = some(4), apart = [1, 2, 3, 4].flatMap((nature) => [5, 6, 7, 8].filter((making) => making + nature !== 9).map((making) => [nature, making]));
    const { plans } = await planAhead(memoryStore(), lists, MONDAY, 4, apart);
    expect(plans.map(({ questions }) => numbers(questions).slice(0, 2))).toEqual([[1, 8], [2, 7], [3, 6], [4, 5]]);
    // No way at all: no day, however many lists there are.
    expect(await planAhead(memoryStore(), some(12), MONDAY, 1, [Array.from({ length: 72 }, (_, i) => i + 1)])).toMatchObject({ plans: [], missing: [MONDAY] });
  });

  test("two questions with a common answer in common share a day only if there is no other way", async () => {
    // Nature 1 and Making 3 have the same common answer, only written differently; so have Nature 2 and Making 4.
    const answer = (question: Question, name: string, group: "common" | "rare" = "common"): Question => ({ ...question, answers: [{ names: [name], group, estimate: 9, ai: false, gem: false }] });
    const lists = some(2, 2).map((question, i) => answer(question, ["Zq word", "Zqother", "zq WORD", "zqother"][i] ?? `zq${i}`));
    const { plans } = await planAhead(memoryStore(), lists, MONDAY, 2);
    expect(plans.map(({ questions }) => numbers(questions).slice(0, 2))).toEqual([[1, 4], [2, 3]]);
    // A rare answer may be shared. And where every pair shares one, there is still a day.
    const rare = await planAhead(memoryStore(), lists.with(2, answer(lists[2]!, "Zq word", "rare")).with(3, answer(lists[3]!, "zqother", "rare")), MONDAY, 1);
    expect(numbers(rare.plans[0]!.questions).slice(0, 2)).toEqual([1, 3]);
    expect((await planAhead(memoryStore(), some(3), MONDAY, 3)).missing).toEqual([]);
  });

  test("the lists that are hardest to place go first, so that no day is lost at the end", async () => {
    // Nature 3 goes with Making 4 only. In the order of the numbers 4 is gone when its turn comes.
    const lists = some(3), hard = [[3, 5], [3, 6]], days = [[3, 4], [1, 5], [2, 6]];
    const firstTwo = ({ plans }: { plans: { questions: Question[] }[] }) => plans.map(({ questions }) => numbers(questions).slice(0, 2));
    const once = await planAhead(memoryStore(), lists, MONDAY, 3, hard);
    expect([firstTwo(once), once.missing]).toEqual([days, []]);
    // The same with common answers in common: 3 has one with 5 and one with 6.
    const often: Record<number, string[]> = { 2: ["zqone", "zqtwo"], 4: ["Zqone"], 5: ["zq two", "zqtwo"] };
    const sharing = lists.map((question, i) => ({ ...question, answers: (often[i] ?? [`zq${i}`]).map((name) => ({ names: [name], group: "common" as const, estimate: 9, ai: false, gem: false })) }));
    expect(firstTwo(await planAhead(memoryStore(), sharing, MONDAY, 3))).toEqual(days);
    // The same lists in any order, and planned in one go or evening by evening: the same days.
    expect(await planAhead(memoryStore(), lists.toReversed(), MONDAY, 3, hard)).toEqual(once);
    const store = memoryStore();
    for (const { day } of once.plans) await planned(store, lists, day, 1, hard);
    expect((await store.used()).map(({ day, list }) => `${day} ${list}`).sort()).toEqual(once.plans.flatMap(({ day, questions }) => questions.map(({ list }) => `${day} ${list}`)).sort());
  });

  test("the type with the hardest list chooses first", async () => {
    // Nature 1, 2, Making 3, 4, Body 5, 6 and Home 11, 12. If Nature chose first, 1 would take 4, and 3 could go neither with 1 nor with 12.
    const { plans, missing } = await planAhead(memoryStore(), some(2), MONDAY, 2, [[1, 3], [3, 12], [5, 12]]);
    expect([plans.map(({ questions }) => numbers(questions).filter((list) => list < 7 || list > 10)), missing]).toEqual([[[2, 3, 5, 11], [1, 4, 6, 12]], []]);
  });

  test("a new list goes before one that was played, even if another one has to step aside for it", async () => {
    const store = memoryStore(), lists = some(2);
    // 1 and 2 are Nature, 11 and 12 are Home. 12 has been played, and 11 must not meet 1.
    await store.addDay({ day: "2026-11-02", final: true, questions: [lists[11]!] });
    const { plans } = await planAhead(store, lists, MONDAY, 2, [[1, 11]]);
    expect(plans.map(({ questions, again }) => [numbers(questions)[0], numbers(questions)[5], again.length])).toEqual([[2, 11, 0], [1, 12, 1]]);
    expect(plans[1]!.again).toEqual([{ list: lists[11]!.list, day: "2026-11-02" }]);
  });

  test("a whole day: set stays together and goes first; the lists of a broken one are mixed with the others", async () => {
    const whole = some(1).map((question) => ({ ...question, day: "zq", list: `5${question.list}` }));
    const broken = some(1).slice(1).map((question) => ({ ...question, day: "3", list: `7${question.list}` }));
    const lists = [...some(2), ...broken, ...whole];
    const { plans, missing, broken: told } = await planAhead(memoryStore(), lists, MONDAY, 4);
    expect(plans.map(({ questions }) => numbers(questions))).toEqual([[5001, 5002, 5003, 5004, 5005, 5006], [1, 3, 5, 7, 9, 11], [2, 4, 6, 8, 10, 12]]);
    expect(missing).toHaveLength(1); // Nature has run out, and nobody plays with five
    expect(told).toEqual(["3: none for Nature"]);
  });

  test("a set for a date is played on that date and lends its lists to no other day", async () => {
    const dated = some(1).map((question) => ({ ...question, day: "2027-01-20", list: `5${question.list}` }));
    const { plans, missing } = await planAhead(memoryStore(), [...some(3), ...dated], MONDAY, 5);
    expect(plans.map(({ day, questions }) => [day, numbers(questions)[0]])).toEqual([[MONDAY, 1], ["2027-01-19", 2], ["2027-01-20", 5001], ["2027-01-21", 3]]);
    expect(missing).toEqual(["2027-01-22"]);
  });

  test("fifty lists that stand in sets of five by hand still make days of six", async () => {
    const lists = some(5, 8, 5, 10, 10, 12).map((question, i) => ({ ...question, day: String(1 + (i % 10)) }));
    const store = memoryStore();
    const { plans, missing, broken } = await planned(store, lists, MONDAY, 10);
    expect([plans.length, missing[0], broken.length]).toEqual([5, "2027-01-25", 10]);
    // Four weeks later the short types come back, the others still have new ones.
    const next = await planAhead(store, lists, addDays(MONDAY, 27), 2);
    expect([next.plans.length, next.plans[0]!.day, next.plans[0]!.again.length]).toEqual([2, addDays(MONDAY, 28), 2]);
  });

  test("a list without every type is no day, whoever asks", async () => {
    const store = memoryStore();
    await expect(addPlan(store, { day: MONDAY, questions: some(1).slice(1), again: [] })).rejects.toThrow(`${MONDAY} is no day: none for Nature`);
    expect(await store.pending()).toEqual([]);
  });

  test("only the folder with the lists is read, not the drafts beside it", () => {
    const folder = mkdtempSync(join(tmpdir(), "five-doors-"));
    try {
      mkdirSync(join(folder, "lists")); mkdirSync(join(folder, "scene/lists"), { recursive: true });
      const text = "question: Name a zq thing\ntype: Body\n[common]\nzqusual\n";
      writeFileSync(join(folder, "lists/07-zq.txt"), text); writeFileSync(join(folder, "scene/lists/51-zq.txt"), text);
      expect(readLists(join(folder, "lists")).map(({ list }) => list)).toEqual(["07-zq"]);
      expect(readApart(folder)).toEqual([]);
    } finally {
      rmSync(folder, { recursive: true });
    }
  });
});

describe("when a type runs dry", () => {
  test("it says how long each type lasts and how many are missing for four weeks", async () => {
    expect(await runsDry(memoryStore(), some(20), MONDAY)).toEqual([]);
    // From Thursday, January 21, seventeen weekdays end on Friday, February 12.
    expect(await runsDry(memoryStore(), some(20, 20, 17, 20, 20, 0), "2027-01-21")).toEqual([{ type: "Home", until: null, more: 20 }, { type: "Body", until: "2027-02-12", more: 3 }]);
  });

  test("days that are planned count, and so do lists that have rested by then", async () => {
    const store = memoryStore(), lists = some(20, 20, 18, 20, 20, 20);
    await planned(store, lists, MONDAY, 10);
    expect(await runsDry(store, lists, MONDAY)).toEqual([{ type: "Body", until: "2027-02-10", more: 2 }]);
    // Two weeks later the first ten come back one after the other, just in time.
    expect(await runsDry(store, lists, "2027-02-01")).toEqual([{ type: "Body", until: "2027-02-10", more: 2 }]);
    // A set for a date fills that date and no other.
    const dated = some(1).map((question) => ({ ...question, day: "2027-02-12", list: `5${question.list}` }));
    expect(await runsDry(store, [...lists, ...dated], MONDAY)).toEqual([{ type: "Body", until: "2027-02-10", more: 1 }]);
  });
});

describe.each(STORES)("changing a day ahead, kept in %s", (_, make) => {
  const dayOf = async (store: Store, day: string) => numbers((await store.day(day))!.questions);

  test("a question gives way to another of its type that has rested and may meet the other five", async () => {
    const store = make(), lists = some(5), apart = [[4, 6]];
    await planned(store, lists, MONDAY, 2); // 1 6 11 16 21 26 and 2 7 12 17 22 27
    await store.addDay({ day: "2026-12-28", final: true, questions: [lists[2]!] }); // 3 was played three weeks ago
    expect((await others(store, lists, MONDAY, 0, apart)).map(({ question, last }) => [question.list, last])).toEqual([["005-zq", null]]);
    expect((await others(store, lists, "2027-01-19", 0, apart)).map(({ question }) => question.list)).toEqual(["004-zq", "005-zq"]);
    expect((await others(store, lists, "2027-01-19", 5, apart)).map(({ question }) => question.type)).toEqual(["Home", "Home", "Home"]);

    await store.teach("005-zq", [{ answer: "Periscope", estimate: 5, names: [] }]);
    expect(await swap(store, MONDAY, 0, lists[4]!)).toBe(true);
    expect(await dayOf(store, MONDAY)).toEqual([5, 6, 11, 16, 21, 26]);
    expect((await store.day(MONDAY))!.questions[0]!.answers.some(({ names }) => names[0] === "Periscope")).toBe(true);
    // The old one is free again and comes on the next day that is planned.
    expect((await planned(store, lists, "2027-01-20", 1, apart)).plans[0]!.questions[0]!.list).toBe("001-zq");
  });

  test("a day moves back by one, again and again, and no weekday stays empty", async () => {
    const store = make(), lists = some(4);
    await planned(store, lists, MONDAY, 3);
    expect(await later(store, MONDAY)).toEqual({ other: "2027-01-19" });
    expect(await later(store, "2027-01-19")).toEqual({ other: "2027-01-20" });
    expect(await Promise.all(["18", "19", "20"].map(async (day) => (await dayOf(store, `2027-01-${day}`))[0]))).toEqual([2, 3, 1]);
    expect((await store.used()).filter(({ list }) => list === "001-zq")).toEqual([{ list: "001-zq", day: "2027-01-20" }]);
    expect(await later(store, "2027-01-20")).toEqual({ stuck: "last" });
  });

  test("a day stays where it is when it is meant for its date, would come back too early, or is played", async () => {
    const store = make(), lists = some(2), dated = some(1).map((question) => ({ ...question, day: "2027-01-20", list: `5${question.list}` }));
    await planned(store, [...lists, ...dated], MONDAY, 3);
    expect(await later(store, "2027-01-19")).toEqual({ stuck: "date" });
    expect(await later(store, "2027-01-20")).toEqual({ stuck: "last" });
    await store.addDay({ day: "2026-12-22", final: true, questions: [lists[1]!] }); // 28 days before Tuesday, 27 before Monday
    expect(await later(store, MONDAY)).toEqual({ stuck: "rest" });

    const game = await newGame(make(), `${MONDAY}T12:00:00`, []);
    await planned(game.store, some(3), MONDAY, 2);
    await game.player().join();
    expect(await later(game.store, MONDAY)).toEqual({ stuck: "played" });
    expect(await swap(game.store, MONDAY, 0, some(3)[2]!)).toBe(false);
    expect(await dayOf(game.store, MONDAY)).toEqual([1, 4, 7, 10, 13, 16]);
  });
});

describe("the evening", () => {
  const talk = async (store: Store, lists: Question[], day: string, replies: string[], apart?: number[][]) => {
    const said: string[] = [];
    await night({ store, lists, apart, now: at(`${day}T18:00:00`), say: (line) => said.push(line), ask: async (line) => { said.push(line); return replies.shift() ?? ""; } });
    expect(replies).toEqual([]);
    return said.join("\n");
  };

  test("shows every day ahead with its six questions, and takes a number or a letter", async () => {
    const store = memoryStore(), lists = some(12);
    const said = await talk(store, lists, "2027-01-17", ["99", "zq", "8", "", "8", "no", "yes", "a", "J", ""]);
    expect(said).toContain("  A  Monday, January 18\n      1  Nature  Name Nature thing 1\n      2  Making  Name Making thing 1\n");
    expect(said).toContain("  J  Friday, January 29\n     55  Nature  Name Nature thing 10");
    expect(said.match(/Please type a number or a letter from the list/g)).toHaveLength(2);
    expect(said).toMatch(/Instead: Name Making thing 11\n[^\n]*Take it\?[^\n]*\n {2}Nothing was changed\.\n/);
    expect(said).toMatch(/Instead: Name Making thing 11\n[^\n]*\n {2}Instead: Name Making thing 12\n[^\n]*\n {2}Changed\./);
    expect(said).toContain("Monday, January 18 and Tuesday, January 19 have changed places.\n  A  Monday, January 18\n      1  Nature  Name Nature thing 2\n      2  Making  Name Making thing 12\n");
    expect(said).toContain("It is the last planned day");
    expect(said).toContain("until Friday, January 29. You can be away until then.");
    const texts = async (day: string) => (await store.day(day))!.questions.map(({ text }) => text).slice(0, 2);
    expect([await texts(MONDAY), await texts("2027-01-19")]).toEqual([["Name Nature thing 2", "Name Making thing 12"], ["Name Nature thing 1", "Name Making thing 1"]]);
  });

  test("today is shown and can be changed until somebody plays it, and without another list it says so", async () => {
    const lists = some(2), store = memoryStore(), game = await newGame(store, `${MONDAY}T17:00:00`, []);
    const said = await talk(store, lists, MONDAY, ["a", "1", ""]);
    expect(said).toContain("The next days:\n  A  Monday, January 18\n      1  Nature  Name Nature thing 1");
    expect(said).toContain("  A  Monday, January 18\n      1  Nature  Name Nature thing 2");
    expect(said).toContain("No other Nature list is free on that day.");
    await game.player().join();
    const later = await talk(store, lists, MONDAY, ["", ""]);
    expect(later).toContain("The next days:\n  A  Tuesday, January 19\n      1  Nature  Name Nature thing 1");
  });

  test("says early which type runs out, in one line each, the first to go first", async () => {
    const said = await talk(memoryStore(), some(20, 20, 17, 20, 19, 20), "2027-01-21", [""]);
    expect(said).toContain("Body lasts until Friday, February 12, 3 more lists needed for four weeks.\nPeople lasts until Tuesday, February 16, 1 more list needed for four weeks.");
    expect(said).not.toContain("no round yet");
    const none = await talk(memoryStore(), some(2, 2, 0, 2, 2, 2), MONDAY, []);
    expect(none).toContain("10 of the next 10 weekdays have no round yet, the first is Monday, January 18.\nBody has no list left, 20 more lists needed for four weeks.");
    const apart = await talk(memoryStore(), some(20), MONDAY, [], [Array.from({ length: 120 }, (_, i) => i + 1)]);
    expect(apart).toContain("The lists that are left for Monday, January 18 must not meet on one day. See not-together.txt.");
  });

  test("tells about a broken day: set once, and again only when something about it changes", async () => {
    const store = memoryStore(), lists = some(12).map((question, i) => (i < 5 ? { ...question, day: "3" } : question));
    const line = 'These words behind "day:" make no whole day, so their lists are mixed with all others:\n  3: 5 for Nature, none for Making, none for Body, none for Words, none for People, none for Home';
    expect(await talk(store, lists, "2027-01-17", [""])).toContain(line);
    expect(await talk(store, lists, "2027-01-17", [""])).not.toContain("make no whole day");
    expect(await talk(store, lists.with(5, { ...lists[5]!, day: "4" }), "2027-01-17", [""])).toContain("\n  4: none for Making");
  });

  test("asks before a list comes back, and names the ones that need a new gem", async () => {
    const store = memoryStore(), lists = some(1, 2);
    await planned(store, lists, "2026-12-14", 1);
    const said = await talk(store, lists, "2027-01-17", ["", "no"]);
    expect(said).toContain("Monday, January 18 would bring back 5 questions that everybody could read after their day:\n  Name Nature thing 1 (Monday, December 14)\n  Name Body thing 1");
    expect(await store.day(MONDAY)).toBeNull();
    expect(await talk(store, lists, "2027-01-17", ["", "yes", ""])).toContain("  A  Monday, January 18");
    expect((await store.day(MONDAY))!.questions).toHaveLength(6);
  });
});

describe("the remark under a question", () => {
  const file = (hint: string) => `question: Name a zq thing\ntype: Body\n${hint}\n[common]\nzqusual\n`;

  test("some of the made-up questions have one, so a page can show both cases", () => {
    expect(SAMPLE.map(({ remark }) => remark ?? null)).toEqual(["In any language.", null, null, null, null, "Inside counts too."]);
  });

  test("comes from the line hint:, has 45 characters at most, and may be missing", () => {
    expect(readList("x", file("hint: Small things count too.")).remark).toBe("Small things count too.");
    expect(readList("x", file(`hint: ${"é".repeat(45)}`)).remark).toHaveLength(45);
    expect(() => readList("x", file(`hint: ${"é".repeat(46)}`))).toThrow("x: the hint has 46 characters, 45 are the most");
    expect([readList("x", file("")).remark, readList("x", file("hint:")).remark]).toEqual([undefined, undefined]);
  });

  test.each(STORES)("is sent with the question once its door is open, never before, kept in %s", async (_, make) => {
    const store = make(), questions = SECRET.map((question, q) => (q % 2 ? question : { ...question, remark: `Quiet word ${q + 1}` }));
    const game = await newGame(store, "2027-01-15T12:00:00", []);
    await store.addDay({ day: "2027-01-15", questions, final: false });
    const one = game.player();
    const closed = await one.join();
    await one.today(); await one.board();
    expect(one.seen.join()).not.toMatch(/Quiet word|secret/);
    expect(closed.doors.every((door) => door.remark === null)).toBe(true);
    const opened = await one.open(1);
    expect(opened.doors.map((door) => door.remark)).toEqual(["Quiet word 1", null, null, null, null, null]);
    expect(JSON.stringify(opened).match(/Quiet word \d/g)).toEqual(["Quiet word 1"]);
    await one.say(1, "zqusual");
    for (let door = 2; door <= 6; door++) { await one.open(door); await one.post("pass", { door }); }
    const end = (await one.today()).round!;
    expect(end.doors.map(({ question, remark }) => [Number(question!.match(/\d/)![0]), remark]).sort()).toEqual([[1, "Quiet word 1"], [2, null], [3, "Quiet word 3"], [4, null], [5, "Quiet word 5"], [6, null]]);

    // The same when the round is played again on the page.
    game.time.now = at("2027-01-16T10:00:00");
    const past = await one.get<PastRound>("rounds/2027-01-15");
    const play = practice(past, true, () => 0);
    expect((await play.round()).doors.every((door) => door.remark === null)).toBe(true);
    expect((await play.open(3)).doors.map((door) => door.remark)).toEqual([null, null, "Quiet word 3", null, null, null]);
    // Rounds that were kept before there was a remark.
    const old = practice({ ...past, doors: past.doors.map(({ remark: _, ...door }) => door as (typeof past.doors)[number]) }, true, () => 0);
    expect((await old.open(1)).doors[0]).toMatchObject({ question: past.doors[0]!.question, remark: null });
  });
});
