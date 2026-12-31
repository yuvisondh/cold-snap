import { beforeAll, expect, test, vi } from "vitest";
import { practice, type Board, type DayBoard, type Round, type Today } from "../../ranked";
import { h } from "../dom";
import { givenOf } from "./evening";
import type { Left } from "./doors";
import { at, LEVELS, planFor } from "./reveal/timeline";
import { look, pressed } from "../page.testkit";
import * as faces from "./faces";
import { PAST } from "./past.testkit";

beforeAll(async () => (await import("../page.testkit")).fakePage());
const none = () => {};
const today = (change: Partial<Today> = {}): Today => ({ day: "2027-01-15", types: PAST.doors.map((d) => d.type), closes: 5 * 3_600_000, next: null, me: null, round: null, before: null, week: null, term: null, ...change });
const lobby = (change?: Partial<Today>, noClock = false) => faces.lobby({ today: today(change), noClock, play: none, past: none, board: none, rules: none });
const rules = (change?: Partial<Today>) => faces.rules({ today: today(change), noClock: false, clock: none, past: none, before: none, leave: none, back: none });
const ending = (round: Round, past: boolean, now = round.day) => faces.ending(round, past, [], now).body;
type Door = Round["doors"][number];
/** What stands there when the last word of an answer is out. */
function reveal(door: Door, round: Round): HTMLElement {
  const plan = planFor(givenOf(door), true), part = faces.revealed(door, round, plan, none);
  part.set(at(plan, Infinity));
  return part.body;
}
const missed = (door: Door, round: Round, how: Partial<Left> = {}) => faces.nothing(door, round, none, { refused: false, late: false, skipped: false, ...how }).textContent!;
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
});

test("the way in says the rule and little more", () => {
  expect(look(lobby()).words.length).toBeLessThanOrEqual(35);
  expect(look(lobby()).controls).toBe(3);
  expect(lobby().textContent).toContain("40 seconds each.");
  expect(lobby({}, true).textContent).toContain("Take your time.");
  expect(look(lobby({ types: null, next: 3 * 86_400_000 })).words.join(" ")).toContain("The next one starts in days");
});

test("how to play is three sentences and the five levels by name", () => {
  const text = rules().textContent!;
  for (const { name } of LEVELS) expect(text).toContain(name);
  for (const range of ["10 to 29", "30 to 49", "50 to 79", "80 to 90", "100"]) expect(text).toContain(range);
  // What we keep is there, and folded away.
  for (const line of faces.KEEP) expect(text).toContain(line);
  expect(look(h("div", {}, ...faces.KEEP.map((line) => h("p", {}, line)))).words.length).toBeLessThanOrEqual(75);
});

test("at a question there is one field, and only the sun counts down", async () => {
  const round = await practice(PAST, true).open(1), { body, asking } = faces.asking(round.doors[0]!, round, { answer: none, hint: none, pass: none });
  asking.question("Name a zqthing", null);
  expect(body.textContent).toContain("Name a zqthing");
  expect(body.textContent).not.toMatch(/Hint|Skip/);
  asking.hint(true);
  expect(body.textContent).toContain("Hint");
  asking.clock(40);
  asking.clock(9.2);
  const sun = (body as unknown as { children: { textContent: string; dataset: Record<string, string>; getAttribute(name: string): string }[] }).children.at(-1)!;
  expect([sun.textContent, sun.dataset.late, sun.getAttribute("aria-hidden")]).toEqual(["10seconds", "ten", "true"]);
  expect(look(body).controls).toBeLessThanOrEqual(4);
});

test("skip comes after a while and asks once more, and a note goes away again", async () => {
  vi.useFakeTimers();
  try {
    const pass = vi.fn(), round = await practice(PAST, true).open(1), { body, asking } = faces.asking(round.doors[0]!, round, { answer: none, hint: none, pass });
    asking.question("Name a zqthing", null);
    expect(body.textContent).not.toContain("Skip");
    vi.advanceTimersByTime(5000);
    pressed(body, "Skip");
    expect(pass).not.toHaveBeenCalled();
    pressed(body, "Skip this one?");
    expect(pass).toHaveBeenCalledTimes(1);
    asking.note("Try another.");
    expect(body.textContent).toContain("Try another.");
    expect(body.textContent).not.toContain("Skip");
    vi.advanceTimersByTime(4000);
    expect(body.textContent).not.toContain("Try another.");
    asking.letter("Z");
    expect(body.textContent).toContain("Many begin with Z.");
    // A lost connection stays until it is back.
    asking.waits("No connection. Trying again.");
    vi.advanceTimersByTime(20_000);
    expect(body.textContent).toContain("No connection.");
    asking.waits("");
    expect(body.textContent).toContain("Many begin with Z.");
  } finally { vi.useRealTimers(); }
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
  const line = body.children[0]!.children[2] as HTMLElement;
  asking.question("Name a zqthing", "Zqsmall ones count too.");
  expect([line.textContent, line.hidden]).toEqual(["Zqsmall ones count too.", false]);
  asking.question("Name a zqthing", null);
  expect([line.textContent, line.hidden]).toEqual(["", true]);
});

test("a finished round shows every question, and a past one what was hidden", async () => {
  const round = await played((door) => (door === 2 ? null : PAST.doors[door - 1]!.answers[0]!.names[0]!));
  const text = ending(round, true).textContent!;
  expect(text).toContain("No answer");
  expect(text).toMatch(/The gem: .+/);
  // Nobody has played the made-up round, so there is no place in it.
  expect(text).toContain("This round was for practice.");
  const open = { ...round, final: false, doors: round.doors.map((d) => ({ ...d, after: null })) };
  expect(ending(open, false).textContent).toContain("Final at nine tomorrow.");
  // After midnight it is the same morning.
  expect(ending(open, false, "2099-01-01").textContent).toContain("Final at nine.");
  expect(ending(open, true).textContent).not.toContain("Final at nine");
  // On the day itself nothing here helps the next player.
  expect(ending(open, false).textContent).not.toMatch(/The gem:|Just above:/);
  // Few words: the number, the place and one line. What a night brings stands in How to play.
  expect((ending(open, false) as unknown as { children: { children: unknown[] }[] }).children[0]!.children).toHaveLength(5);
  expect(faces.KEEP.join(" ")).toMatch(/hidden gems you missed.*a person reads what was not on our list/);
});

test("a sixth answer that is worth less than the others says so, there and at the end", async () => {
  // The best answer of each list, but the most common one at the last door.
  const worth = (door: number, by: 1 | -1) => PAST.doors[door - 1]!.answers.toSorted((a, b) => by * (b.points - a.points))[0]!.names[0]!;
  const round = await played((door) => worth(door, door === 6 ? -1 : 1)), says = "Not among your best five.";
  expect(round.doors.map(({ counts }) => counts)).toEqual([true, true, true, true, true, false]);
  expect(reveal(round.doors[5]!, round).textContent).toContain(says);
  expect(reveal(round.doors[4]!, round).textContent).not.toContain(says);
  expect(ending(round, true).textContent!.split(says)).toHaveLength(2);
  // A door without an answer has nothing that could count.
  expect(ending(await played((door) => (door === 6 ? null : worth(door, 1))), true).textContent).not.toContain(says);
});

test("the board is asked about once, with two equal answers, and then it says what was chosen", () => {
  const ask = faces.showMe({ name: "Quiet Otter 42", show: null }, none);
  expect((ask as unknown as { children: { children: { className: string }[] }[] }).children[1]!.children.map((b) => b.className)).toEqual(["press second", "press second"]);
  expect(ask.textContent).toContain("You are Quiet Otter 42. Show the name on the board?");
  expect(faces.showMe({ name: "Quiet Otter 42", show: true }, none).textContent).toBe("On the board you are Quiet Otter 42.");
  expect(faces.showMe({ name: "Quiet Otter 42", show: false }, none).textContent).toBe("On the board you are Somebody. Your name is Quiet Otter 42.");
});

test("the question about the name stands on the board, after a round and never before", async () => {
  const round = { ...(await played(() => null)), finished: true }, me = { name: "Quiet Otter 42", show: null };
  const page = (mine: Partial<Today>) => faces.board({ version: 1, next: 0, today: null, before: null, week: null, term: null }, "2027-01-15", { me, round: null, before: null, week: null, term: null, ...mine }, none, none).textContent!;
  expect(page({ round })).toContain("Show the name on the board?");
  expect(page({ round })).not.toContain("Back");
  expect(page({})).not.toContain("Show the name");
  expect(page({})).toContain("Back");
  expect(ending({ ...round, final: false }, false).textContent).not.toContain("Quiet Otter");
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
  expect(missed(round.doors[1]!, round)).toMatch(/Our question was wrong.*It counts for nobody\./);
  expect(faces.missed(round.doors[1]!, round)).toBe("Our question was wrong. It counts for nobody.");
  expect(ending(round, true).textContent).toContain("Our question was wrong");
  expect(shown({ today: { ...DAY, out: [PAST.doors[1]!.type] } })).toContain(`Our question on ${PAST.doors[1]!.type} was wrong. It counts for nobody.`);
  const allOut = { ...round, doors: round.doors.map((door) => ({ ...door, state: "out" as const })) };
  expect(ending(allOut, false).textContent).toContain("This day did not count.");
  expect(ending(allOut, false).textContent).not.toContain("Final at nine");
});

test("before the first answer of a day the last round stands on the board, under its own day", () => {
  const before = { ...DAY, day: "2027-01-11", final: true, nobody: [] };
  const text = shown({ today: { ...DAY, players: 0, lines: [] }, before });
  expect(text).toMatch(/Nobody yet\.Monday2 played/);
  expect(text).not.toContain("Yesterday");
  expect(shown({ today: { ...DAY, players: 0, lines: [], out: PAST.doors.map((door) => door.type) }, before })).toContain("This day did not count.");
});

test("the board shows the first eight and one's own line, and all of it after one press", () => {
  const lines = Array.from({ length: 12 }, (_, i) => ({ place: i + 1, name: `Zq Otter ${"ABCDEFGHIJKL"[i]}`, points: 300 - i })), noClock = [{ place: 1, name: "Zq Lynx A", points: 200 }, { place: 2, name: "Zq Lynx B", points: 100 }];
  const page = (name: string, day: Partial<DayBoard> = {}, nobody?: string[]) => faces.board(
    { version: 1, next: 540_000, today: nobody ? null : { ...DAY, lines, noClock, ...day }, before: nobody ? { ...DAY, ...day, day: "2027-01-14", final: true, nobody } : null, week: null, term: null },
    "2027-01-15", { me: { name, show: true }, round: null, before: null, week: null, term: null }, none);
  const names = (part: HTMLElement) => part.textContent!.match(/Zq [A-Z][a-z]+ [A-L]( \(you\))?/g);
  const first = [..."ABCDEFGH"].map((n) => `Zq Otter ${n}`), late = page("Zq Otter K");
  expect(names(late)).toEqual([...first, "Zq Otter K (you)"]);
  expect(late.textContent).not.toContain("Without the clock");
  expect(names(page("Zq Otter B"))).toEqual(first.map((name, i) => (i === 1 ? `${name} (you)` : name)));
  // Somebody without the clock finds their own list first.
  expect(names(page("Zq Lynx B"))).toEqual(["Zq Lynx A", "Zq Lynx B (you)"]);
  pressed(late, "Show all");
  expect(names(late)).toHaveLength(14);
  for (const part of ["Without the clock", "New in 9 min."]) expect(late.textContent).toContain(part);
  expect(late.textContent).not.toContain("Show all");
  // Where nothing is missing, there is nothing to press.
  expect(page("Zq Otter B", { lines: lines.slice(0, 5), noClock: [] }).textContent).not.toContain("Show all");
  const missed = page("Zq Otter B", { lines: lines.slice(0, 5), noClock: [] }, ["zqgem"]);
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

test("the points over the board are the ones in the board, also when they have moved since", () => {
  const round = { day: "2027-01-15", points: 97, place: { place: 2, players: 2 }, together: { found: 1, of: 3 } } as Today["round"];
  const text = shown({ today: DAY }, { me: { name: "Glowing Turtle 4", show: false }, round });
  expect(text).toContain("You are 2nd of 2 with 120.");
  expect(text).toContain("Glowing Turtle 4 (you)120");
});

test("few players make points an estimate, and what was refused is read by a person", async () => {
  const round = await played((n) => (n === 1 ? PAST.doors[0]!.answers[0]!.names[0]! : null)), door = { ...round.doors[0]!, players: 22 }, none = round.doors[1]!;
  expect(reveal(door, round).textContent).toContain("Estimated.");
  expect(reveal({ ...door, players: 50 }, round).textContent).not.toContain("Estimated");
  expect(reveal({ ...door, aiIdea: true }, round).textContent).toContain("An AI says it too, so it stops at 50.");
  expect(reveal(door, round).textContent).not.toContain("An AI");
  expect(reveal({ ...door, answer: "zqwasp nest" }, round).textContent).toContain("Zqwasp nest");
  expect(missed(none, { ...round, final: false }, { refused: true })).toContain("A person reads tonight");
  // Nobody reads what is typed into a round of long ago.
  expect(missed(none, round, { refused: true })).not.toContain("A person reads");
  expect([missed(none, round, { late: true }), missed(none, round, { skipped: true }), missed(none, round)].map((text) => text.match(/The time ran out|Skipped|The sun was faster/)?.[0])).toEqual(["The time ran out", "Skipped", "The sun was faster"]);
});

test("what a missed question costs is true for the first one and for every later one", async () => {
  const round = await played(() => null), after = (gone: number) => faces.costs({ ...round, doors: round.doors.map((door, i) => ({ ...door, state: i < gone ? "nothing" as const : "closed" as const })) });
  expect([1, 2, 3, 5, 6].map(after)).toEqual([
    "One of six may go wrong. Your best five count.", "Now four answers can count, not five.", "Now three answers can count, not five.", "Now one answer can count, not five.", "No answer counts in this round.",
  ]);
});

test("while people still play, a question without an answer gives nothing away", async () => {
  const round = await played((n) => (n === 1 ? PAST.doors[0]!.answers[0]!.names[0]! : null)), names = PAST.doors[1]!.answers.flatMap((answer) => answer.names);
  for (const how of [{}, { skipped: true }, { late: true }, { refused: true }]) {
    const text = missed(round.doors[1]!, { ...round, final: false }, how);
    expect(text).not.toContain("Many said");
    for (const name of names) expect(text.toLowerCase()).not.toContain(name.toLowerCase());
  }
});

test("after today's round the way in leads to it, and everything else stays in reach", async () => {
  const round = { ...(await played(() => null)), finished: true }, me = { name: "Glowing Turtle 4", show: true };
  const text = lobby({ round, me }).textContent! + rules({ round, me }).textContent!;
  for (const part of ["Your round", "Try the last round", "Board", "How to play", "You are Glowing Turtle 4.", "Forget me"]) expect(text).toContain(part);
  expect(text).not.toContain("Start");
});

test("whoever finished after the board was made does not get somebody else's line", () => {
  const round = { day: "2027-01-15", points: 120, place: { place: 2, players: 3 }, together: null } as Today["round"];
  const text = shown({ today: DAY, next: 540_000 }, { me: { name: "Glowing Turtle 4", show: true }, round });
  expect(text).toContain("Somebody120");
  expect(text).not.toContain("(you)");
  expect(text).toContain("You are 2nd of 3 with 120. The board shows it in 9 min.");
});
