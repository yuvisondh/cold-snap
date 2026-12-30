/**
 * The owner's evening, in plain words: which answers were refused and should they count, then the next days. It only
 * asks; everything it does goes through days.ts. `npm run night` starts it.
 */
import { createInterface } from "node:readline/promises";
import { dayOf, finalAt, marker, RULES, type Day, type Question } from "../../web/src/ranked";
import { addPlan, answerOf, decide, doubts, finishDue, planAhead, refresh, wordsOf, type Verdict } from "./days";
import { DATABASE, FOLDER, hasLists, readLists } from "./local";
import { sqliteStore } from "./sqlite";
import type { Store } from "./store";

export interface Night {
  store: Store;
  lists: Question[];
  now: number;
  say: (line: string) => void;
  ask: (line: string) => Promise<string>;
}

/** How many weekdays are kept ready. */
const AHEAD = 5;
const spoken = (day: Day): string => new Date(day).toLocaleDateString("en-CA", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const people = (n: number): string => (n === 1 ? "1 person" : `${n} people`);

export async function night({ store, lists, now, say, ask }: Night): Promise<void> {
  const today = dayOf(now);
  await finishDue(store, now);

  // Yesterday first: it closes at nine. Then what today has brought so far.
  const days = [...new Set([await store.dayBefore(today), today])].filter((day) => day !== null);
  let looked = 0;
  for (const day of days) {
    const row = await store.day(day);
    if (!row) continue;
    const open = await doubts(store, day);
    const played = (await store.rounds(day)).length;
    say(`\n${spoken(day)}: ${people(played)} played, ${open.length} ${open.length === 1 ? "answer" : "answers"} to look at.`);
    if (!open.length) continue;
    say(row.final ? "This day is final, so its points stay. What you decide helps the list the next time." : `Whoever typed a good one gets the points. This day is final on ${spoken(dayOf(finalAt(day)))} at nine.`);
    say("Type yes, no, or = and an answer from the list if it is the same thing. Enter leaves it for later, stop ends the questions.");
    let door = -1;
    for (const doubt of open) {
      const question = row.questions[doubt.question]!;
      if (doubt.question !== door) {
        door = doubt.question;
        say(`\n${question.text}\n  counts: ${question.counts}${question.doubt ? `\n  if in doubt: ${question.doubt}` : ""}`);
      }
      const verdict = await verdictFor(question, `  "${plainText(doubt.text)}", ${people(doubt.times)}${doubt.note ? ` (${doubt.note})` : ""}: `, ask, say);
      if (verdict === "stop") { say("Stopped. The others wait."); return planDays(store, lists, today, say, ask); }
      if (verdict === null) continue;
      const paid = await decide(store, day, doubt, verdict);
      looked++;
      if (paid) say(`    ${people(paid)} got the points.`);
    }
  }
  if (looked) say(`\nThank you: ${looked} looked at.`);
  await planDays(store, lists, today, say, ask);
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

async function planDays(store: Store, lists: Question[], today: Day, say: Night["say"], ask: Night["ask"]): Promise<void> {
  await refresh(store, lists, today);
  const { plans, missing } = await planAhead(store, lists, today, AHEAD);
  say("\nThe next days:");
  const ready = (await store.pending()).filter((day) => day >= today);
  for (const day of ready) say(`  ${spoken(day)}: ready`);
  for (const plan of plans) {
    const doors = plan.questions.map((question) => question.text).join("; ");
    if (plan.again.length) {
      say(`  ${spoken(plan.day)}: ${doors}`);
      say(`    These lists were played before (${[...new Set(plan.again.map(({ day }) => spoken(day)))].join(", ")}), and everybody could read them afterwards.`);
      say("    Before they come again, each needs a new gem and new AI picks. Change them in their files first.");
      if (!["yes", "y"].includes((await ask("    Plan this day now? yes or no: ")).trim().toLowerCase())) { missing.push(plan.day); continue; }
    }
    if (await addPlan(store, plan)) say(`  ${spoken(plan.day)}: ${doors}`);
    for (const question of plan.questions) {
      const gems = question.answers.filter((answer) => answer.gem);
      if (!gems.length) say(`    Careful: ${question.list} has no gem.`);
      for (const gem of gems) if (gem.ai) say(`    Careful: the gem "${wordsOf(gem)}" of ${question.list} is also an AI pick. Choose another one.`);
    }
  }
  for (const day of missing.sort()) say(`  ${spoken(day)}: no round yet. It needs ${RULES.doors} lists that share one word behind "day:".`);
  say("Done.");
}

/** A typed text may hold anything. Only letters and signs that can be seen reach the screen. */
const plainText = (text: string): string => text.replace(/\p{C}/gu, "");

/** Started by start-night.mjs, in a terminal. */
export async function main(): Promise<void> {
  if (!hasLists()) {
    console.log(`There are no question lists in ${FOLDER}/lists. Put FIVE_DOORS_DATA=<folder> in front of the command if they lie elsewhere.`);
    return;
  }
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  const store = sqliteStore(DATABASE);
  try {
    await night({ store, lists: readLists(), now: Date.now(), say: (line) => console.log(line), ask: (line) => terminal.question(line) });
  } finally {
    terminal.close();
    store.close();
  }
}
