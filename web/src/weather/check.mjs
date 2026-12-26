/*
 * Checks and pictures for the weather, in the installed Google Chrome.
 *   node web/src/weather/check.mjs                          every particle stays above ground and roofs, on WebGPU and WebGL 2
 *   node web/src/weather/check.mjs <folder> <name> ...      pictures of the named scenes below; add "gl" or "phone" for those versions
 */
import { createServer } from "vite";
import { chromium } from "playwright-core";

const noon = "time=2026-12-21T12:00-07:00";
const base = { temperature: -12, feelsLike: -20, windSpeed: 3, windFrom: 300, cloudCover: 1, precipitation: "snow", intensity: 0.5, snowDepth: 0.15, wetness: 0 };
const rain = { ...base, temperature: 9, feelsLike: 7, precipitation: "rain", intensity: 0.7, snowDepth: 0, wetness: 1 };
/** Each scene: camera and time as in world/view.ts, the weather, and where to stand the person. */
const SCENES = {
  flurries: ["at=60,-20&look=0,8,-80&" + noon, { ...base, intensity: 0.12, windSpeed: 1.5 }],
  steady: ["at=36,24&look=-40,12,70&" + noon, base],
  heavy: ["at=-135,33&look=-180,7,-30&" + noon, { ...base, intensity: 1, temperature: -3, windSpeed: 2 }],
  storm: ["at=60,-20&look=0,3,-80&" + noon, { ...base, intensity: 1, windSpeed: 15 }],
  drift: ["at=60,-20,1.2&look=20,0,-60&" + noon, { ...base, precipitation: "none", intensity: 0, windSpeed: 13, cloudCover: 0.3 }],
  driftabove: ["at=60,-20,14&look=20,0,-60&" + noon, { ...base, precipitation: "none", intensity: 0, windSpeed: 13, cloudCover: 0.3 }],
  sunny: ["at=60,-20&look=110,8,60&time=2026-12-21T14:30-07:00", { ...base, intensity: 0.25, cloudCover: 0.4 }],
  night: ["at=60,-20&look=0,8,-80&time=2026-12-21T19:30-07:00", base],
  rain: ["at=36,24&look=-40,6,70&time=2026-10-02T12:00-06:00", rain],
  splash: ["at=-143,22,1.2&look=-150,0,17&time=2026-10-02T12:00-06:00", rain],
  drips: ["at=-143,22&look=-158,5,4&time=2026-10-02T12:00-06:00", rain],
  thaw: ["at=-143,22&look=-158,5,4&time=2026-02-21T12:00-07:00", { ...base, temperature: 7, windSpeed: 9, windFrom: 250, precipitation: "none", intensity: 0, wetness: 0.8, cloudCover: 0.3 }],
  leaves: ["at=60,-20&look=20,2,-60&time=2026-10-06T15:00-06:00", { ...rain, precipitation: "none", intensity: 0, wetness: 0, windSpeed: 9, cloudCover: 0.3 }],
  leavesclose: ["at=60,-20,0.7&look=57,0,-23&time=2026-10-06T15:00-06:00", { ...rain, precipitation: "none", intensity: 0, wetness: 0, windSpeed: 9, cloudCover: 0.3 }],
  breath: ["at=61.3,-21.3,1.7&look=60,1.55,-20&" + noon, { ...base, precipitation: "none", intensity: 0, temperature: -22, windSpeed: 1 }, { x: 60, z: -20, heading: 60, speed: 4 }],
};

const [folder, ...words] = process.argv.slice(2);
const server = await createServer({ configFile: "vite.config.ts", optimizeDeps: { noDiscovery: true }, server: { port: 0, hmr: false, watch: null }, logLevel: "error" });
await server.listen();
const address = server.resolvedUrls.local[0];
const browser = await chromium.launch({ channel: "chrome", args: ["--use-angle=metal", "--enable-gpu", "--enable-unsafe-webgpu", "--ignore-gpu-blocklist"] });
let failed = false;

async function open(path, phone, prepare) {
  const page = await browser.newPage({ viewport: phone ? { width: 393, height: 852 } : { width: 1280, height: 720 }, deviceScaleFactor: phone ? 2 : 1 });
  const problems = new Set();
  page.on("console", (m) => m.type() === "error" && problems.add(m.text().slice(0, 600)));
  page.on("pageerror", (e) => problems.add(String(e).slice(0, 600)));
  // The scene's weather is set the moment the world exists, before the first frame.
  if (prepare) await page.addInitScript(([weather, player]) => {
    let world;
    Object.defineProperty(window, "world", { get: () => world, set: (w) => { world = w; w.weatherWish = weather; Object.assign(w.player, player ?? {}); } });
  }, prepare);
  await page.goto(address + path);
  return { page, problems };
}

try {
  if (folder) {
    const phone = words.includes("phone");
    const options = `${phone ? "&tier=phone" : ""}${words.includes("gl") ? "&backend=webgl" : ""}`;
    for (const name of words.filter((w) => SCENES[w])) {
      const [view, weather, player] = SCENES[name];
      const { page, problems } = await open(`?${view}${options}`, phone, [weather, player]);
      const ready = await page.waitForSelector("body[data-ready]", { state: "attached", timeout: 60000 }).then(() => true, () => false);
      await page.waitForTimeout(player ? 6000 : 1500);
      await page.screenshot({ path: `${folder}/${name}${phone ? "-phone" : ""}${words.includes("gl") ? "-gl" : ""}.jpg`, type: "jpeg", quality: 92 });
      const cost = await page.evaluate(() => `${window.world.renderer.info.render.drawCalls} draws, ${(window.world.renderer.info.render.triangles / 1e6).toFixed(2)}M triangles`);
      console.log(name, ready ? cost : "never became ready", ...problems);
      failed ||= !ready || problems.size > 0;
      await page.close();
    }
  } else {
    for (const backend of ["webgpu", "webgl"]) {
      const { page, problems } = await open(`src/weather/check.html?backend=${backend}`);
      const lines = await page.waitForFunction("window.lines", null, { timeout: 60000 }).then((h) => h.jsonValue(), () => ["FAIL no answer"]);
      console.log([backend, ...lines, ...problems].join("\n  "));
      failed ||= problems.size > 0 || lines.some((l) => l.startsWith("FAIL"));
      await page.close();
    }
  }
} finally {
  await browser.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
