import type { Point, Weather } from "../contracts";
import { finishRun, ghostAt, loadGhost, loadScores, startRun, type Board, type Challenge, type Result, type Run } from "../game";
import { weatherOfTheDay } from "../weather/live";
import { h, icon, iconButton, setText } from "./dom";
import { gap, metres, percent, raceTime } from "./format";
import { breathe, frost } from "./frost";
import { bearing, clearRoute, wayWithRides } from "./guide";
import { rideHere, rideWords, type Ride } from "./heights";
import { save } from "./saves";
import { spotById } from "./search";
import { card, layers, map, open, racing, say, view } from "./shell";
import { saved, state } from "./state";
import { update as updateTabs } from "./tabs";

type Tick = Parameters<Run["tick"]>[0];
/** Set by index.ts once 3D runs: the player's fixed step and speed limit. */
export const runner = {
  onTick: null as ((listener: (tick: Tick) => void) => () => void) | null,
  limits: { speed: 1 } as { speed: number },
};

export interface Rival { name: string; recording: string }
interface Active {
  challenge: Challenge;
  mode: "ranked" | "practice";
  weather: Weather;
  /** Null during the countdown. */
  run: Run | null;
  rivals: Rival[];
  /** Lifts on the usual way there. */
  rides: Ride[];
  /** Milliseconds: where the first rival was closest to here. */
  rivalMs: number;
  endTicks: () => void;
  weatherBefore: Weather | null;
}

let active: Active | null = null;
/** A race asked for before 3D was ready. */
let waiting: (() => void) | null = null;
/** The last finished race, for the result panel. */
export let last: { challenge: Challenge; result: Result; mode: "ranked" | "practice"; before: number | null; weather: Weather } | null = null;

/** Today's leaderboard, asked for once a minute at most. */
let board: { at: number; answer: Promise<Board | null> } | null = null;
export function scores(fresh = false): Promise<Board | null> {
  if (fresh || !board || Date.now() - board.at > 60_000) board = { at: Date.now(), answer: loadScores(save) };
  return board.answer;
}

/* ---- What is on screen during a race ---- */

const clock = h("span", { class: "digits" }, "0:00.0");
const behind = h("span", { class: "digits gap" });
const arrow = icon("arrow");
const goal = h("span", {});
const away = h("span", { class: "away" });
const bar = h("i", {});
const heat = h("div", { class: "heat", role: "meter", "aria-valuemin": 0, "aria-valuemax": 100, "aria-label": "Warmth" }, bar);
const boardBox = h("section", { class: "board", hidden: true, "aria-label": "Race" }, h("p", { class: "to" }, arrow, goal, away), clock, behind, heat);
const stopButton = iconButton("Stop the race", "close", { class: "square stop", hidden: true, onclick: () => stopRace("Race stopped") });
const number = h("span", { class: "digits" }, "3");
const lamps = h("div", { class: "lamps", "aria-hidden": "true" }, h("i"), h("i"), h("i"));
const where = h("p", {});
const count = h("div", { class: "count", hidden: true }, lamps, number, where);
layers.hud.append(boardBox, count, stopButton);

/** Starts a race, or as soon as 3D is ready. */
export async function startRace(challenge: Challenge, mode: "ranked" | "practice"): Promise<void> {
  const { world } = state;
  if (!world || !runner.onTick) {
    waiting = () => void startRace(challenge, mode);
    card("GO", "The race needs 3D", "It starts by itself as soon as the campus has loaded.");
    return;
  }
  // The server checks a ranked run against its own weather, so that one comes first.
  const today = mode === "ranked" ? await scores() : null;
  const report = mode === "ranked" && !today?.weather ? await weatherOfTheDay() : null;
  if (report?.state === "typical") {
    // Nobody else would race in this weather, so it must not use up the one ranked run.
    mode = "practice";
    card("OFF", "This one is practice", "Today's weather could not be reached, so your ranked run is kept for later.");
  }
  const weather = mode === "practice" ? { ...world.weather } : today?.weather ?? report!.weather;
  // Facing the way out, because the goal itself is often behind a wall.
  const way = await wayWithRides(challenge.from.id, challenge.to.id).catch(() => null);
  const facing = way?.points.find((p) => Math.hypot(p.x - challenge.from.x, p.z - challenge.from.z) > 6) ?? challenge.to;
  clearRoute();
  view("world");
  racing(true);
  active = { challenge, mode, weather, run: null, rivals: [], rides: way?.rides ?? [], rivalMs: 0, endTicks: () => {}, weatherBefore: world.weatherWish };
  if (mode === "ranked") world.weatherWish = weather;
  world.teleport = { x: challenge.from.x, z: challenge.from.z, y: challenge.from.y, heading: bearing(challenge.from, facing) };
  world.paused = true;
  world.race = { phase: "countdown", count: 3, warmth: 1 };
  setText(goal, challenge.to.name);
  setText(away, metres(challenge.metres));
  setText(where, `${challenge.from.name} to ${challenge.to.name}`);
  map.state.selected = spotById(challenge.to.id) ?? null;
  heat.setAttribute("aria-label", weather.feelsLike > 12 ? "Coolness" : "Warmth");
  boardBox.hidden = stopButton.hidden = count.hidden = false;
  stopButton.focus({ preventScroll: true });
  say(`${challenge.from.name} to ${challenge.to.name}. Starting in 3.`, true);

  const mine = save.bestOf(challenge)?.recording;
  if (mine) active.rivals.push({ name: "Your best", recording: mine });
  // The two fastest friends race along. They may join a moment after the start.
  for (const row of today?.friends.slice(0, 3) ?? []) {
    if (!row.code || row.nickname === save.nickname) continue;
    void loadGhost(row.code, challenge.date).then((g) => { if (g && active?.challenge === challenge && active.rivals.length < 3) active.rivals.push({ name: g.nickname, recording: g.recording }); });
  }
}

export function resumeWaiting(): void {
  waiting?.();
  waiting = null;
}

function stopRace(why: string, words = "You can start again whenever you like."): void {
  endRace();
  card("OUT", why, words);
  void open("race");
}

function endRace(): void {
  const { world } = state;
  if (!active || !world) return;
  active.endTicks();
  world.weatherWish = active.weatherBefore;
  world.paused = false;
  world.race = null;
  runner.limits.speed = 1;
  active = null;
  map.state.ghosts = [];
  map.state.selected = null;
  boardBox.hidden = stopButton.hidden = count.hidden = true;
  frost(0);
  racing(false);
  updateTabs();
}

/** Where each rival is now, for the figures in 3D. */
export function ghosts(): (Point & { heading: number; name: string })[] {
  if (!active?.run) return [];
  const ms = active.run.elapsedMs;
  return active.rivals.flatMap(({ name, recording }) => {
    const at = ghostAt(recording, ms);
    return at ? [{ name, x: at.x, y: at.y, z: at.z, heading: at.heading }] : [];
  });
}
export const goalId = (): string | null => active?.challenge.to.id ?? null;
export const isRacing = (): boolean => active !== null;

const LEVELS = [[0.5, "Half your warmth is gone"], [0.25, "You are freezing. Get inside"], [0.02, "Frozen. You can only shuffle"]] as const;
const HOT_LEVELS = [[0.5, "You are heating up"], [0.25, "Too hot. Get inside"], [0.02, "Overheated. You can only shuffle"]] as const;
let warned = 0;
let sinceSlow = 0;

/** Called every frame while 3D runs. */
export function raceFrame(dt: number): void {
  const { world } = state;
  if (!active || !world?.race) return;
  if (!active.run) return countdown(dt);
  const { run, challenge, weather } = active;
  const hot = weather.feelsLike > 12;
  runner.limits.speed = run.speedFactor;
  world.race.warmth = run.warmth;
  setText(clock, raceTime(run.elapsedMs));
  const cold = Math.max(0, (0.82 - run.warmth) / 0.82);
  frost(cold, hot);
  breathe(dt, world.player.speed, !hot && cold > 0.3 && !world.player.indoors);

  // The arrow points to the goal from the camera's point of view, or to the lift that leads there.
  const ride = rideHere(active.rides, world.player);
  const target = ride ?? challenge.to;
  const e = world.camera.matrixWorld.elements;
  const facing = (Math.atan2(-e[8]!, e[10]!) * 180) / Math.PI;
  arrow.style.rotate = `${bearing(world.player, target) - facing}deg`;

  sinceSlow += dt;
  if (sinceSlow > 0.2) {
    sinceSlow = 0;
    bar.style.setProperty("--warmth", String(run.warmth));
    heat.setAttribute("aria-valuenow", String(Math.round(run.warmth * 10) * 10));
    heat.setAttribute("aria-valuetext", percent(Math.round(run.warmth * 10) / 10));
    const said = ride ? `Elevator ${rideWords(world.player.y, ride.to)}` : challenge.to.name;
    if (ride && goal.textContent !== said) say(said, true);
    setText(goal, said);
    setText(away, metres(Math.hypot(target.x - world.player.x, target.z - world.player.z)));
    showGap(run.elapsedMs, world.player);
    map.state.ghosts = ghosts();
    const levels = hot ? HOT_LEVELS : LEVELS;
    if (warned < levels.length && run.warmth < levels[warned]![0]) say(levels[warned++]![1], true);
  }

  if (run.state === "finished") return finish();
  if (run.state === "stopped") {
    const why = { start: ["You left the start line", "Wait for the green lights before you move."], jump: ["The race stopped", "You jumped to another place."], time: ["Time is up", "Ten minutes have passed."] }[run.stoppedBy ?? "jump"];
    stopRace(why[0]!, why[1]);
  }
}

function countdown(dt: number): void {
  const { world } = state;
  if (!active || !world?.race) return;
  // Time stands still until the person is at the start.
  if (world.teleport) return;
  const before = Math.ceil(world.race.count);
  world.race.count = Math.max(0, world.race.count - dt);
  const left = Math.ceil(world.race.count);
  setText(number, left ? String(left) : "Go");
  [...lamps.children].forEach((lamp, i) => lamp.classList.toggle("on", i < 4 - left));
  if (left && left !== before) say(String(left), true);
  if (left) return;

  const run = startRun(active.challenge, active.weather, active.mode, save);
  active.run = run;
  active.mode = run.mode;
  active.endTicks = runner.onTick!((tick) => run.tick(tick));
  warned = 0;
  world.paused = false;
  world.race.phase = "running";
  say("Go", true);
  setTimeout(() => { count.hidden = true; }, saved.reducedMotion ? 0 : 450);
  (document.activeElement as HTMLElement | null)?.blur();
}

/** Compares with the first rival at the same spot on the course, not at the same moment. */
function showGap(ms: number, me: { x: number; z: number }): void {
  const rival = active!.rivals[0];
  if (!rival) return setText(behind, "");
  let closest = Infinity;
  let at = active!.rivalMs;
  for (let t = Math.max(0, active!.rivalMs - 4000); t < active!.rivalMs + 20_000; t += 200) {
    const g = ghostAt(rival.recording, t);
    const d = g ? Math.hypot(g.x - me.x, g.z - me.z) : Infinity;
    if (d < closest - 0.05) [closest, at] = [d, t];
  }
  // On different paths there is nothing fair to compare.
  if (closest > 12) return setText(behind, "");
  active!.rivalMs = at;
  setText(behind, gap(ms - at));
  behind.dataset.ahead = String(ms <= at);
}

function finish(): void {
  const { challenge, run, weather } = active!;
  const before = save.bestOf(challenge)?.ms ?? null;
  const result = finishRun(run!, save)!;
  last = { challenge, result, mode: run!.mode, before, weather };
  endRace();
  state.world!.race = { phase: "finished", count: 0, warmth: run!.warmth };
  setTimeout(() => { if (state.world?.race?.phase === "finished") state.world.race = null; }, 6000);
  say(`Finished in ${raceTime(result.ms)}`, true);
  void open("result");
}
