import type { Departure } from "../contracts";
import { challengeFor } from "../game";
import { nextDepartures, stopsNear, vehiclesAt, watchLive, type Stop } from "../transit";
import { h, setText } from "./dom";
import * as faces from "./faces";
import { due, metres, walk } from "./format";
import { choose, clearRoute, cueAt, follow, setStep, turnTo, walkForMe, walker, type Where } from "./guide";
import { rideWords } from "./heights";
import { momentOf, type Moment } from "./moments";
import { openToday, raceFace } from "./race";
import { save as record } from "./saves";
import { bring, close, inWorld, map, opened, say, sheet, type Face } from "./screen";
import { STATION, type Spot } from "./search";
import { now, save, saved, state } from "./state";

/*
 * Brings each thing when its moment comes and takes it away again. Looks at the person a few times a second;
 * moments.ts decides which moment it is.
 */
const BEAT = 0.15;
/** Metres from the station's middle and from a bus stop where the next departure shows. */
const PLATFORM = 45;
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

/* ---- The beat ---- */

let still = 0, touched = 0, second = 0, walked = 0, paused = false;
let stop: { stop: Stop; next: Departure } | null = null;
let last: { x: number; z: number } | null = null;

export function startAmbient(): void {
  watchLive();
  setInterval(beat, BEAT * 1000);
  setInterval(() => {
    map.state.found = new Set(record.stamps.map((s) => s.placeId));
    if (document.hidden || inWorld()) return;
    map.state.vehicles = vehiclesAt(now());
    map.draw();
  }, 1000);
  // A touch brings the screen back, as it wakes the one in a car.
  document.getElementById("view")!.addEventListener("pointerup", (e) => { if (e.pointerType === "touch") touched = Date.now() + 4000; });
  beat();
}

function beat(): void {
  const { world } = state;
  if (world?.flyover) return bring("clear");
  const me = world?.player;
  const moving = !!me && inWorld() && me.speed > 0.3;
  still = moving ? 0 : still + BEAT;
  if (me && last && moving) walked += Math.hypot(me.x - last.x, me.z - last.z);
  last = me ? { x: me.x, z: me.z } : null;
  if (moving && !saved.hinted && walked > 3) save({ hinted: true });

  // Something small that a person opened leaves when they walk on. After a sprint to the finish they stop first.
  const held = opened();
  if (!held) paused = false;
  else if (still > 0.4) paused = true;
  else if (paused && moving && !held.title && held.name !== "search") { close(); paused = false; }

  if ((second += BEAT) > 1) {
    second = 0;
    stop = me && inWorld() ? stopHere(me) : null;
  }
  const where = follow(BEAT);
  if (where === "arrived") {
    const { to, room } = state;
    clearRoute();
    if (to) { tell(() => ({ name: "arrived", body: faces.arrived(to, room) }), 5); say(`You have arrived at ${to.name}${room ? `. Look for room ${room}` : ""}`); }
    return;
  }
  const race = raceFace();
  if (note && note.until < Date.now()) note = null;
  if (!note && waiting.length && !race && !held && !state.following) {
    const { face, seconds } = waiting.shift()!;
    note = { face: face(), until: Date.now() + seconds * 1000 };
  }
  const moment = momentOf({
    racing: race !== null, ride: !!where?.ride, lost: !!where?.lost, turning: where?.cue != null, note: note !== null,
    guided: state.following, still: !inWorld() || touched > Date.now() ? 99 : still, stepped: walked > 1, stop: stop !== null,
  });
  if (moment === "race") return bring(race!.name, () => race!);
  show(moment, where);
}

/** The station, or the bus stop someone stands at, with what leaves from it next. */
function stopHere({ x, z }: { x: number; z: number }): typeof stop {
  const [near] = stopsNear(x, z, PLATFORM).filter((s) => s.kind === "train" || Math.hypot(s.x - x, s.z - z) < STOP);
  if (!near) return null;
  const next = near.kind === "train" ? nextTrains()[0] : nextDepartures(near.id, now(), undefined, 1)[0];
  return next ? { stop: near, next } : null;
}

const pilled = (name: string, body: HTMLElement): Face => ({ name, pill: true, body });
const leaves = () => faces.departure({ next: stop!.next, now: now(), open: stop!.stop.kind === "train" ? openTrain : () => void sheet("trains") });

let current: Face | null = null;
function show(moment: Moment, where: Where | null): void {
  const { to, route, world, step } = state;
  const put = (key: string, make: () => Face) => bring(key, () => (current = make()));
  const stopKey = stop ? `${stop.stop.id} ${due(stop.next.at, now())}` : "";
  switch (moment) {
    case "arrive":
      return put(`arrival ${!!world}`, () => pilled("arrive", faces.arrive({ race: challengeFor(Date.now()), keys: !!world && !saved.hinted && !matchMedia("(pointer: coarse)").matches, open: openToday })));
    case "rest":
      return put(`rest ${stopKey}`, () => pilled("rest", stop ? leaves() : h("div", {})));
    case "stop":
      return put(`stop ${stopKey}`, () => ({ name: "stop", body: leaves() }));
    case "note":
      return put(`note ${note!.until}`, () => note!.face);
    case "lost":
      return put("lost", () => { say("Off the way"); return { name: "lost", map: true, body: faces.lost() }; });
    case "ride": {
      const { ride, reach } = where!;
      const words = rideWords(ride!.from, ride!.to);
      put(`ride ${ride!.step}`, () => {
        say(`Take the elevator ${words}`);
        return { name: "cue", body: faces.cue({ glyph: ride!.to < ride!.from ? "down" : "arrow", words: words.replace(/^./, (c) => c.toUpperCase()).replace(/ floors?$/, ""), name: null, metres: reach }) };
      });
      return figure(reach);
    }
    case "cue":
      put(`cue ${where!.cue}`, () => {
        say(route!.steps[where!.cue!]!.text);
        return { name: "cue", body: faces.cue(cueAt(where!.cue!, where!.metres)) };
      });
      return figure(where!.metres);
    case "pause": {
      if (!world) {
        const last = step === route!.steps.length - 1;
        return put(`step ${step}`, () => ({ name: "hand", body: faces.byHand({
          cue: cueAt(step, route!.steps[step]!.metres), first: step === 0, last, back: () => setStep(step - 1), next: () => setStep(step + 1), end: clearRoute,
        }) }));
      }
      const walking = walker.walking();
      put(`pause ${to!.id} ${walking}`, () => ({ name: "pause", body: faces.pause({
        seconds: where?.secondsLeft ?? route!.seconds, spot: to!, walking, walk: walker.walkTo && walkForMe, more: () => void sheet("place", to!), end: clearRoute,
      }) }));
      if (!where || !current) return;
      current.body.querySelector<SVGElement>(".cue .icon")!.style.rotate = `${turnTo(where.ahead)}deg`;
      return setText(current.body.querySelector(".figure")!, walk(where.secondsLeft));
    }
    default:
      return bring("clear");
  }
}

/** Counts the metres down without drawing the rest again. */
function figure(far: number): void {
  const box = current?.body.querySelector(".figure");
  if (box) setText(box, far < 3 ? "" : metres(far));
}
