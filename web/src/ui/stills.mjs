/*
 * Takes the pictures the first page shows until the campus can be drawn, from the same place the campus is then seen from.
 * To be run again when the view of MacKimmie Tower and the library has changed.
 *   npx vite build && node web/src/ui/stills.mjs [laptop|phone] [scenes, with commas]
 */
import { writeFileSync } from "node:fs";
import { createServer, preview } from "vite";
import { chromium } from "playwright-core";
import { settled } from "../../../qa/settled.mjs";

const SCENES = {
  "snow-day": "time=2027-01-15T12:30-07:00&weather=snowy", "snow-night": "time=2027-01-15T19:30-07:00&weather=snowy",
  "july-day": "time=2026-07-15T15:00-06:00&weather=clear", "july-night": "time=2026-07-15T23:15-06:00&weather=clear",
  "october-day": "time=2026-10-10T15:00-06:00&weather=cloudy", "october-night": "time=2026-10-10T20:30-06:00&weather=cloudy",
};
const SIZES = { laptop: { width: 1280, height: 800 }, phone: { width: 393, height: 852 } };

const code = await createServer({ server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true }, cacheDir: "../.vite/play", logLevel: "error" });
const { OPENING } = await code.ssrLoadModule("/src/ui/greet.ts");
const server = await preview({ preview: { port: 0 }, logLevel: "error" });
const browser = await chromium.launch({ channel: "chrome", args: ["--use-angle=metal", "--enable-gpu", "--enable-unsafe-webgpu", "--ignore-gpu-blocklist"] });
let failed = false;
for (const tier of process.argv[2] ? [process.argv[2]] : Object.keys(SIZES)) {
  const page = await browser.newPage({ viewport: SIZES[tier], deviceScaleFactor: tier === "phone" ? 2 : 1 });
  page.on("console", (m) => m.type() === "error" && (failed = true, console.log(m.text().slice(0, 300))));
  page.on("pageerror", (e) => (failed = true, console.log(String(e).slice(0, 300))));
  const { at, look } = OPENING[tier];
  let first = true;
  for (const [scene, options] of Object.entries(SCENES).filter(([name]) => !process.argv[3] || process.argv[3].split(",").includes(name))) {
    const view = `at=${at}&look=${look}&tier=${tier}&${options}`;
    if (first) await page.goto(`http://localhost:${server.httpServer.address().port}/?${view}`);
    else await page.evaluate((o) => window.show(o), view);
    first = false;
    await page.waitForSelector("body[data-ready]", { state: "attached", timeout: 90000 });
    await settled(page);
    const png = (await page.screenshot({ type: "png", timeout: 60000 })).toString("base64");
    const webp = await page.evaluate(async (data) => {
      const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob()), canvas = new OffscreenCanvas(image.width, image.height);
      canvas.getContext("2d").drawImage(image, 0, 0);
      const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: "image/webp", quality: 0.72 })).arrayBuffer());
      return btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(""));
    }, png);
    writeFileSync(`web/public/start/${scene}-${tier}.webp`, Buffer.from(webp, "base64"));
    console.log(`${scene}-${tier} ${Math.round((webp.length * 0.75) / 1024)} KB`);
  }
  await page.close();
}
await browser.close();
server.httpServer.close();
await code.close();
process.exit(failed ? 1 : 0);
