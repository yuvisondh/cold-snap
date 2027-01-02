/*
 * Measures the real site, one page at a time: seconds until the first and the 60th frame and until everything is loaded, then frame times.
 *   node qa/pace.mjs "view=tower&weather=snowy" ["view=mall&tier=phone" ...]
 *   node qa/pace.mjs "walk&weather=snowy&time=2027-01-15T12:30-06:00" (and "&wait=0" for no 3 seconds of rest before the first step)
 * The second form goes one fixed walk (walk.mjs) at the screen's own pace and names every pipeline that the graphics chip had to build,
 * while loading and while walking, and every long picture. Each walk gets a new browser, as a first visit does.
 * Close other heavy programs first, or the numbers only say how busy the machine was. Uses the last `vite build`.
 */
import { readFileSync } from "node:fs";
import { preview } from "vite";
import { chromium } from "playwright-core";
import { settled } from "./settled.mjs";
import { tell, walk, watch, WAY } from "./walk.mjs";

const views = JSON.parse(readFileSync(new URL("views.json", import.meta.url), "utf8"));
const server = await preview({ preview: { port: 0 }, logLevel: "error" });
const { port } = server.httpServer.address();
const flags = ["--use-angle=metal", "--enable-gpu", "--enable-unsafe-webgpu", "--ignore-gpu-blocklist"];
const browser = await chromium.launch({ channel: "chrome", args: [...flags, "--disable-frame-rate-limit", "--disable-gpu-vsync"] });
try {
  for (const options of process.argv.slice(2)) {
    if (options.startsWith("walk")) { await onFoot(options); continue; }
    const query = options.replace(/view=([\w-]+)/, (_, v) => `at=${views[v].at}&look=${views[v].look}`);
    const phone = query.includes("tier=phone");
    const page = await browser.newPage({ viewport: phone ? { width: 393, height: 852 } : { width: 1470, height: 840 }, deviceScaleFactor: 2 });
    page.on("pageerror", (e) => console.log("  error:", String(e).slice(0, 300)));
    const start = Date.now();
    const since = () => ((Date.now() - start) / 1000).toFixed(1);
    await page.goto(`http://localhost:${port}/?${query}`);
    await page.waitForFunction(() => window.world, null, { timeout: 60000 });
    const first = since();
    const ready = await page.waitForSelector("body[data-ready]", { state: "attached", timeout: 60000 }).then(() => true, () => false);
    const sixty = ready ? `${since()} s` : "not within a minute";
    const complete = ready && (await settled(page)) ? `${since()} s` : "not within 30 s";
    const gaps = await page.evaluate(() => new Promise((done) => {
      const times = [];
      const step = (now) => { times.push(now); if (now - times[0] < 6000) requestAnimationFrame(step); else done(times.slice(1).map((t, i) => t - times[i])); };
      requestAnimationFrame(step);
    }));
    gaps.sort((a, b) => a - b);
    const at = (share) => gaps[Math.min(gaps.length - 1, Math.floor(gaps.length * share))].toFixed(1);
    const cost = await page.evaluate(() => { const r = window.world.renderer.info.render; return `${r.drawCalls} draws, ${(r.triangles / 1e6).toFixed(2)}M triangles`; });
    console.log(`${options}\n  started ${first} s, 60 frames ${sixty}, everything loaded ${complete}; frame ${at(0.5)} ms middle, ${at(0.95)} ms slow; ${cost}`);
    await page.close();
  }
} finally {
  await browser.close();
  await server.close();
}
process.exit(0);

async function onFoot(options) {
  const own = await chromium.launch({ channel: "chrome", args: flags });
  try {
    const phone = options.includes("tier=phone"), wait = Number(/wait=(\d+)/.exec(options)?.[1] ?? 3);
    const page = await own.newPage({ viewport: phone ? { width: 393, height: 852 } : { width: 1470, height: 840 }, deviceScaleFactor: 2 });
    page.on("pageerror", (e) => console.log("  error:", String(e).slice(0, 300)));
    await page.addInitScript(watch);
    await page.goto(`http://localhost:${port}/?${options}`);
    await page.waitForSelector("body[data-ready]", { state: "attached", timeout: 120000 });
    const ready = await page.evaluate(() => performance.now());
    await page.getByRole("button", { name: "Explore" }).click();
    await page.waitForFunction(() => !window.world.opening.share, null, { timeout: 30000 });
    await page.waitForTimeout(wait * 1000);
    const from = await page.evaluate(() => performance.now());
    const end = await page.evaluate(walk, WAY);
    const [seen, to] = await page.evaluate(() => [window.seen, performance.now()]);
    console.log(`${options}\n  ready after ${(ready / 1000).toFixed(1)} s, first step after ${(from / 1000).toFixed(1)} s, walked ${end.seconds.toFixed(0)} s${end.stuck ? `, STUCK at ${end.stuck}` : ""}`);
    for (const [what, a, b] of [["loading", 0, ready], ["first look", ready, from], ["walking", from, to]]) console.log(`  ${what}: ${tell(seen, a, b).join("\n    ")}`);
  } finally {
    await own.close();
  }
}
