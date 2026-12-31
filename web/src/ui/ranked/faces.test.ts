import { beforeAll, expect, test, vi } from "vitest";
import { practice, type Board, type DayBoard, type Round, type Today } from "../../ranked";
import { h } from "../dom";
import { look, pressed } from "../page.testkit";
import * as faces from "./faces";
import { PAST } from "./past.testkit";

beforeAll(async () => (await import("../page.testkit")).fakePage());
const none = () => {};
const today = (change: Partial<Today> = {}): Today => ({ day: "2027-01-15", types: PAST.doors.map((d) => d.type), closes: 5 * 3_600_000, next: null, me: null, round: null, before: null, week: null, term: null, ...change });
const lobby = (change?: Partial<Today>) => faces.lobby({ today: today(change), noClock: false, clock: none, play: none, past: none, board: none, before: none, leave: none });
async function played(answer: (door: number) => string | null): Promise<Round> {
  let now = 0;
  const play = practice(PAST, true, () => now);
  for (let door = 1; door <= 6; door++) {
    await play.open(door);
    now += 9000;
    const text = answer(door);
    await (text ? play.answer(door, text) : play.pass(door));
  }
  return play.round();
}

test("how long until something, and who came where", () => {
  expect([40_000, 3_500_000, 3_700_000, 5 * 3_600_000, 26 * 3_600_000, 70 * 3_600_000].map(faces.until)).toEqual(["in 1 min", "in 58 min", "in 1 hour", "in 5 hours", "tomorrow", "in 3 days"]);
  expect([1, 2, 3, 4, 11, 12, 13, 21, 102, 111].map(faces.nth)).toEqual(["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "102nd", "111th"]);
  expect([faces.company(0, false), faces.company(1, false), faces.company(2, true)]).toEqual(["Nobody else so far.", "You and 1 other so far.", "You and 2 others."]);
});

test("the way in says the rule and little more", () => {
  const kept = look(faces.KEEP.map((text) => h("p", {}, text)).reduce((all, p) => (all.append(p), all), h("div", {}))).words.length;
  // What stands there at once, and what one press on "More" adds.
  expect(look(lobby()).words.length - kept).toBeLessThanOrEqual(50);
  const first = (lobby() as unknown as { children: { tagName: string }[] }).children.filter(({ tagName }) => tagName !== "details");
  expect(first.reduce((sum, part) => sum + look(part).controls, 0)).toBe(2);
  expect(kept).toBeLessThanOrEqual(45);
  expect(look(lobby({ types: null, next: 3 * 86_400_000 })).words.join(" ")).toContain("The next one starts in days");
});

test("at a door there is one field, and nothing that counts down in words", async () => {
  const round = await practice(PAST, true).open(1), { body, asking } = faces.asking(round.doors[0]!, round, { answer: none, hint: none, pass: none });
  asking.question("Name a zqthing", null);
  expect(body.textContent).toContain("Name a zqthingHint");
  asking.question("Name a zqthing", "Small zqthings count too.");
  expect(body.textContent).toContain("Name a zqthingSmall zqthings count too.");
  expect(look(body).controls).toBeLessThanOrEqual(4);
  expect(look(body).words.join(" ")).not.toMatch(/second|hurry|left/i);
});

test("while something is asked back, there are the field, yes and no, and nothing else", async () => {
  const round = await practice(PAST, true).open(1), { body, asking } = faces.asking(round.doors[0]!, round, { answer: none, hint: none, pass: none });
  asking.note("Do you mean zqlamp?", { yes: none, no: none });
  expect(body.textContent).toContain("Do you mean zqlamp?YesNo");
  expect(body.dataset.asks).toBe("true"); // hides Hint and Skip
  asking.note("Try another.");
  expect(body.textContent).not.toContain("Yes");
  expect(body.dataset.asks).toBe("false");
});

test("what counts stands under the question, and without it nothing keeps its place", async () => {
  const round = await practice(PAST, true).open(1), { body, asking } = faces.asking(round.doors[0]!, round, { answer: none, hint: none, pass: none });
  const line = body.children[1]!.children[1] as HTMLElement;
  asking.question("Name a zqthing", "Zqsmall ones count too.");
  expect([line.textContent, line.hidden]).toEqual(["Zqsmall ones count too.", false]);
  asking.question("Name a zqthing", null);
  expect([line.textContent, line.hidden]).toEqual(["", true]);
});

test("a finished round shows every door, and a past one what was hidden", async () => {
  const round = await played((door) => (door === 2 ? null : PAST.doors[door - 1]!.answers[0]!.names[0]!));
  const text = faces.ending(round, true).textContent!;
  expect(text).toContain("No answer");
  expect(text).toMatch(/The hidden gem was .+\./);
  expect(text).not.toContain("Nobody found it");
  expect(text).toContain("The campus found");
  // Nobody has played the made-up round, so there is no place in it.
  expect(text).toContain("This round was for practice.");
  expect(faces.ending({ ...round, final: false, doors: round.doors.map((d) => ({ ...d, after: null })) }, false).textContent).toContain("you see the hidden gems you missed");
});

test("a sixth answer that is worth less than the others says so, there and at the end", async () => {
  // The best answer of each list, but the most common one at the last door.
  const worth = (door: number, by: 1 | -1) => PAST.doors[door - 1]!.answers.toSorted((a, b) => by * (b.points - a.points))[0]!.names[0]!;
  const round = await played((door) => worth(door, door === 6 ? -1 : 1)), says = "Not among your best five.";
  expect(round.doors.map(({ counts }) => counts)).toEqual([true, true, true, true, true, false]);
  expect(faces.result(round.doors[5]!, round, none).textContent).toContain(says);
  expect(faces.result(round.doors[4]!, round, none).textContent).not.toContain(says);
  expect(faces.ending(round, true).textContent!.split(says)).toHaveLength(2);
  // A door without an answer has nothing that could count.
  expect(faces.ending(await played((door) => (door === 6 ? null : worth(door, 1))), true).textContent).not.toContain(says);
});

test("the board is asked about once, with two equal answers, and then it says what was chosen", () => {
  const ask = faces.showMe({ name: "Quiet Otter 42", show: null }, none);
  expect((ask as unknown as { children: { children: { className: string }[] }[] }).children[1]!.children.map((b) => b.className)).toEqual(["side", "side"]);
  expect(ask.textContent).toContain("You are Quiet Otter 42. Show the name on the board?");
  expect(faces.showMe({ name: "Quiet Otter 42", show: true }, none).textContent).toBe("On the board you are Quiet Otter 42.");
  expect(faces.showMe({ name: "Quiet Otter 42", show: false }, none).textContent).toBe("On the board you are Somebody. Your name is Quiet Otter 42.");
});

const DAY: DayBoard = { day: "2027-01-15", players: 2, noClock: [], out: [], together: { found: 3, of: 9, doors: PAST.doors.map(({ type }) => ({ type, found: 0, of: 1 })) }, lines: [{ place: 1, name: "Quiet Otter 42", points: 300 }, { place: 2, name: null, points: 120 }] };
const ME = { name: "Quiet Otter 42", show: true } as Today["me"];
const shown = (change: Partial<Board>, mine: Partial<Today> = {}) =>
  faces.board({ version: 1, next: 0, today: null, before: null, week: null, term: null, ...change }, "2027-01-15", { me: ME, round: null, before: null, week: null, term: null, ...mine }, vi.fn()).textContent!;

test("a day has the name people use for it", () => {
  expect(["2027-01-14", "2027-01-11", "2027-01-08", "2026-12-18"].map((day) => faces.dayName(day, "2027-01-15"))).toEqual(["Yesterday", "Monday", "January 8", "December 18"]);
});

test("a question that was wrong says so, at its door, in the round and on the board", async () => {
  const past = { ...PAST, doors: PAST.doors.map((door, i) => (i === 1 ? { ...door, out: true, answers: [] } : door)) };
  const play = practice(past, false);
  for (const door of [1, 3, 4, 5, 6]) { await play.open(door); await play.pass(door); }
  const round = await play.round();
  expect(round.finished).toBe(true);
  expect(faces.result(round.doors[1]!, round, none).textContent).toMatch(/Our question was wrong.*It counts for nobody\./);
  expect(faces.told(round.doors[1]!, true)).toBe("Our question was wrong. It counts for nobody.");
  expect(faces.ending(round, true).textContent).toContain("Our question was wrong");
  expect(shown({ today: { ...DAY, out: [PAST.doors[1]!.type] } })).toContain(`Our question on ${PAST.doors[1]!.type} was wrong. It counts for nobody.`);
  const allOut = { ...round, doors: round.doors.map((door) => ({ ...door, state: "out" as const })) };
  expect(faces.ending(allOut, false).textContent).toContain("This day did not count.");
  expect(faces.ending(allOut, false).textContent).not.toContain("The campus found");
});

test("before the first answer of a day the last round stands on the board, under its own day", () => {
  const before = { ...DAY, day: "2027-01-11", final: true, nobody: [] };
  const text = shown({ today: { ...DAY, players: 0, lines: [] }, before });
  expect(text).toMatch(/Nobody yet\.Monday2 played/);
  expect(text).not.toContain("Yesterday");
  expect(shown({ today: { ...DAY, players: 0, lines: [], out: PAST.doors.map((door) => door.type) }, before })).toContain("This day did not count.");
});

test("the board shows the first five and one's own line, and all of it after one press", () => {
  const lines = Array.from({ length: 9 }, (_, i) => ({ place: i + 1, name: `Zq Otter ${i + 1}`, points: 300 - i })), noClock = [{ place: 1, name: "Zq Lynx 1", points: 200 }, { place: 2, name: "Zq Lynx 2", points: 100 }];
  const page = (name: string, day: Partial<DayBoard> = {}, nobody?: string[]) => faces.board(
    { version: 1, next: 540_000, today: nobody ? null : { ...DAY, lines, noClock, ...day }, before: nobody ? { ...DAY, ...day, day: "2027-01-14", final: true, nobody } : null, week: null, term: null },
    "2027-01-15", { me: { name, show: true }, round: null, before: null, week: null, term: null }, none);
  const names = (part: HTMLElement) => part.textContent!.match(/Zq \w+ \d( \(you\))?/g);
  const five = [1, 2, 3, 4, 5].map((n) => `Zq Otter ${n}`), eighth = page("Zq Otter 8");
  expect(names(eighth)).toEqual([...five, "Zq Otter 8 (you)"]);
  expect(eighth.textContent).not.toContain("Without the clock");
  expect(names(page("Zq Otter 2"))).toEqual(five.map((name, i) => (i === 1 ? `${name} (you)` : name)));
  // Somebody without the clock finds their own list first.
  expect(names(page("Zq Lynx 2"))).toEqual(["Zq Lynx 1", "Zq Lynx 2 (you)"]);
  pressed(eighth, "Show all");
  expect(names(eighth)).toHaveLength(11);
  for (const part of ["Without the clock", "New in 9 min."]) expect(eighth.textContent).toContain(part);
  expect(eighth.textContent).not.toContain("Show all");
  // Where nothing is missing, there is nothing to press.
  expect(page("Zq Otter 2", { lines: lines.slice(0, 5), noClock: [] }).textContent).not.toContain("Show all");
  const missed = page("Zq Otter 2", { lines: lines.slice(0, 5), noClock: [] }, ["zqgem"]);
  expect(missed.textContent).not.toContain("zqgem");
  pressed(missed, "Show all");
  expect(missed.textContent).toContain("Nobody foundzqgem");
});

test("the board has a place for people who did not ask to be shown", () => {
  const text = shown({ today: DAY });
  expect(text).toContain("Quiet Otter 42 (you)300");
  expect(text).toContain("Somebody120");
});

test("one's own line has one's own name before the board is made again", () => {
  const round = { day: "2027-01-15", points: 120, place: { place: 2, players: 2 }, together: { found: 1, of: 3 } } as Today["round"];
  const text = shown({ today: DAY, next: 540_000 }, { me: { name: "Glowing Turtle 4", show: true }, round });
  expect(text).toContain("Glowing Turtle 4 (you)120");
  // It stands above the list, in view without scrolling.
  expect(text.indexOf("You are 2nd of 2 with 120.")).toBeLessThan(text.indexOf("2 played."));
  expect(text).toContain("You are 2nd of 2 with 120.");
  expect(text).not.toContain("Somebody");
  expect(text).toContain("New in 9 min.");
});

test("few players make points an estimate, and what was refused is read by a person", async () => {
  const round = await played((n) => (n === 1 ? PAST.doors[0]!.answers[0]!.names[0]! : null)), door = { ...round.doors[0]!, players: 22 };
  expect(faces.result(door, round, none).textContent).toContain("Estimated, because fewer than 50 have played.");
  expect(faces.result({ ...door, players: 50 }, round, none).textContent).not.toContain("Estimated");
  expect(faces.result(door, { ...round, final: false }, none, true).textContent).toContain("A person reads tonight");
  expect(faces.result({ ...door, aiIdea: true }, round, none).textContent).toContain("An AI says this too, so 50 at most.");
  expect(faces.result(door, round, none).textContent).not.toContain("An AI");
  expect(faces.result(round.doors[1]!, round, none, false, true).textContent).toContain("The time at door 2 ran out.");
  expect(faces.result({ ...door, answer: "wasp nest" }, round, none).textContent).toContain("Wasp nest. ");
  // Nobody reads what is typed into a round of long ago.
  expect(faces.result(door, round, none, true).textContent).not.toContain("A person reads");
});

test("after today's round the way in leads to it, and everything else stays in reach", async () => {
  const round = { ...(await played(() => null)), finished: true };
  const text = lobby({ round, me: { name: "Glowing Turtle 4", show: true } }).textContent!;
  for (const part of ["Your round", "Try the last round", "Board", "You are Glowing Turtle 4.", "Forget me"]) expect(text).toContain(part);
  expect(text).not.toContain("Play today");
});

test("whoever finished after the board was made does not get somebody else's line", () => {
  const round = { day: "2027-01-15", points: 120, place: { place: 2, players: 3 }, together: null } as Today["round"];
  const text = shown({ today: DAY, next: 540_000 }, { me: { name: "Glowing Turtle 4", show: true }, round });
  expect(text).toContain("Somebody120");
  expect(text).not.toContain("(you)");
  expect(text).toContain("You are 2nd of 3 with 120. The board shows it in 9 min.");
});
