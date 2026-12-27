/*
 * Plays the page like a person would and saves pictures of it.
 *   node web/src/player/look.mjs <folder> [scene ...] [backend=webgl]
 * Add only=streets,buildings,player,ui to load just those parts, which starts much faster.
 * DIST=<folder> shows a page that is already built, for example from before a change.
 * Scenes are listed at the end. Without names it runs all of them. Exits with 1 when a check fails.
 */
import { writeFileSync } from "node:fs";
import { loadavg } from "node:os";
import { build, preview } from "vite";
import { chromium } from "playwright-core";
import { settled } from "../../../qa/settled.mjs";

const [folder, ...rest] = process.argv.slice(2);
const extra = rest.filter((a) => a.includes("=")).join("&");
const names = rest.filter((a) => !a.includes("="));
const { DIST } = process.env;
if (!DIST) await build({ logLevel: "error", build: { minify: false } });
const server = await preview({ preview: { port: 0 }, logLevel: "error", ...(DIST && { build: { outDir: DIST } }) });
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
  // The page opens on the map.
  if (await page.evaluate(() => document.body.dataset.view === "map")) await page.keyboard.press("KeyM");
  await settled(page);
  return page;
}
const shoot = (page, name) => page.screenshot({ path: `${folder}/${name}.jpg`, type: "jpeg", quality: 88 });
const hold = async (page, key, ms) => {
  await page.keyboard.down(key);
  await page.waitForTimeout(ms);
  await page.keyboard.up(key);
};

const seasons = {
  winter: ["2027-01-20T13:00-07:00", { temperature: -9, feelsLike: -14, cloudCover: 0.3, precipitation: "none", intensity: 0, snowDepth: 0.2, wetness: 0 }],
  summer: ["2026-07-15T15:00-06:00", { temperature: 24, feelsLike: 24, cloudCover: 0.15, precipitation: "none", intensity: 0, snowDepth: 0, wetness: 0 }],
  autumn: ["2026-10-10T16:30-06:00", { temperature: 9, feelsLike: 7, cloudCover: 1, precipitation: "rain", intensity: 0.6, snowDepth: 0, wetness: 1 }],
};
const turnTo = (page, season) => page.evaluate(([time, weather]) => {
  window.world.time = Date.parse(time);
  window.world.weatherWish = { ...window.world.weather, ...weather };
}, seasons[season]);

/** The 25 steps south of the Administration building's level: their lower and upper end. They climb 3.2 m to the south. */
const STAIRS = { x: -178.2, low: -226, high: -218.4 };
/** Steps without plants: their lower end and the compass direction up. The wide ones, 2.2 m from their middle, leave room for a camera beside the person. */
const STEPS = { x: -180.59, z: -184.69, up: 44.4 };
const WIDE_STEPS = { x: 385, z: 777.09, up: 101 };

/** Ways cut into the ground between upright walls: where they start and where they end. */
const SUNKEN = { oval: [-358.5, 92, -376.5, 59.5], craigie: [40.2, 150, 17.8, 110], steps: [-180.9, -207.5, -180.9, -226.2] };

/** Nearly three metres west of the foot of a large heap of ploughed snow, in the parking lot. */
const HEAP = [155.4, -57.16];

/** Prepares the page to draw a person eight times next to each other. */
const makeStrips = (page) => page.evaluate(() => {
  const sheet = Object.assign(document.createElement("canvas"), { width: 8 * 220, height: 0 });
  window.strips = { sheet, rows: [] };
  /** Draws the person into the next cell each time `due` says so, until there are eight: `half` metres around a point `middle` metres up. */
  window.strip = (name, due, middle = 0.95, half = 1.2) => new Promise((done) => {
    const canvas = window.world.renderer.domElement;
    const row = Object.assign(document.createElement("canvas"), { width: 8 * 220, height: 330 });
    const pen = row.getContext("2d");
    const seen = { name, speeds: [], count: 0, cut: 0 };
    let [last, stride, start] = [{ ...window.world.player }, 0, performance.now()];
    const frame = () => {
      const { player, camera } = window.world;
      const step = Math.hypot(player.x - last.x, player.z - last.z);
      stride += step / (0.9 + 0.42 * player.speed);
      last = { ...player };
      if (due(stride, player, (performance.now() - start) / 1000)) {
        const at = camera.position.clone().set(player.x, player.y + middle, player.z);
        const top = at.clone();
        top.y += half;
        at.project(camera), top.project(camera);
        const reach = Math.abs(top.y - at.y) / 2 * canvas.height;
        const [cx, cy] = [(at.x + 1) / 2 * canvas.width, (1 - at.y) / 2 * canvas.height];
        pen.drawImage(canvas, cx - reach / 1.5, cy - reach, reach / 0.75, reach * 2, seen.count * 220, 0, 219, 329);
        seen.speeds.push(+player.speed.toFixed(1));
        if (cy + reach > canvas.height) seen.cut++;
        seen.count++;
      }
      if (seen.count < 8 && performance.now() - start < 12000) requestAnimationFrame(frame);
      else {
        window.strips.rows.push(row);
        done(seen);
      }
    };
    requestAnimationFrame(frame);
  });
  /** At each eighth of a stride in turn, whichever stride it falls in. */
  window.byStride = () => {
    let k = 0;
    return (stride) => stride > 1 && Math.abs(((stride * 8 - k) % 8 + 12) % 8 - 4) < 0.35 && !!++k;
  };
  window.byTime = (gap) => {
    let next = 0;
    return (_, __, seconds) => seconds >= next && !!(next = seconds + gap);
  };
});
const saveStrips = async (page, name) => {
  const data = await page.evaluate(() => {
    const { sheet, rows } = window.strips;
    sheet.height = rows.length * 330;
    rows.forEach((row, i) => sheet.getContext("2d").drawImage(row, 0, i * 330));
    return sheet.toDataURL("image/jpeg", 0.88);
  });
  writeFileSync(`${folder}/${name}.jpg`, Buffer.from(data.split(",")[1], "base64"));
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
  /** Tight places for the camera, in snow, in summer and in the rain: out of a door, back against a wall, over a snow heap. */
  async tight() {
    const page = await open("tight");
    for (const season of ["winter", "summer", "autumn"]) {
      await turnTo(page, season);
      await page.waitForTimeout(3500); // The weather needs this long to turn.
      // The door of Social Sciences where runners used to vanish: from the doorstep out.
      await set(page, { teleport: { x: 128.4, z: -136.6, heading: 197 } });
      await settled(page);
      await shoot(page, `${season}-door-0`);
      const from = await here(page);
      await page.keyboard.down("KeyW");
      for (const metres of [1.2, 4]) {
        const there = await page.waitForFunction(([x, z, d]) => Math.hypot(window.world.player.x - x, window.world.player.z - z) > d, [from.x, from.z, metres], { timeout: 9000 }).then(() => true, () => false);
        await shoot(page, `${season}-door-${metres}`);
        expect(`${season}: out of the door, ${metres} m`, there);
      }
      await page.keyboard.up("KeyW");
      await set(page, { teleport: { x: 104.92, z: -124.39, heading: 152 } });
      await settled(page);
      await shoot(page, `${season}-wall`);
      // A ploughed heap in the parking lot east of the Administration building. In summer it is gone.
      await set(page, { teleport: { x: 155.4, z: -57.1, heading: 90 } });
      await settled(page);
      await page.keyboard.down("KeyW");
      const top = await page.waitForFunction(() => window.world.player.x > 160.2, null, { timeout: 9000 }).then(() => true, () => false);
      await shoot(page, `${season}-heap`);
      await page.keyboard.up("KeyW");
      const feet = () => page.evaluate(() => {
        const { player: p, heightAt, heapAt } = window.world;
        return { heap: heapAt(p.x, p.z), off: p.y - heightAt(p.x, p.z) - heapAt(p.x, p.z) };
      });
      const { heap, off } = await feet();
      expect(`${season}: over the heap`, top && Math.abs(off) < 0.1, `${heap.toFixed(2)} m high here, feet ${off.toFixed(2)} m off`);
      // Halfway up the steps.
      const rise = 3.2;
      await set(page, { teleport: { x: STAIRS.x, z: STAIRS.low - 1.5, heading: 180 } });
      await settled(page);
      const { y } = await here(page);
      await page.keyboard.down("KeyW");
      const up = await page.waitForFunction((h) => window.world.player.y > h, y + rise * 0.55, { timeout: 9000 }).then(() => true, () => false);
      await shoot(page, `${season}-steps`);
      await page.keyboard.up("KeyW");
      const at = await feet();
      expect(`${season}: up the steps`, up && Math.abs(at.off) < 0.1, `feet ${at.off.toFixed(2)} m off, feels like ${await page.evaluate(() => window.world.weather.feelsLike.toFixed(0))} degrees`);
    }
    await page.close();
  },
  /** Eight moments of every way to move, side on, while the keys are really held. One sheet in winter clothes, one in summer clothes, or only SEASON. */
  async strips() {
    // One page for all, so that the change of clothes is played too.
    const page = await open("strips");
    for (const season of ["winter", "summer"]) {
      if (process.env.SEASON && process.env.SEASON !== season) continue;
      await turnTo(page, season);
      await makeStrips(page);
      await page.waitForTimeout(3500);
      const strip = async (name, how) => {
        const seen = await page.evaluate(([n, h]) => window.strip(n, h === "stride" ? window.byStride() : window.byTime(h)), [name, how]);
        expect(`${season}: ${name}`, seen.count === 8, `speeds ${seen.speeds.join(" ")}`);
      };
      const stand = (x, z, heading) => set(page, { teleport: { x, z, heading } }).then(() => settled(page, 8000));
      const { keyboard } = page;
      // To the right of the view, so that the camera sees the person from the side.
      await stand(60, -20, 60);
      await keyboard.press("KeyC");
      await keyboard.down("KeyD");
      await strip("walk", "stride");
      await keyboard.press("KeyC");
      await stand(60, -20, 60);
      await strip("jog", "stride");
      await keyboard.down("ShiftLeft");
      await stand(60, -20, 60);
      await strip("sprint", "stride");
      const stopping = strip("stop from a sprint", 0.1);
      await keyboard.up("ShiftLeft");
      await keyboard.up("KeyD");
      await stopping;
      await keyboard.down("KeyD");
      await page.waitForTimeout(1200);
      const turning = strip("turn round", 0.12);
      await keyboard.up("KeyD");
      await keyboard.down("KeyA");
      await turning;
      await keyboard.up("KeyA");
      await saveStrips(page, `strips-${season}`);
      await shoot(page, `strips-${season}-page`);
    }
    await page.close();
  },
  /** The feet on steps and on the lawn, close, from the side and from behind. In winter and in summer, or only SEASON. */
  async feet() {
    const page = await open("feet");
    const { keyboard } = page;
    const along = ({ x, z, up }, d) => [x + Math.sin((up * Math.PI) / 180) * d, z - Math.cos((up * Math.PI) / 180) * d];
    for (const season of ["winter", "summer"]) {
      if (process.env.SEASON && process.env.SEASON !== season) continue;
      await turnTo(page, season);
      await makeStrips(page);
      await page.waitForTimeout(3500);
      // Name, where from, view, key, middle and half height of the picture. Seen from the side, right is up the steps.
      for (const [name, [x, z], heading, key, middle, half] of [
        ["up the steps, side", along(WIDE_STEPS, 7.8), WIDE_STEPS.up - 90, "KeyD", 0.6, 0.85],
        ["up the steps, behind", along(STEPS, 0.5), STEPS.up, "KeyW", 0.6, 0.85],
        ["down the steps, side", along(WIDE_STEPS, 14.5), WIDE_STEPS.up - 90, "KeyA", 0.6, 0.85],
        ["over the lawn, side", [62, -60], 90, "KeyD", 0.6, 0.85],
        ["over paving, side", [58, -46], 90, "KeyD", 0.6, 0.85],
        ["up a ploughed heap, side", HEAP, 0, "KeyD", 0.6, 0.85],
      ]) {
        await set(page, { teleport: { x, z, heading } });
        await settled(page, 8000);
        await keyboard.down(key);
        const seen = await page.evaluate(([n, m, h]) => window.strip(n, window.byStride(), m, h), [name, middle, half]);
        if (name.includes("side")) await shoot(page, `feet-${season}-${name.replaceAll(/[ ,]+/g, "-")}`);
        await keyboard.up(key);
        const ground = await page.evaluate(() => window.world.ground.kindAt(window.world.player.x, window.world.player.z));
        const right = !name.includes("lawn") || ground === "grass";
        expect(`${season}: ${name}`, seen.count === 8 && !seen.cut && right, `speeds ${seen.speeds.join(" ")}, ${seen.cut} without feet, on ${ground}`);
      }
      await saveStrips(page, `feet-${season}`);
    }
    await page.close();
  },
  // Down three sunken ways and back towards the camera, which has a wall behind it then. SEASON=autumn shows only that one.
  async sunken() {
    const page = await open("sunken");
    for (const season of process.env.SEASON?.split(",") ?? ["winter", "summer"]) {
      await turnTo(page, season);
      await page.waitForTimeout(3500);
      for (const [name, [x, z, tx, tz]] of Object.entries(SUNKEN)) {
        const long = Math.hypot(tx - x, tz - z);
        await set(page, { teleport: { x, z, heading: (Math.atan2(tx - x, z - tz) * 180) / Math.PI } });
        await settled(page, 8000);
        const gone = (m) => page.waitForFunction(([a, b, far]) => Math.hypot(window.world.player.x - a, window.world.player.z - b) > far, [x, z, m], { timeout: 20000 }).then(() => true, () => false);
        await page.keyboard.down("KeyW");
        const middle = await gone(long * 0.5);
        await shoot(page, `sunken-${season}-${name}-1-down`);
        const end = await gone(long - 1.5);
        await page.keyboard.up("KeyW");
        await shoot(page, `sunken-${season}-${name}-2-end`);
        await page.keyboard.down("KeyS");
        await page.waitForTimeout(900);
        await shoot(page, `sunken-${season}-${name}-3-back`);
        await page.keyboard.up("KeyS");
        const { x: px, y, z: pz, camera } = await here(page);
        const under = await page.evaluate(([a, b]) => window.world.heightAt(a, b) + window.world.snowAt(a, b), [camera[0], camera[2]]);
        expect(`${season}: down the way at ${name}`, middle && end && camera[1] > under + 0.05, `person at ${[px, y, pz].map((v) => v.toFixed(1)).join(", ")}, camera ${(camera[1] - under).toFixed(2)} m over the ground`);
      }
    }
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
