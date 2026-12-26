import { challengeFor } from "../game";
import { nextDepartures, vehiclesAt, watchLive } from "../transit";
import { due } from "./format";
import { passport, save } from "./saves";
import { inWorld, label, map } from "./shell";
import { now } from "./state";

/** Keeps the three tabs and the dots on the map up to date. */
export function startTabs(): void {
  watchLive();
  update();
  setInterval(update, 5000);
  setInterval(() => {
    if (document.hidden || inWorld()) return;
    map.state.vehicles = vehiclesAt(now());
    map.draw();
  }, 1000);
}

export function update(): void {
  const race = challengeFor(Date.now());
  const done = save.hasRacedToday();
  label("race", `No. ${race.number}`, `Today's race, number ${race.number}. ${race.from.name} to ${race.to.name}. ${done ? "You have raced today." : "Not raced yet."}`);
  const next = ["6816", "8566"].flatMap((id) => nextDepartures(id, now(), undefined, 1)).sort((a, b) => a.at - b.at)[0];
  label("trains", next ? due(next.at, now()) : "None now", next ? `Trains and buses. Next train in ${due(next.at, now())}, to ${next.headsign}` : "Trains and buses. No train soon");
  const found = passport.progress().reduce((sum, p) => sum + p.found, 0);
  label("passport", `${found}/${passport.places.length}`, `Passport. ${found} of ${passport.places.length} places found`);
  map.state.found = new Set(save.stamps.map((s) => s.placeId));
}
