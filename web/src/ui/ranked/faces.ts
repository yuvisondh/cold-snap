import { addDays, RULES, type Board, type Day, type DayBoard, type Door, type Line, type LongBoard, type Me, type Round, type Standing, type Today, type Together } from "../../ranked";
import { button, choice, fold, h, icon, replace, setText, toggle, type Child } from "../dom";
import type { Asking, Stage } from "./doors";

/* What the daily round shows. Only drawing: doors.ts knows how a round goes, index.ts what follows what. */

type Run = () => void;
const main = (label: string, run: Run) => button(label, { class: "main", onclick: run });
const side = (label: string, run: Run) => button(label, { class: "side", onclick: run });
const row = (...parts: (HTMLElement | false | null)[]) => h("div", { class: "actions" }, ...parts);
const quiet = (text: string, props = {}) => h("p", { class: "quiet", ...props }, text);
const heading = (text: string) => h("h2", { tabIndex: -1 }, text);
const where = (door: Door, of: number) => [`Door ${door.door} of ${of}, `, h("b", { "data-name": "" }, door.type)];

const HOUR = 3_600_000;
/** How long until something, as people say it. */
export function until(ms: number): string {
  if (ms < HOUR) return `in ${Math.max(1, Math.round(ms / 60_000))} min`;
  if (ms < 24 * HOUR) return `in ${Math.round(ms / HOUR)} hours`.replace(/ 1 hours/, " 1 hour");
  const days = Math.round(ms / (24 * HOUR));
  return days === 1 ? "tomorrow" : `in ${days} days`;
}
export const nth = (n: number): string => `${n}${["th", "st", "nd", "rd"][n % 100 > 10 && n % 100 < 14 ? 0 : n % 10] ?? "th"}`;
/** A day by the name people use for it: yesterday, a weekday within the last week, else its date. */
export function dayName(day: Day, today: Day): string {
  if (day === addDays(today, -1)) return "Yesterday";
  return new Date(`${day}T12:00Z`).toLocaleDateString("en-CA", { timeZone: "UTC", ...(day > addDays(today, -7) ? { weekday: "long" } : { month: "long", day: "numeric" }) });
}
/** Who else said it. `players` and `others` leave this player out. */
export const company = (others: number, final: boolean): string =>
  `${others === 0 ? "Nobody else" : `You and ${others} other${others === 1 ? "" : "s"}`}${final ? "" : " so far"}.`;

/* ---- At a door ---- */

/** The question, a calm line for the clock, one field. Everything has its place from the start, so nothing jumps. */
export function asking(door: Door, { clock, doors }: Round, press: Parameters<Stage["asking"]>[2]): { body: HTMLElement; focus: HTMLElement; asking: Asking } {
  const question = h("h2", { id: "asked" }), counts = h("p", { id: "counts", class: "quiet", hidden: true }), note = h("p", { class: "note" }), line = h("i");
  const input = h("input", { class: "field", type: "text", autocomplete: "off", autocapitalize: "off", spellcheck: false, enterKeyHint: "send", maxLength: RULES.text, "aria-labelledby": "asked", "aria-describedby": "at counts" });
  // A button that takes the focus would put a phone's keyboard away.
  const keeps = (e: Event) => e.preventDefault();
  const form = h("form", { class: "answer", onsubmit: (e: Event) => { e.preventDefault(); press.answer(input.value); } }, input, h("button", { type: "submit", class: "round", "aria-label": "Answer", onmousedown: keeps }, icon("done")));
  const hint = button("Hint", { class: "side", onclick: press.hint, onmousedown: keeps });
  hint.disabled = true;
  const body = h("div", { class: "stack door" },
    h("p", { class: "quiet", id: "at" }, ...where(door, doors.length)),
    h("div", { class: "asked" }, question, counts), clock && h("div", { class: "clock", "aria-hidden": "true" }, line), form, note,
    row(hint, button("Skip", { class: "side", onclick: press.pass, onmousedown: keeps })));
  return { body, focus: input, asking: {
    question: (text, remark) => { setText(question, text); setText(counts, remark ?? ""); counts.hidden = !remark; },
    note: (text, mean) => {
      // Yes and No go away when one of them is pressed, and with them the keyboard's place.
      if (note.contains(document.activeElement)) input.focus({ preventScroll: true });
      replace(note, text, mean && button("Yes", { onclick: mean.yes, onmousedown: keeps }), mean && button("No", { onclick: mean.no, onmousedown: keeps }));
      body.dataset.asks = String(!!mean);
    },
    left: (share) => { line.style.setProperty("scale", `${share.toFixed(4)} 1`); },
    hint: (ready) => { if (hint.disabled === ready) hint.disabled = !ready; },
    typed: () => input.value,
    mark: () => input.select(),
  } };
}

/** What the morning, or a past round, tells about one door. */
const secrets = ({ after, players }: Door): string[] => !after ? [] : [
  // A round that nobody has played yet has nobody who could have found it.
  after.gem && `The hidden gem was ${after.gem.answer}.${after.gem.people ? ` ${after.gem.people} found it.` : players ? " Nobody found it." : ""}`,
  after.beside && `Just above yours: ${after.beside.answer}, ${after.beside.points}.`,
].filter((s) => s !== null);

/** A sixth answer that is worth less than the other five. */
const spare = (door: Door) => door.state === "fits" && !door.counts && quiet("Not among your best five.");
/** A question that was wrong. It may be taken out while somebody stands at its door, or days later. */
const WRONG = "Our question was wrong", NOBODY = "It counts for nobody.";
const cancelled = (round: Round): boolean => round.doors.every((door) => door.state === "out");

const upper = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);
export function result(door: Door, round: Round, next: Run, refused = false, late = false): HTMLElement {
  const last = round.doors.every((d) => d.state !== "closed"), fits = door.state === "fits", out = door.state === "out";
  return h("div", { class: "stack door" },
    h("p", { class: "quiet" }, ...where(door, round.doors.length)),
    h("div", { class: "heading" }, heading(out ? WRONG : !fits ? "No answer this time" : door.gem ? "The hidden gem!" : "Right."), !out && h("b", { class: "points" }, String(door.points))),
    out && h("p", {}, NOBODY),
    late && door.state === "nothing" && h("p", {}, `The time at door ${door.door} ran out.`),
    fits && h("p", {}, h("b", { "data-name": "" }, upper(door.answer!)), ". ", company(door.others, round.final)),
    spare(door),
    door.aiIdea && quiet(`An AI says this too, so ${RULES.aiMost} at most.`),
    fits && door.players < RULES.estimatedBelow && quiet(`Estimated, because fewer than ${RULES.estimatedBelow} have played.`),
    refused && !round.final && !out && quiet("A person reads tonight what was not on our list. If it is right, you get its points."),
    ...secrets(door).map((text) => quiet(text)),
    row(main(last ? "See the end" : "Next door", next)));
}
/** The same for screen readers, in one go. */
export const told = (door: Door, final: boolean): string => door.state === "fits" ? `${door.gem ? "The hidden gem!" : "Right."} ${door.points} points. ${company(door.others, final)}` : door.state === "out" ? `${WRONG}. ${NOBODY}` : "No answer this time.";

/* ---- The whole round ---- */

export const found = ({ found, of }: Together): string => `The campus found ${found} of ${of} answers.`;
/** `past`: played again on this page, so nothing of it counts. Only a round that counts has a place. */
export function placed(round: Round, past: boolean): string {
  const { place, final } = round;
  if (cancelled(round)) return "This day did not count. Our questions were wrong.";
  if (!place) return "This round was for practice. It counts nowhere.";
  const where = `${nth(place.place)} of ${place.players}`;
  return past ? `That would have been ${where}.` : final ? `You came ${where}.` : `${where} so far.`;
}

const answers = (round: Round) => h("ol", { class: "lines answers" }, ...round.doors.map((door) =>
  h("li", {}, h("span", { class: "line" }, h("b", { "data-name": "" }, door.type), door.state === "out" ? h("span", {}, WRONG) : h("span", { "data-name": "" }, door.answer ?? "No answer"), h("span", { class: "figure" }, door.state === "out" ? "" : String(door.points))),
    spare(door), ...secrets(door).map((text) => quiet(text)))));

export const ending = (round: Round, past: boolean, ...below: (HTMLElement | false | null)[]): HTMLElement =>
  h("div", { class: "stack" },
    h("div", { class: "heading" }, heading(round.final ? "Your round" : "Your round so far"), h("b", { class: "points" }, String(round.points))),
    h("p", {}, placed(round, past), round.together && !cancelled(round) && ` ${found(round.together)}`),
    answers(round),
    !round.final && !cancelled(round) && quiet("At nine in the morning the points are final, and you see the hidden gems you missed."),
    ...below);

/** Who somebody is here. Asked once whether the board may say so, and both answers weigh the same. */
export const showMe = ({ name, show }: Me, answer: (show: boolean) => void): HTMLElement => show !== null
  ? h("p", {}, show ? "On the board you are " : "On the board you are Somebody. Your name is ", h("b", { "data-name": "" }, name), ".")
  : h("div", { class: "stack" }, h("p", {}, "You are ", h("b", { "data-name": "" }, name), ". Show the name on the board?"), row(side("Yes", () => answer(true)), side("No", () => answer(false))));

/* ---- Before it begins ---- */

export const RULE = `Six questions, and your best five count. The fewer people say an answer, the more it is worth. One at each door is a hidden gem, worth ${RULES.gem}.`;
export const KEEP = [
  "We keep your made-up name, your answers for 30 days and your points for a year. No email, no account.",
  `Points are estimates until ${RULES.estimatedBelow} people have played.`,
  "AI can help cheats, so there are no prizes.",
];

export interface Lobby { today: Today; noClock: boolean; clock: (off: boolean) => void; play: Run; past: Run; board: Run; before: Run; leave: Run }
export function lobby({ today, noClock, clock, play, past, board, before, leave }: Lobby): HTMLElement {
  const { types, round, next, closes } = today;
  const begun = round && !round.finished, done = round?.finished;
  return h("div", { class: "stack" }, heading("Five Doors"),
    h("p", {}, types ? RULE : `No round today.${next === null ? "" : ` The next one starts ${until(next)}.`}`),
    types && quiet(`${RULES.seconds} seconds a door. Closes ${until(closes)}.`),
    row(types ? main(done ? "Your round" : begun ? "Go on" : "Play today", play) : main("Try the last round", past), side("Board", board)),
    // Three things to choose from. The rest is one press away.
    fold("More", "ranked",
      types && !round && toggle("Without the clock", noClock, clock),
      row(types && side("Try the last round", past), today.before && side("Your last round", before)),
      h("h3", {}, "What we keep"), ...KEEP.map((text) => quiet(text)),
      today.me && h("p", {}, "You are ", h("b", { "data-name": "" }, today.me.name), "."), today.me && row(side("Forget me", leave))));
}

/* ---- The board as a list ---- */

/** Who looks at the board, and where they stand on this list. */
interface Mine { name: string; at: { place: number; points: number } | null }
/** One part of the board: what stands over the lists, the lists, and what comes after them. */
interface Part { over: Child[]; clock?: Line[]; none?: Line[]; me?: Mine | null; nobody?: string[]; last?: string }
/** So many lines of the board are there at once, and one's own. The rest is one press away. */
const FIRST = 5;
const ownOf = (list: Line[], me: Mine | null) => me && (list.find((line) => line.name === me.name) ?? list.find((line) => line.name === null && line.place === me.at?.place && line.points === me.at.points));

/** At first the list one stands on, or the one with the clock. One's own line has one's own name, also when nobody else sees it there. */
function lists({ clock = [], none = [], me = null, nobody = [], last }: Part, all: boolean, more: Run): Child[] {
  const own = ownOf(clock, me) ?? ownOf(none, me), one = !clock.length || (own && none.includes(own)) ? none : clock;
  const start = one.filter((line, i) => i < FIRST || line === own), whole = all || (start.length === clock.length + none.length && !nobody.length);
  const list = (title: string, from: Line[]) => (whole || from === one) && from.length > 0 && h("section", {}, h("h3", {}, title), h("ol", { class: "lines" }, ...(whole ? from : start).map((line) =>
    h("li", { class: "line", ...(line === own && { "aria-current": "true" }) }, h("span", { class: "code" }, String(line.place)), h("b", { "data-name": "" }, line === own ? `${me!.name} (you)` : line.name ?? "Somebody"), h("span", { class: "figure" }, String(line.points))))));
  return [list("With the clock", clock), list("Without the clock", none), whole ? nobody.length > 0 && h("section", {}, h("h3", {}, "Nobody found"), h("p", { "data-name": "" }, nobody.join(", "))) : row(side("Show all", more)), whole && last && quiet(last)];
}
/** Says so when a question was taken out, because the points have changed. */
function wrong({ out, together }: DayBoard): string | null {
  if (!out.length) return null;
  if (out.length === together.doors.length) return "This day did not count. Our questions were wrong.";
  const names: string[] = [...out], last = names.pop()!;
  return names.length ? `Our questions on ${names.join(", ")} and ${last} were wrong. They count for nobody.` : `Our question on ${last} was wrong. ${NOBODY}`;
}
const dayOf = (day: DayBoard, me: Mine | null): Part => ({ over: [day.players > 0 && h("p", {}, `${day.players} played. ${found(day.together)}`), wrong(day) && quiet(wrong(day)!)], clock: day.lines, none: day.noClock, me });
const long = (all: LongBoard | null, mine: Standing | null, rule: string, me: Mine | null): Part => !all ? { over: [quiet("Nothing yet. A day counts here from nine the next morning.")] }
  : { over: [mine && h("p", {}, `You are ${nth(mine.place)} of ${mine.players} with ${mine.points}.`), quiet(rule)], clock: all.lines, none: all.noClock, me };

/** `now`: the date in Calgary. `mine`: where this player stands. */
export function board({ next, today, before, week, term }: Board, now: Day, mine: Pick<Today, "me" | "round" | "before" | "week" | "term"> | null, back: Run): HTMLElement {
  const show = h("div", { class: "stack", tabIndex: -1 }), name = before && dayName(before.day, now);
  const me = (at: Mine["at"] | undefined): Mine | null => mine?.me ? { name: mine.me.name, at: at ?? null } : null;
  // Without "together" the board is older than the last answer. A line with the same place and points is then somebody else's.
  const rounds = [mine?.round, mine?.before];
  const on = (day: Day): Mine | null => { const round = rounds.find((r) => r?.day === day); return me(round?.place && round.together && { place: round.place.place, points: round.points }); };
  /** Where one stands comes before every list, so nobody has to look for it. */
  const stand = (day: Day, now: boolean) => { const round = rounds.find((r) => r?.day === day); return round?.place && h("p", {}, `You ${now ? "are" : "came"} ${nth(round.place.place)} of ${round.place.players} with ${round.points}.${round.together ? "" : ` The board shows it ${until(next)}.`}`); };
  /** Puts more over the lists. */
  const under = (over: Child[], part: Part): Part => ({ ...part, over: [...over, ...part.over] });
  const past = (): Part => before ? under([stand(before.day, false), !before.final && quiet("Final at nine in the morning.")], { ...dayOf(before, on(before.day)), nobody: before.nobody }) : { over: [] };
  const parts: Record<"today" | "before" | "week" | "term", () => Part> = {
    // Before the first answer of a day the last round stands there, so that nobody meets an empty table.
    today: () => today?.players ? { ...under([stand(today.day, true)], dayOf(today, on(today.day))), last: `New ${until(next)}.` }
      : under([h("p", {}, today ? (wrong(today) ?? "Nobody yet.") : "No round today."), today && stand(today.day, true), name && h("h3", { class: "big" }, name)], past()),
    before: past,
    week: () => long(week, mine?.week ?? null, `The best ${RULES.bestDays} of five days.`, me(mine?.week)),
    term: () => long(term, mine?.term ?? null, `The best ${RULES.bestWeeks} weeks.`, me(mine?.term)),
  };
  const first = today ? "today" as const : before ? "before" as const : "week" as const;
  const kinds: [keyof typeof parts, string][] = [["today", "Today"], ["before", name ?? ""], ["week", "Week"], ["term", "Term"]];
  const pick = (name: keyof typeof parts, all = false): void => {
    const part = parts[name]();
    replace(show, ...part.over, ...lists(part, all, () => { pick(name, true); show.focus({ preventScroll: true }); }));
  };
  pick(first);
  // The way back stands at the top, because a list may be longer than the screen.
  return h("div", { class: "stack" }, h("div", { class: "heading" }, heading("Board"), side("Back", back)), choice("Which one", kinds.filter(([, label]) => label), first, (part) => pick(part)), show);
}
