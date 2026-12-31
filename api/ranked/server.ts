/**
 * The daily round, played on the server: one standard Request in, one Response out, so it runs on any host that speaks
 * web standards. The addresses and shapes stand in web/src/ranked/contract.ts.
 *
 * The page is never believed. It sends which door and what was typed; the server knows the clock, the lists and the
 * points. A question leaves only when its door is opened, and an answer only when the player has found it.
 */
import {
  addDays, afterwards, ahead, closesAt, dayOf, drawName, foundIn, limited, marker, momentOf, pointsFor, RULES, SAMPLE, secondsUsed, summed, YES,
  type Board, type Code, type Day, type Door, type Hint, type Kept, type Me, type PastRound, type Question, type Reply, type Round, type Rounds, type Today,
} from "../../web/src/ranked";
import { answerOf, board, cancelled, endOf, finishDue, finishedAt, forgetStanding, isDone, loose, pastRound, placedAt, publish, REST, standingOf, wordsOf, worth, type KeptBoard } from "./days";
import type { DayRow, DoorRow, PlayerRow, RoundRow, Store } from "./store";

/**
 * How somebody becomes a player. Here: one press, and everybody is new. On the open web this is where the code by mail
 * goes: it checks what was sent and gives the scrambled address, so the same person always finds the same player.
 * Give null when the sign-in is not right.
 */
export type SignIn = (body: Record<string, unknown>) => Promise<string | null>;
export const onePress: SignIn = async () => crypto.randomUUID();

export interface Options {
  store: Store;
  now?: () => number;
  signIn?: SignIn;
  /** 0 to 1, for names and the order of doors. */
  random?: () => number;
  /** Who is asking, for the limit on new players. The host must say it: a header alone can be made up. */
  address?: (request: Request) => string;
}

const MAX_BODY = 1000;
/** Nobody types more in 40 seconds; a program does. */
const TRIES = 40;
const SESSION_DAYS = 180;
const COOKIE = "five-doors";
/** The university's Wi-Fi puts thousands behind one address, so this is wide. */
const NEW_PLAYERS = { most: 300, seconds: 600 };
const NEW_NAMES = { most: 20, seconds: 86_400 };

const STATUS: Record<Exclude<Code, "offline">, number> = { form: 400, signedout: 401, unknown: 404, closed: 409, early: 409, slow: 429, resting: 503 };
class Refusal extends Error {
  constructor(readonly code: keyof typeof STATUS) { super(code); }
}
const need = <T>(value: T | null | undefined, code: keyof typeof STATUS): T => {
  if (value === null || value === undefined) throw new Refusal(code);
  return value;
};

export function createRanked({ store, now: clock = Date.now, signIn = onePress, random = safeRandom, address = () => "somebody" }: Options): (request: Request) => Promise<Response> {
  // ---------------------------------------------------------------- players

  const meOf = ({ name, show }: PlayerRow): Me => ({ name, show });

  async function who(request: Request, now: number): Promise<PlayerRow | null> {
    const token = request.headers.get("cookie")?.split(/;\s*/).find((part) => part.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
    if (!token || !/^[0-9a-f]{64}$/.test(token)) return null;
    const id = await store.session(await scramble(token), now);
    const player = id ? await store.player(id) : null;
    const last = dayOf(now);
    if (player && player.last !== last) await store.changePlayer(player.id, { last });
    return player && { ...player, last };
  }

  async function join(request: Request, body: Record<string, unknown>, now: number): Promise<Response> {
    if ((await store.count(`new ${await scramble(address(request))}`, NEW_PLAYERS.seconds, now)) > NEW_PLAYERS.most) throw new Refusal("slow");
    const person = need(await signIn(body), "signedout");
    let player = await store.playerOf(person);
    for (let i = 0; !player && i < 20; i++) {
      const today = dayOf(now);
      const row: PlayerRow = { id: crypto.randomUUID(), person, name: drawName(random), show: null, since: today, last: today };
      if (await store.addPlayer(row)) player = row;
    }
    const token = Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) => byte.toString(16).padStart(2, "0")).join("");
    await store.addSession(await scramble(token), need(player, "resting").id, now + SESSION_DAYS * 86_400_000);
    return reply(201, meOf(player!), { "set-cookie": cookie(request, token, SESSION_DAYS * 86_400) });
  }

  async function rename(player: PlayerRow, now: number): Promise<Me> {
    if ((await store.count(`name ${player.id}`, NEW_NAMES.seconds, now)) > NEW_NAMES.most) throw new Refusal("slow");
    for (let i = 0; i < 20; i++) {
      const name = drawName(random);
      if (name !== player.name && (await store.changePlayer(player.id, { name }))) return meOf({ ...player, name });
    }
    throw new Refusal("resting");
  }

  /** Takes a name off the board at once, without waiting for the next one. */
  async function hide(name: string): Promise<void> {
    const text = await store.file("board");
    if (text) await store.putFile("board", text.replaceAll(`"name":${JSON.stringify(name)}`, '"name":null'));
  }

  // ---------------------------------------------------------------- a round as its player may see it

  async function view(round: RoundRow, now: number): Promise<Round> {
    const past = await pastRound(store, round.day);
    const day = need(await store.day(round.day), "unknown");
    const given = round.doors.flatMap((door, question) => (door?.answer ? [{ question, answer: door.answer }] : []));
    const counts = new Map((await store.counts(round.day, given)).map((count, i) => [given[i]!.question, count]));

    const doors = round.order.map((question, turn): Door => {
      const row = round.doors[question], { type, text, remark, out } = day.questions[question]!;
      const door: Door = {
        door: turn + 1, type, state: "closed", question: null, remark: null, answer: null, points: 0, counts: false, first: 0, others: 0, players: 0, gem: false, aiIdea: false, seconds: 0, after: null,
      };
      if (row) {
        door.question = text;
        door.remark = remark ?? null;
        door.state = row.answer ? "fits" : isDone(round, row, now) ? "nothing" : "open";
      }
      if (out) return { ...door, state: "out" };
      const count = counts.get(question);
      if (row?.answer && count) {
        const answer = answerOf(day.questions[question]!, row.answer);
        const points = worth(answer, row, count.people, count.players);
        const gem = answer.gem && pointsFor(answer, count.people - 1, count.players - 1) === RULES.gem;
        const aiIdea = limited(answer, count.people - 1, count.players - 1);
        Object.assign(door, { answer: row.answer, points, first: row.first ?? points, others: count.people - 1, players: count.players - 1, gem, aiIdea, seconds: row.seconds });
      }
      if (past && row) door.after = afterwards(past.doors[question]!, row.answer);
      return door;
    });

    const turn = doors.findIndex((door) => door.state === "open");
    const open = turn < 0 ? null : round.doors[round.order[turn]!]!;
    const ended = finishedAt(round, day, now);
    const placed = placedAt(round, day, now);
    const { points, seconds, counts: best } = summed(doors.map(({ state, points, seconds }) => (state === "out" ? null : { points, seconds: state === "fits" ? seconds : RULES.seconds })));
    for (const [i, door] of doors.entries()) door.counts = door.state === "fits" && best[i]!;
    return {
      day: round.day, clock: round.clock, doors, points, finished: ended !== null, final: past !== null,
      open: open && {
        door: turn + 1, free: Math.max(0, open.opened + RULES.free * 1000 - now), hint: Math.max(0, open.opened + RULES.hintAfter * 1000 - now),
        ends: round.clock ? Math.max(0, endOf(round, open) - now) : null,
      },
      ...(placed === null ? { place: null, together: null } : await standing(round, day, points, seconds, placed, past, now)),
    };
  }

  /** Place among those with the same clock setting: on the last board, and this player if that board is older than their place. */
  async function standing(round: RoundRow, { questions }: DayRow, points: number, seconds: number, placed: number, past: PastRound | null, now: number): Promise<Pick<Round, "place" | "together">> {
    const counts = round.doors.some(Boolean) && questions.some((question) => !question.out);
    let results: [number, number][], together: Round["together"], more = 0, sum = points;
    if (past) {
      results = round.clock ? past.results : past.noClock.map((sum) => [sum, 0]);
      together = foundIn(past);
    } else {
      const last = await board(store, dayOf(now), now);
      const mine = last.results.find((row) => row.day === round.day);
      if (!mine) return { place: null, together: null };
      results = round.clock ? mine.clock : mine.noClock;
      if (last.made < placed) more = 1;
      // An older board does not know this player's last answer: it shows them with fewer points, or not at all.
      if (last.made < Math.max(placed, ...round.doors.map((door) => (door?.answer ? door.ended! : 0)))) together = null;
      else {
        together = (last.today?.day === round.day ? last.today : last.before)?.together ?? null;
        // Points move while others play. The place has to be the one of their own line on this board, which has the same seconds.
        const own = results.filter(([, time]) => time === seconds).toSorted(([a], [b]) => Math.abs(a - points) - Math.abs(b - points))[0];
        if (own) sum = own[0];
      }
    }
    return { place: counts ? { place: ahead(results, sum, seconds, round.clock) + 1, players: results.length + more } : null, together };
  }

  // ---------------------------------------------------------------- playing

  /** Today's round, or the one from before midnight that is not finished yet. One without an opened door ended at midnight. */
  async function current(player: PlayerRow, now: number): Promise<{ round: RoundRow; day: DayRow }> {
    const today = dayOf(now);
    let round = await store.round(player.id, today);
    if (!round) {
      const late = await store.round(player.id, addDays(today, -1));
      if (late && finishedAt(late, (await store.day(late.day))!, now) === null) round = late;
    }
    const row = need(round, "closed");
    return { round: row, day: need(await store.day(row.day), "closed") };
  }

  async function start(player: PlayerRow, body: Record<string, unknown>, now: number): Promise<Round> {
    if (typeof body.clock !== "boolean") throw new Refusal("form");
    const today = dayOf(now);
    const day = need(await store.day(today), "closed");
    if (cancelled(day) && !(await store.roundsOf(player.id)).some((other) => other.day === today)) throw new Refusal("closed");
    const rest = [...day.questions.keys()].slice(1);
    for (let i = rest.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [rest[i], rest[j]] = [rest[j]!, rest[i]!]; }
    const round = await store.begin({
      id: crypto.randomUUID(), player: player.id, day: today, clock: body.clock, order: [0, ...rest], started: now, doors: day.questions.map(() => null),
    });
    return view(round, now);
  }

  const again = async (round: RoundRow, now: number): Promise<Round> => view((await store.round(round.player, round.day))!, now);

  /** The door the page speaks of: its question and, once it is open, its row. `out`: it counts for nobody any more. */
  function at(round: RoundRow, { questions }: DayRow, body: Record<string, unknown>): { question: number; row: DoorRow | null; out: boolean } {
    const { door } = body;
    if (typeof door !== "number" || !Number.isInteger(door)) throw new Refusal("form");
    if (door < 1 || door > round.order.length) throw new Refusal("unknown");
    const question = round.order[door - 1]!;
    return { question, row: round.doors[question] ?? null, out: questions[question]!.out ?? false };
  }

  async function open(player: PlayerRow, body: Record<string, unknown>, now: number): Promise<Round> {
    const { round, day } = await current(player, now);
    const { question, row, out } = at(round, day, body);
    if (row || out) return view(round, now);
    const opened = [...round.doors.keys()].filter((q) => round.doors[q]);
    if (opened.some((q) => !day.questions[q]!.out && !isDone(round, round.doors[q], now))) throw new Refusal("unknown");
    await store.open(round.id, question, now, opened);
    const after = await again(round, now);
    if (after.doors[(body.door as number) - 1]!.state === "closed") throw new Refusal("unknown");
    return after;
  }

  async function answer(player: PlayerRow, body: Record<string, unknown>, now: number): Promise<Reply> {
    const { text } = body;
    if (typeof text !== "string" || [...text].length > RULES.text) throw new Refusal("form");
    const { round, day } = await current(player, now);
    const { question, row: found, out } = at(round, day, body);
    if (out) return { kind: "already", round: await view(round, now) };
    const row = need(found, "unknown");
    if (row.ended !== null) return { kind: "already", round: await view(round, now) };

    if (isDone(round, row, now)) return { kind: "late", round: await view(round, now) };
    if (row.tries >= TRIES) throw new Refusal("slow");

    const list = day.questions[question]!;
    const typed = text.replace(/\p{C}/gu, " ").trim();
    const when = Math.min(now, endOf(round, row));
    const mark = marker(list)(typed);
    if (mark.state === "right" && !mark.guess) return fits(round, question, list, mark.entry!, { at: when, seconds: secondsUsed(row.opened, when) }, now);
    // A person has refused this text before: then it is known, and nobody is asked about it, neither the player nor the owner.
    const refused = list.no?.includes(loose(typed)) ?? false;
    const doubtful = mark.state === "unsure" || mark.state === "right";
    const words = mark.guess ? mark.entry : refused ? null : mark.inside;
    const offered = await store.attempt(round.id, question, {
      real: mark.state !== "nothing",
      offer: words === null ? null : { words, at: when }, once: !mark.guess,
      refused: doubtful && !refused
        ? { text: typed, note: mark.entry ? `looks like ${mark.state === "right" ? "" : "the wrong answer "}${mark.entry}` : mark.note, at: when, seconds: secondsUsed(row.opened, when) } : null,
    });
    return offered ? { kind: "mean", words: words! } : { kind: "again" };
  }

  /** It counts: the door is done, and now the player sees what the answer is worth. */
  async function fits(round: RoundRow, question: number, list: Question, answer: string, how: { at: number; seconds: number; offered?: number }, now: number): Promise<Reply> {
    const counted = await store.end(round.id, question, { answer, ...how });
    if (!counted) return { kind: "already", round: await again(round, now) };
    const points = pointsFor(answerOf(list, answer), counted.people - 1, counted.players - 1);
    await store.setFirst(round.id, question, points);
    return { kind: "fits", answer, points, others: counted.people - 1, players: counted.players - 1, gem: points === RULES.gem, round: await again(round, now) };
  }

  /** Yes or no to "Do you mean ...?". What was offered stands in the store, so the page cannot say yes to anything else. */
  async function mean(player: PlayerRow, body: Record<string, unknown>, now: number): Promise<Reply> {
    const { yes } = body;
    if (typeof yes !== "boolean") throw new Refusal("form");
    const { round, day } = await current(player, now);
    const { question, row: found, out } = at(round, day, body);
    if (out) return { kind: "already", round: await view(round, now) };
    const row = need(found, "unknown"), { offer } = row;
    if (row.ended !== null) return { kind: "already", round: await view(round, now) };
    // The clock stood still for a yes, but only for a few seconds.
    const still = yes && offer !== null && now <= offer.at + YES;
    if (!still && isDone(round, row, now)) return { kind: "late", round: await view(round, now) };
    if (yes && offer) {
      const when = still ? offer.at : Math.min(now, endOf(round, row));
      return fits(round, question, day.questions[question]!, offer.words, { at: when, seconds: secondsUsed(row.opened, when), offered: offer.at }, now);
    }
    // The text was written down when it came, so after a no it waits for a person like any other.
    if (offer) await store.attempt(round.id, question, { real: true, offer: null, once: false, refused: null });
    return { kind: "again" };
  }

  async function hint(player: PlayerRow, body: Record<string, unknown>, now: number): Promise<Hint> {
    const { round, day } = await current(player, now);
    const { question, row, out } = at(round, day, body);
    if (!row || out || isDone(round, row, now)) throw new Refusal("unknown");
    if (now < row.opened + RULES.hintAfter * 1000) throw new Refusal("early");
    const best = day.questions[question]!.answers.filter((other) => other.group !== "general word").sort((a, b) => b.estimate - a.estimate)[0]!;
    return { letter: [...wordsOf(best)][0]!.toUpperCase() };
  }

  async function pass(player: PlayerRow, body: Record<string, unknown>, now: number): Promise<Round> {
    const { round, day } = await current(player, now);
    const { question, row, out } = at(round, day, body);
    if (out) return view(round, now);
    if (!row) throw new Refusal("unknown");
    if (!isDone(round, row, now)) await store.end(round.id, question, { at: now, answer: null, seconds: 0 });
    return again(round, now);
  }

  // ---------------------------------------------------------------- what everybody may read

  async function today(player: PlayerRow | null, now: number): Promise<Today> {
    const day = dayOf(now);
    const [row, pending, mine] = [await store.day(day), await store.pending(), player ? await store.roundsOf(player.id) : []];
    const next = pending.find((other) => other > day);
    const round = mine.find((other) => other.day === day), before = mine.find((other) => other.day < day);
    return {
      day, types: row && (round || !cancelled(row)) ? row.questions.map((question) => question.type) : null, closes: closesAt(day) - now, next: next ? momentOf(next) - now : null,
      me: player && meOf(player), round: round ? await view(round, now) : null, before: before ? await view(before, now) : null,
      ...(player ? await standingOf(store, player.id) : { week: null, term: null }),
    };
  }

  async function shownBoard(now: number): Promise<Board> {
    const { made, today: now_, before, week, term }: KeptBoard = await board(store, dayOf(now), now);
    const slot = RULES.boardMinutes * 60_000;
    return { version: made, next: (Math.floor(now / slot) + 1) * slot - now, today: now_, before, week, term };
  }

  /** The rounds everybody can read, newest first. Later their lists may come back; only the newest round stays until the next one. */
  const pastDays = async (now: number): Promise<Day[]> =>
    (await store.files("round/")).map((name) => name.slice(6)).filter((day, i) => i === 0 || day >= addDays(dayOf(now), -REST));

  async function past(day: string, now: number): Promise<PastRound> {
    const days = await pastDays(now);
    if (day === "latest" && !days.length) return firstRound();
    const wanted = day === "latest" ? days[0]! : day;
    if (!days.includes(wanted)) throw new Refusal("unknown");
    return need(await pastRound(store, wanted), "unknown");
  }

  async function keptAbout(player: PlayerRow, now: number): Promise<Kept> {
    const rounds: Round[] = [];
    for (const round of await store.roundsOf(player.id)) rounds.push(await view(round, now));
    return { me: meOf(player), since: player.since, last: player.last, rounds, points: (await store.scoresOf(player.id)).map(({ day, points }) => ({ day, points })) };
  }

  // ---------------------------------------------------------------- addresses

  async function handle(request: Request): Promise<Response> {
    const now = clock();
    const url = new URL(request.url);
    const path = url.pathname.replace(/^.*\/ranked\/?/, "").replace(/\/$/, "");
    const what = `${request.method} ${path}`;
    if (request.method !== "GET" && !fromOurPage(request, url)) throw new Refusal("form");
    await finishDue(store, now);

    if (what === "GET board") return reply(200, await shownBoard(now), { "cache-control": "public, max-age=30" });
    if (what === "GET rounds") return reply(200, { days: await pastDays(now) } satisfies Rounds, { "cache-control": "public, max-age=300" });
    if (what.startsWith("GET rounds/")) return reply(200, await past(path.slice(7), now), { "cache-control": "public, max-age=300" });

    const player = await who(request, now);
    if (what === "GET today") return reply(200, await today(player, now));
    const body = request.method === "POST" ? await readBody(request) : {};
    if (what === "POST player") return player ? reply(200, meOf(player)) : join(request, body, now);
    const me = need(player, "signedout");
    switch (what) {
      case "POST name": return reply(200, await rename(me, now));
      case "POST show":
        if (typeof body.show !== "boolean") throw new Refusal("form");
        await store.changePlayer(me.id, { show: body.show });
        if (!body.show) await hide(me.name);
        return reply(200, meOf({ ...me, show: body.show }));
      case "GET me": return reply(200, await keptAbout(me, now));
      case "DELETE me":
        await store.forget(me.id);
        await forgetStanding(store, me.id);
        await hide(me.name);
        return reply(200, {}, { "set-cookie": cookie(request, "", 0) });
      case "POST round": return reply(200, await start(me, body, now));
      case "GET round": return reply(200, await view((await current(me, now)).round, now));
      case "POST open": return reply(200, await open(me, body, now));
      case "POST answer": return reply(200, await answer(me, body, now));
      case "POST mean": return reply(200, await mean(me, body, now));
      case "POST hint": return reply(200, await hint(me, body, now));
      case "POST pass": return reply(200, await pass(me, body, now));
      default: throw new Refusal("unknown");
    }
  }

  return async (request) => {
    try {
      return await handle(request);
    } catch (error) {
      const code = error instanceof Refusal ? error.code : "resting";
      if (!(error instanceof Refusal)) console.error("Five Doors failed", error);
      return reply(STATUS[code], { error: code });
    }
  };
}

/** Before the first real round is final, everybody can try our made-up one. Nobody has played it. */
function firstRound(): PastRound {
  const day = { day: "2026-12-25", questions: SAMPLE, final: true };
  return publish(day, SAMPLE.map(() => ({ players: 0, people: new Map() })), [], true);
}

/** Other sites cannot send this content type, nor our own address as theirs. */
function fromOurPage(request: Request, url: URL): boolean {
  if (request.headers.get("origin") !== url.origin) return false;
  return request.method !== "POST" || /^application\/json\b/.test(request.headers.get("content-type") ?? "");
}

const cookie = (request: Request, token: string, seconds: number): string =>
  `${COOKIE}=${token}; Path=/api/ranked; HttpOnly; SameSite=Strict; Max-Age=${seconds}${new URL(request.url).protocol === "https:" ? "; Secure" : ""}`;

const safeRandom = (): number => crypto.getRandomValues(new Uint32Array(1))[0]! / 2 ** 32;

async function scramble(text: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function reply(status: number, body: object, headers: Record<string, string> = {}): Response {
  return Response.json(body, { status, headers: { "cache-control": "no-store", "x-content-type-options": "nosniff", ...headers } });
}

/** Reads at most MAX_BODY bytes, whatever the sender claims the length is. */
async function readBody(request: Request): Promise<Record<string, unknown>> {
  const reader = request.body?.getReader();
  const decoder = new TextDecoder();
  let text = "";
  for (let size = 0; reader; ) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY) {
      await reader.cancel();
      throw new Refusal("form");
    }
    text += decoder.decode(value, { stream: true });
  }
  let body: unknown;
  try { body = JSON.parse(text); } catch { body = null; }
  if (typeof body !== "object" || body === null || Array.isArray(body)) throw new Refusal("form");
  return body as Record<string, unknown>;
}
