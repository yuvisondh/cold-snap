/** How the page speaks to the server. A past round played with `practice` answers the same calls, so one screen serves both. */
import type { Board, Code, Hint, Kept, Me, PastRound, Reply, Round, Rounds, Today, Trouble } from "./contract";

/** Thrown by every call that did not work. The page chooses the words for each code. */
export class RankedError extends Error {
  constructor(readonly code: Code) { super(code); }
}

export interface Play {
  round(): Promise<Round>;
  open(door: number): Promise<Round>;
  answer(door: number, text: string): Promise<Reply>;
  /** Yes or no to "Do you mean ...?". */
  mean(door: number, yes: boolean): Promise<Reply>;
  hint(door: number): Promise<Hint>;
  pass(door: number): Promise<Round>;
}

async function ask<T>(method: "GET" | "POST" | "DELETE", path: string, body: object = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api/ranked/${path}`, method === "POST" ? { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : { method });
  } catch {
    throw new RankedError("offline");
  }
  const data = (await response.json().catch(() => null)) as (T & Partial<Trouble>) | null;
  if (!response.ok || !data) throw new RankedError(data?.error ?? "resting");
  return data;
}

/** Today's round. */
export const live: Play = {
  round: () => ask("GET", "round"),
  open: (door) => ask("POST", "open", { door }),
  answer: (door, text) => ask("POST", "answer", { door, text }),
  mean: (door, yes) => ask("POST", "mean", { door, yes }),
  hint: (door) => ask("POST", "hint", { door }),
  pass: (door) => ask("POST", "pass", { door }),
};

export const server = {
  today: () => ask<Today>("GET", "today"),
  /** Makes a player and signs in. Asked again, it gives the same one. */
  join: () => ask<Me>("POST", "player"),
  drawName: () => ask<Me>("POST", "name"),
  show: (show: boolean) => ask<Me>("POST", "show", { show }),
  /** Starts today's round, or gives the one that was started. */
  start: (clock: boolean) => ask<Round>("POST", "round", { clock }),
  board: () => ask<Board>("GET", "board"),
  rounds: () => ask<Rounds>("GET", "rounds"),
  past: (day: string) => ask<PastRound>("GET", `rounds/${day}`),
  kept: () => ask<Kept>("GET", "me"),
  leave: () => ask<object>("DELETE", "me"),
};
