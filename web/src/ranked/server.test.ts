import { describe, expect, test, vi } from "vitest";
import { addPlan, decide, doubts, finish, planAhead, prepared, refresh } from "../../../api/ranked/days";
import { demo } from "../../../api/ranked/demo";
import { GET } from "../../../api/ranked/index";
import { memoryStore } from "../../../api/ranked/memory";
import { night } from "../../../api/ranked/night";
import { sqliteStore } from "../../../api/ranked/sqlite";
import type { Store } from "../../../api/ranked/store";
import { addDays, dayOf, momentOf, SAMPLE, type Board, type Hint, type Kept, type Me, type PastRound, type Question, type Reply, type Rounds, type Trouble } from "./index";
import { at, newGame, SECRET, type Player } from "./server.testkit";

const MINUTE = 60_000;
const DAY = "2027-01-15"; // a Friday
const fits = (reply: Reply) => { if (reply.kind !== "fits") throw new Error(`expected "fits", got ${JSON.stringify(reply)}`); return reply; };

describe.each([["memory", memoryStore], ["one file", () => sqliteStore(":memory:")]] as [string, () => Store][])("a round, kept in %s", (_, make) => {
  test("can be played from start to end", async () => {
    const game = await newGame(make());
    const one = game.player();
    expect(await one.today()).toEqual({ day: DAY, types: ["Home", "Nature", "People", "Making", "Words", "Body"], closes: 12 * 60 * MINUTE, next: null, me: null, round: null, before: null, week: null, term: null });
    const me = await one.post<Me>("player");
    expect(me).toEqual({ name: expect.stringMatching(/^[A-Z][a-z]+ [A-Z][a-z]+ \d+$/), show: null });

    const round = await one.post("round", { clock: true });
    expect(round).toMatchObject({ day: DAY, clock: true, open: null, finished: false, final: false, points: 0, place: null, together: null });
    expect(round.doors.map(({ door, state }) => [door, state])).toEqual([1, 2, 3, 4, 5, 6].map((door) => [door, "closed"]));
    expect(round.doors[0]!.type).toBe("Home"); // the same door is first for everybody
    expect(round.doors.map((door) => door.type).sort()).toEqual(["Body", "Home", "Making", "Nature", "People", "Words"]);

    const opened = await one.open(1);
    expect(opened.open).toEqual({ door: 1, free: 3000, ends: 43_000, hint: 20_000 });
    expect(opened.doors[0]).toMatchObject({ state: "open", question: "Name a secret thing number 1?" });
    game.time.now += 2000;
    expect((await one.today()).round!.open).toEqual({ door: 1, free: 1000, ends: 41_000, hint: 18_000 }); // a reload changes nothing

    expect(await one.say(1, "a guitar")).toEqual({ kind: "again" });
    game.time.now += 5900;
    const reply = fits(await one.say(1, "  Everyday "));
    expect(reply).toMatchObject({ answer: "zqcommon", others: 0, players: 0, gem: false });
    expect(reply.round.doors[0]).toMatchObject({ state: "fits", answer: "zqcommon", seconds: 4, points: reply.points, first: reply.points });

    for (let door = 2; door <= 6; door++) await game.play(one, door, "zqunheard");
    const end = (await one.today()).round!;
    expect(end).toMatchObject({ finished: true, final: false, open: null });
    expect(end.doors.map((door) => door.counts)).toEqual([false, true, true, true, true, true]); // the best five
    expect(end.points).toBe(end.doors.slice(1).reduce((sum, door) => sum + door.points, 0));
    expect(end.points).toBeGreaterThan(200);
  });

  test("nothing secret is sent before its time", async () => {
    const game = await newGame(make());
    const words = ["zqcommon", "zqusual", "zqmiddling", "zqseldom", "zqfaraway"];
    const crowd: Player[] = [];
    for (const word of words) { const other = game.player(); await other.join(); await other.post("show", { show: true }); await game.playAll(other, word); crowd.push(other); }
    game.time.now += 20 * MINUTE;

    const one = game.player();
    await one.join();
    await one.today(); await one.board(); await one.get("rounds"); await one.get("me"); await one.get("rounds/latest");
    await one.raw("GET", `rounds/${DAY}`);
    expect(one.seen.join()).not.toMatch(/zq|secret thing/);
    const opened = await one.open(1);
    expect(JSON.stringify(opened).match(/secret thing number \d/g)).toEqual(["secret thing number 1"]);
    for (const text of ["guitar", "zqmistake", "secret", "", "zq"]) await one.say(1, text);
    game.time.now += 21_000;
    expect(await one.post<Hint>("hint", { door: 1 })).toEqual({ letter: "Z" });
    expect(one.seen.join()).not.toMatch(/zq/);
    await one.say(1, "zqunheard");
    await one.open(2);
    await one.say(2, "zqunhaerd"); // asks "do you mean"
    await one.post("pass", { door: 2 });
    for (let door = 3; door <= 5; door++) { await game.play(one, door, "nothing on the list"); await one.post("pass", { door }); }
    game.time.now += 20 * MINUTE;
    await one.today(); await one.board(); await one.get("me"); await one.get("rounds");
    expect(new Set(one.seen.join().match(/zq\w+/g))).toEqual(new Set(["zqunheard"]));
    // Five are done, so there is a place already, but the sixth question is still nobody's business.
    expect((await one.today()).round).toMatchObject({ finished: false, place: { players: 6 }, doors: [{}, {}, {}, {}, {}, { state: "closed", question: null }] });
    expect(new Set(one.seen.join().match(/secret thing number \d/g)).size).toBe(5);

    // The others only ever saw their own word.
    for (const [i, other] of crowd.entries()) {
      await other.today();
      expect(new Set(other.seen.join().match(/zq\w+/g))).toEqual(new Set([words[i]]));
    }
    // Until nine, not even the finished day is given out.
    game.time.now = at("2027-01-16T08:59:59");
    expect(await one.get<Trouble>(`rounds/${DAY}`)).toEqual({ error: "unknown" });
    game.time.now += 1000;
    expect(JSON.stringify(await one.get<PastRound>(`rounds/${DAY}`))).toMatch(/zqfaraway/);
  });

  test("there is one round a day, however often and however fast it is started", async () => {
    const game = await newGame(make());
    const one = game.player();
    await one.post("player");
    const [a, b] = await Promise.all([one.post("round", { clock: true }), one.post("round", { clock: false })]);
    expect(a).toEqual(b);
    const played = await game.playAll(one, "zqseldom");
    const again = await one.post("round", { clock: false });
    expect(again).toMatchObject({ clock: a!.clock, finished: true, points: played.points });
    expect(await one.open(1)).toMatchObject({ open: null, finished: true });
    expect(await one.say(1, "zqunheard")).toMatchObject({ kind: "already" });
    expect((await game.store.rounds(DAY)).length).toBe(1);
  });

  test("the server's clock decides: three free seconds, forty more, one for the way", async () => {
    const game = await newGame(make());
    const seconds = async (after: number) => {
      const one = game.player();
      await one.join();
      await one.open(1);
      game.time.now += after;
      const reply = await one.say(1, "zqunheard");
      return reply.kind === "fits" ? reply.round.doors[0]!.seconds : reply.kind;
    };
    for (const [after, result] of [[500, 0], [3999, 0], [4000, 1], [42_999, 39], [43_000, 40], [44_000, 40], [44_001, "late"], [3_600_000, "late"]] as const) {
      expect([after, await seconds(after)]).toEqual([after, result]);
    }
  });

  test("a late door is over, and the next one opens", async () => {
    const game = await newGame(make());
    const one = game.player();
    await one.join();
    await one.open(1);
    game.time.now += 45_000;
    expect((await one.today()).round).toMatchObject({ open: null, doors: [{ state: "nothing", points: 0 }, {}, {}, {}, {}, {}] });
    const reply = await one.say(1, "zqunheard");
    expect(reply).toMatchObject({ kind: "late", round: { doors: [{ state: "nothing", answer: null, points: 0 }, {}, {}, {}, {}, {}] } });
    expect((await one.post("pass", { door: 1 })).doors[0]!.state).toBe("nothing");
    expect((await one.open(2)).open!.door).toBe(2);
    expect((await game.store.tally(DAY))[0]).toEqual({ players: 0, people: new Map() });
  });

  test("points, seconds and days that the page sends are not looked at", async () => {
    const game = await newGame(make());
    const one = game.player();
    await one.post("player");
    await one.post("round", { clock: true, day: "2020-01-01", points: 500, order: [5, 4, 3, 2, 1, 0], player: "somebody" });
    await one.post("open", { door: 1, now: 0, at: 0, opened: 0 });
    game.time.now += 30_000;
    const reply = fits(await one.post<Reply>("answer", { door: 1, text: "zqcommon", points: 100, seconds: 0, first: 100, gem: true, now: 0, at: 0 }));
    const honest = game.player();
    await honest.join();
    expect(reply.points).toBeLessThan(30);
    expect(reply.round.doors[0]).toMatchObject({ seconds: 27, gem: false });
    expect((await one.today()).round!.day).toBe(DAY);
  });

  test("the first right answer counts, once, also when two arrive at the same moment", async () => {
    const game = await newGame(make());
    const one = game.player();
    await one.join();
    await one.open(1);
    // All four have read the open door before the first of them writes.
    const { store } = game, read = store.round;
    let readers = 0, go = () => {};
    const everybody = new Promise<void>((resolve) => { go = resolve; });
    store.round = async (...which) => {
      const row = structuredClone(await read(...which));
      if (++readers === 4) go();
      await everybody;
      return row;
    };
    const replies = await Promise.all(["zqcommon", "zqunheard", "zqcommon", "zqseldom"].map((word) => one.say(1, word)));
    store.round = read;
    expect(replies.map((reply) => reply.kind).sort()).toEqual(["already", "already", "already", "fits"]);
    const { players, people } = (await game.store.tally(DAY))[0]!;
    expect([players, [...people.values()].reduce((sum, n) => sum + n, 0)]).toEqual([1, 1]);

    // Two players, the same answer, the same moment: both are counted, and both see each other afterwards.
    const [a, b] = [game.player(), game.player()];
    for (const player of [a, b]) { await player.join(); await player.open(1); }
    await Promise.all([a.say(1, "zqfaraway"), b.say(1, "zqfaraway")]);
    const [seenA, seenB] = [(await a.today()).round!.doors[0]!, (await b.today()).round!.doors[0]!];
    expect([seenA.others, seenB.others, seenA.points === seenB.points]).toEqual([1, 1, true]);
  });

  test("a spelling mistake is asked about; the clock stands still for a yes, for a few seconds and for nothing else", async () => {
    const game = await newGame(make());
    const ask = async (after: number) => {
      const one = game.player();
      await one.join();
      await one.open(1);
      game.time.now += after;
      expect(await one.say(1, "zqunhaerd")).toEqual({ kind: "mean", words: "zqunheard" });
      expect((await one.today()).round!.doors[0]).toMatchObject({ state: after < 43_000 ? "open" : expect.anything(), answer: null });
      return one;
    };
    const quick = await ask(42_000);
    game.time.now += 5900; // the clock has run out, but the question came before
    expect(fits(await quick.mean(1, true)).round.doors[0]!.seconds).toBe(39);
    expect(await doubts(game.store, DAY)).toEqual([]); // nobody needs to look at a mistake that was cleared up

    const slow = await ask(42_000);
    game.time.now += 6001;
    expect(await slow.mean(1, true)).toMatchObject({ kind: "late" });
    const typing = await ask(42_000);
    game.time.now += 3000;
    expect(await typing.say(1, "zqunheard")).toMatchObject({ kind: "late" }); // typed again, not a yes
    const other = await ask(42_000);
    game.time.now += 3000;
    expect(await other.say(1, "zqfaraway")).toMatchObject({ kind: "late" });
    // A no: the typed word waits for a person, and playing goes on.
    const no = await ask(10_000);
    expect(await no.mean(1, false)).toEqual({ kind: "again" });
    expect(fits(await no.say(1, "zqseldom")).answer).toBe("zqseldom");
    expect((await doubts(game.store, DAY)).map(({ text, note }) => [text, note])).toEqual([["zqunhaerd", "looks like zqunheard"]]);
  });

  test("a hint comes after twenty seconds, never earlier, and only for an open door", async () => {
    const game = await newGame(make());
    const one = game.player();
    await one.join();
    expect(await one.post<Trouble>("hint", { door: 1 })).toEqual({ error: "unknown" });
    await one.open(1);
    game.time.now += 19_999;
    expect(await one.post<Trouble>("hint", { door: 1 })).toEqual({ error: "early" });
    game.time.now += 1;
    expect(await one.post<Hint>("hint", { door: 1 })).toEqual({ letter: "Z" });
    await one.say(1, "zqusual");
    expect(await one.post<Trouble>("hint", { door: 1 })).toEqual({ error: "unknown" });
  });

  test("without the clock there is time, a way on, and a list of its own", async () => {
    const game = await newGame(make());
    const one = game.player();
    await one.join(false);
    expect((await one.open(1)).open).toEqual({ door: 1, free: 3000, ends: null, hint: 20_000 });
    game.time.now += 10 * MINUTE;
    expect(fits(await one.say(1, "zqunheard")).points).toBeGreaterThan(50);
    await one.open(2);
    expect((await one.post("pass", { door: 2 })).doors[1]!.state).toBe("nothing");
    await game.play(one, 3, "zqusual"); await game.play(one, 4, "zqusual"); await game.play(one, 5, "zqusual");
    game.time.now += 15 * MINUTE;
    const board = await one.board();
    expect([board.today!.lines.length, board.today!.noClock.length]).toEqual([0, 1]);
    expect((await one.today()).round!.place).toEqual({ place: 1, players: 1 });
  });

  test("any door can be opened, one at a time", async () => {
    const game = await newGame(make());
    const one = game.player();
    await one.join();
    for (const door of [0, 7, -1]) expect([door, await one.post<Trouble>("open", { door })]).toEqual([door, { error: "unknown" }]);
    for (const door of ["1", 1.5, null, undefined, [1], Number.NaN]) expect(await one.post<Trouble>("open", { door })).toEqual({ error: "form" });
    expect(await one.post<Trouble>("answer", { door: 1, text: "zqcommon" })).toEqual({ error: "unknown" }); // not opened yet
    await one.open(4);
    for (const door of [1, 5]) expect(await one.post<Trouble>("open", { door })).toEqual({ error: "unknown" });
    game.time.now += 5000;
    expect((await one.open(4)).open).toMatchObject({ door: 4, ends: 38_000 }); // opening it again does not turn the clock back
    // Answered, passed or run out: then another one opens, whichever it is.
    expect((await one.say(4, "zqusual")).kind).toBe("fits");
    expect((await one.open(6)).open!.door).toBe(6);
    await one.post("pass", { door: 6 });
    expect((await one.open(1)).open!.door).toBe(1);
    game.time.now += 45_000;
    expect((await one.open(3)).open!.door).toBe(3);
    expect((await one.today()).round!.doors.map((door) => door.state)).toEqual(["nothing", "closed", "open", "fits", "closed", "nothing"]);
  });

  test("too long, strange and endless answers", async () => {
    const game = await newGame(make());
    const one = game.player();
    await one.join(false);
    await one.open(1);
    expect(await one.say(1, "a".repeat(61))).toEqual({ error: "form" });
    expect(await one.say(1, "🙂".repeat(60))).toEqual({ kind: "again" });
    for (const text of ["'; drop table round; --", "<img src=x onerror=alert(1)>", "\u0000\u0007\u202e", "%s%n${process.env}", "__proto__", "constructor", "ا ل ش", "\ud800"]) {
      expect([text, await one.say(1, text)]).toEqual([text, { kind: "again" }]);
    }
    for (const text of [undefined, null, 5, ["zqcommon"], { a: 1 }]) expect(await one.post("answer", { door: 1, text })).toEqual({ error: "form" });
    for (let i = 0; i < 31; i++) await one.say(1, `word ${i}`);
    expect(await one.say(1, "zqcommon")).toEqual({ error: "slow" });
    expect((await game.store.tally(DAY))[0]).toEqual({ players: 1, people: new Map() });
    expect((await one.post("pass", { door: 1 })).doors[0]!.state).toBe("nothing");
    expect((await doubts(game.store, DAY)).every(({ text }) => !/\p{C}/u.test(text))).toBe(true);
  });

  test("only our own page may send, as JSON, and only with a sign-in", async () => {
    const game = await newGame(make());
    const one = game.player();
    const json = { "content-type": "application/json" }, own = { origin: "http://localhost:5173" };
    const status = async (method: string, path: string, body?: string, headers?: Record<string, string>) => (await one.raw(method, path, body, headers)).status;
    expect(await status("POST", "round", '{"clock":true}')).toBe(401);
    expect([await status("GET", "me"), await status("GET", "round"), await status("DELETE", "me")]).toEqual([401, 401, 401]);
    expect(await status("POST", "player", "{}", json)).toBe(400);
    expect(await status("POST", "player", "{}", { ...json, origin: "https://example.org" })).toBe(400);
    expect(await status("POST", "player", "{}", { ...json, origin: "null" })).toBe(400);
    expect(await status("POST", "player", "{}", { "content-type": "text/plain", ...own })).toBe(400);
    expect(one.cookie).toBe("");
    const made = await one.raw("POST", "player", "{}");
    expect(made.status).toBe(201);
    expect(made.headers.get("set-cookie")).toMatch(/^five-doors=[0-9a-f]{64}; Path=\/api\/ranked; HttpOnly; SameSite=Strict; Max-Age=15552000$/);
    expect(await status("DELETE", "me", undefined, { origin: "https://example.org" })).toBe(400);
    for (const body of ["", "null", "[]", "{", '"x"', `{"clock":true,"x":"${"a".repeat(1000)}"}`]) expect([body.slice(0, 5), await status("POST", "round", body)]).toEqual([body.slice(0, 5), 400]);
    expect(await status("POST", "round", '{"clock":"yes"}')).toBe(400);
    expect([await status("GET", "nowhere"), await status("GET", "rounds/2027-13-40"), await status("GET", "rounds/..%2Fsecret"), await status("PUT", "round", "{}")]).toEqual([404, 404, 404, 404]);
    one.cookie = "five-doors=" + "0".repeat(64);
    expect((await one.today()).me).toBeNull();
  });

  test("reading today never makes a player", async () => {
    const game = await newGame(make());
    const one = game.player();
    const response = await one.raw("GET", "today");
    expect(response.headers.get("set-cookie")).toBeNull();
    expect((await one.today()).me).toBeNull();
  });

  test("points move with every answer, for everybody who gave it, and the finder keeps two thirds", async () => {
    const game = await newGame(make());
    const finder = game.player();
    await finder.join();
    const first = fits(await game.play(finder, 1, "zqunheard")).points;
    const seen = [first];
    for (let i = 0; i < 15; i++) {
      const friend = game.player();
      await friend.join();
      const reply = fits(await game.play(friend, 1, "zqunheard"));
      const door = (await finder.today()).round!.doors[0]!;
      expect([door.others, door.first]).toEqual([i + 1, first]);
      expect(reply.others).toBe(i + 1);
      expect(reply.points).toBeLessThan(first);
      expect(door.points).toBeLessThanOrEqual(seen.at(-1)!);
      expect(door.points).toBeGreaterThanOrEqual((first * 2) / 3);
      seen.push(door.points);
    }
    expect(seen.at(-1)).toBe(Math.ceil((first * 2) / 3));
    // Others answer something else: the crowd grows, and points rise again for a player who has no floor.
    const last = game.player();
    await last.join();
    const low = fits(await game.play(last, 1, "zqseldom")).points;
    for (let i = 0; i < 10; i++) { const other = game.player(); await other.join(); await game.play(other, 1, "zqcommon"); }
    expect((await last.today()).round!.doors[0]!.points).toBeGreaterThan(low);
  });

  test("the gem is worth 100 for the first few; an AI's idea at most 50", async () => {
    const game = await newGame(make());
    const finders: Player[] = [];
    for (let i = 0; i < 4; i++) {
      const one = game.player();
      await one.join();
      const reply = fits(await game.play(one, 1, "zqgem0"));
      expect([reply.points === 100, reply.gem]).toEqual([i < 3, i < 3]);
      finders.push(one);
    }
    const door = (await finders[0]!.today()).round!.doors[0]!;
    expect([door.gem, door.points]).toEqual([false, 67]); // a gem that everybody knows is one no more
    const robot = game.player();
    await robot.join();
    expect(fits(await game.play(robot, 1, "zqrobotic")).points).toBe(50);
  });

  test("a round begun before midnight may be finished; nobody opens a first door afterwards", async () => {
    const game = await newGame(make(), "2027-01-14T23:58:00", ["2027-01-14", DAY]);
    const one = game.player(), idle = game.player();
    await one.join();
    await idle.join();
    await game.play(one, 1, "zqusual");
    await one.open(2);
    game.time.now = at("2027-01-15T00:00:10");
    const over = await one.today();
    expect(over).toMatchObject({ day: DAY, round: null, before: { day: "2027-01-14", finished: false } });
    game.time.now = at("2027-01-14T23:58:09") + 30_000;
    expect(fits(await one.say(2, "zqusual")).round.day).toBe("2027-01-14");
    game.time.now = at("2027-01-15T00:05:00");
    expect(await idle.open(1)).toEqual({ error: "closed" });
    expect((await one.open(3)).open!.ends).toBe(43_000);
    expect(fits(await one.say(3, "zqusual")).round.day).toBe("2027-01-14");
    game.time.now = at("2027-01-15T01:00:00");
    expect(await one.open(4)).toEqual({ error: "closed" });
    expect((await one.today()).before).toMatchObject({ finished: true, final: false });
    // And the new day has a round of its own.
    expect(await one.post("round", { clock: true })).toMatchObject({ day: DAY, points: 0, finished: false });
    expect((await one.open(1)).day).toBe(DAY);
  });

  test("a day without a round is closed, and says when the next one opens", async () => {
    const game = await newGame(make(), "2027-01-16T12:00:00", [DAY, "2027-01-18"]);
    const one = game.player();
    await one.post("player");
    expect(await one.today()).toMatchObject({ day: "2027-01-16", types: null, next: at("2027-01-18T00:00:00") - game.time.now });
    expect(await one.post("round", { clock: true })).toEqual({ error: "closed" });
    expect((await one.board()).today).toBeNull();
  });

  test("at nine the day is final: the same points for the same answer, the near miss, the gem, what nobody found", async () => {
    const game = await newGame(make());
    const words = ["zqcommon", "zqcommon", "zqcommon", "zqusual", "zqseldom", "zqgem0"];
    const crowd: Player[] = [];
    for (const word of words) { const one = game.player(); await one.join(); await game.playAll(one, word); crowd.push(one); }
    game.time.now = at("2027-01-16T08:00:00");
    expect((await crowd[0]!.today()).before).toMatchObject({ final: false, doors: [{ after: null }, {}, {}, {}, {}, {}] });
    game.time.now = at("2027-01-16T09:00:00");
    const rounds = await Promise.all(crowd.map(async (one) => (await one.today()).before!));
    expect(rounds.map((round) => round.final)).toEqual(words.map(() => true));
    expect(rounds[0]!.points).toBe(rounds[1]!.points);
    const past = await crowd[0]!.get<PastRound>(`rounds/${DAY}`);
    expect(past).toMatchObject({ day: DAY, sample: false, players: 6 });
    const door = past.doors[0]!;
    expect(door).toMatchObject({ type: "Home", players: 6, nobody: "zqmiddling", wrong: [["zqmistake"]] });
    expect(past.doors[1]!.nobody).toBe("zqgem1");
    const points = (name: string) => door.answers.find((answer) => answer.names[0] === name)!.points;
    expect(rounds[0]!.doors[0]!.points).toBe(points("zqcommon"));
    expect(rounds[3]!.doors[0]!.after).toEqual({ gem: { answer: "zqgem0", people: 1 }, beside: { answer: expect.stringContaining("zq"), points: expect.any(Number) } });
    const beside = rounds[3]!.doors[0]!.after!.beside!;
    expect(points(beside.answer)).toBe(beside.points);
    expect(beside.points).toBeGreaterThan(points("zqusual"));
    expect(rounds[5]!.doors[0]!.after!.gem).toBeNull(); // the finder knows
    expect(rounds[0]!.place).toEqual({ place: 4, players: 6 });
    expect(past.results.map(([sum]) => sum)).toEqual(past.results.map(([sum]) => sum).toSorted((a, b) => b - a));
  });

  test("a day counted twice, or by two at once, gives the same", async () => {
    const game = await newGame(make());
    for (const word of ["zqcommon", "zqusual", "zqcommon", "zqunheard", "zqmystery"]) { const one = game.player(); await one.join(); await game.playAll(one, word); }
    game.time.now = at("2027-01-16T09:00:00");
    const { store, time } = game;
    const facts = async () => ({ file: await store.file(`round/${DAY}`), scores: (await store.scores(DAY, DAY)).sort((a, b) => (a.player < b.player ? -1 : 1)), lessons: await store.lessons("t1"), tally: await store.tally(DAY) });
    await finish(store, DAY, time.now);
    const once = await facts();
    expect(once.scores.length).toBe(5);
    expect(once.lessons.find((row) => row.answer === "zqcommon")!.estimate).toBeCloseTo((20 * 0.225 + 2) / 25);
    await finish(store, DAY, time.now);
    expect(await facts()).toEqual(once);
    await Promise.all([finish(store, DAY, time.now), finish(store, DAY, time.now), game.player().today(), game.player().board()]);
    expect(await facts()).toEqual(once);
  });

  test("only an answered door says that the limit for an AI's idea was used, and nothing tells of one before", async () => {
    const game = await newGame(make());
    const [one, other] = [game.player(), game.player()];
    for (const player of [one, other]) await player.join();
    await game.play(other, 1, "zqcommon");
    const told = (text: unknown) => /zqrobotic|"ai"|"aiIdea":true/.test(JSON.stringify(text));
    await one.open(1);
    game.time.now += 16_000;
    const before = [await one.today(), await one.post("hint", { door: 1 }), await one.say(1, "zqnothing like it"), await one.board(), await one.get("rounds"), await one.get("rounds/latest"), await one.get("me")];
    expect(before.map(told)).toEqual(before.map(() => false));
    expect(await one.say(1, "zqrobotic")).toMatchObject({ kind: "fits", points: 50 });
    await one.open(2);
    expect((await one.today()).round!.doors.map((door) => door.aiIdea)).toEqual([true, false, false, false, false, false]);
    await game.play(one, 2, "zqunheard");
    await one.open(3); await one.post("pass", { door: 3 });
    expect((await one.today()).round!.doors.map((door) => [door.aiIdea, door.points > 50])).toEqual([[true, false], [false, true], [false, false], [false, false], [false, false], [false, false]]);
    // When many say it, it is worth less than the limit anyway, and the sentence would be wrong.
    for (let i = 0; i < 30; i++) { const more = game.player(); await more.join(); await game.play(more, 1, "zqrobotic"); }
    const door = (await one.today()).round!.doors[0]!;
    expect([door.aiIdea, door.points < 50]).toEqual([false, true]);
    // After the morning everybody can read the round. It does not name the ideas of an AI.
    game.time.now = at("2027-01-16T10:00:00");
    expect((await one.today()).before!.doors.map((past) => past.aiIdea)).toEqual([false, false, false, false, false, false]);
    expect(JSON.stringify(await one.get(`rounds/${DAY}`))).not.toMatch(/"ai/);
  });

  test("the board changes every fifteen minutes, all lines together, with names only after a yes", async () => {
    const game = await newGame(make(), "2027-01-15T12:01:00");
    const quick = game.player(), slow = game.player(), shy = game.player(), playing = game.player();
    const names = new Map<Player, string>();
    for (const one of [quick, slow, shy, playing]) { await one.join(); names.set(one, (await one.today()).me!.name); }
    await quick.post("show", { show: true });
    await slow.post("show", { show: true });
    await slow.post("show", { show: true });
    const empty = await quick.board();
    expect(empty.today).toMatchObject({ lines: [], players: 0, together: { found: 0, of: 54 } });
    await game.playAll(quick, "zqusual", 2);
    await game.playAll(slow, "zqusual", 9);
    await game.playAll(shy, "zqcommon");
    await playing.open(1);
    expect((await quick.today()).round).toMatchObject({ finished: true, place: { place: 1, players: 1 }, together: null });
    expect(await quick.board()).toMatchObject({ version: empty.version, today: { players: 0 } });
    game.time.now = at("2027-01-15T12:15:00");
    const board = await shy.board();
    expect(board.next).toBe(15 * MINUTE);
    expect(board.version).toBeGreaterThan(empty.version);
    expect(board.today).toMatchObject({ day: DAY, players: 3, together: { found: 12, of: 54 } });
    expect(board.today!.lines.map(({ place, name }) => [place, name])).toEqual([[1, null], [2, names.get(quick)], [3, names.get(slow)]]);
    expect(board.today!.lines.map((line) => line.points)).toEqual(board.today!.lines.map((line) => line.points).toSorted((a, b) => b - a));
    expect((await slow.today()).round!.place).toEqual({ place: 3, players: 3 });
    expect((await quick.today()).round!.together).toEqual(board.today!.together);
    // Whoever finishes now has a place at once: among those on the last board, and one more.
    const late = game.player();
    await late.join();
    await game.playAll(late, "zqusual", 12);
    expect((await late.today()).round).toMatchObject({ finished: true, place: { place: 4, players: 4 }, together: null });
    expect((await late.board()).today).toMatchObject({ players: 3 });
    // Answers that others give move the points of everybody, but not the place on a board that is already made.
    const later = game.player();
    await later.join();
    await game.playAll(later, "zqcommon", 12);
    const moved = (await shy.today()).round!;
    expect(moved.points).toBeLessThan(board.today!.lines[0]!.points);
    expect(moved.place).toEqual({ place: 1, players: 3 });
    // A no takes the name off at once.
    await quick.post("show", { show: false });
    expect(JSON.stringify(await quick.board())).not.toContain(names.get(quick));
    expect(JSON.stringify(await quick.board())).toContain(names.get(slow));
  });

  test("names and players stay out of every door's result", async () => {
    const game = await newGame(make());
    const people: Player[] = [];
    for (const word of ["zqcommon", "zqusual"]) { const one = game.player(); await one.join(); await one.post("show", { show: true }); await game.playAll(one, word); people.push(one); }
    const [first, second] = people as [Player, Player];
    const secrets = (await game.store.rounds(DAY)).flatMap((round) => [round.id, round.player]);
    const { name } = (await second.today()).me!;
    first.seen.length = 0;
    await first.today(); await first.get("round");
    game.time.now = at("2027-01-16T09:30:00");
    await first.today(); await first.get(`rounds/${DAY}`); await first.get("me");
    const all = first.seen.join();
    expect(all).not.toContain(name);
    for (const secret of secrets) expect(all).not.toContain(secret);
    expect(Object.keys((await first.get<PastRound>(`rounds/${DAY}`)).doors[0]!.answers[0]!).sort()).toEqual(["gem", "group", "names", "people", "points"]);
  });

  test("a week counts the best four of five days", async () => {
    const days = [11, 12, 13, 14, 15].map((d) => `2027-01-${d}`);
    const game = await newGame(make(), "2027-01-11T12:00:00", days);
    const every = game.player(), four = game.player();
    for (const one of [every, four]) { await one.post("player"); await one.post("show", { show: true }); }
    const sums: number[] = [];
    for (const [i, day] of days.entries()) {
      game.time.now = at(`${day}T12:00:00`);
      await every.post("round", { clock: true });
      await game.playAll(every, i === 2 ? "zqcommon" : "zqunheard");
      if (i !== 2) { await four.post("round", { clock: true }); await game.playAll(four, "zqcommon"); }
    }
    game.time.now = at("2027-01-16T10:00:00");
    const kept = await every.get<Kept>("me");
    sums.push(...kept.points.map((day) => day.points));
    const { week, before } = await every.board();
    expect(before).toMatchObject({ day: DAY, final: true });
    expect(before!.nobody).toEqual(["zqgem0", "zqgem1", "zqgem2", "zqgem3", "zqgem4", "zqgem5"]);
    expect(week!.from).toBe("2027-01-11");
    expect(week!.lines[0]).toEqual({ place: 1, name: (await every.today()).me!.name, points: sums.reduce((a, b) => a + b, 0) - Math.min(...sums) });
    expect(week!.lines.length).toBe(2);
  });

  test("a person decides about refused answers, and everybody who typed them is paid", async () => {
    const game = await newGame(make());
    const words = [["Periscope", "zqcommon"], ["periscope", null], ["nonsense", null], ["usuals", "zqunheard"], ["zqgem0", null]] as const;
    const crowd: Player[] = [];
    for (const [first, then] of words) {
      const one = game.player();
      await one.join();
      await one.open(1);
      game.time.now += 10_000;
      await one.say(1, first);
      game.time.now += 10_000;
      if (then) await one.say(1, then);
      else if (first !== "zqgem0") await one.post("pass", { door: 1 });
      crowd.push(one);
    }
    const doorOf = async (i: number) => (await crowd[i]!.today()).round!.doors[0]!;
    const before = await doorOf(0);
    const open = await doubts(game.store, DAY);
    expect(open.map(({ text, times }) => [text, times])).toEqual([["Periscope", 2], ["nonsense", 1], ["usuals", 1]]);
    expect(JSON.stringify(open)).not.toMatch(/round|player/);

    expect(await decide(game.store, DAY, open[0]!, "yes")).toBe(2);
    expect(await doorOf(0)).toMatchObject({ answer: "Periscope", others: 1, seconds: 7 });
    expect((await doorOf(0)).points).toBeGreaterThan(before.points);
    expect(await doorOf(1)).toMatchObject({ state: "fits", answer: "Periscope", others: 1 });
    expect(await decide(game.store, DAY, open[1]!, "no")).toBe(0);
    expect((await doorOf(2)).state).toBe("nothing");
    // "usuals" is only another word for zqusual: worth less than what this player found, so the better one stays.
    expect(await decide(game.store, DAY, open[2]!, { same: "zqusual" })).toBe(0);
    expect((await doorOf(3)).answer).toBe("zqunheard");
    expect(await doubts(game.store, DAY)).toEqual([]);
    const { players, people } = (await game.store.tally(DAY))[0]!;
    expect([players, ["Periscope", "zqunheard", "zqgem0", "zqcommon"].map((word) => people.get(word))]).toEqual([5, [2, 1, 1, 0]]);

    // From now on it counts at once, and nobody is asked about a refused word again.
    const late = game.player();
    await late.join();
    expect(fits(await game.play(late, 1, "periscopes")).answer).toBe("Periscope");
    const other = game.player();
    await other.join();
    await game.play(other, 1, "Nonsense");
    expect(await doubts(game.store, DAY)).toEqual([]);

    // The list keeps it for its next day.
    game.time.now = at("2027-01-16T09:00:00");
    await finish(game.store, DAY, game.time.now);
    const next = await prepared(game.store, SECRET[0]!);
    expect(next.answers.find((answer) => answer.names[0] === "Periscope")!.estimate).toBeGreaterThan(0.1);
    expect(next.answers.find((answer) => answer.names[0] === "zqusual")!.names).toContain("usuals");
    expect(next.no).toEqual(["nonsense"]);
    expect(SECRET[0]!.answers.length).toBe(9);
  });

  test("somebody who leaves is gone everywhere", async () => {
    const game = await newGame(make());
    const one = game.player(), other = game.player();
    for (const player of [one, other]) { await player.join(); await player.post("show", { show: true }); await game.playAll(player, ["zqseldom", "a word nobody knows", "zqcommon", "zqcommon", "zqcommon", "zqcommon"]); }
    game.time.now = at("2027-01-16T09:20:00");
    const { me } = await one.get<Kept>("me");
    const { player } = (await game.store.rounds(DAY))[0]!;
    expect(await one.get<Kept>("me")).toMatchObject({ since: DAY, last: "2027-01-16", points: [{ day: DAY }], rounds: [{ day: DAY, final: true }] });
    expect(JSON.stringify(await other.board())).toContain(me.name);
    const left = await one.raw("DELETE", "me");
    expect(left.headers.get("set-cookie")).toContain("Max-Age=0");
    expect(JSON.stringify(await other.board())).not.toContain(me.name);
    expect(await game.store.player(player)).toBeNull();
    expect(await game.store.roundsOf(player)).toEqual([]);
    expect(await game.store.scoresOf(player)).toEqual([]);
    expect((await game.store.scores(DAY, DAY)).length).toBe(2);
    expect((await one.today()).me).toBeNull();
    expect((await other.today()).me).not.toBeNull();
    expect((await game.store.refused(DAY)).length).toBe(1);
  });

  test("names are drawn again, stay unique, and not without end", async () => {
    const game = await newGame(make());
    const one = game.player();
    const first = await one.post<Me>("player");
    const names = new Set([first.name]);
    for (let i = 0; i < 20; i++) names.add((await one.post<Me>("name")).name);
    expect(names.size).toBe(21);
    expect(await one.post("name")).toEqual({ error: "slow" });
    expect((await one.today()).me!.name).toBe([...names].at(-1));
    expect(await one.post<Me>("player")).toEqual((await one.today()).me); // pressing again makes no second player
    // The same luck for everybody: the store refuses the name, and another is drawn.
    const twins = await newGame(make(), undefined, undefined, { random: (() => { let i = 0; return () => [0, 0, 0, 0, 0.5, 0.5][i++ % 6]!; })() });
    const [a, b] = [await twins.player().post<Me>("player"), await twins.player().post<Me>("player")];
    expect(a!.name).not.toBe(b!.name);
  });

  test("a hall full of new players is fine, a flood is not", async () => {
    const game = await newGame(make());
    const codes = new Set<number>();
    for (let i = 0; i < 300; i++) codes.add((await game.player().raw("POST", "player", "{}")).status);
    expect(codes).toEqual(new Set([201]));
    expect((await game.player().raw("POST", "player", "{}")).status).toBe(429);
    game.time.now += 11 * MINUTE;
    expect((await game.player().raw("POST", "player", "{}")).status).toBe(201);
  });

  test("the sign-in can be exchanged: the same person finds the same player", async () => {
    const game = await newGame(make(), undefined, undefined, { signIn: async (body) => (body.code === "1234" ? `scrambled ${body.who}` : null) });
    const phone = game.player(), laptop = game.player(), stranger = game.player();
    const me = await phone.post<Me>("player", { who: "a", code: "1234" });
    expect(await laptop.post<Me>("player", { who: "a", code: "1234" })).toEqual(me);
    expect(await stranger.post<Trouble>("player", { who: "a", code: "9999" })).toEqual({ error: "signedout" });
  });

  test("a round can be read for four weeks, so never on a day its lists come back, and old answers go", async () => {
    const store = make();
    const days: string[] = [];
    for (let day = "2027-01-04"; days.length < 34; day = addDays(day, 1)) if (new Date(day).getUTCDay() % 6) days.push(day);
    const game = await newGame(store, "2027-01-04T12:00:00", days);
    const one = game.player();
    await one.post("player");
    for (const day of days) {
      game.time.now = at(`${day}T12:00:00`);
      await one.post("round", { clock: true });
      await game.play(one, 1, "a word nobody knows");
      await one.post("pass", { door: 1 });
    }
    game.time.now = momentOf(addDays(days.at(-1)!, 1), 10);
    const { days: kept } = await one.get<Rounds>("rounds");
    expect(kept).toEqual(days.toReversed().slice(0, 19));
    expect((await one.get<PastRound>(`rounds/${days.at(-19)!}`)).day).toBe(days.at(-19));
    expect(await one.get<Trouble>(`rounds/${days.at(-20)!}`)).toEqual({ error: "unknown" });
    expect((await store.files("round/")).length).toBe(30);
    expect((await one.get<PastRound>("rounds/latest")).day).toBe(days.at(-1));
    const { rounds, points } = await one.get<Kept>("me");
    expect(rounds.length).toBeLessThan(24);
    expect(points.length).toBe(34);
    expect((await store.refused(days[0]!)).length + (await store.refused(days.at(-8)!)).length).toBe(0);
    expect((await store.refused(days.at(-2)!)).length).toBe(1);
  });

  test("before the first final day, everybody can try the made-up round", async () => {
    const game = await newGame(make());
    const past = await game.player().get<PastRound>("rounds/latest");
    expect(past).toMatchObject({ sample: true, players: 0, results: [] });
    expect(past.doors[0]!.question).toBe(SAMPLE[0]!.text);
    expect(past.doors[0]!.answers.find((answer) => answer.gem)!.points).toBe(100);
    expect(await game.player().get<Rounds>("rounds")).toEqual({ days: [] });
  });

  test("the invented players fill every screen", async () => {
    const now = at("2027-01-15T14:07:00");
    const store = make();
    await demo(store, dayOf(now), now);
    const game = await newGame(store, "2027-01-15T14:07:00", []);
    const board: Board = await game.player().board();
    expect(board.before).toMatchObject({ day: "2027-01-14", final: true, players: 24 });
    expect([board.before!.lines.length, board.before!.nobody.length, board.week!.lines.length]).toEqual([10, 6, 10]);
    expect(board.today!.players).toBeGreaterThan(5);
    expect(board.today!.lines.some((line) => line.name)).toBe(true);
    expect((await game.player().get<PastRound>("rounds/latest")).sample).toBe(true);
  });
});

describe("the days ahead", () => {
  const set = (day: string, letter: string): Question[] => SECRET.map((question, i) => ({ ...question, day, list: `${letter}${i}` }));
  const lists = [...set("1", "a"), ...set("2", "b"), ...set("3", "c"), ...set("spare", "d")];
  const plan = async (store: Store, from: string, many: number) => {
    const { plans, missing } = await planAhead(store, lists, from, many);
    for (const one of plans) await addPlan(store, one);
    return { days: plans.map(({ day, questions, again }) => [day, questions[0]!.list[0], again.length]), missing };
  };

  test("weekdays only; a set meant for that weekday first, then a spare one, then whatever was never played", async () => {
    const store = memoryStore();
    expect(await plan(store, "2027-01-15", 5)).toEqual({ days: [["2027-01-15", "d", 0], ["2027-01-18", "a", 0], ["2027-01-19", "b", 0], ["2027-01-20", "c", 0]], missing: ["2027-01-21"] });
    expect(await plan(store, "2027-01-15", 5)).toEqual({ days: [], missing: ["2027-01-21"] }); // planning twice adds nothing
  });

  test("a set written for a date is played on that date, never before", async () => {
    const store = memoryStore();
    const { plans } = await planAhead(store, [...lists, ...set("2027-01-19", "z")], "2027-01-18", 2);
    expect(plans.map(({ questions }) => questions[0]!.list[0])).toEqual(["a", "z"]);
  });

  test("a list comes back after four weeks at the earliest, and the plan says so", async () => {
    const store = memoryStore();
    await plan(store, "2027-01-15", 4);
    expect(await plan(store, "2027-02-11", 1)).toEqual({ days: [], missing: ["2027-02-11"] });
    expect(await plan(store, "2027-02-12", 1)).toEqual({ days: [["2027-02-12", "d", 6]], missing: [] });
  });

  test("what is corrected in a file reaches the days ahead, never today", async () => {
    const store = memoryStore();
    await plan(store, "2027-01-18", 2);
    const mended = lists.map((question) => ({ ...question, text: "Name it better" }));
    await refresh(store, mended, "2027-01-18");
    const texts = await Promise.all(["2027-01-18", "2027-01-19"].map(async (day) => (await store.day(day))!.questions[0]!.text));
    expect(texts).toEqual([SECRET[0]!.text, "Name it better"]);
  });
});

test("the owner's evening is a short talk in plain words", async () => {
  const game = await newGame(memoryStore(), "2027-01-15T12:00:00", [DAY]);
  const one = game.player(), two = game.player();
  for (const player of [one, two]) { await player.join(); await game.play(player, 1, "periscope\u0007"); await player.post("pass", { door: 1 }); }
  await game.play(one, 2, "the usual one");
  await game.play(two, 2, "rubbish");
  const said: string[] = [], replies = ["perhaps", "yes", "= nowhere", "= zqusual", "no", ""];
  const ask = async (line: string) => { said.push(line); return replies.shift() ?? ""; };
  const lists = ["1", "2", "3", "4"].flatMap((day) => SECRET.map((question) => ({ ...question, day, list: `${day}-${question.list}` })));
  game.time.now = at("2027-01-16T08:00:00");
  await night({ store: game.store, lists, now: game.time.now, say: (line) => said.push(line), ask });
  const talk = said.join("\n");
  expect(talk).toContain("2 people played, 3 answers to look at");
  expect(talk).toContain('"periscope", 2 people');
  expect(talk).toContain("2 people got the points.");
  expect(talk).toContain("That one is not on the list.");
  expect(talk).toContain("Counted as: zqusual");
  expect(talk).toContain("6 of the next 10 weekdays have no round yet, the first is Friday, January 22.");
  expect(talk).toContain("Done.");
  expect(replies.length).toBe(0);
  expect((await one.today()).before!.doors[0]).toMatchObject({ answer: "Periscope", others: 1 });
  expect(await game.store.pending()).toEqual([DAY, "2027-01-18", "2027-01-19", "2027-01-20", "2027-01-21"]);
  // Run again: nothing left to ask, nothing planned twice.
  said.length = 0;
  await night({ store: game.store, lists, now: game.time.now, say: (line) => said.push(line), ask });
  expect(said.join("\n")).toContain("0 answers to look at");
});

test("when something breaks, the page only hears that the game rests", async () => {
  const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
  const store = memoryStore();
  const game = await newGame(store);
  store.day = async () => { throw new Error("disk full at /secret/path"); };
  const response = await game.player().raw("GET", "today");
  expect([response.status, await response.json()]).toEqual([503, { error: "resting" }]);
  expect(quiet).toHaveBeenCalledOnce();
  quiet.mockRestore();
});

test("the game of this computer refuses to be the real one anywhere else", async () => {
  const response = await GET(new Request("http://localhost/api/ranked/today"));
  expect([response.status, await response.json()]).toEqual([503, { error: "resting" }]);
});
