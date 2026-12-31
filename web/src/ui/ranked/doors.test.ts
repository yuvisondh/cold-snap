import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { practice, RankedError, type Play, type Round } from "../../ranked";
import { fiveDoors, type Asking, type Stage } from "./doors";
import { PAST } from "./past.testkit";

beforeEach(() => vi.useFakeTimers({ now: 0 }));
afterEach(() => vi.useRealTimers());

/** Somebody at the screen: what they see, and what they can press. */
function screen() {
  const seen = { door: 0, question: "", remark: null as string | null, note: "", left: 1, hint: false, text: "", marked: 0, over: null as Round | null, trouble: "", result: null as Round["doors"][number] | null, refused: false, late: false, said: [] as string[] };
  let press!: Parameters<Stage["asking"]>[2], next!: () => void, mean: Parameters<Asking["note"]>[1];
  const stage: Stage = {
    asking(door, _, presses) {
      Object.assign(seen, { door: door.door, question: "", note: "", left: 1, hint: false, text: "", result: null });
      press = presses;
      return { question: (text, remark) => { Object.assign(seen, { question: text, remark }); }, note: (text, back) => { seen.note = text; mean = back; }, left: (share) => { seen.left = share; }, hint: (ready) => { seen.hint = ready; }, typed: () => seen.text, mark: () => { seen.marked++; } };
    },
    result(door, _, on, refused, late) { Object.assign(seen, { result: door, refused, late }); next = on; },
    over(round) { seen.over = round; }, trouble(code) { seen.trouble = code; }, say(text) { seen.said.push(text); },
  };
  const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
  const type = async (text: string) => { seen.text = text; press.answer(text); await wait(0); };
  return { seen, stage, wait, type, press: () => press, next: async () => { next(); await wait(0); }, mean: () => mean! };
}
async function begin(clock = true, change: (play: Play) => Partial<Play> = () => ({})) {
  const me = screen(), real = practice(PAST, clock), play = { ...real, ...change(real) }, game = fiveDoors(play, me.stage);
  game.go(await play.round());
  await me.wait(0);
  return { ...me, game, play };
}

test("six doors, one after the other, and the end after the last", async () => {
  const me = await begin();
  for (let door = 1; door <= 6; door++) {
    expect(me.seen).toMatchObject({ door, question: PAST.doors[door - 1]!.question, remark: PAST.doors[door - 1]!.remark });
    await me.type(PAST.doors[door - 1]!.answers[0]!.names[0]!);
    expect(me.seen.result).toMatchObject({ door, state: "fits", answer: PAST.doors[door - 1]!.answers[0]!.names[0] });
    await me.next();
  }
  expect(me.seen.over).toMatchObject({ finished: true });
});

test("a wrong answer costs only time, and an offer is taken with yes, with return or not at all", async () => {
  const me = await begin();
  await me.type("Easter");
  expect(me.seen.note).toBe("“Easter” is not on our list. Try another.");
  await me.type("Febuary");
  expect(me.seen.note).toBe("Do you mean February?");
  me.mean().no();
  expect(me.seen.note).toBe("Try another.");
  await me.type("Febuary");
  await me.type("Febuary");
  expect(me.seen.result).toMatchObject({ answer: "February", gem: true });
  expect(me.seen.refused).toBe(true);
});

test("a yes or a no goes to the server, which knows what it offered", async () => {
  const sent: unknown[] = [];
  const me = await begin(true, (play) => ({
    answer: (door, text) => { sent.push(text); return play.answer(door, text); },
    mean: (door, yes) => { sent.push(yes); return play.mean(door, yes); },
  }));
  await me.type("one february morning");
  expect(me.seen).toMatchObject({ note: "Do you mean February?", result: null, refused: false });
  me.mean().no();
  expect(me.seen.note).toBe("Try another.");
  await me.wait(0);
  // Asked once: from now on the same words are only not on the list.
  await me.type("one february morning");
  expect(me.seen.note).toBe("“one february morning” is not on our list. Try another.");
  // Another text instead of yes or no needs no answer to the question.
  await me.type("Febuary");
  await me.type("Marhc");
  expect(me.seen.note).toBe("Do you mean March?");
  me.mean().yes();
  await me.wait(0);
  expect(me.seen).toMatchObject({ result: { answer: "March" }, refused: true });
  expect(sent).toEqual(["one february morning", false, "one february morning", "Febuary", "Marhc", true]);
});

test("while the question stands there is no hint, and an answer that comes late leaves the next word alone", async () => {
  const me = await begin(false, (play) => ({ mean: async (door, yes) => { await new Promise((r) => setTimeout(r, 900)); return play.mean(door, yes); } }));
  await me.wait(21_000);
  expect(me.seen.hint).toBe(true);
  await me.type("Febuary");
  await me.wait(300);
  expect(me.seen.hint).toBe(false);
  me.press().hint();
  await me.wait(0);
  expect(me.seen.note).toBe("Do you mean February?");
  me.mean().no();
  const { marked } = me.seen;
  me.seen.text = "Ju";
  await me.wait(1200);
  expect(me.seen).toMatchObject({ note: "Try another.", marked, hint: true });
});

test("the clock waits three seconds, runs forty, takes what stands in the field, and then the door is over", async () => {
  const me = await begin();
  await me.wait(2800);
  expect(me.seen.left).toBe(1);
  await me.wait(20_200);
  expect(me.seen.left).toBeCloseTo(0.5, 1);
  expect(me.seen.hint).toBe(true);
  me.press().hint();
  await me.wait(0);
  expect(me.seen.note).toContain("with J");
  me.seen.text = "June";
  await me.wait(20_400);
  expect(me.seen.result).toMatchObject({ answer: "June", state: "fits" });
  await me.next();
  await me.wait(43_400);
  expect(me.seen.result).toMatchObject({ door: 2, state: "nothing", points: 0 });
  expect(me.seen.said.filter((s) => s === "Ten seconds left")).toHaveLength(2);
});

test("an offer in the last second may still be taken", async () => {
  const me = await begin();
  me.seen.text = "Febuary";
  await me.wait(43_400);
  expect(me.seen.note).toBe("Do you mean February?");
  await me.wait(2000);
  me.mean().yes();
  await me.wait(0);
  expect(me.seen.result).toMatchObject({ answer: "February" });
});

test("without the clock nothing runs out, and there is a way on", async () => {
  const me = await begin(false);
  await me.wait(3_600_000);
  expect(me.seen).toMatchObject({ left: 1, result: null });
  me.press().pass();
  await me.wait(0);
  expect(me.seen.result).toMatchObject({ state: "nothing" });
});

test("a lost connection is told, tried again, and the same words are not sent twice for nothing", async () => {
  let down = 2;
  const sent: string[] = [];
  const me = await begin(true, (play) => ({ answer: async (door, text) => { sent.push(text); if (down-- > 0) throw new RankedError("offline"); return play.answer(door, text); } }));
  await me.type("March");
  expect(me.seen.note).toBe("No connection. Trying again.");
  await me.wait(3100);
  expect(sent).toEqual(["March", "March", "March"]);
  expect(me.seen.result).toMatchObject({ answer: "March" });
});

test("a yes that gets lost on the way is sent again, and counts once", async () => {
  let lost = 1;
  const me = await begin(true, (play) => ({ mean: async (door, yes) => { const reply = await play.mean(door, yes); if (lost-- > 0) throw new RankedError("offline"); return reply; } }));
  await me.type("Febuary");
  me.mean().yes();
  await me.wait(0);
  expect(me.seen).toMatchObject({ note: "No connection. Trying again.", result: null });
  await me.wait(1600);
  expect(me.seen.result).toMatchObject({ answer: "February", gem: true });
});

test("a door that was left goes on where its clock is, and nothing late comes back", async () => {
  const me = await begin();
  await me.wait(10_000);
  me.game.leave();
  me.seen.question = "";
  await me.wait(5000);
  me.game.go(await me.play.round());
  await me.wait(0);
  expect(me.seen).toMatchObject({ door: 1, question: PAST.doors[0]!.question });
  expect(me.seen.left).toBeCloseTo(0.7, 1);
});

test("what no waiting helps against ends the round on the screen", async () => {
  const me = await begin(true, () => ({ answer: async () => { throw new RankedError("closed"); } }));
  await me.type("March");
  expect(me.seen.trouble).toBe("closed");
});

test("whoever walked away from a door first hears how it went", async () => {
  const me = await begin();
  me.game.leave();
  await me.wait(60_000);
  me.game.go(await me.play.round(), 1);
  expect(me.seen).toMatchObject({ late: true, result: { door: 1, state: "nothing" } });
  await me.next();
  expect(me.seen).toMatchObject({ door: 2, result: null });
  // Back in time, the same question goes on.
  me.game.leave();
  me.game.go(await me.play.round(), 2);
  await me.wait(0);
  expect(me.seen).toMatchObject({ door: 2, result: null, question: PAST.doors[1]!.question });
});
