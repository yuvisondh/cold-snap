/*
 * Plays a race or a walk on the built page like a person: real buttons, real keys (or thumbs), along the route the page plans.
 *   npx vite build && node web/src/ui/play.mjs <folder> <name> to=CODE [from=CODE] [day=station] [ranked] [walk] [indoors] [nostairs] [phone] [extra=only=...]
 * Without `from` it starts at the C-Train station. `day=station` moves the clock to the next day whose race starts there.
 * `ranked` runs the race of the day and sends it to the local leaderboard; `walk` follows directions instead of racing.
 * Saves pictures as <name>-1-start.jpg and so on, prints a line every few seconds, and exits with 1 when something fails.
 */
import { readFileSync } from "node:fs";
import { createServer, preview } from "vite";
import { chromium } from "playwright-core";

const [folder, name, ...words] = process.argv.slice(2);
const flags = Object.fromEntries(words.map((w) => (w.includes("=") ? [w.slice(0, w.indexOf("=")), w.slice(w.indexOf("=") + 1)] : [w, true])));
const { phone = false, ranked = false, walk = false } = flags;
const began = performance.now();
const since = () => `${((performance.now() - began) / 1000).toFixed(0).padStart(3)} s`;
const failures = [];
const log = (...parts) => console.log(since(), ...parts);
const expect = (what, ok, detail = "") => { log(ok ? "ok  " : "FAIL", what, detail); if (!ok) failures.push(what); };

/** Moves the clock of this program, and so of the local leaderboard, and later of the page. */
function shiftClock(ms) {
  const Real = Date;
  globalThis.Date = class extends Real {
    constructor(...parts) { parts.length ? super(...parts) : super(Real.now() + ms); }
    static now() { return Real.now() + ms; }
  };
}

// The leaderboard function runs in a development server without a port, behind the built page.
const back = await createServer({ server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true }, cacheDir: "../.vite/play", logLevel: "error" });
const api = { name: "local-api", configurePreviewServer: (server) => void server.middlewares.use((q, r, next) => (q.url.startsWith("/api/") ? back.middlewares(q, r, next) : next())) };
const server = await preview({ plugins: [api], preview: { port: 0 }, logLevel: "error" });
process.env.NODE_ENV = "development"; // The preview says "production", where the local leaderboard stays closed.
const { challengeFor } = await back.ssrLoadModule("/src/game/index.ts");
let ahead = 0;
if (flags.day === "station") while (challengeFor(Date.now() + ahead).from.id !== "STATION") ahead += 86_400_000;
if (ahead) shiftClock(ahead);
const today = challengeFor(Date.now());
const from = ranked ? today.from.id : flags.from ?? "STATION";
const to = ranked ? today.to.id : flags.to;
log(`${from} to ${to}${ranked ? `, race ${today.number} of ${today.date}` : ""}`);
const { liftDoors } = await back.ssrLoadModule("/src/interiors/lifts.ts");
const lifts = liftDoors(JSON.parse(readFileSync("data/osm/indoor.json", "utf8")));

const browser = await chromium.launch({ channel: "chrome", args: ["--use-angle=metal", "--enable-gpu", "--enable-unsafe-webgpu", "--ignore-gpu-blocklist"] });
const context = await browser.newContext({
  ...(phone ? { viewport: { width: 393, height: 852 }, hasTouch: true, isMobile: true } : { viewport: { width: 1280, height: 720 } }),
  timezoneId: "America/Edmonton", permissions: ["clipboard-read", "clipboard-write"],
});
if (ahead) await context.addInitScript(shiftClock, ahead);
await context.addInitScript((options) => localStorage.setItem("cold-snap-ui", JSON.stringify({ hinted: true, theme: "day", options })), { preferIndoor: !!flags.indoors, stepFree: !!flags.nostairs });
const page = await context.newPage();
page.setDefaultTimeout(15000);
page.on("console", (m) => m.type() === "error" && !failures.includes(m.text().slice(0, 300)) && failures.push(m.text().slice(0, 300)));
page.on("pageerror", (e) => failures.push(String(e).slice(0, 300)));
let shots = 0;
const shoot = async (what) => { await page.screenshot({ path: `${folder}/${name}-${++shots}-${what}.jpg`, type: "jpeg", quality: 85, timeout: 40000 }); log("picture", what); };

/** Keys on a laptop. On a phone the left thumb, which can steer by itself, and the Run button. */
const hands = phone ? await thumbs() : keyboard();
function keyboard() {
  const down = new Set();
  const set = async (key, on) => {
    if (on === down.has(key)) return;
    on ? down.add(key) : down.delete(key);
    await page.keyboard[on ? "down" : "up"](key);
  };
  return {
    async go(turn, run) {
      await set("ArrowRight", turn > 0.12), await set("ArrowLeft", turn < -0.12);
      await set("KeyW", Math.abs(turn) < 0.9), await set("ShiftLeft", run);
    },
    async back() { await this.stop(); await page.keyboard.down("KeyS"); await page.waitForTimeout(500); await page.keyboard.up("KeyS"); },
    async stop() { for (const key of [...down]) await set(key, false); },
  };
}
async function thumbs() {
  const client = await context.newCDPSession(page);
  const touch = (type, points) => client.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
  const [x, y] = [92, 690];
  let held = false;
  return {
    async go(turn, run) {
      if (!held) {
        if (run) await page.locator(".pad-button", { hasText: "Run" }).tap();
        await touch("touchStart", [[x, y]]);
        held = true;
      }
      await touch("touchMove", [[x + Math.sin(turn) * 58, y - Math.cos(turn) * 58]]);
    },
    async back() { await this.stop(); await touch("touchStart", [[x, y]]); await touch("touchMove", [[x, y + 58]]); await page.waitForTimeout(500); await touch("touchEnd", []); },
    async stop() { if (held) await touch("touchEnd", []); held = false; },
  };
}

const look = () => page.evaluate(() => {
  const { player: { x, y, z, speed, indoors, heading }, race, camera: { matrixWorld: { elements: e } }, teleport } = window.world;
  return { x, y, z, speed, indoors, heading, race: race && { ...race }, facing: Math.atan2(-e[8], e[10]), jumping: !!teleport, clock: document.querySelector(".board .digits")?.textContent, done: !!document.querySelector(".time"), card: document.querySelector(".card:not([hidden])")?.textContent };
});

/** Follows the points with the hands until `over` says so. Returns what happened. */
async function drive(points, over, seen) {
  const line = points.filter((p, i) => !i || Math.hypot(p.x - points[i - 1].x, p.z - points[i - 1].z) > 0.05 || Math.abs(p.y - points[i - 1].y) > 1);
  let at = 0, best = 0, bestTime = performance.now(), tries = 0, told = 0;
  for (;;) {
    const me = await look();
    if (me.jumping) { await page.waitForTimeout(50); continue; }
    if (over(me)) return { ok: true, me };
    // The nearest stretch of the line, a little behind to some way ahead.
    let near = Infinity, spot = null;
    for (let i = Math.max(0, at - 1); i < Math.min(line.length - 1, at + 6); i++) {
      const [a, b] = [line[i], line[i + 1]];
      const m = Math.hypot(b.x - a.x, b.z - a.z);
      const t = m ? Math.min(1, Math.max(0, ((me.x - a.x) * (b.x - a.x) + (me.z - a.z) * (b.z - a.z)) / (m * m))) : 0;
      const off = Math.hypot(a.x + (b.x - a.x) * t - me.x, a.z + (b.z - a.z) * t - me.z) + 0.6 * Math.max(0, Math.abs(a.y + (b.y - a.y) * t - me.y) - 1.5);
      if (off < near - 0.01) near = off, spot = { i, t, left: m * (1 - t) };
    }
    at = spot.i;
    // A person looks a little way along the path. Whoever is beside it goes back to it first.
    let reach = near > 1 ? 0.4 : me.indoors ? 1.2 : 1.8, aim = at, share = spot.t;
    let ride = null;
    while (aim < line.length - 1) {
      const [a, b] = [line[aim], line[aim + 1]];
      const m = Math.hypot(b.x - a.x, b.z - a.z);
      if (Math.abs(b.y - a.y) > 2 && Math.hypot(b.x - a.x, b.z - a.z) < 1) { ride = lifts.filter((d) => Math.abs(d.y - a.y) < 1).sort((p, q) => Math.hypot(p.x - a.x, p.z - a.z) - Math.hypot(q.x - a.x, q.z - a.z))[0]; break; }
      if (reach <= m * (1 - share)) { share += reach / m; break; }
      reach -= m * (1 - share);
      aim++, share = 0;
    }
    const [a, b] = [line[aim], line[aim + 1] ?? line[aim]];
    let goal = { x: a.x + (b.x - a.x) * share, y: a.y + (b.y - a.y) * share, z: a.z + (b.z - a.z) * share };
    const total = line.slice(0, at + 2).reduce((sum, p, i) => (i ? sum + Math.hypot(p.x - line[i - 1].x, p.z - line[i - 1].z) : 0), 0) - spot.left;
    await seen?.(me, total);
    if (performance.now() - told > 5000) {
      told = performance.now();
      log(`${me.clock ?? ""} at ${me.x.toFixed(1)}, ${me.y.toFixed(1)}, ${me.z.toFixed(1)} ${me.indoors ? "inside " : "outside"} ${me.speed.toFixed(1)} m/s, warmth ${me.race ? (me.race.warmth * 100).toFixed(1) : "-"} %, ${near.toFixed(1)} m off the line, point ${at} of ${line.length - 1}`);
    }
    if (ride) {
      goal = ride;
      if (Math.hypot(ride.x - me.x, ride.z - me.z) < 0.8) {
        await hands.stop();
        if (!drive.rode) log(`waits for the lift at ${ride.x.toFixed(1)}, ${ride.z.toFixed(1)}, floor ${ride.y}`);
        drive.rode = true;
        bestTime = performance.now();
        await page.waitForTimeout(120);
        continue;
      }
    }
    const progress = total;
    if (progress > best + 0.7) best = progress, bestTime = performance.now(), tries = 0;
    else if (performance.now() - bestTime > 5000) {
      log(`does not get on at ${me.x.toFixed(2)}, ${me.y.toFixed(2)}, ${me.z.toFixed(2)}, aiming for ${goal.x.toFixed(2)}, ${goal.y?.toFixed(2)}, ${goal.z.toFixed(2)}`);
      if (++tries > 3) return { ok: false, me };
      await hands.back();
      bestTime = performance.now();
      continue;
    }
    let turn = Math.atan2(goal.x - me.x, me.z - goal.z) - me.facing;
    turn = Math.atan2(Math.sin(turn), Math.cos(turn));
    await hands.go(turn, !me.indoors && (me.race?.warmth ?? 0) > 0.6);
    await page.waitForTimeout(25);
  }
}

try {
  await page.goto(`http://localhost:${server.httpServer.address().port}/?tier=${phone ? "phone" : "laptop"}${flags.extra ? `&${flags.extra}` : ""}${from === "STATION" ? `#${to}` : ""}`);
  await page.waitForSelector("body[data-ready]", { state: "attached", timeout: 90000 });
  log("campus ready");
  if (from !== "STATION") {
    // Put at the start of the race once, so the page plans the way from there.
    const start = ranked ? today.from : (await back.ssrLoadModule("/src/game/index.ts")).raceBetween(from, to).from;
    await page.evaluate((at) => { window.world.teleport = { x: at.x, z: at.z, y: at.y, heading: 0 }; }, start);
    await page.waitForFunction(() => !window.world.teleport, null, { timeout: 40000 });
    await page.locator("#where").click();
    await page.keyboard.type(to);
    await page.getByRole("button", { name: /^Take me there/ }).first().click();
  }
  await page.waitForFunction(() => window.world.route, null, { timeout: 40000 });
  const { points, plan } = await page.evaluate(() => ({ points: window.world.route.steps.flatMap((s) => s.points), plan: window.world.route.steps.map((s) => `${s.kind} ${Math.round(s.metres)} m: ${s.text}`) }));
  log(`the page plans ${plan.length} steps\n      ${plan.join("\n      ")}`);

  if (walk) {
    await page.getByRole("button", { name: "Start", exact: true }).click();
    const seen = { half: false };
    const { ok, me } = await drive(points, (now) => /You have arrived/.test(now.card ?? ""), async (now, along) => {
      if (!seen.half && along > 60) seen.half = true, await shoot("way");
    });
    await hands.stop();
    expect("walks there and is told so", ok, ok ? me.card : `stuck at ${me.x.toFixed(2)}, ${me.y.toFixed(2)}, ${me.z.toFixed(2)}`);
    await shoot("arrived");
  } else {
    if (ranked) {
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: /^Today's race/ }).click();
      await page.getByRole("button", { name: "Race", exact: true }).click();
    } else {
      await page.locator("#where").click();
      await page.keyboard.type(to);
      await page.getByRole("button", { name: /^Race it/ }).first().click();
      await page.getByRole("button", { name: /^Practise/ }).click();
    }
    await page.waitForSelector(".count:not([hidden])");
    await page.waitForFunction(() => window.world.race && !window.world.teleport, null, { timeout: 40000 });
    await shoot("countdown");
    await page.waitForFunction(() => window.world.race?.phase === "running", null, { timeout: 60000 });
    log("go");
    const warmth = { before: 1, lost: 0, won: 0, inside: 0 };
    const taken = new Set();
    const total = points.reduce((sum, p, i) => (i ? sum + Math.hypot(p.x - points[i - 1].x, p.z - points[i - 1].z) : 0), 0);
    const once = async (what) => { if (!taken.has(what)) taken.add(what), await shoot(what); };
    const { ok, me } = await drive(points, (now) => now.done || !now.race || now.race.phase === "finished", async (now, along) => {
      const change = now.race.warmth - warmth.before;
      warmth.before = now.race.warmth;
      if (change < 0) now.indoors ? 0 : (warmth.lost -= change);
      if (change > 0 && now.indoors) warmth.won += change;
      warmth.inside = now.indoors ? warmth.inside + 1 : 0;
      if (along > 70 && !now.indoors) await once("outside");
      if (warmth.inside > 25) await once("inside");
      if (along > total - 22) await once("last-metres");
    });
    await hands.stop();
    expect("gets to the finish", ok && me.done, ok ? `${me.card ?? ""}` : `stuck at ${me.x.toFixed(2)}, ${me.y.toFixed(2)}, ${me.z.toFixed(2)}`);
    expect("warmth falls outside", warmth.lost > 0.02, `${(warmth.lost * 100).toFixed(1)} % lost in all`);
    if (taken.has("inside")) expect("warmth rises inside", warmth.won > 0.01, `${(warmth.won * 100).toFixed(1)} % won back`);
    await page.waitForSelector(".time");
    await page.waitForTimeout(600);
    await shoot("result");
    log("result", await page.locator(".time").innerText());
    await page.getByRole("button", { name: "Copy text" }).click();
    await page.waitForTimeout(300);
    log(`share text:\n${await page.evaluate(() => navigator.clipboard.readText()).catch((e) => String(e))}`);
    if (ranked) {
      await page.fill("#nickname", "Test Runner");
      await page.getByRole("button", { name: "Send my time" }).click();
      await page.waitForFunction(() => document.querySelector("#name-problem")?.textContent || /number \d|again|already|race/i.test(document.querySelector("#panel .note")?.textContent ?? ""), null, { timeout: 20000 });
      const answer = await page.evaluate(() => document.querySelector("#name-problem")?.textContent || document.querySelector("#panel .note")?.textContent);
      expect("the leaderboard takes the run", /^You are number \d+ today/.test(answer), answer);
      await page.getByRole("button", { name: "Leaderboard" }).click();
      await page.waitForSelector(".bib");
      await page.waitForTimeout(1200);
      const text = await page.locator("#panel").innerText();
      expect("the ranked run is used up", /ranked run for today is used/.test(text));
      expect("practice stays open", await page.getByRole("button", { name: "Practise", exact: true }).isEnabled());
      expect("the leaderboard shows the run", /Test Runner/.test(text));
      await shoot("leaderboard");
    }
  }
} catch (error) {
  failures.push(String(error).slice(0, 500));
  await shoot("failed").catch(() => {});
} finally {
  await browser.close();
  server.httpServer.close();
  await back.close();
}
for (const failure of new Set(failures)) console.log("FAILED", failure);
process.exit(failures.length ? 1 : 0);
