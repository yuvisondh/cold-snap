/*
 * Runs the speed test in the installed Google Chrome, on this computer's graphics chip.
 *   node qa/bench.mjs laptop|phone            compare WebGPU and WebGL at that quality, about a minute
 *   node qa/bench.mjs pictures <dir>          save the same still views from both
 * Needs the built site: npm run build. Close heavy apps and plug in first: heat and memory pressure change the numbers.
 */
import { preview } from "vite";
import { chromium } from "playwright-core";

const [mode = "laptop", folder] = process.argv.slice(2);
const phone = mode === "phone";
const server = await preview({ preview: { port: 4179, strictPort: true }, logLevel: "error" });
const browser = await chromium.launch({
  channel: "chrome",
  headless: false,
  args: ["--use-angle=metal", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows"],
});
const problems = new Set();

async function open(query) {
  const page = await browser.newPage({
    viewport: phone ? { width: 393, height: 852 } : { width: 1470, height: 840 },
    deviceScaleFactor: phone ? 3 : 2,
  });
  page.on("console", (m) => m.type() === "error" && problems.add(m.text().slice(0, 300)));
  page.on("pageerror", (e) => problems.add(String(e).slice(0, 300)));
  await page.goto(`http://localhost:4179/speed-test/?tier=${phone ? "phone" : "laptop"}&${query}`);
  return page;
}

try {
  if (mode === "pictures") {
    for (const backend of ["webgpu", "webgl"]) {
      for (const view of [0, 0.35, 0.65, 1]) {
        const page = await open(`backend=${backend}&view=${view}`);
        await page.waitForSelector("body[data-ready]", { state: "attached", timeout: 15000 });
        await page.screenshot({ path: `${folder}/${backend}-${view}.jpg`, type: "jpeg", quality: 85, scale: "css" });
        await page.close();
      }
    }
  } else {
    // A-B-B-A order, so a computer that slows down as it warms up slows both sides equally.
    for (const backend of ["webgpu", "webgl", "webgl", "webgpu"]) {
      const page = await open(`backend=${backend}`);
      await page.waitForFunction("window.benchResults || window.benchError", null, { timeout: 40000 });
      const r = await page.evaluate("window.benchError ?? window.benchResults[0]");
      if (typeof r === "string") throw new Error(r);
      console.log(
        `${r.backend.padEnd(7)}${(1000 / r.frame.mean).toFixed(0)} fps  slowest 5%: ${r.frame.p95.toFixed(1)} ms  graphics chip: ${r.gpu?.median.toFixed(1) ?? "?"} ms`,
        ` ${r.calls} draws  ${(r.triangles / 1e6).toFixed(2)}M triangles  ${r.width}x${r.height}  ready ${r.loadSeconds.toFixed(1)} s`,
      );
      await page.close();
    }
  }
  if (problems.size) console.log("problems:", [...problems]);
} finally {
  await browser.close();
  await server.close();
}
