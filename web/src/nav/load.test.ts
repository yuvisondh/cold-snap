import { readFileSync } from "node:fs";
import { afterEach, expect, test, vi } from "vitest";
import { loadNav, loadNavOrNone, STATION } from ".";

const options = { preferIndoor: false, stepFree: false };
const file = readFileSync(new URL("../../../data/osm/paths.json", import.meta.url), "utf8");
const failures: [string, () => Promise<Response>][] = [
  ["is cut off", () => Promise.reject(new TypeError("Failed to fetch"))],
  ["is an error of the server", async () => new Response("{}", { status: 500 })],
  ["is broken", async () => new Response("{", { status: 200 })],
];
afterEach(() => void vi.unstubAllGlobals());

test.each(failures)("when the walking map %s, whoever can do without goes on, and the next one who asks tries again", async (_, answer) => {
  const said = vi.spyOn(console, "error").mockImplementation(() => {});
  const ask = vi.fn(answer);
  vi.stubGlobal("fetch", ask);
  await expect(loadNav()).rejects.toThrow();
  const none = await loadNavOrNone();
  expect(ask).toHaveBeenCalledTimes(2);
  expect(said).toHaveBeenCalledTimes(1);
  said.mockRestore();
  // Every place is known, but there is no door and no way to it, from another place or from anywhere on campus.
  for (const place of ["ICT", "MSC", STATION]) expect(none.entrances(place)).toEqual([]);
  expect(none.route("ST", "ICT", options)).toBeNull();
  expect(none.route({ x: 0, z: 0 }, "ICT", options)).toBeNull();
  expect(none.route({ x: 0, z: 0 }, { x: 30, z: 5 }, options)).toBeNull();
});

test("once the walking map is there, nobody asks for it again", async () => {
  const ask = vi.fn(async () => new Response(file, { status: 200 }));
  vi.stubGlobal("fetch", ask);
  const [one, other] = await Promise.all([loadNav(), loadNavOrNone()]);
  expect(other).toBe(one);
  expect(await loadNav()).toBe(one);
  expect(ask).toHaveBeenCalledTimes(1);
  expect(one.route("ST", "ICT", options)).not.toBeNull();
});
