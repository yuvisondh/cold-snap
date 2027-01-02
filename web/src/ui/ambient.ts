import type { Departure } from "../contracts";
import { nextDepartures, stopsNear, vehiclesAt, watchLive, type Stop } from "../transit";
import { liveWeather } from "../weather/live";
import { soon } from "./cues";
import { h, setText } from "./dom";
import * as faces from "./faces";
import { due, metres, walk } from "./format";
import { anew, choose, clearRoute, cueAt, follow, newHints, setStep, showTimes, startGuide, turnTo, turnWithWeather, walkForMe, walker, type Where } from "./guide";
import { rideWords } from "./heights";
import { momentOf, type Moment } from "./moments";
import { bring, close, explore, inMap, inStart, inWorld, map, moved, open, opened, reshape, say, sheet, type Face } from "./screen";
import { goalOf, nearTo, roomAt, STATION } from "./search";
import { hasClasses } from "./classes/offers";
import { now, save, saved, state, wishes } from "./state";
import { across, PLATFORM } from "../vehicles/place";

/*
 * Brings each thing when its moment comes and takes it away again. Looks at the person a few times a second;
 * moments.ts decides which moment it is.
 */
const BEAT = 0.15;
/** Metres from the platform and from a bus stop where the next departure shows. */
const BESIDE = 10;
const STOP = 14;

/** The next train each way. */
export const nextTrains = (): Departure[] => ["6816", "8566"].flatMap((id) => nextDepartures(id, now(), undefined, 1)).sort((a, b) => a.at - b.at);
const openTrain = () => void choose(STATION);

/* ---- Notes that leave by themselves ---- */

/** One that `stays` is still there after its time, as long as somebody stands where they got it. */
let note: { face: Face; until: number; stays: boolean } | null = null;
const waiting: { face: () => Face; seconds: number; stays: boolean }[] = [];
function tell(face: () => Face, seconds = 3.5, stays = false): void {
  waiting.push({ face, seconds, stays });
}
const untell = () => { note = null; beat(); };
/** Whether this visit has had its one offer of a faster picture. */
let offered = false;
function offerFast(): void {
  offered = true;
  tell(() => ({ name: "slow", body: faces.slow({ fast: () => { save({ quality: "low" }); say("The picture is simpler now"); untell(); }, no: untell }) }), 20);
}

/* ---- The beat ---- */

let still = 0, second = 0, walked = 0, gone = 0, paused = false, openFor = 0;
let stop: { stop: Stop; next: Departure } | null = null;
let last: { x: number; z: number } | null = null;
let wished = "";
/** What belongs to somebody's classes loads once there are some. */
let classes: typeof import("./classes/face") | null = null;
let lesson: ReturnType<typeof import("./classes/face").soonest> = null;

let weather: Promise<unknown> = Promise.resolve();
/** Resolves when Calgary's weather is here, or when nobody should wait for it any longer. */
export const weatherKnown = (): Promise<unknown> => weather;

export function startAmbient(): void {
  watchLive();
  weather = Promise.race([liveWeather().then((report) => { state.weather = report.weather; }), new Promise((done) => setTimeout(done, 1500))]);
  setInterval(beat, BEAT * 1000);
  setInterval(() => {
    if (document.hidden || !inMap()) return;
    map.state.vehicles = vehiclesAt(now());
    map.draw();
  }, 1000);
  beat();
}

function beat(): void {
  const { world } = state;
  if (world?.flyover) return bring("clear");
  const me = world?.player;
  const moving = !!me && !world!.paused && inWorld() && me.speed > 0.3;
  still = moving ? 0 : still + BEAT;
  const by = me && last && moving ? Math.hypot(me.x - last.x, me.z - last.z) : 0;
  walked += by;
  gone = state.following ? gone + by : 0;
  if (!state.following) told = "";
  last = me ? { x: me.x, z: me.z } : null;
  if (by && walked > 1) moved();
  // Whoever starts to walk on the first page has chosen.
  if (me && inStart() && me.speed > 0.3) explore();

  // Something small that a person opened leaves when they walk on. Whoever opens it while walking stops first.
  const held = opened();
  openFor = held ? openFor + BEAT : 0;
  if (!held) paused = false;
  else if (still > 0.4) paused = true;
  else if (moving && !held.title && held.name !== "search" && (paused || (held.name === "pause" && openFor > 5))) {
    // Whoever has looked up a place and walks on wants to go there.
    if (held.name === "place" && state.route && state.from === "here") startGuide(); else close();
    paused = false;
  }

  if ((second += BEAT) > 1) {
    second = 0;
    stop = me && inWorld() ? stopHere(me) : null;
    if (!classes && hasClasses()) void import("./classes/face").then((m) => { classes = m; });
    lesson = classes?.soonest(Date.now()) ?? null;
  }
  if (world?.slow && !offered && inWorld() && !held && !state.following && saved.quality !== "low") offerFast();
  turnWithWeather();
  // The minutes in an open list change with the weather, like those on a card.
  const wish = JSON.stringify(wishes());
  if (wish !== wished && opened()?.name === "search") showTimes(opened()!.body, 0);
  wished = wish;
  const where = follow(BEAT);
  if (where === "arrived") {
    const { to, atDoor } = state, room = state.room ?? state.missing, end = state.route?.steps.at(-1)?.points.at(-1);
    clearRoute();
    if (to && end && roomAt(to, room)) state.reached = { spot: to, room: room!, end };
    // Whoever still has to find the room by themselves may take all the time they need to read that.
    if (to) { tell(() => ({ name: "arrived", body: faces.arrived(to, room, untell, atDoor) }), 5, room !== null && !roomAt(to, room)); say(faces.there(to, room, atDoor)); }
    return;
  }
  near = where;
  // A new way is on its way: what shows stays until it is here.
  if (state.following && !state.route) return;
  const read = where && !anew.metres && current?.body.querySelector("p.quiet");
  if (read) reshape(() => read.remove());
  // "Run" and "Jump" are there until someone has walked and for as long as they walk. Beside a question even the ring leaves, until a thumb is put down.
  // The thumb ring shows how to walk until someone has. From then on it is there only under a thumb.
  document.body.dataset.stick = walked < 3 ? "resting" : "away";
  document.body.dataset.thumbs = held && !moving ? "away" : still < 3 || walked < 3 ? "walking" : "resting";
  if (note && note.until < Date.now() && !(note.stays && still > 0 && inWorld() && !state.to)) note = state.reached = null;
  if (!note && waiting.length && !held && !state.following) {
    const { face, seconds, stays } = waiting.shift()!;
    note = { face: face(), until: Date.now() + seconds * 1000, stays };
  }
  const moment = momentOf({
    ride: !!where?.ride, lost: !!where?.lost, turning: where?.cue != null, note: note !== null,
    guided: state.following, gone: gone > 1 || walker.walking(), byHand: !world, still: inWorld() ? still : 99, onMap: inMap(), atStart: inStart(), lesson: lesson !== null, stop: stop !== null,
  });
  show(moment, where);
  if (where) steer(where);
}

/** The station, or the bus stop someone stands at, with what leaves from it next. */
function stopHere({ x, z }: { x: number; z: number }): typeof stop {
  const [along, side] = across(x, z);
  const station = along > PLATFORM.start - BESIDE && along < PLATFORM.end + BESIDE && side > PLATFORM.west - BESIDE && side < PLATFORM.east + BESIDE;
  const near = stopsNear(x, z, station ? 150 : STOP).find((s) => !station || s.kind === "train");
  if (!near) return null;
  const next = near.kind === "train" ? nextTrains()[0] : nextDepartures(near.id, now(), undefined, 1)[0];
  return next ? { stop: near, next } : null;
}

const leaves = () => faces.departure({ next: stop!.next, now: now(), open: stop!.stop.kind === "train" ? openTrain : () => void sheet("trains") });

let current: Face | null = null;
/** Where the person was at the last beat. */
let near: Where | null = null;
function show(moment: Moment, where: Where | null): void {
  const { route, step } = state;
  // Another way is news, also where the moment stays the same.
  const put = (key: string, make: () => Face) => bring(`${key} ${anew.ways}`, () => (current = make()));
  const stopKey = stop ? `${stop.stop.id} ${due(stop.next.at, now())}` : "";
  switch (moment) {
    case "find":
      return put("find", () => ({ name: "find", pill: true, body: h("div", {}) }));
    case "class":
      return put(`class ${lesson!.at} ${walked > 1}`, () => classes!.classFace(lesson!, walked > 1));
    case "stop":
      return put(`stop ${stopKey}`, () => ({ name: "stop", body: leaves() }));
    case "note":
      return put(`note ${note!.until}`, () => note!.face);
    case "lost":
      return put("lost", () => { say("Off the way. Turn back"); return { name: "lost", map: true, body: trip(faces.lost(where!.metres)) }; });
    case "ride":
      return put(`ride ${where!.ride!.step}`, () => ({ name: "cue", body: trip(lift(where!, ask), newHints()) }));
    case "cue": {
      if (!state.world) {
        const last = step === route!.steps.length - 1;
        return put(`step ${step}`, () => ({ name: "hand", body: faces.byHand({
          cue: cueAt(step, route!.steps[step]!.metres), first: step === 0, last, back: () => setStep(step - 1), next: () => setStep(step + 1), end: clearRoute,
        }) }));
      }
      const next = where?.cue ?? where?.next ?? null;
      if (next === null) return put("way", () => way(where));
      return put(`cue ${next}`, () => ({ name: "cue", body: trip(turn(next, where!, ask), newHints()) }));
    }
    case "way":
      return put(`way ${where?.next}`, () => way(where));
    case "pause":
      return put(`pause ${walker.walking()} ${where?.next} ${where?.cue} ${where?.ride?.step}`, () => choices(where));
    default:
      return bring("clear");
  }
}

/** What the way holds next, over the line that is the same all along it. */
const trip = (...above: (HTMLElement | false)[]): HTMLElement => faces.trip({ spot: state.to!, room: state.room, seconds: state.route!.seconds, end: clearRoute }, ...above);
/** Says each thing on a way once, however often it shows. */
let told = "";
const tellOnce = (step: number, words: string): void => { const key = `${anew.ways} ${step} ${words}`; if (key !== told) say(words); told = key; };
const lift = ({ ride, reach }: Where, open?: () => void): HTMLElement => {
  const to = rideWords(ride!.from, ride!.to, ride!.floor);
  tellOnce(ride!.step, `Take the elevator ${to}`);
  return faces.cue({ glyph: "lift", words: "Elevator", to, name: null, metres: reach }, open, true);
};
const turn = (step: number, { metres }: Where, open?: () => void): HTMLElement => {
  tellOnce(step, state.route!.steps[step]!.text);
  return faces.cue(cueAt(step, metres), open, true);
};
const ahead = (where: Where | null, open?: () => void) =>
  faces.way({ metres: where?.metres ?? state.route!.steps[state.step]!.metres, then: where?.next == null ? null : soon(state.route!, where.next), open });
const way = (where: Where | null): Face => ({ name: "way", body: trip(ahead(where, ask), newHints()) });
/** What someone on the way can do besides walking on, under what comes next. Before they set off that is the arrow to the way. */
const choices = (where: Where | null): Face => ({ name: "pause", body: trip(gone < 1 || !where ? ahead(where) : where.ride ? lift(where) : where.cue !== null ? turn(where.cue, where) : ahead(where), newHints(), faces.choices({
  walking: walker.walking(), walk: walker.walkTo && (() => { walkForMe(); close(); }), more: () => void sheet("place", state.to!),
})) });
const ask = () => open(choices(near));

/** Keeps the arrow, the metres and the minutes right wherever they show, without drawing the rest again. */
function steer({ ahead: to, secondsLeft, metres: far, ride, reach }: Where): void {
  for (const face of [current, opened()]) {
    if (!face || !/^(way|cue|pause|lost)$/.test(face.name)) continue;
    // A turn, a door or a lift has no metres once somebody stands before it.
    const turning = face.name !== "lost" && !face.body.querySelector(".way"), left = ride && turning ? reach : far;
    const arrow = face.body.querySelector<SVGElement>(".steer");
    if (arrow) {
      arrow.style.rotate = `${turnTo(to)}deg`;
      // Whoever stands before the stairs or the lift sees where they are.
      arrow.style.display = turning && left < 3 ? "none" : "";
    }
    setText(face.body.querySelector(".figure")!, turning && left < 3 ? "" : metres(left));
    setText(face.body.querySelector(".time")!, walk(secondsLeft, nearTo(goalOf(state.to!, state.room))));
  }
}
