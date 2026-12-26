import type { Route } from "../../contracts";
import { button, h, icon, iconButton, replace, toggle, type Icon } from "../dom";
import { metres, minutes, percent } from "../format";
import { clearRoute, jump, plan, preview, showStep, startGuide } from "../guide";
import { SPOTS, STATION, spotById } from "../search";
import type { Panel } from "../shell";
import { here, save, saved, startName, state } from "../state";

const MARKS: Record<Route["steps"][number]["kind"], Icon> = { outdoor: "outdoor", indoor: "indoor", stairs: "stairs" };

/** The walk as a strip, each part as long as it takes. */
function strip(route: Route): HTMLElement {
  return h("div", { class: "strip", role: "img", "aria-label": `${percent(route.indoorShare)} of the walk is inside` },
    ...route.steps.map((s, i) => h("i", { class: `${s.kind}${i < state.step ? " done" : ""}`, style: `--share:${Math.max(1, s.seconds)}` })));
}

function startMenu(): HTMLElement {
  const places = SPOTS.filter((s) => s !== STATION && s !== state.to).sort((a, b) => a.name.localeCompare(b.name));
  const menu = h("select", { id: "from", onchange: () => {
    state.from = spotById(menu.value) ?? "here";
    void plan();
  } },
    here() && h("option", { value: "here" }, "Where you are"),
    state.to !== STATION && h("option", { value: "STATION" }, STATION.name),
    ...places.map((s) => h("option", { value: s.id }, `${s.name} (${s.id})`)));
  menu.value = state.from === "here" ? (here() ? "here" : "STATION") : state.from.id;
  return h("div", { class: "from" }, h("label", { htmlFor: "from" }, "From"), menu);
}

export function directionsPanel(): Panel {
  const to = state.to!;
  const head = h("div", { class: "sign head" },
    h("div", {}, h("h2", {}, `To ${to.name}`), h("p", {}, state.room ? `Room ${state.room} is in this building` : to.use === "transit" ? "C-Train, Red Line" : `Building code ${to.id}`)),
    iconButton("Close and clear the route", "close", { onclick: () => clearRoute() }));
  const answer = h("div", { class: "stack" });

  const refresh = () => {
    const { route, problem } = state;
    // Redrawing would drop the keyboard focus, so put it back on the same step.
    const focused = [...answer.querySelectorAll("button")].indexOf(document.activeElement as HTMLButtonElement);
    if (problem) return replace(answer, h("p", { class: "note warn", role: "alert" }, problem), button("Try again", { class: "go", onclick: () => void plan() }));
    if (!route) return replace(answer, h("p", { class: "mute" }, "Finding the way…"));
    const [number, unit] = minutes(route.seconds).split(/ (?=min)/);
    replace(answer,
      h("div", { class: "sum" }, h("span", { class: "digits" }, number!, " ", h("small", {}, unit ?? "")), h("span", {}, `${metres(route.metres)} from ${state.from === "here" && here() ? "where you are" : startName()}`)),
      strip(route),
      h("p", { class: "key" },
        h("span", {}, h("span", { class: "out" }, icon("outdoor")), `Outside ${percent(1 - route.indoorShare)}`),
        h("span", {}, h("span", { class: "in" }, icon("indoor")), `Inside ${percent(route.indoorShare)}`)),
      h("div", { class: "row" },
        button(state.following ? "Keep going" : "Start", { class: "go grow", onclick: () => startGuide() }, "arrow"),
        state.world && button("Fly over it", { class: "plain grow", onclick: () => preview() }, "fly"),
        state.world && button("Jump there", { class: "plain grow", onclick: () => jump() }, "jump")),
      h("p", { class: "origin" }, icon("here"), h("span", {}, "Start at ", h("b", {}, state.from === "here" && here() ? "where you are" : startName()))),
      h("ol", { class: "steps" }, ...route.steps.map((step, i) =>
        h("li", { class: step.kind, "aria-current": state.following && i === state.step ? "step" : null },
          h("button", { type: "button", onclick: () => showStep(i) },
            h("span", { class: "mark" }, icon(MARKS[step.kind])),
            h("span", {}, step.text, h("span", { class: "reader" }, step.kind === "indoor" ? ", inside" : step.kind === "outdoor" ? ", outside" : ""),
              step.unsure && h("small", { class: "unsure" }, "Not checked on site")),
            h("span", { class: "mute" }, metres(step.metres)))))),
      h("p", { class: "small mute" }, "Doors can be locked in the evening and on weekends, and paths may be out of date. Paths ", h("a", { href: "https://www.openstreetmap.org/copyright", target: "_blank", rel: "noreferrer" }, "© OpenStreetMap contributors"), "."));
    if (focused >= 0) [...answer.querySelectorAll("button")][focused]?.focus({ preventScroll: true });
  };
  refresh();
  const options = h("div", { class: "row" },
    toggle("Stay indoors", saved.options.preferIndoor, (on) => { save({ options: { ...saved.options, preferIndoor: on } }); void plan(); }, "indoor"),
    toggle("No stairs", saved.options.stepFree, (on) => { save({ options: { ...saved.options, stepFree: on } }); void plan(); }, "stairs"));
  return { title: `To ${to.name}`, head, body: h("div", {}, startMenu(), options, answer), refresh };
}
