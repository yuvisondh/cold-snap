import { expect, test, vi } from "vitest";
import { finish } from "../../../api/ranked/days";
import { memoryStore } from "../../../api/ranked/memory";
import { live, practice, server, type PastRound, type Play, type Reply } from "./index";
import { at, newGame, type Player } from "./server.testkit";

const DAY = "2027-01-15";

/** The server's own round, behind the same calls. */
const through = (player: Player): Play => ({
  round: () => player.get("round"), open: (door) => player.open(door), answer: (door, text) => player.say(door, text), mean: (door, yes) => player.mean(door, yes),
  hint: (door) => player.post("hint", { door }), pass: (door) => player.post("pass", { door }),
});

test("a past round played on the page goes by the same rules as today's on the server", async () => {
  const game = await newGame(memoryStore(), `${DAY}T12:00:00`, [DAY, "2027-01-18"]);
  for (const word of ["zqcommon", "zqusual", "zqseldom"]) { const one = game.player(); await one.join(); await game.playAll(one, word); }
  game.time.now = at("2027-01-16T09:00:00");
  await finish(game.store, DAY, game.time.now);
  const past = await game.player().get<PastRound>("rounds/latest");

  game.time.now = at("2027-01-18T12:00:00");
  const today = game.player();
  await today.join();
  const shape = (reply: Reply) => ({ kind: reply.kind, ...("words" in reply && { words: reply.words }), ...("answer" in reply && { answer: reply.answer }),
    ...("round" in reply && { doors: reply.round.doors.map(({ state, answer, seconds }) => [state, answer, seconds]), open: reply.round.open, finished: reply.round.finished }) });
  const plays = [through(today), practice(past, true, () => game.time.now)];
  /** A text, or yes or no to "Do you mean ...?". */
  const script: [door: number, wait: number, say: string | boolean][] = [
    [1, 2000, "guitar"], [1, 0, true], [1, 7000, "purple zqfaraway upstairs"], [1, 1000, false], [1, 0, true], [1, 1000, "zqunhaerd"], [1, 1000, true], [1, 0, true],
    [6, 43_500, "zqusual"], [3, 44_500, "zqusual"], [3, 0, false],
    [4, 42_000, "zqunhaerd"], [4, 5000, true], [2, 42_000, "purple zqunheard upstairs"], [2, 6500, true],
    [5, 4000, "purple zqseldom upstairs"], [5, 0, "purple zqunheard upstairs"], [5, 1000, "purple zqseldom upstairs"], [5, 4000, "zqseldmo"], [5, 9000, true],
  ];
  // The order of doors differs, so both are compared door by door, not question by question.
  let last = 0;
  for (const [door, wait, say] of script) {
    if (door !== last) await Promise.all(plays.map((play) => play.open(door)));
    last = door;
    game.time.now += wait;
    const [a, b] = await Promise.all(plays.map((play) => typeof say === "string" ? play.answer(door, say) : play.mean(door, say)));
    expect([door, say, shape(b!)]).toEqual([door, say, shape(a!)]);
  }
  const end = await plays[1]!.round();
  expect(end).toMatchObject({ day: DAY, finished: true, final: true, place: { players: 4 }, together: { found: 18, of: 54 } });
  expect(end.doors[0]!.after!.gem).toEqual({ answer: "zqgem0", people: 0 });
  expect(end.points).toBe(end.doors.reduce((sum, door) => sum + door.points, 0));
});

test("on the page, too: no hint before its time, one door at a time in any order, a way on without the clock", async () => {
  const past = await (await newGame(memoryStore())).player().get<PastRound>("rounds/latest"); // our made-up round
  let now = 0;
  const play = practice(past, false, () => now);
  await expect(play.open(7)).rejects.toMatchObject({ code: "unknown" });
  await expect(play.answer(1, "January")).rejects.toMatchObject({ code: "unknown" });
  expect((await play.open(1)).open).toEqual({ door: 1, free: 3000, ends: null, hint: 20_000 });
  await expect(play.open(2)).rejects.toMatchObject({ code: "unknown" });
  await expect(play.hint(1)).rejects.toMatchObject({ code: "early" });
  await expect(play.answer(1, "a".repeat(61))).rejects.toMatchObject({ code: "form" });
  now = 3_600_000;
  expect(await play.hint(1)).toEqual({ letter: "J" });
  expect(await play.answer(1, "Febuary")).toEqual({ kind: "mean", words: "February" });
  expect(await play.mean(1, true)).toMatchObject({ kind: "fits", points: 100, gem: true, others: 0 });
  for (const door of [6, 2, 4, 3, 5]) { await play.open(door); await play.pass(door); }
  expect(await play.round()).toMatchObject({ finished: true, points: 100, place: null });
});

test("the page hears one code for whatever goes wrong", async () => {
  const answers = [() => Promise.reject(new TypeError("no network")), () => Promise.resolve(new Response("<html>", { status: 404 })),
    () => Promise.resolve(Response.json({ error: "early" }, { status: 409 })), () => Promise.resolve(Response.json({ letter: "J" }))];
  const fetching = vi.spyOn(globalThis, "fetch").mockImplementation(() => answers.shift()!());
  await expect(live.hint(1)).rejects.toMatchObject({ code: "offline" });
  await expect(server.board()).rejects.toMatchObject({ code: "resting" });
  await expect(live.hint(1)).rejects.toMatchObject({ code: "early" });
  expect(await live.hint(1)).toEqual({ letter: "J" });
  expect(fetching).toHaveBeenLastCalledWith("/api/ranked/hint", { method: "POST", headers: { "content-type": "application/json" }, body: '{"door":1}' });
  fetching.mockRestore();
});
