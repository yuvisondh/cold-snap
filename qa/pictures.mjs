/*
 * Takes the small pictures of buildings that the menus show, from the places in qa/pictures.json. Needs a finished build.
 *   npx vite build && node qa/pictures.mjs [ids, or "all"] [july|snow] [folder] [list.json]
 * Without a folder they go to web/public/pictures/<id>-<july|snow>.webp, 480 x 360. The two `wide` ones are for the first page:
 * web/public/start/<id>-<july|snow>.webp, 840 x 360. With a folder, larger JPEGs to judge by.
 * Nobody walks or drives in them, so nothing hides a door.
 */
import { mkdirSync, readFileSync } from "node:fs";
import { preview } from "vite";
import { chromium } from "playwright-core";
import sharp from "sharp";
import { settled } from "./settled.mjs";

const [ids = "all", only, folder, file = new URL("pictures.json", import.meta.url)] = process.argv.slice(2);
const list = JSON.parse(readFileSync(file, "utf8"));
for (const each of folder ? [folder] : ["web/public/pictures", "web/public/start"]) mkdirSync(each, { recursive: true });
const shots = Object.entries(list).filter(([id]) => ids === "all" || ids.split(",").includes(id.split("~")[0]))
  .flatMap(([id, view]) => ["july", "snow"].filter((season) => view[season] && (!only || only === season)).map((season) => ({ id, season, ...view, time: view[season] })));
const server = await preview({ preview: { port: 0 }, logLevel: "error" });
const browser = await chromium.launch({ channel: "chrome", args: ["--use-angle=metal", "--enable-gpu", "--enable-unsafe-webgpu", "--ignore-gpu-blocklist"] });
const problems = new Set();
let bytes = 0;
try {
  const page = await browser.newPage({ viewport: { width: 960, height: 720 } });
  page.on("pageerror", (e) => problems.add(String(e).slice(0, 300)));
  page.on("console", (m) => m.type() === "error" && problems.add(m.text().slice(0, 300)));
  let modules = "";
  for (const { id, season, at, look, fov, time, also, wide } of shots) {
    await page.setViewportSize(wide ? { width: 1260, height: 540 } : { width: 960, height: 720 });
    const view = `at=${at}&look=${look}&time=${time}&weather=${season === "snow" ? "cold" : "clear"}`;
    // The station is drawn by the module that runs the trains.
    const needs = ["weather,buildings,interiors,streets,dressing,nature,distance", also].filter(Boolean).join();
    if (needs !== modules) await page.goto(`http://localhost:${server.httpServer.address().port}/?only=${needs}&${view}`);
    else await page.evaluate((o) => window.show(o), view);
    modules = needs;
    await page.waitForSelector("body[data-ready]", { state: "attached", timeout: 90000 });
    await page.evaluate((degrees) => {
      Object.defineProperty(window.world.camera, "fov", { configurable: true, get: () => degrees, set: () => {} });
      window.world.camera.updateProjectionMatrix();
    }, fov);
    if (!(await settled(page, 20000))) console.log(`${id} ${season}: still loading after 20 s`);
    const image = sharp(await page.screenshot({ type: "png", timeout: 60000 }));
    const { size } = await (folder ? image.jpeg({ quality: 86 }).toFile(`${folder}/${id}-${season}.jpg`)
      : image.resize(wide ? 840 : 480, 360).webp({ quality: 74 }).toFile(`web/public/${wide ? "start" : "pictures"}/${id}-${season}.webp`));
    bytes += size;
    console.log(`${id} ${season} ${Math.round(size / 1024)} KB`);
  }
} finally {
  await browser.close();
  await server.close();
}
console.log(`${shots.length} pictures, ${Math.round(bytes / 1024)} KB`, ...problems);
process.exit(problems.size ? 1 : 0);
