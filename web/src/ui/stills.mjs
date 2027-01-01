/*
 * Takes the pictures the first page shows until the campus can be drawn: the first page itself, in its own evening light
 * (evening.ts), without its words. To be run again when that evening, the opening view or the buildings in it have changed.
 *   npx vite build && node web/src/ui/stills.mjs [laptop|phone] [july,october,snow]
 */
import { writeFileSync } from "node:fs";
import { preview } from "vite";
import { chromium } from "playwright-core";
import { settled } from "../../../qa/settled.mjs";
import { setScene } from "./scene.mjs";

const SIZES = { laptop: { width: 1280, height: 800 }, phone: { width: 393, height: 852 } }, [only, scenes = "july,october,snow"] = process.argv.slice(2);

const server = await preview({ preview: { port: 0 }, logLevel: "error" });
const browser = await chromium.launch({ channel: "chrome", args: ["--use-angle=metal", "--enable-gpu", "--enable-unsafe-webgpu", "--ignore-gpu-blocklist"] });
let failed = false;
for (const tier of only ? [only] : Object.keys(SIZES)) {
  const page = await browser.newPage({ viewport: SIZES[tier], deviceScaleFactor: tier === "phone" ? 2 : 1 });
  page.on("console", (m) => m.type() === "error" && !m.location().url.includes("/api/") && (failed = true, console.log(m.text().slice(0, 300))));
  page.on("pageerror", (e) => (failed = true, console.log(String(e).slice(0, 300))));
  await page.goto(`http://localhost:${server.httpServer.address().port}/?tier=${tier}`);
  await page.waitForSelector("body[data-ready]", { state: "attached", timeout: 90000 });
  await page.addStyleTag({ content: "#ui, #ui * { visibility: hidden !important; }" });
  for (const scene of scenes.split(",")) {
    await setScene(page, scene);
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
process.exit(failed ? 1 : 0);
