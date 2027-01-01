import type { Weather } from "../contracts";
import type { World } from "../world/world";
import { calgary } from "./format";
import { isSnowy } from "./words";

/*
 * The first page always lies in the last light of a fair evening, whatever hour and weather it is. Only the light is borrowed:
 * snow, leaves, trains and the row of controls stay those of now. The campus itself never has it.
 */

export type Season = "july" | "october" | "snow";

/** What lies and grows outside. Until the weather is known, the month decides. */
export function seasonOf(weather: Weather | null, time: number): Season {
  const month = calgary(time).getUTCMonth();
  if (weather ? isSnowy(weather) : month <= 2 || month >= 10) return "snow";
  // Without snow the lawns are green in summer only.
  return month >= 4 && month <= 7 ? "july" : "october";
}

type Evening = NonNullable<World["evening"]>;
const at = (time: string, cloudCover: number): Evening => ({ time: Date.parse(time), cloudCover });
/** Without snow the laptop has one evening for summer and autumn: in summer the sun sets far outside its view. */
const AUTUMN = at("2026-10-15T18:27-06:00", 0.2);
/**
 * For each season an evening whose sky and sun suit the opening view. The sun really stands there at that moment: low beside the
 * tower on a laptop, which it only does from October to February, and just outside the narrow picture of a phone, to the right.
 */
export const EVENINGS: Record<World["tier"], Record<Season, Evening>> = {
  laptop: { july: AUTUMN, october: AUTUMN, snow: at("2026-12-10T16:55-06:00", 0.18) },
  phone: { july: at("2026-07-15T21:20-06:00", 0.12), october: at("2026-10-15T18:22-06:00", 0.15), snow: at("2027-02-10T18:20-06:00", 0.12) },
};
/** What the campus is lit by behind the first page, and what where somebody walks: null, which is the real hour and weather. */
export const lightOf = (view: "start" | "world", tier: World["tier"], season: Season): World["evening"] => (view === "start" ? EVENINGS[tier][season] : null);
