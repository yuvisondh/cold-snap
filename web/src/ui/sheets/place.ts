import type { Route, RouteStep } from "../../contracts";
import { button, fold, h, icon, replace, toggle } from "../dom";
import { factOf, servicesOf } from "../facts";
import { cueAt, flyTo, jump, letGo, plan, setStep, startGuide } from "../guide";
import { metres, percent, walk } from "../format";
import { stampOf } from "../saves";
import type { Face } from "../screen";
import { SPOTS, STATION, spotById, type Spot } from "../search";
import { here, save, saved, startPoint, state, wantIndoors, wishes } from "../state";
import { caveat, strip } from "../faces";

const out = (href: string, text: string) => h("a", { href, target: "_blank", rel: "noreferrer" }, text);

function startMenu(): HTMLElement {
  const places = SPOTS.filter((s) => s !== STATION && s !== state.to).sort((a, b) => a.name.localeCompare(b.name));
  const menu = h("select", { class: "field", id: "from", onchange: () => {
    state.from = spotById(menu.value) ?? "here";
    void plan();
  } },
    here() && h("option", { value: "here" }, "Here"),
    state.to !== STATION && h("option", { value: "STATION" }, STATION.name),
    ...places.map((s) => h("option", { value: s.id }, `${s.name} (${s.id})`)));
  menu.value = state.from === "here" ? (here() ? "here" : "STATION") : state.from.id;
  return h("div", { class: "actions" }, h("label", { htmlFor: "from" }, "From"), menu);
}

/** What is not certain about one step. */
const doubts = ({ steep, unsure }: RouteStep) => [steep && "Steep part", unsure && "Not checked on site"].filter(Boolean).join(". ");
const stepList = (route: Route) => h("ol", { class: "steps" }, ...route.steps.map((step, i) =>
  h("li", { "aria-current": state.following && i === state.step ? "step" : null },
    h("button", { type: "button", onclick: () => setStep(i) }, icon(cueAt(i).glyph),
      h("span", {}, step.text, doubts(step) && h("small", { class: "quiet" }, ` ${doubts(step)}`)), h("span", { class: "figure" }, metres(step.metres))))));

/** Everything about a place and the way to it. */
export async function placeSheet(spot: Spot): Promise<Face> {
  const [fact, services] = await Promise.all([factOf(spot.id), servicesOf(spot.id)]);
  const stamp = stampOf(spot.id);
  const { x, z } = startPoint();
  const there = Math.hypot(spot.x - x, spot.z - z) < 25;
  const story = h("div", { class: "stack" },
    fact && h("p", {}, fact.text, " ", out(fact.source, "Source")),
    services.length > 0 && h("p", {}, h("b", {}, "Inside: "), services.map((s) => s.name).join(", ")),
    spot.also.length > 0 && h("p", { class: "quiet" }, `Also called ${spot.also.join(", ")}.`),
    stamp && h("p", { class: "quiet" }, `In your passport since ${stamp}.`),
    state.world && !there && h("div", { class: "actions" }, button("See from above", { class: "side", onclick: () => flyTo(spot) })));
  if (state.to !== spot) return { name: "story", title: spot.name, body: story };

  // The way in one look, with one thing to press. The rest waits behind a word.
  const answer = h("div", { class: "stack" });
  const walked = h("div", { class: "stack" });
  const steps = fold("Steps", "way", walked);
  steps.open = state.following;
  const option = (label: string, on: boolean, change: (on: boolean) => void) => toggle(label, on, (next) => { change(next); void plan(); });
  const indoors = option("Indoors", wishes().preferIndoor, wantIndoors);
  const stepFree = option("No stairs", saved.options.stepFree, (on) => save({ options: { ...saved.options, stepFree: on } }));
  const refresh = () => {
    // The weather may have turned it.
    indoors.setAttribute("aria-pressed", String(wishes().preferIndoor));
    const { route, problem } = state;
    const lists = [answer, walked];
    const [list, at] = lists.map((l) => [l, [...l.querySelectorAll("button")].indexOf(document.activeElement as HTMLButtonElement)] as const).find(([, i]) => i >= 0) ?? [answer, -1];
    replace(answer, problem && h("p", { role: "alert" }, problem.text), problem && h("div", { class: "actions" }, button(problem.fix, { class: "main", onclick: problem.run })),
      route && h("div", { class: "heading" }, h("span", { class: "figure" }, walk(route.seconds)), h("span", { class: "quiet" }, `${metres(route.metres)}, ${percent(route.indoorShare)} inside`)),
      route && strip(route),
      route && caveat(route, state.longer),
      route && !state.following && h("div", { class: "actions" }, button("Go", { class: "main", onclick: startGuide })));
    steps.hidden = !route;
    replace(walked, route && stepList(route),
      route && state.world && h("div", { class: "actions" }, button("Fly there", { class: "side", onclick: () => flyTo(route) }), button("Jump there", { class: "side", onclick: jump })));
    if (at >= 0) [...list.querySelectorAll("button")][at]?.focus({ preventScroll: true });
  };
  refresh();
  const about = fold("About", "way", ...story.childNodes, h("p", { class: "quiet" }, "Doors can be locked in the evening and on weekends. Paths ", out("https://www.openstreetmap.org/copyright", "© OpenStreetMap contributors"), "."));
  return { name: "way", title: spot.name, refresh, closed: letGo, body: h("div", {},
    h("div", { class: "stack" }, answer, h("div", { class: "actions" }, indoors, stepFree)),
    steps, fold("Start", "way", startMenu()), about) };
}
