/*
 * Builds the site, opens it in the installed Google Chrome without a window, and saves pictures.
 *   node qa/shot.mjs <file.jpg> "<address options>" [<file.jpg> "<address options>" ...]
 *   node qa/shot.mjs /tmp/mall.jpg "at=60,-20&look=0,8,-80&time=2026-12-21T12:00-07:00&weather=snowy"
 *   node qa/shot.mjs /tmp/mall.jpg "view=mall&weather=snowy"      a named view from qa/views.json
 *   node qa/shot.mjs all <folder> "weather=snowy"                 every named view
 * Options are listed in web/src/world/view.ts; also only=<modules>, tier=phone and backend=webgl.
 * Prints page errors and what each view costs to draw. Use qa/bench.mjs for real speed numbers.
 */
import { readFileSync } from "node:fs";
import { loadavg } from "node:os";
import { build, preview } from "vite";
import { chromium } from "playwright-core";
import { settled } from "./settled.mjs";

const views = JSON.parse(readFileSync(new URL("views.json", import.meta.url), "utf8"));
let args = process.argv.slice(2);
if (args[0] === "all") args = Object.keys(views).flatMap((v) => [`${args[1]}/${v}.jpg`, `view=${v}&${args[2] ?? ""}`]);
args = args.map((a) => a.replace(/view=([\w-]+)/, (_, v) => `at=${views[v].at}&look=${views[v].look}`));
await build({ logLevel: "error" });
const server = await preview({ preview: { port: 0 }, logLevel: "error" });
const { port } = server.httpServer.address();
const browser = await chromium.launch({
  channel: "chrome",
  args: ["--use-angle=metal", "--enable-gpu", "--enable-unsafe-webgpu", "--ignore-gpu-blocklist"],
});
let failed = false;

async function shoot(file, options) {
  const phone = options.includes("tier=phone");
  const page = await browser.newPage({
    viewport: phone ? { width: 393, height: 852 } : { width: 1280, height: 720 },
    deviceScaleFactor: phone ? 2 : 1,
  });
  const problems = new Set();
  page.on("console", (m) => m.type() === "error" && problems.add(m.text().slice(0, 400)));
  page.on("pageerror", (e) => problems.add(String(e).slice(0, 400)));
  await page.goto(`http://localhost:${port}/?${options}`);
  const ready = await page.waitForSelector("body[data-ready]", { state: "attached", timeout: 45000 }).then(() => true, () => false);
  if (ready && !(await settled(page))) console.log(`${file}: still loading after 30 s`);
  await page.screenshot({ path: file, type: "jpeg", quality: 90 });
  const cost = await page.evaluate(() => {
    const { render, memory } = window.world?.renderer.info ?? {};
    return render && `${render.drawCalls} draws, ${(render.triangles / 1e6).toFixed(2)}M triangles, ${memory.textures} textures`;
  });
  console.log(`${file}: ${ready ? cost : "never became ready"}`, problems.size ? `\n  problems: ${[...problems].join("\n  ")}` : "");
  failed ||= !ready || problems.size > 0;
  await page.close();
}

try {
  const jobs = [];
  for (let i = 0; i < args.length; i += 2) jobs.push([args[i], args[i + 1]]);
  // Three pages at a time while the machine is calm, else one: together they would all run out of time.
  await Promise.all((loadavg()[0] < 8 ? [0, 1, 2] : [0]).map(async () => {
    for (let job = jobs.shift(); job; job = jobs.shift()) {
      await shoot(...job).catch((e) => { failed = true; console.log(`${job[0]}: ${String(e).split("\n")[0]}`); });
    }
  }));
} finally {
  await browser.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
