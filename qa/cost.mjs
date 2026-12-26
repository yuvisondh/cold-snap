/*
 * Shows which part of the site costs how much: hides one module at a time and counts what the frame then saves, shadows included.
 *   node qa/cost.mjs "view=tower&weather=snowy"
 * Counting does not depend on how busy the machine is. Uses the last `vite build`.
 */
import { readFileSync } from "node:fs";
import { preview } from "vite";
import { chromium } from "playwright-core";
import { settled } from "./settled.mjs";

const views = JSON.parse(readFileSync(new URL("views.json", import.meta.url), "utf8"));
const query = process.argv[2].replace(/view=([\w-]+)/, (_, v) => `at=${views[v].at}&look=${views[v].look}`);
const phone = query.includes("tier=phone");
const server = await preview({ preview: { port: 0 }, logLevel: "error" });
const browser = await chromium.launch({
  channel: "chrome",
  args: ["--use-angle=metal", "--enable-gpu", "--enable-unsafe-webgpu", "--ignore-gpu-blocklist"],
});
try {
  // A small window draws the same triangles and is quicker.
  const page = await browser.newPage({ viewport: phone ? { width: 197, height: 426 } : { width: 640, height: 366 } });
  await page.goto(`http://localhost:${server.httpServer.address().port}/?${query}`);
  await page.waitForSelector("body[data-ready]", { state: "attached", timeout: 60000 });
  if (!(await settled(page))) console.log("still loading after 30 s");
  const rows = await page.evaluate(async () => {
    const { scene, renderer } = window.world;
    // Shadow maps may be drawn in turns, so take the average of several frames.
    const count = async () => {
      let [triangles, draws] = [0, 0];
      for (let i = 0; i < 12; i++) {
        await new Promise(requestAnimationFrame);
        if (i >= 4) { triangles += renderer.info.render.triangles / 8; draws += renderer.info.render.drawCalls / 8; }
      }
      return { triangles, draws };
    };
    const all = await count();
    const rows = [["everything", all.triangles, all.draws]];
    // Buildings and streets add more while you walk; streets name theirs.
    const owner = (part) => part.userData.module ?? (part.name.startsWith("streets") ? "streets" : "buildings");
    const groups = Map.groupBy(scene.children.filter((part) => part.visible && !part.isLight && !part.isCamera), owner);
    for (const [name, parts] of groups) {
      for (const part of parts) part.visible = false;
      const without = await count();
      for (const part of parts) part.visible = true;
      rows.push([name, all.triangles - without.triangles, all.draws - without.draws]);
    }
    return rows;
  });
  for (const [name, triangles, draws] of rows.sort((a, b) => b[1] - a[1])) {
    console.log(`${(triangles / 1e6).toFixed(2).padStart(6)}M ${draws.toFixed(0).padStart(5)} draws  ${name}`);
  }
} finally {
  await browser.close();
  await server.close();
}
process.exit(0);
