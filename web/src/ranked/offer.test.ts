/** "Do you mean ...?": one known answer stands inside a longer text. When it is asked, what a yes and a no do, and what stays secret. */
import { afterEach, describe, expect, test, vi } from "vitest";
import { decide, doubts, finish } from "../../../api/ranked/days";
import { memoryStore } from "../../../api/ranked/memory";
import { sqliteStore } from "../../../api/ranked/sqlite";
import type { Store } from "../../../api/ranked/store";
import { live, marker, practice, readList, type PastRound, type Reply, type Trouble } from "./index";
import { at, newGame, type Game } from "./server.testkit";

const DAY = "2027-01-15"; // a Friday
const STORES = [["memory", memoryStore], ["one file", () => sqliteStore(":memory:")]] as [string, () => Store][];
const fits = (reply: Reply) => { if (reply.kind !== "fits") throw new Error(`expected "fits", got ${JSON.stringify(reply)}`); return reply; };

afterEach(() => void vi.restoreAllMocks());

describe("which texts hold one known answer", () => {
  const mark = marker(readList("made-up", `
question: Name a zqthing
type: Home
drop: zqstuff
[common]
zqlamp = zqleuchte
zqfloor zqlamp
zqlamp zqshade
zqgarden zqtv
zqcarpet
zqtv
[not right]
zqcarpet store
zqgarden
`));
  const inside = (text: string) => { const { state, inside } = mark(text); return state === "unsure" ? inside : state; };

  test("as whole words, in any spelling the list knows, and under our own name for it", () => {
    expect(inside("a purple zqlamp upstairs")).toBe("zqlamp");
    expect(inside("Grandmother's ZQLAMPS!")).toBe("zqlamp");
    expect(inside("purple zqleuchte upstairs")).toBe("zqlamp");
    expect(inside("zqleuchte beside zqlamp")).toBe("zqlamp"); // the same one twice
    expect(inside("purple zqtv upstairs")).toBe("zqtv");
    for (const text of ["purple zqlampshade upstairs", "purplezqlamp upstairs", "purple zqlammp upstairs", "a purple thing"]) expect([text, inside(text)]).toEqual([text, null]);
  });

  test("never when two stand beside each other, and one that is known to be wrong is known, too", () => {
    for (const text of ["purple zqlamp beside zqcarpet", "purple zqlamp beside zqgarden", "upstairs, zqcarpet, zqtv"]) expect([text, inside(text)]).toEqual([text, null]);
  });

  test("only the longer one counts when one stands inside another", () => {
    expect(inside("purple zqfloor zqlamp upstairs")).toBe("zqfloor zqlamp"); // not the zqlamp in it
    expect(inside("purple zqgarden zqtv upstairs")).toBe("zqgarden zqtv"); // the wrong zqgarden and the zqtv are only parts of it
    // The longer one is known to be wrong, or the shorter one stands somewhere else as well.
    for (const text of ["purple zqcarpet store upstairs", "purple zqfloor zqlamp beside a zqlamp", "purple zqcarpet store beside zqtv"]) expect([text, inside(text)]).toEqual([text, null]);
    // Neither is inside the other: they share the word in the middle.
    expect(inside("purple zqfloor zqlamp zqshade upstairs")).toBe(null);
    // Words that say nothing change nothing, wherever they stand.
    expect(inside("purple zqstuff the zqlamp upstairs")).toBe("zqlamp");
    expect(inside("purple the zqfloor zqlamp the upstairs")).toBe("zqfloor zqlamp");
  });

  test("an answer that is an empty word elsewhere is not part of its neighbour", () => {
    const other = marker(readList("made-up", "question: Name a zqthing\ntype: Home\ndrop: zqstuff\n[common]\nzqlamp\nzqstuff\n"));
    expect(other("zqstuff").state).toBe("right");
    expect(other("purple zqstuff upstairs").inside).toBe("zqstuff");
    expect(other("purple zqstuff zqlamp upstairs")).toMatchObject({ state: "unsure", inside: null }); // two beside each other
  });

  test("never with a no in it", () => {
    for (const no of ["not", "no", "never", "without", "NOT", "don't", "isn’t", "doesnt", "cannot", "nor"]) expect([no, inside(`purple ${no} zqlamp`)]).toEqual([no, null]);
    for (const other of ["notes", "nobleman", "elephant", "northern"]) expect([other, inside(`purple ${other} zqlamp`)]).toEqual([other, "zqlamp"]);
  });

  test("never in a text of more than eight words, however they are put together", () => {
    expect(inside("one two three four five six seven zqlamp")).toBe("zqlamp");
    for (const glue of [" ", ",", "-", "/", "_", ";"]) expect([glue, inside(["aa", "bb", "cc", "dd", "ee", "ff", "gg", "hh", "zqlamp"].join(glue))]).toEqual([glue, null]);
  });

  test("an answer that is known or known to be wrong needs no question", () => {
    expect(["zqlamp", "my zqlamp", "zqgarden", "zqcarpet store", "", "idk"].map(inside)).toEqual(["right", "right", "wrong", "wrong", "nothing", "nothing"]);
    expect(mark("zqcarpt")).toMatchObject({ state: "right", entry: "zqcarpet", guess: true, inside: null });
    expect(mark("zqgardn")).toMatchObject({ state: "unsure", inside: null }); // looks like the wrong one
  });
});

describe.each(STORES)("the question, kept in %s", (_, make) => {
  async function asked(text: string, game?: Game, offered = "zqunheard") {
    game ??= await newGame(make());
    const one = game.player();
    await one.join();
    await one.open(1);
    game.time.now += 13_000;
    expect(await one.say(1, text)).toEqual({ kind: "mean", words: offered });
    return { game, one };
  }

  test("tells nothing but the words: no points, no rank, no special mark", async () => {
    const { one } = await asked("a purple zqgem0 upstairs", undefined, "zqgem0");
    expect(one.seen.at(-1)).toBe('{"kind":"mean","words":"zqgem0"}');
    const round = (await one.today()).round!;
    expect(round).toMatchObject({ points: 0, place: null, open: { door: 1 } });
    expect(round.doors[0]).toMatchObject({ state: "open", answer: null, points: 0, first: 0, others: 0, players: 0, gem: false, aiIdea: false });
    expect(one.seen.at(-1)).not.toMatch(/zq/);
    expect(fits(await one.mean(1, true))).toMatchObject({ answer: "zqgem0", points: 100, gem: true });
  });

  test("a yes counts as that answer, from the moment of the question, and no person has to look at the text", async () => {
    const { game, one } = await asked("purple zqunheard upstairs");
    expect((await doubts(game.store, DAY)).map(({ text }) => text)).toEqual(["purple zqunheard upstairs"]);
    game.time.now += 5000;
    const reply = fits(await one.mean(1, true));
    expect(reply).toMatchObject({ answer: "zqunheard", others: 0, players: 0 });
    expect(reply.round.doors[0]).toMatchObject({ state: "fits", answer: "zqunheard", seconds: 10 });
    expect((await game.store.tally(DAY))[0]).toEqual({ players: 1, people: new Map([["zqunheard", 1]]) });
    expect(await doubts(game.store, DAY)).toEqual([]);
    // Twice, or a no after it: the first one stands.
    for (const yes of [true, false]) expect((await one.mean(1, yes)).kind).toBe("already");
    expect((await game.store.tally(DAY))[0]!.players).toBe(1);
  });

  test("a yes that took longer counts from now, and one after the end of the clock is late", async () => {
    const { game, one } = await asked("purple zqunheard upstairs");
    game.time.now += 10_000;
    expect(fits(await one.mean(1, true)).round.doors[0]!.seconds).toBe(20);
    expect(await doubts(game.store, DAY)).toEqual([]);

    const last = await asked("purple zqunheard upstairs", game);
    game.time.now += 29_000; // one second before the end
    expect(await last.one.say(1, "purple zqunheard upstairs")).toEqual({ kind: "mean", words: "zqunheard" }); // sent again: still the same question
    game.time.now += 5500;
    expect(fits(await last.one.mean(1, true)).round.doors[0]!.seconds).toBe(39);

    const late = await asked("purple zqunheard upstairs", game);
    game.time.now += 32_000;
    expect((await late.one.mean(1, true)).kind).toBe("late");
    expect((await late.one.today()).round!.doors[0]).toMatchObject({ state: "nothing", answer: null });
  });

  test("a no is an unknown answer like any other: the text waits for a person, and the door stays open", async () => {
    const { game, one } = await asked("purple zqunheard upstairs");
    game.time.now += 2000;
    expect(await one.mean(1, false)).toEqual({ kind: "again" });
    expect(await one.mean(1, true)).toEqual({ kind: "again" }); // it was refused
    expect((await one.today()).round!.doors[0]).toMatchObject({ state: "open", answer: null });
    const [doubt] = await doubts(game.store, DAY);
    expect(doubt).toMatchObject({ text: "purple zqunheard upstairs", note: "has in it: zqunheard", times: 1 });
    expect(fits(await one.say(1, "zqseldom")).answer).toBe("zqseldom");
    // A person thinks it is an answer of its own, so it is paid from the moment it was typed.
    expect(await decide(game.store, DAY, doubt!, "yes")).toBe(1);
    expect((await one.today()).round!.doors[0]).toMatchObject({ answer: "Purple zqunheard upstairs", seconds: 10 });
  });

  test("comes once for each question and player", async () => {
    const { game, one } = await asked("purple zqunheard upstairs");
    // Something else instead of a yes or no. After that a yes has nothing to say yes to.
    expect(await one.say(1, "purple zqfaraway upstairs")).toEqual({ kind: "again" });
    expect(await one.mean(1, true)).toEqual({ kind: "again" });
    expect(await one.say(1, "purple zqunheard upstairs")).toEqual({ kind: "again" });
    expect(await one.say(1, "zqunhaerd")).toEqual({ kind: "mean", words: "zqunheard" }); // a spelling mistake is asked about as before
    expect(await one.mean(1, false)).toEqual({ kind: "again" });
    expect(await one.say(1, "purple zqseldom upstairs")).toEqual({ kind: "again" });
    await one.post("pass", { door: 1 });
    await one.open(2);
    expect(await one.say(2, "purple zqfaraway upstairs")).toEqual({ kind: "mean", words: "zqfaraway" });
    await asked("purple zqfaraway upstairs", game, "zqfaraway"); // another player
    expect((await doubts(game.store, DAY)).filter(({ question }) => question === 0).map(({ text }) => text).sort())
      .toEqual(["purple zqfaraway upstairs", "purple zqseldom upstairs", "purple zqunheard upstairs", "zqunhaerd"]);
  });

  test("comes once, too, when many texts arrive at the same moment", async () => {
    const game = await newGame(make());
    const one = game.player();
    await one.join();
    await one.open(1);
    const { store } = game, read = store.round;
    let readers = 0, go = () => {};
    const everybody = new Promise<void>((resolve) => { go = resolve; });
    store.round = async (...which) => {
      const row = structuredClone(await read(...which));
      if (++readers === 4) go();
      await everybody;
      return row;
    };
    const replies = await Promise.all(["zqunheard", "zqfaraway", "zqseldom", "zqgem0"].map((word) => one.say(1, `purple ${word} upstairs`)));
    store.round = read;
    expect(replies.map(({ kind }) => kind).sort()).toEqual(["again", "again", "again", "mean"]);
  });

  test("the page says yes or no and nothing else", async () => {
    const { game, one } = await asked("purple zqunheard upstairs");
    for (const yes of ["yes", 1, null, undefined, ["zqgem0"]]) expect(await one.post<Trouble>("mean", { door: 1, yes })).toEqual({ error: "form" });
    expect(await one.post<Trouble>("mean", { door: 2, yes: true })).toEqual({ error: "unknown" }); // not opened
    expect(fits(await one.post<Reply>("mean", { door: 1, yes: true, words: "zqgem0", text: "zqgem0", answer: "zqgem0" })).answer).toBe("zqunheard");
    const other = game.player();
    await other.join();
    await other.open(1);
    expect(await other.mean(1, true)).toEqual({ kind: "again" }); // nobody asked
    expect((await game.store.tally(DAY))[0]).toEqual({ players: 1, people: new Map([["zqunheard", 1]]) });
  });

  test("a text that a person has refused is no longer unknown", async () => {
    const { game, one } = await asked("purple zqunheard upstairs");
    await one.mean(1, false);
    await decide(game.store, DAY, (await doubts(game.store, DAY))[0]!, "no");
    const other = game.player();
    await other.join();
    await other.open(1);
    expect(await other.say(1, "Purple  zqunheard upstairs")).toEqual({ kind: "again" });
    expect(await other.say(1, "green zqunheard upstairs")).toEqual({ kind: "mean", words: "zqunheard" });
  });
});

test("a past round on the page asks in the same way", async () => {
  const game = await newGame(memoryStore());
  const first = game.player();
  await first.join();
  await game.playAll(first, "zqusual");
  game.time.now = at("2027-01-16T09:00:00");
  await finish(game.store, DAY, game.time.now);
  const play = practice(await first.get<PastRound>("rounds/latest"), true, () => game.time.now);
  await play.open(1);
  game.time.now += 13_000;
  expect(await play.mean(1, true)).toEqual({ kind: "again" });
  expect(await play.answer(1, "purple zqfaraway upstairs")).toEqual({ kind: "mean", words: "zqfaraway" });
  expect(await play.mean(1, false)).toEqual({ kind: "again" });
  expect(await play.mean(1, true)).toEqual({ kind: "again" });
  expect(await play.answer(1, "purple zqunheard upstairs")).toEqual({ kind: "again" });
  await play.pass(1);
  await play.open(2);
  game.time.now += 42_000;
  expect(await play.answer(2, "purple zqunheard upstairs")).toEqual({ kind: "mean", words: "zqunheard" });
  game.time.now += 5000;
  expect(fits(await play.mean(2, true)).round.doors[1]).toMatchObject({ state: "fits", answer: "zqunheard", seconds: 39 });
  expect((await play.mean(2, true)).kind).toBe("already");
});

test("the page sends the number of the door and yes or no", async () => {
  const fetching = vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ kind: "again" }));
  await live.mean(3, false);
  expect(fetching).toHaveBeenLastCalledWith("/api/ranked/mean", { method: "POST", headers: { "content-type": "application/json" }, body: '{"door":3,"yes":false}' });
});
