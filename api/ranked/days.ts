/**
 * What happens to a whole day: the board every 15 minutes, the close at nine, what a person decides about refused
 * answers, and the days ahead. The server and the evening command both use these. Doing any of it twice changes nothing.
 */
import {
  addDays, ADDED, added, closesAt, endOfClock, finalAt, GRACE, kept, LATE_FINISH, learned, mondayOf, pointsFor, ranked, RULES, SAMPLE, taught, weekday,
  type Answer, type Day, type DayBoard, type Line, type PastRound, type Question, type Together,
} from "../../web/src/ranked";
import type { DayRow, DoorRow, LessonRow, Refused, RoundRow, ScoreRow, Store, Tally } from "./store";

const SLOT = RULES.boardMinutes * 60_000;
const TOP = 10;
const PAST_ROUNDS = 30;

// ---------------------------------------------------------------- one round

/** When the clock of a door runs out; without the clock, when the whole round must end. */
export const endOf = (round: RoundRow, door: DoorRow): number => (round.clock ? endOfClock(door.opened) : closesAt(round.day) + LATE_FINISH);
/** The same with the grace: from here on nothing counts any more. */
const overAt = (round: RoundRow, door: DoorRow): number => door.ended ?? endOf(round, door) + (round.clock ? GRACE : 0);
export const isDone = (round: RoundRow, door: DoorRow | null | undefined, now: number): boolean =>
  !!door && (door.ended !== null || now > overAt(round, door));

/** When the round was over, or null while it can still be played. */
export function finishedAt(round: RoundRow, now: number): number | null {
  const limit = round.doors.some(Boolean) ? closesAt(round.day) + LATE_FINISH : closesAt(round.day);
  if (round.doors.every((door) => isDone(round, door, now))) return Math.max(...round.doors.map((door) => overAt(round, door!)));
  return now >= limit ? limit : null;
}

const isSample = (day: DayRow): boolean => day.questions.every(({ list }) => SAMPLE.some((question) => question.list === list));
export const wordsOf = (answer: Answer): string => answer.names[0]!;
export const answerOf = (question: Question, words: string): Answer => question.answers.find((answer) => wordsOf(answer) === words)!;

/** What this door is worth now. `people` and `players` include the player. */
export const worth = (answer: Answer, door: DoorRow, people: number, players: number): number =>
  kept(pointsFor(answer, people - 1, players - 1), door.first ?? 0);

function scoreOf(round: RoundRow, day: DayRow, tally: Tally[]): ScoreRow {
  let points = 0, seconds = 0;
  day.questions.forEach((question, q) => {
    const door = round.doors[q];
    if (door?.answer) points += worth(answerOf(question, door.answer), door, tally[q]!.people.get(door.answer)!, tally[q]!.players);
    seconds += door?.answer ? door.seconds : RULES.seconds;
  });
  return { day: round.day, player: round.player, points, seconds, clock: round.clock };
}

// ---------------------------------------------------------------- the board

/** The board as it is kept: what the page gets, and all results, from which each player's own place is worked out. */
export interface KeptBoard {
  made: number;
  today: DayBoard | null;
  before: (DayBoard & { final: boolean; nobody: string[] }) | null;
  week: { from: Day; lines: Line[]; noClock: Line[] } | null;
  results: { day: Day; clock: [points: number, seconds: number][]; noClock: [points: number, seconds: number][] }[];
}

const found = (tally: Tally): number => [...tally.people.values()].filter((people) => people > 0).length;
function togetherOf(day: DayRow, tally: Tally[]): Together {
  const doors = day.questions.map(({ building, answers }, q) => ({ building, found: found(tally[q]!), of: answers.length }));
  return { found: doors.reduce((sum, door) => sum + door.found, 0), of: doors.reduce((sum, door) => sum + door.of, 0), doors };
}

async function linesOf(store: Store, scores: { player: string; points: number; seconds: number }[], clock: boolean): Promise<Line[]> {
  const top = ranked(scores, clock).slice(0, TOP);
  const names = await store.shown(top.map((row) => row.player));
  return top.map(({ place, player, points }) => ({ place, name: names.get(player) ?? null, points }));
}

async function boardOf(store: Store, day: DayRow, scores: ScoreRow[]): Promise<DayBoard> {
  return {
    day: day.day, players: scores.length, together: togetherOf(day, await store.tally(day.day)),
    lines: await linesOf(store, scores.filter((row) => row.clock), true), noClock: await linesOf(store, scores.filter((row) => !row.clock), false),
  };
}

async function liveScores(store: Store, day: DayRow, now: number): Promise<ScoreRow[]> {
  const tally = await store.tally(day.day);
  return (await store.rounds(day.day)).filter((round) => round.doors.some(Boolean) && finishedAt(round, now) !== null).map((round) => scoreOf(round, day, tally));
}

/** Best four of the five days for each player. */
async function weekOf(store: Store, day: Day): Promise<KeptBoard["week"]> {
  const from = mondayOf(day);
  const scores = await store.scores(from, addDays(from, 6));
  const lines = (clock: boolean) => {
    const mine = Map.groupBy(scores.filter((row) => row.clock === clock), (row) => row.player);
    return linesOf(store, [...mine].map(([player, rows]) => {
      const best = ranked(rows, clock).slice(0, 4);
      return { player, points: best.reduce((sum, row) => sum + row.points, 0), seconds: best.reduce((sum, row) => sum + row.seconds, 0) };
    }), clock);
  };
  return { from, lines: await lines(true), noClock: await lines(false) };
}

/** The board of this quarter of an hour. Whoever asks first makes it, and everybody gets the same until the next one. */
export async function board(store: Store, today: Day, now: number): Promise<KeptBoard> {
  const slot = Math.floor(now / SLOT) * SLOT;
  const old = JSON.parse((await store.file("board")) ?? "null") as KeptBoard | null;
  if (old && old.made >= slot) return old;

  const made: KeptBoard = { made: now, today: null, before: null, week: null, results: [] };
  const keep = (day: Day, scores: ScoreRow[]) => made.results.push({
    day,
    clock: ranked(scores.filter((row) => row.clock), true).map((row) => [row.points, row.seconds]),
    noClock: ranked(scores.filter((row) => !row.clock), false).map((row) => [row.points, 0]),
  });
  const now_ = await store.day(today);
  if (now_) {
    const scores = await liveScores(store, now_, now);
    made.today = await boardOf(store, now_, scores);
    keep(today, scores);
  }
  const last = await store.dayBefore(today);
  const before = last && (await store.day(last));
  if (before) {
    const scores = before.final ? await store.scores(before.day, before.day) : await liveScores(store, before, now);
    const past = before.final ? await pastRound(store, before.day) : null;
    made.before = { ...(await boardOf(store, before, scores)), final: before.final, nobody: past?.doors.flatMap((door) => door.nobody ?? []) ?? [] };
    if (!before.final) keep(before.day, scores);
    const newest = before.final ? before.day : await store.dayBefore(before.day);
    if (newest) made.week = await weekOf(store, newest);
  }
  await store.putFile("board", JSON.stringify(made));
  return made;
}

// ---------------------------------------------------------------- the morning

export const pastRound = async (store: Store, day: Day): Promise<PastRound | null> => JSON.parse((await store.file(`round/${day}`)) ?? "null");

/** A finished day with its lists, as everybody may read it. No player in it. */
export function publish(day: DayRow, tally: Tally[], scores: ScoreRow[], sample = false): PastRound {
  const sorted = (clock: boolean) => ranked(scores.filter((row) => row.clock === clock), clock);
  return {
    day: day.day, sample, players: scores.length,
    doors: day.questions.map((question, q) => {
      const { players, people } = tally[q]!;
      const answers = question.answers.map((answer) => {
        const many = people.get(wordsOf(answer)) ?? 0;
        // An answer nobody gave is worth what one more player would have got for it.
        return { names: answer.names, group: answer.group, points: pointsFor(answer, Math.max(0, many - 1), many ? players - 1 : players), people: many, gem: answer.gem };
      });
      const missed = answers.filter((answer) => answer.people === 0);
      const best = missed.find((answer) => answer.gem) ?? missed.toSorted((a, b) => a.points - b.points)[0];
      return {
        building: question.building, question: question.text, counts: question.counts, players, answers,
        wrong: question.wrong, drop: question.drop, nobody: best?.names[0] ?? null,
      };
    }),
    results: sorted(true).map((row) => [row.points, row.seconds]),
    noClock: sorted(false).map((row) => row.points),
  };
}

/** Counts a day for good. Everything is worked out from the same facts, so doing it twice gives the same. */
export async function finish(store: Store, day: Day, now: number): Promise<void> {
  const row = (await store.day(day))!;
  const [rounds, tally] = [await store.rounds(day), await store.tally(day)];
  const scores = rounds.filter((round) => round.doors.some(Boolean)).map((round) => scoreOf(round, row, tally));
  for (const [q, question] of row.questions.entries()) {
    const { players, people } = tally[q]!;
    await store.teach(question.list, question.answers.map((answer) => ({ answer: wordsOf(answer), estimate: learned(answer.estimate, people.get(wordsOf(answer)) ?? 0, players) })));
  }
  await store.putFile(`round/${day}`, JSON.stringify(publish(row, tally, scores, isSample(row))));
  await store.finish(day, scores, { rounds: addDays(day, -30), refused: addDays(day, -7), scores: addDays(day, -365), pastRounds: PAST_ROUNDS, now });
}

/** Closes every day whose nine o'clock has passed. */
export async function finishDue(store: Store, now: number): Promise<void> {
  for (const day of await store.pending()) {
    if (finalAt(day) > now) return;
    await finish(store, day, now);
  }
}

// ---------------------------------------------------------------- what a person decides

/** The refused answers of a day, one for each text and door, the most frequent first. Players are not in it. */
export interface Doubt { question: number; text: string; note: string; times: number; /** Every way it was typed. */ typed: string[] }

/** How a refused text is compared with others: only capitals and spaces make no difference. */
export const loose = (text: string): string => text.trim().toLowerCase().replace(/\s+/g, " ");

export async function doubts(store: Store, day: Day): Promise<Doubt[]> {
  const groups = Map.groupBy(await store.refused(day), (row) => `${row.question} ${loose(row.text)}`);
  return [...groups.values()]
    .map((rows) => ({ question: rows[0]!.question, text: rows[0]!.text.trim(), note: rows[0]!.note, times: new Set(rows.map((row) => row.round)).size, typed: [...new Set(rows.map((row) => row.text))] }))
    .sort((a, b) => a.question - b.question || b.times - a.times);
}

/** "yes": a right answer of its own. `same`: another spelling of one on the list. */
export type Verdict = "yes" | "no" | { same: string };

/** Gives everybody who typed it their points, as long as the day is open, and teaches the list for its next time. Returns how many were paid. */
export async function decide(store: Store, day: Day, doubt: Doubt, verdict: Verdict): Promise<number> {
  const row = (await store.day(day))!;
  const before = row.questions[doubt.question]!;
  if (verdict === "no") {
    const no = [...(before.no ?? []), ...doubt.typed.map(loose)];
    await store.teach(before.list, doubt.typed.map((text) => ({ answer: loose(text), no: true })));
    if (!row.final) await store.replaceQuestion(day, doubt.question, { ...before, no });
    await store.decided(day, doubt.question, doubt.typed);
    return 0;
  }
  const own = doubt.text.charAt(0).toUpperCase() + doubt.text.slice(1);
  const answer = verdict === "yes" ? own : verdict.same;
  const question = added(before, verdict === "yes" ? own : doubt.text, verdict === "yes" ? null : verdict.same);
  const lesson = (await store.lessons(before.list)).find((other) => other.answer === answer);
  await store.teach(before.list, [{ answer, ...(verdict === "yes" ? { estimate: ADDED, names: [] } : { names: [...(lesson?.names ?? []), doubt.text] }) }]);

  let paid = 0;
  if (!row.final) {
    await store.replaceQuestion(day, doubt.question, question);
    paid = await pay(store, row, doubt, question, answer);
  }
  await store.decided(day, doubt.question, doubt.typed);
  return paid;
}

/** The answer typed first counts. Whoever found another one in the meantime keeps it if it is worth more. */
async function pay(store: Store, day: DayRow, doubt: Doubt, question: Question, answer: string): Promise<number> {
  const typed = (await store.refused(day.day)).filter((row) => row.question === doubt.question && doubt.typed.includes(row.text)).sort((a, b) => a.at - b.at);
  const first = new Map<string, Refused>();
  for (const row of typed) if (!first.has(row.round)) first.set(row.round, row);
  let paid = 0;
  for (const round of await store.rounds(day.day)) {
    const text = first.get(round.id), door = round.doors[doubt.question];
    if (!text || !door || door.answer === answer) continue;
    if (door.answer !== null) {
      const [now, then] = await store.counts(day.day, [{ question: doubt.question, answer: door.answer }, { question: doubt.question, answer }]);
      if (worth(answerOf(question, answer), { ...door, first: 0 }, then!.people + 1, then!.players) <= worth(answerOf(question, door.answer), door, now!.people, now!.players)) continue;
    }
    await store.regive(round.id, doubt.question, { answer, at: text.at, seconds: text.seconds });
    paid++;
  }
  return paid;
}

// ---------------------------------------------------------------- the days ahead

export interface Planned { day: Day; questions: Question[]; /** Lists that were played before, and when. Everybody has been able to read them since. */ again: { list: string; day: Day }[] }

/** The list as it goes into a day: with what earlier days taught it. */
export async function prepared(store: Store, question: Question): Promise<Question> {
  const lessons: LessonRow[] = await store.lessons(question.list);
  const no = lessons.filter((row) => row.no).map((row) => row.answer);
  const known = lessons.filter((row) => !row.no);
  return {
    ...taught(question, known.map(({ answer, estimate, names }) => ({ answer, names: names ?? [], estimate: estimate ?? question.answers.find((other) => wordsOf(other) === answer)?.estimate ?? ADDED }))),
    ...(no.length ? { no } : {}),
  };
}

/**
 * The next `many` weekdays that have no round yet. A set is five lists with the same word behind "day:": a date for that
 * very day, or 1 to 5 for Monday to Friday, or "spare". Sets that were never played come first.
 */
export async function planAhead(store: Store, lists: Question[], from: Day, many: number): Promise<{ plans: Planned[]; missing: Day[] }> {
  const last = new Map<string, Day>();
  for (const { list, day } of await store.used()) if (day > (last.get(list) ?? "")) last.set(list, day);
  const sets = new Map([...Map.groupBy(lists, (list) => list.day)].filter(([, set]) => set.length === RULES.doors).map(([word, set]) => [word, set.toSorted((a, b) => (a.list < b.list ? -1 : 1))]));
  const usedOn = (set: Question[]): Day => set.map((question) => last.get(question.list) ?? "").sort().at(-1)!;

  const plans: Planned[] = [], missing: Day[] = [];
  let day = from;
  for (let n = 0; n < many; day = addDays(day, 1)) {
    if (weekday(day) > 5) continue;
    n++;
    if (await store.day(day)) continue;
    const word = String(weekday(day));
    const open = [...sets].filter(([name, set]) => name === day || (!/^\d{4}-/.test(name) && usedOn(set) < addDays(day, -28)));
    const rank = ([name, set]: [string, Question[]]) => (name === day ? "0" : `${usedOn(set) ? `2${usedOn(set)}` : "1"} ${name === word ? 0 : name === "spare" ? 1 : 2}`);
    const best = open.sort((a, b) => (rank(a) < rank(b) ? -1 : 1))[0]?.[1];
    if (!best) { missing.push(day); continue; }
    plans.push({ day, questions: best, again: best.filter((question) => last.has(question.list)).map((question) => ({ list: question.list, day: last.get(question.list)! })) });
    for (const question of best) last.set(question.list, day);
  }
  return { plans, missing };
}

export async function addPlan(store: Store, { day, questions }: Planned): Promise<boolean> {
  return store.addDay({ day, final: false, questions: await Promise.all(questions.map((question) => prepared(store, question))) });
}

/** Days ahead take in what was changed in their files since they were planned. Today and earlier days stay as they are. */
export async function refresh(store: Store, lists: Question[], today: Day): Promise<void> {
  for (const day of (await store.pending()).filter((other) => other > today)) {
    for (const [q, old] of (await store.day(day))!.questions.entries()) {
      const list = lists.find((other) => other.list === old.list);
      if (list) await store.replaceQuestion(day, q, await prepared(store, list));
    }
  }
}
