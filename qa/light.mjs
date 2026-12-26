/*
 * Checks the finished picture at every hour of a day in four seasons and four kinds of weather: none may be black, blank or broken.
 *   node qa/light.mjs [every]          `every` is hours between pictures, 1 by default
 * Pictures are tiny and never saved. Prints the darkest and brightest, and anything that fails.
 */
import { build, preview } from "vite";
import { chromium } from "playwright-core";

const every = Number(process.argv[2] ?? 1);
const days = ["2026-12-21", "2026-03-20", "2026-06-21", "2026-09-22"];
const weathers = {
  clear: { cloudCover: 0.1, precipitation: "none", intensity: 0, snowDepth: 0, wetness: 0 },
  overcast: { cloudCover: 1, precipitation: "none", intensity: 0, snowDepth: 0, wetness: 0 },
  snowstorm: { cloudCover: 1, precipitation: "snow", intensity: 1, snowDepth: 0.2, wetness: 0, temperature: -12, windSpeed: 14 },
  snowy: { cloudCover: 0.3, precipitation: "none", intensity: 0, snowDepth: 0.2, wetness: 0, temperature: -9 },
};

await build({ logLevel: "error" });
const server = await preview({ preview: { port: 0 }, logLevel: "error" });
const browser = await chromium.launch({
  channel: "chrome",
  args: ["--use-angle=metal", "--enable-gpu", "--enable-unsafe-webgpu", "--ignore-gpu-blocklist", "--disable-gpu-vsync", "--disable-frame-rate-limit"],
});
let failed = 0;
try {
  const page = await browser.newPage({ viewport: { width: 256, height: 144 } });
  page.on("pageerror", (e) => console.log(String(e).slice(0, 300)));
  await page.goto(`http://localhost:${server.httpServer.address().port}/?only=weather,streets`);
  await page.waitForSelector("body[data-ready]", { state: "attached", timeout: 60000 });
  for (const [name, change] of Object.entries(weathers)) {
    const results = await page.evaluate(sample, { change, days, every });
    const shown = results.map((r) => r.mean).sort((a, b) => a - b);
    console.log(`${name}: ${results.length} pictures, average brightness ${shown[0].toFixed(0)} to ${shown.at(-1).toFixed(0)} of 255`);
    for (const { when, mean, spread, blank } of results) {
      if (mean > 6 && mean < 245 && spread > 1.5 && blank < 0.35) continue;
      failed++;
      console.log(`  ${when}: average ${mean.toFixed(1)}, spread ${spread.toFixed(1)}, pure black ${(blank * 100).toFixed(0)}%`);
    }
  }
} finally {
  await browser.close();
  await server.close();
}
console.log(failed ? `${failed} pictures failed` : "every picture is fine");
process.exit(failed ? 1 : 0);

/** Runs in the page: sets the clock and the weather, lets the light settle, then reads the canvas. */
async function sample({ change, days, every }) {
  const { world } = window;
  const frames = (n) => new Promise((done) => {
    const step = () => (n-- > 0 ? requestAnimationFrame(step) : done());
    requestAnimationFrame(step);
  });
  const small = new OffscreenCanvas(64, 36).getContext("2d", { willReadFrequently: true });
  world.weatherWish = { ...world.weather, ...change };
  const start = performance.now();
  while (performance.now() - start < 6000) await frames(1);
  const results = [];
  for (const day of days) {
    for (let hour = 0; hour < 24; hour += every) {
      const time = Date.parse(`${day}T00:00:00-07:00`) + hour * 3_600_000;
      world.time = time;
      await frames(16);
      small.drawImage(world.renderer.domElement, 0, 0, 64, 36);
      const { data } = small.getImageData(0, 0, 64, 36);
      const grey = Array.from({ length: 64 * 36 }, (_, i) => (data[i * 4] + data[i * 4 + 1] + data[i * 4 + 2]) / 3);
      const mean = grey.reduce((a, b) => a + b) / grey.length;
      const spread = Math.sqrt(grey.reduce((a, b) => a + (b - mean) ** 2, 0) / grey.length);
      results.push({ when: `${day} ${hour}:00`, mean, spread, blank: grey.filter((g) => g === 0).length / grey.length });
    }
  }
  return results;
}
