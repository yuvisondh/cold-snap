import type { Place } from "../contracts";
import { placeAt, PLACES } from "./places";
import type { Save } from "./save";

/** Left out: two locked switch stations, the childcare centre, and the front doors of family homes. */
const NOT_STAMPED = ["SW20", "SW68", "CC", "VCA", "VCB", "VCC", "VCD", "VCE", "VCF", "VCG"];

export interface Passport {
  /** Every place that can be stamped. */
  places: Place[];
  /** Call as the player moves. Returns the place the first time it is reached, and null every other time. */
  visit(x: number, z: number, now?: number): Place | null;
  /** Found and total for each kind of place. */
  progress(): { use: Place["use"]; found: number; total: number }[];
}

/** Facts for the cards live in data/campus/facts.json with their sources; this module adds none of its own. */
export function openPassport(save: Save): Passport {
  const places = PLACES.filter((place) => !NOT_STAMPED.includes(place.id));
  return {
    places,
    visit(x, z, now = Date.now()) {
      const place = placeAt(x, z);
      return place && places.includes(place) && save.addStamp(place.id, now) ? place : null;
    },
    progress() {
      const found = new Set(save.stamps.map((stamp) => stamp.placeId));
      const uses = [...new Set(places.map((place) => place.use))].sort();
      return uses.map((use) => {
        const all = places.filter((place) => place.use === use);
        return { use, found: all.filter((place) => found.has(place.id)).length, total: all.length };
      });
    },
  };
}
