/**
 * What happens to a whole day: the board every 15 minutes, the close at nine, what a person decides about refused
 * answers, and the days ahead. The server and the evening command both use these. Doing any of it twice changes nothing.
 */
import {
  addDays, ADDED, added, ahead, closesAt, endOfClock, enough, finalAt, GRACE, isDay, kept, LATE_FINISH, learned, mondayOf, plain, pointsFor, ranked, RULES, SAMPLE, summed, taught, termOf, TYPES, weekday,
  type Answer, type Day, type DayBoard, type Line, type LongBoard, type PastRound, type Question, type Standing, type Together, type Type,
} from "../../web/src/ranked";
import type { DayRow, DoorRow, LessonRow, Refused, RoundRow, ScoreRow, Store, Tally } from "./store";

const SLOT = RULES.boardMinutes * 60_000;
const TOP = 10;
const PAST_ROUNDS = 30;
/** Whole days a list rests after it was played, so twenty days of lists last for ever. As long as that, everybody can read its round. */
export const REST = 27;

// ---------------------------------------------------------------- one round

/** When the clock of a door runs out; without the clock, when the whole round must end. */
export const endOf = (round: RoundRow, door: DoorRow): number => (round.clock ? endOfClock(door.opened) : closesAt(round.day) + LATE_FINISH);
/** The same with the grace: from here on nothing counts any more. */
const overAt = (round: RoundRow, door: DoorRow): number => door.ended ?? endOf(round, door) + (round.clock ? GRACE : 0);
export const isDone = (round: RoundRow, door: DoorRow | null | undefined, now: number): boolean =>
  !!door && (door.ended !== null || now > overAt(round, door));

/** When the round was over, or null while it can still be played. A door that was taken out keeps nobody waiting. */
export function finishedAt(round: RoundRow, { questions }: DayRow, now: number): number | null {
  const limit = round.doors.some(Boolean) ? closesAt(round.day) + LATE_FINISH : closesAt(round.day);
  if (round.doors.every((door, q) => questions[q]!.out || isDone(round, door, now))) {
    return Math.max(round.started, ...round.doors.flatMap((door, q) => (door && !questions[q]!.out ? [overAt(round, door)] : [])));
  }
  return now >= limit ? limit : null;
}

/** When the round came onto the board, or null before that: as soon as as many doors are done as count. What is played after that can only better it. */
export function placedAt(round: RoundRow, day: DayRow, now: number): number | null {
  const left = round.doors.flatMap((door, q) => (day.questions[q]!.out ? [] : [door]));
  const done = left.flatMap((door) => (door && isDone(round, door, now) ? [overAt(round, door)] : [])).sort((a, b) => a - b);
  return left.length && enough(done.length, left.length) ? done[Math.min(RULES.counts, left.length) - 1]! : finishedAt(round, day, now);
}

const isSample = (day: DayRow): boolean => day.questions.every(({ list }) => SAMPLE.some((question) => question.list === list));
export const wordsOf = (answer: Answer): string => answer.names[0]!;
export const answerOf = (question: Question, words: string): Answer => question.answers.find((answer) => wordsOf(answer) === words)!;

/** What this door is worth now. `people` and `players` include the player. */
export const worth = (answer: Answer, door: DoorRow, people: number, players: number): number =>
  kept(pointsFor(answer, people - 1, players - 1), door.first ?? 0);

const sum = (numbers: number[]): number => numbers.reduce((all, one) => all + one, 0);
/** The sums of the doors that count. */
function addedUp(row: Omit<ScoreRow, "points" | "seconds">, { questions }: DayRow): ScoreRow {
  const { points, seconds } = summed(row.doors.map(([points, seconds], q) => (questions[q]!.out ? null : { points, seconds })));
  return { ...row, points, seconds };
}
function scoreOf(round: RoundRow, day: DayRow, tally: Tally[]): ScoreRow {
  const doors = day.questions.map((question, q): [number, number] => {
    const door = round.doors[q];
    if (!door?.answer) return [0, RULES.seconds];
    return [worth(answerOf(question, door.answer), door, tally[q]!.people.get(door.answer)!, tally[q]!.players), door.seconds];
  });
  return addedUp({ day: round.day, player: round.player, clock: round.clock, doors }, day);
}

/** All its questions were wrong. */
export const cancelled = ({ questions }: DayRow): boolean => questions.every((question) => question.out);

/** The scores that count. On a cancelled day no door does, so neither points nor time are left; every other round has some. */
const counting = (scores: ScoreRow[]): ScoreRow[] => scores.filter((row) => row.points > 0 || row.seconds > 0);

// ---------------------------------------------------------------- the board

/** The board as it is kept: what the page gets, and all results, from which each player's own place is worked out. */
export interface KeptBoard {
  made: number;
  today: DayBoard | null;
  before: (DayBoard & { final: boolean; nobody: string[] }) | null;
  week: LongBoard | null;
  term: LongBoard | null;
  results: { day: Day; clock: [points: number, seconds: number][]; noClock: [points: number, seconds: number][] }[];
}

const found = (tally: Tally): number => [...tally.people.values()].filter((people) => people > 0).length;
function togetherOf(day: DayRow, tally: Tally[]): Together {
  const doors = day.questions.map(({ type, answers, out }, q) => (out ? { type, found: 0, of: 0 } : { type, found: found(tally[q]!), of: answers.length }));
  return { found: sum(doors.map((door) => door.found)), of: sum(doors.map((door) => door.of)), doors };
}

async function linesOf(store: Store, scores: { player: string; points: number; seconds: number }[], clock: boolean): Promise<Line[]> {
  const top = ranked(scores, clock).slice(0, TOP);
  const names = await store.shown(top.map((row) => row.player));
  return top.map(({ place, player, points }) => ({ place, name: names.get(player) ?? null, points }));
}

async function boardOf(store: Store, day: DayRow, all: ScoreRow[]): Promise<DayBoard> {
  const scores = counting(all);
  return {
    day: day.day, players: scores.length, together: togetherOf(day, await store.tally(day.day)),
    lines: await linesOf(store, scores.filter((row) => row.clock), true), noClock: await linesOf(store, scores.filter((row) => !row.clock), false),
    out: day.questions.filter((question) => question.out).map((question) => question.type),
  };
}

async function liveScores(store: Store, day: DayRow, now: number): Promise<ScoreRow[]> {
  const tally = await store.tally(day.day);
  return (await store.rounds(day.day)).filter((round) => round.doors.some(Boolean) && placedAt(round, day, now) !== null).map((round) => scoreOf(round, day, tally));
}

/** Everybody's score of a day: kept ones once it is final, before that the rounds on the board as they stand now. */
export const scoresOfDay = (store: Store, day: DayRow, now: number): Promise<ScoreRow[]> => (day.final ? store.scores(day.day, day.day) : liveScores(store, day, now));

/** The last round that somebody has played. A day without players is passed over, so that the board always has somebody to show. */
async function lastPlayed(store: Store, today: Day, now: number): Promise<{ day: DayRow; scores: ScoreRow[] } | null> {
  for (let day = await store.dayBefore(today), i = 0; day && i < PAST_ROUNDS; day = await store.dayBefore(day), i++) {
    const row = (await store.day(day))!;
    const scores = await scoresOfDay(store, row, now);
    if (scores.length) return { day: row, scores };
  }
  return null;
}

/** Everybody's place on the boards that run longer than a day, best first. Kept as the file "standings": it holds players, so it is never sent. */
interface Standings { day: Day; week: LongStanding; term: LongStanding }
interface LongStanding { from: Day; clock: [player: string, points: number, seconds: number][]; noClock: [player: string, points: number, seconds: number][] }

/** Made when a day becomes final or is counted again; between two mornings nothing changes. */
async function keepStandings(store: Store, played: Day): Promise<void> {
  const old = await standingsOf(store);
  const day = old && old.day > played ? old.day : played;
  const scores = counting(await store.scores(termOf(day), day)).filter((row) => !row.player.startsWith("gone-"));
  const best = (rows: { points: number; seconds: number }[], many: number, clock: boolean) => {
    const top = ranked(rows, clock).slice(0, many);
    return { points: sum(top.map((row) => row.points)), seconds: sum(top.map((row) => row.seconds)) };
  };
  const long = (from: Day, total: (rows: ScoreRow[], clock: boolean) => { points: number; seconds: number }): LongStanding => {
    const list = (clock: boolean) => {
      const mine = Map.groupBy(scores.filter((row) => row.clock === clock && row.day >= from), (row) => row.player);
      return ranked([...mine].map(([player, rows]) => ({ player, ...total(rows, clock) })), clock).map((row): [string, number, number] => [row.player, row.points, row.seconds]);
    };
    return { from, clock: list(true), noClock: list(false) };
  };
  const week = (rows: ScoreRow[], clock: boolean) => best(rows, RULES.bestDays, clock);
  const term = (rows: ScoreRow[], clock: boolean) => best([...Map.groupBy(rows, (row) => mondayOf(row.day)).values()].map((one) => week(one, clock)), RULES.bestWeeks, clock);
  await store.putFile("standings", JSON.stringify({ day, week: long(mondayOf(day), week), term: long(termOf(day), term) } satisfies Standings));
}
const standingsOf = async (store: Store): Promise<Standings | null> => JSON.parse((await store.file("standings")) ?? "null");

/** One player's own place on those boards. */
export async function standingOf(store: Store, player: string): Promise<{ week: Standing | null; term: Standing | null }> {
  const all = await standingsOf(store);
  const place = (long: LongStanding | undefined): Standing | null => {
    for (const [rows, clock] of long ? [[long.clock, true], [long.noClock, false]] as const : []) {
      const mine = rows.find(([other]) => other === player);
      if (mine) return { place: ahead(rows.map(([, points, seconds]) => [points, seconds]), mine[1], mine[2], clock) + 1, players: rows.length, points: mine[1] };
    }
    return null;
  };
  return { week: place(all?.week), term: place(all?.term) };
}
/** Somebody has left: they no longer run for the week or the term. Their single days stay, without an owner. */
export async function forgetStanding(store: Store, player: string): Promise<void> {
  const all = await standingsOf(store);
  if (!all) return;
  for (const long of [all.week, all.term]) {
    long.clock = long.clock.filter(([other]) => other !== player);
    long.noClock = long.noClock.filter(([other]) => other !== player);
  }
  await store.putFile("standings", JSON.stringify(all));
}

/** The board of this quarter of an hour. Whoever asks first makes it, and everybody gets the same until the next one. */
export async function board(store: Store, today: Day, now: number): Promise<KeptBoard> {
  const slot = Math.floor(now / SLOT) * SLOT;
  const old = JSON.parse((await store.file("board")) ?? "null") as KeptBoard | null;
  if (old && old.made >= slot) return old;

  const made: KeptBoard = { made: now, today: null, before: null, week: null, term: null, results: [] };
  const keep = (day: Day, scores: ScoreRow[]) => made.results.push({
    day,
    clock: ranked(counting(scores).filter((row) => row.clock), true).map((row) => [row.points, row.seconds]),
    noClock: ranked(counting(scores).filter((row) => !row.clock), false).map((row) => [row.points, 0]),
  });
  const now_ = await store.day(today);
  if (now_) {
    const scores = await liveScores(store, now_, now);
    made.today = await boardOf(store, now_, scores);
    keep(today, scores);
  }
  const last = await lastPlayed(store, today, now);
  if (last) {
    const { day, scores } = last;
    const past = day.final ? await pastRound(store, day.day) : null;
    made.before = { ...(await boardOf(store, day, scores)), final: day.final, nobody: past?.doors.flatMap((door) => door.nobody ?? []) ?? [] };
    if (!day.final) keep(day.day, scores);
  }
  const all = await standingsOf(store);
  const lines = (rows: LongStanding["clock"], clock: boolean) => linesOf(store, rows.slice(0, TOP * 2).map(([player, points, seconds]) => ({ player, points, seconds })), clock);
  const long = async ({ from, clock, noClock }: LongStanding): Promise<LongBoard> => ({ from, lines: await lines(clock, true), noClock: await lines(noClock, false) });
  if (all) [made.week, made.term] = [await long(all.week), await long(all.term)];
  await store.putFile("board", JSON.stringify(made));
  return made;
}

// ---------------------------------------------------------------- the morning

export const pastRound = async (store: Store, day: Day): Promise<PastRound | null> => JSON.parse((await store.file(`round/${day}`)) ?? "null");

/** A finished day with its lists, as everybody may read it. No player in it. */
export function publish(day: DayRow, tally: Tally[], all: ScoreRow[], sample = false): PastRound {
  const scores = counting(all);
  const sorted = (clock: boolean) => ranked(scores.filter((row) => row.clock === clock), clock);
  return {
    day: day.day, sample, players: scores.length,
    doors: day.questions.map((question, q) => {
      if (question.out) return { type: question.type, question: question.text, remark: question.remark ?? null, counts: question.counts, players: 0, answers: [], wrong: [], drop: [], nobody: null, out: true };
      const { players, people } = tally[q]!;
      const answers = question.answers.map((answer) => {
        const many = people.get(wordsOf(answer)) ?? 0;
        // An answer nobody gave is worth what one more player would have got for it.
        return { names: answer.names, group: answer.group, points: pointsFor(answer, Math.max(0, many - 1), many ? players - 1 : players), people: many, gem: answer.gem };
      });
      const missed = answers.filter((answer) => answer.people === 0);
      const best = missed.find((answer) => answer.gem) ?? missed.toSorted((a, b) => a.points - b.points)[0];
      return {
        type: question.type, question: question.text, remark: question.remark ?? null, counts: question.counts, players, answers,
        wrong: question.wrong, drop: question.drop, nobody: best?.names[0] ?? null, out: false,
      };
    }),
    results: sorted(true).map((row) => [row.points, row.seconds]),
    noClock: sorted(false).map((row) => row.points),
  };
}

/** What a day taught about one list. What people said to a wrong question teaches nothing. */
const learn = (store: Store, { list, answers, out }: Question, { players, people }: Tally): Promise<void> =>
  store.teach(list, answers.map((answer) => ({ answer: wordsOf(answer), estimate: out ? answer.estimate : learned(answer.estimate, people.get(wordsOf(answer)) ?? 0, players) })));

/** Counts a day for good, or again after a question was taken out. Everything is worked out from the same facts, so doing it twice gives the same. */
export async function finish(store: Store, day: Day, now: number): Promise<void> {
  const row = (await store.day(day))!;
  const [rounds, tally] = [await store.rounds(day), await store.tally(day)];
  // Once a day is final its kept scores are the facts: rounds may be forgotten by then, and players may have left.
  const scores = row.final
    ? (await store.scores(day, day)).map((score) => addedUp(score, row))
    : rounds.filter((round) => round.doors.some(Boolean)).map((round) => scoreOf(round, row, tally));
  if (!row.final) for (const [q, question] of row.questions.entries()) await learn(store, question, tally[q]!);
  await store.putFile(`round/${day}`, JSON.stringify(publish(row, tally, scores, isSample(row))));
  await store.finish(day, scores, { rounds: addDays(day, -30), refused: addDays(day, -7), scores: addDays(day, -365), pastRounds: PAST_ROUNDS, now });
  if (scores.length) await keepStandings(store, day);
}

/**
 * A question that was wrong counts for nobody: everybody's day is counted again without it, whether it is still running
 * or long final. `out` false puts it back. The board is made anew at once.
 */
export async function takeOut(store: Store, day: Day, question: number, out: boolean, now: number): Promise<void> {
  const row = (await store.day(day))!;
  const changed = { ...row.questions[question]!, out };
  await store.replaceQuestion(day, question, changed);
  if (row.final) {
    await learn(store, changed, (await store.tally(day))[question]!);
    await finish(store, day, now);
  }
  await store.putFile("board", "null");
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
  const { questions } = (await store.day(day))!;
  const groups = Map.groupBy((await store.refused(day)).filter((row) => !questions[row.question]!.out), (row) => `${row.question} ${loose(row.text)}`);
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

/** The next so many weekdays, this one included. */
export function weekdays(from: Day, many: number): Day[] {
  const days: Day[] = [];
  for (let day = from; days.length < many; day = addDays(day, 1)) if (weekday(day) <= 5) days.push(day);
  return days;
}

const numberOf = ({ list }: Question): number => Number.parseInt(list, 10);
/** Lists in the order of their numbers: 100 comes after 99, which plain text would turn round. */
const byNumber = (a: Question, b: Question): number => a.list.localeCompare(b.list, "en", { numeric: true });
/** Whether two lists stand in one line of `apart`: numbers of lists that never share a day, at most one of a line. */
const clash = (apart: number[][], one: Question, two: Question): boolean => apart.some((line) => line.includes(numberOf(one)) && line.includes(numberOf(two)));

/** What keeps these lists from being a day, in plain words, or null: a day has one list of each type, and none that must not meet. */
function wrongWith(questions: Question[], apart: number[][] = []): string | null {
  const wrong = Object.keys(TYPES).flatMap((type) => {
    const many = questions.filter((question) => question.type === type).length;
    return many === 1 ? [] : [many ? `${many} for ${type}` : `none for ${type}`];
  });
  const met = questions.filter((one) => questions.some((two) => two !== one && clash(apart, one, two)));
  if (met.length) wrong.push(`${met.map(numberOf).join(", ")} must not meet`);
  return wrong.length ? wrong.join(", ") : null;
}

/**
 * Lists with the same word behind "day:" stay together if they make a whole day: a date for that very day, or 1 to 5 for
 * Monday to Friday, or any other word. All other lists are mixed. `broken` says why a word makes no day.
 */
function sorted(lists: Question[], apart: number[][]): { sets: Map<string, Question[]>; pool: Question[]; broken: string[] } {
  const sets = new Map<string, Question[]>(), broken: string[] = [];
  const inOrder = lists.toSorted(byNumber);
  for (const [word, set] of Map.groupBy(inOrder.filter(({ day }) => day), ({ day }) => day)) {
    const wrong = wrongWith(set, apart);
    if (wrong) broken.push(`${word}: ${wrong}`);
    else sets.set(word, set);
  }
  return { sets, pool: inOrder.filter(({ day }) => !sets.has(day)), broken: broken.sort() };
}

/** When each list was or will be played, oldest first. */
const usesOf = async (store: Store): Promise<Map<string, Day[]>> =>
  new Map([...Map.groupBy(await store.used(), ({ list }) => list)].map(([list, rows]) => [list, rows.map(({ day }) => day).sort()]));
/** Whether a list with these days may be played on that one, too. */
const rested = (uses: Day[] | undefined, day: Day): boolean => (uses ?? []).every((other) => other < addDays(day, -REST) || other > addDays(day, REST));

/** The answers many people think of. Two questions of one day should have none of them in common. */
const oftenIn = ({ answers }: Question): Set<string> =>
  new Set(answers.filter(({ group }) => group === "first thought" || group === "common").flatMap(({ names }) => names.map(plain)));

/** One list out of each row, no two that `clash`, and at most `again` of the old ones, which stand last in their rows. */
function pick(rows: Question[][], clash: (one: Question, two: Question) => boolean, old: (question: Question) => boolean, again: number): Question[] | null {
  if (rows.some((row) => !row.length) || rows.filter((row) => old(row[0]!)).length > again) return null;
  const [first, ...others] = rows;
  if (!first) return [];
  for (const question of first) {
    if (old(question) && !again) break;
    const rest = pick(others.map((row) => row.filter((other) => !clash(question, other))), clash, old, again - Number(old(question)));
    if (rest) return [question, ...rest];
  }
  return null;
}

/**
 * Rounds for those of the next `many` weekdays that have none yet. Each has one list of each type that has rested, and as
 * few as possible that were played before; whole sets go before mixed days. Two questions with a common answer in common
 * share a mixed day only if there is no other way. The lists that are hardest to place go first. The same lists always
 * give the same days.
 */
export async function planAhead(store: Store, lists: Question[], from: Day, many: number, apart: number[][] = []): Promise<{ plans: Planned[]; missing: Day[]; broken: string[] }> {
  const uses = await usesOf(store), { sets, pool, broken } = sorted(lists, apart);
  const last = ({ list }: Question): Day => uses.get(list)?.at(-1) ?? "", old = (question: Question): boolean => uses.has(question.list);
  const barred = (one: Question, two: Question): boolean => clash(apart, one, two);
  const often = new Map(pool.map((question) => [question, oftenIn(question)]));
  const alike = (one: Question, two: Question): boolean => [...often.get(one)!].some((word) => often.get(two)!.has(word));
  /** The lists of other types that this one should not meet. One that it must never meet weighs more than all it only shares an answer with. */
  const awkward = new Map(pool.map((one) => [one, pool.filter(({ type }) => type !== one.type)
    .map((two) => ({ two, weight: barred(one, two) ? pool.length : Number(alike(one, two)) })).filter(({ weight }) => weight)]));
  const olds = (questions: Question[]): number => questions.filter(old).length;

  const plans: Planned[] = [], missing: Day[] = [];
  for (const day of weekdays(from, many)) {
    if (await store.day(day)) continue;
    const free = ({ list }: Question): boolean => rested(uses.get(list), day), word = String(weekday(day));
    const rank = ([name, set]: [string, Question[]]) => `${olds(set)} ${set.map(last).sort().at(-1)} ${name === word ? 0 : name === "spare" ? 1 : 2} ${name}`;
    let best = sets.get(day) ?? [...sets].filter(([name, set]) => !isDay(name) && set.every(free)).sort((a, b) => (rank(a) < rank(b) ? -1 : 1))[0]?.[1];
    if (!best || (best !== sets.get(day) && olds(best))) {
      // Of lists that have waited equally long, the one that should not meet the most others goes first: at the end only those would be left for it.
      const ready = new Map(pool.filter(free).map((question) => [question, last(question)]));
      const trouble = new Map([...ready].map(([one, since]) => [one, awkward.get(one)!.reduce((sum, { two, weight }) => sum + (ready.get(two) === since ? weight : 0), 0)]));
      const rows = Object.keys(TYPES).map((type) => [...ready.keys()].filter((question) => question.type === type)
        .sort((a, b) => (last(a) === last(b) ? trouble.get(b)! - trouble.get(a)! || byNumber(a, b) : last(a) < last(b) ? -1 : 1)));
      // The most awkward list of all has the first choice, then the type with the fewest new lists.
      const first = (row: Question[]): number => (row[0] ? trouble.get(row[0])! : 0);
      rows.sort((a, b) => first(b) - first(a) || a.length - olds(a) - (b.length - olds(b)));
      for (let again = 0; again < (best ? olds(best) : rows.length + 1); again++) {
        const mixed = pick(rows, (one, two) => barred(one, two) || alike(one, two), old, again) ?? pick(rows, barred, old, again);
        if (mixed) { best = mixed.sort(byNumber); break; }
      }
    }
    if (!best) { missing.push(day); continue; }
    plans.push({ day, questions: best, again: best.filter(old).map((question) => ({ list: question.list, day: last(question) })) });
    for (const { list } of best) uses.set(list, [...(uses.get(list) ?? []), day].sort());
  }
  return { plans, missing, broken };
}

export interface Dry { type: Type; /** The last weekday before the first gap; null: there is none left at all. */ until: Day | null; more: number }
/** The types whose lists do not last for four weeks of weekdays, with the number of lists that are missing. The first to run out comes first. */
export async function runsDry(store: Store, lists: Question[], from: Day, apart: number[][] = []): Promise<Dry[]> {
  const uses = await usesOf(store), { sets } = sorted(lists, apart), days = weekdays(from, 20);
  const filled = await Promise.all(days.map(async (day) => sets.has(day) || !!(await store.day(day))));
  return (Object.keys(TYPES) as Type[]).map((type): Dry => {
    const left = lists.filter((question) => question.type === type && !(isDay(question.day) && sets.has(question.day)));
    const dry: Dry = { type, until: null, more: 0 };
    for (const [i, day] of days.entries()) {
      const next = filled[i] ? -1 : left.findIndex(({ list }) => rested(uses.get(list), day));
      if (!filled[i] && next < 0) dry.more++;
      else {
        if (!filled[i]) left.splice(next, 1);
        if (!dry.more) dry.until = day;
      }
    }
    return dry;
  }).filter(({ more }) => more).sort((a, b) => ((a.until ?? "") < (b.until ?? "") ? -1 : (a.until ?? "") > (b.until ?? "") ? 1 : 0));
}

/** The lists that could take the place of a question in a day ahead, new ones first. `last`: when it was played. */
export async function others(store: Store, lists: Question[], day: Day, q: number, apart: number[][] = []): Promise<{ question: Question; last: Day | null }[]> {
  const uses = await usesOf(store), { questions } = (await store.day(day))!, now = questions[q]!;
  return sorted(lists, apart).pool
    .filter((other) => other.type === now.type && other.list !== now.list && rested(uses.get(other.list), day) && !questions.some((one) => one !== now && clash(apart, one, other)))
    .map((question) => ({ question, last: uses.get(question.list)?.at(-1) ?? null }))
    .sort((a, b) => ((a.last ?? "") < (b.last ?? "") ? -1 : (a.last ?? "") > (b.last ?? "") ? 1 : 0));
}

/** Puts another list into a day ahead. false: somebody plays that day already, and nothing has changed. */
export async function swap(store: Store, day: Day, q: number, question: Question): Promise<boolean> {
  if ((await store.rounds(day)).length) return false;
  await store.replaceQuestion(day, q, await prepared(store, question));
  return true;
}

/** Moves a day ahead back by one: it changes places with the next one that is planned, so no weekday is left empty. `stuck` says why it stays. */
export async function later(store: Store, day: Day): Promise<{ other: Day } | { stuck: "last" | "date" | "rest" | "played" }> {
  const other = (await store.pending()).find((next) => next > day);
  if (!other) return { stuck: "last" };
  const [one, two] = [(await store.day(day))!, (await store.day(other))!], uses = await usesOf(store);
  if ([one, two].some((row) => row.questions.some((question) => question.day === row.day))) return { stuck: "date" };
  const fits = (row: DayRow, to: Day): boolean => row.questions.every(({ list }) => rested(uses.get(list)?.filter((used) => used !== row.day), to));
  if (!fits(one, other) || !fits(two, day)) return { stuck: "rest" };
  if ((await store.rounds(day)).length || (await store.rounds(other)).length) return { stuck: "played" };
  await store.exchange(day, other);
  return { other };
}

/** false: the day has a round already. */
export async function addPlan(store: Store, { day, questions }: Planned): Promise<boolean> {
  const wrong = wrongWith(questions);
  if (wrong) throw new Error(`${day} is no day: ${wrong}`);
  return store.addDay({ day, final: false, questions: await Promise.all(questions.map((question) => prepared(store, question))) });
}

/** Days ahead take in what was changed in their files since they were planned, but each question keeps its type. Today and earlier days stay as they are. */
export async function refresh(store: Store, lists: Question[], today: Day): Promise<void> {
  for (const day of (await store.pending()).filter((other) => other > today)) {
    for (const [q, old] of (await store.day(day))!.questions.entries()) {
      const list = lists.find((other) => other.list === old.list);
      if (list) await store.replaceQuestion(day, q, await prepared(store, { ...list, type: old.type }));
    }
  }
}
