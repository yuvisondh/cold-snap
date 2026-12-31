import type { Weather } from "../../contracts";
import { liveWeather, type Report } from "../../weather/live";
import { h, icon, replace, setText } from "../dom";
import { kinds } from "../faces";
import { ago, calgary, calgaryAt, clock, compass, day, degrees, monthName, percent, wind } from "../format";
import { reshape, say, update, type Face } from "../screen";
import { chosenWeather, DAYS, pickWeather } from "../sky";
import { now, state } from "../state";
import { words } from "../words";

/** Where the weather comes from. Open-Meteo asks for a link wherever it is shown. */
const credit = (source: string): (string | HTMLElement)[] =>
  ["Weather by ", ...source.split(/(Open-Meteo)/).filter(Boolean).map((part) => (part === "Open-Meteo" ? h("a", { href: "https://open-meteo.com/", target: "_blank", rel: "noreferrer" }, part) : part))];

const STATES: Record<Report["state"], (at: number) => string> = {
  live: (at) => `measured ${ago(at, Date.now())}`,
  saved: (at) => `last reading, ${ago(at, Date.now())}`,
  typical: () => "typical for this date, because live weather could not be reached",
};

/** What somebody hears after a press. */
const told = (id: string): string => (DAYS[id] ? `${DAYS[id].label}, ${degrees(DAYS[id].weather.temperature)}` : "Calgary's weather now");

/** Under the weather icon: one press for another day. Its hour and its season wait behind "More". */
export function weatherFace(): Face {
  const { world } = state;
  const source = h("p", { class: "quiet" }), view = h("div", { class: "heading sky" }), measured = h("p", { class: "quiet" });
  void liveWeather().then((report) => {
    if (report.state !== "typical") replace(source, ...credit(report.source));
    setText(measured, `${report.state === "typical" ? "Calgary's weather is " : ""}${STATES[report.state](report.at)}.`.replace(/^./, (c) => c.toUpperCase()));
    if (!world) show(report.weather);
  });
  const show = (w: Weather) => replace(view, h("span", { class: "figure" }, degrees(w.temperature)),
    h("span", {}, degrees(w.feelsLike) === degrees(w.temperature) ? words(w) : `${words(w)}, feels like ${degrees(w.feelsLike)}`, h("br"), h("span", { class: "quiet" }, w.windSpeed < 0.6 ? "No wind" : `Wind ${wind(w.windSpeed)} from the ${compass(w.windFrom)}`)));

  const when = h("b", {});
  const slide = (id: string, max: number, step: number) => h("input", { type: "range", id, min: "0", max: String(max), step: String(step), oninput: () => {
    world!.time = calgaryAt(now(), Number(hour.value), Number(month.value));
    read();
    update();
  } });
  const hour = slide("hour", 23.75, 0.25), month = slide("month", 11, 1);
  const group = kinds({ chosen: chosenWeather(), pick: (id) => { pickWeather(id); read(); update(); say(told(id)); } });
  const read = () => {
    const d = calgary(now());
    hour.value = String(d.getUTCHours() + Math.floor(d.getUTCMinutes() / 15) / 4);
    month.value = String(d.getUTCMonth());
    for (const [input, says] of [[hour, clock(now())], [month, monthName(d.getUTCMonth())]] as const) input.setAttribute("aria-valuetext", says), input.style.setProperty("--share", percent(Number(input.value) / Number(input.max)));
    // "am" never stands alone on a line.
    when.textContent = `${day(now())}, ${clock(now()).replace(" ", "\u00a0")}`;
    // "Now" is only marked while it is true, so it can always be pressed to come back.
    const today = Math.abs(now() - Date.now()) < 120_000;
    for (const input of group.querySelectorAll<HTMLInputElement>("input")) input.checked = input.value === chosenWeather() && (input.value !== "now" || today);
  };
  const more = h("div", { class: "stack more", hidden: true }, view, ...(world
    ? [h("div", { class: "slide" }, h("span", {}, h("label", { htmlFor: "hour" }, "Hour"), when), hour), h("div", { class: "slide" }, h("span", {}, h("label", { htmlFor: "month" }, "Season")), month)]
    : [h("p", { class: "quiet" }, "Other hours and seasons come with the 3D campus.")]), measured);
  const opener = h("button", { type: "button", "aria-expanded": "false", onclick: () => reshape(() => { more.hidden = !more.hidden; opener.setAttribute("aria-expanded", String(!more.hidden)); }) }, icon("more"), h("span", {}, "More"));
  group.append(opener);
  read();
  if (world) show(world.weather);
  return { name: "weather", side: "right", body: h("div", {}, group, source, more), tick: () => { if (world) show(world.weather); if (!more.contains(document.activeElement)) read(); } };
}
