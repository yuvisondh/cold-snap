import { fold, h, replace } from "../dom";
import { hits } from "../faces";
import { day } from "../format";
import { passport, save } from "../saves";
import { spotById, USE_NAMES } from "../search";
import { choose, showTimes } from "../guide";
import type { Face } from "../screen";
import { startPoint } from "../state";

type Place = (typeof passport.places)[number];

/** Where to go next, the stamps so far, and all places for whoever asks for them. */
export function passportSheet(): Face {
  const now = h("div", { class: "stack" });
  const every = h("div", { class: "stack" });
  const all = fold("All places", "passport", every);
  const refresh = () => {
    const at = new Map(save.stamps.map((s) => [s.placeId, s.at]));
    const kinds = passport.progress();
    const { places } = passport;
    const stamp = (place: Place) => {
      const when = at.get(place.id);
      // Each stamp sits a little crooked, always the same way.
      return h("li", {}, h("button", {
        type: "button", class: when ? "found" : "", style: `--turn:${((places.indexOf(place) * 37) % 17) - 8}deg`, title: place.name,
        "aria-label": `${place.name}, ${when ? `found on ${day(when)}` : "not found yet"}`, onclick: () => void choose(spotById(place.id)!),
      }, h("b", {}, place.id), when ? h("small", {}, day(when).split(", ")[1]!.replace(/^(\w{3})\w*/, "$1")) : null));
    };
    const { x, z } = startPoint();
    const far = (spot: { x: number; z: number }) => Math.hypot(spot.x - x, spot.z - z);
    const found = places.filter((p) => at.has(p.id)).sort((a, b) => at.get(b.id)! - at.get(a.id)!);
    const next = places.filter((p) => !at.has(p.id)).map((p) => spotById(p.id)!).sort((a, b) => far(a) - far(b)).slice(0, 3);
    replace(now,
      h("div", { class: "heading" }, h("span", { class: "figure" }, `${found.length} of ${places.length}`), h("span", { class: "quiet" }, next.length ? "Walk there to stamp it" : "You have been everywhere")),
      h("i", { class: "share", style: `--share:${found.length / places.length}` }),
      !save.working && h("p", { role: "alert" }, "This browser does not let the page save, so stamps are lost when you close it. Turn off private browsing to keep them."),
      next.length > 0 && hits(next.map((spot) => ({ spot, score: 0, via: null, room: null })), ({ spot }) => void choose(spot)),
      found.length > 0 && h("ul", { class: "stamps" }, ...found.slice(0, 8).map(stamp)));
    showTimes(now, 0);
    replace(every,
      h("ul", { class: "kinds" }, ...kinds.map((k) => h("li", {}, h("span", {}, USE_NAMES[k.use]), h("i", { class: "share", style: `--share:${k.found / k.total}` }), h("span", {}, `${k.found} of ${k.total}`)))),
      h("ul", { class: "stamps" }, ...[...places].sort((a, b) => a.use.localeCompare(b.use) || a.id.localeCompare(b.id)).map(stamp)));
  };
  refresh();
  return { name: "passport", title: "Passport", body: h("div", {}, now, all), refresh };
}
