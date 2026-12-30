/** What happens around the rounds: a question that was wrong, the week and the term, unlikely entries, days with few players, the owner's evening. */
import { describe, expect, test } from "vitest";
import { finish, pastRound, planAhead, takeOut } from "../../../api/ranked/days";
import { crowd, demo } from "../../../api/ranked/demo";
import { memoryStore } from "../../../api/ranked/memory";
import { night } from "../../../api/ranked/night";
import { odd } from "../../../api/ranked/odd";
import { sqliteStore } from "../../../api/ranked/sqlite";
import type { Store } from "../../../api/ranked/store";
import { addDays, mondayOf, momentOf, practice, RULES, SAMPLE, termOf, weekday, type Kept, type PastRound } from "./index";
import { at, newGame, SECRET, type Game, type Player } from "./server.testkit";

const MINUTE = 60_000;
const DAY = "2027-01-15"; // a Friday
const weekdays = (from: string, many: number): string[] => {
  const days: string[] = [];
  for (let day = from; days.length < many; day = addDays(day, 1)) if (weekday(day) <= 5) days.push(day);
  return days;
};
const morningAfter = (day: string): number => momentOf(addDays(day, 1), 10);
/** Everything that is shown or kept about a day that is over. */
const everything = async ({ store }: Game, players: Player[], day: string) => ({
  board: { ...(await players[0]!.board()), version: 0, next: 0 },
  past: (await pastRound(store, day))!,
  mine: await Promise.all(players.map(async (player) => ({ kept: await player.get<Kept>("me"), today: { ...(await player.today()), closes: 0, next: 0 } }))),
});

describe.each([["memory", memoryStore], ["one file", () => sqliteStore(":memory:")]] as [string, () => Store][])("a wrong question, kept in %s", (_, make) => {
  test("taken out while the day runs, it counts for nobody and stops nobody", async () => {
    const game = await newGame(make());
    const [done, middle, late] = [game.player(), game.player(), game.player()];
    await done.join(); await done.post("show", { show: true });
    const full = await game.playAll(done, ["zqunheard", "zqunheard", "zqcommon", "zqseldom", "zqunheard", "zqusual"]);
    await middle.join(); await middle.open(1);
    await takeOut(game.store, DAY, 0, true, game.time.now);

    const round = (await done.today()).round!;
    expect(round.doors[0]).toMatchObject({ state: "out", question: "Name a secret thing number 1?", answer: null, points: 0 });
    // Five are left, so all of them count now. Before, the last one did not: it was only as good as the third.
    expect(full.doors.map((door) => door.counts)).toEqual([true, true, true, true, true, false]);
    expect(round.doors.map((door) => door.counts)).toEqual([false, true, true, true, true, true]);
    expect(round).toMatchObject({ finished: true, points: full.points - full.doors[0]!.points + full.doors[5]!.points, place: { place: 1, players: 1 }, together: { of: 45 } });
    const board = await done.board();
    expect(board.today).toMatchObject({ out: ["Home"], together: { of: 45, doors: expect.arrayContaining([{ type: "Home", found: 0, of: 0 }]) } });
    expect(board.today!.lines).toEqual([expect.objectContaining({ points: round.points })]);

    // Whoever sat at that door goes on; whoever comes later takes another.
    expect(await middle.say(1, "zqunheard")).toMatchObject({ kind: "already", round: { open: null } });
    expect((await game.play(middle, 2, "zqusual")).kind).toBe("fits");
    expect((await middle.raw("POST", "hint", '{"door":1}')).status).toBe(404);
    await late.join();
    expect((await late.open(1)).doors[0]).toMatchObject({ state: "out", question: null });
    for (const door of [3, 2, 6, 5, 4]) expect((await game.play(late, door, "zqusual")).kind).toBe("fits");
    expect((await late.today()).round!.finished).toBe(true);
  });

  test("passing in the same moment as a refused answer does not lose it", async () => {
    const game = await newGame(make());
    const one = game.player();
    await one.join(); await one.open(1);
    game.time.now += 9000;
    await one.say(1, "periscope");
    await one.post("pass", { door: 1 });
    expect((await game.store.refused(DAY)).map((row) => row.text)).toEqual(["periscope"]);
  });

  test("taken out long after the day was final, everybody is counted again, and putting it back undoes it", async () => {
    const days = weekdays("2027-01-11", 3);
    const game = await newGame(make(), `${days[0]}T12:00:00`, [...days, "2027-02-26"]);
    const [one, two, gone] = [game.player(), game.player(), game.player()];
    for (const day of days) {
      game.time.now = at(`${day}T12:00:00`);
      for (const [player, words] of [[one, "zqunheard"], [two, ["zqfaraway", "zqfaraway", "zqfaraway", "zqfaraway", "zqseldom", "zqcommon"]], [gone, "zqusual"]] as const) {
        await player.join(player !== gone); await player.post("show", { show: true });
        await game.playAll(player, [...(typeof words === "string" ? Array(6).fill(words) : words)]);
      }
    }
    // Weeks later the rounds themselves are forgotten and one player has left. The kept points of each door are enough.
    game.time.now = at("2027-02-26T12:00:00");
    await one.join(); await game.playAll(one, "zqcommon");
    game.time.now = morningAfter("2027-02-26");
    await one.today();
    await gone.raw("DELETE", "me");
    expect((await game.store.rounds(days[1]!)).length).toBe(0);
    const before = await everything(game, [one, two], days[1]!);
    expect(before.past.results[0]![0]).toBeGreaterThan(before.past.results[1]![0]);

    await takeOut(game.store, days[1]!, 0, true, game.time.now);
    const after = await everything(game, [one, two], days[1]!);
    expect(after.past.doors[0]).toMatchObject({ out: true, players: 0, answers: [], nobody: null });
    expect(after.past.doors[1]).toEqual(before.past.doors[1]);
    expect(after.past.results.length).toBe(2);
    const lost = before.past.results.map(([points], i) => points - after.past.results[i]![0]);
    // The first had a sixth answer just as good, the second had to take the weakest one.
    expect([lost[0], lost[1]! >= 10]).toEqual([0, true]);
    const pointsOn = ({ mine }: typeof before, player: number, day: string) => mine[player]!.kept.points.find((row) => row.day === day)!.points;
    expect(pointsOn(after, 1, days[1]!)).toBeLessThan(pointsOn(before, 1, days[1]!));
    expect(pointsOn(after, 1, days[0]!)).toBe(pointsOn(before, 1, days[0]!));
    expect(before.mine[1]!.today.term!.points - after.mine[1]!.today.term!.points).toBe(pointsOn(before, 1, days[1]!) - pointsOn(after, 1, days[1]!));
    // The old day can still be played by oneself, without that door.
    const alone = practice(after.past, true, () => game.time.now);
    expect((await alone.open(1)).doors[0]!.state).toBe("out");
    expect((await alone.answer(1, "zqcommon")).kind).toBe("already");
    expect((await alone.open(2)).open!.door).toBe(2);

    await takeOut(game.store, days[1]!, 0, false, game.time.now);
    expect(await everything(game, [one, two], days[1]!)).toEqual(before);
  });

  test("all six taken out cancel the day: no half results, and it spoils nobody's week", async () => {
    const [first, bad] = ["2027-01-14", DAY] as const;
    const game = await newGame(make(), `${first}T12:00:00`, [first, bad]);
    const one = game.player();
    await one.join(); await game.playAll(one, "zqunheard");
    game.time.now = at(`${bad}T12:00:00`);
    await one.join(); await game.playAll(one, "zqusual");
    for (let q = 0; q < 6; q++) await takeOut(game.store, bad, q, true, game.time.now);
    expect((await one.today()).round).toMatchObject({ finished: true, points: 0, place: null });
    // Nobody can begin a cancelled day. Whoever had begun still sees what happened.
    const late = game.player();
    await late.join();
    expect(await late.today()).toMatchObject({ types: null, round: null });
    expect(await late.post("round", { clock: true })).toEqual({ error: "closed" });
    expect((await one.today()).types).toHaveLength(6);
    expect(await one.post("round", { clock: true })).toMatchObject({ day: bad, finished: true });
    expect((await one.board()).today).toMatchObject({ players: 0, lines: [], out: ["Home", "Nature", "People", "Making", "Words", "Body"] });
    game.time.now = morningAfter(bad);
    const { before, week } = await one.board();
    expect(before).toMatchObject({ day: bad, final: true, players: 0, lines: [], nobody: [] });
    expect((await one.get<PastRound>(`rounds/${bad}`)).results).toEqual([]);
    expect(week!.lines).toEqual([expect.objectContaining({ points: (await one.get<Kept>("me")).points.find(({ day }) => day === first)!.points })]);
    expect((await one.today()).week).toMatchObject({ place: 1, players: 1 });
  });

  test("the week and the term: everybody's own place, the best eight weeks, without the clock apart, nobody who left", async () => {
    const mondays = Array.from({ length: 10 }, (_, i) => addDays("2027-01-04", 7 * i));
    const game = await newGame(make(), `${mondays[0]}T12:00:00`, mondays);
    const [always, shy, slow] = [game.player(), game.player(), game.player()];
    // Two weak weeks at the start: they are the ones that fall out.
    for (const [i, day] of mondays.entries()) {
      game.time.now = at(`${day}T12:00:00`);
      await always.join(); await always.post("show", { show: true });
      await game.playAll(always, i < 2 ? "zqcommon" : "zqseldom");
      if (i > 7) { await shy.join(); await game.playAll(shy, "zqunheard"); }
      if (i > 7) { await slow.join(false); await game.playAll(slow, "zqunheard"); }
    }
    game.time.now = morningAfter(mondays.at(-1)!);
    const today = await always.today();
    const points = (await always.get<Kept>("me")).points.map((row) => row.points);
    expect(today.term).toEqual({ place: 1, players: 2, points: points.slice(0, 8).reduce((a, b) => a + b, 0) });
    expect(points.slice(8).every((weak) => weak > 0 && weak < Math.min(...points.slice(0, 8)))).toBe(true);
    expect(today.week).toEqual({ place: 2, players: 2, points: points[0] });
    expect((await slow.today()).term).toMatchObject({ place: 1, players: 1 });
    expect(await game.player().today()).toMatchObject({ week: null, term: null });

    const { term, week } = await always.board();
    expect([term!.from, week!.from]).toEqual(["2027-01-04", mondays.at(-1)]);
    expect(term!.lines).toEqual([{ place: 1, name: today.me!.name, points: today.term!.points }, { place: 2, name: null, points: (await shy.today()).term!.points }]);
    expect(term!.noClock.length).toBe(1);

    // Who leaves no longer runs, at once and also after the next count.
    await always.raw("DELETE", "me");
    expect((await shy.today()).term).toMatchObject({ place: 1, players: 1 });
    await takeOut(game.store, mondays[0]!, 0, true, game.time.now);
    expect((await shy.today()).term).toMatchObject({ place: 1, players: 1 });
    expect((await shy.board()).term!.lines).toEqual([{ place: 1, name: null, points: (await shy.today()).term!.points }]);
  });
});

test("a term begins on the first Monday of January, May or September, and no week is cut in two", () => {
  expect(["2027-01-01", "2027-01-04", "2027-05-02", "2027-05-03", "2027-09-05", "2027-09-06", "2027-12-31"].map(termOf))
    .toEqual(["2026-09-07", "2027-01-04", "2027-01-04", "2027-05-03", "2027-05-03", "2027-09-06", "2027-09-06"]);
  for (let day = "2027-01-01"; day < "2029-01-01"; day = addDays(day, 1)) {
    expect(weekday(termOf(day))).toBe(1);
    expect(termOf(day) <= mondayOf(day) && termOf(day) === termOf(mondayOf(day))).toBe(true);
  }
});

test("what people said to a wrong question teaches the list nothing", async () => {
  const game = await newGame(memoryStore());
  for (let i = 0; i < 5; i++) { const player = game.player(); await player.join(); await game.playAll(player, "zqunheard"); }
  await takeOut(game.store, DAY, 0, true, game.time.now);
  await finish(game.store, DAY, morningAfter(DAY));
  const learned = async (list: string) => (await game.store.lessons(list)).find((row) => row.answer === "zqunheard")!.estimate!;
  const own = SECRET[0]!.answers.find((answer) => answer.names[0] === "zqunheard")!.estimate;
  expect([await learned("t1"), (await learned("t2")) > own]).toEqual([own, true]);
  await takeOut(game.store, DAY, 0, false, morningAfter(DAY));
  expect(await learned("t1")).toBe(await learned("t2"));
});

describe("unlikely entries", () => {
  const marks = (game: Game, day = DAY) => odd(game.store, day, game.time.now);

  test("two hundred ordinary players give no reason to look", async () => {
    const store = memoryStore();
    await store.addDay({ day: DAY, questions: SAMPLE, final: false });
    await crowd(store, DAY, 200, momentOf(DAY, 8), momentOf(DAY, 20));
    expect(await odd(store, DAY, momentOf(DAY, 21))).toEqual([]);
  });

  test("answers faster than a hand can type, at two doors or more", async () => {
    const game = await newGame(memoryStore());
    const [program, lucky] = [game.player(), game.player()];
    for (const [player, doors] of [[program, 3], [lucky, 1]] as const) {
      await player.join();
      for (let door = 1; door <= 6; door++) {
        await player.open(door);
        game.time.now += door <= doors ? 700 : 9000;
        await player.say(door, player === program ? "zqusual" : "zqcommon");
        game.time.now += 11 * MINUTE;
      }
    }
    expect(await marks(game)).toEqual([{ kind: "fast", name: (await program.today()).me!.name, doors: 3, answer: "zqusual", seconds: 0.7 }]);
  });

  test.each([["two friends", 2, 0, 1], ["six friends", 6, 0, 1], ["two strangers hours apart", 2, 180, 0]])("the same unlikely answers: %s", async (_, many, apart, lines) => {
    const game = await newGame(memoryStore());
    const names: string[] = [];
    // Everybody has another order of doors, so the word depends on the question.
    const play = async (word: (question: number) => string) => {
      const player = game.player();
      const { doors } = await player.join();
      names.push((await player.today()).me!.name);
      await game.playAll(player, doors.map((door) => word(SECRET.findIndex(({ type }) => type === door.type))), 0);
    };
    for (let i = 0; i < many; i++) { await play((q) => ["zqgem0", "zqunheard", "zqfaraway", "zqcommon", "zqcommon", "zqcommon"][q]!); game.time.now += apart * MINUTE; }
    // The same ordinary answers mean nothing.
    for (let i = 0; i < 4; i++) await play(() => "zqcommon");
    expect(await marks(game)).toEqual(lines ? [{ kind: "alike", names: expect.arrayContaining(names.slice(0, many)), doors: 6, minutes: expect.any(Number) }] : []);
    if (lines) expect((await marks(game))[0]).toMatchObject({ names: { length: many } });
  });

  test("one rare answer from ten players within an hour", async () => {
    const game = await newGame(memoryStore());
    const send = async (many: number, text: string, minutes: number) => {
      for (let i = 0; i < many; i++) { const player = game.player(); await player.join(); await game.play(player, 1, text); game.time.now += minutes * MINUTE; }
    };
    await send(9, "zqfaraway", 1);
    await send(12, "zqseldom", 1); // many, but not rare
    expect(await marks(game)).toEqual([]);
    await send(11, "zqunheard", 2);
    expect(await marks(game)).toEqual([{ kind: "wave", question: 0, answer: "zqunheard", people: 11 }]);
  });

  test("far more points than in five earlier rounds, not a good day and not a beginner", async () => {
    const days = weekdays("2027-01-11", 6);
    const game = await newGame(memoryStore(), `${days[0]}T12:00:00`, days);
    const [jumper, steady, beginner] = [game.player(), game.player(), game.player()];
    for (const [i, day] of days.entries()) {
      game.time.now = at(`${day}T12:00:00`);
      await jumper.join(); await steady.join();
      await game.playAll(jumper, i === 5 ? "zqunheard" : i === 3 ? "zqmiddling" : "zqcommon");
      await game.playAll(steady, "zqusual");
      if (i > 3) { await beginner.join(); await game.playAll(beginner, i === 5 ? "zqfaraway" : "zqcommon"); }
      expect((await marks(game, day)).length).toBe(i === 5 ? 1 : 0);
    }
    const { me, round } = await jumper.today();
    expect(await marks(game, days[5])).toEqual([{ kind: "jump", name: me!.name, points: round!.points, best: expect.any(Number) }]);
  });
});

describe("days with few players or none", () => {
  test("after days that nobody played, the board still shows the last round with people in it", async () => {
    const days = weekdays("2026-12-21", 9);
    const game = await newGame(memoryStore(), `${days[0]}T12:00:00`, days);
    const one = game.player();
    await one.join(); await one.post("show", { show: true }); await game.playAll(one, "zqusual");
    game.time.now = at(`${days.at(-1)}T12:00:00`);
    const board = await one.board();
    expect(board.today).toMatchObject({ day: days.at(-1), players: 0, lines: [], together: { found: 0, of: 54 } });
    expect(board.before).toMatchObject({ day: days[0], final: true, players: 1, lines: [{ place: 1 }] });
    expect(board.before!.nobody.length).toBe(6);
    expect(board.week!.lines.length + board.term!.lines.length).toBe(2);
    expect((await one.today()).before!.day).toBe(days[0]);
    expect((await one.get<PastRound>("rounds/latest")).day).toBe(days.at(-2));
  });

  test.each([1, 2, 3, 4, 5])("with %i players, a rarer answer is still worth more, and nobody is left with nothing", async (many) => {
    const kinds = ["zqcommon", "zqseldom", "zqmiddling", "zqunheard"]; // expected of 23, 18, 15 and 2 in a hundred
    const worth: number[] = [];
    for (const word of kinds) {
      const game = await newGame(memoryStore());
      for (let i = 1; i < many; i++) { const other = game.player(); await other.join(); await game.playAll(other, i % 2 ? "zqcommon" : "zqusual"); }
      const one = game.player();
      await one.join();
      worth.push((await game.playAll(one, word)).points / RULES.counts);
      game.time.now += 16 * MINUTE;
      expect((await one.today()).round!.place!.players).toBe(many);
      expect((await one.board()).today!.lines.length).toBe(many);
    }
    expect(worth).toEqual(worth.toSorted((a, b) => a - b));
    expect(new Set(worth).size).toBe(4);
    expect(Math.min(...worth)).toBeGreaterThanOrEqual(10);
    expect(Math.max(...worth)).toBeLessThanOrEqual(90);
  });
});

test("the invented players can also show a question taken out, a cancelled day and a quiet one", async () => {
  const noon = "2027-01-15T12:00:00";
  const boardOn = async (rare: string) => {
    const store = memoryStore();
    await demo(store, DAY, at(noon), rare);
    return (await newGame(store, noon, [])).player().board();
  };
  const out = await boardOn("out"), cancelled = await boardOn("cancelled"), quiet = await boardOn("quiet");
  expect([out.today!.out, out.before!.out]).toEqual([[SAMPLE[1]!.type], [SAMPLE[1]!.type]]);
  expect(out.today!.lines.length).toBeGreaterThan(3);
  expect([cancelled.today!.out.length, cancelled.today!.lines.length, cancelled.before!.lines.length]).toEqual([6, 0, 0]);
  expect([quiet.today!.players, quiet.before!.day, quiet.before!.players]).toEqual([0, "2027-01-11", 3]);
});

describe("the owner's evening", () => {
  const lists = ["1", "2", "3", "4", "5", "spare"].flatMap((day) => SECRET.map((question) => ({ ...question, day, list: `${day}-${question.list}` })));
  const evening = async (game: Game, replies: string[], only?: string) => {
    const said: string[] = [];
    await night({ store: game.store, lists, now: game.time.now, only, say: (line) => said.push(line), ask: async (line) => { said.push(line); return replies.shift() ?? ""; } });
    expect(replies).toEqual([]);
    return said.join("\n");
  };

  test("a question can be taken out by its number, after a second look, and put back", async () => {
    const game = await newGame(memoryStore(), `${DAY}T12:00:00`, ["2027-01-14", DAY]);
    const one = game.player();
    await one.join(); await game.playAll(one, "zqunheard");
    const out = async () => (await game.store.day(DAY))!.questions.map((question) => !!question.out);
    expect(await evening(game, ["seven", "13", "8", "no", ""])).toMatch(/Please type numbers[^]*Please type numbers[^]*Counts for nobody: Name a secret thing number 2\?[^]*Nothing was changed/);
    expect(await out()).toEqual([false, false, false, false, false, false]);
    expect(await evening(game, ["8", "yes"])).toContain("Taken out. Correct it in its file before it comes again: t2.txt");
    expect(await out()).toEqual([false, true, false, false, false, false]);
    expect((await one.board()).today!.out).toEqual(["Nature"]);
    expect(await evening(game, ["8", "yes"])).toMatch(/number 2\? \(taken out\)[^]*Back in/);
    await evening(game, ["7 8, 9 10 11 12", "yes"]);
    expect(await out()).toEqual([true, true, true, true, true, true]);
    expect((await game.store.day("2027-01-14"))!.questions.some((question) => question.out)).toBe(false);
  });

  test("unusual entries are told in the evening and nowhere else", async () => {
    const game = await newGame(memoryStore());
    const program = game.player();
    await program.join();
    for (let door = 1; door <= 6; door++) { await program.open(door); game.time.now += 600; await program.say(door, "zqusual"); }
    const talk = await evening(game, [""]);
    expect(talk).toContain("Only you see this, and nothing happens by itself");
    expect(talk).toContain(`${(await program.today()).me!.name} gave 6 answers faster than a hand can type, "zqusual" after 0.6 seconds.`);
    game.time.now = morningAfter(DAY);
    const { points, place } = (await program.today()).before!;
    expect([points > 50, place]).toEqual([true, { place: 1, players: 1 }]);
    const all = await everything(game, [program], DAY);
    expect(JSON.stringify(all)).not.toMatch(/fast|unusual|odd|\bmark/i);
  });

  test("two weeks can be planned, and it says how long the game runs alone", async () => {
    const game = await newGame(memoryStore(), "2027-01-15T18:00:00", [DAY]);
    const talk = await evening(game, [""]);
    expect(talk).toContain("until Monday, January 25. You can be away until then.");
    expect(talk).toContain("3 of the next 10 weekdays have no round yet, the first is Tuesday, January 26.");
    expect((await planAhead(game.store, [...lists, ...lists.map((list) => ({ ...list, list: `b-${list.list}`, day: `b${list.day}` }))], DAY, 10)).missing).toEqual([]);
  });

  test("away for two weeks: days close by themselves, texts of the last seven days still wait, one day can be asked for", async () => {
    const days = weekdays("2027-01-04", 10);
    const game = await newGame(memoryStore(), `${days[0]}T12:00:00`, days);
    const one = game.player();
    for (const day of days) { game.time.now = at(`${day}T12:00:00`); await one.join(); await game.play(one, 1, `word of ${day}`); await one.post("pass", { door: 1 }); }
    game.time.now = at("2027-01-17T19:00:00"); // the Sunday after
    const talk = await evening(game, ["no", "", "yes", "stop"]);
    expect(await game.store.pending()).toEqual(weekdays("2027-01-18", 6));
    expect(talk.match(/"word of [\d-]+"/g)).toEqual(['"word of 2027-01-15"', '"word of 2027-01-14"', '"word of 2027-01-13"']);
    expect((await game.store.refused(days[0]!)).length).toBe(0);
    const single = await evening(game, ["1", "yes"], days[0]);
    expect(single).toMatch(/Monday, January 4: 1 person played, 0 answers/);
    expect(single).not.toContain("The next days");
    expect((await one.get<PastRound>(`rounds/${days[0]}`)).doors[0]!.out).toBe(true);
    expect(await evening(game, [], "2027-01-10")).toBe("There was no round on Sunday, January 10.");
  });
});
