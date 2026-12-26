/** What is going on right now, as far as the screen is concerned. */
export interface Now {
  racing: boolean;
  /** Close to an elevator that the way uses. */
  ride: boolean;
  /** Off the way, or only just back on it. */
  lost: boolean;
  /** A turn, door or stair is a few steps ahead. */
  turning: boolean;
  /** Something short to say, such as a place entered for the first time. */
  note: boolean;
  guided: boolean;
  /** Has walked since the guiding began. */
  gone: boolean;
  /** Seconds without a step. */
  still: number;
  /** Has walked at all since arriving. */
  stepped: boolean;
  /** Came to the station or a bus stop. */
  stop: boolean;
}

export type Moment = "race" | "ride" | "lost" | "cue" | "way" | "note" | "pause" | "arrive" | "rest" | "stop" | "clear";

/** Seconds of standing before the screen offers something. */
export const STILL = 2;

/** The one thing the moment calls for. Whatever a person opened themselves goes before all of these. */
export function momentOf(now: Now): Moment {
  if (now.racing) return "race";
  if (now.guided) {
    if (now.ride) return "ride";
    if (now.lost) return "lost";
    // Whoever has yet to set off, or stands at a turn, wants to know where to go. A stop on the way asks for more.
    if (now.turning || !now.gone) return "cue";
    return now.still > STILL ? "pause" : "way";
  }
  if (now.note) return "note";
  if (!now.stepped) return "arrive";
  if (now.still > STILL) return "rest";
  return now.stop ? "stop" : "clear";
}
