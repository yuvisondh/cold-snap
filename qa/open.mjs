/*
 * Opens the page the way a visitor does, without a fixed view, and fails if the campus is not on the screen or the graphics chip refuses anything.
 *   node qa/open.mjs out.jpg ["tier=phone"]
 * A fixed view sets the camera anew in every frame and so hides faults that a visitor would see.
 */
import { chromium } from "playwright-core";
import { build, preview } from "vite";

const [out, query = "tier=laptop"] = process.argv.slice(2);
if (!out) throw new Error('Usage: node qa/open.mjs out.jpg ["tier=phone"]');
await build({ logLevel: "error" });
const server = await preview({ preview: { port: 0 }, logLevel: "error" });
const browser = await chromium.launch({ channel: "chrome", args: ["--use-angle=metal", "--enable-gpu", "--enable-unsafe-webgpu", "--ignore-gpu-blocklist"] });
let good = false;
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const faults = new Set();
  page.on("pageerror", (e) => faults.add(String(e).slice(0, 300)));
  // A surface whose shader is refused, say for a texture too many, is left out of the picture without any other sign.
  page.on("console", (m) => { if (m.type() === "error" || /exceed|\binvalid\b|validation/i.test(m.text())) faults.add(m.text().slice(0, 300)); });
  await page.goto(`http://localhost:${server.httpServer.address().port}/?${query}`);
  await page.waitForSelector("body[data-ready]", { state: "attached", timeout: 60000 });
  // Always noon, because a night picture is small as well.
  await page.evaluate((noon) => { window.world.time = noon; }, Date.parse("2026-12-21T12:30-07:00"));
  await page.waitForTimeout(3000);
  await page.screenshot({ path: out, type: "jpeg", quality: 80 });
  // Bare sky over a plain packs into a small picture: 10 KB for the lower half. With the campus it is 24 KB under calm snow and 41 KB in summer (27 December 2026).
  const lower = await page.screenshot({ type: "jpeg", quality: 80, clip: { x: 0, y: 360, width: 1280, height: 360 } });
  const full = lower.length > 17_000;
  good = full && !faults.size;
  console.log(`${full ? "ok" : "EMPTY"}: ${Math.round(lower.length / 1000)} KB in the lower half, ${faults.size} errors`);
  for (const fault of [...faults].slice(0, 5)) console.log(`error: ${fault}`);
} finally {
  await browser.close();
  server.httpServer.close();
}
process.exit(good ? 0 : 1);
