/** `npm run dev` answers /api/ranked/... over real HTTP: with the made-up questions, and with lists in a private folder. */
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createServer, type ViteDevServer } from "vite";
import { apiFunctions } from "../transit/devServer";
import { TYPES, type Board, type PastRound, type Round, type Today } from "./index";
import { at } from "./server.testkit";

const FRIDAY = "2027-01-15";
let folder: string, server: ViteDevServer, site: string, cookie: string;

async function start(): Promise<void> {
  server = await createServer({
    configFile: false, root: join(import.meta.dirname, "../.."), cacheDir: join(folder, "cache"), logLevel: "silent",
    plugins: [apiFunctions()], server: { port: 0, host: "127.0.0.1", hmr: false, ws: false, watch: null }, optimizeDeps: { noDiscovery: true },
  });
  await server.listen();
  site = `http://127.0.0.1:${(server.httpServer!.address() as AddressInfo).port}`;
}

async function call<T>(method: string, path: string, body?: object, origin = site): Promise<{ status: number; cookies: string[]; body: T }> {
  const response = await fetch(`${site}/api/${path}`, { method, headers: { cookie, origin, "content-type": "application/json" }, body: body && JSON.stringify(body) });
  const cookies = response.headers.getSetCookie();
  if (cookies.length) cookie = cookies[0]!.split(";")[0]!;
  return { status: response.status, cookies, body: await response.json() as T };
}

async function playRound(word: (question: string) => string): Promise<Round> {
  const made = await call("POST", "ranked/player", {});
  expect([made.status, made.cookies.length]).toEqual([201, 1]);
  await call("POST", "ranked/round", { clock: true });
  for (let door = 1; door <= 6; door++) {
    const { body } = await call<Round>("POST", "ranked/open", { door });
    const reply = await call<{ kind: string }>("POST", "ranked/answer", { door, text: word(body.doors[door - 1]!.question!) });
    expect(reply.body.kind).toBe("fits");
  }
  return (await call<Today>("GET", "ranked/today")).body.round!;
}

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "five-doors-"));
  cookie = "";
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("FIVE_DOORS_DATA", folder);
  vi.useFakeTimers({ now: at(`${FRIDAY}T12:00:00`), toFake: ["Date"] });
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(async () => {
  await server.close();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  rmSync(folder, { recursive: true });
});

test("without private lists: the made-up questions, with invented players around", async () => {
  await start();
  const words: Record<string, string> = { month: "March", picnic: "Blanket", family: "Cousin", beach: "Shell", paper: "Book", body: "Hand" };
  const round = await playRound((question) => Object.entries(words).find(([part]) => question.includes(part))![1]);
  expect(round).toMatchObject({ day: FRIDAY, finished: true });
  expect(round.points).toBeGreaterThan(50);
  const board = (await call<Board>("GET", "ranked/board")).body;
  expect(board.today!.players).toBeGreaterThan(5);
  expect(existsSync(join(folder, "five-doors.sqlite"))).toBe(false);
  expect((await call("POST", "ranked/player", {}, "https://example.org")).status).toBe(400);
});

test("with lists in the private folder: they are planned, and what was played outlives the server", async () => {
  mkdirSync(join(folder, "lists"));
  for (const [n, type] of Object.keys(TYPES).entries()) {
    writeFileSync(join(folder, "lists", `test-${n}.txt`),
      `question: Name test word ${n}\ntype: ${type}\nday: 5\ncounts: anything here\ngems: zqgem\n[first thought]\nzqcommon\n[common]\nzqusual\n[rare]\nzqgem\n[not right]\nzqwrong\n`);
  }
  await start();
  const round = await playRound(() => "zqusual");
  expect(round.finished).toBe(true);
  await server.close();
  await start();
  expect((await call<Today>("GET", "ranked/today")).body.round).toEqual(round);

  vi.setSystemTime(at("2027-01-16T09:00:00"));
  const past = (await call<PastRound>("GET", "ranked/rounds/latest")).body;
  expect(past).toMatchObject({ day: FRIDAY, sample: false, players: 1 });
  expect(past.doors[0]!.answers.find((answer) => answer.names[0] === "zqusual")!.people).toBe(1);
  expect(existsSync(join(folder, "five-doors.sqlite"))).toBe(true);
});
