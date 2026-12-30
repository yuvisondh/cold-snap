/** Six questions a day, one of each type of building: which buildings, in which order, what counts, and how days are planned. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";
import places from "../../../data/campus/places.json";
import { addPlan, planAhead, refresh, takeOut } from "../../../api/ranked/days";
import { readApart } from "../../../api/ranked/local";
import { memoryStore } from "../../../api/ranked/memory";
import { night } from "../../../api/ranked/night";
import { sqliteStore } from "../../../api/ranked/sqlite";
import type { Store } from "../../../api/ranked/store";
import { seeded } from "../world/random";
import { addDays, better, live, practice, server, summed, typeOf, TYPES, weekday, type PastRound, type Question, type Trouble, type Type } from "./index";
import { at, newGame, SECRET } from "./server.testkit";

const MINUTE = 60_000;
const DAY = "2027-01-15"; // a Friday
const NAMES = Object.keys(TYPES) as Type[];
const STORES = [["memory", memoryStore], ["one file", () => sqliteStore(":memory:")]] as [string, () => Store][];

afterEach(() => void vi.restoreAllMocks());

describe("the types", () => {
  test("hold each building that asks exactly once, and leave out the childcare and the places without a hall", () => {
    const asking = Object.values(TYPES).flat() as string[];
    expect([NAMES.length, asking.length, new Set(asking).size]).toEqual([6, 56, 56]);
    const silent = places.map(({ id }) => id).filter((id) => !asking.includes(id));
    expect(silent.sort()).toEqual(["CC", "CDC", "MF", "SW20", "SW68", "TRB", "VCA", "VCB", "VCC", "VCD", "VCE", "VCF", "VCG"]);
    expect(asking.filter((id) => !places.some((place) => place.id === id))).toEqual([]);
    expect(["BI", "MSC", "CC", "nowhere", "constructor"].map(typeOf)).toEqual(["Nature", "Home", null, null, null]);
  });

  test("two buildings of one type share one question and one answer, and the server only hears the number of the question", async () => {
    const game = await newGame(memoryStore());
    const one = game.player(), sent: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation((path, init) => {
      sent.push(`${init!.method} ${String(path)} ${String(init!.body ?? "")}`);
      return one.raw(init!.method!, String(path).replace("/api/ranked/", ""), init!.body as string | undefined);
    });
    /** Somebody walks into a building and says yes. */
    const enter = async (building: string) => {
      const { door } = (await live.round()).doors.find(({ type }) => type === typeOf(building))!;
      return { door, round: await live.open(door) };
    };
    await server.join();
    await server.start(true);
    const first = await enter("KNA");
    game.time.now += 5000;
    const second = await enter("OO");
    expect(second.door).toBe(first.door);
    expect(second.round.open).toMatchObject({ door: first.door, ends: 38_000 });
    expect((await live.answer(first.door, "zqusual")).kind).toBe("fits");
    const third = await enter("PF");
    expect(third.round).toMatchObject({ open: null });
    expect(third.round.doors[first.door - 1]).toMatchObject({ state: "fits", answer: "zqusual" });
    expect((await live.answer(third.door, "zqunheard")).kind).toBe("already");
    expect((await game.store.tally(DAY)).reduce((sum, { players }) => sum + players, 0)).toBe(1);
    expect(sent.filter((line) => line.startsWith("POST")).map((line) => line.replace(/\d/, "N"))).toEqual([
      "POST /api/ranked/player {}", 'POST /api/ranked/round {"clock":true}', 'POST /api/ranked/open {"door":N}', 'POST /api/ranked/open {"door":N}',
      'POST /api/ranked/answer {"door":N,"text":"zqusual"}', 'POST /api/ranked/open {"door":N}', 'POST /api/ranked/answer {"door":N,"text":"zqunheard"}',
    ]);
  });
});

describe("the best five", () => {
  const door = (points: number, seconds: number) => ({ points, seconds });

  test("more points first, then fewer seconds; what was taken out leaves the others", () => {
    const six = [door(60, 9), door(20, 5), door(90, 30), door(20, 4), door(0, 40), door(50, 1)];
    expect(summed(six)).toEqual({ points: 240, seconds: 49, counts: [true, true, true, true, false, true] });
    expect(summed([door(20, 9), ...Array.from({ length: 5 }, () => door(20, 3))])).toEqual({ points: 100, seconds: 15, counts: [false, true, true, true, true, true] });
    expect(summed(six.with(2, null!))).toMatchObject({ points: 150, seconds: 59, counts: [true, true, false, true, true, true] });
    expect(summed([null, null, ...six.slice(2)])).toMatchObject({ points: 160, seconds: 75 });
    expect(summed([null, null, null, null, null, null])).toMatchObject({ points: 0, seconds: 0 });
    // Everything equal: the earlier ones, so that page and server name the same.
    expect(summed(Array.from({ length: 6 }, () => door(30, 7))).counts).toEqual([true, true, true, true, true, false]);
  });

  test("the sixth answer never makes a round worse", () => {
    const random = seeded(6), some = () => (random() < 0.2 ? door(0, 40) : door(10 + Math.floor(random() * 9) * 10, Math.floor(random() * 41)));
    for (let i = 0; i < 2000; i++) {
      const five = Array.from({ length: 5 }, some), place = Math.floor(random() * 6);
      expect(better(summed(five.toSpliced(place, 0, some())), summed(five.toSpliced(place, 0, door(0, 40))), true)).toBeLessThanOrEqual(0);
    }
  });
});

describe.each(STORES)("a round of six, kept in %s", (_, make) => {
  test("comes onto the board after five, and the sixth can only better it", async () => {
    const game = await newGame(make());
    const [one, idle, three] = [game.player(), game.player(), game.player()];
    for (const player of [one, idle, three]) await player.join();
    for (const door of [4, 2, 6]) await game.play(three, door, "zqcommon");
    for (const [i, door] of [6, 1, 3, 5].entries()) {
      await game.play(one, door, i ? "zqusual" : "zqseldom");
      expect((await one.today()).round).toMatchObject({ finished: false, place: null, together: null });
    }
    game.time.now += 15 * MINUTE;
    expect((await one.board()).today).toMatchObject({ players: 0, lines: [] });
    game.time.now += 5000;
    await one.open(2);
    await one.post("pass", { door: 2 }); // done without an answer is done
    const five = (await one.today()).round!;
    expect(five).toMatchObject({ finished: false, place: { place: 1, players: 1 }, together: null });
    expect(five.doors.map((door) => door.counts)).toEqual([true, false, true, false, true, true]); // only answers count
    game.time.now += 15 * MINUTE;
    const board = (await one.board()).today!;
    expect(board.lines.map((line) => line.points)).toEqual([five.points]);
    expect((await one.today()).round).toMatchObject({ place: { place: 1, players: 1 }, together: board.together });

    // While the sixth is open, and after it, the round stays where it is or climbs.
    expect(await one.open(4)).toMatchObject({ points: five.points, place: { place: 1, players: 1 } });
    game.time.now += 9000;
    await one.say(4, "zqunheard");
    const six = (await one.today()).round!;
    expect(six).toMatchObject({ finished: true, place: { place: 1, players: 1 } });
    expect(six.points).toBe(five.points + six.doors[3]!.points);
    game.time.now += 15 * MINUTE;
    expect((await one.board()).today!.lines.map((line) => line.points)).toEqual([six.points]);

    // Whoever stopped at three stands there once the day is over. Whoever opened nothing never does.
    game.time.now = at("2027-01-16T01:15:00");
    expect((await one.board()).before).toMatchObject({ players: 2, lines: [{ points: six.points }, { points: (await three.today()).before!.points }] });
    game.time.now = at("2027-01-16T09:15:00");
    expect((await three.get<PastRound>(`rounds/${DAY}`)).results.map(([points]) => points)).toEqual([six.points, (await three.today()).before!.points]);
    expect((await idle.today()).before!.place).toBeNull();
  });

  test("a weak sixth answer changes nothing", async () => {
    const game = await newGame(make());
    const one = game.player();
    await one.join();
    for (const door of [1, 2, 3, 4, 5]) await game.play(one, door, "zqunheard", 6);
    const five = (await one.today()).round!;
    await game.play(one, 6, "zqcommon", 30);
    const six = (await one.today()).round!;
    expect([six.points, six.finished, six.doors[5]!.counts, six.doors[5]!.points > 0]).toEqual([five.points, true, false, true]);
    game.time.now = at("2027-01-16T09:15:00");
    expect((await one.get<PastRound>(`rounds/${DAY}`)).results).toEqual([[five.points, 30]]);
  });

  test("with one and with two questions taken out, those that are left make the round", async () => {
    const game = await newGame(make());
    const [one, other] = [game.player(), game.player()];
    for (const player of [one, other]) await player.join();
    const full = await game.playAll(one, ["zqunheard", "zqseldom", "zqseldom", "zqseldom", "zqseldom", "zqcommon"], 6);
    const question = (await game.store.rounds(DAY)).find((round) => round.doors.some(Boolean))!.order;
    await takeOut(game.store, DAY, question[1]!, true, game.time.now);
    const without1 = (await one.today()).round!;
    expect(without1.points).toBe(full.points - full.doors[1]!.points + full.doors[5]!.points);
    await takeOut(game.store, DAY, question[2]!, true, game.time.now);
    const without2 = (await one.today()).round!;
    expect(without2.points).toBe(without1.points - full.doors[2]!.points);
    expect(without2.doors.filter((door) => door.counts)).toHaveLength(4);
    expect(without2).toMatchObject({ finished: true, place: { place: 1, players: 1 } });
    // Four are left, so four are enough for the others too.
    let played = 0;
    for (const { door, state } of (await other.today()).round!.doors) if (state !== "out") {
      expect((await other.today()).round!.place).toBeNull();
      await game.play(other, door, "zqcommon");
      played++;
    }
    expect([played, (await other.today()).round]).toEqual([4, expect.objectContaining({ finished: true, place: { place: 2, players: 2 } })]);
    game.time.now = at("2027-01-16T09:15:00");
    expect((await one.get<PastRound>(`rounds/${DAY}`)).results[0]).toEqual([(await one.today()).before!.points, 24]);
  });

  test.each([[3, 5, 1], [3, 3, 0]])("two pages that open the doors %i and %i at the same moment get one question", async (door, other, refused) => {
    const game = await newGame(make());
    const one = game.player();
    await one.join();
    await game.play(one, 2, "zqusual");
    // Both have read the round before the first of them writes.
    const { store } = game, read = store.round;
    let readers = 0, go = () => {};
    const both = new Promise<void>((resolve) => { go = resolve; });
    store.round = async (...which) => {
      const row = await read(...which);
      if (++readers === 2) go();
      await both;
      return row;
    };
    const replies = await Promise.all([one.post("open", { door }), one.post("open", { door: other })]);
    store.round = read;
    expect(replies.filter((reply) => (reply as unknown as Trouble).error === "unknown")).toHaveLength(refused);
    expect((await one.today()).round!.doors.filter((door) => door.state === "open")).toHaveLength(1);
    expect((await store.rounds(DAY))[0]!.doors.filter(Boolean)).toHaveLength(2);
  });
});

test("a past round on the page: five are enough for a place, and the same five count", async () => {
  const game = await newGame(memoryStore());
  for (const word of ["zqcommon", "zqunheard"]) { const other = game.player(); await other.join(); await game.playAll(other, word); }
  game.time.now = at("2027-01-16T10:00:00");
  const past = await game.player().get<PastRound>(`rounds/${DAY}`);
  expect(past.doors.map(({ type }) => type)).toEqual(SECRET.map(({ type }) => type));
  let now = 0;
  const play = practice(past, true, () => now);
  const say = async (door: number, text: string) => { await play.open(door); now += 9000; await play.answer(door, text); return play.round(); };
  for (const door of [6, 2, 4, 1]) expect((await say(door, "zqusual")).place).toBeNull();
  const five = await say(3, "zqcommon");
  expect(five).toMatchObject({ finished: false, place: { place: 2, players: 3 }, together: { of: 54 } });
  const six = await say(5, "zqusual");
  expect(six).toMatchObject({ finished: true, place: { place: 2 } });
  expect(six.doors.map((door) => door.counts)).toEqual([true, true, false, true, true, true]);
  expect(six.points).toBe(six.doors.reduce((sum, door) => sum + (door.counts ? door.points : 0), 0));
});

describe("planning days of six", () => {
  const set = (day: string): Question[] => SECRET.map((question) => ({ ...question, day, list: `${day}-${question.list}` }));
  const sets = (many: number) => Array.from({ length: many }, (_, i) => set(`set ${String(i).padStart(2, "0")}`)).flat();

  test.each([[20, 0], [19, 13]])("%i sets, a year of weekdays: %i stay empty, and no list comes back within four weeks", async (many, empty) => {
    const { plans, missing } = await planAhead(memoryStore(), sets(many), "2027-01-04", 260);
    expect([plans.length + missing.length, missing.length]).toEqual([260, empty]);
    const last = new Map<string, string>();
    for (const { day, questions } of plans) {
      expect(weekday(day)).toBeLessThan(6);
      expect(questions.map(({ type }) => type).sort()).toEqual(NAMES.toSorted());
      for (const { list } of questions) {
        const before = last.get(list);
        if (before) expect(addDays(before, 27) < day).toBe(true); // 27 whole days of rest
        last.set(list, day);
      }
    }
  });

  test("a set without one list of each type is refused in plain words, never played with five", async () => {
    const five = set("1").slice(0, 5), twice = set("2").with(5, { ...set("2")[0]!, list: "2-more" }), dated = set(DAY).slice(1), loose = { ...set("x")[0]!, day: "" };
    const { plans, missing, refused } = await planAhead(memoryStore(), [...five, ...twice, ...dated, loose, ...set("spare")], DAY, 2);
    expect(plans.map(({ day, questions }) => [day, questions[0]!.day])).toEqual([[DAY, "spare"]]);
    expect(missing).toEqual(["2027-01-18"]);
    expect(refused.sort()).toEqual([
      'The lists with "day: 1" make no day: none for Body.',
      'The lists with "day: 2" make no day: none for Body, 2 for Home.',
      `The lists with "day: ${DAY}" make no day: none for Home.`,
    ]);
    const store = memoryStore();
    await expect(addPlan(store, { day: DAY, questions: five, again: [] })).rejects.toThrow(`${DAY} is no day: none for Body`);
    expect(await store.pending()).toEqual([]);

    const said: string[] = [];
    await night({ store, lists: [...five, ...twice], now: at(`${DAY}T18:00:00`), say: (line) => said.push(line), ask: async () => "" });
    const talk = said.join("\n");
    expect(talk).toContain('The lists with "day: 1" make no day: none for Body.');
    expect(talk).toContain('Each needs 6 new lists, one of each type, that share one word behind "day:".');
    expect(await store.pending()).toEqual([]);
  });

  test("lists that must not meet never share a day", async () => {
    const lists = [...set("1"), ...set("2")].map((question, i) => ({ ...question, list: `${String(i + 1).padStart(2, "0")}-zq` }));
    const { plans, refused } = await planAhead(memoryStore(), lists, DAY, 1, [[1, 7], [9, 3, 11, 12]]);
    expect(plans[0]!.questions.map(({ list }) => list)).toEqual(["01-zq", "02-zq", "03-zq", "04-zq", "05-zq", "06-zq"]);
    expect(refused).toEqual(['The lists with "day: 2" make no day: 9, 11, 12 must not meet.']);

    const folder = mkdtempSync(join(tmpdir(), "five-doors-"));
    try {
      expect(readApart(folder)).toEqual([]);
      writeFileSync(join(folder, "not-together.txt"), "# at most one of a line on one day\n57 76\n\n 03 29  35\r\n");
      expect(readApart(folder)).toEqual([[57, 76], [3, 29, 35]]);
      writeFileSync(join(folder, "not-together.txt"), "57 76\n12, 13\n");
      expect(() => readApart(folder)).toThrow('not-together.txt: "12, 13" is no line of list numbers');
    } finally {
      rmSync(folder, { recursive: true });
    }
  });

  test("a type that is changed in a file does not break a day that is planned", async () => {
    const store = memoryStore(), lists = set("1");
    for (const plan of (await planAhead(store, lists, "2027-01-18", 1)).plans) await addPlan(store, plan);
    await refresh(store, lists.with(1, { ...lists[1]!, type: "Words", text: "Name it better" }), DAY);
    const { questions } = (await store.day("2027-01-18"))!;
    expect([questions[1]!.text, questions.map(({ type }) => type).sort()]).toEqual(["Name it better", NAMES.toSorted()]);
  });
});
