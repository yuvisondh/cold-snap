import { RankedError, type Code, type Door, type Play, type Reply, type Round } from "../../ranked";

/*
 * One round from door to door: asks, waits, and says what came back. It neither draws nor judges. `play` is today's round on the
 * server or a past one on this page, and the clock here is only for the eye, because the server has its own.
 */

/** What a door shows while somebody looks for an answer. */
export interface Asking {
  /** `remark`: one line that says what counts, or null. */
  question(text: string, remark: string | null): void;
  /** One line under the field, for a moment. With `mean` it asks back and stays, and so does the field. */
  note(text: string, mean?: { yes: () => void; no: () => void }): void;
  /** What we are waiting for, such as a connection. Empty when it is over. */
  waits(text: string): void;
  /** When the clock runs out, by `now`. Null without a clock. */
  runs(ends: number | null): void;
  hint(ready: boolean): void;
  /** What many answers begin with. It stays. */
  letter(letter: string): void;
  /** An answer is on its way, or it came back and does not count. */
  sent(on: boolean): void;
  typed(): string;
  /** Marks what was typed, so that the next word takes its place. */
  mark(): void;
}
/** How a door was left. `refused`: something was typed that is not on the list. `late`: somebody walked away and came back after it was over. */
export interface Left { refused: boolean; late: boolean; skipped: boolean }
export interface Stage {
  asking(door: Door, round: Round, press: { answer: (text: string) => void; hint: () => void; pass: () => void }): Asking;
  /** How a door went. `next` leads to the next one, or to the end after the last. */
  result(door: Door, round: Round, next: () => void, left: Left): void;
  over(round: Round): void;
  /** What no waiting helps against, such as a day that is over. */
  trouble(code: Code): void;
  /** For screen readers. */
  say(text: string): void;
}

/** Troubles that pass. The clock goes on meanwhile, on the server as here. */
const WAITS: Partial<Record<Code, string>> = {
  offline: "No connection. Trying again.", resting: "Ranked is resting. Trying again.", slow: "One moment.", early: "",
};
const AGAIN = 1500, LOOK = 200;
/** "Do you mean …?" may still be answered this long after the clock has run out. */
const HOLD = 5000;

export function fiveDoors(play: Play, stage: Stage, now: () => number = Date.now) {
  /** Counts what is on screen. What arrives late for an earlier door finds another number and is left alone. */
  let turn = 0;
  let timer: ReturnType<typeof setInterval> | undefined;
  const leave = () => { turn++; clearInterval(timer); };

  /** `left`: the door somebody walked away from. How it went comes first, because they have not seen it. */
  function go(round: Round, left = 0): void {
    const before = round.doors[left - 1];
    if (before && before.state !== "open" && before.state !== "closed") return stage.result(before, round, () => go(round), { refused: false, late: true, skipped: false });
    const door = round.open ? round.doors[round.open.door - 1] : round.doors.find((d) => d.state === "closed");
    if (door) void ask(door, round);
    else leave(), stage.over(round);
  }

  async function ask(door: Door, before: Round): Promise<void> {
    leave();
    const mine = turn;
    let busy = true, done = false, ended = false, refused = false, skipped = false, hold = 0, ends = Infinity, hintAt = Infinity;
    let sent = "", waiting: string | null = null;
    /** Whether "Do you mean …?" stands there. What was offered only the server knows: it hears a yes or a no. */
    let offer = false;

    /** Asks until something comes back. Null when somebody has left meanwhile. */
    async function surely<T>(call: () => Promise<T>): Promise<T | null> {
      busy = true;
      try {
        for (let late = false; ; late = true) {
          try {
            const got = await call();
            if (mine !== turn) return null;
            if (late) ui.waits("");
            return got;
          } catch (error) {
            const code = error instanceof RankedError ? error.code : "resting";
            if (mine !== turn) return null;
            if (WAITS[code] === undefined) { leave(); stage.trouble(code); return null; }
            ui.waits(WAITS[code]);
            await new Promise((r) => setTimeout(r, AGAIN));
            if (mine !== turn) return null;
          }
        }
      } finally { busy = false; }
    }

    function settle(round: Round | null): void {
      if (!round || done) return;
      done = true;
      clearInterval(timer);
      stage.result(round.doors[door.door - 1]!, round, () => go(round), { refused, late: false, skipped });
    }

    async function answer(text: string): Promise<void> {
      if (!text || done) return;
      if (busy) { waiting = text; return; }
      // Return once more means yes.
      const yes = offer && text === sent;
      sent = text;
      await take(() => (yes ? play.mean(door.door, true) : play.answer(door.door, text)), `“${text}” is not on our list. Try another.`, "Not on our list. Try another.", text);
    }
    async function no(): Promise<void> {
      if (!offer || busy || done) return;
      ui.note("Try another.");
      ui.mark();
      await take(() => play.mean(door.door, false), "Try another.", "Try another.", null);
    }
    /**
     * What comes back for an answer, a yes or a no. `again`: the words for one that does not count, `aloud` the same for
     * screen readers. `twice`: what a second Return sends meanwhile for nothing. After a no the same words are a new try.
     */
    async function take(call: () => Promise<Reply>, again: string, aloud: string, twice: string | null): Promise<void> {
      const text = sent;
      offer = false, hold = 0;
      // A no is no answer.
      if (twice !== null) ui.sent(true);
      const reply = await surely(call);
      if (!reply) return;
      if (!("round" in reply)) ui.sent(false);
      if ("round" in reply) return settle(reply.round);
      if (reply.kind === "mean") {
        offer = true, hold = now() + HOLD;
        ui.note(`Do you mean ${reply.words}?`, { yes: () => void answer(sent), no: () => void no() });
        stage.say(`Do you mean ${reply.words}? Return means yes.`);
      } else {
        refused = true;
        ui.note(again);
        stage.say(aloud);
        // Somebody who is typing the next word already keeps it.
        if (ui.typed().trim() === text) ui.mark();
      }
      const next = waiting;
      waiting = null;
      if (next && next !== twice) await answer(next);
    }

    async function pass(mine = false): Promise<void> {
      if (!done && !busy) skipped = mine, settle(await surely(() => play.pass(door.door)));
    }
    async function hint(): Promise<void> {
      if (done || busy || offer) return;
      const got = await surely(() => play.hint(door.door));
      if (!got) return;
      ui.letter(got.letter);
      stage.say(`Many begin with ${got.letter}.`);
    }

    const ui = stage.asking(door, before, { answer: (text) => void answer(text.trim()), hint: () => void hint(), pass: () => void pass(true) });
    if (door.question) ui.question(door.question, door.remark);
    const round = await surely(() => play.open(door.door));
    if (!round) return;
    // Opened before, and over by now.
    if (!round.open) return settle(round);
    const at = now(), { question, remark } = round.doors[door.door - 1]!, { open } = round;
    ends = open.ends === null ? Infinity : at + open.ends;
    hintAt = at + open.hint;
    ui.question(question!, remark);
    ui.runs(round.clock ? ends : null);
    stage.say(remark ? `${question}. ${remark}` : question!);

    let told = false;
    const look = () => {
      const left = ends - now();
      // The hint would take the place of the question.
      ui.hint(now() >= hintAt && !offer);
      if (left < 10_000 && !told) told = true, stage.say("Ten seconds left");
      if (left > 0 || done || busy) return;
      // What stands in the field when the clock runs out still counts.
      const text = ui.typed().trim();
      if (!ended && text && text !== sent) return void (ended = true, answer(text));
      ended = true;
      if (now() >= hold) void pass();
    };
    look();
    timer = setInterval(look, LOOK);
    if (waiting) void answer(waiting);
  }

  return { go, leave };
}
