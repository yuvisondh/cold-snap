/** What is going on right now, as far as the screen is concerned. */
export interface Now {
  /** Close to an elevator that the way uses. */
  ride: boolean;
  /** Off the way, or only just back on it. */
  lost: boolean;
  /** A turn, door or stair is a few steps ahead. */
  turning: boolean;
  /** Something short to say, such as having arrived. */
  note: boolean;
  guided: boolean;
  /** Has walked since the guiding began, or is being walked. */
  gone: boolean;
  /** Without the 3D campus, where people tap through the way themselves. */
  byHand: boolean;
  /** Seconds without a step. */
  still: number;
  /** The first page shows, which holds all there is to choose. */
  atStart: boolean;
  /** Reads the map instead of walking through the campus. */
  onMap: boolean;
  /** A class of theirs begins soon. */
  lesson: boolean;
  /** Came to the station or a bus stop. */
  stop: boolean;
}

export type Moment = "ride" | "lost" | "cue" | "way" | "note" | "pause" | "find" | "class" | "stop" | "clear";

/** Seconds of standing before the screen offers something. */
export const STILL = 2;

/** The one thing the moment calls for. Whatever a person opened themselves goes before all of these. */
export function momentOf(now: Now): Moment {
  if (now.atStart) return "clear";
  if (now.guided) {
    // Whoever has yet to set off sees an arrow to the way, which may lie behind them, and at once that they can be walked there. So does everybody who stops, also before a turn.
    if (!now.lost && !now.byHand && (!now.gone || now.still > STILL)) return "pause";
    if (now.ride) return "ride";
    if (now.lost) return "lost";
    if (now.turning || now.byHand) return "cue";
    return "way";
  }
  if (now.note) return "note";
  if (now.onMap) return "find";
  if (now.lesson) return "class";
  return now.stop ? "stop" : "clear";
}
