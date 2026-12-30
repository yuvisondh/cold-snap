/**
 * The owner's evening, in plain words: which answers were refused and should they count, then the next days. It only
 * asks; everything it does goes through days.ts. `npm run night` starts it.
 */
import { createInterface } from "node:readline/promises";
import { addDays, dayOf, finalAt, isDay, marker, TYPES, weekday, type Day, type Question } from "../../web/src/ranked";
import { addPlan, answerOf, decide, doubts, finishDue, planAhead, refresh, takeOut, wordsOf, type Verdict } from "./days";
import { DATABASE, FOLDER, hasLists, readApart, readLists } from "./local";
import { odd, type Odd } from "./odd";
import { sqliteStore } from "./sqlite";
import type { DayRow, Store } from "./store";

export interface Night {
  store: Store;
  lists: Question[];
  /** Lists that never share a day, see planAhead. */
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

async function planDays({ store, lists, apart, now, say, ask }: Night): Promise<void> {
  const today = dayOf(now);
  await refresh(store, lists, today);
  const { plans, refused } = await planAhead(store, lists, today, AHEAD, apart);
  say("\nThe next days:");
  for (const day of (await store.pending()).filter((day) => day >= today)) say(`  ${spoken(day)}: ready`);
  for (const plan of plans) {
    const doors = plan.questions.map((question) => question.text).join("; ");
    if (plan.again.length) {
      say(`  ${spoken(plan.day)}: ${doors}`);
      say(`    These lists were played before (${[...new Set(plan.again.map(({ day }) => spoken(day)))].join(", ")}), and everybody could read them afterwards.`);
      say("    Before they come again, each needs a new gem and new AI picks. Change them in their files first.");
      if (!isYes(await ask("    Plan this day now? yes or no: "))) continue;
    }
    if (await addPlan(store, plan)) say(`  ${spoken(plan.day)}: ${doors}`);
    for (const question of plan.questions) {
      const gems = question.answers.filter((answer) => answer.gem);
      if (!gems.length) say(`    Careful: ${question.list} has no gem.`);
      for (const gem of gems) if (gem.ai) say(`    Careful: the gem "${wordsOf(gem)}" of ${question.list} is also an AI pick. Choose another one.`);
    }
  }

  // How long the game runs by itself from here.
  const missing: Day[] = [];
  let ready: Day | null = null;
  for (let day = today, n = 0; n < AHEAD; day = addDays(day, 1)) {
    if (weekday(day) > 5) continue;
    n++;
    if (!(await store.day(day))) missing.push(day);
    else if (!missing.length) ready = day;
  }
  if (ready) say(`\nA round opens by itself every weekday until ${spoken(ready)}. You can be away until then.`);
  if (missing.length) say(`${ready ? "" : "\n"}${missing.length} of the next ${AHEAD} weekdays ${missing.length === 1 ? "has" : "have"} no round yet, the first is ${spoken(missing[0]!)}. Each needs ${Object.keys(TYPES).length} new lists, one of each type, that share one word behind "day:".`);
  for (const line of refused) say(line);
  say("Done.");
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
