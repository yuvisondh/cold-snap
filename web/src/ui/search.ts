import places from "../../../data/campus/places.json";
import services from "../../../data/campus/services.json";
import type { Place } from "../contracts";
import type { Nav } from "../nav";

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
/** The letters people know a building by, such as "ICT". The station has none. */
export const letters = (name: string): string => SPOTS.find((s) => s.name === name && s !== STATION)?.id ?? name;

/** The rooms whose way is known, by building and number, as "ICT 9901". guide.ts puts them here with the walking graph, which may have none, and has `read` it then. */
export const rooms = { known: new Map() as Nav["numbers"], read: false };
export const roomAt = (spot: Spot, room: string | null) => rooms.known.get(`${spot.id} ${room}`);
/** Whether somebody asks for a room that is not among those we know. Before the graph is here, nobody can tell. */
export const missing = (spot: Spot, room: string | null): boolean => room !== null && rooms.read && !roomAt(spot, room);
/** Seconds within which somebody is there: anywhere at a building, but at a room only before its door. */
export const nearTo = (goal: string): number => (rooms.known.has(goal) ? 2 : 20);
/** What a way leads to: the room, or its building as long as nobody knows where the room is. */
export const goalOf = (spot: Spot, room: string | null): string => (roomAt(spot, room) ? `${spot.id} ${room}` : spot.id);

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

export interface Hit {
  spot: Spot;
  score: number;
  /** The nickname that matched, when the name itself did not. */
  via: string | null;
  /** The number of a room, when one was typed with the place. */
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

const CODES = new Set(ENTRIES.map((e) => e.code));

/** What people write round the one thing they look for. */
const SMALL = new Set(("where wheres what whats which how is are am do does can could i im me my we you the an some any to in at on of for from near nearest closest "
  + "get find go going have buy want need looking take show there here place somewhere please room rm "
  + "elevator elevators lift lifts wheelchair accessible accessibility").split(" "));
const BUILDING = new Set(["building", "buildings", "bldg"]);

/** Whether somebody asks for ways without stairs, from the first letters that say so. */
export const stairless = (query: string): boolean => /\b(elev\w*|lifts?|wheel\w*|access\w*|(no|without) stairs|step free)\b/.test(fold(query));

/** Best matches first. Small words, as in "where can i get a coffee", are left out only where nothing fits with them: they can belong to a name. */
export function search(query: string, near?: { x: number; z: number }, limit = 4): Hit[] {
  const found = look(query, near, limit);
  if (found.length) return found;
  const left = fold(query).split(" ").filter((word) => !SMALL.has(word));
  // "Room 1" alone is no place, although "Switch Station 1" is one.
  if (!left.some((word) => /^[a-z]/.test(word))) return [];
  const bare = left.filter((word) => !BUILDING.has(word));
  for (const words of [left, bare]) {
    // "Science A" and "Science A 148" end in a letter that counts. Before another word it is an article.
    const hits = look(words.filter((word, i) => word !== "a" || !/^[a-z]/.test(words[i + 1] ?? "")).join(" "), near, limit);
    if (hits.length) return hits;
  }
  return within(bare, near, limit);
}

/** What is inside a building, by its name. A slip is forgiven in long words only: "bank" is not "Bake Chef". */
const INSIDE = SPOTS.flatMap((spot) => ((services as Record<string, { name: string }[]>)[spot.id] ?? []).map(({ name }) => ({ spot, name, words: fold(name).split(" ") })));
function within(words: string[], near: { x: number; z: number } | undefined, limit: number): Hit[] {
  const hits = INSIDE.map(({ spot, name, words: known }) => ({ spot, via: name, room: null, score: Math.min(...words.map((word) => { const score = best(word, known); return score >= (word.length < 6 ? 0.7 : 0.45) ? score : 0; })) })).filter(({ score }) => words.length && score > 0);
  return inOrder(hits, near).filter(({ spot }, i, all) => all.findIndex((hit) => hit.spot === spot) === i).slice(0, limit);
}

/** A number means a room, however it is written: "ST 148", "st148", "Science Theatres room 148". */
function look(query: string, near: { x: number; z: number } | undefined, limit: number): Hit[] {
  const words = fold(query).split(" ").flatMap((word) => (CODES.has(word) ? word : word.replace(/^([a-z]{2,})(\d+[a-z]?)$/, "$1 $2").split(" "))).filter(Boolean);
  const room = words.findLast((word) => /^\d+[a-z]?$/.test(word));
  const found = find(words, near, limit);
  if (!room) return found;
  // "Switch Station 2" and "SW 68" are places, not rooms.
  const named = found.filter(({ spot }) => fold(spot.name).split(" ").includes(room) || fold(spot.id) === words.join(""));
  if (named.length) return named;
  const hits = find(words.filter((word) => word !== room && word !== "room" && word !== "rm"), near, limit);
  // Whoever types a whole code means that place and no other.
  const meant = hits.filter((hit) => hit.score === hits[0]!.score || hits[0]!.score < CODE).map((hit) => ({ ...hit, room: room.toUpperCase() }));
  if (!rooms.known.size) return meant;
  // Where rooms are known, a number is looked for only in the places that fit best. It may not be typed to its end yet.
  const likely = meant.filter((hit) => alike(hit.score, hits[0]!.score));
  const begun = likely.flatMap((hit) => [...rooms.known.keys()].filter((id) => id.startsWith(`${hit.spot.id} ${hit.room}`))
    .sort((a, b) => a.localeCompare(b, "en", { numeric: true })).map((id) => ({ ...hit, room: id.slice(hit.spot.id.length + 1) })));
  return (begun.length ? begun : likely).slice(0, limit);
}

/** How well a whole code fits: better than any name. */
const CODE = 10;
/** Whether two places fit equally well. */
const alike = (a: number, b: number) => Math.abs(a - b) <= 0.04;

/** Every word has to match something about the place. */
function find(words: string[], near: { x: number; z: number } | undefined, limit: number): Hit[] {
  if (!words.length) return [];
  const joined = words.join("");
  const hits: Hit[] = [];
  for (const { spot, code, name, also, use } of ENTRIES) {
    if (joined === code) {
      hits.push({ spot, score: CODE, via: null, room: null });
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
  return inOrder(hits, near).slice(0, limit);
}

/** The best first, and of those that fit equally well the nearest. */
function inOrder(hits: Hit[], near: { x: number; z: number } | undefined): Hit[] {
  const far = (s: Spot) => (near ? Math.hypot(s.x - near.x, s.z - near.z) : 0);
  return hits.sort((a, b) => (!alike(a.score, b.score) ? b.score - a.score : far(a.spot) - far(b.spot) || a.spot.name.localeCompare(b.spot.name)));
}
