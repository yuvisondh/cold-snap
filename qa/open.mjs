/*
 * Opens the page the way a visitor does, without a fixed view, and fails if the campus is not on the screen.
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
  page.on("pageerror", (e) => console.log("error", String(e).slice(0, 300)));
  await page.goto(`http://localhost:${server.httpServer.address().port}/?${query}`);
  await page.waitForSelector("body[data-ready]", { state: "attached", timeout: 60000 });
  await page.waitForTimeout(2500);
  await page.screenshot({ path: out, type: "jpeg", quality: 80 });
  // Bare sky over a plain packs into a small picture: 10 KB for the lower half, 41 KB with the campus (26 December 2026).
  const lower = await page.screenshot({ type: "jpeg", quality: 80, clip: { x: 0, y: 360, width: 1280, height: 360 } });
  good = lower.length > 25_000;
  console.log(`${good ? "ok" : "EMPTY"}: ${Math.round(lower.length / 1000)} KB in the lower half`);
} finally {
  await browser.close();
  server.httpServer.close();
}
process.exit(good ? 0 : 1);
