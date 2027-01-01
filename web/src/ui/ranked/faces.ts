import { addDays, RULES, type Board, type Day, type DayBoard, type Door, type Line, type LongBoard, type Me, type Round, type Standing, type Today, type Together } from "../../ranked";
import { fold, h, icon, replace, setText, toggle, type Child } from "../dom";
import { over, press, tabs } from "../look/parts";
import type { Asking, Left, Stage } from "./doors";
import { LEVELS, levelOf, type Moment, type Plan } from "./reveal/timeline";

/* What the daily round shows. Only drawing: doors.ts knows how a round goes, index.ts what follows what, ranked.css where it stands. */

type Run = () => void;
const main = (label: string, run: Run) => press(label, { onclick: run });
const side = (label: string, run: Run) => press(label, { second: true, onclick: run });
const row = (...parts: Child[]) => h("div", { class: "ways" }, ...parts);
const quiet = (text: string) => h("p", { class: "quiet" }, text);
const heading = (text: string, more = "") => h("h2", { tabIndex: -1, class: `title ${more}`.trim() }, text);
/** One page. Its name is for the styles, its parts stand where ranked.css puts them. */
const page = (name: string, ...parts: Child[]) => h("section", { class: `stand ${name}` }, ...parts);
const words = (...parts: Child[]) => h("div", { class: "words" }, ...parts);

const HOUR = 3_600_000;
/** How long until something, as people say it. */
export function until(ms: number): string {
  if (ms < HOUR) return `in ${Math.max(1, Math.round(ms / 60_000))} min`;
  if (ms < 24 * HOUR) return `in ${Math.round(ms / HOUR)} hours`.replace(/ 1 hours/, " 1 hour");
  const days = Math.round(ms / (24 * HOUR));
  return days === 1 ? "tomorrow" : `in ${days} days`;
}
export const nth = (n: number): string => `${n}${["th", "st", "nd", "rd"][n % 100 > 10 && n % 100 < 14 ? 0 : n % 10] ?? "th"}`;
const COUNT = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"];
const count = (n: number): string => COUNT[n] ?? String(n);
const upper = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);
/** Long words get smaller letters, so that none is cut. */
const sized = (text: string, first: number, second: number): string => (text.length > second ? "longest" : text.length > first ? "long" : "");
/** A day by the name people use for it: yesterday, a weekday within the last week, else its date. */
export function dayName(day: Day, today: Day): string {
  if (day === addDays(today, -1)) return "Yesterday";
  return new Date(`${day}T12:00Z`).toLocaleDateString("en-CA", { timeZone: "UTC", ...(day > addDays(today, -7) ? { weekday: "long" } : { month: "long", day: "numeric" }) });
}
/** The date of a round in a message to friends. */
export const dateOf = (day: Day): string => new Date(`${day}T12:00Z`).toLocaleDateString("en-CA", { timeZone: "UTC", month: "long", day: "numeric" });

/* ---- A question ---- */

const NS = "http://www.w3.org/2000/svg";
const svg = (tag: string, props: Record<string, string>, ...parts: Element[]): SVGElement => {
  const element = document.createElementNS(NS, tag) as SVGElement;
  for (const [name, value] of Object.entries(props)) element.setAttribute(name, value);
  element.append(...parts);
  return element;
};
/** The clock: a sun that goes from left to right and down behind the end of its arch, and the seconds under it. */
function sun(): { element: HTMLElement; set: (left: number) => void } {
  const ARCH = "M14 160A146 146 0 0 1 306 160";
  const way = svg("path", { class: "way", d: ARCH, fill: "none", stroke: "url(#way)", "stroke-width": "16", "stroke-linecap": "round", pathLength: "100", "stroke-dasharray": "0 200" });
  const suns = [svg("circle", { class: "halo", r: "22" }), svg("circle", { class: "sun", r: "16" })];
  const stops = ([["0", "gold"], [".6", "arch"], ["1", "ember"]] as const).map(([offset, name]) => svg("stop", { offset, style: `stop-color: var(--${name})` }));
  const face = svg("svg", { viewBox: "-6 -12 332 186" },
    svg("defs", {}, svg("linearGradient", { id: "way", x1: "0", x2: "1" }, ...stops)),
    svg("path", { class: "bed", d: "M-6 178V160A166 166 0 0 1 326 160V178Z" }), svg("path", { class: "track", d: ARCH, fill: "none", "stroke-width": "8", "stroke-linecap": "round" }), way, ...suns);
  // Screen readers hear when ten seconds are left, and nothing that counts all the time.
  const number = h("b", { class: "loud" }), element = h("div", { class: "count clock", "aria-hidden": "true" }, face, number, h("span", {}, "seconds"));
  return { element, set(left) {
    const share = Math.max(0, Math.min(1, 1 - left / RULES.seconds)), turn = Math.PI * share, seconds = Math.ceil(left);
    way.setAttribute("stroke-dasharray", `${(share * 100).toFixed(2)} 200`);
    for (const one of suns) one.setAttribute("cx", (160 - 146 * Math.cos(turn)).toFixed(1)), one.setAttribute("cy", (160 - 146 * Math.sin(turn)).toFixed(1));
    setText(number, String(seconds));
    element.dataset.late = seconds <= 10 ? "ten" : seconds <= 20 ? "gold" : "";
  } };
}

/** After this long somebody may give up on a question, and a note under the field has been read. */
const THINK = 5000, READ = 4000;
/** The part of the page that doors.ts talks to. index.ts adds the picture, the clock and the sounds. */
export type Shown = Omit<Asking, "runs" | "sent"> & { /** Seconds left. */ clock(left: number): void };

/** The question, the sun, one field. Under the field one line that says what is going on, or offers the two quiet words. */
export function asking(door: Door, { clock, doors }: Round, act: Parameters<Stage["asking"]>[2]): { body: HTMLElement; focus: HTMLElement; asking: Shown } {
  const question = h("h2", { id: "asked", class: "title" }), counts = h("p", { id: "counts", hidden: true }), low = h("div", { class: "low" }), time = clock ? sun() : null;
  const input = h("input", { class: "write", type: "text", placeholder: "Your answer", autocomplete: "off", autocapitalize: "off", spellcheck: false, enterKeyHint: "send", maxLength: RULES.text, "aria-labelledby": "asked", "aria-describedby": "at counts" });
  // A button that takes the focus would put a phone's keyboard away.
  const keeps = (e: Event) => e.preventDefault();
  const form = h("form", { class: "answer", onsubmit: (e: Event) => { e.preventDefault(); act.answer(input.value); } }, input, h("button", { type: "submit", class: "press", onmousedown: keeps }, "Answer"));
  const above = over(door.type, `Question ${door.door} of ${doors.length}`);
  above.id = "at";
  const body = page("ask", words(above, question, counts, form, low), time?.element);

  let first = "", help = false, giveUp = false, sure = false, reads: ReturnType<typeof setTimeout> | undefined, thinks: typeof reads;
  const word = (label: string, run: Run, more = "") => h("button", { type: "button", class: `word ${more}`.trim(), onclick: run, onmousedown: keeps }, label);
  /** The two quiet words, or what became of them. Skip asks once more, because there is no way back. */
  function offer(): void {
    clearTimeout(reads);
    body.dataset.asks = "false";
    replace(low, first ? h("span", {}, `Many begin with ${first}.`) : help && word("Hint", act.hint), giveUp && word(sure ? "Skip this one?" : "Skip", () => { if (sure) act.pass(); else sure = true, offer(); }, sure ? "sure" : ""));
  }
  offer();
  return { body, focus: input, asking: {
    question(text, remark) {
      setText(question, text); setText(counts, remark ?? "");
      question.className = `title ${sized(text, 24, 46)}`.trim(); counts.hidden = !remark;
      thinks ??= setTimeout(() => { giveUp = true; if (body.dataset.asks !== "true" && !low.dataset.note) offer(); }, THINK);
    },
    note(text, mean) {
      // Yes and No go away when one of them is pressed, and with them the keyboard's place.
      if (low.contains(document.activeElement)) input.focus({ preventScroll: true });
      clearTimeout(reads);
      delete low.dataset.note;
      if (!text) return offer();
      low.dataset.note = mean ? "mean" : "wrong";
      body.dataset.asks = String(!!mean);
      replace(low, h("span", {}, text), mean && press("Yes", { small: true, onclick: mean.yes, onmousedown: keeps }), mean && press("No", { small: true, second: true, onclick: mean.no, onmousedown: keeps }));
      if (!mean) reads = setTimeout(() => { delete low.dataset.note; offer(); }, READ);
    },
    waits(text) {
      clearTimeout(reads);
      delete low.dataset.note;
      if (!text) return offer();
      low.dataset.note = "waits";
      replace(low, h("span", {}, text));
    },
    letter(letter) { first = letter; offer(); },
    hint(ready) { if (help !== ready) { help = ready; if (!low.dataset.note) offer(); } },
    clock: (left) => time?.set(left),
    typed: () => input.value,
    mark: () => input.select(),
  } };
}

/* ---- How it went ---- */

/** A question that was wrong. It may be taken out while somebody stands at its door, or days later. */
const WRONG = "Our question was wrong", NOBODY = "It counts for nobody.";
const TONIGHT = "A person reads tonight what was not on our list. If it is right, you get its points.";
const cancelled = (round: Round): boolean => round.doors.every((door) => door.state === "out");
const isLast = (round: Round): boolean => round.doors.every((door) => door.state !== "closed");
const onward = (round: Round): string => (isLast(round) ? "See the round" : "Next");

/** The five levels as a bar, filled as far as the points have come. */
function steps(): { list: HTMLElement; set: (points: number, gem: boolean, named: boolean) => void } {
  const items = LEVELS.map((level) => h("li", {}, h("b"), h("span", {}, level.name)));
  items.forEach((item, i) => item.style.setProperty("--c", `var(--level-${i + 1})`));
  return { list: h("ol", { class: "ladder", "aria-hidden": "true" }, ...items), set(points, gem, named) {
    const mine = levelOf(gem && named ? RULES.gem : Math.min(points, RULES.most));
    items.forEach((item, i) => {
      const from = i ? LEVELS[i]!.from : 0, to = Math.min(LEVELS[i + 1]?.from ?? RULES.gem, RULES.most);
      const share = LEVELS[i]!.id === "gem" ? Number(gem && named) : Math.max(0, Math.min(1, (points - from) / (to - from)));
      item.style.setProperty("--full", share.toFixed(3));
      item.className = named ? (LEVELS[i] === mine ? "here" : "") : points >= LEVELS[i]!.from ? "on" : "";
    });
  } };
}

/** What a screen reader says about an answer, in one go. */
export const told = (door: Door, { level, words: { line, note } }: Plan): string => `${level.name}. ${upper(door.answer!)}, ${door.points} points. ${line}${note ? ` ${note}` : ""}`;

/** An answer that counts: the word, then the points as they climb, then the name of its level. `set` is called while time passes. */
export function revealed(door: Door, round: Round, plan: Plan, next: Run): { body: HTMLElement; next: HTMLElement; set: (now: Moment) => void } {
  const number = h("b", { class: "loud" }, "0"), counted = h("div", { class: "count points", "aria-hidden": "true" }, number, h("span", {}, "points")), bar = steps();
  const level = h("p", { class: "title level", "aria-hidden": "true" }, ...[...plan.level.name].map((letter, i) => h("span", { style: `--i: ${i}` }, letter)));
  const line = h("p", { class: "why" }, plan.words.line, plan.words.note && h("small", {}, plan.words.note));
  const on = press(onward(round), { onclick: next, disabled: true });
  const body = page("result", words(over(door.type, door.question ?? ""), h("h2", { class: `title answer ${sized(door.answer!, 14, 26)}`.trim() }, upper(door.answer!)), level, line), counted, h("footer", { class: "foot" }, bar.list, on));
  bar.set(0, false, false);
  let shown = -1, named = false;
  return { body, next: on, set(now) {
    if (now.waves !== shown || now.named !== named) {
      setText(number, String(now.points));
      bar.set(now.points, door.gem, now.named);
      if (now.waves > shown && shown >= 0 && !plan.calm) number.animate?.([{ transform: "scale(1.07)" }, { transform: "none" }], 180);
      shown = now.waves;
      counted.dataset.on = String(shown > 0);
    }
    if (now.named && !named) named = true, body.dataset.level = plan.level.id, on.disabled = false;
  } };
}

/** What a question without an answer costs. The best five count, so the first one costs nothing, and every other one a place among them. */
export function costs(round: Round): string {
  const can = round.doors.filter((door) => door.state !== "nothing" && door.state !== "out").length;
  if (can >= RULES.counts) return `${count(round.doors.length - can)} of ${count(round.doors.length).toLowerCase()} may go wrong. Your best ${count(RULES.counts).toLowerCase()} count.`;
  return can === 0 ? "No answer counts in this round." : `Now ${count(can).toLowerCase()} answer${can === 1 ? "" : "s"} can count, not ${count(RULES.counts).toLowerCase()}.`;
}
/** A question that went by without an answer, or that was taken out. */
export function nothing(door: Door, round: Round, next: Run, { refused, late, skipped }: Left): HTMLElement {
  const out = door.state === "out", bar = steps();
  bar.set(0, false, false);
  return page("result", words(over(door.type, door.question ?? ""), heading(out ? WRONG : late ? "The time ran out" : skipped ? "Skipped" : "The sun was faster", "answer long"),
    h("p", { class: "why" }, out ? NOBODY : costs(round), refused && !round.final && !out && h("small", {}, TONIGHT))),
  h("footer", { class: "foot" }, bar.list, main(onward(round), next)));
}
/** The same for screen readers. */
export const missed = (door: Door, round: Round): string => (door.state === "out" ? `${WRONG}. ${NOBODY}` : `No answer this time. ${costs(round)}`);

/* ---- The whole round ---- */

export const found = ({ found, of }: Together): string => `The campus found ${found} of ${of} answers.`;
/** `past`: played again on this page, so nothing of it counts. Only a round that counts has a place. */
export function placed(round: Round, past: boolean): string {
  const { place, final } = round;
  if (cancelled(round)) return "This day did not count. Our questions were wrong.";
  if (!place) return "This round was for practice. It counts nowhere.";
  const where = `${nth(place.place)} of ${place.players}`;
  return past ? `That would have been ${where}.` : final ? `You came ${where}.` : `You are ${where} so far.`;
}
/** One thing the morning tells about a question: the gem that was missed, or else the answer that stood just above. */
const secret = ({ after }: Door): string | null => after?.gem ? `The gem: ${after.gem.answer}` : after?.beside ? `Just above: ${after.beside.answer}, ${after.beside.points}` : null;

/** The six questions as six towers. `pictures`: each tower with the lights that its answer left. */
const homes = (round: Round, pictures: HTMLElement[]) => h("ol", { class: "homes" }, ...round.doors.map((door, i) => {
  const fits = door.state === "fits", name = fits ? upper(door.answer!) : door.state === "out" ? WRONG : "No answer", more = secret(door);
  return h("li", { class: !fits || !door.counts ? "weak" : door.gem ? "gem" : "", style: `--i: ${i}${fits ? `; --name: var(--level-${LEVELS.indexOf(levelOf(door.points)) + 1})` : ""}` }, pictures[i], door.state !== "out" && h("b", { class: "loud" }, String(door.points)),
    h("div", {}, h("h3", { class: `title ${sized(name, 14, 24)}`.trim() }, name),
      h("small", {}, fits ? `${levelOf(door.points).name}${door.counts ? "" : ". Not among your best five."}` : door.state === "out" ? NOBODY : door.type), more && h("small", { class: "secret" }, more)));
}));

/** The number, the place, when it is final, and at once what one can do now (`below`). `now`: the date in Calgary. Everything else stands in How to play. */
export function ending(round: Round, past: boolean, pictures: HTMLElement[], now: Day, ...below: Child[]): { body: HTMLElement; sum: HTMLElement } {
  const sum = h("b", { class: "loud sum", "aria-hidden": "true" }, String(round.points)), open = !round.final && !past && !cancelled(round);
  return { sum, body: page("end", words(over("Ranked", past ? "A past round" : round.final ? "Final" : "So far"), h("h2", { tabIndex: -1, class: "reader unseen" }, `Your round: ${round.points} points`), sum,
    h("p", {}, placed(round, past)),
    open && quiet(now === round.day ? "Final at nine tomorrow." : "Final at nine."),
    ...below), homes(round, pictures)) };
}

/** Who somebody is here. Asked once, on the board itself, whether it may say so, and both answers weigh the same. */
export const showMe = ({ name, show }: Me, answer: (show: boolean) => void): HTMLElement => show !== null
  ? h("p", {}, show ? "On the board you are " : "On the board you are Somebody. Your name is ", h("b", { "data-name": "" }, name), ".")
  : h("div", { class: "me" }, h("p", {}, "You are ", h("b", { "data-name": "" }, name), ". Show the name on the board?"), row(side("Yes", () => answer(true)), side("No", () => answer(false))));

/* ---- Before it begins ---- */

export const KEEP = [
  "At nine in the morning you also see the hidden gems you missed.",
  "Every night a person reads what was not on our list. If it was right, you get its points.",
  "We keep your made-up name, your answers for 30 days and your points for a year. No email, no account.",
  `Points are estimates until ${RULES.estimatedBelow} people have played.`,
  "AI can help cheats, so there are no prizes.",
];

export interface Lobby { today: Today; noClock: boolean; play: Run; past: Run; board: Run; rules: Run }
export function lobby({ today: { types, round, next, closes }, noClock, play, past, board, rules }: Lobby): HTMLElement {
  const begun = round && !round.finished, free = round ? !round.clock : noClock;
  return page("start", words(over("Ranked", types ? `Closes ${until(closes)}` : undefined),
    heading(types ? `${count(types.length)} questions` : "No round today", "page"),
    h("p", {}, types ? `Think of what nobody else thinks of. ${free ? "Take your time." : `${RULES.seconds} seconds each.`} Your best five count.` : next === null ? "The last round is still here to try." : `The next one starts ${until(next)}.`),
    row(types ? main(round?.finished ? "Your round" : begun ? "Go on" : "Start", play) : main("Try the last round", past), side("Board", board), side("How to play", rules))));
}

export interface Rules { today: Today; noClock: boolean; clock: (off: boolean) => void; past: Run; before: Run; leave: Run; back: Run }
/** Three sentences, the five levels, the way back. What is needed once in a while is folded under them. */
export function rules({ today: { types, round, before: last, me }, noClock, clock, past, before, leave, back }: Rules): HTMLElement {
  const to = (i: number) => (i === LEVELS.length - 1 ? null : i === LEVELS.length - 2 ? RULES.most : LEVELS[i + 1]!.from - 1);
  return page("rules", words(over("Ranked"), heading("How to play"),
    h("ol", { class: "three" }, h("li", {}, "Everyone gets the same questions. One answer each."), h("li", {}, "The fewer people give your answer, the more it is worth."), h("li", {}, "Your best five count. At nine the next morning the points are final.")),
  ),
  h("ol", { class: "levels" }, ...LEVELS.map((level, i) => h("li", { style: `--c: var(--level-${i + 1})` }, h("i"), h("b", { class: "loud" }, level.name), h("span", { class: "loud" }, to(i) === null ? String(level.from) : `${level.from} to ${to(i)}`)))),
  h("div", { class: "then" }, types && !round && toggle("Without the clock", noClock, clock),
    row(main("Back", back)),
    fold("More", "ranked", row(types && press("Try the last round", { second: true, small: true, onclick: past }), last && press("Your last round", { second: true, small: true, onclick: before })),
      ...KEEP.map(quiet), me && h("p", {}, "You are ", h("b", { "data-name": "" }, me.name), "."), me && row(press("Forget me", { second: true, small: true, onclick: leave })))));
}

/** Something went wrong, with what helps. */
export const trouble = (text: string, again: Run, close: Run): HTMLElement => page("start", words(over("Ranked"), heading("One moment"), h("p", { role: "alert" }, text), row(main("Try again", again), side("Close", close))));

/* ---- The board ---- */

/** Who looks at the board, and where they stand on this list. */
interface Mine { name: string; at: { place: number } | null }
/** One part of the board: what stands over the lists, the lists, and what comes after them. */
interface Part { over: Child[]; clock?: Line[]; none?: Line[]; me?: Mine | null; nobody?: string[]; last?: string }
/** So many lines of the board are there at once, and one's own. The rest is one press away. */
const FIRST = 8;
/** Without a name on it one's own line is the one at one's own place. Its points may have moved since the board was made. */
const ownOf = (list: Line[], me: Mine | null) => me && (list.find((line) => line.name === me.name) ?? list.find((line) => line.name === null && line.place === me.at?.place));

/** At first the list one stands on, or the one with the clock. One's own line has one's own name, also when nobody else sees it there. */
function lists({ clock = [], none = [], me = null, nobody = [], last }: Part, all: boolean, more: Run | null): Child[] {
  const own = ownOf(clock, me) ?? ownOf(none, me), one = !clock.length || (own && none.includes(own)) ? none : clock;
  const start = one.filter((line, i) => i < FIRST || line === own), whole = all || (start.length === clock.length + none.length && !nobody.length);
  const list = (title: string, from: Line[]) => (whole || from === one) && from.length > 0 && h("section", {}, h("h3", {}, title), h("ol", { class: "rows" }, ...(whole ? from : start).map((line) =>
    h("li", { ...(line === own && { "aria-current": "true" }), ...(!whole && line === own && from.indexOf(line) >= FIRST && { class: "apart" }) }, h("b", { class: "loud" }, String(line.place)), h("span", { "data-name": "" }, line === own ? `${me!.name} (you)` : line.name ?? "Somebody"), h("b", { class: "loud" }, line.points.toLocaleString("en-CA"))))));
  return [list("With the clock", clock), list("Without the clock", none), whole ? nobody.length > 0 && h("section", {}, h("h3", {}, "Nobody found"), h("p", { "data-name": "" }, nobody.join(", "))) : more && row(press("Show all", { second: true, small: true, onclick: more })), whole && last && quiet(last)];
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

/** `now`: the date in Calgary. `mine`: where this player stands. `answer`: whether the board may show their name. */
export function board({ next, today, before, week, term }: Board, now: Day, mine: Pick<Today, "me" | "round" | "before" | "week" | "term"> | null, back: Run, answer?: (show: boolean) => void): HTMLElement {
  /** The question about the name stands alone beside the list. After it come the ways on. */
  const asks = !!answer && mine?.me?.show === null && !!(mine.round?.finished || mine.before);
  const show = h("div", { class: "show", tabIndex: -1 }), facts = h("div", { class: "facts" }), name = before && dayName(before.day, now);
  const me = (at: Mine["at"] | undefined): Mine | null => mine?.me ? { name: mine.me.name, at: at ?? null } : null;
  // Without "together" the board is older than the last answer. A line at the same place is then somebody else's.
  const rounds = [mine?.round, mine?.before];
  const on = (day: Day): Mine | null => { const round = rounds.find((r) => r?.day === day); return me(round?.place && round.together && round.place); };
  /** Where one stands comes before every list, so nobody has to look for it. The points are the ones in the list, as they were when it was made. */
  const stand = (list: DayBoard, now: boolean) => { const round = rounds.find((r) => r?.day === list.day), own = ownOf([...list.lines, ...list.noClock], on(list.day)); return round?.place && h("p", {}, `You ${now ? "are" : "came"} ${nth(round.place.place)} of ${round.place.players} with ${own?.points ?? round.points}.${round.together ? "" : ` The board shows it ${until(next)}.`}`); };
  /** Puts more over the lists. */
  const under = (over: Child[], part: Part): Part => ({ ...part, over: [...over, ...part.over] });
  const past = (): Part => before ? under([stand(before, false), !before.final && quiet("Final at nine in the morning.")], { ...dayOf(before, on(before.day)), nobody: before.nobody }) : { over: [] };
  const parts: Record<"today" | "before" | "week" | "term", () => Part> = {
    // Before the first answer of a day the last round stands there, so that nobody meets an empty table.
    today: () => today?.players ? { ...under([stand(today, true)], dayOf(today, on(today.day))), last: `New ${until(next)}.` }
      : under([h("p", {}, today ? (wrong(today) ?? "Nobody yet.") : "No round today."), today && stand(today, true), name && h("h3", { class: "title panel" }, name)], past()),
    before: past,
    week: () => long(week, mine?.week ?? null, `The best ${RULES.bestDays} of five days.`, me(mine?.week)),
    term: () => long(term, mine?.term ?? null, `The best ${RULES.bestWeeks} weeks.`, me(mine?.term)),
  };
  const first = today ? "today" as const : before ? "before" as const : "week" as const;
  const kinds: [keyof typeof parts, string][] = [["today", "Today"], ["before", name ?? ""], ["week", "Week"], ["term", "Term"]];
  const pick = (name: keyof typeof parts, all = false): void => {
    const part = parts[name]();
    replace(facts, ...part.over);
    replace(show, ...lists(part, all, asks ? null : () => { pick(name, true); show.focus({ preventScroll: true }); }));
  };
  pick(first);
  return page("board", words(over("The same questions for everyone"), heading("Board", "page"), facts, answer && mine?.me && (asks || mine.me.show !== null) && showMe(mine.me, answer), !asks && row(side("Back", back))),
    h("div", { class: "list" }, tabs("Which one", kinds.filter(([, label]) => label), first, (part) => pick(part)), show));
}

/** The two that are always there: the sound, and the way out. */
export const knobs = (sound: { on: () => boolean; turn: Run }, close: Run): HTMLElement => {
  const button = h("button", { type: "button", class: "knob", onclick: () => { sound.turn(); show(); } });
  const show = () => { replace(button, icon(sound.on() ? "loud" : "mute")); button.setAttribute("aria-label", sound.on() ? "Turn sound off" : "Turn sound on"); };
  show();
  return h("div", { class: "knobs" }, button, h("button", { type: "button", class: "knob", "aria-label": "Close", onclick: close }, icon("close")));
};
