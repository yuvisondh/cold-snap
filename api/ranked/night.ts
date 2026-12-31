/**
 * The owner's evening, in plain words: which answers were refused and should they count, then the next days. It only
 * asks; everything it does goes through days.ts. `npm run night` starts it.
 */
import { createInterface } from "node:readline/promises";
import { addDays, dayOf, finalAt, isDay, marker, type Day, type Question } from "../../web/src/ranked";
import { addPlan, answerOf, decide, doubts, finishDue, later, others, planAhead, refresh, runsDry, swap, takeOut, weekdays, wordsOf, type Verdict } from "./days";
import { DATABASE, FOLDER, hasLists, readApart, readLists } from "./local";
import { odd, type Odd } from "./odd";
import { sqliteStore } from "./sqlite";
import type { DayRow, Store } from "./store";

export interface Night {
  store: Store;
  lists: Question[];
  /** Numbers of lists that never share a day, at most one of a line. */
  apart?: number[][];
  now: number;
  say: (line: string) => void;
  ask: (line: string) => Promise<string>;
  /** Only this day, however long ago. */
  only?: Day;
}

/** How many weekdays are kept ready: two weeks, so that the owner can be away. */
const AHEAD = 10;
/** Typed texts are kept this many days. */
const TEXTS = 7;
/** More marks than this are only counted. */
const MARKS = 8;
const spoken = (day: Day): string => new Date(day).toLocaleDateString("en-CA", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const people = (n: number): string => (n === 1 ? "1 person" : `${n} people`);
const isYes = (typed: string): boolean => ["yes", "y"].includes(typed.trim().toLowerCase());

export async function night(evening: Night): Promise<void> {
  const { store, now, say, only } = evening;
  const today = dayOf(now);
  await finishDue(store, now);

  // Yesterday first: it closes at nine. Then today so far. Then older days, if texts from them still wait.
  const last = await store.dayBefore(today);
  const near: DayRow[] = [], older: DayRow[] = [];
  for (const day of only ? [only] : [last, today]) {
    const row = day && (await store.day(day));
    if (row) near.push(row);
  }
  if (only && !near.length) return say(`There was no round on ${spoken(only)}.`);
  for (let day = only ? null : last && (await store.dayBefore(last)); day && day >= addDays(today, -TEXTS - 1); day = await store.dayBefore(day)) {
    if ((await doubts(store, day)).length) older.push((await store.day(day))!);
  }

  for (const row of near) if (!(await answers(evening, row))) return only ? undefined : planDays(evening);
  for (const row of near) await marks(evening, row);
  await wrongQuestions(evening, near);
  for (const row of older) if (!(await answers(evening, row))) break;
  if (!only) await planDays(evening);
}

/** The refused answers of a day. False: the owner wants to stop. */
async function answers({ store, say, ask }: Night, { day, final }: DayRow): Promise<boolean> {
  const open = await doubts(store, day);
  const played = (await store.rounds(day)).length;
  say(`\n${spoken(day)}: ${people(played)} played, ${open.length} ${open.length === 1 ? "answer" : "answers"} to look at.`);
  if (!open.length) return true;
  say(final ? "This day is final, so its points stay. What you decide helps the list the next time." : `Whoever typed a good one gets the points. This day is final on ${spoken(dayOf(finalAt(day)))} at nine.`);
  say("Type yes, no, or = and an answer from the list if it is the same thing. Enter leaves it for later, stop ends the questions.");
  let door = -1;
  for (const doubt of open) {
    // Read again each time: the answer before may have changed the list.
    const question = (await store.day(day))!.questions[doubt.question]!;
    if (doubt.question !== door) {
      door = doubt.question;
      say(`\n${question.text}\n  counts: ${question.counts}${question.doubt ? `\n  if in doubt: ${question.doubt}` : ""}`);
    }
    const verdict = await verdictFor(question, `  "${plainText(doubt.text)}", ${people(doubt.times)}${doubt.note ? ` (${doubt.note})` : ""}: `, ask, say);
    if (verdict === "stop") { say("Stopped. The others wait."); return false; }
    if (verdict === null) continue;
    const paid = await decide(store, day, doubt, verdict);
    if (paid) say(`    ${people(paid)} got the points.`);
  }
  return true;
}

/** Unlikely entries, for the owner's eyes only. */
async function marks({ store, now, say }: Night, row: DayRow): Promise<void> {
  const found = await odd(store, row.day, now);
  if (!found.length) return;
  say(`\nUnusual on ${spoken(row.day)}. Only you see this, and nothing happens by itself:`);
  for (const mark of found.slice(0, MARKS)) say(`  ${inWords(mark, row)}`);
  if (found.length > MARKS) say(`  and ${found.length - MARKS} more.`);
}

function inWords(mark: Odd, { questions }: DayRow): string {
  switch (mark.kind) {
    case "fast": return `${mark.name} gave ${mark.doors} answers faster than a hand can type, "${mark.answer}" after ${mark.seconds.toFixed(1)} seconds.`;
    case "alike": return `${mark.names.slice(0, 4).join(", ")}${mark.names.length > 4 ? ` and ${mark.names.length - 4} more` : ""} gave the same ${mark.doors} answers within ${mark.minutes === 1 ? "a minute" : `${mark.minutes} minutes`}, too unlikely for strangers. Perhaps friends at one table.`;
    case "jump": return `${mark.name} has ${mark.points} points, never more than ${mark.best} in the 30 days before. Perhaps simply a good day.`;
    case "wave": return `${people(mark.people)} gave the rare answer "${mark.answer}" within an hour (${questions[mark.question]!.text}) Perhaps it went round in a chat, or we thought it rarer than it is.`;
  }
}

/** A question that was wrong is taken out, and everybody's day is counted again without it. */
async function wrongQuestions({ store, now, say, ask }: Night, near: DayRow[]): Promise<void> {
  const all = near.flatMap(({ day, questions }) => questions.map((question, q) => ({ day, question, q })));
  if (!all.length) return;
  say("\nWas one of these questions wrong?");
  for (const [i, { day, question, q }] of all.entries()) {
    if (q === 0) say(`  ${spoken(day)}`);
    say(`   ${String(i + 1).padStart(2)}  ${question.text}${question.out ? " (taken out)" : ""}`);
  }
  for (;;) {
    const typed = (await ask("Enter if all were right. A number takes that question out, or puts it back; all numbers of a day cancel it: ")).trim();
    if (!typed) return;
    const chosen = [...new Set(typed.split(/[\s,]+/))].map((number) => (/^\d+$/.test(number) ? all[Number(number) - 1] : undefined));
    if (chosen.includes(undefined)) { say("  Please type numbers from the list, with a space between them, or only Enter."); continue; }
    for (const { question } of chosen as typeof all) say(`  ${question.out ? "Counts again" : "Counts for nobody"}: ${question.text}`);
    if (!isYes(await ask("  Everybody's points of that day change at once, and the board says so. Sure? yes or no: "))) { say("  Nothing was changed."); continue; }
    for (const { day, question, q } of chosen as typeof all) {
      await takeOut(store, day, q, !question.out, now);
      say(question.out ? `  Back in: ${question.text}` : `  Taken out. Correct it in its file before it comes again: ${question.list}.txt`);
    }
    return;
  }
}

async function verdictFor(question: Question, line: string, ask: Night["ask"], say: Night["say"]): Promise<Verdict | null | "stop"> {
  for (;;) {
    const typed = (await ask(line)).trim();
    const word = typed.toLowerCase();
    if (!word) return null;
    if (word === "stop") return "stop";
    if (["yes", "y"].includes(word)) return "yes";
    if (["no", "n"].includes(word)) return "no";
    if (typed.startsWith("=")) {
      const { state, entry } = marker(question)(typed.slice(1));
      if (state === "right" && entry) {
        say(`    Counted as: ${wordsOf(answerOf(question, entry))}`);
        return { same: entry };
      }
      say("    That one is not on the list.");
    } else say("    Please type yes, no, = and a name, or only Enter.");
  }
}

async function planDays(evening: Night): Promise<void> {
  const { store, lists, apart, now, say, ask } = evening;
  const today = dayOf(now);
  await refresh(store, lists, today);
  const { plans, missing: without, broken } = await planAhead(store, lists, today, AHEAD, apart);
  const told = broken.join("\n  ");
  if (told !== ((await store.file("told")) ?? "")) {
    if (told) say(`\nThese words behind "day:" make no whole day, so their lists are mixed with all others:\n  ${told}`);
    await store.putFile("told", told);
  }
  for (const plan of plans) {
    if (plan.again.length) {
      say(`\n${spoken(plan.day)} would bring back ${plan.again.length === 1 ? "1 question" : `${plan.again.length} questions`} that everybody could read after their day:`);
      for (const { list, day } of plan.again) say(`  ${plan.questions.find((question) => question.list === list)!.text} (${spoken(day)})`);
      say("  Before they come again, each needs a new gem and new AI picks. Change them in their files first.");
      if (!isYes(await ask("  Plan this day now? yes or no: "))) continue;
    }
    await addPlan(store, plan);
  }
  await changeDays(evening, today);

  // How long the game runs by itself from here.
  const days = weekdays(today, AHEAD), empty: Day[] = [];
  for (const day of days) if (!(await store.day(day))) empty.push(day);
  const ready = empty.length ? days[days.indexOf(empty[0]!) - 1] : days.at(-1);
  if (ready) say(`\nA round opens by itself every weekday until ${spoken(ready)}. You can be away until then.`);
  if (empty.length) say(`${ready ? "" : "\n"}${empty.length} of the next ${AHEAD} weekdays ${empty.length === 1 ? "has" : "have"} no round yet, the first is ${spoken(empty[0]!)}.`);
  const dry = await runsDry(store, lists, today, apart);
  for (const { type, until, more } of dry) {
    say(`${type} ${until ? `lasts until ${spoken(until)}` : "has no list left"}, ${more} more ${more === 1 ? "list" : "lists"} needed for four weeks.`);
  }
  const barred = without.find((day) => dry.every(({ until }) => until && until >= day));
  if (barred) say(`The lists that are left for ${spoken(barred)} must not meet on one day. See not-together.txt.`);
  say("Done.");
}

/** The days ahead with their questions. Until somebody plays a day, a question can give way to another one, and a day can move back. */
async function changeDays(evening: Night, today: Day): Promise<void> {
  const { store, say, ask } = evening;
  const read = async (): Promise<DayRow[]> => {
    const rows: DayRow[] = [];
    for (const day of (await store.pending()).filter((day) => day >= today)) if (!(await store.rounds(day)).length) rows.push((await store.day(day))!);
    return rows;
  };
  const show = (rows: DayRow[], only = rows.map(({ day }) => day)) => {
    let number = 1;
    for (const [i, { day, questions }] of rows.entries()) {
      const first = number;
      number += questions.length;
      if (!only.includes(day)) continue;
      say(`  ${LETTERS[i]}  ${spoken(day)}`);
      for (const [q, question] of questions.entries()) {
        say(`     ${String(first + q).padStart(2)}  ${question.type}  ${question.text}`);
        careful(question, say);
      }
    }
  };
  let rows = await read();
  if (!rows.length) return;
  say("\nThe next days:");
  show(rows);
  for (;;) {
    const typed = (await ask("Enter if they are good. A number brings another question of that type, a letter moves that day back by one: ")).trim().toUpperCase();
    if (!typed) return;
    const row = typed.length === 1 ? rows[LETTERS.indexOf(typed)] : undefined;
    const place = /^\d+$/.test(typed) ? rows.flatMap(({ day, questions }) => questions.map((question, q) => ({ day, question, q })))[Number(typed) - 1] : undefined;
    let changed: Day[] = [];
    if (row) {
      const moved = await later(store, row.day);
      if ("other" in moved) changed = [row.day, moved.other];
      say("other" in moved ? `  ${spoken(row.day)} and ${spoken(moved.other)} have changed places.` : `  ${STUCK[moved.stuck]} Nothing was changed.`);
    } else if (place) {
      if (await another(evening, place)) changed = [place.day];
    } else say("  Please type a number or a letter from the list, or only Enter.");
    rows = await read();
    show(rows, changed);
  }
}

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const STUCK = {
  last: "It is the last planned day, so no other round can come before it.",
  date: "One of the two days is meant for its date.",
  rest: "A list would come back before four weeks have passed.",
  played: "Somebody is playing it already.",
};

/** Offers other lists of the same type, one after the other. True: one was taken. */
async function another({ store, lists, apart, say, ask }: Night, { day, question, q }: { day: Day; question: Question; q: number }): Promise<boolean> {
  const choice = await others(store, lists, day, q, apart);
  if (!choice.length) say(`  No other ${question.type} list is free on that day. Each one is planned, belongs to a whole day, needs its four weeks of rest, or must not meet the other five.`);
  for (const { question: other, last } of choice) {
    say(`  Instead: ${other.text}${last ? ` (played on ${spoken(last)}, so it needs a new gem and new AI picks first)` : ""}`);
    const typed = (await ask("  Take it? yes, no for the next one, or Enter to keep the old one: ")).trim();
    if (!typed) break;
    if (!isYes(typed)) continue;
    const done = await swap(store, day, q, other);
    say(done ? "  Changed. The old one goes back to the others and comes on another day." : `  ${STUCK.played} Nothing was changed.`);
    return done;
  }
  say("  Nothing was changed.");
  return false;
}

/** What should be mended in the file before the day comes. */
function careful(question: Question, say: Night["say"]): void {
  const gems = question.answers.filter((answer) => answer.gem);
  if (!gems.length) say(`         Careful: ${question.list} has no gem.`);
  for (const gem of gems) if (gem.ai) say(`         Careful: the gem "${wordsOf(gem)}" of ${question.list} is also an AI pick. Choose another one.`);
}

/** A typed text may hold anything. Only letters and signs that can be seen reach the screen. */
const plainText = (text: string): string => text.replace(/\p{C}/gu, "");

/** Started by start-night.mjs, in a terminal. `npm run night 2027-01-15` looks at that day only. */
export async function main(): Promise<void> {
  if (!hasLists()) {
    console.log(`There are no question lists in ${FOLDER}/lists. Put FIVE_DOORS_DATA=<folder> in front of the command if they lie elsewhere.`);
    return;
  }
  const only = process.argv.find(isDay);
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  const store = sqliteStore(DATABASE);
  try {
    await night({ store, lists: readLists(), apart: readApart(), now: Date.now(), say: (line) => console.log(line), ask: (line) => terminal.question(line), only });
  } finally {
    terminal.close();
    store.close();
  }
}
