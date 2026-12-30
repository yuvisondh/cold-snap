/** Keeps everything in memory: for tests, and for `npm run dev` without private lists. It is gone when the program stops. */
import type { Question } from "../../web/src/ranked";
import type { DayRow, LessonRow, PlayerRow, Refused, RoundRow, ScoreRow, Store, Tally } from "./store";

const copy = <T>(value: T): T => structuredClone(value);

export function memoryStore(): Store {
  const players = new Map<string, PlayerRow>();
  const sessions = new Map<string, { player: string; until: number }>();
  const days = new Map<string, DayRow>();
  const rounds = new Map<string, RoundRow>();
  const tallies = new Map<string, Tally[]>();
  let refused: Refused[] = [];
  let scores: ScoreRow[] = [];
  const lessons = new Map<string, Map<string, LessonRow>>();
  const files = new Map<string, string>();
  const tries = new Map<string, { until: number; count: number }>();

  const of = (day: string): Tally[] => tallies.get(day) ?? tallies.set(day, days.get(day)!.questions.map(() => ({ players: 0, people: new Map() }))).get(day)!;
  const at = (round: string, question: number) => { const row = rounds.get(round)!; return { row, door: row.doors[question]!, tally: of(row.day)[question]! }; };
  const add = (tally: Tally, answer: string, n: number) => { tally.people.set(answer, (tally.people.get(answer) ?? 0) + n); };
  const taken = (name: string, by: string) => [...players.values()].some((other) => other.name === name && other.id !== by);

  return {
    async addPlayer(row) {
      if (taken(row.name, row.id)) return false;
      players.set(row.id, copy(row));
      return true;
    },
    async player(id) { return copy(players.get(id) ?? null); },
    async playerOf(person) { return copy([...players.values()].find((row) => row.person === person) ?? null); },
    async changePlayer(id, change) {
      if (change.name && taken(change.name, id)) return false;
      const row = players.get(id);
      if (row) Object.assign(row, change);
      return true;
    },
    async shown(ids) { return new Map(ids.flatMap((id) => { const row = players.get(id); return row?.show ? [[id, row.name] as const] : []; })); },
    async forget(id) {
      players.delete(id);
      for (const [token, session] of sessions) if (session.player === id) sessions.delete(token);
      const mine = new Set([...rounds.values()].filter((row) => row.player === id).map((row) => row.id));
      for (const round of mine) rounds.delete(round);
      refused = refused.filter((row) => !mine.has(row.round));
      for (const row of scores) if (row.player === id) row.player = `gone-${crypto.randomUUID()}`;
    },
    async addSession(token, player, until) { sessions.set(token, { player, until }); },
    async session(token, now) { const row = sessions.get(token); return row && row.until > now ? row.player : null; },

    async addDay(row) {
      if (days.has(row.day)) return false;
      days.set(row.day, copy(row));
      return true;
    },
    async day(day) { return copy(days.get(day) ?? null); },
    async pending() { return [...days.values()].filter((row) => !row.final).map((row) => row.day).sort(); },
    async dayBefore(day) { return [...days.keys()].filter((other) => other < day).sort().at(-1) ?? null; },
    async used() { return [...days.values()].flatMap(({ day, questions }) => questions.map(({ list }) => ({ list, day }))); },
    async replaceQuestion(day, question, to: Question) { days.get(day)!.questions[question] = copy(to); },
    async exchange(one, two) { const [a, b] = [days.get(one)!, days.get(two)!]; [a.questions, b.questions] = [b.questions, a.questions]; },

    async begin(row) {
      const first = [...rounds.values()].find((other) => other.player === row.player && other.day === row.day);
      if (!first) rounds.set(row.id, copy(row));
      return copy(first ?? row);
    },
    async round(player, day) { return copy([...rounds.values()].find((row) => row.player === player && row.day === day) ?? null); },
    async roundsOf(player) { return copy([...rounds.values()].filter((row) => row.player === player).sort((a, b) => (a.day < b.day ? 1 : -1))); },
    async rounds(day) { return copy([...rounds.values()].filter((row) => row.day === day)); },
    async open(round, question, opened, known) {
      const { doors } = rounds.get(round)!;
      if (doors.some((door, q) => door && !known.includes(q))) return;
      doors[question] = { opened, tries: 0, counted: false, offer: null, asked: false, ended: null, answer: null, seconds: 0, first: null };
    },
    async attempt(round, question, { real, offer, once, refused: text }) {
      const { door, tally } = at(round, question);
      door.tries++;
      door.offer = once && door.asked && offer?.words !== door.offer?.words ? null : offer;
      if (once && door.offer) door.asked = true;
      if (real && !door.counted) { door.counted = true; tally.players++; }
      if (text) refused.push({ round, question, ...text });
      return door.offer !== null;
    },
    async end(round, question, { at: ended, answer, seconds, offered }) {
      const { door, tally } = at(round, question);
      if (door.ended !== null) return null;
      Object.assign(door, { ended, answer, seconds });
      if (answer === null) return { people: 0, players: tally.players };
      refused = refused.filter((row) => !(row.round === round && row.question === question && row.at === offered));
      if (!door.counted) { door.counted = true; tally.players++; }
      add(tally, answer, 1);
      return { people: tally.people.get(answer)!, players: tally.players };
    },
    async setFirst(round, question, points) { at(round, question).door.first = points; },
    async counts(day, picks) { return picks.map(({ question, answer }) => { const tally = of(day)[question]!; return { people: tally.people.get(answer) ?? 0, players: tally.players }; }); },
    async tally(day) { return copy(of(day)); },

    async refused(day) { return copy(refused.filter((row) => rounds.get(row.round)?.day === day)); },
    async decided(day, question, texts) {
      refused = refused.filter((row) => !(row.question === question && texts.includes(row.text) && rounds.get(row.round)?.day === day));
    },
    async regive(round, question, { answer, at: ended, seconds }) {
      const { door, tally } = at(round, question);
      if (door.answer !== null) add(tally, door.answer, -1);
      add(tally, answer, 1);
      Object.assign(door, { answer, ended, seconds });
    },
    async lessons(list) { return copy([...(lessons.get(list)?.values() ?? [])]); },
    async teach(list, rows) {
      const known = lessons.get(list) ?? lessons.set(list, new Map()).get(list)!;
      for (const row of rows) known.set(row.answer, { ...known.get(row.answer), ...copy(row) });
    },
    async finish(day, rows, keep) {
      scores = [...scores.filter((row) => row.day !== day && row.day >= keep.scores), ...copy(rows)];
      for (const [id, row] of rounds) if (row.day < keep.rounds) rounds.delete(id);
      refused = refused.filter((row) => (rounds.get(row.round)?.day ?? "") >= keep.refused);
      for (const [token, session] of sessions) if (session.until <= keep.now) sessions.delete(token);
      for (const old of (await this.files("round/")).slice(keep.pastRounds)) files.delete(old);
      days.get(day)!.final = true;
    },
    async scores(from, to) { return copy(scores.filter((row) => row.day >= from && row.day <= to)); },
    async scoresOf(player) { return copy(scores.filter((row) => row.player === player).sort((a, b) => (a.day < b.day ? 1 : -1))); },

    async file(name) { return files.get(name) ?? null; },
    async putFile(name, text) { files.set(name, text); },
    async files(prefix) { return [...files.keys()].filter((name) => name.startsWith(prefix)).sort().reverse(); },

    async count(key, seconds, now) {
      for (const [old, { until }] of tries) if (until <= now) tries.delete(old);
      const row = tries.get(key) ?? { until: now + seconds * 1000, count: 0 };
      row.count++;
      tries.set(key, row);
      return row.count;
    },
  };
}
