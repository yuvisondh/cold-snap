/**
 * The leaderboard: one standard Request in, one Response out, so it runs on any host that speaks web standards.
 *
 * GET  /api/scores?day=2027-01-15&friends=CODE,CODE   the day's weather, top 50, and those friends
 * GET  /api/scores?day=2027-01-15&ghost=CODE          one friend's recording
 * POST /api/scores  {player, nickname, day, recording}   today's ranked run, once per player
 *
 * The server never believes a time: it replays the recording and works the time out itself.
 * It keeps a nickname, a hash of a random id, and a path across the campus. No accounts, addresses or locations.
 */
import type { Weather } from "../web/src/contracts";
import { challengeFor, dayOf, FIRST_DAY } from "../web/src/game/challenge";
import { checkRun } from "../web/src/game/check";
import { cleanNickname, FRIEND_CODE, friendCode, MAX_FRIENDS, nicknameProblem } from "../web/src/game/people";
import { MAX_RECORDING } from "../web/src/game/recording";

/** Bytes: the longest recording, a nickname in any script, and the rest of the form. */
export const MAX_BODY = MAX_RECORDING + 512;
const TOP = 50;
/** A run that began before midnight may arrive this much after it. */
const GRACE_MS = 15 * 60_000;
/** Tries in ten minutes. The university's Wi-Fi puts thousands of people behind one address, so that limit is wide. */
const WINDOW_S = 600;
const TRIES = { player: 10, sending: 300, reading: 3000 };

export interface Entry { code: string; nickname: string; ms: number; indoorShare: number; recording: string }
export type Ranked = Entry & { rank: number };

/** Where scores are kept. The hosting step picks a database and writes one of these for it. */
export interface ScoreStore {
  /** Adds a run and returns its rank, or null when that code already has one that day. Must be atomic. */
  add(day: string, entry: Entry): Promise<number | null>;
  /** Fastest first; for equal times, whoever came first. */
  top(day: string, count: number): Promise<Ranked[]>;
  find(day: string, codes: string[]): Promise<Ranked[]>;
  weather(day: string): Promise<Weather | null>;
  /** Keeps the first weather given for a day and returns the one that is kept. Must be atomic. */
  fixWeather(day: string, weather: Weather): Promise<Weather>;
  /** Counts one try under a key and returns how many there were within the window. Forgets keys afterwards. */
  count(key: string, seconds: number): Promise<number>;
}

export interface Options {
  store: ScoreStore;
  /** The race weather for the Calgary day around a moment. Asked once a day; the answer then stays. */
  weather: (noon: number) => Promise<Weather>;
  now?: () => number;
  /** Who is asking. The default header can be faked unless the host sets it, so check this when choosing one. */
  address?: (request: Request) => string;
}

class Refusal extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export function createScores(options: Options): (request: Request) => Promise<Response> {
  const { store, weather, now = Date.now, address = firstForwarded } = options;

  async function limit(kind: keyof typeof TRIES, who: string): Promise<void> {
    // Only a short hash is counted, and the store forgets it after ten minutes.
    const key = `${kind}:${await friendCode(`${dayOf(now())} ${who}`)}`;
    if ((await store.count(key, WINDOW_S)) > TRIES[kind]) throw new Refusal(429, "Too many tries. Wait ten minutes and try again.");
  }

  async function weatherOf(day: string): Promise<Weather> {
    const known = await store.weather(day);
    if (known) return known;
    let found: Weather;
    try { found = await weather(noonOf(day)); } catch { throw new Refusal(503, "Today's weather is not available yet. Try again soon."); }
    return store.fixWeather(day, found);
  }

  async function read(url: URL): Promise<object> {
    const today = dayOf(now());
    const day = url.searchParams.get("day") ?? today;
    if (!isDay(day) || day < FIRST_DAY || day > today) throw new Refusal(400, "There is no race on that day.");

    const ghost = url.searchParams.get("ghost");
    if (ghost !== null) {
      const [entry] = FRIEND_CODE.test(ghost) ? await store.find(day, [ghost]) : [];
      if (!entry) throw new Refusal(404, "No run was found for that code.");
      return { nickname: entry.nickname, ms: entry.ms, recording: entry.recording };
    }

    const codes = (url.searchParams.get("friends") ?? "").split(",").filter((c) => FRIEND_CODE.test(c)).slice(0, MAX_FRIENDS + 1); // and yourself
    const row = ({ rank, nickname, ms, indoorShare, code }: Ranked) =>
      ({ rank, nickname, ms, indoorShare, code: codes.includes(code) ? code : null });
    const [top, friends, dayWeather] = await Promise.all([
      store.top(day, TOP), store.find(day, codes), day === today ? weatherOf(day) : store.weather(day),
    ]);
    return { day, number: challengeFor(noonOf(day)).number, weather: dayWeather, top: top.map(row), friends: friends.map(row) };
  }

  async function submit(request: Request): Promise<object> {
    // Other sites cannot send this type without asking first, which stops them from posting in a visitor's name.
    if (!request.headers.get("content-type")?.startsWith("application/json")) throw new Refusal(415, "Send the run as JSON.");
    const { player, nickname, day, recording } = parse(await readBody(request));
    await limit("player", player);

    if (day !== dayOf(now()) && day !== dayOf(now() - GRACE_MS)) throw new Refusal(409, "That race is over. Today has a new one.");
    const problem = nicknameProblem(nickname);
    if (problem) throw new Refusal(422, problem);

    const check = checkRun(challengeFor(noonOf(day)), await weatherOf(day), recording);
    if (!check.ok) throw new Refusal(422, `${check.reason}.`);

    const { finishMs, indoorShare } = check.progress;
    const code = await friendCode(player);
    const rank = await store.add(day, { code, nickname: cleanNickname(nickname), ms: finishMs!, indoorShare, recording });
    if (rank === null) throw new Refusal(409, "You already have a ranked run today.");
    return { ms: finishMs, indoorShare, rank, code };
  }

  return async (request) => {
    try {
      if (request.method === "GET") {
        await limit("reading", address(request));
        return reply(200, await read(new URL(request.url)));
      }
      if (request.method === "POST") {
        await limit("sending", address(request));
        return reply(201, await submit(request));
      }
      throw new Refusal(405, "Only GET and POST work here.");
    } catch (error) {
      if (error instanceof Refusal) return reply(error.status, { error: error.message });
      console.error("scores failed", error);
      return reply(500, { error: "Something went wrong. Try again later." });
    }
  };
}

function reply(status: number, body: object): Response {
  const headers: Record<string, string> = { "cache-control": "no-store" };
  if (status === 429) headers["retry-after"] = String(WINDOW_S);
  if (status === 405) headers.allow = "GET, POST";
  return Response.json(body, { status, headers });
}

const noonOf = (day: string): number => Date.parse(day) + 18 * 3_600_000;
const isDay = (text: string): boolean => /^\d{4}-\d\d-\d\d$/.test(text) && !Number.isNaN(Date.parse(text));
const firstForwarded = (request: Request): string => request.headers.get("x-forwarded-for")?.split(",")[0]!.trim() || "unknown";

/** Reads at most MAX_BODY bytes, whatever the sender claims the length is. */
async function readBody(request: Request): Promise<string> {
  const reader = request.body?.getReader();
  const decoder = new TextDecoder();
  let text = "";
  for (let size = 0; reader; ) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY) {
      await reader.cancel();
      throw new Refusal(413, "That run is too long to send.");
    }
    text += decoder.decode(value, { stream: true });
  }
  return text;
}

function parse(text: string): { player: string; nickname: string; day: string; recording: string } {
  let body: Record<string, unknown> | null;
  try { body = JSON.parse(text); } catch { body = null; }
  const { player, nickname, day, recording } = body ?? {};
  if (typeof player !== "string" || !/^[0-9a-f]{32}$/.test(player) || typeof nickname !== "string" ||
      typeof day !== "string" || !isDay(day) || typeof recording !== "string") {
    throw new Refusal(400, "The run was not sent in the right form.");
  }
  return { player, nickname, day, recording };
}

/** Scores kept in memory, for tests and local use. They vanish when the program stops. */
export function memoryStore(now: () => number = Date.now): ScoreStore {
  const runs = new Map<string, Entry[]>();
  const weathers = new Map<string, Weather>();
  const counts = new Map<string, { until: number; tries: number }>();
  const ranked = (day: string): Ranked[] => (runs.get(day) ?? []).map((entry, i) => ({ ...entry, rank: i + 1 }));
  return {
    async add(day, entry) {
      const list = runs.get(day) ?? [];
      if (list.some((other) => other.code === entry.code)) return null;
      const slower = list.findIndex((other) => other.ms > entry.ms);
      const place = slower < 0 ? list.length : slower;
      runs.set(day, list.toSpliced(place, 0, entry));
      return place + 1;
    },
    async top(day, count) { return ranked(day).slice(0, count); },
    async find(day, codes) { return ranked(day).filter((entry) => codes.includes(entry.code)); },
    async weather(day) { return weathers.get(day) ?? null; },
    async fixWeather(day, weather) {
      if (!weathers.has(day)) weathers.set(day, weather);
      return weathers.get(day)!;
    },
    async count(key, seconds) {
      for (const [old, { until }] of counts) if (until <= now()) counts.delete(old);
      const entry = counts.get(key) ?? { until: now() + seconds * 1000, tries: 0 };
      entry.tries++;
      counts.set(key, entry);
      return entry.tries;
    },
  };
}

// TEMPORARY, for `npm run dev` only. The hosting step replaces everything below with a real store:
//   const handler = createScores({ store: databaseStore(), weather: async (noon) => (await weatherOfTheDay(noon)).weather });
//   export { handler as GET, handler as POST };

/** Stand-in until web/src/weather/live.ts is merged: then use its `weatherOfTheDay`, as in the lines above. */
const STAND_IN_WEATHER: Weather = {
  temperature: -8, feelsLike: -13, windSpeed: 3, windFrom: 290, cloudCover: 0.4,
  precipitation: "none", intensity: 0, snowDepth: 0, wetness: 0,
};

let local: ReturnType<typeof createScores> | null = null;

/** Scores in memory would vanish and differ between servers, so anywhere but in development this refuses to be the board. */
async function temporary(request: Request): Promise<Response> {
  if (process.env.NODE_ENV !== "development") return reply(503, { error: "The leaderboard is not set up yet." });
  local ??= createScores({ store: memoryStore(), weather: async () => STAND_IN_WEATHER });
  return local(request);
}

export { temporary as GET, temporary as POST };
