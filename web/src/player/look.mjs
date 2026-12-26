/*
 * Plays the page like a person would and saves pictures of it.
 *   node web/src/player/look.mjs <folder> [scene ...] [backend=webgl]
 * Add only=streets,buildings,player,ui to load just those parts, which starts much faster.
 * Scenes are listed at the end. Without names it runs all of them. Exits with 1 when a check fails.
 */
import { loadavg } from "node:os";
import { build, preview } from "vite";
import { chromium } from "playwright-core";

const [folder, ...rest] = process.argv.slice(2);
const extra = rest.filter((a) => a.includes("=")).join("&");
const names = rest.filter((a) => !a.includes("="));
await build({ logLevel: "error", build: { minify: false } });
const server = await preview({ preview: { port: 0 }, logLevel: "error" });
const { port } = server.httpServer.address();
const browser = await chromium.launch({ channel: "chrome", args: ["--use-angle=metal", "--enable-gpu", "--enable-unsafe-webgpu", "--ignore-gpu-blocklist"] });
const failures = [];

const here = (page) => page.evaluate(() => ({ ...window.world.player, camera: window.world.camera.position.toArray() }));
const set = (page, changes) => page.evaluate((c) => void Object.assign(window.world, c), changes);
const expect = (what, ok, detail = "") => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what} ${detail}`);
  if (!ok) failures.push(what);
};

async function open(name, { phone = false } = {}) {
  const page = await browser.newPage(phone
    ? { viewport: { width: 393, height: 852 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true }
    : { viewport: { width: 1280, height: 720 } });
  page.on("console", (m) => m.type() === "error" && failures.push(`${name}: ${m.text().slice(0, 300)}`));
  page.on("pageerror", (e) => failures.push(`${name}: ${String(e).slice(0, 300)}`));
  await page.goto(`http://localhost:${port}/?${phone ? "tier=phone&" : ""}${extra}`);
  await page.waitForSelector("body[data-ready]", { state: "attached", timeout: 110000 }).catch(() => {
    throw new Error(`${name}: the page never drew 60 frames. ${failures.join("; ") || "No errors on the page."}`);
  });
  return page;
}
const shoot = (page, name) => page.screenshot({ path: `${folder}/${name}.jpg`, type: "jpeg", quality: 88 });
const hold = async (page, key, ms) => {
  await page.keyboard.down(key);
  await page.waitForTimeout(ms);
  await page.keyboard.up(key);
};

const scenes = {
  async walk() {
    const page = await open("walk");
    // Bare ground, so the speeds are the agreed ones.
    await page.evaluate(() => void (window.world.weatherWish = { ...window.world.weather, temperature: 9, snowDepth: 0, wetness: 0, precipitation: "none" }));
    await page.waitForTimeout(1500);
    await shoot(page, "stand");
    const before = await here(page);
    await page.keyboard.down("KeyW");
    // By distance, because a busy machine draws few frames and then less time passes on the page.
    const moved = await page
      .waitForFunction(({ x, z }) => {
        const { player } = window.world;
        return Math.hypot(player.x - x, player.z - z) > 4;
      }, before, { timeout: 12000 })
      .then(() => true, () => false);
    await shoot(page, "jog");
    const { speed } = await here(page);
    expect("W walks forward", moved && speed > 2, `${speed.toFixed(1)} m/s`);
    await page.keyboard.down("ShiftLeft");
    await page.waitForTimeout(1500);
    await shoot(page, "sprint");
    expect("Shift sprints", (await here(page)).speed > 5, `${(await here(page)).speed.toFixed(1)} m/s`);
    await page.keyboard.up("ShiftLeft");
    await page.keyboard.up("KeyW");
    await page.keyboard.press("KeyV");
    await page.waitForTimeout(900);
    await shoot(page, "first-person");
    expect("V changes the camera", (await page.evaluate(() => window.world.settings.camera)) === "first");
    await page.close();
  },
  async door() {
    const page = await open("door");
    // Six metres outside the south door of MacEwan Student Centre, facing it.
    await set(page, { teleport: { x: -169.97, z: 15.82, heading: 332 } });
    await page.waitForTimeout(1200);
    await shoot(page, "door-outside");
    await page.keyboard.down("KeyW");
    await page.waitForFunction(() => window.world.player.indoors, null, { timeout: 8000 }).catch(() => {});
    await shoot(page, "door-threshold");
    await page.waitForTimeout(1500);
    await shoot(page, "door-inside");
    await page.keyboard.up("KeyW");
    const at = await here(page);
    expect("walks in through a door", at.indoors, `ended at ${at.x.toFixed(1)}, ${at.z.toFixed(1)}`);
    await page.close();
  },
  async wall() {
    const page = await open("wall");
    // Back against the south wall of Science A: the camera must stay outside it.
    await set(page, { teleport: { x: 104.92, z: -124.39, heading: 152 } });
    await page.waitForTimeout(1500);
    await shoot(page, "wall-behind");
    await page.close();
  },
  async drag() {
    const page = await open("drag");
    const yaw = () => page.evaluate(() => window.world.camera.rotation.y);
    const before = await yaw();
    await page.mouse.move(600, 300);
    await page.mouse.down();
    await page.mouse.move(850, 340, { steps: 6 });
    await page.mouse.up();
    await page.waitForTimeout(300);
    expect("dragging turns the view", Math.abs((await yaw()) - before) > 0.4);
    await page.mouse.dblclick(640, 420);
    const from = await here(page);
    await page.waitForTimeout(1800);
    await shoot(page, "walk-to");
    const to = await here(page);
    expect("double-click walks there", Math.hypot(to.x - from.x, to.z - from.z) > 1.5);
    await page.evaluate(() => {
      const box = document.createElement("input");
      document.body.append(box);
      box.focus();
    });
    await page.waitForTimeout(4000);
    const still = await here(page);
    await page.keyboard.type("wwwwdddd");
    await hold(page, "KeyW", 600);
    const typed = await here(page);
    expect("typing in a field does not move the person", Math.hypot(typed.x - still.x, typed.z - still.z) < 0.05);
    await page.close();
  },
  async touch() {
    const page = await open("touch", { phone: true });
    await shoot(page, "phone");
    const client = await page.context().newCDPSession(page);
    const touch = (type, points) => client.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
    const before = await here(page);
    await touch("touchStart", [[90, 700]]);
    for (let i = 1; i <= 6; i++) await touch("touchMove", [[90, 700 - i * 9]]);
    await page.waitForTimeout(1800);
    await shoot(page, "phone-stick");
    await touch("touchEnd", []);
    const after = await here(page);
    expect("the left thumb walks", Math.hypot(after.x - before.x, after.z - before.z) > 2);
    await page.close();
  },
  async fly() {
    const page = await open("fly");
    await page.evaluate(() => {
      const w = window.world;
      w.flyover = w.places.find((p) => p.id === "MSC");
    });
    await page.waitForTimeout(5500);
    await shoot(page, "fly-place");
    await page.keyboard.press("KeyW");
    await page.waitForTimeout(300);
    expect("a key ends the flight", (await page.evaluate(() => window.world.flyover)) === null);
    await page.evaluate(() => {
      const w = window.world;
      const points = [[60, -20], [30, -80], [-40, -160], [-60, -230]].map(([x, z]) => ({ x, y: 0, z }));
      w.flyover = { metres: 260, seconds: 200, indoorShare: 0, steps: [{ kind: "outdoor", text: "", metres: 260, seconds: 200, points }] };
    });
    await page.waitForTimeout(5000);
    await shoot(page, "fly-route");
    await page.waitForFunction(() => window.world.flyover === null, null, { timeout: 15000 }).then(() => expect("the flight ends by itself", true), () => expect("the flight ends by itself", false));
    await page.close();
  },
  async cost() {
    const page = await open("cost");
    await page.keyboard.down("KeyW");
    await page.waitForTimeout(2000);
    const client = await page.context().newCDPSession(page);
    await client.send("Profiler.enable");
    await client.send("Profiler.setSamplingInterval", { interval: 100 });
    const frames = page.evaluate(() => new Promise((done) => {
      let n = 0;
      const end = performance.now() + 6000;
      const next = () => (n++, performance.now() < end ? requestAnimationFrame(next) : done(n));
      requestAnimationFrame(next);
    }));
    await client.send("Profiler.start");
    const count = await frames;
    const { profile } = await client.send("Profiler.stop");
    const nodes = new Map(profile.nodes.map((n) => [n.id, n]));
    const spent = new Map();
    profile.samples.forEach((id, i) => spent.set(id, (spent.get(id) ?? 0) + profile.timeDeltas[i]));
    const all = (n) => (spent.get(n.id) ?? 0) + (n.children ?? []).reduce((sum, c) => sum + all(nodes.get(c)), 0);
    // The one update function that reads the controls is ours.
    const mine = profile.nodes.filter((n) => (n.children ?? []).some((c) => nodes.get(c).callFrame.functionName === "readLook"));
    const ms = mine.reduce((sum, n) => sum + all(n), 0) / 1000 / count;
    expect("costs under 1.5 ms a frame", mine.length > 0 && ms < 1.5, `${ms.toFixed(2)} ms over ${count} frames, machine load ${loadavg()[0].toFixed(0)}`);
    // Where the time goes, by function, each with everything it calls.
    const parts = new Map();
    const visit = (n, path) => {
      const name = n.callFrame.functionName || "(anonymous)";
      if (!path.includes(name)) parts.set(name, (parts.get(name) ?? 0) + all(n));
      for (const c of n.children ?? []) visit(nodes.get(c), [...path, name]);
    };
    for (const n of mine) visit(n, []);
    for (const [name, us] of [...parts].sort((a, b) => b[1] - a[1]).slice(0, 25)) console.log(`     ${(us / 1000 / count).toFixed(3)} ms ${name}`);
    await page.close();
  },
};

try {
  for (const name of names.length ? names : Object.keys(scenes)) await scenes[name]();
} finally {
  await browser.close();
  await server.close();
}
if (failures.length) console.log(`\n${failures.length} problems:\n  ${failures.join("\n  ")}`);
process.exit(failures.length ? 1 : 0);
