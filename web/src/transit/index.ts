/**
 * Trains and buses: plain logic, no 3D and no page. Everything answers at once from the timetable
 * and improves when `watchLive()` has fresh data; `source` always says which one was used.
 * vehicles draws `vehiclesAt(world.time)`; ui calls `watchLive()` once and shows the rest.
 */
import { file } from "./timetable";

export type { Alert, Live } from "../../../api/live";
export type { Path } from "./timetable";
export { directionsLink, findStops, nextDepartures, routeInfo, routes, stopOf, stops, stopsNear, tripAdvice, type Advice, type RouteInfo, type Stop } from "./advice";
export { headsignOf, redLine, shapeOf, vehiclesAt } from "./vehicles";
export { alertsNow, liveAge, watchLive } from "./watch";

/** First and last day of the timetable, such as "2026-11-30". Later days borrow the last known week and say "estimated". */
export const validFrom: string = file.from;
export const validTo: string = file.to;
