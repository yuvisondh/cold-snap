/*
 * Takes pictures inside the buildings, through the eyes of a person who stands there.
 *   node web/src/interiors/look.mjs <folder> <name>=<x>,<z>,<floor height, or - outdoors>,<heading>[,<minutes past midnight>[,snowy|clear|rain]] ... [?extra=query]
 * Snowy is in January, clear in July and rain in October.
 * Prints what a frame costs at each place. Exits with 1 when the page reports an error.
 */
import { build, preview } from "vite";
import { chromium } from "playwright-core";

const [folder, ...rest] = process.argv.slice(2);
const extra = rest.find((a) => a.startsWith("?"))?.slice(1) ?? "only=interiors,weather,player";
const phone = extra.includes("tier=phone");
await build({ logLevel: "error" });
const server = await preview({ preview: { port: 0 }, logLevel: "error" });
const browser = await chromium.launch({ channel: "chrome", args: ["--use-angle=metal", "--enable-gpu", "--enable-unsafe-webgpu", "--ignore-gpu-blocklist"] });
const failures = [];
const SEASONS = {
  snowy: ["2026-01-15T00:00-07:00", { temperature: -25, feelsLike: -33, cloudCover: 0.3, snowDepth: 0.2, precipitation: "none", wetness: 0 }],
  clear: ["2026-07-15T00:00-06:00", { temperature: 24, feelsLike: 24, cloudCover: 0.1, snowDepth: 0, precipitation: "none", wetness: 0 }],
  rain: ["2026-10-10T00:00-06:00", { temperature: 9, feelsLike: 7, cloudCover: 1, snowDepth: 0, precipitation: "rain", intensity: 0.6, wetness: 1 }],
};
try {
  const page = await browser.newPage(phone ? { viewport: { width: 393, height: 852 }, deviceScaleFactor: 2 } : { viewport: { width: 1280, height: 720 } });
  page.on("console", (m) => m.type() === "error" && failures.push(m.text().slice(0, 300)));
  page.on("pageerror", (e) => failures.push(String(e).slice(0, 300)));
  await page.goto(`http://localhost:${server.httpServer.address().port}/?${extra}`);
  await page.waitForSelector("body[data-ready]", { state: "attached", timeout: 90000 });
  await page.waitForFunction(() => window.world.indoor?.floorAt(-183.6, -34.6, 4.71) != null, null, { timeout: 60000 });
  // The start map and all buttons cover the view.
  await page.addStyleTag({ content: "body > *:not(#view) { display: none !important } #view { visibility: visible !important; opacity: 1 !important; filter: none !important }" });
  for (const shot of rest.filter((a) => !a.startsWith("?"))) {
    const [name, spot] = shot.split("=");
    const [x, z, y, heading, minutes = 720] = spot.split(",", 5).map(Number);
    await page.evaluate(([x, z, y, heading, minutes, [day, weather]]) => {
      const { world } = window;
      world.settings.camera = "first";
      world.time = Date.parse(day) + minutes * 60000;
      world.weatherWish = { ...world.weather, ...weather };
      world.teleport = { x, z, heading, ...(y === null ? {} : { y }) };
    }, [x, z, Number.isNaN(y) ? null : y, heading, minutes, SEASONS[spot.split(",")[5] ?? "snowy"]]);
    await page.waitForFunction(() => !window.world.teleport, null, { timeout: 60000 });
    await page.waitForTimeout(2500);
    const cost = await page.evaluate(() => ({ ...window.world.renderer.info.render, y: window.world.player.y, indoors: window.world.player.indoors }));
    console.log(name, `draws ${cost.drawCalls}, triangles ${cost.triangles}, floor ${cost.y.toFixed(2)}, indoors ${cost.indoors}`);
    await page.screenshot({ path: `${folder}/${name}.jpg`, type: "jpeg", quality: 88 });
  }
} finally {
  await browser.close();
  server.httpServer.close();
}
for (const f of new Set(failures)) console.log("ERROR", f);
process.exit(failures.length ? 1 : 0);
