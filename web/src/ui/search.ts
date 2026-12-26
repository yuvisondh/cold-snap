import places from "../../../data/campus/places.json";
import type { Place } from "../contracts";

/** Anywhere the interface can send someone: a place on campus or the C-Train station. */
export interface Spot {
  id: string;
  name: string;
  use: Place["use"] | "transit";
  x: number;
  z: number;
  also: string[];
  /** City building shapes, for places that are buildings. */
  shapes?: string[];
}

/** Between the two platforms, Calgary Transit stops 6816 and 8566. */
export const STATION: Spot = {
  id: "STATION", name: "University Station", use: "transit", x: 423, z: -251,
  also: ["C-Train", "CTrain", "LRT", "Train", "Red Line", "Transit"],
};
export const SPOTS: Spot[] = [STATION, ...(places as Place[])];
export const spotById = (id: string): Spot | undefined => SPOTS.find((s) => s.id === id);

/** Words people type for a kind of place, beyond its name. */
const USE_WORDS: Record<Spot["use"], string> = {
  academic: "class classroom lecture faculty",
  arts: "arts music theatre concert performance",
  athletics: "gym sport sports fitness workout exercise recreation",
  food: "food eat lunch dinner coffee restaurant dining cafe snack hungry",
  library: "library study studying books quiet",
  residence: "residence rez dorm housing home",
  services: "services office",
  transit: "station train bus transit",
};
/** What only some buildings of a kind have. */
const EXTRA_WORDS: Record<string, string> = { OO: "ice rink", AB: "parking parkade", MTH: "commerce" };
export const USE_NAMES: Record<Spot["use"], string> = {
  academic: "Classes", arts: "Arts", athletics: "Sport", food: "Food", library: "Library", residence: "Residence",
  services: "Services", transit: "C-Train",
};

export interface Hit {
  spot: Spot;
  score: number;
  /** The nickname that matched, when the name itself did not. */
  via: string | null;
  /** A room number typed after the code, as in "ICT 121". */
  room: string | null;
}

const fold = (text: string): string =>
  text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f'’.]/g, "").replace(/[^a-z0-9]+/g, " ").trim();

const ENTRIES = SPOTS.map((spot) => ({
  spot,
  code: fold(spot.id),
  name: fold(spot.name).split(" "),
  also: spot.also.map((text) => ({ text, words: fold(text).split(" ") })),
  use: `${USE_WORDS[spot.use]} ${EXTRA_WORDS[spot.id] ?? ""}`.trim().split(" "),
}));

/** Edits needed to turn `typed` into the start of `word`: letters added, dropped, changed or swapped. */
export function slips(typed: string, word: string): number {
  const rows = [Array.from({ length: word.length + 1 }, (_, j) => j)];
  for (let i = 1; i <= typed.length; i++) {
    const row = [i];
    for (let j = 1; j <= word.length; j++) {
      const same = typed[i - 1] === word[j - 1] ? 0 : 1;
      let best = Math.min(rows[i - 1]![j]! + 1, row[j - 1]! + 1, rows[i - 1]![j - 1]! + same);
      if (i > 1 && j > 1 && typed[i - 1] === word[j - 2] && typed[i - 2] === word[j - 1]) best = Math.min(best, rows[i - 2]![j - 2]! + 1);
      row.push(best);
    }
    rows.push(row);
  }
  return Math.min(...rows[typed.length]!);
}

/** How well one typed word fits one known word, 0 to 1. */
function fit(typed: string, word: string): number {
  if (typed === word) return 1;
  if (word.startsWith(typed)) return 0.75 + (0.15 * typed.length) / word.length;
  if (typed.length < 4) return 0;
  const wrong = slips(typed, word);
  return wrong <= (typed.length < 7 ? 1 : 2) ? 0.6 - 0.12 * wrong : 0;
}
const best = (typed: string, words: string[]): number => Math.max(0, ...words.map((w) => fit(typed, w)));

/** Best matches first. Every typed word has to match something about the place. */
export function search(query: string, near?: { x: number; z: number }, limit = 4): Hit[] {
  const text = fold(query);
  if (!text) return [];
  const words = text.split(" ");
  const joined = words.join("");
  const hits: Hit[] = [];
  for (const { spot, code, name, also, use } of ENTRIES) {
    // "ICT 121" and "ict121" mean a room in ICT.
    const room = new RegExp(`^${code} ?(\\d+[a-z]?)$`).exec(text)?.[1]?.toUpperCase() ?? null;
    if (room || text === code) {
      hits.push({ spot, score: 10, via: null, room });
      continue;
    }
    let score = 0;
    let via: string | null = null;
    for (const word of words) {
      const byName = Math.max(best(word, name), code.startsWith(word) ? 0.8 : 0) * 1.05;
      const nick = also.map((a) => ({ text: a.text, score: best(word, a.words) })).sort((a, b) => b.score - a.score)[0];
      const top = Math.max(byName, nick?.score ?? 0, best(word, use) * 0.7);
      if (top === 0) { score = 0; break; }
      if (nick?.score === top && byName < top) via = nick.text;
      score += top / words.length;
    }
    // "machall" finds "Mac Hall", and a whole name beats one word of a longer name.
    for (const { text: nick, words: parts } of [{ text: "", words: name }, ...also]) {
      const whole = fit(joined, parts.join("")) * 1.15;
      if (whole > score) { score = whole; via = nick || null; }
    }
    if (score > 0) hits.push({ spot, score, via, room: null });
  }
  const far = (s: Spot) => (near ? Math.hypot(s.x - near.x, s.z - near.z) : 0);
  return hits
    .sort((a, b) => (Math.abs(a.score - b.score) > 0.04 ? b.score - a.score : far(a.spot) - far(b.spot) || a.spot.name.localeCompare(b.spot.name)))
    .slice(0, limit);
}

/** The place whose centre is closest. */
export function nearestSpot(x: number, z: number, within = Infinity): Spot | null {
  let found: Spot | null = null;
  let closest = within;
  for (const spot of SPOTS) {
    const d = Math.hypot(spot.x - x, spot.z - z);
    if (d < closest) [closest, found] = [d, spot];
  }
  return found;
}
