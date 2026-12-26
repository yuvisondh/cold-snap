import type { Departure } from "../../contracts";
import { alertsNow, directionsLink, findStops, liveAge, nextDepartures, routeInfo, stops, stopsNear, tripAdvice, validTo, type Stop } from "../../transit";
import { button, h, icon, replace } from "../dom";
import { due, thenDue } from "../format";
import { goTo } from "../guide";
import { STATION } from "../search";
import type { Panel } from "../shell";
import { now, startPoint } from "../state";

const SOURCES: Record<Departure["source"], string> = { live: "Live", estimated: "Estimated", scheduled: "Timetable" };

const badge = (route: string) => {
  const { name, colour, textColour } = routeInfo(route);
  const short = { "201": "Red", "202": "Blue", "303": "MAX" }[route] ?? route;
  return h("span", { class: "line", style: `background:${colour};color:${textColour}`, title: name }, short, h("span", { class: "reader" }, ` ${name}`));
};

/** One line per route and direction: the next one large, the two after it small. */
function times(list: Departure[], at: number): HTMLElement {
  const groups = new Map<string, Departure[]>();
  for (const d of list) groups.set(`${d.route} ${d.headsign}`, [...(groups.get(`${d.route} ${d.headsign}`) ?? []), d]);
  return h("ul", { class: "times" }, ...[...groups.values()].map(([first, ...rest]) => {
    const later = thenDue(rest.slice(0, 2).map((d) => d.at), at);
    return h("li", {}, badge(first!.route),
      h("div", {}, h("b", {}, first!.headsign), later && h("p", { class: "small mute" }, later)),
      h("div", { class: "when" }, h("span", { class: "digits" }, due(first!.at, at)), h("span", { class: `sure ${first!.source}` }, SOURCES[first!.source])));
  }));
}

/** Kept between openings, so that the chosen stop and the typed start stay. */
let busStop: string | null = null;
let origin = "";

export function trainsPanel(): Panel {
  const trains = h("div", {});
  const buses = h("div", {});
  const status = h("p", { class: "small mute" });
  const notices = h("div", { class: "stack" });

  const { x, z } = startPoint();
  const near = stopsNear(x, z, 1200).filter((s) => s.kind === "bus" && s.campus).slice(0, 14);
  busStop = near.find((s) => s.id === busStop)?.id ?? near[0]?.id ?? null;
  const pick = h("select", { class: "field", id: "bus-stop", onchange: () => { busStop = pick.value; draw(now()); } },
    ...near.map((s) => h("option", { value: s.id }, `${s.name}: ${s.routes.map((r) => (r === "303" ? "MAX Orange" : r)).join(", ")}`)));
  if (busStop) pick.value = busStop;

  const draw = (at: number) => {
    const platforms = ["6816", "8566"].flatMap((id) => nextDepartures(id, at, undefined, 3));
    replace(trains, platforms.length ? times(platforms, at) : h("p", {}, "No trains until the morning."));
    const list = busStop ? nextDepartures(busStop, at, undefined, 12) : [];
    replace(buses, list.length ? times(list, at) : h("p", {}, "No more buses here today. Pick another stop, or take the train."));
    const age = liveAge(at);
    status.textContent = age === null
      ? "Bus times are from the timetable: live times are not available right now. "
      : `Live bus times, updated ${age < 60 ? `${age} s` : `${Math.round(age / 60)} min`} ago. `;
    status.textContent += "Calgary Transit does not publish live train times, so trains are always from the timetable.";
    if (at > Date.parse(`${validTo}T23:59:00-06:00`)) status.textContent += ` The timetable ended on ${validTo}, so times after that are a guess.`;
    replace(notices, ...alertsNow(at).slice(0, 3).map((a) => h("p", { class: "note warn", style: "white-space:pre-line" }, a.text)));
  };
  draw(now());

  const body = h("div", {},
    h("section", { class: "stack" }, h("h3", {}, "Trains from University Station"), trains,
      button("Walk to the station", { class: "plain", onclick: () => void goTo(STATION) }, "arrow")),
    notices,
    h("section", { class: "stack" }, h("h3", {}, h("label", { htmlFor: "bus-stop" }, "Buses from")), pick, buses),
    toCampus(), status);
  let tick = 0;
  // Redrawn every ten seconds: often enough for minutes, rarely enough for a screen reader.
  return { title: "Trains and buses", body, tick: (at) => { if (tick++ % 10 === 0) draw(at); } };
}

function toCampus(): HTMLElement {
  const answer = h("div", { class: "stack", role: "status" });
  const list = h("datalist", { id: "stops" });
  const input = h("input", { class: "field", id: "origin", value: origin, autocomplete: "off", placeholder: "Station, stop or address", enterKeyHint: "go" });
  input.setAttribute("list", "stops");
  const suggest = (found: Stop[]) => replace(list, ...[...new Set(found.map((s) => s.name))].map((name) => h("option", { value: name })));
  suggest(stops.filter((s) => s.kind === "train"));
  input.addEventListener("input", () => { origin = input.value; suggest(origin.trim() ? findStops(origin) : stops.filter((s) => s.kind === "train")); });
  const ask = (e: Event) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text) return replace(answer, h("p", { class: "note" }, "Type where you start, for example Chinook Station."));
    const advice = tripAdvice(text, now())[0];
    // An address goes only into this link, and only leaves the page when the visitor opens it.
    const link = h("a", { href: directionsLink(text), target: "_blank", rel: "noopener noreferrer", class: "plain" }, icon("link"), "Plan it in Google Maps");
    if (!advice) return replace(answer, h("p", { class: "note" }, `“${text}” is not a stop we know. For an address, Google Maps can plan the whole trip.`), link);
    replace(answer,
      h("p", { class: "note" }, h("b", {}, advice.text)),
      h("div", { class: "row" }, badge(advice.route), advice.change && badge(advice.change.route),
        h("span", {}, advice.next ? `Next: ${due(advice.next.at, now())}` : "Next departure not known"),
        advice.next && h("span", { class: `sure ${advice.next.source}` }, SOURCES[advice.next.source])));
  };
  return h("section", { class: "stack" }, h("h3", {}, h("label", { htmlFor: "origin" }, "How do I get to campus?")),
    h("form", { class: "row", onsubmit: ask }, h("div", { class: "grow" }, input), list, h("button", { type: "submit", class: "go" }, "Show me")), answer);
}
