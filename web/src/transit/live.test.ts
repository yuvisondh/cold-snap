import { readFileSync } from "node:fs";
import { afterEach, expect, test, vi } from "vitest";
import { CAMPUS_ROUTES, GET, condense, plainText, toWorld } from "../../../api/live";
import data from "../../../data/city/transit.json";
import points from "./fixtures/points.json";

const read = (name: string) => new Uint8Array(readFileSync(new URL(`fixtures/${name}.pb`, import.meta.url)));
/** Small real feeds, saved on 25 December 2026 at 21:56 in Calgary. */
const feeds = { positions: read("positions"), updates: read("updates"), alerts: read("alerts") };
const empty = new Uint8Array();

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

test("positions convert to the same world metres as data/geo.py", () => {
  for (const [lon, lat, x, z] of points) {
    expect(toWorld(lon, lat)[0]).toBeCloseTo(x, 1);
    expect(toWorld(lon, lat)[1]).toBeCloseTo(z, 1);
  }
});

test("the endpoint knows the same routes as the timetable", () => {
  expect([...CAMPUS_ROUTES].sort()).toEqual(Object.keys(data.routes).sort());
});

test("real feeds shrink to campus buses and predictions", () => {
  const live = condense(feeds);
  expect(new Date(live.at).toISOString()).toMatch(/^2026-12-26T03:56/);
  expect(live.buses.length).toBeGreaterThan(0);
  for (const [, , x, z] of live.buses) expect(x > -1400 && x < 750 && z > -900 && z < 1000).toBe(true);
  expect(Object.keys(live.trips).length).toBeGreaterThan(10);
  expect(JSON.stringify(live).length).toBeLessThan(12_000);
});

test("evening predictions dated tomorrow come back to today", () => {
  const live = condense(feeds);
  for (const [, seconds, ...steps] of Object.values(live.trips)) {
    expect(Math.abs(seconds * 1000 - live.at)).toBeLessThan(4 * 3600_000);
    expect(Math.min(0, ...steps)).toBe(0);
  }
});

test("alerts for campus routes arrive as plain text", () => {
  const { alerts } = condense(feeds);
  expect(alerts.length).toBeGreaterThan(0);
  for (const alert of alerts) expect(alert.text).not.toMatch(/<\w|&\w+;/);
  expect(plainText("<p>A &amp; B</p><ul><li>stop&nbsp;1</li></ul><script>x</script>")).toBe("A & B\n- stop 1\nx");
});

test("empty or damaged feeds are refused, and a damaged alert feed is ignored", () => {
  expect(() => condense({ ...feeds, positions: empty })).toThrow();
  expect(() => condense({ ...feeds, updates: feeds.updates.subarray(0, 5000) })).toThrow(RangeError);
  expect(condense({ ...feeds, alerts: feeds.alerts.subarray(0, 700) }).alerts).toEqual([]);
  let random = 7;
  for (let round = 0; round < 300; round++) {
    const broken = feeds.updates.slice(0, 3000);
    for (let i = 0; i < 8; i++) broken[(random = (random * 48271) % 2147483647) % broken.length] = random % 256;
    try { condense({ ...feeds, updates: broken }); } catch (error) { expect(error).toBeInstanceOf(RangeError); }
  }
});

test("when Calgary Transit is down it repeats the last good answer with its age, then gives a clear 503", async () => {
  vi.useFakeTimers({ now: Date.parse("2026-12-26T03:57:00Z") });
  const down = async () => new Response("no", { status: 500 });
  vi.stubGlobal("fetch", down);
  expect((await GET()).status).toBe(503);

  vi.stubGlobal("fetch", async (url: string) =>
    new Response(url.includes("am7c") ? feeds.positions : url.includes("gs4m") ? feeds.updates : feeds.alerts));
  const good = await GET();
  expect(good.headers.get("Cache-Control")).toContain("s-maxage=20");

  vi.stubGlobal("fetch", down);
  vi.advanceTimersByTime(120_000);
  const stale = await GET();
  expect(stale.status).toBe(200);
  expect(Number(stale.headers.get("X-Data-Age"))).toBeGreaterThanOrEqual(120);
  expect(await stale.json()).toEqual(await good.json());

  vi.advanceTimersByTime(600_000);
  const gone = await GET();
  expect(gone.status).toBe(503);
  expect((await gone.json()).error).toMatch(/not available/);
});
