import type { Point, Weather } from "../contracts";
import {
  challengeFor, cleanNickname, finishRun, ghostAt, loadGhost, loadScores, NICKNAME_MAX, nicknameProblem, startRun, submitRun,
  type Board, type Challenge, type Result, type Run,
} from "../game";
import { weatherOfTheDay } from "../weather/live";
import { h, replace } from "./dom";
import * as faces from "./faces";
import { raceTime } from "./format";
import { breathe, frost } from "./frost";
import { bearing, clearRoute, turnTo, wayWithRides } from "./guide";
import { rideHere, rideWords, type Ride } from "./heights";
import { save } from "./saves";
import { close, lock, map, open, reshape, say, sheet, trouble, view, type Face } from "./screen";
import { spotById } from "./search";
import { shareImage } from "./share";
import { state } from "./state";
import { isHot } from "./words";

type Tick = Parameters<Run["tick"]>[0];
/** Set by index.ts once 3D runs: the player's fixed step and speed limit. */
export const runner = {
  onTick: null as ((listener: (tick: Tick) => void) => () => void) | null,
  limits: { speed: 1 } as { speed: number },
};

interface Active {
  challenge: Challenge;
  mode: "ranked" | "practice";
  weather: Weather;
  /** Null during the countdown. */
  run: Run | null;
  rivals: { name: string; recording: string }[];
  /** Elevators on the usual way there. */
  rides: Ride[];
  door: Point | null;
  /** Milliseconds: where the first rival was closest to here. */
  rivalMs: number;
  endTicks: () => void;
  weatherBefore: Weather | null;
}

let active: Active | null = null;
/** A race asked for before 3D was ready. */
let waiting: (() => void) | null = null;
/** The race just finished. */
let last: { challenge: Challenge; result: Result; mode: "ranked" | "practice"; before: number | null; weather: Weather; rank: number | null } | null = null;

/** Today's leaderboard, asked for once a minute at most. */
let board: { at: number; answer: Promise<Board | null> } | null = null;
export function scores(fresh = false): Promise<Board | null> {
  if (fresh || !board || Date.now() - board.at > 60_000) board = { at: Date.now(), answer: loadScores(save) };
  return board.answer;
}

/** Today's race, open to everyone. */
export function openToday(): void {
  const race = challengeFor(Date.now());
  const ranked = !save.hasRacedToday();
  const body = h("div", {});
  const draw = (weather: Weather | null) => replace(body, faces.today({
    race, ranked, weather, start: () => void startRace(race, "ranked"), practise: () => void startRace({ ...race }, "practice"), board: () => void sheet("board"),
  }));
  draw(null);
  open({ name: "today", body });
  // The first time, a hint about the weather that this run is raced in, once that is known.
  if (ranked && save.daysPlayed === 0) void scores().then(async (today) => {
    if (today?.weather) return today.weather;
    const report = await weatherOfTheDay();
    return report.state === "typical" ? null : report.weather;
  }).then((weather) => {
    // Someone may have closed it, or be about to press one of its buttons with the keyboard.
    if (!weather || !body.isConnected) return;
    const at = [...body.querySelectorAll("button")].indexOf(document.activeElement as HTMLButtonElement);
    reshape(() => draw(weather));
    body.querySelectorAll("button")[at]?.focus({ preventScroll: true });
  });
}

/* ---- What is on screen during a race ---- */

const clock = faces.clock(askToStop);
const clockFace: Face = { name: "race", body: clock.body };
let countFace: (Face & { set(text: string): void }) | null = null;
/** Counting down, then time and warmth. Null when nobody races. */
export const raceFace = (): Face | null => (active ? countFace ?? clockFace : null);
export const isRacing = (): boolean => active !== null;

/** Escape, or a tap on the clock. The clock runs on meanwhile. */
export function askToStop(): void {
  if (active) open({ name: "halt", body: faces.stop({ stop: () => { close(); endRace(); }, stay: close }) });
}

/** Starts a race, or as soon as 3D is ready. */
export async function startRace(challenge: Challenge, mode: "ranked" | "practice"): Promise<void> {
  const { world } = state;
  if (!world || !runner.onTick) {
    waiting = () => void startRace(challenge, mode);
    return trouble("The race starts once the campus is here.", "Not now", () => { waiting = null; });
  }
  // The server checks a ranked run against its own weather, so that one comes first.
  const today = mode === "ranked" ? await scores() : null;
  const report = mode === "ranked" && !today?.weather ? await weatherOfTheDay() : null;
  // Nobody else would race in guessed weather, so it must not use up the one ranked run.
  if (report?.state === "typical") return trouble("Today's weather is missing. This one only counts as practice.", "Practise", () => void startRace(challenge, "practice"));
  const weather = mode === "practice" ? { ...world.weather } : today?.weather ?? report!.weather;
  // Facing the way out, because the goal itself is often behind a wall.
  const way = await wayWithRides(challenge.from.id, challenge.to.id).catch(() => null);
  const facing = way?.points.find((p) => Math.hypot(p.x - challenge.from.x, p.z - challenge.from.z) > 6) ?? challenge.to;
  clearRoute();
  view("world");
  lock(true);
  active = { challenge, mode, weather, run: null, rivals: [], rides: way?.rides ?? [], door: way?.points.at(-1) ?? null, rivalMs: 0, endTicks: () => {}, weatherBefore: world.weatherWish };
  if (mode === "ranked") world.weatherWish = weather;
  world.teleport = { x: challenge.from.x, z: challenge.from.z, y: challenge.from.y, heading: bearing(challenge.from, facing) };
  world.paused = true;
  world.race = { phase: "countdown", count: 3, warmth: 1 };
  map.state.selected = spotById(challenge.to.id) ?? null;
  const count = faces.count(challenge);
  countFace = { name: "count", body: count.body, set: count.set };
  clock.begin(weather);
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
  if (waiting) close();
  waiting?.();
  waiting = null;
}

function endRace(): void {
  const { world } = state;
  if (!active || !world) return;
  active.endTicks();
  world.weatherWish = active.weatherBefore;
  world.paused = false;
  world.race = null;
  runner.limits.speed = 1;
  active = countFace = null;
  map.state.ghosts = [];
  map.state.selected = null;
  frost(0);
  lock(false);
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
/** Where the way to the goal ends, usually at a door. */
export const goalDoor = (): Point | null => active?.door ?? null;

const LEVELS = [[0.5, "Half your warmth is gone"], [0.25, "You are freezing. Get inside"], [0.02, "Frozen. You can only shuffle"]] as const;
const MILD_LEVELS = [[0.5, "Half your strength is gone"], [0.25, "You are worn out. Get inside"], [0.02, "Exhausted. You can only shuffle"]] as const;
const HOT_LEVELS = [[0.5, "You are heating up"], [0.25, "Too hot. Get inside"], [0.02, "Overheated. You can only shuffle"]] as const;
let warned = 0, sinceSlow = 0, gapUntil = 0;
let leading: boolean | null = null;
let riding: Ride | undefined;

/** Called every frame while 3D runs. */
export function raceFrame(dt: number): void {
  const { world } = state;
  if (!active || !world?.race) return;
  if (!active.run) return countdown(dt);
  const { run, challenge, weather } = active;
  runner.limits.speed = run.speedFactor;
  world.race.warmth = run.warmth;
  const cold = Math.max(0, (0.82 - run.warmth) / 0.82);
  frost(cold, weather.feelsLike);
  breathe(dt, world.player.speed, weather.feelsLike < 8 && cold > 0.3 && !world.player.indoors);

  // The arrow points to the goal from the camera's point of view, or tells where the elevator goes.
  const ride = rideHere(active.rides, world.player);
  if (ride && ride !== riding) say(`Take the elevator ${rideWords(ride.from, ride.to)}`, true);
  riding = ride;
  const near = ride && Math.hypot(ride.x - world.player.x, ride.z - world.player.z) < 4;
  clock.set(run.elapsedMs, turnTo(ride ?? challenge.to), near ? Math.round((ride.to - ride.from) / 4) || 1 : null);

  sinceSlow += dt;
  if (sinceSlow > 0.2) {
    sinceSlow = 0;
    clock.warmth(run.warmth);
    showGap(run.elapsedMs, world.player);
    map.state.ghosts = ghosts();
    const levels = isHot(weather) ? HOT_LEVELS : weather.feelsLike < 8 ? LEVELS : MILD_LEVELS;
    if (warned < levels.length && run.warmth < levels[warned]![0]) say(levels[warned++]![1], true);
  }

  if (run.state === "finished") return finish();
  if (run.state === "stopped") {
    const { mode } = active;
    const why = { start: "You left before the start.", jump: "You jumped to another place.", time: "Ten minutes are over." }[run.stoppedBy ?? "jump"];
    endRace();
    trouble(why, "Again", () => void startRace(challenge, mode));
  }
}

function countdown(dt: number): void {
  const { world } = state;
  // Time stands still until the person is at the start.
  if (!active || !world?.race || world.teleport) return;
  const before = Math.ceil(world.race.count);
  world.race.count = Math.max(0, world.race.count - dt);
  const left = Math.ceil(world.race.count);
  if (left) {
    if (left !== before) { countFace?.set(String(left)); say(String(left), true); }
    return;
  }
  const run = startRun(active.challenge, active.weather, active.mode, save);
  active.run = run;
  active.mode = run.mode;
  active.endTicks = runner.onTick!((tick) => run.tick(tick));
  warned = gapUntil = 0;
  leading = null;
  countFace = null;
  world.paused = false;
  world.race.phase = "running";
  say("Go", true);
  (document.activeElement as HTMLElement | null)?.blur();
}

/** Compares with the first rival at the same spot on the course. Shows for a moment, when the lead changes. */
function showGap(ms: number, me: { x: number; z: number }): void {
  const rival = active!.rivals[0];
  if (!rival) return;
  let closest = Infinity;
  let at = active!.rivalMs;
  for (let t = Math.max(0, active!.rivalMs - 4000); t < active!.rivalMs + 20_000; t += 200) {
    const g = ghostAt(rival.recording, t);
    const d = g ? Math.hypot(g.x - me.x, g.z - me.z) : Infinity;
    if (d < closest - 0.05) [closest, at] = [d, t];
  }
  // On different paths there is nothing fair to compare.
  if (closest > 12) return clock.gap(null);
  active!.rivalMs = at;
  if ((ms <= at) !== leading) { leading = ms <= at; gapUntil = ms + 4000; }
  clock.gap(ms < gapUntil ? ms - at : null);
}

function finish(): void {
  const { challenge, run, weather } = active!;
  const before = save.bestOf(challenge)?.ms ?? null;
  last = { challenge, result: finishRun(run!, save)!, mode: run!.mode, before, weather, rank: null };
  endRace();
  state.world!.race = { phase: "finished", count: 0, warmth: run!.warmth };
  setTimeout(() => { if (state.world?.race?.phase === "finished") state.world.race = null; }, 6000);
  say(`Finished in ${raceTime(last.result.ms)}`, true);
  showFinish();
}

/* ---- After a race ---- */

function showFinish(): void {
  const { challenge, result, mode, before, rank, weather } = last!;
  // Made early, because a browser only shares right after a press.
  const picture = shareImage(challenge, result, weather);
  open({ name: "finish", body: faces.finish({
    time: result.ms, before, blocks: result.blocks, inside: result.indoorShare, rank,
    send: mode === "ranked" && rank === null ? () => void post() : null,
    share: () => void share(result, picture), again: () => void startRace({ ...challenge }, "practice"), board: () => void sheet("board"),
  }) });
}

/** Sends today's time. Nothing leaves the browser before this is pressed. The name is asked for once. */
export async function post(): Promise<void> {
  const send = async (name: string): Promise<string | null> => {
    const wrong = nicknameProblem(name);
    if (wrong) return wrong;
    save.setNickname(cleanNickname(name));
    const answer = await submitRun(save);
    if (!answer.ok) return answer.reason;
    void scores(true);
    say(`You are number ${answer.rank} today`);
    if (last?.mode === "ranked") { last.rank = answer.rank; showFinish(); } else void sheet("board");
    return null;
  };
  const wrong = save.nickname ? await send(save.nickname) : null;
  if (save.nickname && !wrong) return;
  const form = faces.nickname({ value: save.nickname, max: NICKNAME_MAX, send, wrong });
  open({ name: "nickname", body: form.body, focus: form.input });
}

async function share(result: Result, picture: Promise<Blob | null>): Promise<void> {
  const image = await picture;
  const file = image && new File([image], "cold-snap.png", { type: "image/png" });
  if ("share" in navigator) {
    const data: ShareData = file && navigator.canShare?.({ files: [file] }) ? { text: result.shareText, files: [file] } : { text: result.shareText };
    try { return await navigator.share(data); } catch (error) { if ((error as Error).name === "AbortError") return; }
  }
  const done = (text: string) => { say(text); showFinish(); };
  open({ name: "keep", body: faces.keep({
    copy: () => void navigator.clipboard.writeText(result.shareText).then(() => done("Copied"), () => trouble("Copying is not allowed here.", "Save picture", () => download(file))),
    save: () => { download(file); done("Saved to your downloads"); },
  }) });
}

function download(file: File | null): void {
  if (!file) return;
  const link = Object.assign(document.createElement("a"), { href: URL.createObjectURL(file), download: file.name });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}
