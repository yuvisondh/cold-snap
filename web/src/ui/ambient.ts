import type { Departure } from "../contracts";
import { challengeFor } from "../game";
import { nextDepartures, stopsNear, vehiclesAt, watchLive, type Stop } from "../transit";
import { liveWeather } from "../weather/live";
import { h, setText } from "./dom";
import * as faces from "./faces";
import { due, metres, walk } from "./format";
import { anew, choose, clearRoute, cueAt, follow, newHints, setStep, turnTo, turnWithWeather, walkForMe, walker, type Where } from "./guide";
import { rideWords } from "./heights";
import { momentOf, type Moment } from "./moments";
import { openToday, raceFace } from "./race";
import { save as record } from "./saves";
import { bring, close, inWorld, map, open, opened, reshape, say, sheet, type Face } from "./screen";
import { STATION, type Spot } from "./search";
import { now, save, saved, state, touch } from "./state";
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

/** What the empty search field offers. */
export const openers = (): HTMLElement =>
  faces.openers({ race: challengeFor(Date.now()), next: nextTrains()[0] ?? null, now: now(), openRace: openToday, openTrain });

/* ---- Notes that leave by themselves ---- */

let note: { face: Face; until: number } | null = null;
const waiting: { face: () => Face; seconds: number }[] = [];
export function tell(face: () => Face, seconds = 3.5): void {
  waiting.push({ face, seconds });
}
const plainNote = (body: HTMLElement) => (): Face => ({ name: "note", body });
export const tellStamp = (spot: Spot): void => tell(plainNote(faces.stamp(spot, () => void sheet("place", spot))), 3);

let loud = saved.sound || 0.6;
/** Turns all sound off, or back to where it was. */
export function mute(): void {
  if (saved.sound) loud = saved.sound;
  save({ sound: saved.sound ? 0 : loud });
  const text = saved.sound ? "Sound on" : "Sound off";
  say(text);
  tell(plainNote(faces.plain(text)), 1.5);
}

/* ---- The beat ---- */

let still = 0, touched = 0, second = 0, walked = 0, gone = 0, paused = false, openFor = 0;
let stop: { stop: Stop; next: Departure } | null = null;
let last: { x: number; z: number } | null = null;

export function startAmbient(): void {
  watchLive();
  void liveWeather().then(({ weather }) => { state.weather = weather; });
  setInterval(beat, BEAT * 1000);
  setInterval(() => {
    map.state.found = new Set(record.stamps.map((s) => s.placeId));
    if (document.hidden || inWorld()) return;
    map.state.vehicles = vehiclesAt(now());
    map.draw();
  }, 1000);
  // A tap brings the screen back, as it wakes the one in a car. A thumb that steers or looks around does not.
  const canvas = document.getElementById("view")!;
  let tap = { x: 0, y: 0, at: 0 };
  canvas.addEventListener("pointerdown", (e) => { tap = { x: e.clientX, y: e.clientY, at: e.timeStamp }; });
  canvas.addEventListener("pointerup", (e) => {
    if (e.pointerType === "touch" && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) < 8 && e.timeStamp - tap.at < 400) touched = Date.now() + 4000;
  });
  beat();
}

function beat(): void {
  const { world } = state;
  if (world?.flyover) return bring("clear");
  const me = world?.player;
  const moving = !!me && inWorld() && me.speed > 0.3;
  still = moving ? 0 : still + BEAT;
  const moved = me && last && moving ? Math.hypot(me.x - last.x, me.z - last.z) : 0;
  walked += moved;
  gone = state.following ? gone + moved : 0;
  last = me ? { x: me.x, z: me.z } : null;
  if (moving && !saved.hinted && walked > 3) save({ hinted: true });

  // Something small that a person opened leaves when they walk on. After a sprint to the finish they stop first.
  const held = opened();
  openFor = held ? openFor + BEAT : 0;
  if (!held) paused = false;
  else if (still > 0.4) paused = true;
  else if (moving && !held.title && held.name !== "search" && (paused || (held.name === "pause" && openFor > 5))) { close(); paused = false; }

  if ((second += BEAT) > 1) {
    second = 0;
    stop = me && inWorld() ? stopHere(me) : null;
  }
  turnWithWeather();
  const where = follow(BEAT);
  if (where === "arrived") {
    const { to, room } = state;
    clearRoute();
    if (to) { tell(() => ({ name: "arrived", body: faces.arrived(to, room) }), 5); say(`You have arrived at ${to.name}${room ? `. Look for room ${room}` : ""}`); }
    return;
  }
  // A new way is on its way: what shows stays until it is here.
  if (state.following && !state.route) return;
  const read = where && !anew.metres && current?.body.querySelector("p.quiet");
  if (read) reshape(() => read.remove());
  const race = raceFace();
  // "Run" and "Jump" are there for as long as someone walks or races. Beside a question even the ring leaves, until a thumb is put down.
  // The thumb ring shows how to walk until someone has. From then on it is there only under a thumb.
  document.body.dataset.stick = walked < 3 ? "resting" : "away";
  document.body.dataset.thumbs = race ? "walking" : held && !moving ? "away" : still < 3 ? "walking" : "resting";
  if (note && note.until < Date.now()) note = null;
  if (!note && waiting.length && !race && !held && !state.following) {
    const { face, seconds } = waiting.shift()!;
    note = { face: face(), until: Date.now() + seconds * 1000 };
  }
  const moment = momentOf({
    racing: race !== null, ride: !!where?.ride, lost: !!where?.lost, turning: where?.cue != null, note: note !== null,
    guided: state.following, gone: gone > 1, byHand: !world, still: !inWorld() || (touched > Date.now() && !state.following) ? 99 : still, stepped: walked > 1, stop: stop !== null,
  });
  if (moment === "race") return bring(race!.name, () => race!);
  show(moment, where);
  if (where && !where.ride) steer(where);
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

const pilled = (name: string, body: HTMLElement): Face => ({ name, pill: true, body });
const leaves = () => faces.departure({ next: stop!.next, now: now(), open: stop!.stop.kind === "train" ? openTrain : () => void sheet("trains") });

let current: Face | null = null;
function show(moment: Moment, where: Where | null): void {
  const { route, world, step } = state;
  // Another way is news, also where the moment stays the same.
  const put = (key: string, make: () => Face) => bring(`${key} ${anew.ways}`, () => (current = make()));
  const stopKey = stop ? `${stop.stop.id} ${due(stop.next.at, now())}` : "";
  switch (moment) {
    case "arrive": {
      const keys = !!world && inWorld() && !saved.hinted && !touch();
      return put(`arrival ${keys}`, () => pilled("arrive", faces.arrive(keys)));
    }
    case "rest":
      return put(`rest ${stopKey}`, () => pilled("rest", stop ? leaves() : h("div", {})));
    case "stop":
      return put(`stop ${stopKey}`, () => ({ name: "stop", body: leaves() }));
    case "note":
      return put(`note ${note!.until}`, () => note!.face);
    case "lost":
      put("lost", () => { say("Off the way. Turn back"); return { name: "lost", map: true, body: faces.lost(where!.metres) }; });
      return figure(where!.metres);
    case "ride": {
      const { ride, reach } = where!;
      const words = rideWords(ride!.from, ride!.to);
      put(`ride ${ride!.step}`, () => {
        say(`Take the elevator ${words}`);
        return { name: "cue", body: noted(faces.cue({ glyph: ride!.to < ride!.from ? "down" : "arrow", words: words.replace(/^./, (c) => c.toUpperCase()).replace(/ floors?$/, ""), name: null, metres: reach }, ask)) };
      });
      return figure(reach);
    }
    case "cue": {
      if (!world) {
        const last = step === route!.steps.length - 1;
        return put(`step ${step}`, () => ({ name: "hand", body: faces.byHand({
          cue: cueAt(step, route!.steps[step]!.metres), first: step === 0, last, back: () => setStep(step - 1), next: () => setStep(step + 1), end: clearRoute,
        }) }));
      }
      const next = where?.cue ?? where?.next ?? null;
      if (next === null) return put("way", way);
      put(`cue ${next}`, () => {
        say(route!.steps[next]!.text);
        return { name: "cue", body: noted(faces.cue(cueAt(next, where!.metres), ask)) };
      });
      return figure(where!.metres);
    }
    case "way":
      return put("way", way);
    case "pause":
      return put(`pause ${walker.walking()}`, choices);
    default:
      return bring("clear");
  }
}

/** With the hints of a new way under it. */
const noted = (body: HTMLElement): HTMLElement => { const hints = newHints(); return hints ? h("div", {}, body, hints) : body; };
const way = (): Face => ({ name: "way", body: noted(faces.way({ seconds: state.route!.seconds, open: ask })) });
/** What someone on the way can do besides walking on. */
const choices = (): Face => ({ name: "pause", body: faces.pause({
  seconds: state.route!.seconds, spot: state.to!, hints: newHints(), walking: walker.walking(),
  walk: walker.walkTo && (() => { walkForMe(); close(); }), more: () => void sheet("place", state.to!), end: clearRoute,
}) });
const ask = () => open(choices());

/** Keeps the arrow and the time right wherever they show. */
function steer({ ahead, secondsLeft }: Where): void {
  for (const face of [current, opened()]) {
    if (!face || !/^(way|pause|lost)$/.test(face.name)) continue;
    face.body.querySelector<SVGElement>(".steer")!.style.rotate = `${turnTo(ahead)}deg`;
    if (face.name !== "lost") setText(face.body.querySelector(".figure")!, walk(secondsLeft));
  }
}

/** Counts the metres down without drawing the rest again. */
function figure(far: number): void {
  const box = current?.body.querySelector(".figure");
  if (box) setText(box, far < 3 ? "" : metres(far));
}
