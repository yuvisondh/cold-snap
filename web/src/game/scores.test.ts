import { afterEach, expect, test, vi } from "vitest";
import { createScores, GET, MAX_BODY, memoryStore, POST } from "../../../api/scores";
import { challengeFor, raceBetween } from "./challenge";
import { decode, Recorder, type Sample } from "./recording";
import { newPlayer, openSave } from "./save";
import { nicknameProblem } from "./people";
import { loadGhost, loadScores, submitRun } from "./online";
import { COLD, MILD, runRace, type Habits } from "./test-runner";

const NOON = Date.UTC(2027, 1, 3, 18);
const DAY = 86_400_000;
const race = challengeFor(NOON);
const recorded = (habits: Habits = {}, weather = MILD) => runRace(race, weather, habits).recording;
const honest = recorded();

function setup({ now = NOON, weather = MILD } = {}) {
  const clock = { now };
  const handle = createScores({ store: memoryStore(() => clock.now), weather: async () => weather, now: () => clock.now });
  const post = async (body: unknown, headers: Record<string, string> = {}) => {
    const text = typeof body === "string" ? body : JSON.stringify(body);
    const reply = await handle(new Request("https://test/api/scores", { method: "POST", body: text, headers: { "content-type": "application/json", ...headers } }));
    return { status: reply.status, body: await reply.json() };
  };
  const get = async (query = "") => {
    const reply = await handle(new Request(`https://test/api/scores${query}`));
    return { status: reply.status, body: await reply.json() };
  };
  const run = (over: object = {}) => ({ player: newPlayer(), nickname: "Kestrel", day: race.date, recording: honest, ...over });
  return { handle, clock, post, get, run };
}

const repack = (recording: string, edit: (samples: Sample[]) => Sample[]) => {
  const recorder = new Recorder();
  for (const sample of edit(decode(recording)!)) recorder.add(sample);
  return recorder.text;
};

test("an honest run is accepted and ranked by the time the server works out", async () => {
  const { post, get, run } = setup();
  const slow = await post(run({ nickname: "Slow", recording: recorded({ speed: 4 }) }));
  const fast = await post(run({ nickname: "Fast", ms: 1 }));
  expect([slow.status, fast.status]).toEqual([201, 201]);
  expect(fast.body.ms).toBe(runRace(race, MILD).elapsedMs);
  expect(fast.body.rank).toBe(1);
  const board = (await get()).body;
  expect(board).toMatchObject({ day: race.date, number: race.number, weather: MILD });
  expect(board.top.map((row: { rank: number; nickname: string }) => [row.rank, row.nickname])).toEqual([[1, "Fast"], [2, "Slow"]]);
  expect(JSON.stringify(board)).not.toContain("player");
});

test("tampered runs are turned away with a reason", async () => {
  const { post, run } = setup();
  const reason = async (recording: string) => {
    const { status, body } = await post(run({ recording }));
    expect(status).toBe(422);
    return body.error as string;
  };
  expect(await reason(recorded({ speed: 9 }))).toMatch(/faster|jump/);
  expect(await reason(recorded({ speed: 7.2 }))).toMatch(/faster/);
  // Leaving out a sample is a small teleport. The format cannot even hold a big one.
  expect(await reason(repack(honest, (s) => s.filter((_, i) => i !== 100)))).toMatch(/jump/);
  expect(await reason(recorded({ to: { x: race.from.x + 60, z: race.from.z } }))).toMatch(/finish/);
  expect(await reason(runRace(raceBetween("ICT", "STATION")!, MILD).recording)).toMatch(/start/);
  expect(await reason(repack(honest, (s) => [...s, ...s.slice(-1)]))).toMatch(/after the finish/);
  expect(await reason("AAAA")).toMatch(/read/);
});

test("ignoring the cold is noticed, slowing down for it is not", async () => {
  const bitter = { ...COLD, feelsLike: -45 };
  const { post, run } = setup({ weather: bitter });
  expect((await post(run({ recording: recorded({}, bitter) }))).status).toBe(201);
  const cheat = await post(run({ recording: recorded({ fearless: true }, bitter) }));
  expect([cheat.status, cheat.body.error]).toEqual([422, expect.stringMatching(/faster/)]);
});

test("claiming to be indoors in an open field is noticed", async () => {
  // From the station the first 200 m are open ground.
  let noon = NOON;
  while (challengeFor(noon).from.id !== "STATION") noon += DAY;
  const { post, run } = setup({ now: noon });
  const race = challengeFor(noon);
  const recording = runRace(race, MILD, { indoors: () => true }).recording;
  const { status, body } = await post(run({ day: race.date, recording }));
  expect([status, body.error]).toEqual([422, expect.stringMatching(/open/)]);
});

test("one run per player per day, on the right day only", async () => {
  const { post, run, clock } = setup();
  const mine = run();
  expect((await post(mine)).status).toBe(201);
  expect((await post(mine)).status).toBe(409);
  expect((await post(run({ day: "2027-02-04" }))).status).toBe(409);
  expect((await post(run({ day: "2027-02-01" }))).status).toBe(409);
  // A run that began before midnight may arrive a little after it.
  clock.now = Date.UTC(2027, 1, 4, 6, 5);
  expect((await post(run())).status).toBe(201);
  clock.now = Date.UTC(2027, 1, 4, 7);
  expect((await post(run())).status).toBe(409);
});

test("bad requests are refused without breaking anything", async () => {
  const { handle, post, run, get } = setup();
  expect((await post("x".repeat(MAX_BODY + 1))).status).toBe(413);
  expect((await post("{")).status).toBe(400);
  expect((await post("null")).status).toBe(400);
  expect((await post([])).status).toBe(400);
  expect((await post(run({ player: "me" }))).status).toBe(400);
  expect((await post(run({ recording: 5 }))).status).toBe(400);
  expect((await post(run({ day: "today" }))).status).toBe(400);
  expect((await post(run({ nickname: "shithead" }))).status).toBe(422);
  expect((await post(run(), { "content-type": "text/plain" })).status).toBe(415);
  expect((await handle(new Request("https://test/api/scores", { method: "DELETE" }))).status).toBe(405);
  expect((await get("?day=2031-01-01")).status).toBe(400);
  expect((await get("?day=banana")).status).toBe(400);
});

test("an endless body is cut off instead of read", async () => {
  const { handle } = setup();
  let sent = 0;
  const body = new ReadableStream({ pull(c) { sent += 1024; c.enqueue(new Uint8Array(1024)); } });
  const request = new Request("https://test/api/scores", { method: "POST", body, headers: { "content-type": "application/json" }, duplex: "half" } as RequestInit);
  expect((await handle(request)).status).toBe(413);
  expect(sent).toBeLessThan(MAX_BODY * 2);
});

test("one player cannot hammer the server, a busy campus network can still play", async () => {
  const { post, run } = setup();
  const pushy = run({ recording: "AAAA" });
  const replies = [];
  for (let i = 0; i < 12; i++) replies.push((await post(pushy)).status);
  expect(replies.at(-1)).toBe(429);
  const crowd = await Promise.all(Array.from({ length: 60 }, () => post(run())));
  expect(crowd.every((r) => r.status === 201)).toBe(true);
});

test("top 50 only, friends found by code, ghosts for people who have the code", async () => {
  const { post, get, run } = setup();
  const codes: string[] = [];
  for (let i = 0; i < 55; i++) codes.push((await post(run({ nickname: `Runner ${i}`, recording: recorded({ speed: 5.8 - i * 0.03 }) }))).body.code);
  const { top, friends } = (await get(`?friends=${codes[54]},${codes[0]},ZZZZZZZZ`)).body;
  expect(top).toHaveLength(50);
  expect(friends.map((r: { nickname: string }) => r.nickname)).toEqual(["Runner 0", "Runner 54"]);
  // Codes are only shown to people who already have them.
  expect(top[0].code).toBe(codes[0]);
  expect(top[1].code).toBeNull();
  const ghost = await get(`?ghost=${codes[0]}`);
  expect(decode(ghost.body.recording)).not.toBeNull();
  expect((await get("?ghost=ZZZZZZZZ")).status).toBe(404);
});

test("the day's weather is fixed by the first request, and a failed lookup is not", async () => {
  let calls = 0;
  const handle = createScores({
    store: memoryStore(() => NOON), now: () => NOON,
    weather: async () => { if (++calls === 1) throw new Error("offline"); return { ...MILD, temperature: calls }; },
  });
  const ask = async () => { const r = await handle(new Request("https://test/api/scores")); return [r.status, (await r.json()).weather?.temperature]; };
  expect(await ask()).toEqual([503, undefined]);
  expect(await ask()).toEqual([200, 2]);
  expect(await ask()).toEqual([200, 2]);
});

test("the longest recording is checked quickly", async () => {
  // Ten minutes at a shuffle, all of it marked indoors along the longest building.
  const recorder = new Recorder();
  const { x, z } = race.from;
  for (let i = 0; i <= 3000; i++) recorder.add({ x: x + Math.sin(i / 20) * 8, y: 0, z: z + Math.cos(i / 20) * 8 - 8, indoors: true });
  // The best of five, because a busy machine can hold up any single run.
  let best = Infinity;
  for (let i = 0; i < 5; i++) {
    const { post, run } = setup();
    const began = performance.now();
    expect((await post(run({ recording: recorder.text }))).status).toBe(422);
    best = Math.min(best, performance.now() - began);
  }
  expect(best).toBeLessThan(150);
});

test("nicknames: friendly to names, not to abuse", () => {
  for (const fine of ["Kestrel", "Zoë", "李雷", "Scunthorpe", "J. O'Neil-2", "Cassidy", "Nigeria fan", "Essex"]) expect(nicknameProblem(fine), fine).toBeNull();
  for (const bad of ["", " ", "x", "a".repeat(17), "<b>hi</b>", "a\u202Eb", "sh1thead", "F.U.C.K", "C U N T", "fuuuck you", "Admin", "...", "Z\u0300\u0301\u0302\u0303\u0304a"]) {
    expect(nicknameProblem(bad), JSON.stringify(bad)).toEqual(expect.any(String));
  }
});

test("the page side: submits once, retries after a failure, and survives a missing server", async () => {
  const { handle } = setup();
  const online: typeof fetch = (input, init) => handle(new Request(new URL(String(input), "https://test"), init));
  const save = openSave(null);
  save.setNickname("Kestrel");
  expect(await submitRun(save, online)).toMatchObject({ ok: false });
  const run = runRace(race, MILD, { save, mode: "ranked" });
  save.addRun(race, run.elapsedMs, run.recording, true);
  const broken: typeof fetch = async () => { throw new TypeError("offline"); };
  expect(await submitRun(save, broken)).toMatchObject({ ok: false, retry: true });
  const done = await submitRun(save, online);
  expect(done).toMatchObject({ ok: true, rank: 1 });
  expect(save.today?.sent).toBe(true);
  expect(await submitRun(save, online)).toMatchObject({ ok: false, retry: false });
  const board = await loadScores(save, online);
  expect(board?.friends).toHaveLength(1);
  expect((await loadGhost((done as { code: string }).code, race.date, online))?.nickname).toBe("Kestrel");
  // The dev server answers unknown addresses with a page.
  const page: typeof fetch = async () => new Response("<!doctype html>", { headers: { "content-type": "text/html" } });
  expect(await loadScores(save, page)).toBeNull();
  expect(await loadScores(save, broken)).toBeNull();
});

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

test("the memory board runs in development only: anywhere else it refuses, and says so", async () => {
  const ask = () => GET(new Request("https://test/api/scores"));
  for (const elsewhere of ["production", "test", ""]) {
    vi.stubEnv("NODE_ENV", elsewhere);
    const refused = await ask();
    expect([refused.status, await refused.json()]).toEqual([503, { error: "The leaderboard is not set up yet." }]);
    expect((await POST(new Request("https://test/api/scores", { method: "POST", body: "{}" }))).status).toBe(503);
  }
  vi.stubEnv("NODE_ENV", "development");
  // No network in tests: the weather module then answers with a typical day for the date.
  const offline = vi.fn(async () => { throw new TypeError("offline"); });
  vi.stubGlobal("fetch", offline);
  const board = await ask();
  expect(board.status).toBe(200);
  expect(await board.json()).toMatchObject({ top: [], weather: { feelsLike: expect.any(Number) } });
  expect(offline).toHaveBeenCalled();
});
