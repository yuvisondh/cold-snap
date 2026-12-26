import { h, replace } from "../dom";
import { day } from "../format";
import { passport, save } from "../saves";
import { spotById, USE_NAMES } from "../search";
import { choose } from "../guide";
import type { Face } from "../screen";

export function passportSheet(): Face {
  const body = h("div", { class: "stack" });
  const refresh = () => {
    const at = new Map(save.stamps.map((s) => [s.placeId, s.at]));
    const kinds = passport.progress();
    const found = kinds.reduce((sum, k) => sum + k.found, 0);
    const order = [...passport.places].sort((a, b) => a.use.localeCompare(b.use) || a.id.localeCompare(b.id));
    replace(body,
      h("div", { class: "heading" }, h("span", { class: "figure" }, `${found} of ${passport.places.length}`), h("span", { class: "quiet" }, found === passport.places.length ? "You have been everywhere." : "Walk to a place to stamp it.")),
      !save.working && h("p", { role: "alert" }, "This browser does not let the page save, so stamps are lost when you close it. Turn off private browsing to keep them."),
      h("ul", { class: "kinds" }, ...kinds.map((k) => h("li", {}, h("span", {}, USE_NAMES[k.use]), h("i", { style: `--share:${k.found / k.total}` }), h("span", {}, `${k.found} of ${k.total}`)))),
      h("ul", { class: "stamps" }, ...order.map((place, i) => {
        const when = at.get(place.id);
        // Each stamp sits a little crooked, always the same way.
        return h("li", {}, h("button", {
          type: "button", class: when ? "found" : "", style: `--turn:${((i * 37) % 17) - 8}deg`, title: place.name,
          "aria-label": `${place.name}, ${when ? `found on ${day(when)}` : "not found yet"}`, onclick: () => void choose(spotById(place.id)!),
        }, h("b", {}, place.id), when ? h("small", {}, day(when).split(", ")[1]!.replace(/^(\w{3})\w*/, "$1")) : null));
      })));
  };
  refresh();
  return { name: "passport", title: "Passport", body, refresh };
}
