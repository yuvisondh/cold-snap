/*
 * Opens the built site at three sizes, walks through the main flows and saves pictures.
 *   npx vite build && node web/src/ui/check.mjs <folder> [flow,flow] [size,size]
 * Fails on page errors, sideways scrolling, controls under 44 px, controls that cover each other, or missing names.
 */
import { createServer, preview } from "vite";
import { chromium } from "playwright-core";

const [folder = ".", only, sizes] = process.argv.slice(2);
/** `zoom` is the laptop screen at 200%, `text` a tablet with text at twice the size. Both only run when named. */
const SIZES = { phone: [393, 852], tablet: [768, 1024], laptop: [1470, 840], zoom: [735, 420], text: [768, 1024] };

/** Each flow starts on a fresh page. `3d=off` keeps the check quick; the 3d flows load the campus. */
const FLOWS = {
  start: async () => {},
  search: async (p) => { await p.keyboard.press("/"); await p.keyboard.type("libary"); },
  nothing: async (p) => { await p.keyboard.press("/"); await p.keyboard.type("zzzz"); },
  quick: async (p) => { await p.locator("#where").click(); },
  route: async (p) => { await p.keyboard.press("/"); await p.keyboard.type("ict 121"); await p.keyboard.press("Enter"); await p.waitForSelector(".steps li"); },
  follow: async (p) => { await FLOWS.route(p); await p.getByRole("button", { name: "Start", exact: true }).click(); await p.getByRole("button", { name: "Next step" }).click(); },
  place: async (p) => { await p.evaluate(() => {}); await p.keyboard.press("p"); await p.waitForSelector(".stamps button"); await p.locator(".stamps button", { hasText: "TFDL" }).click(); await p.waitForSelector(".head .id"); },
  trains: async (p) => { await p.keyboard.press("t"); await p.waitForSelector(".times li"); },
  campus: async (p) => { await FLOWS.trains(p); await p.fill("#origin", "Chinook"); await p.getByRole("button", { name: "Show me" }).click(); await p.locator(".note b").first().scrollIntoViewIfNeeded(); },
  race: async (p) => { await p.keyboard.press("r"); await p.waitForSelector(".bib"); },
  passport: async (p) => { await p.keyboard.press("p"); await p.waitForSelector(".stamps li"); },
  weather: async (p) => { await p.locator(".now").click(); await p.waitForSelector(".sky .digits"); },
  settings: async (p) => { await p.getByRole("button", { name: "Settings and help" }).click(); await p.waitForSelector(".segments"); },
};

/** What has the keyboard focus, as a screen reader would name it, and whether the focus can be seen. */
const focused = (p) => p.evaluate(() => {
  const e = document.activeElement;
  const style = getComputedStyle(e.closest(".search") ?? e);
  return { name: e.getAttribute("aria-label") ?? e.labels?.[0]?.textContent ?? e.textContent.trim(), ring: style.outlineStyle !== "none" && parseFloat(style.outlineWidth) >= 2 };
});
/** Presses Tab until the named thing has focus. Every stop on the way must show its focus. */
async function tabTo(p, name) {
  const passed = [];
  for (let i = 0; i < 60; i++) {
    await p.keyboard.press("Tab");
    const at = await focused(p);
    passed.push(at.name.slice(0, 30));
    if (!at.ring && !/^$|^Where to/.test(at.name) && at.name.length < 200) throw new Error(`focus cannot be seen on ${at.name}`);
    if (at.name.startsWith(name)) return;
  }
  throw new Error(`Tab never reached ${name}. It passed: ${passed.join(" | ")}`);
}
/** A phone on a slow connection: 1.6 Mbit/s, 150 ms away, a processor four times slower. The map must be there in good time. */
FLOWS.slow = async (p) => {
  const devtools = await p.context().newCDPSession(p);
  await devtools.send("Network.emulateNetworkConditions", { offline: false, latency: 150, downloadThroughput: 200_000, uploadThroughput: 90_000 });
  await devtools.send("Network.setCacheDisabled", { cacheDisabled: true });
  await devtools.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await p.goto(p.url().replace("3d=off", ""));
  await p.waitForFunction(() => performance.getEntriesByName("map").length, null, { timeout: 30000 });
  const { ms, kb } = await p.evaluate(() => ({ ms: performance.getEntriesByName("map")[0].startTime, kb: performance.getEntriesByType("resource").reduce((sum, r) => sum + r.encodedBodySize, 0) / 1024 }));
  console.log(`map on screen after ${(ms / 1000).toFixed(1)} s and ${Math.round(kb)} KB`);
};
/** A whole visit without a mouse. */
FLOWS.keys = async (p) => {
  await tabTo(p, "Where to?");
  await p.keyboard.type("olympic");
  await tabTo(p, "Take me there: Olympic Oval");
  await p.keyboard.press("Enter");
  await p.waitForSelector(".steps li");
  if (!(await focused(p)).name.startsWith("To Olympic Oval")) throw new Error("focus did not move to the directions");
  await tabTo(p, "From");
  await tabTo(p, "No stairs");
  await p.keyboard.press("Space");
  await p.waitForFunction(() => document.querySelector(".steps li, .note.warn"));
  await p.keyboard.press("Escape");
  if (await p.locator("#panel").isVisible()) throw new Error("Escape did not close the panel");
  await tabTo(p, "Trains and buses");
  await p.keyboard.press("Enter");
  await p.waitForSelector(".times li");
  await tabTo(p, "Buses from");
  await tabTo(p, "How do I get to campus?");
  await p.keyboard.type("Tuscany");
  await p.keyboard.press("Enter");
  await p.waitForSelector(".note b");
  await p.keyboard.press("Escape");
  if (!(await focused(p)).name.startsWith("Trains and buses")) throw new Error("focus did not return to the tab");
  await tabTo(p, "Passport");
  await p.keyboard.press("Enter");
  await p.waitForSelector(".stamps button");
  await tabTo(p, "Biological Sciences");
};

/** These load the 3D campus. Slow, so they only run when asked for by name. */
const in3d = async (p) => { await p.waitForSelector("body[data-ready]", { state: "attached", timeout: 60000 }); };
async function run(p, from, to) {
  const size = p.viewportSize();
  await p.setViewportSize({ width: 480, height: 320 });
  const began = performance.now();
  await p.waitForSelector("body[data-ready]", { state: "attached", timeout: 110000 });
  console.log(`campus ready after ${((performance.now() - began) / 1000).toFixed(0)} s`);
  const goal = await p.evaluate(async ([a, b]) => {
    const [race, game] = await Promise.all(["ui/race", "game/index"].map((m) => import(`/src/${m}.ts`)));
    const chosen = a ? game.raceBetween(a, b) : game.challengeFor(Date.now());
    void race.startRace(chosen, a ? "practice" : "ranked");
    return chosen.to.id;
  }, [from, to]);
  await p.waitForFunction(() => window.world.race?.phase === "running", null, { timeout: 30000 });
  await p.evaluate(async (to) => {
    const [player, nav] = await Promise.all(["player", "nav"].map((m) => import(`/src/${m}/index.ts`)));
    const { x, z } = window.world.player;
    const route = (await nav.loadNav()).route({ x, z }, to, { preferIndoor: false, stepFree: false });
    player.walkTo([{ x, z }, ...route.steps.flatMap((s) => s.points)]);
  }, goal);
  for (let tens = 1; !(await p.waitForSelector(".time", { timeout: 10000 }).catch(() => null)); tens++) {
    const at = await p.evaluate(() => {
      const { player: { x, y, z, speed, indoors }, race } = window.world;
      return `${x.toFixed(0)},${y.toFixed(1)},${z.toFixed(0)} ${speed.toFixed(1)} m/s${indoors ? " inside" : ""}, race ${JSON.stringify(race)}`;
    });
    console.log(`${tens}0 s: ${at.slice(0, 220)}`);
    if (tens > 16) throw new Error("the run did not finish in time");
  }
  await p.setViewportSize(size);
}
/** Sends the finished run to the local leaderboard, which replays it. Fails with the page's own words when refused. */
async function send(p) {
  await p.fill("#nickname", "Test Runner");
  await p.getByRole("button", { name: "Send my time" }).click();
  await p.locator("#name-problem:not(:empty), .stack .note").first().waitFor({ timeout: 20000 });
  const answer = await p.evaluate(() => document.querySelector("#name-problem")?.textContent || document.querySelector(".stack .note")?.textContent);
  const { from, to } = await p.evaluate(async () => (await import("/src/ui/race.ts")).last.challenge);
  console.log(`${from.id} to ${to.id} in ${await p.locator(".time").innerText()}: ${answer}`);
  if (!/^You are number \d+ today/.test(answer)) throw new Error(`the leaderboard did not take the run: ${answer}`);
}
/** Moves the clock of this program, and so of the local leaderboard, and later of the page. */
function shiftClock(ms) {
  const Real = Date;
  globalThis.Date = class extends Real {
    constructor(...parts) { parts.length ? super(...parts) : super(Real.now() + ms); }
    static now() { return Real.now() + ms; }
  };
}
const WORLD = {
  "3d-start": in3d,
  "3d-search": async (p) => { await in3d(p); await FLOWS.search(p); },
  "3d-walk": async (p) => { await in3d(p); await p.evaluate(() => (location.hash = "")); await FLOWS.route(p); await p.locator(".steps").waitFor(); await p.getByRole("button", { name: "Start", exact: true }).click(); await p.waitForTimeout(1500); await p.getByRole("button", { name: "Walk for me" }).click(); await p.waitForTimeout(6000); },
  "3d-count": async (p) => { await in3d(p); await FLOWS.race(p); await p.getByRole("button", { name: "Practise first" }).click(); await p.waitForSelector(".count:not([hidden])"); await p.waitForTimeout(900); },
  "3d-race": async (p) => { await WORLD["3d-count"](p); await p.waitForFunction(() => window.world.race?.phase === "running", null, { timeout: 15000 }); await p.keyboard.down("w"); await p.waitForTimeout(5000); await p.keyboard.up("w"); },
  "3d-cold": async (p) => { await in3d(p); await p.locator(".now").click(); await p.check("input[value=cold]"); await p.keyboard.press("Escape"); await FLOWS.race(p); await p.getByRole("button", { name: "Practise first" }).click(); await p.waitForFunction(() => window.world.race?.warmth < 0.32, null, { timeout: 120000 }); },
  // These run a whole race along the real route. They need the development server for its modules and leaderboard,
  // and a tiny window while running, because a slow frame rate also slows the race down.
  "dev-practice": (p) => run(p, "HNSC", "AD"),
  "dev-ranked": async (p) => { await run(p); await send(p); },
  // The same on the next day whose race starts at the station.
  "dev-station": async (p) => { await run(p); await send(p); },
  "3d-weather": async (p) => { await in3d(p); await FLOWS.weather(p); await p.check("input[value=blizzard]"); await p.waitForTimeout(2500); },
  "3d-map": async (p) => { await in3d(p); await p.keyboard.press("m"); },
};

/** Runs in the page: things a picture cannot show. */
function audit() {
  const problems = [];
  if (document.documentElement.scrollWidth > innerWidth) problems.push("the page scrolls sideways");
  const seen = [...document.querySelectorAll("#ui button, #ui a, #ui input, #ui select, #ui summary")].filter((e) => {
    const r = e.getBoundingClientRect();
    if (!r.width || !r.height || getComputedStyle(e).visibility === "hidden" || e.closest("[hidden]")) return false;
    const box = e.closest(".body")?.getBoundingClientRect();
    return r.bottom > 0 && r.top < innerHeight && (!box || (r.top >= box.top - 1 && r.bottom <= box.bottom + 1));
  });
  for (const e of seen) {
    const r = e.getBoundingClientRect();
    const name = e.getAttribute("aria-label") || e.textContent.trim() || e.labels?.[0]?.textContent || e.title;
    if (!name) problems.push(`no name: ${e.outerHTML.slice(0, 90)}`);
    // Links inside a sentence are allowed to be as tall as the text.
    if ((r.width < 43.5 || r.height < 43.5) && !(e.tagName === "A" && e.closest("p"))) problems.push(`small target ${Math.round(r.width)}x${Math.round(r.height)}: ${name}`);
    const top = document.elementFromPoint(Math.min(innerWidth - 1, Math.max(0, r.x + r.width / 2)), Math.min(innerHeight - 1, Math.max(0, r.y + r.height / 2)));
    // Cards lie over the top corner for a few seconds, like a phone's own notes.
    if (top && !e.contains(top) && !top.contains(e) && !top.closest(".card") && !document.querySelector('[data-panel="search"]')?.contains(top)) problems.push(`covered: ${name} by ${top.className || top.tagName}`);
    if (r.left < -1 || r.right > innerWidth + 1) problems.push(`outside the screen: ${name}`);
  }
  for (const e of document.querySelectorAll("#ui :is(h2, h3, b, p, span, button)")) {
    if (e.scrollWidth > e.clientWidth + 2 && e.clientWidth && getComputedStyle(e).overflow === "hidden" && !e.classList.contains("reader") && !e.closest(".reader")) problems.push(`cut text: ${e.textContent.trim().slice(0, 40)}`);
  }
  return problems;
}

const dev = only?.startsWith("dev-");
// All packages are found and built before the page opens. One found later would give the page a second copy of three.js.
const server = dev ? await (await createServer({ server: { port: 0, hmr: false, watch: null }, optimizeDeps: { entries: ["src/**/*.ts", "!src/**/*.test.ts"] }, logLevel: "error" })).listen() : await preview({ preview: { port: 0 }, logLevel: "error" });
const address = `http://localhost:${server.httpServer.address().port}`;
if (dev) {
  const packages = server.environments.client.depsOptimizer;
  await packages.scanProcessing;
  await Promise.all(Object.values({ ...packages.metadata.discovered, ...packages.metadata.optimized }).map((one) => one.processing));
}
let ahead = 0;
if (only === "dev-station") {
  const { challengeFor } = await server.ssrLoadModule("/src/game/index.ts");
  while (challengeFor(Date.now() + ahead).from.id !== "STATION") ahead += 86_400_000;
  shiftClock(ahead);
}
const browser = await chromium.launch({ channel: "chrome", args: ["--use-angle=metal", "--enable-gpu", "--enable-unsafe-webgpu", "--ignore-gpu-blocklist"] });
let failed = false;
try {
  const jobs = Object.keys(SIZES).filter((s) => (sizes ? sizes.split(",").includes(s) : s !== "zoom" && s !== "text")).flatMap((size) => Object.keys({ ...FLOWS, ...WORLD }).filter((f) => (only ? only.split(",").includes(f) : f in FLOWS)).map((flow) => [size, flow]));
  // Three light pages at a time, or one that loads the campus.
  await Promise.all((/3d-|dev-/.test(only ?? "") ? [0] : [0, 1, 2]).map(async () => {
    for (let job = jobs.shift(); job; job = jobs.shift()) {
      const [size, flow] = job;
      const [width, height] = SIZES[size];
      const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, hasTouch: size === "phone", isMobile: size === "phone", timezoneId: "America/Edmonton", colorScheme: "light" });
      if (ahead) await context.addInitScript(shiftClock, ahead);
      const page = await context.newPage();
      page.setDefaultTimeout(8000);
      const problems = [];
      page.on("pageerror", (e) => problems.push(String(e).slice(0, 300)));
      page.on("console", (m) => m.type() === "error" && !m.location().url.includes("/api/") && problems.push(m.text().slice(0, 300)));
      await page.addInitScript(() => { if (!localStorage.getItem("cold-snap-ui")) localStorage.setItem("cold-snap-ui", JSON.stringify({ theme: new URLSearchParams(location.search).get("theme") ?? "day" })); });
      try {
        await page.goto(`${address}/?${flow in WORLD ? `tier=${size === "phone" ? "phone" : "laptop"}` : "3d=off"}${process.env.QUERY ? `&${process.env.QUERY}` : ""}`);
        await page.waitForSelector("#ui");
        if (size === "text") await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
        await page.waitForTimeout(900);
        await { ...FLOWS, ...WORLD }[flow](page);
        await page.waitForTimeout(700);
        problems.push(...(await page.evaluate(audit)));
      } catch (error) { problems.push(String(error).slice(0, 400)); }
      await page.screenshot({ path: `${folder}/${flow}-${size}.png`, timeout: 60000 }).catch((error) => problems.push(String(error).slice(0, 100)));
      console.log(`${flow} ${size}: ${problems.length ? `\n  ${[...new Set(problems)].join("\n  ")}` : "ok"}`);
      failed ||= problems.length > 0;
      await context.close();
    }
  }));
} finally {
  await browser.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
