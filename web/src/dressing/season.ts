import type { Moment } from "../crowd/schedule";

/**
 * What stands outside changes four times a year:
 *   winter  1 November to 10 April: sand boxes, shovels and ropes are out, chairs are stored
 *   spring  11 April to 31 May: chairs are back, often between the last heaps of snow
 *   summer  June to mid September: flowers in the tubs
 *   autumn  mid September to 31 October: chairs still out, classes back, most bicycles
 */
export const SEASONS = ["winter", "spring", "summer", "autumn"] as const;
export type Season = (typeof SEASONS)[number];

export function seasonOf({ month, date }: Pick<Moment, "month" | "date">): Season {
  const day = month * 100 + date;
  return day >= 1101 || day <= 410 ? "winter" : day <= 531 ? "spring" : day <= 915 ? "summer" : "autumn";
}

/** When a thing is out, as data/osm/dressing.json and data/city/dressing.json write it. Without it, always. */
export type When = "winter" | "warm";

export const isOut = (when: When | undefined, season: Season): boolean => !when || (when === "winter") === (season === "winter");
