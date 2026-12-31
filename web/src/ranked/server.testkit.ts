/** Players for the server's tests: they speak to it as the page does, with a cookie of their own, and time moves by hand. */
import { createRanked, type Options } from "../../../api/ranked/server";
import type { DayRow, Store } from "../../../api/ranked/store";
import { seeded } from "../world/random";
import { readList, type Board, type Question, type Reply, type Round, type Today } from "./index";

const SITE = "http://localhost:5173";

/**
 * Six questions, one of each type, whose every answer holds "zq", so a test can see at once when one leaves the server too early.
 * Door 1 is made for sums: "zqcommon" is what nearly everybody says, "zqrare..." what nobody else does.
 */
export const SECRET: Question[] = [0, 1, 2, 3, 4, 5].map((n) => readList(`t${n + 1}`, `
question: Name a secret thing number ${n + 1}?
type: ${["Home", "Nature", "People", "Making", "Words", "Body"][n]}
counts: only the zq words.
gems: zqgem${n}
ai picks: zqrobotic
[first thought]
zqcommon = everyday
zqusual
[common]
zqmiddling
zqordinary
[less common]
zqseldom
[rare]
zqgem${n}
zqrobotic
zqunheard
zqfaraway
[not right]
zqmistake
`));

export class Player {
  cookie = "";
  readonly seen: string[] = [];
  constructor(private server: (request: Request) => Promise<Response>) {}

  /** Exactly what is given is sent, so a test can also send wrong things. */
  async raw(method: string, path: string, body?: string, headers: Record<string, string> = { "content-type": "application/json", origin: SITE }): Promise<Response> {
    const response = await this.server(new Request(`${SITE}/api/ranked/${path}`, { method, headers: { cookie: this.cookie, ...headers }, body }));
    this.cookie = response.headers.get("set-cookie")?.split(";")[0] ?? this.cookie;
    this.seen.push(await response.clone().text());
    return response;
  }
  async post<T = Round>(path: string, body: object = {}): Promise<T> { return (await this.raw("POST", path, JSON.stringify(body))).json() as Promise<T>; }
  async get<T>(path: string): Promise<T> { return (await this.raw("GET", path)).json() as Promise<T>; }

  async join(clock = true): Promise<Round> { await this.post("player"); return this.post("round", { clock }); }
  open(door: number) { return this.post("open", { door }); }
  say(door: number, text: string) { return this.post<Reply>("answer", { door, text }); }
  /** Yes or no to "Do you mean ...?". */
  mean(door: number, yes: boolean) { return this.post<Reply>("mean", { door, yes }); }
  today() { return this.get<Today>("today"); }
  board() { return this.get<Board>("board"); }
}

export interface Game {
  store: Store;
  time: { now: number };
  player: () => Player;
  /** Opens a door and answers it `seconds` after the free ones. */
  play: (player: Player, door: number, text: string, seconds?: number) => Promise<Reply>;
  /** All doors, in the order of the round, with the same word (or one word each). */
  playAll: (player: Player, words: string | string[], seconds?: number) => Promise<Round>;
}

export const at = (text: string): number => Date.parse(`${text}-06:00`);

export async function newGame(store: Store, start = "2027-01-15T12:00:00", days = ["2027-01-15"], options: Partial<Options> = {}): Promise<Game> {
  const time = { now: at(start) };
  for (const day of days) await store.addDay({ day, questions: SECRET, final: false } satisfies DayRow);
  const server = createRanked({ store, now: () => time.now, random: seeded(3), ...options });
  const game: Game = {
    store, time, player: () => new Player(server),
    async play(player, door, text, seconds = 5) {
      await player.open(door);
      time.now += (3 + seconds) * 1000;
      const reply = await player.say(door, text);
      time.now += 1000;
      return reply;
    },
    async playAll(player, words, seconds = 5) {
      let round!: Round;
      for (let door = 1; door <= SECRET.length; door++) {
        const reply = await game.play(player, door, typeof words === "string" ? words : words[door - 1]!, seconds);
        if (!("round" in reply)) round = await player.post("pass", { door });
        else round = reply.round;
      }
      return round;
    },
  };
  return game;
}
