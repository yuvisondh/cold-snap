/**
 * Invented players for `npm run dev` without the private lists: yesterday's round finished, today's half full. They play
 * through the real server with a clock of their own, so what the page shows is made exactly as it will be.
 */
import { addDays, momentOf, SAMPLE, type Day, type Me, type Question, type Round } from "../../web/src/ranked";
import { seeded } from "../../web/src/world/random";
import { takeOut, wordsOf } from "./days";
import { createRanked } from "./server";
import type { Store } from "./store";

const HOUR = 3_600_000;

/** What an invented student says: mostly what we expect of a hundred, sometimes nothing. */
function thinkOf(question: Question, random: () => number): string {
  let left = random() * question.answers.reduce((sum, answer) => sum + answer.estimate, 0);
  return wordsOf(question.answers.find((answer) => (left -= answer.estimate) <= 0) ?? question.answers[0]!);
}

/** Lets `players` people play a whole day, one after the other between two moments. */
export async function crowd(store: Store, day: Day, players: number, from: number, to: number, random = seeded(Date.parse(day) / 1000)): Promise<void> {
  let now = from;
  const server = createRanked({ store, now: () => now, random });
  const { questions } = (await store.day(day))!;
  for (let i = 0; i < players; i++) {
    now = Math.round(from + ((to - from) * i) / players);
    let session = "";
    const ask = async <T>(path: string, body: object = {}): Promise<T> => {
      const response = await server(new Request(`http://localhost/api/ranked/${path}`, {
        method: "POST", headers: { "content-type": "application/json", origin: "http://localhost", cookie: session }, body: JSON.stringify(body),
      }));
      session = response.headers.get("set-cookie")?.split(";")[0] ?? session;
      return response.json() as Promise<T>;
    };
    await ask<Me>("player");
    if (random() < 0.7) await ask("show", { show: true });
    const round = await ask<Round>("round", { clock: random() < 0.85 });
    for (const { door } of round.doors) {
      const { doors } = await ask<Round>("open", { door });
      now += Math.round((5 + random() * 30) * 1000);
      const question = questions.find((other) => other.text === doors[door - 1]!.question)!;
      if (random() < 0.94) await ask("answer", { door, text: thinkOf(question, random) });
      else await ask("pass", { door });
      now += 2000;
    }
  }
}

/** Rare days, to look at with `FIVE_DOORS_DEMO=out npm run dev`: a question taken out, a cancelled day, nobody yet since four days. */
export const RARE = ["out", "cancelled", "quiet"] as const;

/** Fills an empty store so that every screen has something to show, whatever the hour. */
export async function demo(store: Store, today: Day, now: number, rare?: string): Promise<void> {
  const quiet = rare === "quiet";
  const played = addDays(today, quiet ? -4 : -1);
  for (let day = played; day <= today; day = addDays(day, 1)) await store.addDay({ day, questions: SAMPLE, final: false });
  await crowd(store, played, quiet ? 3 : 24, momentOf(played, 8), momentOf(played, 20));
  if (!quiet) await soFar(store, today, now);
  for (const day of [played, today]) for (const q of rare === "out" ? [1] : rare === "cancelled" ? SAMPLE.keys() : []) await takeOut(store, day, q, true, now);
}

async function soFar(store: Store, today: Day, now: number): Promise<void> {
  const end = now - 10 * 60_000, start = Math.max(momentOf(today), end - 5 * HOUR);
  if (end > start) await crowd(store, today, 9, start, end);
}
