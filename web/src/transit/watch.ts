import type { Alert, Live } from "../../../api/live";
import { isFresh } from "./timetable";

const EVERY = 25_000;
let live: Live | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;

/** The newest live data, or null before the first answer or without a network. */
export const latest = (): Live | null => live;

/**
 * Starts asking for live data every 25 s, or every 5 minutes while there is none to have. Safe to
 * call more than once. Hidden tabs do not ask.
 */
export function watchLive(url = "/api/live"): void {
  if (timer !== undefined) return;
  const ask = async () => {
    let wait = EVERY;
    if (!globalThis.document?.hidden) {
      try {
        const response = await fetch(url, { signal: AbortSignal.timeout(15_000) });
        const answer = (await response.json()) as Live;
        if (!response.ok || typeof answer.at !== "number") throw new Error("no live data");
        live = answer;
      } catch {
        // The timetable takes over once the last answer is too old. Keep trying while it is not.
        if (!isFresh(live, Date.now())) wait = 5 * 60_000;
      }
    }
    timer = setTimeout(ask, wait);
  };
  timer = setTimeout(ask, 0);
}

export function stopWatching(): void {
  clearTimeout(timer);
  timer = undefined;
  live = null;
}

/** Seconds since the City made the live data in use, or null when the timetable is used instead. */
export const liveAge = (now: number): number | null => (isFresh(live, now) ? Math.max(0, Math.round((now - live.at) / 1000)) : null);

/** Notices for campus routes. Plain text: show with textContent, never as HTML. */
export const alertsNow = (now: number): Alert[] => (isFresh(live, now) ? live.alerts : []);
