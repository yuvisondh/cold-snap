import type { Route } from "../../contracts";
import { challengeFor, cleanNickname, friendCode, NICKNAME_MAX, nicknameProblem, placeById, raceBetween, submitRun, type Board, type Challenge, type Row } from "../../game";
import { weatherOfTheDay } from "../../weather/live";
import { button, h, icon, replace } from "../dom";
import { degrees, gap, metres, minutes, percent, plural, raceTime, wind } from "../format";
import { wayBetween } from "../guide";
import { last, scores, startRace } from "../race";
import { save } from "../saves";
import { nearestSpot, STATION, type Spot } from "../search";
import { card, map, open, say, type Panel } from "../shell";
import { shareImage } from "../share";
import { startPoint } from "../state";
import { words } from "../words";
import { credit } from "./weather";

const short = (id: string) => (id === "STATION" ? "C-Train" : id);

/** The race number bib, held on with four pins. */
function bib(race: Challenge, weather: HTMLElement): HTMLElement {
  const code = (id: string) => h("span", { class: `digits id${short(id).length > 4 ? " long" : ""}` }, short(id));
  return h("div", { class: "bib" }, h("i"), h("i"), h("i"), h("i"),
    h("p", { class: "name" }, race.number ? `Cold Snap No. ${race.number}` : "Cold Snap practice"),
    h("div", { class: "way" }, code(race.from.id), icon("arrow"), code(race.to.id),
      h("span", {}, race.from.name), h("span", {}), h("span", {}, race.to.name)),
    weather);
}

/** A race chosen from search, or null for today's. */
let chosen: Challenge | null = null;

/** Offers a practice race from where the person is to the chosen place. */
export function offerRace(spot: Spot): void {
  const { x, z } = startPoint();
  const from = nearestSpot(x, z, 120) ?? STATION;
  chosen = raceBetween(from.id, spot.id) ?? raceBetween(STATION.id, spot.id);
  if (!chosen) return card(spot.id, "Too close to race", "Pick a place further away.");
  void open("race");
}

export function racePanel(): Panel {
  const today = challengeFor(Date.now());
  const race = chosen ?? today;
  chosen = null;
  const ranked = race.number > 0 && !save.hasRacedToday();
  const best = save.bestOf(race);
  const sky = h("div", { class: "bar" }, "Checking the weather…");
  const course = h("dl", { class: "facts" });
  const table = h("div", { class: "stack" });
  const facts = (walk: Route | null) => replace(course,
    ...[["Shortest way", walk ? metres(walk.metres) : "…"], ["On foot", walk ? minutes(walk.seconds) : "…"], ["Your best", best ? raceTime(best.ms) : "None yet"]]
      .map(([name, value]) => h("div", {}, h("dt", {}, name!), h("dd", {}, value!))));
  facts(null);
  // The shortest way on the map. Finding a faster one through the buildings is the game.
  void wayBetween(race.from.id, race.to.id).then(facts, () => facts(null));
  void scores().then(async (board) => {
    const weather = board?.weather ?? (await weatherOfTheDay()).weather;
    replace(sky, h("span", {}, words(weather)), h("span", {}, `Feels like ${degrees(weather.feelsLike)}`), h("span", {}, `Wind ${wind(weather.windSpeed)}`));
    if (race.number) replace(table, ...leaderboard(board));
  });
  map.state.selected = null;
  // A run that could not be sent when it finished, for example without a connection.
  const { today: run } = save;
  const unsent = h("div", { class: "stack" });
  if (race.number && run?.day === today.date && run.recording && !run.sent) unsent.append(sendForm(unsent));

  const body = h("div", {}, bib(race, sky), course,
    h("p", {}, ranked
      ? "Get there fast without freezing. Outside you lose warmth, inside you win it back. Everyone gets the same race and weather, and one ranked run a day."
      : race.number ? "Your ranked run for today is used. Practise as often as you like." : "Practice runs are never ranked. Your best time comes along as a ghost."),
    h("div", { class: "row" },
      ranked && button("Race", { class: "go grow", onclick: () => void startRace(race, "ranked") }, "flag"),
      button(ranked ? "Practise first" : "Practise", { class: `${ranked ? "plain" : "go"} grow`, onclick: () => void startRace({ ...race }, "practice") }),
      !race.number && button("Today's race", { class: "plain grow", onclick: () => void open("race") })),
    unsent, table, h("p", { class: "small mute" }, ...credit("Open-Meteo"), ", fixed the day before."));
  return { title: race.number ? "Race of the day" : "Practice race", body, tone: "board" };
}

function ranks(rows: Row[]): HTMLElement {
  return h("ol", { class: "ranks" }, ...rows.map((row) =>
    h("li", { class: row.nickname === save.nickname && row.code ? "me" : "" },
      h("span", { class: "digits" }, String(row.rank)), h("span", {}, row.nickname, h("span", { class: "small mute" }, ` ${percent(row.indoorShare)} inside`)), h("span", { class: "digits" }, raceTime(row.ms)))));
}

function leaderboard(board: Board | null): (HTMLElement | false)[] {
  if (!board) return [h("p", { class: "note" }, "The leaderboard cannot be reached. You can still race, and your time is kept in this browser.")];
  const code = h("b", {}, "…");
  void friendCode(save.player).then((text) => { code.textContent = `${text.slice(0, 4)}-${text.slice(4)}`; });
  const input = h("input", { class: "field", id: "friend", autocomplete: "off", placeholder: "Friend's code", maxLength: 9 });
  const note = h("p", { class: "small", role: "status" });
  const add = (e: Event) => {
    e.preventDefault();
    if (save.addFriend(input.value) === false) note.textContent = "That is not a friend code. It looks like ABCD-2345.";
    else { void scores(true); note.textContent = "Added. Their times show here from now on."; input.value = ""; }
  };
  return [
    h("h3", {}, "Today's fastest"),
    board.top.length ? ranks(board.top.slice(0, 10)) : h("p", { class: "mute" }, "Nobody has finished today. Be the first."),
    board.friends.length > 0 && h("h3", {}, "You and your friends"),
    board.friends.length > 0 && ranks(board.friends),
    h("details", {}, h("summary", {}, "Race with friends"), h("div", {},
      h("p", {}, "Your code: ", code, ". Swap codes and you race each other's ghosts."),
      h("form", { class: "row", onsubmit: add }, h("label", { class: "reader", htmlFor: "friend" }, "Friend's code"), h("div", { class: "grow" }, input), h("button", { type: "submit", class: "plain" }, "Add")), note)),
  ];
}

export function resultPanel(): Panel {
  if (!last) return racePanel();
  const { challenge, result, mode, before, weather } = last;
  const inside = Math.round(result.indoorShare * 100);
  const note = h("p", { class: "small", role: "status" });
  const picture = shareImage(challenge, result, weather);
  const file = picture.then((blob) => blob && new File([blob], `cold-snap-${challenge.number || "practice"}.png`, { type: "image/png" }));

  const share = async () => {
    const image = await file;
    const data: ShareData = image && navigator.canShare?.({ files: [image] }) ? { text: result.shareText, files: [image] } : { text: result.shareText };
    try { await navigator.share(data); } catch { /* closed without sharing */ }
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(result.shareText); note.textContent = "Copied. Paste it anywhere."; }
    catch { note.textContent = result.shareText; }
  };
  const keep = async () => {
    const image = await file;
    if (!image) { note.textContent = "The picture could not be made. Copy the text instead."; return; }
    const link = h("a", { href: URL.createObjectURL(image), download: image.name });
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
    note.textContent = "Picture saved to your downloads.";
  };

  const send = h("div", { class: "stack" });
  if (mode === "ranked") replace(send, sendForm(send));
  const news = before === null ? "Your first time on this course" : result.best ? `New best, ${gap(result.ms - before)} s` : `${gap(result.ms - before)} s from your best`;
  const body = h("div", {},
    h("div", {}, h("span", { class: "digits time" }, raceTime(result.ms)), h("p", {}, h("b", {}, news))),
    h("p", {}, `${short(challenge.from.id)} to ${placeById(challenge.to.id)?.name ?? challenge.to.name}${mode === "ranked" ? `, race ${challenge.number}` : ", practice"}`),
    h("div", { class: "blocks", role: "img", "aria-label": `${inside}% of the time was inside` }, ...result.blocks.map((b) => h("i", { class: b === "🟧" ? "in" : "" }))),
    h("p", { class: "key" }, h("span", {}, icon("outdoor"), `Outside ${100 - inside}%`), h("span", {}, icon("indoor"), `Inside ${inside}%`), h("span", { class: "mute" }, "Each block is half a minute")),
    h("div", { class: "row" },
      "share" in navigator && button("Share", { class: "go grow", onclick: () => void share() }, "share"),
      button("Copy text", { class: `${"share" in navigator ? "plain" : "go"} grow`, onclick: () => void copy() }, "copy"),
      button("Save picture", { class: "plain grow", onclick: () => void keep() }, "save")),
    note, send,
    h("div", { class: "row" }, button("Run it again", { class: "plain grow", onclick: () => void startRace({ ...challenge }, "practice") }, "flag"), button("Leaderboard", { class: "plain grow", onclick: () => void open("race") })));
  return { title: result.best ? "Personal best" : "Finished", body, tone: "board" };
}

/** Nickname and send button. Nothing leaves the browser before the button is pressed. */
function sendForm(box: HTMLElement): HTMLElement {
  const problem = h("p", { class: "small", role: "alert", id: "name-problem" });
  const input = h("input", { class: "field", id: "nickname", maxLength: NICKNAME_MAX, value: save.nickname, autocomplete: "nickname", placeholder: "Nickname", "aria-describedby": "name-problem" });
  const submit = h("button", { type: "submit", class: "go" }, "Send my time");
  return h("form", { class: "stack", onsubmit: async (e: Event) => {
    e.preventDefault();
    const wrong = nicknameProblem(input.value);
    problem.textContent = wrong ?? "";
    input.setAttribute("aria-invalid", String(!!wrong));
    if (wrong) return input.focus();
    save.setNickname(cleanNickname(input.value));
    submit.disabled = true;
    const answer = await submitRun(save);
    submit.disabled = false;
    if (answer.ok) {
      void scores(true);
      replace(box, h("p", { class: "note" }, h("b", {}, `You are number ${answer.rank} today.`)));
      say(`You are number ${answer.rank} today`);
    } else if (answer.retry) {
      problem.textContent = answer.reason;
      submit.textContent = "Send again";
    } else replace(box, h("p", { class: "note" }, answer.reason));
  } },
    h("h3", {}, h("label", { htmlFor: "nickname" }, "Put today's time on the leaderboard as")),
    h("div", { class: "row" }, h("div", { class: "grow" }, input), submit), problem,
    save.daysPlayed > 0 && h("p", { class: "small mute" }, `${plural(save.daysPlayed, "day")} raced so far.`));
}
