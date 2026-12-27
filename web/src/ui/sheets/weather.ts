import type { Weather } from "../../contracts";
import { liveWeather, type Report } from "../../weather/live";
import { choice, fold, h, replace } from "../dom";
import { ago, calgary, calgaryAt, clock, compass, day, degrees, monthName, wind } from "../format";
import { say } from "../screen";
import { now, state } from "../state";
import { words } from "../words";

const CALM: Weather = { temperature: 0, feelsLike: 0, windSpeed: 2, windFrom: 290, cloudCover: 0.2, precipitation: "none", intensity: 0, snowDepth: 0, wetness: 0 };
/** Days Calgary really has. `month` moves the season when the current one would look wrong. */
const DAYS: Record<string, { label: string; month?: number; weather: Weather }> = {
  cold: { label: "Deep cold", month: 0, weather: { ...CALM, temperature: -28, feelsLike: -37, windSpeed: 4, cloudCover: 0.05, snowDepth: 0.22 } },
  snow: { label: "Snow", month: 11, weather: { ...CALM, temperature: -9, feelsLike: -14, windSpeed: 3, cloudCover: 1, precipitation: "snow", intensity: 0.5, snowDepth: 0.16 } },
  blizzard: { label: "Blizzard", month: 1, weather: { ...CALM, temperature: -17, feelsLike: -31, windSpeed: 15, windFrom: 350, cloudCover: 1, precipitation: "snow", intensity: 1, snowDepth: 0.28 } },
  chinook: { label: "Chinook", month: 1, weather: { ...CALM, temperature: 9, feelsLike: 4, windSpeed: 14, windFrom: 250, cloudCover: 0.45, snowDepth: 0.05, wetness: 0.8 } },
  rain: { label: "Rain", month: 5, weather: { ...CALM, temperature: 11, feelsLike: 9, windSpeed: 4, cloudCover: 1, precipitation: "rain", intensity: 0.6, wetness: 1 } },
  summer: { label: "Summer", month: 6, weather: { ...CALM, temperature: 26, feelsLike: 26, cloudCover: 0.15 } },
};
let chosen = "now";

/** Where the weather comes from, with the links their licences ask for wherever it is shown. */
const SITES: Record<string, string> = { "Open-Meteo": "https://open-meteo.com/", "Environment Canada": "https://weather.gc.ca/city/pages/ab-52_metric_e.html" };
export const credit = (source: string): (string | HTMLElement)[] =>
  ["Weather by ", ...source.split(/(Open-Meteo|Environment Canada)/).filter(Boolean)
    .map((part) => (SITES[part] ? h("a", { href: SITES[part], target: "_blank", rel: "noreferrer" }, part) : part))];

const STATES: Record<Report["state"], (at: number) => string> = {
  live: (at) => `measured ${ago(at, Date.now())}`,
  saved: (at) => `last reading, ${ago(at, Date.now())}`,
  typical: () => "typical for this date, because live weather could not be reached",
};

/** The weather on campus and where it comes from, and other days, seasons and hours to try. */
export function sky(): { body: HTMLElement; tick?: () => void } {
  const view = h("div", { class: "heading sky" });
  const source = h("p", { class: "quiet" }, "Asking for Calgary's weather");
  void liveWeather().then((report) => {
    replace(source, ...(report.state === "typical" ? ["Calgary"] : credit(report.source)), `: ${STATES[report.state](report.at)}.`);
    if (!state.world) show(report.weather);
  });
  const show = (w: Weather) => replace(view, h("span", { class: "figure" }, degrees(w.temperature)),
    h("span", {}, degrees(w.feelsLike) === degrees(w.temperature) ? words(w) : `${words(w)}, feels like ${degrees(w.feelsLike)}`, h("br"), h("span", { class: "quiet" }, w.windSpeed < 0.6 ? "No wind" : `Wind ${wind(w.windSpeed)} from the ${compass(w.windFrom)}`)));

  const { world } = state;
  const body = h("div", { class: "stack" }, view, source);
  if (!world) {
    body.append(h("p", { class: "quiet" }, "Other weather, seasons and hours come with the 3D campus."));
    return { body };
  }

  const when = h("b", {});
  const hour = h("input", { type: "range", id: "hour", min: "0", max: "23.75", step: "0.25", oninput: () => move() });
  const month = h("input", { type: "range", id: "month", min: "0", max: "11", step: "1", oninput: () => move() });
  const move = () => {
    world.time = calgaryAt(now(), Number(hour.value), Number(month.value));
    read();
  };
  const read = () => {
    const d = calgary(now());
    hour.value = String(d.getUTCHours() + Math.floor(d.getUTCMinutes() / 15) / 4);
    month.value = String(d.getUTCMonth());
    hour.setAttribute("aria-valuetext", clock(now()));
    month.setAttribute("aria-valuetext", monthName(d.getUTCMonth()));
    when.textContent = `${day(now())}, ${clock(now())}`;
    // "Now" is only marked while it is true, so it can always be pressed to come back.
    const today = Math.abs(now() - Date.now()) < 120_000;
    for (const input of body.querySelectorAll<HTMLInputElement>(".choice input")) input.checked = input.value === chosen && (chosen !== "now" || today);
  };
  const pick = (id: string) => {
    chosen = id;
    const wish = DAYS[id];
    world.weatherWish = wish?.weather ?? null;
    if (!wish) world.time = Date.now();
    else if (wish.month !== undefined) world.time = calgaryAt(now(), calgary(now()).getUTCHours() + calgary(now()).getUTCMinutes() / 60, wish.month);
    read();
    say(wish ? `${wish.label}, ${degrees(wish.weather.temperature)}` : "Calgary's weather now");
  };
  const days = (ids: string[]) => ids.map((id): [string, string] => [id, DAYS[id]?.label ?? "Now"]);
  const few = choice("Weather", days(["now", "snow", "summer"]), chosen, pick);
  const rare = choice("More weather", days(["cold", "blizzard", "chinook", "rain"]), chosen, pick);
  rare.classList.add("many");
  // Both stand under a title that says the same.
  for (const group of [few, rare]) group.querySelector("legend")!.className = "reader";
  replace(body, view, few,
    h("div", { class: "slide" }, h("span", {}, h("label", { htmlFor: "hour" }, "Hour"), when), hour),
    fold("More weather", "weather", rare, h("div", { class: "slide" }, h("span", {}, h("label", { htmlFor: "month" }, "Season")), month)),
    source);
  read();
  show(world.weather);
  return { body, tick: () => { show(world.weather); if (!body.contains(document.activeElement) || document.activeElement?.tagName !== "INPUT") read(); } };
}
