/*
 * Shows which part of the site costs how much: hides one module at a time and counts what the frame then saves, shadows included.
 *   node qa/cost.mjs "view=tower&weather=snowy" ["view=student-centre&time=2026-01-14T10:52-07:00" ...]
 * Counting does not depend on how busy the machine is. Uses the last `vite build`.
 */
import { readFileSync } from "node:fs";
import { preview } from "vite";
import { chromium } from "playwright-core";
import { settled } from "./settled.mjs";

const views = JSON.parse(readFileSync(new URL("views.json", import.meta.url), "utf8"));
const server = await preview({ preview: { port: 0 }, logLevel: "error" });
const browser = await chromium.launch({
  channel: "chrome",
  args: ["--use-angle=metal", "--enable-gpu", "--enable-unsafe-webgpu", "--ignore-gpu-blocklist"],
});
try {
  for (const options of process.argv.slice(2)) await measure(options);
} finally {
  await browser.close();
  await server.close();
}
process.exit(0);

async function measure(options) {
  const query = options.replace(/view=([\w-]+)/, (_, v) => `at=${views[v].at}&look=${views[v].look}`);
  const phone = query.includes("tier=phone");
  const page = await browser.newPage({ viewport: phone ? { width: 393, height: 852 } : { width: 1470, height: 840 }, deviceScaleFactor: 2 });
  await page.goto(`http://localhost:${server.httpServer.address().port}/?${query}`);
  await page.waitForSelector("body[data-ready]", { state: "attached", timeout: 60000 });
  if (!(await settled(page))) console.log("still loading after 30 s");
  const rows = await page.evaluate(async () => {
    const { scene, renderer } = window.world;
    // Shadow maps may be drawn in turns, so take the average of several frames.
    const count = async () => {
      let [triangles, draws, most] = [0, 0, 0];
      for (let i = 0; i < 12; i++) {
        await new Promise(requestAnimationFrame);
        const now = renderer.info.render;
        if (i >= 4) { triangles += now.triangles / 8; draws += now.drawCalls / 8; most = Math.max(most, now.triangles); }
      }
      return { triangles, draws, most };
    };
    const all = await count();
    const rows = [[`everything (${(all.most / 1e6).toFixed(2)}M in the worst frame)`, all.triangles, all.draws]];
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
  console.log(options);
  for (const [name, triangles, draws] of rows.sort((a, b) => b[1] - a[1])) {
    console.log(`${(triangles / 1e6).toFixed(2).padStart(6)}M ${draws.toFixed(0).padStart(5)} draws  ${name}`);
  }
  await page.close();
}
