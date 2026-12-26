import type { Weather } from "../contracts";
import { friendCode } from "./people";
import type { Save } from "./save";

/** What api/scores.ts answers. */
export interface Row {
  rank: number;
  nickname: string;
  ms: number;
  indoorShare: number;
  /** Only filled for you and your friends. */
  code: string | null;
}
export interface Board {
  day: string;
  number: number;
  /** Race in exactly this weather: the server checks runs against it. Null for a past day nobody raced. */
  weather: Weather | null;
  top: Row[];
  /** You and your friends, fastest first. */
  friends: Row[];
}
export type Submitted =
  | { ok: true; ms: number; rank: number; code: string }
  /** `retry` is true when the same run can be sent again later, for example after losing the connection. */
  | { ok: false; reason: string; retry: boolean };

type Send = typeof fetch;
const ADDRESS = "/api/scores";
const PATIENCE_MS = 8000;

/** The leaderboard for a day (today when left out), or null when it cannot be reached. The game works without it. */
export async function loadScores(save: Save, send: Send = fetch, day?: string): Promise<Board | null> {
  try {
    const query = new URLSearchParams({ friends: [await friendCode(save.player), ...save.friends].join(",") });
    if (day) query.set("day", day);
    return await ask<Board>(send, `${ADDRESS}?${query}`);
  } catch {
    return null;
  }
}

/** A friend's recorded run, for `ghostAt`, or null. */
export async function loadGhost(code: string, day: string, send: Send = fetch): Promise<{ nickname: string; ms: number; recording: string } | null> {
  try {
    return await ask(send, `${ADDRESS}?${new URLSearchParams({ ghost: code, day })}`);
  } catch {
    return null;
  }
}

/** Sends today's finished ranked run with the saved nickname. Safe to call again: the server keeps the first one. */
export async function submitRun(save: Save, send: Send = fetch): Promise<Submitted> {
  const { today } = save;
  if (!today?.recording) return { ok: false, reason: "There is no finished ranked run to send.", retry: false };
  try {
    const body = JSON.stringify({ player: save.player, nickname: save.nickname, day: today.day, recording: today.recording });
    const reply = await send(ADDRESS, {
      method: "POST", body, headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(PATIENCE_MS),
    });
    const answer = (await reply.json()) as { error?: string; ms: number; rank: number; code: string };
    if (reply.ok) {
      save.markSent(today.day);
      return { ok: true, ms: answer.ms, rank: answer.rank, code: answer.code };
    }
    // 409: this run already arrived, or its day is over. Either way there is nothing left to send.
    if (reply.status === 409) save.markSent(today.day);
    return { ok: false, reason: answer.error ?? "The leaderboard did not accept this run.", retry: reply.status === 429 || reply.status >= 500 };
  } catch {
    return { ok: false, reason: "The leaderboard cannot be reached. Your run is kept; try again later.", retry: true };
  }
}

async function ask<T>(send: Send, address: string): Promise<T | null> {
  const reply = await send(address, { signal: AbortSignal.timeout(PATIENCE_MS) });
  if (!reply.ok || !reply.headers.get("content-type")?.includes("json")) return null;
  return (await reply.json()) as T;
}
