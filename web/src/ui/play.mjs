/*
 * Plays a race or a walk on the built page like a person: real buttons, real keys (or thumbs), along the route the page plans.
 *   npx vite build && node web/src/ui/play.mjs <folder> <name> to=CODE [from=CODE] [day=station|2027-01-23] [ranked] [walk] [indoors] [nostairs] [phone[=wide]] [scene=july] [extra=only=...]
 * Without `from` it starts at the C-Train station. `day=` moves the clock to that day, or to the next day whose race starts at the station.
 * `ranked` runs the race of the day and sends it to the local leaderboard; `walk` follows directions instead of racing.
 * Saves pictures as <name>-1-start.jpg and so on, prints a line every few seconds, and exits with 1 when something fails.
 */
import { readFileSync } from "node:fs";
import { createServer, preview } from "vite";
import { chromium } from "playwright-core";
import { setScene } from "./scene.mjs";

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
else if (flags.day) while (challengeFor(Date.now() + ahead).date !== flags.day) if ((ahead += 86_400_000) > 4e10) throw new Error(`No race on ${flags.day}`);
if (ahead) shiftClock(ahead);
const today = challengeFor(Date.now());
const from = ranked ? today.from.id : flags.from ?? "STATION";
const to = ranked ? today.to.id : flags.to;
log(`${from} to ${to}${ranked ? `, race ${today.number} of ${today.date}` : ""}`);
const { liftDoors, stopOnRoute } = await back.ssrLoadModule("/src/interiors/lifts.ts");
const { Floors } = await back.ssrLoadModule("/src/interiors/plan.ts");
const plan = JSON.parse(readFileSync("data/osm/indoor.json", "utf8"));
const floors = new Floors(plan.pieces), doors = liftDoors(plan);

/** The laptop drives in a small window, because a slow machine drops frames in a large one, and only grows for pictures. */
const LARGE = { width: 1280, height: 720 }, SMALL = { width: 800, height: 450 };
const PHONE = phone === "wide" ? { width: 812, height: 375 } : { width: 375, height: 812 };
const browser = await chromium.launch({ channel: "chrome", args: ["--use-angle=metal", "--enable-gpu", "--enable-unsafe-webgpu", "--ignore-gpu-blocklist"] });
const context = await browser.newContext({
  ...(phone ? { viewport: PHONE, hasTouch: true, isMobile: true } : { viewport: LARGE }),
  timezoneId: "America/Edmonton", permissions: ["clipboard-read", "clipboard-write"],
});
if (ahead) await context.addInitScript(shiftClock, ahead);
await context.addInitScript((options) => localStorage.setItem("cold-snap-ui", JSON.stringify({ hinted: true, options })), { preferIndoor: !!flags.indoors, stepFree: !!flags.nostairs });
// The system's own share sheet would wait for a person.
await context.addInitScript(() => { delete Navigator.prototype.share; });
// Keys stay down while this program is held up, so the page lets go of them when nobody has looked for a while, as a hand would.
await context.addInitScript(() => {
  window.lookedAt = performance.now();
  setInterval(() => {
    if (!window.driven || performance.now() - window.lookedAt < 450) return;
    window.driven = false;
    window.letGo = true;
    for (const code of ["KeyW", "ShiftLeft"]) document.body.dispatchEvent(new KeyboardEvent("keyup", { code, key: code === "KeyW" ? "w" : "Shift", bubbles: true }));
  }, 50);
});
const page = await context.newPage();
page.setDefaultTimeout(15000);
// Without live data from Calgary Transit the timetable is used, so that answer is only logged.
page.on("console", (m) => m.type() === "error" && !m.location().url.includes("/api/live") && !failures.includes(m.text().slice(0, 300)) && failures.push(m.text().slice(0, 300)));
page.on("response", (r) => r.status() >= 400 && log(`answer ${r.status()} from ${r.url().replace(/^https?:\/\/localhost:\d+/, "")}`));
page.on("pageerror", (e) => failures.push(String(e).slice(0, 300)));
const press = (label) => page.locator("#surface").getByRole("button", { name: label, exact: true }).click();
let shots = 0;
let driving = false;
const shoot = async (what) => {
  await hands.stop();
  if (!phone && driving) await page.setViewportSize(LARGE);
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${folder}/${name}-${++shots}-${what}.jpg`, type: "jpeg", quality: 85, timeout: 40000 });
  if (!phone && driving) await page.setViewportSize(SMALL);
  log("picture", what);
};

/** On a laptop W and Shift walk and a dragged mouse looks. On a phone the left thumb steers by itself, after a tap on Run. */
const hands = phone ? await thumbs() : keysAndMouse();
function keysAndMouse() {
  const down = new Set();
  const set = async (key, on) => {
    if (on === down.has(key)) return;
    on ? down.add(key) : down.delete(key);
    await page.keyboard[on ? "down" : "up"](key);
  };
  let mouse = null;
  return {
    async go(turn, run) {
      if (!mouse || mouse < 130 || mouse > 670) {
        if (mouse) await page.mouse.up();
        await page.mouse.move(mouse = 400, 290);
        await page.mouse.down();
        await page.mouse.move(mouse += 6, 290); // Past the first few pixels that could still be a click.
      }
      // 0.0036 radians for every pixel, see controls.ts.
      if (Math.abs(turn) > 0.03) await page.mouse.move(mouse += Math.max(-270, Math.min(270, turn / 0.0036)), 290);
      await set("KeyW", Math.abs(turn) < 0.9);
      await set("ShiftLeft", run);
    },
    async back() { await this.stop(); await page.keyboard.down("KeyS"); await page.waitForTimeout(500); await page.keyboard.up("KeyS"); },
    async stop() { for (const key of [...down]) await set(key, false); if (mouse) await page.mouse.up(); mouse = null; },
  };
}
async function thumbs() {
  const client = await context.newCDPSession(page);
  const touch = (type, points) => client.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
  const [x, y] = [78, PHONE.height - 154];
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
  const { letGo = false } = window;
  Object.assign(window, { lookedAt: performance.now(), driven: true, letGo: false });
  const { player: { x, y, z, speed, indoors, heading }, race, camera: { matrixWorld: { elements: e } }, teleport } = window.world;
  return { letGo, x, y, z, speed, indoors, heading, race: race && { ...race }, facing: Math.atan2(-e[8], e[10]), jumping: !!teleport, clock: document.querySelector(".clock button > b")?.textContent, done: !!document.querySelector(".finish"), face: document.querySelector("#ui").dataset.face };
});

/** Follows the points with the hands until `over` says so. Returns what happened. */
async function drive(points, over, seen) {
  const line = points.filter((p, i) => !i || Math.hypot(p.x - points[i - 1].x, p.z - points[i - 1].z) > 0.01);
  const along = [0];
  for (let i = 1; i < line.length; i++) along.push(along[i - 1] + Math.hypot(line[i].x - line[i - 1].x, line[i].z - line[i - 1].z));
  const total = along.at(-1);
  const pointAt = (metres) => {
    const i = Math.max(1, along.findIndex((m) => m >= metres)), [a, b] = [line[i - 1], line[i]];
    const t = metres >= total ? 1 : (metres - along[i - 1]) / (along[i] - along[i - 1]);
    return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t };
  };
  driving = true;
  if (!phone) await page.setViewportSize(SMALL);
  let before = performance.now(), longest = 0;
  // Lifts that change the floor on this way. Nobody is past one before riding it, although the way often doubles back there.
  const lifts = plan.lifts.flatMap((lift, i) => {
    const k = line.findIndex((p) => Math.hypot(p.x - lift.x, p.z - lift.z) < 0.6);
    if (k < 0) return [];
    const from = doors.filter((d) => d.lift === i).map((d) => d.y).sort((a, b) => Math.abs(a - line[k].y) - Math.abs(b - line[k].y))[0];
    const to = stopOnRoute(floors, lift, points, from);
    return to === null || Math.abs(to - from) < 0.6 ? [] : [{ i, m: along[k], from, to }];
  });
  if (lifts.length) log("lifts on the way:", lifts.map((l) => `at ${l.m.toFixed(0)} m from ${l.from} to ${l.to}`).join(", "));
  let at = 0, best = 0, bestTime = performance.now(), tries = 0, told = 0, rides = 0;
  for (;;) {
    const me = await look();
    if (me.letGo) await hands.stop();
    if (me.jumping) { await page.waitForTimeout(50); continue; }
    if (over(me)) return { ok: true, me };
    const wait = lifts.find((l) => l.m > at - 3 && Math.abs(me.y - l.from) < 0.6);
    // Only a little ahead of the last place, because routes cross themselves, for example under the station's bridge.
    let near = Infinity, found = at;
    for (let m = Math.max(0, at - 1.5); m <= Math.min(total, at + 6, wait ? wait.m : Infinity); m += 0.25) {
      const p = pointAt(m), off = Math.hypot(p.x - me.x, p.z - me.z);
      if (off < near - 0.01) near = off, found = m;
    }
    at = found;
    await seen?.(me, at, total);
    if (performance.now() - told > 5000) {
      told = performance.now();
      log(`${me.clock ?? ""} at ${me.x.toFixed(1)}, ${me.y.toFixed(1)}, ${me.z.toFixed(1)} ${me.indoors ? "inside " : "outside"} ${me.speed.toFixed(1)} m/s, warmth ${me.race ? (me.race.warmth * 100).toFixed(1) : "-"} %, ${near.toFixed(1)} m off the line, ${at.toFixed(0)} of ${total.toFixed(0)} m, slowest look ${longest.toFixed(0)} ms`);
      longest = 0;
    }
    // A lift stands on the line and the way goes on at another floor: step up to its doors and wait.
    const door = wait && at > wait.m - 3 ? doors.find((d) => d.lift === wait.i && Math.abs(d.y - me.y) < 0.6) : null;
    if (door && Math.hypot(door.x - me.x, door.z - me.z) < 0.75) {
      if (!rides++) log(`waits for the lift at ${door.x.toFixed(1)}, ${door.z.toFixed(1)}, floor ${door.y}`);
      if (rides === 8) await seen?.(me, at, total, "lift");
      await hands.stop();
      bestTime = performance.now();
      if (rides > 200) return { ok: false, me };
      await page.waitForTimeout(100);
      continue;
    }
    if (rides) log(`rode to floor ${me.y.toFixed(2)}`), rides = 0;
    // A person looks a little way along the path. Whoever is beside it goes back to it first.
    const goal = door ?? pointAt(Math.min(total, at + (near > 1 ? 0.5 : me.indoors ? 1.2 : 1.8)));
    if (at > best + 0.7) best = at, bestTime = performance.now(), tries = 0;
    else if (performance.now() - bestTime > 6000) {
      log(`does not get on at ${me.x.toFixed(2)}, ${me.y.toFixed(2)}, ${me.z.toFixed(2)}, ${near.toFixed(1)} m off the line, aiming for ${goal.x.toFixed(2)}, ${goal.z.toFixed(2)}`);
      if (++tries > 3) return { ok: false, me };
      await hands.back();
      bestTime = performance.now();
      continue;
    }
    const turn = Math.atan2(goal.x - me.x, me.z - goal.z) - me.facing;
    // When this program reacts slowly, it walks in short steps, so nobody runs past a corner in the meantime.
    const loop = performance.now() - before;
    before = performance.now();
    longest = Math.max(longest, loop);
    await hands.go(Math.atan2(Math.sin(turn), Math.cos(turn)), !me.indoors && loop < 300 && (me.race?.warmth ?? 0) > 0.6);
    if (loop > 500) await page.waitForTimeout(150), await hands.stop();
  }
}

try {
  await page.goto(`http://localhost:${server.httpServer.address().port}/?tier=${phone ? "phone" : "laptop"}${flags.extra ? `&${flags.extra}` : ""}${from === "STATION" ? `#${to}` : ""}`);
  await page.waitForSelector("body[data-ready]", { state: "attached", timeout: 90000 });
  await setScene(page, flags.scene);
  log("campus ready");
  if (from !== "STATION") {
    // Put at the start of the race once, so the page plans the way from there.
    const start = ranked ? today.from : (await back.ssrLoadModule("/src/game/index.ts")).raceBetween(from, to).from;
    await page.evaluate((at) => { window.world.teleport = { x: at.x, z: at.z, y: at.y, heading: 0 }; }, start);
    await page.waitForFunction(() => !window.world.teleport, null, { timeout: 40000 });
    await page.locator("#where").click();
    await page.keyboard.type(to);
    await page.locator("#surface .line").first().click();
  }
  await page.waitForFunction(() => window.world.route, null, { timeout: 40000 });
  const { points, steps } = await page.evaluate(() => ({ points: window.world.route.steps.flatMap((s) => s.points), steps: window.world.route.steps.map((s) => `${s.kind} ${Math.round(s.metres)} m: ${s.text}`) }));
  log(`the page plans ${steps.length} steps, ${Math.max(...points.slice(0, 3).map((p) => p.y)).toFixed(1)} m high at the start\n      ${steps.join("\n      ")}`);

  if (walk) {
    await press("Go");
    const seen = { half: false };
    const { ok, me } = await drive(points, (now) => now.face === "arrived", async (now, along, _, event) => {
      if (event) await shoot(event);
      if (!seen.half && along > 60) seen.half = true, await shoot("way");
    });
    await hands.stop();
    driving = false;
    if (!phone) await page.setViewportSize(LARGE);
    expect("walks there and is told so", ok, ok ? "" : `stuck at ${me.x.toFixed(2)}, ${me.y.toFixed(2)}, ${me.z.toFixed(2)}`);
    await shoot("arrived");
  } else {
    if (ranked) {
      await page.keyboard.press("Escape");
      await page.keyboard.press("r");
      await press("Race");
    } else {
      await press("Race");
    }
    await page.waitForSelector(".count");
    await page.waitForFunction(() => window.world.race && !window.world.teleport, null, { timeout: 40000 });
    await shoot("countdown");
    await page.waitForFunction(() => window.world.race?.phase === "running", null, { timeout: 60000 });
    log("go");
    const warmth = { before: 1, lost: 0, won: 0, inside: 0 };
    const taken = new Set();
    const once = async (what) => { if (!taken.has(what)) taken.add(what), await shoot(what); };
    const { ok, me } = await drive(points, (now) => now.done || !now.race || now.race.phase === "finished", async (now, along, total, event) => {
      if (event) return once(event);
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
    driving = false;
    if (!phone) await page.setViewportSize(LARGE);
    const card = await page.waitForSelector(".finish", { timeout: 8000 }).catch(() => null);
    expect("gets to the finish", ok && !!card, ok ? "" : `stuck at ${me.x.toFixed(2)}, ${me.y.toFixed(2)}, ${me.z.toFixed(2)}`);
    expect("warmth falls outside", warmth.lost > 0.02, `${(warmth.lost * 100).toFixed(1)} % lost in all`);
    if (taken.has("inside")) expect("warmth rises inside", warmth.won > 0.01, `${(warmth.won * 100).toFixed(1)} % won back`);
    await page.waitForSelector(".finish");
    await page.waitForTimeout(600);
    await shoot("finish");
    log("finish", await page.locator(".finish h2").innerText());
    if (ranked) {
      await press("Post time");
      await page.fill("#nickname", "Test Runner");
      await shoot("nickname");
      await press("Send");
      await page.waitForFunction(() => document.querySelector("#name-problem")?.textContent || document.querySelector(".rank"), null, { timeout: 20000 });
      const answer = await page.evaluate(() => document.querySelector("#name-problem")?.textContent || document.querySelector(".rank")?.textContent);
      expect("the leaderboard takes the run", /^\d+(st|nd|rd|th) today/.test(answer), answer);
      await shoot("place");
    }
    await press("Share");
    await press("Copy text");
    await page.waitForTimeout(300);
    log(`share text:\n${await page.evaluate(() => navigator.clipboard.readText()).catch((e) => String(e))}`);
    await press("Share");
    const [saved] = await Promise.all([page.waitForEvent("download"), press("Save picture")]);
    await saved.saveAs(`${folder}/${name}-share.png`);
    if (ranked) {
      await page.locator(".rank").click();
      await page.waitForSelector(".ranks");
      expect("the leaderboard shows the run", /Test Runner/.test(await page.locator("#surface").innerText()));
      await shoot("board");
      await page.keyboard.press("Escape");
      await page.keyboard.press("r");
      await page.waitForSelector('[data-face="today"]');
      expect("the ranked run is used up", (await page.locator("#surface").getByRole("button", { name: "Race", exact: true }).count()) === 0);
      expect("practice stays open", await page.locator("#surface").getByRole("button", { name: "Practise", exact: true }).isEnabled());
    } else {
      // The same race again: the best run so far sets off alone while this one stays at the start.
      await press("Again");
      await page.waitForFunction(() => window.world.race?.phase === "running", null, { timeout: 60000 });
      await page.waitForFunction(() => parseFloat(document.querySelector(".clock button > b")?.textContent.split(":")[1]) > 2.8, null, { timeout: 60000 });
      await shoot("own-ghost");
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
