import { dayOf, live, practice, RankedError, server, type Code, type Day, type Door, type Play, type Round, type Today } from "../../ranked";
import { close, open, opened, reshape, say, type Face } from "../screen";
import { h, replace } from "../dom";
import { outside, save, saved } from "../state";
import { isSnowy } from "../words";
import { fiveDoors, type Left, type Stage } from "./doors";
import { createEvening, givenOf, type Season } from "./evening";
import * as faces from "./faces";
import "./ranked.css";
import { clockScene, revealScene } from "./reveal/scene";
import { shareText } from "./reveal/share";
import { createSounds } from "./reveal/sounds";
import type { Scene } from "./reveal/stage";
import { at, held, planFor } from "./reveal/timeline";
import { TABLE, type Order } from "./reveal/windows";

/** The daily round on a page of its own, in front of an evening over the campus. It needs neither 3D nor a picture to work. */

const SAYS: Partial<Record<Code, string>> = {
  closed: "Today's round is over.", signedout: "This browser is no longer signed in.",
};
const OTHERWISE = "Ranked is resting. You can still walk around the campus.";

/** Snow where there is snow outside. Until the weather is known, the month decides. */
function season(): Season {
  const weather = outside(), month = new Date().getMonth();
  return (weather ? isSnowy(weather) : month <= 2 || month >= 10) ? "snow" : "july";
}
const blank = () => new Uint8Array(TABLE * TABLE * 4);
/** The sound as it was before somebody turned it off here. */
let before = 0.6;

function rankedFace() {
  const view = h("div", { class: "view" }, h("p", { class: "wait" }, "One moment.")), body = h("div", { class: "game", tabIndex: -1 });
  const sounds = createSounds(() => saved.sound), evening = createEvening(season(), () => body, () => view.querySelector(".words"));
  const sound = { on: () => saved.sound > 0, turn: () => { if (saved.sound) before = saved.sound, sounds.stop(), save({ sound: 0 }); else save({ sound: before }), sounds.wake(), sounds.tick(); } };
  let today: Today | null = null, leave = () => {};
  /** The door of today's round that somebody stands at. It stays when they open something else. */
  let stands: { day: Day; door: number } | null = null;
  /** Something was typed that is not on our list. */
  let tonight = false;
  /** Shows the last picture of an answer at once. Null when nothing moves. */
  let skip: (() => void) | null = null;
  const end = () => { leave(); sounds.stop(); sounds.end(); evening.end(); removeEventListener("resize", keyboard); visualViewport?.removeEventListener("resize", keyboard); };
  const face: Face = { name: "ranked", full: true, halts: true, body, closed: end };
  /** Another panel may have taken its place. The round itself goes on, and opening it again leads back to it. */
  const here = () => opened() === face;

  replace(body, evening.element, h("div", { class: "shade day", "aria-hidden": "true" }), h("div", { class: "shade night", "aria-hidden": "true" }), view, faces.knobs(sound, close));
  // Any key and any tap ends what moves. The letters that open other things on the campus rest here.
  body.addEventListener("pointerdown", (e) => { sounds.wake(); if (!(e.target as Element).closest(".knobs")) skip?.(); });
  body.addEventListener("keydown", (e) => {
    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) e.stopPropagation();
    if (!e.repeat && !["Escape", "Tab", "Shift", "Meta", "Control", "Alt"].includes(e.key)) skip?.();
  });
  /** Some phones lay their keyboard over the page. Then the question gets smaller and stands above it. */
  const keyboard = () => {
    const { height, offsetTop } = visualViewport ?? { height: innerHeight, offsetTop: 0 }, under = Math.max(0, innerHeight - height - offsetTop);
    body.style.setProperty("--below", `${under > 120 ? Math.round(under) : 0}px`);
    body.dataset.typing = String(under > 120);
  };
  visualViewport?.addEventListener("resize", keyboard);
  addEventListener("resize", keyboard);

  /** Puts something new on the page. The keyboard goes to its field, its first button or its heading. `dark`: it stands in the night. */
  function show(part: HTMLElement, focus: HTMLElement | null = part.querySelector<HTMLElement>("h2[tabindex]"), dark = true): void {
    if (!here()) return leave();
    skip = null;
    body.dataset.dark = String(dark);
    // The field first, in the same moment as the press. Otherwise a phone does not bring up its keyboard.
    if (focus?.matches("input")) replace(view, part), focus.focus({ preventScroll: true }), reshape(() => {});
    else reshape(() => replace(view, part)), focus?.focus({ preventScroll: true });
    // What was scrolled belongs to the page before.
    body.scrollTop = 0;
  }
  const back = () => void lobby();
  function trouble(code: Code): void {
    const text = SAYS[code] ?? (code === "offline" ? "No connection." : OTHERWISE);
    show(faces.trouble(text, back, close));
    evening.rest(true);
  }
  /** Runs something that asks the server. */
  const via = async (work: () => Promise<void>) => { try { await work(); } catch (error) { if (!(error instanceof RankedError)) console.error(error); trouble(error instanceof RankedError ? error.code : "resting"); } };

  /** `first`: just opened. After today's round it then shows that round, and the rest is one press away. */
  const lobby = (first = false) => via(async () => {
    leave();
    today = await server.today();
    if (first && today.round?.finished) return evening.load(), over(today.round, false);
    show(faces.lobby({
      today, noClock: !!saved.noClock, past, board: () => board(back), rules,
      play: () => { sounds.wake(); evening.load(); if (today!.round?.finished) over(today!.round, false); else void via(async () => { today!.me ??= await server.join(); begin(live, await server.start(!saved.noClock), false); }); },
    }), undefined, false);
    evening.rest(false);
  });
  function rules(): void {
    show(faces.rules({
      today: today!, noClock: !!saved.noClock, clock: (noClock) => save({ noClock }), past, back,
      before: () => { evening.load(); over(today!.before!, false); },
      leave: () => void via(async () => { await server.leave(); say("Forgotten"); await lobby(); }),
    }));
    evening.rest(true);
  }
  /** Both together: whether one is on the board already depends on when it was made. */
  const board = (from: () => void) => void via(async () => { const [made, now] = await Promise.all([server.board(), server.today()]); show(faces.board(made, dayOf(Date.now()), today = now, from)); evening.rest(true); });
  const past = () => { sounds.wake(); evening.load(); void via(async () => { const play = practice(await server.past("latest"), !saved.noClock); begin(play, await play.round(), true); }); };

  function begin(play: Play, round: Round, isPast: boolean): void {
    evening.load();
    /** When the last answer was sent, by the page's own clock, and what the evening looked like. */
    let sentAt = 0, from = { evening: 0, night: 0 };
    const stage: Stage = {
      asking(door, round, act) {
        if (!isPast) stands = { day: round.day, door: door.door };
        const made = faces.asking(door, round, act), { clock, ...asking } = made.asking;
        let ends: number | null = null, told = Infinity, came = false;
        /** Every try holds its breath: it gets a little darker until we know, and your window begins to glow. */
        let shade = 0, wish = 0, since = performance.now();
        const left = () => (ends === null ? null : Math.max(0, Math.min(40, (ends - Date.now()) / 1000)));
        const one = blank();
        show(made.body, made.focus, false);
        evening.show((): Scene => {
          shade += (wish - shade) * Math.min(1, (performance.now() - since) / 160); since = performance.now();
          const base = clockScene(left(), evening.free(), evening.night), mine = shade < 0.01 ? null : evening.order(door.door, false);
          if (shade < 0.01) return base;
          if (!mine) return { ...base, night: Math.max(base.night, shade * 0.5) };
          one.fill(0); one[mine.yours * 4] = 120; one[mine.yours * 4 + 1] = 255;
          return { ...base, night: Math.max(base.night, shade * 0.8), lamps: one, yours: mine.yours, glow: 0.3 * shade, back: 1 - 0.35 * shade, lift: shade };
        }, () => {
          const now = left();
          if (now === null) return;
          clock(now);
          const seconds = Math.ceil(now);
          if (seconds >= told) return;
          told = seconds;
          if (seconds === 20) sounds.gold(); else if (seconds === 10) sounds.ten(); else if (seconds <= 5 && seconds > 0) sounds.tick();
        });
        return {
          ...asking,
          runs(at) { ends = at; },
          sent(on) {
            came = !on; wish = on ? 1 : 0;
            if (!on) return;
            sentAt = performance.now(); from = { evening: Math.min(2, evening.last?.evening ?? 0), night: 0 };
            sounds.wake(); sounds.sent();
          },
          note(text, mean) {
            if (mean) wish = 1;
            else if (text && came) sounds.wrong();
            came = false;
            asking.note(text, mean);
          },
        };
      },
      result(door, round, next, how) {
        if (!isPast) stands = null, tonight ||= how.refused;
        if (door.state === "fits") reveal(door, round, next, how.late ? performance.now() : sentAt, from);
        else miss(door, round, next, how);
      },
      over: (round) => over(round, isPast), trouble, say: (text) => { if (here()) say(text); },
    };
    const game = fiveDoors(play, stage);
    leave();
    leave = game.leave;
    game.go(round, !isPast && stands?.day === round.day ? stands.door : 0);
  }

  /** One answer, from the window going on to the name of the level. A tap or a key shows the end at once. */
  function reveal(door: Door, round: Round, next: () => void, sent: number, from: { evening: number; night: number }): void {
    const plan = planFor(givenOf(door), evening.calm), answered = performance.now() - sent, table = blank();
    let ready = Infinity, order: Order | null = null, jumped = 0, named = false;
    const time = () => (jumped ? plan.end + performance.now() - jumped : held(performance.now() - sent, answered));
    const part = faces.revealed(door, round, plan, () => { if (performance.now() > ready) next(); });
    show(part.body, body);
    sounds.play(plan, answered);
    skip = () => { if (!named && !jumped) sounds.stop(), jumped = performance.now(); };
    evening.show(() => {
      order ??= evening.order(door.door, plan.ai);
      return order ? revealScene(plan, order, time(), from, evening.free(), table) : { ...clockScene(0, evening.free(), table), ...from, night: 1 };
    }, () => {
      const now = at(plan, time());
      part.set(now);
      if (!now.named || named) return;
      named = true; skip = null;
      // Somebody who tapped to see the end has not yet pressed "Next".
      ready = performance.now() + 260;
      sounds.level(plan.level.id);
      say(faces.told(door, plan));
      part.next.focus({ preventScroll: true });
    });
  }
  function miss(door: Door, round: Round, next: () => void, how: Left): void {
    const part = faces.nothing(door, round, next, how);
    sounds.stop(); sounds.night();
    show(part, part.querySelector<HTMLElement>(".foot .press"));
    evening.rest(true);
    say(faces.missed(door, round));
  }

  function over(round: Round, isPast: boolean): void {
    leave();
    const me = today?.me;
    const counts = !isPast && !!me && round.doors.some((door) => door.state !== "out"), asks = counts && me.show === null;
    const again = () => over(round, isPast);
    const share = h("button", { type: "button", class: "press", onclick: () => void send() }, h("span", {}, "Share")), text = h("p", { class: "message", hidden: true });
    /** The phone's own way to share where there is one, else the clipboard. The words stand there, too, for whom neither works. */
    async function send(): Promise<void> {
      const words = shareText(round.doors, round.points, faces.dateOf(round.day));
      text.textContent = words; text.hidden = false;
      try {
        if (navigator.share && matchMedia("(pointer: coarse)").matches) return await navigator.share({ text: words });
        await navigator.clipboard.writeText(words);
        share.textContent = "Copied"; say("Copied");
      } catch (error) { if ((error as Error).name !== "AbortError") getSelection()?.selectAllChildren(text); }
    }
    const second = (label: string, run: () => void) => h("button", { type: "button", class: "press second", onclick: run }, h("span", {}, label));
    let pictures = evening.towers(round.doors);
    const { body: part, sum } = faces.ending(round, isPast, pictures, tonight,
      counts && faces.showMe(me, (yes) => void via(async () => { today!.me = await server.show(yes); say(yes ? "You are on the board" : "You are not on the board"); again(); })),
      text,
      // The question about the name comes first, and alone. After it the ways on.
      !asks && h("div", { class: "ways" }, isPast ? (today?.types && !today.round ? h("button", { type: "button", class: "press", onclick: back }, h("span", {}, "Play today")) : null) : share, second("Board", () => board(again)), second("Back", back)));
    show(part);
    const began = performance.now(), { points } = round;
    let counting = true;
    if (!evening.calm) sum.textContent = "0";
    evening.rest(true, () => {
      // Somebody who comes back to a finished round sees it before its pictures are there.
      if (!pictures.length && evening.ready) pictures = evening.towers(round.doors), part.querySelectorAll(".homes li").forEach((home, i) => home.prepend(pictures[i]!));
      if (!counting) return;
      const t = evening.calm ? 1 : Math.max(0, Math.min(1, (performance.now() - began - 350) / 700));
      sum.textContent = String(Math.round(points * (1 - (1 - t) ** 3)));
      counting = t < 1;
    });
    if (!isPast && !round.final) sounds.chord();
  }

  return Object.assign(face, { begin: () => lobby(true), end });
}

let last: ReturnType<typeof rankedFace> | null = null;
/** Opens the round, or brings it back where it was left. */
export function openRanked(): void {
  // Another panel may have taken the place of the one before, with its pictures still on the chip.
  last?.end();
  const face = last = rankedFace();
  open(face);
  void face.begin();
}
