import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { condense, type Live } from "../../../api/live";
import type { Vehicle } from "../contracts";
import { directionsLink, findStops, headsignOf, nextDepartures, redLine, shapeOf, stopOf, stopsNear, tripAdvice, vehiclesAt } from ".";
import { file, runsOn, dayOf } from "./timetable";

/** Calgary clock time. */
const at = (day: string, time: string) => Date.parse(`${day}T${time}-06:00`);
const clock = (ms: number) => new Date(ms - 6 * 3600_000).toISOString().slice(0, 16);
const read = (name: string) => new Uint8Array(readFileSync(new URL(`fixtures/${name}.pb`, import.meta.url)));
const live = condense({ positions: read("positions"), updates: read("updates"), alerts: read("alerts") });
const NORTH = "6816", SOUTH = "8566";
const MONDAY = "2027-01-11";

test("a weekday morning shows northbound trains about every five minutes", () => {
  const trains = nextDepartures(NORTH, at(MONDAY, "07:30:00"), null, 10);
  expect(trains).toHaveLength(10);
  expect((trains[9].at - trains[0].at) / 9 / 60_000).toBeLessThan(7);
  for (const train of trains) expect(train).toMatchObject({ route: "201", headsign: "Tuscany", source: "scheduled", stopId: NORTH });
});

test("late trains after midnight belong to the day before", () => {
  const late = nextDepartures(SOUTH, at("2027-01-12", "00:05:00"), null, 3);
  expect(clock(late[0].at) < "2027-01-12T01:30").toBe(true);
  const evening = nextDepartures(SOUTH, at(MONDAY, "23:55:00"), null, 40).map((d) => clock(d.at));
  expect(evening.some((t) => t.startsWith("2027-01-12T00"))).toBe(true);
  expect(evening.some((t) => t > "2027-01-12T04")).toBe(true);
  expect([...evening].sort()).toEqual(evening);
});

test("holidays run the Sunday service", () => {
  const day = (date: string) => nextDepartures(NORTH, at(date, "04:00:00"), null, 400).map((d) => clock(d.at)).filter((t) => t.startsWith(date)).map((t) => t.slice(11));
  expect(day("2027-02-15")).toEqual(day("2027-02-14"));
  expect(day("2027-02-15").length).toBeLessThan(day("2027-02-16").length);
});

test("after the timetable ends it borrows the same weekday and says estimated", () => {
  const [train] = nextDepartures(NORTH, at("2027-06-09", "08:00:00"), null);
  expect(train.source).toBe("estimated");
  expect(clock(train.at).slice(0, 10)).toBe("2027-06-09");
});

test("live predictions replace the timetable, and old live data is ignored", () => {
  const [trip, row] = Object.entries(live.trips).find(([id, r]) => r[0] > 2 && r.length > 8 && runOf(Number(id)))!;
  const { pattern } = runOf(Number(trip))!;
  const stop = pattern.stops[row[0]];
  const predicted = (row[1] + row[2]) * 1000;
  const found = nextDepartures(stop, live.at, live, 50).find((d) => d.at === predicted);
  expect(found).toMatchObject({ route: pattern.route, source: "live" });
  expect(nextDepartures(stop, live.at + 600_000, live).every((d) => d.source === "scheduled")).toBe(true);
});

function runOf(id: number) {
  return runsOn(dayOf(live.at)).flatMap((g) => g.trips).find((t) => t.id === id);
}

test("a cancelled trip is not offered", () => {
  const now = at(MONDAY, "08:00:00");
  const planned = nextDepartures("5697", now, null, 3);
  const trip = runsOn(dayOf(now)).flatMap((g) => g.trips.map((t) => ({ t, midnight: g.midnight })))
    .find(({ t, midnight }) => t.pattern.stops.includes("5697") && midnight + (t.start + t.minutes[t.pattern.stops.indexOf("5697")]) * 60_000 === planned[0].at)!.t;
  const without: Live = { at: now, buses: [], trips: {}, cancelled: [trip.id], alerts: [] };
  expect(nextDepartures("5697", now, without, 3)[0].at).toBeGreaterThanOrEqual(planned[0].at);
  expect(nextDepartures("5697", now, without, 3)).not.toEqual(planned);
});

/** Largest speed seen for any vehicle, following them call by call. */
function fastest(from: number, seconds: number, step: number, dataAt: (now: number) => Live | null): number {
  let before = new Map<string, Vehicle>(), top = 0;
  for (let t = 0; t <= seconds; t += step) {
    const now = from + t * 1000;
    const current = new Map(vehiclesAt(now, dataAt(now)).map((v) => [v.id, v]));
    for (const [id, v] of current) {
      const old = before.get(id);
      if (old) top = Math.max(top, Math.hypot(v.x - old.x, v.z - old.z) / step);
    }
    before = current;
  }
  return top;
}

test("vehicles never jump, on the timetable or when live data comes and goes", () => {
  expect(fastest(at(MONDAY, "08:00:00"), 1200, 0.5, () => null)).toBeLessThan(23);
  const start = live.at - 100_000;
  const moved: Live = { ...live, at: live.at + 30_000, buses: live.buses.map(([trip, bus, x, z]) => [trip, bus, x + 25, z - 25]) };
  expect(fastest(start, 600, 0.5, (now) => (now < live.at ? null : now < live.at + 40_000 ? live : moved))).toBeLessThan(23);
});

test("trains stand about 25 s at University station, right at the platform", () => {
  const platform = stopOf(NORTH)!;
  const [train] = nextDepartures(NORTH, at(MONDAY, "08:00:00"), null);
  let standing = 0, near = Infinity;
  for (let t = train.at - 90_000; t < train.at + 30_000; t += 1000) {
    const here = vehiclesAt(t, null).filter((v) => v.kind === "train" && headsignOf(v.id) === "Tuscany");
    const closest = Math.min(...here.map((v) => Math.hypot(v.x - platform.x, v.z - platform.z)));
    near = Math.min(near, closest);
    if (closest < 6) standing++;
  }
  expect(near).toBeLessThan(6);
  expect(standing).toBeGreaterThanOrEqual(22);
  expect(standing).toBeLessThanOrEqual(36);
});

test("trains point the way they travel and are never called live", () => {
  const start = at(MONDAY, "08:10:00");
  const trains = Array.from({ length: 60 }, (_, i) => vehiclesAt(start + i * 10_000, null)).flat().filter((v) => v.kind === "train");
  expect(new Set(trains.map((t) => t.id)).size).toBeGreaterThanOrEqual(3);
  for (const train of trains) {
    expect(train.source).toBe("estimated");
    const north = headsignOf(train.id) === "Tuscany";
    expect(Math.cos(((train.heading - (north ? 330 : 150)) * Math.PI) / 180)).toBeGreaterThan(0.7);
  }
});

test("live buses are drawn where they reported themselves", () => {
  vehiclesAt(live.at - 60_000, null);
  const shown = vehiclesAt(live.at, live);
  const matched = live.buses.filter(([trip, , x, z]) => {
    const bus = shown.find((v) => v.id === String(trip));
    return bus?.source === "live" && Math.hypot(bus.x - x, bus.z - z) < 40;
  });
  expect(matched.length).toBeGreaterThan(0);
  expect(matched.length).toBe(live.buses.filter(([trip]) => runOf(trip)).length);
});

test("a bad reading far from the street is not trusted", () => {
  const trip = live.buses.find(([id]) => runOf(id))![0];
  vehiclesAt(live.at - 60_000, null);
  const bus = vehiclesAt(live.at, { ...live, buses: [[trip, "1", -900, 300]] }).find((v) => v.id === String(trip));
  expect(bus?.source ?? "estimated").toBe("estimated");
});

test("one frame costs well under a third of a millisecond", () => {
  const from = at(MONDAY, "08:00:00");
  vehiclesAt(from, null);
  const times = Array.from({ length: 2000 }, (_, i) => {
    const begun = performance.now();
    vehiclesAt(from + i * 16, null);
    return performance.now() - begun;
  });
  // The middle value: a busy computer pauses a few frames, which says nothing about this code.
  expect(times.sort((a, b) => a - b)[1000]).toBeLessThan(0.3);
});

test("lines run past the edge of the terrain", () => {
  for (const [path] of [redLine.north, redLine.south]) {
    for (const [x, z] of [path.points[0], path.points.at(-1)!]) expect(x > 600 || z < -750).toBe(true);
  }
  const [bus] = vehiclesAt(at(MONDAY, "08:00:00"), null).filter((v) => v.kind === "bus");
  expect(shapeOf(bus.id)!.length).toBeGreaterThan(0);
});

test("advice from a train station names the line, the direction and University station", () => {
  const now = at(MONDAY, "08:00:00");
  const south = tripAdvice("chinook", now, null).find((a) => a.route === "201")!;
  expect(south).toMatchObject({ headsign: "Tuscany", getOff: { id: NORTH } });
  expect(south.minutes).toBeGreaterThan(20);
  expect(south.minutes).toBeLessThan(40);
  expect(south.next!.source).toBe("scheduled");
  expect(tripAdvice("Brentwood station", now, null).find((a) => a.route === "201")).toMatchObject({ headsign: "Somerset-Bridlewood", getOff: { id: SOUTH } });
  expect(south.text).toMatch(/^Take the Red Line towards Tuscany from Chinook Station and get off at University Station, about \d+ minutes\.$/);
});

test("Blue Line riders change downtown", () => {
  const [advice] = tripAdvice("Saddletowne", at(MONDAY, "08:00:00"), null);
  expect(advice).toMatchObject({ route: "202", change: { route: "201", headsign: "Tuscany" }, getOff: { id: NORTH } });
  expect(advice.minutes).toBeGreaterThan(35);
});

test("advice works from a bus stop number on either side of the street, and not from campus", () => {
  const now = at(MONDAY, "08:00:00");
  const outside = file.patterns.filter((p) => p.route === "9").map((p) => p.stops[p.direction ? 3 : 12]);
  for (const id of outside) {
    const [advice] = tripAdvice(id, now, null);
    expect(advice.getOff.campus).toBe(true);
    expect(advice.minutes).toBeGreaterThan(0);
  }
  expect(tripAdvice(NORTH, now, null)).toEqual([]);
  expect(tripAdvice("Atlantis", now, null)).toEqual([]);
  expect(tripAdvice("", now, null)).toEqual([]);
});

test("searching and nearby stops", () => {
  expect(tripAdvice("market mall", at(MONDAY, "08:00:00"), null)[0]).toMatchObject({ route: "65", getOff: { campus: true } });
  expect(findStops("tuscany").map((s) => s.name)).toContain("Tuscany Station");
  expect(findStops("#6816")[0].id).toBe(NORTH);
  expect(findStops("craigie hall").length).toBeGreaterThan(1);
  const near = stopsNear(stopOf(NORTH)!.x, stopOf(NORTH)!.z);
  expect(near[0].id).toBe(NORTH);
  expect(near.map((s) => s.id)).toContain(SOUTH);
});

test("a typed address goes only into the link", () => {
  const link = new URL(directionsLink("1 Main St & 2 Ave, Calgary"));
  expect(link.host).toBe("www.google.com");
  expect(link.searchParams.get("origin")).toBe("1 Main St & 2 Ave, Calgary");
  expect(link.searchParams.get("travelmode")).toBe("transit");
});
