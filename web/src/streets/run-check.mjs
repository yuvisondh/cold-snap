/*
 * Compares the drawn ground with `heightAt` and looks for holes, at spots all over campus.
 *   node web/src/streets/run-check.mjs ["tier=phone" | "backend=webgl"]
 * Fails on a hole, or when more than 1 in 100 points of a spot is over 3 cm off.
 */
import { build, preview } from "vite";
import { chromium } from "playwright-core";

const SPOTS = [[60, -20], [-440, -86], [48, 400], [290, 210], [-16, -241], [164, 214], [100, -210], [-300, 60], [-200, 250], [219, -68]];
await build({ logLevel: "error" });
const server = await preview({ preview: { port: 0 }, logLevel: "error" });
const browser = await chromium.launch({ channel: "chrome", args: ["--use-angle=metal", "--enable-gpu", "--enable-unsafe-webgpu", "--ignore-gpu-blocklist"] });
let failed = false;
try {
  const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
  page.on("pageerror", (e) => console.log("page error:", String(e).slice(0, 300)));
  await page.goto(`http://localhost:${server.httpServer.address().port}/?check&only=materials,streets&weather=clear&${process.argv[2] ?? ""}`);
  await page.waitForSelector("body[data-ready]", { state: "attached", timeout: 90000 });
  const rows = await page.evaluate((spots) => window.streets.check(spots), SPOTS);
  console.table(rows.map(({ worst, ...row }) => ({ ...row, off: worst.off, at: `${worst.x}, ${worst.z}` })));
  failed = rows.some((r) => r.holes || r.most > 0.03);
} finally {
  await browser.close();
  await server.close();
}
console.log(failed ? "FAILED" : "ok");
process.exit(failed ? 1 : 0);
