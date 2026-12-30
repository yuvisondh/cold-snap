/** Keeps everything in one file on this computer, with the database that Node brings along. ":memory:" keeps it nowhere. */
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import type { Question } from "../../web/src/ranked";
import type { DoorRow, LessonRow, PlayerRow, Refused, RoundRow, ScoreRow, Store, Tally } from "./store";

const TABLES = `
  create table if not exists player (id text primary key, person text unique not null, name text unique not null, show integer, since text not null, last text not null);
  create table if not exists session (token text primary key, player text not null, until integer not null);
  create table if not exists day (day text primary key, final integer not null default 0);
  create table if not exists question (day text, number integer, list text not null, body text not null, players integer not null default 0, primary key (day, number));
  create table if not exists tally (day text, question integer, answer text, people integer not null, primary key (day, question, answer));
  create table if not exists round (id text primary key, player text not null, day text not null, clock integer not null, turns text not null, started integer not null, unique (player, day));
  create index if not exists round_day on round (day);
  create table if not exists door (round text, question integer, opened integer not null, tries integer not null default 0, counted integer not null default 0,
    offer text, offered integer, asked integer not null default 0, ended integer, answer text, seconds integer not null default 0, first integer, primary key (round, question));
  create table if not exists refused (round text not null, question integer not null, text text not null, note text not null, at integer not null, seconds integer not null);
  create table if not exists lesson (list text, answer text, estimate real, names text, no integer, primary key (list, answer));
  create table if not exists day_score (day text, player text, clock integer not null, doors text not null, points integer not null, seconds integer not null, primary key (day, player));
  create table if not exists file (name text primary key, body text not null);
  create table if not exists counter (key text primary key, until integer not null, tries integer not null);
`;

type Row = Record<string, string | number | null>;

export function sqliteStore(path: string): Store & { close(): void } {
  const db = new DatabaseSync(path);
  // The game and the owner's evening command may have the file open at the same time.
  db.exec("pragma busy_timeout = 5000; pragma journal_mode = wal;");
  db.exec(TABLES);

  const run = (sql: string, ...values: SQLInputValue[]): number => Number(db.prepare(sql).run(...values).changes);
  const all = (sql: string, ...values: SQLInputValue[]): Row[] => db.prepare(sql).all(...values) as Row[];
  const one = (sql: string, ...values: SQLInputValue[]): Row | undefined => all(sql, ...values)[0];
  function together<T>(steps: () => T): T {
    db.exec("begin immediate");
    try {
      const result = steps();
      db.exec("commit");
      return result;
    } catch (error) {
      db.exec("rollback");
      throw error;
    }
  }
  const marks = (list: unknown[]): string => list.map(() => "?").join();

  const playerFrom = (row: Row | undefined): PlayerRow | null =>
    row ? { ...(row as unknown as PlayerRow), show: row.show === null ? null : row.show === 1 } : null;
  const doorFrom = (row: Row): DoorRow => ({
    opened: row.opened as number, tries: row.tries as number, counted: row.counted === 1,
    offer: row.offer === null ? null : { words: row.offer as string, at: row.offered as number }, asked: row.asked === 1,
    ended: row.ended as number | null, answer: row.answer as string | null, seconds: row.seconds as number, first: row.first as number | null,
  });
  function roundsWhere(condition: string, ...values: SQLInputValue[]): RoundRow[] {
    const doors = Map.groupBy(all(`select door.* from door join round on round.id = door.round where ${condition}`, ...values), (row) => row.round);
    return all(`select * from round where ${condition} order by day desc, started`, ...values).map((row) => {
      const mine = doors.get(row.id!) ?? [], order = JSON.parse(row.turns as string) as number[];
      return {
        id: row.id as string, player: row.player as string, day: row.day as string, clock: row.clock === 1, order,
        started: row.started as number, doors: order.map((_, question) => { const door = mine.find((other) => other.question === question); return door ? doorFrom(door) : null; }),
      };
    });
  }
  const dayOfRound = (round: string): string => one("select day from round where id = ?", round)!.day as string;
  const give = (day: string, question: number, answer: string, n: number) =>
    run("insert into tally values (?, ?, ?, ?) on conflict do update set people = people + excluded.people", day, question, answer, n);
  function countIn(round: string, question: number): void {
    if (run("update door set counted = 1 where round = ? and question = ? and counted = 0", round, question)) {
      run("update question set players = players + 1 where day = ? and number = ?", dayOfRound(round), question);
    }
  }
  const countsOf = (day: string, question: number, answer: string | null) => ({
    people: (one("select people from tally where day = ? and question = ? and answer = ?", day, question, answer)?.people ?? 0) as number,
    players: one("select players from question where day = ? and number = ?", day, question)!.players as number,
  });

  return {
    close: () => db.close(),

    async addPlayer(row) {
      return run("insert into player values (?, ?, ?, ?, ?, ?) on conflict (name) do nothing", row.id, row.person, row.name, row.show === null ? null : Number(row.show), row.since, row.last) === 1;
    },
    async player(id) { return playerFrom(one("select * from player where id = ?", id)); },
    async playerOf(person) { return playerFrom(one("select * from player where person = ?", person)); },
    async changePlayer(id, { name, show, last }) {
      return together(() => {
        if (name && one("select 1 from player where name = ? and id != ?", name, id)) return false;
        if (name) run("update player set name = ? where id = ?", name, id);
        if (show !== undefined) run("update player set show = ? where id = ?", show === null ? null : Number(show), id);
        if (last) run("update player set last = ? where id = ?", last, id);
        return true;
      });
    },
    async shown(ids) {
      return new Map(all(`select id, name from player where show = 1 and id in (${marks(ids)})`, ...ids).map((row) => [row.id as string, row.name as string]));
    },
    async forget(id) {
      together(() => {
        run("delete from refused where round in (select id from round where player = ?)", id);
        run("delete from door where round in (select id from round where player = ?)", id);
        run("delete from round where player = ?", id);
        run("delete from session where player = ?", id);
        run("update day_score set player = 'gone-' || lower(hex(randomblob(8))) where player = ?", id);
        run("delete from player where id = ?", id);
      });
    },
    async addSession(token, player, until) { run("insert into session values (?, ?, ?)", token, player, until); },
    async session(token, now) { return (one("select player from session where token = ? and until > ?", token, now)?.player ?? null) as string | null; },

    async addDay({ day, questions, final }) {
      return together(() => {
        if (!run("insert into day values (?, ?) on conflict do nothing", day, Number(final))) return false;
        questions.forEach((question, i) => run("insert into question (day, number, list, body) values (?, ?, ?, ?)", day, i, question.list, JSON.stringify(question)));
        return true;
      });
    },
    async day(day) {
      const row = one("select final from day where day = ?", day);
      if (!row) return null;
      const questions = all("select body from question where day = ? order by number", day).map((question) => JSON.parse(question.body as string) as Question);
      return { day, questions, final: row.final === 1 };
    },
    async pending() { return all("select day from day where final = 0 order by day").map((row) => row.day as string); },
    async dayBefore(day) { return (one("select max(day) as day from day where day < ?", day)?.day ?? null) as string | null; },
    async used() { return all("select list, day from question order by day, number") as unknown as { list: string; day: string }[]; },
    async replaceQuestion(day, question, to) { run("update question set list = ?, body = ? where day = ? and number = ?", to.list, JSON.stringify(to), day, question); },
    async exchange(one, two) {
      together(() => { for (const [from, to] of [[one, ""], [two, one], ["", two]]) run("update question set day = ? where day = ?", to!, from!); });
    },

    async begin(row) {
      run("insert into round values (?, ?, ?, ?, ?, ?) on conflict (player, day) do nothing", row.id, row.player, row.day, Number(row.clock), JSON.stringify(row.order), row.started);
      return roundsWhere("player = ? and day = ?", row.player, row.day)[0]!;
    },
    async round(player, day) { return roundsWhere("player = ? and day = ?", player, day)[0] ?? null; },
    async roundsOf(player) { return roundsWhere("player = ?", player); },
    async rounds(day) { return roundsWhere("day = ?", day); },
    async open(round, question, at, known) {
      run(`insert into door (round, question, opened) select ?, ?, ? where not exists (select 1 from door where round = ? and question not in (${marks(known)}))`,
        round, question, at, round, ...known);
    },
    async attempt(round, question, { real, offer, once, refused }) {
      return together(() => {
        const door = one("select offer, asked from door where round = ? and question = ?", round, question)!;
        const stands = once && door.asked === 1 && offer?.words !== door.offer ? null : offer;
        run("update door set tries = tries + 1, offer = ?, offered = ?, asked = max(asked, ?) where round = ? and question = ?",
          stands?.words ?? null, stands?.at ?? null, Number(once && stands !== null), round, question);
        if (real) countIn(round, question);
        if (refused) run("insert into refused values (?, ?, ?, ?, ?, ?)", round, question, refused.text, refused.note, refused.at, refused.seconds);
        return stands !== null;
      });
    },
    async end(round, question, { at, answer, seconds, offered }) {
      return together(() => {
        if (!run("update door set ended = ?, answer = ?, seconds = ? where round = ? and question = ? and ended is null", at, answer, seconds, round, question)) return null;
        const day = dayOfRound(round);
        if (answer !== null) {
          if (offered !== undefined) run("delete from refused where round = ? and question = ? and at = ?", round, question, offered);
          countIn(round, question);
          give(day, question, answer, 1);
        }
        return countsOf(day, question, answer);
      });
    },
    async setFirst(round, question, points) { run("update door set first = ? where round = ? and question = ?", points, round, question); },
    async counts(day, picks) { return picks.map(({ question, answer }) => countsOf(day, question, answer)); },
    async tally(day) {
      const out: Tally[] = all("select players from question where day = ? order by number", day).map((row) => ({ players: row.players as number, people: new Map() }));
      for (const row of all("select question, answer, people from tally where day = ?", day)) out[row.question as number]!.people.set(row.answer as string, row.people as number);
      return out;
    },

    async refused(day) {
      return all("select refused.* from refused join round on round.id = refused.round where round.day = ? order by at", day) as unknown as Refused[];
    },
    async decided(day, question, texts) {
      run(`delete from refused where question = ? and text in (${marks(texts)}) and round in (select id from round where day = ?)`, question, ...texts, day);
    },
    async regive(round, question, { answer, at, seconds }) {
      together(() => {
        const day = dayOfRound(round);
        const before = one("select answer from door where round = ? and question = ?", round, question)!.answer as string | null;
        if (before !== null) give(day, question, before, -1);
        give(day, question, answer, 1);
        run("update door set answer = ?, ended = ?, seconds = ? where round = ? and question = ?", answer, at, seconds, round, question);
      });
    },
    async lessons(list) {
      return all("select * from lesson where list = ?", list).map((row): LessonRow => ({
        answer: row.answer as string,
        ...(row.estimate === null ? {} : { estimate: row.estimate as number }),
        ...(row.names === null ? {} : { names: JSON.parse(row.names as string) as string[] }),
        ...(row.no === null ? {} : { no: row.no === 1 }),
      }));
    },
    async teach(list, rows) {
      together(() => {
        for (const { answer, estimate, names, no } of rows) {
          run(`insert into lesson values (?, ?, ?, ?, ?) on conflict do update set
            estimate = coalesce(excluded.estimate, estimate), names = coalesce(excluded.names, names), no = coalesce(excluded.no, no)`,
          list, answer, estimate ?? null, names ? JSON.stringify(names) : null, no === undefined ? null : Number(no));
        }
      });
    },
    async finish(day, scores, keep) {
      together(() => {
        run("delete from day_score where day = ? or day < ?", day, keep.scores);
        for (const row of scores) run("insert into day_score values (?, ?, ?, ?, ?, ?)", row.day, row.player, Number(row.clock), JSON.stringify(row.doors), row.points, row.seconds);
        run("delete from door where round in (select id from round where day < ?)", keep.rounds);
        run("delete from round where day < ?", keep.rounds);
        run("delete from refused where round not in (select id from round where day >= ?)", keep.refused);
        run("delete from session where until <= ?", keep.now);
        run("delete from file where name like 'round/%' and name not in (select name from file where name like 'round/%' order by name desc limit ?)", keep.pastRounds);
        run("update day set final = 1 where day = ?", day);
      });
    },
    async scores(from, to) { return all("select * from day_score where day between ? and ?", from, to).map(scoreFrom); },
    async scoresOf(player) { return all("select * from day_score where player = ? order by day desc", player).map(scoreFrom); },

    async file(name) { return (one("select body from file where name = ?", name)?.body ?? null) as string | null; },
    async putFile(name, text) { run("insert into file values (?, ?) on conflict do update set body = excluded.body", name, text); },
    async files(prefix) { return all("select name from file where substr(name, 1, ?) = ? order by name desc", prefix.length, prefix).map((row) => row.name as string); },

    async count(key, seconds, now) {
      return together(() => {
        run("delete from counter where until <= ?", now);
        return one("insert into counter values (?, ?, 1) on conflict do update set tries = tries + 1 returning tries", key, now + seconds * 1000)!.tries as number;
      });
    },
  };
}

const scoreFrom = (row: Row): ScoreRow => ({ ...(row as unknown as ScoreRow), clock: row.clock === 1, doors: JSON.parse(row.doors as string) });
