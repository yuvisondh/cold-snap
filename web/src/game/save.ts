import { dayOf, type Challenge } from "./challenge";
import { FRIEND_CODE, MAX_FRIENDS } from "./people";
import { decode } from "./recording";

/** One text slot that may be missing, full or broken. `set` says whether it worked. */
export interface Disk { get(): string | null; set(text: string): boolean }

export function browserDisk(key = "cold-snap"): Disk {
  return {
    get: () => localStorage.getItem(key),
    set: (text) => { localStorage.setItem(key, text); return true; },
  };
}

export interface Best { ms: number; day: string; /** Missing for older bests, to save space. */ recording?: string }
export interface Today { day: string; recording: string | null; /** Reached the leaderboard, or can no longer do so. */ sent: boolean }

interface Data {
  /** Secret random id. It proves a leaderboard entry is yours, so never show it; show the friend code instead. */
  player: string;
  nickname: string;
  friends: string[];
  daysPlayed: number;
  lastDay: string;
  today: Today | null;
  /** By "STATION>ICT". */
  bests: Record<string, Best>;
  /** Place id to the Unix time of the first visit. */
  stamps: Record<string, number>;
}

/** How many personal bests keep a ghost. Each takes about 4 KB. */
const KEPT_GHOSTS = 30;
const DAY = /^\d{4}-\d\d-\d\d$/;

/** Everything a player keeps between visits, in this browser only. */
export class Save {
  /** False when the browser refuses to store things: play goes on, but nothing is kept after closing the page. */
  working = true;
  private data: Data;

  constructor(private readonly disk: Disk | null) {
    this.data = this.read() ?? tidy({});
    this.write();
  }

  get player() { return this.data.player; }
  get nickname() { return this.data.nickname; }
  /** Friend codes, not nicknames. */
  get friends(): readonly string[] { return this.data.friends; }
  /** Days with at least one finished race. It only ever goes up. */
  get daysPlayed() { return this.data.daysPlayed; }
  get today(): Today | null { return this.data.today; }
  get bests(): Readonly<Record<string, Best>> { return this.data.bests; }
  get stamps(): { placeId: string; at: number }[] {
    return Object.entries(this.data.stamps).map(([placeId, at]) => ({ placeId, at }));
  }

  bestOf(race: Challenge): Best | null { return this.data.bests[raceId(race)] ?? null; }
  hasRacedToday(now = Date.now()): boolean { return this.data.today?.day === dayOf(now); }

  setNickname(name: string): void { this.change((d) => { d.nickname = name; }); }
  /** Takes a code as people type it, such as "abcd-2345". False when it is not a friend code. */
  addFriend(typed: string): boolean {
    const code = typed.toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (!FRIEND_CODE.test(code)) return false;
    this.change((d) => { if (!d.friends.includes(code)) d.friends = [...d.friends, code].slice(-MAX_FRIENDS); });
    return true;
  }
  removeFriend(code: string): void { this.change((d) => { d.friends = d.friends.filter((c) => c !== code); }); }
  /** Returns false when the place already had its stamp. */
  addStamp(placeId: string, at = Date.now()): boolean {
    if (Object.hasOwn(this.data.stamps, placeId)) return false;
    this.change((d) => { d.stamps[placeId] ??= at; });
    return true;
  }
  /** Spends the day's ranked run. False when it was already spent. */
  useRankedRun(day: string): boolean {
    let free = false;
    this.change((d) => {
      free = d.today?.day !== day;
      if (free) d.today = { day, recording: null, sent: false };
    });
    return free;
  }
  markSent(day: string): void { this.change((d) => { if (d.today?.day === day) d.today.sent = true; }); }

  /** Keeps a finished run and says whether it is a personal best. */
  addRun(race: Challenge, ms: number, recording: string, ranked: boolean): boolean {
    let best = false;
    this.change((d) => {
      if (race.date > d.lastDay) {
        d.daysPlayed++;
        d.lastDay = race.date;
      }
      if (ranked && d.today?.day === race.date) d.today.recording = recording;
      const id = raceId(race);
      best = ms < (d.bests[id]?.ms ?? Infinity);
      if (!best) return;
      delete d.bests[id]; // so that it moves to the end, as the newest
      d.bests[id] = { ms, day: race.date, recording };
      const withGhost = Object.values(d.bests).filter((b) => b.recording);
      for (const old of withGhost.slice(0, -KEPT_GHOSTS)) delete old.recording;
    });
    return best;
  }

  /** Reads before writing, because another tab may have saved something since. */
  private change(edit: (data: Data) => void): void {
    if (this.working) this.data = this.read() ?? this.data;
    edit(this.data);
    this.write();
  }

  private read(): Data | null {
    try {
      const text = this.disk?.get();
      return text ? tidy(JSON.parse(text)) : null;
    } catch {
      return null;
    }
  }

  private write(): void {
    try {
      this.working = this.disk?.set(JSON.stringify(this.data)) ?? false;
    } catch {
      this.working = false;
    }
  }
}

/** Opens the player's save. Pass null to keep everything in memory only. */
export const openSave = (disk: Disk | null = browserDisk()): Save => new Save(disk);

export const raceId = (race: Challenge): string => `${race.from.id}>${race.to.id}`;

export const newPlayer = (): string =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");

/** Turns anything into a valid save, keeping each part that makes sense. */
function tidy(raw: unknown): Data {
  const from = record(raw);
  const count = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);
  const day = (v: unknown) => (typeof v === "string" && DAY.test(v) ? v : null);
  const run = (v: unknown) => (typeof v === "string" && decode(v) ? v : null);

  const bests: Data["bests"] = {};
  for (const [id, value] of Object.entries(record(from.bests))) {
    const best = record(value);
    const ms = count(best.ms), on = day(best.day), recording = run(best.recording);
    if (ms !== null && on) bests[id] = { ms, day: on, ...(recording && { recording }) };
  }
  const stamps: Data["stamps"] = {};
  for (const [id, value] of Object.entries(record(from.stamps))) {
    const at = count(value);
    if (at !== null) stamps[id] = at;
  }
  const today = record(from.today);
  const todayDay = day(today.day);
  return {
    player: typeof from.player === "string" && /^[0-9a-f]{32}$/.test(from.player) ? from.player : newPlayer(),
    nickname: typeof from.nickname === "string" ? from.nickname.slice(0, 40) : "",
    friends: Array.isArray(from.friends) ? from.friends.filter((c) => FRIEND_CODE.test(c)).slice(-MAX_FRIENDS) : [],
    daysPlayed: Math.floor(count(from.daysPlayed) ?? 0),
    lastDay: day(from.lastDay) ?? "",
    today: todayDay ? { day: todayDay, recording: run(today.recording), sent: today.sent === true } : null,
    bests,
    stamps,
  };
}

const record = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
