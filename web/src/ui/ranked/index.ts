import { dayOf, live, practice, RankedError, server, type Code, type Day, type Play, type Round, type Today } from "../../ranked";
import { fiveDoors, type Stage } from "./doors";
import * as faces from "./faces";
import { button, h, replace } from "../dom";
import { close, open, opened, reshape, say, type Face } from "../screen";
import { save, saved } from "../state";

/** The daily round on the page. It needs neither 3D nor a picture, so it opens before the campus is there. */

const SAYS: Partial<Record<Code, string>> = {
  closed: "Today's round is over.", signedout: "This browser is no longer signed in.",
};
const OTHERWISE = "Ranked is resting. You can still walk around the campus.";

function rankedFace() {
  const body = h("div", {}, h("p", { class: "quiet" }, "One moment."));
  let today: Today | null = null, leave = () => {};
  /** The door of today's round that somebody stands at. It stays when they open something else. */
  let stands: { day: Day; door: number } | null = null;
  const face: Face = { name: "ranked", side: "middle", halts: true, body, closed: () => leave() };
  /** Another panel may have taken its place. The round itself goes on, and opening it again leads back to it. */
  const here = () => opened() === face;

  /** Puts something new into the panel. The keyboard goes to its field, its first button or its heading. */
  function show(part: HTMLElement, focus: HTMLElement | null = part.querySelector<HTMLElement>("h2[tabindex]")): void {
    if (!here()) return leave();
    // The field first, in the same moment as the press. Otherwise a phone does not bring up its keyboard.
    if (focus?.matches("input")) replace(body, part), focus.focus({ preventScroll: true }), reshape(() => {});
    else reshape(() => replace(body, part)), focus?.focus({ preventScroll: true });
    // What was scrolled belongs to the page before.
    body.parentElement!.scrollTop = 0;
  }
  const back = () => void lobby();
  function trouble(code: Code): void {
    const text = SAYS[code] ?? (code === "offline" ? "No connection." : OTHERWISE);
    const words = h("p", { role: "alert" }, text);
    show(h("div", { class: "stack" }, words, h("div", { class: "actions" }, button("Try again", { class: "main", onclick: back }), button("Close", { class: "side", onclick: close }))), null);
  }
  /** Runs something that asks the server. */
  const via = async (work: () => Promise<void>) => { try { await work(); } catch (error) { if (!(error instanceof RankedError)) console.error(error); trouble(error instanceof RankedError ? error.code : "resting"); } };

  /** `first`: just opened. After today's round it then shows that round, and the rest is one press away. */
  const lobby = (first = false) => via(async () => {
    leave();
    today = await server.today();
    if (first && today.round?.finished) return over(today.round, false);
    show(faces.lobby({
      today, noClock: !!saved.noClock, clock: (noClock) => save({ noClock }), board, past,
      play: () => today!.round?.finished ? over(today!.round, false) : void via(async () => { today!.me ??= await server.join(); begin(live, await server.start(!saved.noClock), false); }),
      before: () => over(today!.before!, false),
      leave: () => void via(async () => { await server.leave(); say("Forgotten"); await lobby(); }),
    }));
  });
  /** Both together: whether one is on the board already depends on when it was made. */
  const board = () => void via(async () => { const [made, now] = await Promise.all([server.board(), server.today()]); show(faces.board(made, dayOf(Date.now()), today = now, back)); });
  const past = () => void via(async () => { const play = practice(await server.past("latest"), !saved.noClock); begin(play, await play.round(), true); });

  function begin(play: Play, round: Round, isPast: boolean): void {
    const stage: Stage = {
      asking(door, round, press) { if (!isPast) stands = { day: round.day, door: door.door }; const made = faces.asking(door, round, press); show(made.body, made.focus); return made.asking; },
      result(door, round, next, refused, late) {
        if (!isPast) stands = null;
        const part = faces.result(door, round, next, refused, late);
        show(part, part.querySelector<HTMLElement>(".main"));
        say(faces.told(door, round.final));
      },
      over: (round) => over(round, isPast), trouble, say: (text) => { if (here()) say(text); },
    };
    const game = fiveDoors(play, stage);
    leave();
    leave = game.leave;
    game.go(round, !isPast && stands?.day === round.day ? stands.door : 0);
  }

  function over(round: Round, isPast: boolean): void {
    const me = today?.me;
    const counts = !isPast && !!me && round.doors.some((door) => door.state !== "out"), asks = counts && me.show === null;
    // The question about the name comes first, and alone. After it the ways on.
    const buttons = h("div", { class: "actions" },
      isPast && today?.types && !today.round ? button("Play today", { class: "main", onclick: back }) : !asks && button("Board", { class: "side", onclick: board }),
      !asks && button("Five Doors", { class: "side", onclick: back }), button("Close", { class: "side", onclick: close }));
    const part = faces.ending(round, isPast,
      counts && faces.showMe(me, (yes) => void via(async () => { today!.me = await server.show(yes); say(yes ? "You are on the board" : "You are not on the board"); over(round, false); })),
      buttons);
    show(part);
  }

  return Object.assign(face, { begin: () => lobby(true) });
}

/** Opens the round, or brings it back where it was left. */
export function openRanked(): void {
  const face = rankedFace();
  open(face);
  void face.begin();
}
